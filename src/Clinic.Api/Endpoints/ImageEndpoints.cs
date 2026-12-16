using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record CorrectImageRequest(string? Kind, int[]? Teeth, string? TakenOn, Guid? VisitId, string? Note, uint Version);
public sealed record RemoveImageRequest(string? Reason);

/// <summary>
/// Radiographs, photos and documents in the patient record (Phase 4). Every file is recognised by its bytes, photos lose
/// their location and other metadata before storage, DICOM files are checked against the patient on screen, and the
/// content is encrypted in the vault. Content never changes: the classification can be corrected (each correction is
/// kept), and an image added by mistake is removed from view with a reason.
/// </summary>
public static class ImageEndpoints
{
    const string MismatchCode = "patient-mismatch";
    const string DuplicateCode = "duplicate";

    public static void MapImageEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/doctor").RequireAuthorization(Policies.DoctorOnly);

        g.MapPost("/patients/{id:guid}/images", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault, ILoggerFactory logs, CancellationToken ct) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var patient = await db.Patients.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, ct);
            if (patient is null) return Results.NotFound();
            if (!vault.Configured)
                return Results.Problem("Image storage has no encryption key configured, so files cannot be stored. Ask the administrator to set Storage:Keys.", statusCode: 503, title: "Storage not configured");
            if (!http.Request.HasFormContentType)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["file"] = ["Send the image as a form upload."] });
            var form = await http.Request.ReadFormAsync(ct);

            var errors = new Dictionary<string, string[]>();
            var kind = form["kind"].ToString();
            if (!Imaging.Kinds.Contains(kind)) errors["kind"] = ["Choose what the image is (for example periapical X-ray or intra-oral photo)."];
            var takenOn = ParseDate(form["takenOn"].ToString(), patient.DateOfBirth, time.Today, errors);
            var note = form["note"].ToString().Trim();
            if (note.Length > 500) errors["note"] = ["Keep the note under 500 characters."];
            var teeth = ParseTeeth(form["teeth"].ToString(), errors);
            Guid? visitId = null;
            if (!string.IsNullOrWhiteSpace(form["visitId"]))
            {
                if (!Guid.TryParse(form["visitId"], out var v) || !await db.Visits.AnyAsync(x => x.Id == v && x.PatientId == id, ct))
                    errors["visitId"] = ["That visit does not belong to this patient."];
                else visitId = v;
            }
            var file = form.Files.GetFile("file");
            if (file is null || file.Length == 0) errors["file"] = ["Choose an image or document (JPEG, PNG, WebP, PDF or DICOM)."];
            else if (file.Length > Imaging.MaxBytes) errors["file"] = [$"The file is larger than {Imaging.MaxBytes / (1024 * 1024)} MB."];
            var thumbFile = form.Files.GetFile("thumbnail");
            if (thumbFile is not null && thumbFile.Length > Imaging.MaxThumbBytes) errors["thumbnail"] = ["The preview image is too large."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var fileName = Scans.CleanFileName(file!.FileName);
            await using var upload = file.OpenReadStream();
            var info = Imaging.Inspect(upload, out var problem);
            if (info is null) return Results.ValidationProblem(new Dictionary<string, string[]> { ["file"] = [problem ?? "The file could not be read."] });
            if (info.Format == "pdf" && kind is not ("document" or "other"))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["kind"] = ["A PDF is filed as a document (or other). Export radiographs as DICOM, PNG or JPEG."] });

            // Photos: remove EXIF (with any GPS location), XMP, IPTC and comments before anything is stored.
            await using var clean = TempStream();
            bool metadataRemoved;
            int orientation;
            try { (metadataRemoved, orientation) = StripMetadata(info.Format, upload, clean); }
            catch (Exception e) when (e is ImageFormatException or EndOfStreamException)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["file"] = ["The image is damaged or incomplete and could not be stored."] });
            }
            var content = info.Format is "jpeg" or "png" or "webp" ? (Stream)clean : upload;
            if (content == clean)
            {
                // The cleaned copy must still be the same picture (same format and size).
                var recheck = Imaging.Inspect(clean, out _);
                if (recheck is null || recheck.Format != info.Format || recheck.Width != info.Width || recheck.Height != info.Height)
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["file"] = ["The image could not be prepared for storage; it may be damaged."] });
            }
            content.Position = 0;
            var sha = Convert.ToHexStringLower(await SHA256.HashDataAsync(content, ct));

            var duplicate = await db.Images.AsNoTracking().Where(x => x.PatientId == id && x.RemovedAt == null && x.Sha256 == sha)
                .Select(x => new { x.Id, x.TakenOn, x.Kind }).FirstOrDefaultAsync(ct);
            if (duplicate is not null)
                return Results.Json(new
                {
                    title = "Already in the record",
                    detail = $"This file is already in the record ({Imaging.KindLabel(duplicate.Kind)}, taken {duplicate.TakenOn.ToString("MMM d, yyyy", CultureInfo.InvariantCulture)}).",
                    code = DuplicateCode,
                    existingId = duplicate.Id,
                }, statusCode: 409);

            // DICOM: the patient written in the file must be the patient on screen, or the doctor confirms why not.
            string? check = null;
            string? mismatchReason = null;
            if (info.Dicom is { } d)
            {
                check = Imaging.CheckPatient(d, patient.FullName, patient.DateOfBirth);
                if (check == "mismatch")
                {
                    mismatchReason = form["mismatchReason"].ToString().Trim();
                    if (mismatchReason.Length == 0)
                        return Results.Json(new
                        {
                            title = "Different patient in the file",
                            detail = "The X-ray file names a different patient than this record. Check you chose the right patient and file.",
                            code = MismatchCode,
                            fileName = Imaging.ReadableDicomName(d.PatientName),
                            fileBirthDate = FormatDicomDate(d.PatientBirthDate),
                            recordName = patient.FullName,
                            recordBirthDate = patient.DateOfBirth?.ToString("yyyy-MM-dd"),
                        }, statusCode: 409);
                    if (mismatchReason.Length is < 10 or > 300)
                        return Results.ValidationProblem(new Dictionary<string, string[]> { ["mismatchReason"] = ["Explain why this file belongs to this patient (10 to 300 characters), for example \"name entered wrongly on the X-ray unit\"."] });
                    check = "confirmed";
                }
            }

            byte[]? thumb = null;
            if (thumbFile is not null && thumbFile.Length > 0)
            {
                await using var ts = thumbFile.OpenReadStream();
                var ms = new MemoryStream();
                await ts.CopyToAsync(ms, ct);
                var thumbError = Imaging.CheckThumbnail(ms);
                if (thumbError is not null) return Results.ValidationProblem(new Dictionary<string, string[]> { ["thumbnail"] = [thumbError] });
                var thumbInfo = Imaging.Inspect(ms, out _)!;
                var cleanThumb = new MemoryStream();
                try { StripMetadata(thumbInfo.Format, ms, cleanThumb); }
                catch (Exception e) when (e is ImageFormatException or EndOfStreamException)
                {
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["thumbnail"] = ["The preview image is damaged."] });
                }
                thumb = cleanThumb.ToArray();
            }

            var me = http.User.SubjectId();
            var now = time.UtcNow;
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var stored = await vault.StoreAsync(db, content, now, ct);
            Guid? thumbId = null;
            if (thumb is not null)
            {
                var (tf, tc) = vault.Prepare(thumb, now);
                db.StoredFiles.Add(tf);
                db.StoredFileChunks.AddRange(tc);
                thumbId = tf.Id;
            }
            var dicom = info.Dicom;
            var image = new PatientImage
            {
                PatientId = id,
                VisitId = visitId,
                Kind = kind,
                Teeth = teeth,
                TakenOn = takenOn,
                Note = note.Length == 0 ? null : note,
                FileName = fileName,
                Format = info.Format,
                MediaType = info.MediaType,
                SizeBytes = stored.Length,
                Sha256 = stored.Sha256,
                Width = info.Width,
                Height = info.Height,
                Orientation = orientation,
                MetadataRemoved = metadataRemoved,
                Modality = dicom?.Modality,
                TransferSyntax = dicom?.TransferSyntax,
                Photometric = dicom?.Photometric,
                BitsStored = dicom?.BitsStored,
                Frames = dicom?.Frames,
                PixelSpacingRow = dicom?.SpacingRow,
                PixelSpacingCol = dicom?.SpacingCol,
                Viewable = dicom?.Viewable ?? info.Format is "jpeg" or "png" or "webp",
                PatientCheck = check,
                MismatchReason = mismatchReason,
                FileId = stored.Id,
                ThumbFileId = thumbId,
                UploadedBy = me,
                UploadedAt = now,
            };
            db.Images.Add(image);
            AuditLog.Add(db, http.User, "ImageUploaded", "PatientImage", image.Id, $"{info.Format} {kind}{(check == "confirmed" ? " patient-mismatch-confirmed" : "")}");
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            if (check == "confirmed")
                logs.CreateLogger("Clinic.Imaging").LogWarning("Image {ImageId} stored after the doctor confirmed a DICOM patient mismatch", image.Id);

            var name = await db.StaffUsers.Where(u => u.Id == me).Select(u => u.FullName).FirstOrDefaultAsync(ct);
            return Results.Created($"/api/doctor/images/{image.Id}", Dto(image, name, null, 0, default, 0, http.User));
        })
        .DisableAntiforgery()
        .WithMetadata(new RequestSizeLimitAttribute(Imaging.MaxBytes + 2 * 1024 * 1024))
        .WithMetadata(new RequestFormLimitsAttribute { MultipartBodyLengthLimit = Imaging.MaxBytes + 2 * 1024 * 1024 });

        g.MapGet("/patients/{id:guid}/images", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var patient = await db.Patients.AsNoTracking().Where(p => p.Id == id)
                .Select(p => new { p.Id, p.Code, p.FullName, p.DateOfBirth }).FirstOrDefaultAsync();
            if (patient is null) return Results.NotFound();
            var rows = await db.Images.AsNoTracking().Where(x => x.PatientId == id)
                .OrderByDescending(x => x.TakenOn).ThenByDescending(x => x.UploadedAt).ToListAsync();
            var names = await Names(db, rows.Select(r => r.UploadedBy));
            var visitIds = rows.Where(r => r.VisitId is not null).Select(r => r.VisitId!.Value).Distinct().ToList();
            var visits = await VisitLabels(db, visitIds, time);
            var ids = rows.Select(r => r.Id).ToList();
            var corrections = await db.ImageCorrections.AsNoTracking().Where(c => ids.Contains(c.ImageId))
                .GroupBy(c => c.ImageId).Select(gr => new { gr.Key, Count = gr.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count);
            var marks = await LatestAnnotations(db, ids);
            var shared = await ActiveShares(db, ids);
            AuditLog.Add(db, http.User, "PatientImagesViewed", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                patient = new { id = patient.Id, code = patient.Code, fullName = patient.FullName, dateOfBirth = patient.DateOfBirth?.ToString("yyyy-MM-dd"), phone = (string?)null, email = (string?)null },
                images = rows.Where(r => r.RemovedAt is null).Select(r => Dto(r, names.GetValueOrDefault(r.UploadedBy), r.VisitId is { } v ? visits.GetValueOrDefault(v) : null, corrections.GetValueOrDefault(r.Id), marks.GetValueOrDefault(r.Id), shared.GetValueOrDefault(r.Id), http.User)),
                removed = rows.Count(r => r.RemovedAt is not null),
            });
        });

        g.MapGet("/images/{imageId:guid}", async (Guid imageId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var image = await db.Images.AsNoTracking().FirstOrDefaultAsync(x => x.Id == imageId);
            if (image is null || image.RemovedAt is not null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, image.PatientId, time.UtcNow)) return Results.Forbid();
            var history = await db.ImageCorrections.AsNoTracking().Where(c => c.ImageId == imageId).OrderByDescending(c => c.ChangedAt).ToListAsync();
            var names = await Names(db, history.Select(h => h.ChangedBy).Append(image.UploadedBy));
            var visit = image.VisitId is { } v ? (await VisitLabels(db, [v], time)).GetValueOrDefault(v) : null;
            var mark = (await LatestAnnotations(db, [imageId])).GetValueOrDefault(imageId);
            var sharedNow = (await ActiveShares(db, [imageId])).GetValueOrDefault(imageId);
            return Results.Ok(new
            {
                image = Dto(image, names.GetValueOrDefault(image.UploadedBy), visit, history.Count, mark, sharedNow, http.User),
                corrections = history.Select(h => new
                {
                    h.Id,
                    changedAt = h.ChangedAt,
                    changedBy = names.GetValueOrDefault(h.ChangedBy) ?? "Unknown",
                    changes = DescribeCorrection(h.Before, h.After),
                }),
            });
        });

        g.MapGet("/images/{imageId:guid}/file", async (Guid imageId, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault, ILoggerFactory logs, CancellationToken ct) =>
        {
            var image = await db.Images.AsNoTracking().FirstOrDefaultAsync(x => x.Id == imageId, ct);
            if (image is null || image.RemovedAt is not null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, image.PatientId, time.UtcNow)) return Results.Forbid();
            AuditLog.Add(db, http.User, http.Request.Query["download"] == "1" ? "ImageDownloaded" : "ImageViewed", "PatientImage", image.Id);
            await db.SaveChangesAsync(ct);
            return await StreamFile(http, db, vault, image.FileId, image.MediaType, image.SizeBytes, image.Sha256, image.FileName, logs, ct);
        });

        g.MapGet("/images/{imageId:guid}/thumb", async (Guid imageId, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault, ILoggerFactory logs, CancellationToken ct) =>
        {
            var image = await db.Images.AsNoTracking().FirstOrDefaultAsync(x => x.Id == imageId, ct);
            if (image is null || image.RemovedAt is not null || image.ThumbFileId is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, image.PatientId, time.UtcNow)) return Results.Forbid();
            var thumb = await db.StoredFiles.AsNoTracking().FirstOrDefaultAsync(f => f.Id == image.ThumbFileId, ct);
            if (thumb is null) return Results.NotFound();
            var bytes = await vault.ReadAllAsync(db, thumb.Id, ct);
            http.Response.Headers.CacheControl = "no-store";
            var type = Imaging.Inspect(new MemoryStream(bytes), out _)?.MediaType ?? "application/octet-stream";
            return Results.Bytes(bytes, type);
        });

        g.MapPut("/images/{imageId:guid}", async (Guid imageId, CorrectImageRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var image = await db.Images.FirstOrDefaultAsync(x => x.Id == imageId);
            if (image is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, image.PatientId, time.UtcNow)) return Results.Forbid();
            if (image.RemovedAt is not null) return Results.Conflict(new { title = "This image was removed and can no longer be changed." });
            var dob = await db.Patients.Where(p => p.Id == image.PatientId).Select(p => p.DateOfBirth).FirstAsync();

            var errors = new Dictionary<string, string[]>();
            var kind = body.Kind ?? "";
            if (!Imaging.Kinds.Contains(kind)) errors["kind"] = ["Choose what the image is."];
            else if (image.Format == "pdf" && kind is not ("document" or "other")) errors["kind"] = ["A PDF is filed as a document (or other)."];
            var takenOn = ParseDate(body.TakenOn ?? "", dob, time.Today, errors);
            var teeth = ValidateTeeth(body.Teeth ?? [], errors);
            var note = body.Note?.Trim() ?? "";
            if (note.Length > 500) errors["note"] = ["Keep the note under 500 characters."];
            if (body.VisitId is { } vid && !await db.Visits.AnyAsync(v => v.Id == vid && v.PatientId == image.PatientId))
                errors["visitId"] = ["That visit does not belong to this patient."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var before = Snapshot(image);
            image.Kind = kind;
            image.Teeth = teeth;
            image.TakenOn = takenOn;
            image.VisitId = body.VisitId;
            image.Note = note.Length == 0 ? null : note;
            var after = Snapshot(image);
            if (before == after)
            {
                if (body.Version != image.Version)
                    return Results.Problem("This image was changed from another window. Reload to see the latest version.", statusCode: 409, title: "Changed elsewhere");
                return Results.Ok(new { version = image.Version, changed = false });
            }
            db.Entry(image).Property(x => x.Version).OriginalValue = body.Version;
            db.ImageCorrections.Add(new ImageCorrection { ImageId = image.Id, Before = before, After = after, ChangedBy = http.User.SubjectId(), ChangedAt = time.UtcNow });
            AuditLog.Add(db, http.User, "ImageCorrected", "PatientImage", image.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException)
            {
                return Results.Problem("This image was changed from another window. Reload to see the latest version.", statusCode: 409, title: "Changed elsewhere");
            }
            return Results.Ok(new { version = image.Version, changed = true });
        });

        g.MapPost("/images/{imageId:guid}/remove", async (Guid imageId, RemoveImageRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var image = await db.Images.FirstOrDefaultAsync(x => x.Id == imageId);
            if (image is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, image.PatientId, time.UtcNow)) return Results.Forbid();
            if (!(image.UploadedBy == http.User.SubjectId() || Clinical.IsClinicalLead(http.User))) return Results.Forbid();
            if (image.RemovedAt is not null) return Results.Conflict(new { title = "This image was already removed." });
            var reason = body.Reason?.Trim() ?? "";
            if (reason.Length is < 5 or > 300)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["reason"] = ["Give a reason (5 to 300 characters), for example \"wrong patient\"."] });
            image.RemovedAt = time.UtcNow;
            image.RemovedBy = http.User.SubjectId();
            image.RemovedReason = reason;
            AuditLog.Add(db, http.User, "ImageRemoved", "PatientImage", image.Id);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }

    /// <summary>Streams a vault file to the response, decrypting chunk by chunk. A failed integrity check is never served as content.</summary>
    internal static async Task<IResult> StreamFile(HttpContext http, ClinicDbContext db, FileVault vault, Guid fileId, string mediaType, long length, string sha, string fileName, ILoggerFactory logs, CancellationToken ct)
    {
        var res = http.Response;
        res.ContentType = mediaType;
        res.ContentLength = length;
        res.Headers.CacheControl = "no-store";
        res.Headers.ETag = $"\"{sha}\"";
        res.Headers.XContentTypeOptions = "nosniff";
        var download = http.Request.Query["download"] == "1";
        var disposition = new Microsoft.Net.Http.Headers.ContentDispositionHeaderValue(download ? "attachment" : "inline");
        disposition.SetHttpFileName(fileName);
        res.Headers.ContentDisposition = disposition.ToString();
        try
        {
            await vault.CopyToAsync(db, fileId, res.Body, ct);
        }
        catch (VaultIntegrityException e)
        {
            logs.CreateLogger("Clinic.Vault").LogError("Integrity check failed for stored file {FileId}: {Message}", fileId, e.Message);
            if (!res.HasStarted)
            {
                res.ContentLength = null;
                res.Headers.Remove("Content-Disposition");
                res.Headers.Remove("ETag");
                return Results.Problem("The stored file failed its integrity check and was not shown. Report this to the administrator.", statusCode: 500, title: "File damaged");
            }
            http.Abort();
        }
        return Results.Empty;
    }

    static FileStream TempStream() =>
        new(Path.Combine(Path.GetTempPath(), $"dc-img-{Guid.NewGuid():N}.tmp"), FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.DeleteOnClose);

    /// <summary>Copies a photo without metadata. Other formats are left as they are (nothing is written).</summary>
    static (bool Removed, int Orientation) StripMetadata(string format, Stream input, Stream output)
    {
        switch (format)
        {
            case "jpeg": return Imaging.StripJpegMetadata(input, output);
            case "png": return (Imaging.StripPngMetadata(input, output), 1);
            case "webp": return (Imaging.StripWebpMetadata(input, output), 1);
            default: return (false, 1);
        }
    }

    static DateOnly ParseDate(string value, DateOnly? dob, DateOnly today, Dictionary<string, string[]> errors)
    {
        if (!DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
            errors["takenOn"] = ["Enter the date the image was taken."];
        else if (d > today) errors["takenOn"] = ["The date cannot be in the future."];
        else if (dob is { } b && d < b) errors["takenOn"] = ["The date is before the patient's date of birth."];
        return d;
    }

    static int[] ParseTeeth(string value, Dictionary<string, string[]> errors)
    {
        var parts = value.Split([',', ' '], StringSplitOptions.RemoveEmptyEntries);
        var teeth = new List<int>();
        foreach (var p in parts)
        {
            if (!int.TryParse(p, NumberStyles.None, CultureInfo.InvariantCulture, out var t)) { errors["teeth"] = ["Teeth are FDI numbers such as 16 or 36."]; return []; }
            teeth.Add(t);
        }
        return ValidateTeeth(teeth, errors);
    }

    static int[] ValidateTeeth(IEnumerable<int> teeth, Dictionary<string, string[]> errors)
    {
        var list = teeth.Distinct().ToList();
        if (list.Count > 32) { errors["teeth"] = ["Choose at most 32 teeth."]; return []; }
        var bad = list.Where(t => !Fdi.IsValid(t)).ToList();
        if (bad.Count > 0) { errors["teeth"] = [$"Not an FDI tooth number: {string.Join(", ", bad)}."]; return []; }
        return [.. list.Order()];
    }

    static string? FormatDicomDate(string? da) =>
        DateOnly.TryParseExact(da ?? "", "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d.ToString("yyyy-MM-dd") : null;

    static readonly JsonSerializerOptions SnapshotJson = new(JsonSerializerDefaults.Web);

    static string Snapshot(PatientImage x) => JsonSerializer.Serialize(new
    {
        kind = x.Kind,
        teeth = x.Teeth,
        takenOn = x.TakenOn.ToString("yyyy-MM-dd"),
        visitId = x.VisitId,
        note = x.Note,
    }, SnapshotJson);

    /// <summary>Readable lines for a correction ("Kind: Bitewing X-ray → Periapical X-ray"). Notes are not repeated, only that they changed.</summary>
    internal static List<string> DescribeCorrection(string beforeJson, string afterJson)
    {
        using var b = JsonDocument.Parse(beforeJson);
        using var a = JsonDocument.Parse(afterJson);
        string S(JsonDocument d, string p) => d.RootElement.TryGetProperty(p, out var v) ? (v.ValueKind == JsonValueKind.Null ? "" : v.ToString()) : "";
        string Teeth(JsonDocument d) => d.RootElement.TryGetProperty("teeth", out var v) && v.ValueKind == JsonValueKind.Array && v.GetArrayLength() > 0
            ? string.Join(", ", v.EnumerateArray().Select(t => t.GetInt32())) : "none";
        var lines = new List<string>();
        if (S(b, "kind") != S(a, "kind")) lines.Add($"Kind: {Imaging.KindLabel(S(b, "kind"))} → {Imaging.KindLabel(S(a, "kind"))}");
        if (Teeth(b) != Teeth(a)) lines.Add($"Teeth: {Teeth(b)} → {Teeth(a)}");
        if (S(b, "takenOn") != S(a, "takenOn")) lines.Add($"Date taken: {S(b, "takenOn")} → {S(a, "takenOn")}");
        if (S(b, "visitId") != S(a, "visitId")) lines.Add(S(a, "visitId").Length == 0 ? "Visit link removed" : "Linked to a different visit");
        if (S(b, "note") != S(a, "note")) lines.Add("Note changed");
        return lines;
    }

    internal static async Task<Dictionary<Guid, string>> Names(ClinicDbContext db, IEnumerable<Guid> ids)
    {
        var list = ids.Distinct().ToList();
        return await db.StaffUsers.Where(u => list.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName);
    }

    static async Task<Dictionary<Guid, string>> VisitLabels(ClinicDbContext db, List<Guid> ids, ClinicTime time)
    {
        if (ids.Count == 0) return [];
        var rows = await db.Visits.AsNoTracking().Where(v => ids.Contains(v.Id))
            .Select(v => new { v.Id, v.Appointment!.StartsAt }).ToListAsync();
        return rows.ToDictionary(r => r.Id, r => time.LocalDate(r.StartsAt).ToString("MMM d, yyyy", CultureInfo.InvariantCulture));
    }

    /// <summary>The newest measurement version of each image and how many items it holds.</summary>
    /// <summary>How many active portal shares show each image (as the image or as its "before").</summary>
    static async Task<Dictionary<Guid, int>> ActiveShares(ClinicDbContext db, List<Guid> ids) =>
        (await db.ImageShares.AsNoTracking().Where(s => s.WithdrawnAt == null && (ids.Contains(s.ImageId) || (s.CompareImageId != null && ids.Contains(s.CompareImageId.Value))))
            .Select(s => new { s.ImageId, s.CompareImageId }).ToListAsync())
        .SelectMany(s => s.CompareImageId is { } c ? new[] { s.ImageId, c } : [s.ImageId])
        .Where(ids.Contains).GroupBy(x => x).ToDictionary(g => g.Key, g => g.Count());

    static async Task<Dictionary<Guid, (int Version, int Items)>> LatestAnnotations(ClinicDbContext db, List<Guid> ids) =>
        (await db.ImageAnnotations.AsNoTracking().Where(a => ids.Contains(a.ImageId))
            .GroupBy(a => a.ImageId)
            .Select(gr => gr.OrderByDescending(a => a.Number).Select(a => new { a.ImageId, a.Number, a.ItemCount }).First())
            .ToListAsync()).ToDictionary(x => x.ImageId, x => (x.Number, x.ItemCount));

    static object Dto(PatientImage x, string? uploadedByName, string? visitLabel, int corrections, (int Version, int Items) marks, int sharedNow, System.Security.Claims.ClaimsPrincipal user) => new
    {
        x.Id,
        x.Kind,
        kindLabel = Imaging.KindLabel(x.Kind),
        radiograph = Imaging.Radiographs.Contains(x.Kind),
        x.Teeth,
        takenOn = x.TakenOn.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        x.Note,
        x.FileName,
        x.Format,
        x.MediaType,
        x.SizeBytes,
        x.Width,
        x.Height,
        x.Orientation,
        x.MetadataRemoved,
        dicom = x.Format == "dicom" ? new
        {
            x.Modality,
            x.TransferSyntax,
            syntaxName = x.TransferSyntax is null ? null : Imaging.SyntaxName(x.TransferSyntax),
            x.Photometric,
            x.BitsStored,
            x.Frames,
            pixelSpacing = x.PixelSpacingRow is { } r ? new[] { r, x.PixelSpacingCol ?? r } : null,
        } : null,
        x.Viewable,
        x.PatientCheck,
        x.MismatchReason,
        hasThumb = x.ThumbFileId is not null,
        x.VisitId,
        visitLabel,
        x.Sha256,
        uploadedBy = uploadedByName ?? "Unknown",
        x.UploadedAt,
        x.Version,
        corrections,
        annotationVersion = marks.Version,
        measurements = marks.Items,
        // Active shares with the patient portal (Phase 4d).
        sharedWithPatient = sharedNow,
        shareable = ImageShares.Shareable(x),
        canRemove = x.UploadedBy == user.SubjectId() || Clinical.IsClinicalLead(user),
    };
}
