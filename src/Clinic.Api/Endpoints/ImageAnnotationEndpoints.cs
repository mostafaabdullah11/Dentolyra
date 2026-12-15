using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Clinic.Api.Endpoints;

public sealed record SaveAnnotationsRequest(int BaseVersion, AnnotationContent? Content);

/// <summary>
/// Measurements and notes over an image (Phase 4b), saved as numbered versions that never change. A save names the
/// version it started from; if another save came first it is refused with the newest number, so nobody overwrites a
/// colleague's work without seeing it.
/// </summary>
public static class ImageAnnotationEndpoints
{
    public static void MapImageAnnotationEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/doctor/images/{imageId:guid}/annotations").RequireAuthorization(Policies.DoctorOnly);

        g.MapGet("", async (Guid imageId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var image = await db.Images.AsNoTracking().FirstOrDefaultAsync(x => x.Id == imageId);
            if (image is null || image.RemovedAt is not null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, image.PatientId, time.UtcNow)) return Results.Forbid();
            var sets = await db.ImageAnnotations.AsNoTracking().Where(a => a.ImageId == imageId).OrderByDescending(a => a.Number).ToListAsync();
            var names = await ImageEndpoints.Names(db, sets.Select(s => s.AuthorId));
            var latest = sets.FirstOrDefault();
            return Results.Ok(new
            {
                latest = latest is null ? null : Version(latest, names),
                versions = sets.Select(s => new { version = s.Number, author = names.GetValueOrDefault(s.AuthorId) ?? "Unknown", createdAt = s.CreatedAt, itemCount = s.ItemCount }),
            });
        });

        g.MapGet("/{number:int}", async (Guid imageId, int number, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var image = await db.Images.AsNoTracking().FirstOrDefaultAsync(x => x.Id == imageId);
            if (image is null || image.RemovedAt is not null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, image.PatientId, time.UtcNow)) return Results.Forbid();
            var set = await db.ImageAnnotations.AsNoTracking().FirstOrDefaultAsync(a => a.ImageId == imageId && a.Number == number);
            if (set is null) return Results.NotFound();
            var names = await ImageEndpoints.Names(db, [set.AuthorId]);
            return Results.Ok(Version(set, names));
        });

        g.MapPost("", async (Guid imageId, SaveAnnotationsRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var image = await db.Images.AsNoTracking().FirstOrDefaultAsync(x => x.Id == imageId);
            if (image is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, image.PatientId, time.UtcNow)) return Results.Forbid();
            if (image.RemovedAt is not null) return Results.Conflict(new { title = "This image was removed; its measurements can no longer change." });
            if (image.Format == "pdf") return Results.Conflict(new { title = "Documents cannot carry measurements." });

            var errors = new Dictionary<string, string[]>();
            var content = Annotations.Normalise(body.Content, image.Width, image.Height, errors);
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var latest = await db.ImageAnnotations.AsNoTracking().Where(a => a.ImageId == imageId).OrderByDescending(a => a.Number).FirstOrDefaultAsync();
            var current = latest?.Number ?? 0;
            if (body.BaseVersion != current) return ChangedElsewhere(current);
            var json = Annotations.Serialise(content);
            if (latest is not null && Annotations.Serialise(Annotations.Parse(latest.Content)) == json)
            {
                var same = await ImageEndpoints.Names(db, [latest.AuthorId]);
                return Results.Ok(Version(latest, same));
            }
            if (latest is null && content.Items is { Count: 0 } && content.Calibration is null)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["content"] = ["Draw a measurement or a note before saving."] });

            var set = new ImageAnnotationSet
            {
                ImageId = imageId,
                Number = current + 1,
                Content = json,
                ItemCount = content.Items?.Count ?? 0,
                AuthorId = http.User.SubjectId(),
                CreatedAt = time.UtcNow,
            };
            db.ImageAnnotations.Add(set);
            AuditLog.Add(db, http.User, "ImageAnnotationsSaved", "PatientImage", imageId, $"version {set.Number}");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException e) when (e.InnerException is PostgresException pg && (pg.SqlState == PostgresErrorCodes.UniqueViolation || pg.MessageText.StartsWith("immutable: measurement versions", StringComparison.Ordinal)))
            {
                var now = await db.ImageAnnotations.AsNoTracking().Where(a => a.ImageId == imageId).MaxAsync(a => (int?)a.Number) ?? 0;
                return ChangedElsewhere(now);
            }
            catch (DbUpdateException e) when (e.InnerException is PostgresException { MessageText: var m } && m.StartsWith("immutable: image", StringComparison.Ordinal))
            {
                return Results.Conflict(new { title = "This image was removed; its measurements can no longer change." });
            }
            var names = await ImageEndpoints.Names(db, [set.AuthorId]);
            return Results.Created($"/api/doctor/images/{imageId}/annotations/{set.Number}", Version(set, names));
        });
    }

    static IResult ChangedElsewhere(int latest) => Results.Json(new
    {
        type = "https://tools.ietf.org/html/rfc9110#section-15.5.10",
        title = "Changed elsewhere",
        status = 409,
        detail = $"Someone saved these measurements (version {latest}) while you were working. Open the newest version, then add your changes again.",
        latestVersion = latest,
    }, statusCode: 409, contentType: "application/problem+json");

    static object Version(ImageAnnotationSet s, Dictionary<Guid, string> names) => new
    {
        version = s.Number,
        author = names.GetValueOrDefault(s.AuthorId) ?? "Unknown",
        createdAt = s.CreatedAt,
        itemCount = s.ItemCount,
        content = Annotations.Parse(s.Content),
    };
}
