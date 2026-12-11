using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

/// <summary>
/// Read-only audit review for the clinical lead (the doctor with the staff-management permission).
/// Audit rows never contain clinical text; viewing the audit is itself audited.
/// </summary>
public static class AuditEndpoints
{
    public static IEndpointRouteBuilder MapAuditEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/audit").RequireAuthorization(Policies.StaffProvisioning);

        g.MapGet("/", async (string? action, Guid? actorId, string? entityId, string? from, string? to, long? before, int? take,
            HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var q = db.Audit.AsNoTracking();
            if (!string.IsNullOrWhiteSpace(action)) q = q.Where(a => a.Action == action);
            if (actorId is { } actor) q = q.Where(a => a.ActorId == actor);
            if (!string.IsNullOrWhiteSpace(entityId)) q = q.Where(a => a.EntityId == entityId.Trim());
            if (from is not null)
            {
                if (!Validation.TryDate(from, out var f)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["from"] = ["Use yyyy-MM-dd."] });
                var start = time.DayRange(f).Start;
                q = q.Where(a => a.At >= start);
            }
            if (to is not null)
            {
                if (!Validation.TryDate(to, out var t)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["to"] = ["Use yyyy-MM-dd."] });
                var end = time.DayRange(t).End;
                q = q.Where(a => a.At < end);
            }
            if (before is { } b) q = q.Where(a => a.Id < b);
            var size = Math.Clamp(take ?? 100, 1, 200);
            var rows = await q.OrderByDescending(a => a.Id).Take(size + 1).ToListAsync();
            var hasMore = rows.Count > size;
            if (hasMore) rows.RemoveAt(rows.Count - 1);

            var names = await Clinical.StaffNames(db);
            var patientIds = rows.Where(r => r.Entity == "Patient" && Guid.TryParse(r.EntityId, out _)).Select(r => Guid.Parse(r.EntityId!)).Distinct().ToList();
            var codes = await db.Patients.AsNoTracking().Where(p => patientIds.Contains(p.Id)).ToDictionaryAsync(p => p.Id.ToString(), p => p.Code);

            AuditLog.Add(db, http.User, "AuditViewed", "Audit");
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                items = rows.Select(r => new
                {
                    r.Id, r.At, r.ActorType, actorName = r.ActorId is { } id ? names.GetValueOrDefault(id) : null,
                    r.Action, r.Entity, r.EntityId, patientCode = r.EntityId is { } e ? codes.GetValueOrDefault(e) : null,
                    staffName = r.Entity == "StaffUser" && Guid.TryParse(r.EntityId, out var staffId) ? names.GetValueOrDefault(staffId) : null,
                    r.Detail,
                }),
                nextBefore = hasMore ? rows[^1].Id : (long?)null,
            });
        });

        g.MapGet("/actions", async (ClinicDbContext db) =>
            Results.Ok(await db.Audit.AsNoTracking().Select(a => a.Action).Distinct().OrderBy(a => a).ToListAsync()));

        // Break-glass review: every emergency access with its stated reason.
        g.MapGet("/emergency-access", async (HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var now = time.UtcNow;
            var rows = await db.EmergencyAccess.AsNoTracking()
                .Join(db.Doctors.Include(d => d.User), g => g.DoctorId, d => d.Id, (g, d) => new { g, doctorName = d.User.FullName })
                .Join(db.Patients, x => x.g.PatientId, p => p.Id, (x, p) => new
                {
                    x.g.Id, x.doctorName, patientId = p.Id, patientCode = p.Code, patientName = p.FullName,
                    x.g.Reason, x.g.GrantedAt, x.g.ExpiresAt, active = x.g.ExpiresAt > now,
                })
                .OrderByDescending(x => x.GrantedAt).Take(200).ToListAsync();
            AuditLog.Add(db, http.User, "EmergencyAccessReviewed", "Audit");
            await db.SaveChangesAsync();
            return Results.Ok(rows);
        });

        return app;
    }
}
