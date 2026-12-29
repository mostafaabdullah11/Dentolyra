using System.Globalization;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Clinic.Api.Endpoints;

public sealed record ShareImageRequest(string? Note, Guid? CompareWithId, int? AnnotationVersion);
public sealed record WithdrawShareRequest(string? Reason);

/// <summary>
/// Images a dentist chooses to show the patient in the portal (Phase 4d), each with a note written for the patient.
/// Shares are kept for good: withdrawing one hides it from the portal at once and records who, when and why. The
/// portal reads files only through an active share of a linked patient, and every listing and opening is audited.
/// </summary>
public static class ImageShareEndpoints
{
    public static void MapImageShareEndpoints(this WebApplication app)
    {
        var doctor = app.MapGroup("/api/doctor").RequireAuthorization(Policies.DoctorOnly);

        doctor.MapGet("/patients/{id:guid}/image-shares", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var shares = await db.ImageShares.AsNoTracking().Where(s => s.PatientId == id).OrderByDescending(s => s.SharedAt).ToListAsync();
            var imageIds = shares.SelectMany(s => s.CompareImageId is { } c ? new[] { s.ImageId, c } : [s.ImageId]).Distinct().ToList();
            var removed = await db.Images.AsNoTracking().Where(i => imageIds.Contains(i.Id) && i.RemovedAt != null).Select(i => i.Id).ToListAsync();
            var names = await ImageEndpoints.Names(db, shares.Select(s => s.SharedBy).Concat(shares.Where(s => s.WithdrawnBy != null).Select(s => s.WithdrawnBy!.Value)));
            return Results.Ok(shares.Select(s => new
            {
                s.Id,
                s.ImageId,
                s.CompareImageId,
                annotationVersion = s.AnnotationNumber,
                s.Note,
                sharedBy = names.GetValueOrDefault(s.SharedBy) ?? "Unknown",
                s.SharedAt,
                s.WithdrawnAt,
                withdrawnBy = s.WithdrawnBy is { } w ? names.GetValueOrDefault(w) ?? "Unknown" : null,
                s.WithdrawnReason,
                s.FirstViewedAt,
                // Shown in the portal now: not withdrawn and both images still in the record.
                visible = s.WithdrawnAt == null && !removed.Contains(s.ImageId) && !(s.CompareImageId is { } c2 && removed.Contains(c2)),
            }));
        });

