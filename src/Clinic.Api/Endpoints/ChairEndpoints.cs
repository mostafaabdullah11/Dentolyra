using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record ChairRequest(string? Name, Guid? BranchId, bool Active, int SortOrder, uint Version);
public sealed record UsualChairRequest(Guid DoctorId, Guid? ChairId);
public sealed record AppointmentChairRequest(Guid ChairId, uint Version);

/// <summary>Bookable chairs: set up in Settings, given to bookings automatically, changed by Reception for one booking.</summary>
public static class ChairEndpoints
{
    public static IEndpointRouteBuilder MapChairEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/chairs", async (ClinicDbContext db) =>
        {
            var branches = await Work.BranchNamesAsync(db);
            var chairs = await db.Chairs.AsNoTracking().OrderBy(c => c.BranchId).ThenByDescending(c => c.Active).ThenBy(c => c.SortOrder).ThenBy(c => c.Name).ToListAsync();
            var doctors = await db.Doctors.AsNoTracking().Include(d => d.User).Where(d => d.Active).OrderBy(d => d.User.FullName).ToListAsync();
            return Results.Ok(new
            {
                chairs = chairs.Select(c => new { c.Id, c.Name, c.BranchId, branch = branches.GetValueOrDefault(c.BranchId), c.Active, c.SortOrder, c.Version }),
                doctors = doctors.Select(d => new { d.Id, name = d.User.FullName, d.User.BranchId, d.ChairId }),
            });
        }).RequireAuthorization(Policies.AnyStaff);

        var g = app.MapGroup("/api/manage/chairs").RequirePermission(Permissions.SettingsManage);
        g.MapPost("/", (ChairRequest body, HttpContext http, ClinicDbContext db, Scheduling scheduling) => Save(null, body, http, db, scheduling));
        g.MapPut("/{id:guid}", (Guid id, ChairRequest body, HttpContext http, ClinicDbContext db, Scheduling scheduling) => Save(id, body, http, db, scheduling));

        g.MapPut("/usual", async (UsualChairRequest body, HttpContext http, ClinicDbContext db) =>
        {
            var d = await db.Doctors.Include(x => x.User).FirstOrDefaultAsync(x => x.Id == body.DoctorId && x.Active);
            if (d is null) return Say.Field("doctorId", "Choose a doctor.");
            if (body.ChairId is { } c && !await db.Chairs.AnyAsync(x => x.Id == c && x.Active && x.BranchId == d.User.BranchId))
                return Say.Field("chairId", "Choose a chair in the branch where this doctor works.");
            d.ChairId = body.ChairId;
            AuditLog.Add(db, http.User, "UsualChairChanged", "DoctorProfile", d.Id);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        app.MapPut("/api/appointments/{id:guid}/chair", async (Guid id, AppointmentChairRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var a = await AppointmentEndpoints.Full(db).FirstOrDefaultAsync(x => x.Id == id);
            if (a is null) return Results.NotFound();
            if (!AppointmentRules.Active.Contains(a.Status)) return Say.No("Too late", "This appointment is finished or cancelled.");
            var chair = await db.Chairs.FirstOrDefaultAsync(c => c.Id == body.ChairId && c.Active && c.BranchId == a.BranchId);
            if (chair is null) return Say.Field("chairId", "Choose a chair in the branch of this appointment.");
            db.Entry(a).Property(x => x.Version).OriginalValue = body.Version;
            a.ChairId = chair.Id;
            db.AppointmentEvents.Add(new AppointmentEvent { At = time.UtcNow, AppointmentId = a.Id, ActorType = Roles.Reception, ActorId = http.User.SubjectId(), Action = "ChairChanged", Reason = chair.Name });
            AuditLog.Add(db, http.User, "AppointmentChairChanged", "Appointment", a.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return AppointmentEndpoints.StaleResult(); }
            catch (DbUpdateException ex) when (Work.IsOverlap(ex)) { return Say.No("Chair taken", $"{chair.Name} is taken by another patient at this time. Choose another chair."); }
            return Results.Ok((await AppointmentEndpoints.Full(db).AsNoTracking().FirstAsync(x => x.Id == id)).ToDto(time, true));
        }).RequireAuthorization(Policies.ReceptionOnly);

        return app;
    }

    private static Task<IResult> Save(Guid? id, ChairRequest body, HttpContext http, ClinicDbContext db, Scheduling scheduling) =>
        Work.InTransactionAsync(db, async () =>
        {
            var check = new Check();
            var name = check.Text(body.Name, "name", "Name the chair, e.g. Chair 1.", 40, 1);
            check.That(body.SortOrder is >= 0 and <= 999, "sortOrder", "Use 0 to 999.");
            Chair? chair;
            if (id is { } existing)
            {
                chair = await db.Chairs.FirstOrDefaultAsync(c => c.Id == existing);
                if (chair is null) return Results.NotFound();
                db.Entry(chair).Property(c => c.Version).OriginalValue = body.Version;
            }
            else
            {
                check.That(body.BranchId is { } b && await db.Branches.AnyAsync(x => x.Id == b && x.Active), "branchId", "Choose a branch.");
                chair = new Chair { BranchId = body.BranchId ?? Guid.Empty };
                if (!check.Failed) db.Chairs.Add(chair);
            }
            if (check.Failed) return check.Result;
            var reseat = id is null || chair.Active != body.Active;
            (chair.Name, chair.Active, chair.SortOrder) = (name, body.Active, body.SortOrder);
            AuditLog.Add(db, http.User, id is null ? "ChairAdded" : "ChairChanged", "Chair", chair.Id);
            if (await Work.SaveAsync(db, "This branch already has a chair with this name.") is { } problem) return problem;
            if (!body.Active) await db.Doctors.Where(d => d.ChairId == chair.Id).ExecuteUpdateAsync(s => s.SetProperty(d => d.ChairId, (Guid?)null));
            var without = reseat ? await scheduling.SeatFutureAsync(chair.BranchId) : 0;
            return Results.Ok(new { chair.Id, bookingsWithoutChair = without });
        });
}
