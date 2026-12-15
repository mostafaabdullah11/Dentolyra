using System.Globalization;
using System.Security.Cryptography;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record RemoveScanRequest(string? Reason);

/// <summary>
/// The clinic's own 3D scans (STL / PLY / OBJ) in the patient record. The file is checked by parsing it before
/// anything is stored, encrypted in the file vault (1 MiB chunks in PostgreSQL, so the backup covers it), streamed back
/// without caching, and never changed; a scan added by mistake is removed from view with a reason.
/// </summary>
public static class ScanEndpoints
{
    public static void MapScanEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/doctor").RequireAuthorization(Policies.DoctorOnly);

        g.MapPost("/patients/{id:guid}/scans", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault, CancellationToken ct) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var patient = await db.Patients.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, ct);
            if (patient is null) return Results.NotFound();
            if (!http.Request.HasFormContentType)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["file"] = ["Send the scan as a form upload."] });
            var form = await http.Request.ReadFormAsync(ct);

            var errors = new Dictionary<string, string[]>();
            var kind = form["kind"].ToString();
            if (!Scans.Kinds.Contains(kind)) errors["kind"] = ["Choose what the scan shows (upper jaw, lower jaw, bite, both jaws or other)."];
            DateOnly captured = default;
            if (!DateOnly.TryParseExact(form["capturedOn"].ToString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out captured))
                errors["capturedOn"] = ["Enter the date the scan was taken."];
            else if (captured > time.Today) errors["capturedOn"] = ["The scan date cannot be in the future."];
            else if (patient.DateOfBirth is { } dob && captured < dob) errors["capturedOn"] = ["The scan date is before the patient's date of birth."];
            var note = form["note"].ToString().Trim();
            if (note.Length > 500) errors["note"] = ["Keep the note under 500 characters."];
            Guid? visitId = null;
            if (!string.IsNullOrWhiteSpace(form["visitId"]))
            {
                if (!Guid.TryParse(form["visitId"], out var v) || !await db.Visits.AnyAsync(x => x.Id == v && x.PatientId == id, ct))
                    errors["visitId"] = ["That visit does not belong to this patient."];
                else visitId = v;
            }
            var file = form.Files.GetFile("file");
            ScanInfo? info = null;
            if (file is null || file.Length == 0) errors["file"] = ["Choose a scan file (STL, PLY or OBJ)."];
            else if (file.Length > Scans.MaxBytes) errors["file"] = [$"The file is larger than {Scans.MaxBytes / (1024 * 1024)} MB."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var fileName = Scans.CleanFileName(file!.FileName);
            await using var stream = file.OpenReadStream();
            info = Scans.Inspect(stream, fileName, out var problem);
            if (info is null) return Results.ValidationProblem(new Dictionary<string, string[]> { ["file"] = [problem ?? "The file could not be read."] });

            stream.Position = 0;
            var sha = Convert.ToHexStringLower(await SHA256.HashDataAsync(stream, ct));
            var me = http.User.SubjectId();
            var scan = new PatientScan
            {
                PatientId = id,
                VisitId = visitId,
                Kind = kind,
                CapturedOn = captured,
                Note = note.Length == 0 ? null : note,
                FileName = fileName,
                Format = info.Format,
                Encoding = info.Encoding,
                SizeBytes = file.Length,
                Sha256 = sha,
                Triangles = info.Triangles,
                Vertices = info.Vertices,
                HasColor = info.HasColor,
                SizeX = Math.Round(info.Size[0], 3),
                SizeY = Math.Round(info.Size[1], 3),
                SizeZ = Math.Round(info.Size[2], 3),
                ChunkCount = (int)((file.Length + Scans.ChunkSize - 1) / Scans.ChunkSize),
                UploadedBy = me,
                UploadedAt = time.UtcNow,
            };

            // Chunks are written in small batches inside one transaction, so a large file never sits in memory whole.
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            if (vault.Configured)
            {
                // Phase 4: new scans are encrypted in the vault like images.
                var stored = await vault.StoreAsync(db, stream, scan.UploadedAt, ct);
                scan.FileId = stored.Id;
                scan.ChunkCount = stored.ChunkCount;
                db.Scans.Add(scan);
                AuditLog.Add(db, http.User, "ScanUploaded", "PatientScan", scan.Id, $"{info.Format} {info.Triangles} triangles");
                await db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
                var uploader = await db.StaffUsers.Where(u => u.Id == me).Select(u => u.FullName).FirstOrDefaultAsync(ct);
                return Results.Created($"/api/doctor/scans/{scan.Id}/file", Dto(scan, uploader, http.User));
            }
            db.Scans.Add(scan);
            await db.SaveChangesAsync(ct);
            stream.Position = 0;
            var index = 0;
            while (true)
            {
                var buffer = new byte[Scans.ChunkSize];
                var read = 0;
                int n;
                while (read < buffer.Length && (n = await stream.ReadAsync(buffer.AsMemory(read), ct)) > 0) read += n;
                if (read == 0) break;
                if (read < buffer.Length) Array.Resize(ref buffer, read);
                db.ScanChunks.Add(new ScanChunk { ScanId = scan.Id, Index = index++, Data = buffer });
                if (index % 8 == 0)
                {
                    await db.SaveChangesAsync(ct);
                    db.ChangeTracker.Clear();
                }
            }
            await db.SaveChangesAsync(ct);
            db.ChangeTracker.Clear();
            AuditLog.Add(db, http.User, "ScanUploaded", "PatientScan", scan.Id, $"{info.Format} {info.Triangles} triangles");
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            var name = await db.StaffUsers.Where(u => u.Id == me).Select(u => u.FullName).FirstOrDefaultAsync(ct);
            return Results.Created($"/api/doctor/scans/{scan.Id}/file", Dto(scan, name, http.User));
        })
        .DisableAntiforgery()
        .WithMetadata(new RequestSizeLimitAttribute(Scans.MaxBytes + 1024 * 1024))
        .WithMetadata(new RequestFormLimitsAttribute { MultipartBodyLengthLimit = Scans.MaxBytes + 1024 * 1024 });

        g.MapGet("/patients/{id:guid}/scans", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var patient = await db.Patients.AsNoTracking().Where(p => p.Id == id)
                .Select(p => new { p.Id, p.Code, p.FullName, p.DateOfBirth }).FirstOrDefaultAsync();
            if (patient is null) return Results.NotFound();
            var rows = await db.Scans.AsNoTracking().Where(s => s.PatientId == id)
                .OrderByDescending(s => s.CapturedOn).ThenByDescending(s => s.UploadedAt).ToListAsync();
            var ids = rows.Select(r => r.UploadedBy).Distinct().ToList();
            var names = await db.StaffUsers.Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName);
            AuditLog.Add(db, http.User, "PatientScansViewed", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                // Identity for the viewer's header (the right patient is always on screen); no contact details.
                patient = new { id = patient.Id, code = patient.Code, fullName = patient.FullName, dateOfBirth = patient.DateOfBirth?.ToString("yyyy-MM-dd"), phone = (string?)null, email = (string?)null },
                scans = rows.Where(r => r.RemovedAt is null).Select(r => Dto(r, names.GetValueOrDefault(r.UploadedBy), http.User)),
                removed = rows.Count(r => r.RemovedAt is not null),
            });
        });

        g.MapGet("/scans/{scanId:guid}/file", async (Guid scanId, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault, ILoggerFactory logs, CancellationToken ct) =>
        {
            var scan = await db.Scans.AsNoTracking().FirstOrDefaultAsync(s => s.Id == scanId, ct);
            if (scan is null || scan.RemovedAt is not null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, scan.PatientId, time.UtcNow)) return Results.Forbid();
            AuditLog.Add(db, http.User, "ScanViewed", "PatientScan", scan.Id);
            await db.SaveChangesAsync(ct);
            var mediaType = scan.Format switch { "stl" => "model/stl", "obj" => "model/obj", _ => "application/octet-stream" };
            if (scan.FileId is { } fileId)
                return await ImageEndpoints.StreamFile(http, db, vault, fileId, mediaType, scan.SizeBytes, scan.Sha256, scan.FileName, logs, ct);

            // Scans stored before the vault (Phase 3e) are plain chunks.
            var res = http.Response;
            res.ContentType = scan.Format switch { "stl" => "model/stl", "obj" => "model/obj", _ => "application/octet-stream" };
            res.ContentLength = scan.SizeBytes;
            res.Headers.CacheControl = "no-store";
            res.Headers.ETag = $"\"{scan.Sha256}\"";
            var download = http.Request.Query["download"] == "1";
            var disposition = new Microsoft.Net.Http.Headers.ContentDispositionHeaderValue(download ? "attachment" : "inline");
            disposition.SetHttpFileName(scan.FileName);
            res.Headers.ContentDisposition = disposition.ToString();
            await foreach (var data in db.ScanChunks.AsNoTracking().Where(c => c.ScanId == scanId).OrderBy(c => c.Index).Select(c => c.Data).AsAsyncEnumerable().WithCancellation(ct))
                await res.Body.WriteAsync(data, ct);
            return Results.Empty;
        });

        g.MapPost("/scans/{scanId:guid}/remove", async (Guid scanId, RemoveScanRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var scan = await db.Scans.FirstOrDefaultAsync(s => s.Id == scanId);
            if (scan is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, scan.PatientId, time.UtcNow)) return Results.Forbid();
            if (!(scan.UploadedBy == http.User.SubjectId() || Clinical.IsClinicalLead(http.User))) return Results.Forbid();
            if (scan.RemovedAt is not null) return Results.Conflict(new { title = "This scan was already removed." });
            var reason = body.Reason?.Trim() ?? "";
            if (reason.Length is < 5 or > 300)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["reason"] = ["Give a reason (5 to 300 characters), for example \"wrong patient\"."] });
            scan.RemovedAt = time.UtcNow;
            scan.RemovedBy = http.User.SubjectId();
            scan.RemovedReason = reason;
            AuditLog.Add(db, http.User, "ScanRemoved", "PatientScan", scan.Id);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }

    private static object Dto(PatientScan s, string? uploadedByName, System.Security.Claims.ClaimsPrincipal user) => new
    {
        s.Id,
        s.Kind,
        kindLabel = Scans.KindLabel(s.Kind),
        capturedOn = s.CapturedOn.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        s.Note,
        s.FileName,
        s.Format,
        s.Encoding,
        s.SizeBytes,
        s.Triangles,
        s.Vertices,
        s.HasColor,
        size = new[] { s.SizeX, s.SizeY, s.SizeZ },
        s.VisitId,
        s.Sha256,
        uploadedBy = uploadedByName ?? "Unknown",
        s.UploadedAt,
        canRemove = s.UploadedBy == user.SubjectId() || Clinical.IsClinicalLead(user),
    };
}