        doctor.MapPost("/images/{imageId:guid}/shares", async (Guid imageId, ShareImageRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var image = await db.Images.AsNoTracking().FirstOrDefaultAsync(x => x.Id == imageId);
            if (image is null || image.RemovedAt is not null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, image.PatientId, time.UtcNow)) return Results.Forbid();
            if (!ImageShares.Shareable(image))
                return Results.Conflict(new { title = "Only X-rays and photos that the browser can show can be shared with the patient." });

            var errors = new Dictionary<string, string[]>();
            var note = (body.Note ?? "").Trim();
            if (note.Length < ImageShares.NoteMin || note.Length > ImageShares.NoteMax)
                errors["note"] = [$"Write a note for the patient ({ImageShares.NoteMin} to {ImageShares.NoteMax} characters): what the image shows, in everyday words."];
            if (body.CompareWithId is { } cid)
            {
                var other = await db.Images.AsNoTracking().FirstOrDefaultAsync(x => x.Id == cid);
                if (other is null || other.PatientId != image.PatientId || other.Id == image.Id || !ImageShares.Shareable(other) || !ImageShares.SameGroup(image, other))
                    errors["compareWithId"] = ["Choose another X-ray (or photo, for a photo) of this patient to show with it."];
            }
            if (body.AnnotationVersion is { } n && !await db.ImageAnnotations.AnyAsync(a => a.ImageId == imageId && a.Number == n))
                errors["annotationVersion"] = ["That measurement version does not exist."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var share = new ImageShare
            {
                PatientId = image.PatientId,
                ImageId = image.Id,
                CompareImageId = body.CompareWithId,
                AnnotationNumber = body.AnnotationVersion,
                Note = note,
                SharedBy = http.User.SubjectId(),
                SharedAt = time.UtcNow,
            };
            db.ImageShares.Add(share);
            AuditLog.Add(db, http.User, "ImageShared", "PatientImage", image.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: "23505" })
            {
                return Results.Conflict(new { title = "This image is already shared with the patient. Withdraw that share to share it again with a new note." });
            }
            return Results.Created($"/api/doctor/image-shares/{share.Id}", new { share.Id });
        });

        doctor.MapPost("/image-shares/{shareId:guid}/withdraw", async (Guid shareId, WithdrawShareRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var share = await db.ImageShares.AsNoTracking().FirstOrDefaultAsync(s => s.Id == shareId);
            if (share is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, share.PatientId, time.UtcNow)) return Results.Forbid();
            if (share.WithdrawnAt is not null) return Results.Conflict(new { title = "This share was already withdrawn." });
            var reason = (body.Reason ?? "").Trim();
            if (reason.Length < ImageShares.ReasonMin || reason.Length > ImageShares.ReasonMax)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["reason"] = [$"Give a reason ({ImageShares.ReasonMin} to {ImageShares.ReasonMax} characters)."] });
            var now = time.UtcNow;
            var by = http.User.SubjectId();
            // One conditional update: of two withdrawals at the same moment exactly one wins, the other is told.
            await using var tx = await db.Database.BeginTransactionAsync();
            var changed = await db.ImageShares.Where(s => s.Id == shareId && s.WithdrawnAt == null)
                .ExecuteUpdateAsync(u => u.SetProperty(s => s.WithdrawnAt, now).SetProperty(s => s.WithdrawnBy, by).SetProperty(s => s.WithdrawnReason, reason));
            if (changed == 0) return Results.Conflict(new { title = "This share was already withdrawn." });
            AuditLog.Add(db, http.User, "ImageShareWithdrawn", "PatientImage", share.ImageId);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.NoContent();
        });

        var portal = app.MapGroup("/api/portal").RequireAuthorization(Policies.PatientOnly);

        portal.MapGet("/images", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await PortalEndpoints.IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            var shares = await db.ImageShares.AsNoTracking().Where(s => s.PatientId == patientId && s.WithdrawnAt == null).OrderByDescending(s => s.SharedAt).ToListAsync();
            var ids = shares.SelectMany(s => s.CompareImageId is { } c ? new[] { s.ImageId, c } : [s.ImageId]).Distinct().ToList();
            var images = await db.Images.AsNoTracking().Where(i => ids.Contains(i.Id) && i.RemovedAt == null).ToDictionaryAsync(i => i.Id);
            var names = await ImageEndpoints.Names(db, shares.Select(s => s.SharedBy));
            AuditLog.Add(db, http.User, "PortalImagesViewed", "Patient", patientId);
            await db.SaveChangesAsync();
            return Results.Ok(shares
                .Where(s => images.ContainsKey(s.ImageId) && (s.CompareImageId is not { } c || images.ContainsKey(c)))
                .Select(s => new
                {
                    s.Id,
                    s.Note,
                    sharedOn = time.Date(s.SharedAt),
                    dentist = names.GetValueOrDefault(s.SharedBy) ?? "Your dentist",
                    image = PortalDto(images[s.ImageId]),
                    compare = s.CompareImageId is { } c ? PortalDto(images[c]) : null,
                    hasMeasurements = s.AnnotationNumber is not null,
                    opened = s.FirstViewedAt is not null,
                }));
        });

        // which=image (the shared image) or which=compare (the one shown as "before").
        portal.MapGet("/images/{shareId:guid}/file", async (Guid shareId, string? which, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault, ILoggerFactory logs, CancellationToken ct) =>
        {
            var (share, image) = await Resolve(db, http, shareId, which, ct);
            if (share is null || image is null) return Results.NotFound();
            // Conditional, so two first openings at once record the earlier one and neither fails.
            if (which != "compare" && share.FirstViewedAt is null)
            {
                var now = time.UtcNow;
                await db.ImageShares.Where(s => s.Id == share.Id && s.FirstViewedAt == null).ExecuteUpdateAsync(u => u.SetProperty(s => s.FirstViewedAt, now), ct);
            }
            AuditLog.Add(db, http.User, "PortalImageOpened", "PatientImage", image.Id);
            await db.SaveChangesAsync(ct);
            return await ImageEndpoints.StreamFile(http, db, vault, image.FileId, image.MediaType, image.SizeBytes, image.Sha256, image.FileName, logs, ct);
        });

        portal.MapGet("/images/{shareId:guid}/thumb", async (Guid shareId, string? which, HttpContext http, ClinicDbContext db, FileVault vault, CancellationToken ct) =>
        {
            var (share, image) = await Resolve(db, http, shareId, which, ct);
            if (share is null || image?.ThumbFileId is not { } thumbId) return Results.NotFound();
            var bytes = await vault.ReadAllAsync(db, thumbId, ct);
            http.Response.Headers.CacheControl = "no-store";
            return Results.Bytes(bytes, Imaging.Inspect(new MemoryStream(bytes), out _)?.MediaType ?? "application/octet-stream");
        });

        // The measurement version frozen at sharing (only when the dentist chose to include it).
        portal.MapGet("/images/{shareId:guid}/measurements", async (Guid shareId, HttpContext http, ClinicDbContext db, CancellationToken ct) =>
        {
            var (share, image) = await Resolve(db, http, shareId, "image", ct);
            if (share is null || image is null || share.AnnotationNumber is not { } n) return Results.NotFound();
            var set = await db.ImageAnnotations.AsNoTracking().FirstOrDefaultAsync(a => a.ImageId == image.Id && a.Number == n, ct);
            if (set is null) return Results.NotFound();
            return Results.Ok(new { version = set.Number, content = Annotations.Parse(set.Content) });
        });
    }

    /// <summary>An active share of a patient linked to this account, and the image it asks for (both still in the record).</summary>
    static async Task<(ImageShare? Share, PatientImage? Image)> Resolve(ClinicDbContext db, HttpContext http, Guid shareId, string? which, CancellationToken ct)
    {
        var share = await db.ImageShares.AsNoTracking().FirstOrDefaultAsync(s => s.Id == shareId && s.WithdrawnAt == null, ct);
        if (share is null || !await PortalEndpoints.IsLinked(db, http.User.SubjectId(), share.PatientId, http.RequestServices.GetRequiredService<ClinicTime>())) return (null, null);
        var id = which == "compare" ? share.CompareImageId : share.ImageId;
        if (id is null) return (null, null);
        var ids = share.CompareImageId is { } c ? new[] { share.ImageId, c } : [share.ImageId];
        var images = await db.Images.AsNoTracking().Where(i => ids.Contains(i.Id)).ToListAsync(ct);
        // A share whose images were removed from the record is no longer shown.
        if (images.Count != ids.Length || images.Any(i => i.RemovedAt is not null)) return (null, null);
        return (share, images.First(i => i.Id == id));
    }

    /// <summary>What the portal needs to draw an image; no file name, uploader, hash or internal checks.</summary>
    static object PortalDto(PatientImage x) => new
    {
        x.Kind,
        kindLabel = Imaging.KindLabel(x.Kind),
        radiograph = Imaging.Radiographs.Contains(x.Kind),
        x.Teeth,
        takenOn = x.TakenOn.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        x.Format,
        x.MediaType,
        x.Width,
        x.Height,
        x.Orientation,
        pixelSpacing = x.PixelSpacingRow is { } r ? new[] { r, x.PixelSpacingCol ?? r } : null,
        hasThumb = x.ThumbFileId is not null,
    };
}
