using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

/// <summary>
/// Specialist care (Phase 7), for doctors only. Writing happens through the visit draft (PUT /api/visits/{id}/draft); these
/// endpoints serve the forms, the patient's records over time and the facts a dentist wants beside a periodontal diagnosis.
/// </summary>
public static class SpecialtyEndpoints
{
    /// <summary>Absent properties mean "not used", so the forms stay readable and small.</summary>
    static readonly JsonSerializerOptions FormsJson = new(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    public static IEndpointRouteBuilder MapSpecialtyEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/doctor").RequireAuthorization(Policies.DoctorOnly);

        g.MapGet("/specialties", () => Results.Json(SpecialtyForms.All, FormsJson));

        g.MapGet("/patients/{id:guid}/specialties", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var records = await SpecialtyRecords.LoadAsync(db, id, viewerUserId: http.User.SubjectId());
            // For a child's care: whether Reception checked a guardian's identity. No name or contact detail is stored for them.
            var guardian = await db.PortalLinks.Where(l => l.PatientId == id && l.Relationship != PortalRelationship.Self && l.RevokedAt == null && (l.EndsAt == null || l.EndsAt > time.UtcNow)).MaxAsync(l => (DateTimeOffset?)l.VerifiedAt);
            AuditLog.Add(db, http.User, "PatientSpecialtiesViewed", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                records = records.Select(r => SpecialtyRecords.Dto(r, time)),
                guardianVerifiedOn = guardian is { } at ? time.LocalDate(at).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : null,
            });
        });

        // Facts for the dentist's periodontal diagnosis: attachment loss from the last signed chart next to the bone level
        // measured on X-rays, tooth by tooth. No stage, grade or other conclusion is worked out from them.
        g.MapGet("/patients/{id:guid}/perio-evidence", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var exam = (await Clinical.PerioExams(db, time, id, take: 1)).FirstOrDefault();
            var images = await db.Images.AsNoTracking().Where(x => x.PatientId == id && x.RemovedAt == null)
                .Select(x => new { x.Id, x.Kind, x.TakenOn, x.PixelSpacingRow, x.PixelSpacingCol }).ToDictionaryAsync(x => x.Id);
            var imageIds = images.Keys.ToList();
            var sets = await db.ImageAnnotations.AsNoTracking().Where(a => imageIds.Contains(a.ImageId)).ToListAsync();
            var bone = sets.GroupBy(a => a.ImageId).Select(g => g.MaxBy(a => a.Number)!)
                .SelectMany(a => (Annotations.Parse(a.Content).Items ?? []).Where(i => i.Type == "boneLevel" && i.Tooth is not null).Select(i => (Image: images[a.ImageId], i.Tooth!.Value, Percent: BonePercent(i.Points!, images[a.ImageId].PixelSpacingCol, images[a.ImageId].PixelSpacingRow))))
                // Per tooth: the newest image, and on it the worst side.
                .GroupBy(x => x.Value).ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.Image.TakenOn).ThenByDescending(x => x.Percent).First());
            var charted = (exam?.Chart.Teeth ?? []).ToDictionary(t => t.Tooth);
            var missing = DentalChart.Replay((await Clinical.ChartEvents(db, time, id)).Select(e => e.ToEvent()))
                .Where(kv => Fdi.IsValidAdult(kv.Key) && kv.Value.Any(c => c.Condition == "missing" || (c.Condition == "extraction" && c.Status == DentalChart.Completed))).Select(kv => kv.Key).OrderBy(Perio.Order).ToList();
            AuditLog.Add(db, http.User, "PatientPerioViewed", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                exam = exam is null ? null : new { exam.VisitId, exam.Date, exam.DoctorName, exam.Summary },
                missingTeeth = missing,
                teeth = charted.Keys.Union(bone.Keys).OrderBy(Perio.Order).Select(t => new
                {
                    tooth = t,
                    maxPd = charted.TryGetValue(t, out var c) ? c.Pd.Max() : null,
                    interdentalCal = c is null ? null : Perio.Interdental.Select(s => Perio.Cal(c, s)).Max(),
                    mobility = c?.Mobility,
                    furcation = c?.Furcation.Max(),
                    bone = bone.TryGetValue(t, out var b) ? new { percent = b.Percent, imageId = b.Image.Id, imageKind = Imaging.KindLabel(b.Image.Kind), takenOn = b.Image.TakenOn.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) } : null,
                }),
            });
        });

        return app;
    }

    /// <summary>
    /// Bone loss as a share of the root, from the three points a dentist marked (cemento-enamel junction, bone crest, apex):
    /// the crest's distance along the root axis. The same calculation as <c>boneLevelOf</c> in the web viewer.
    /// </summary>
    public static int BonePercent(double[][] p, double? mmPerPixelX = null, double? mmPerPixelY = null)
    {
        double sx = mmPerPixelX ?? 1, sy = mmPerPixelY ?? 1;
        double ax = (p[2][0] - p[0][0]) * sx, ay = (p[2][1] - p[0][1]) * sy, cx = (p[1][0] - p[0][0]) * sx, cy = (p[1][1] - p[0][1]) * sy;
        var root = Math.Sqrt(ax * ax + ay * ay);
        if (root <= 0) return 0;
        return (int)Math.Round(Math.Clamp((cx * ax + cy * ay) / (root * root), 0, 1) * 100, MidpointRounding.AwayFromZero);
    }
}
