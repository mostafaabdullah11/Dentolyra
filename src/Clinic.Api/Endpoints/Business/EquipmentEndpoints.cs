using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

public sealed record EquipmentRequest(string? Name, string? Kind, string? SerialNumber, Guid BranchId, string? Location, int? ServiceEveryDays, string? NextServiceOn, bool Active, uint Version);
public sealed record EquipmentRecordRequest(string? Kind, string? On, string? DoneBy, string? Note, bool OutOfService);
public sealed record CycleRequest(Guid EquipmentId, string? Date, string? Time, string? Program, string? Load, string? Machine, string? Indicator, bool SporeTest, string? Note);
public sealed record SporeRequest(string? Result);

/// <summary>Equipment with its service log, and the sterilisation log of the autoclaves. Both logs are append-only.</summary>
public static class EquipmentEndpoints
{
    public const int ServiceSoonDays = 14;

    public static IEndpointRouteBuilder MapEquipmentEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/equipment").RequirePermission(Permissions.EquipmentLog, Permissions.EquipmentManage);

        g.MapGet("/", async (ClinicDbContext db, ClinicTime time) =>
        {
            var branches = await Work.BranchNamesAsync(db);
            var rows = await db.Equipment.AsNoTracking().OrderByDescending(e => e.Active).ThenBy(e => e.Name).ToListAsync();
            var serviced = await db.EquipmentRecords.Where(r => r.Kind == EquipmentRecord.Service).GroupBy(r => r.EquipmentId).Select(x => new { x.Key, On = x.Max(r => r.On) }).ToDictionaryAsync(x => x.Key, x => x.On);
            return Results.Ok(rows.Select(e => Dto(e, time, branches, serviced.TryGetValue(e.Id, out var on) ? on : null)));
        });

        g.MapGet("/{id:guid}/records", async (Guid id, ClinicDbContext db) =>
        {
            var names = await Clinical.StaffNames(db);
            var rows = await db.EquipmentRecords.AsNoTracking().Where(r => r.EquipmentId == id).OrderByDescending(r => r.Id).Take(100).ToListAsync();
            return Results.Ok(rows.Select(r => new { r.Id, r.Kind, on = r.On.ToString("yyyy-MM-dd"), r.DoneBy, r.Note, r.OutOfService, by = names.GetValueOrDefault(r.RecordedBy), r.RecordedAt }));
        });

        g.MapPost("/{id:guid}/records", async (Guid id, EquipmentRecordRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var check = new Check();
            var on = check.Date(body.On, "on");
            var note = check.Text(body.Note, "note", "Say what was found or done.", 300, 3);
            var doneBy = check.Optional(body.DoneBy, "doneBy", 120);
            check.That(EquipmentRecord.Kinds.Contains(body.Kind), "kind", "Choose what happened.").That(on <= time.Today, "on", "This date is in the future.");
            if (check.Failed) return check.Result;
            var e = await db.Equipment.FirstOrDefaultAsync(x => x.Id == id && x.Active);
            if (e is null) return Results.NotFound();
            Record(db, time, http, e, body.Kind!, on, doneBy, note, body.OutOfService);
            if (body.Kind == EquipmentRecord.Service && e.ServiceEveryDays is { } days) e.NextServiceOn = on.AddDays(days);
            AuditLog.Add(db, http.User, "EquipmentRecorded", "Equipment", id, $"{e.Name}: {body.Kind}");
            return await Work.SaveAsync(db) ?? Results.NoContent();
        });

        var manage = app.MapGroup("/api/equipment").RequirePermission(Permissions.EquipmentManage);
        manage.MapPost("/", (EquipmentRequest body, HttpContext http, ClinicDbContext db) => Save(null, body, http, db));
        manage.MapPut("/{id:guid}", (Guid id, EquipmentRequest body, HttpContext http, ClinicDbContext db) => Save(id, body, http, db));

        // ---------------- Sterilisation ----------------

        g.MapGet("/cycles", async (string? from, string? to, Guid? equipmentId, string? show, ClinicDbContext db, ClinicTime time) =>
        {
            var check = new Check();
            var first = check.OptionalDate(from, "from") ?? time.Today.AddDays(-30);
            var last = check.OptionalDate(to, "to") ?? time.Today;
            if (check.Failed) return check.Result;
            var (start, end) = (time.DayRange(first).Start, time.DayRange(last).End);
            // A spore test still waiting for its result is always shown, however old.
            var rows = await db.SterilizationCycles.AsNoTracking().Include(c => c.Equipment)
                .Where(c => (equipmentId == null || c.EquipmentId == equipmentId) && (show == "waiting" ? c.SporeTest == SterilizationCycle.Pending : c.At >= start && c.At < end))
                .OrderByDescending(c => c.At).Take(500).ToListAsync();
            var names = await Clinical.StaffNames(db);
            return Results.Ok(new { items = rows.Select(c => CycleDto(c, time, names)), waiting = await db.SterilizationCycles.CountAsync(c => c.SporeTest == SterilizationCycle.Pending) });
        });

        g.MapPost("/cycles", async (CycleRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var on = check.OptionalDate(body.Date, "date") ?? time.Today;
                var at = time.UtcNow;
                if (!string.IsNullOrWhiteSpace(body.Time))
                {
                    check.That(Validation.TryTime(body.Time, out var t), "time", "Enter a time like 14:30.");
                    at = time.ToUtc(on, t);
                }
                else check.That(on == time.Today, "time", "Enter the time.");
                var load = check.Text(body.Load, "load", "Say what was in the load.", 200, 3);
                var note = check.Optional(body.Note, "note", 300);
                check.That(at <= time.UtcNow, "time", "This is in the future.").That(at >= time.UtcNow.AddDays(-7), "date", "Record a cycle within a week.")
                    .That(SterilizationCycle.Programs.Contains(body.Program), "program", "Choose the program.")
                    .That(body.Machine is SterilizationCycle.Pass or SterilizationCycle.Fail, "machine", "Did the machine complete the cycle?")
                    .That(body.Indicator is SterilizationCycle.Pass or SterilizationCycle.Fail, "indicator", "Did the indicator change colour?");
                var e = await db.Equipment.AsNoTracking().FirstOrDefaultAsync(x => x.Id == body.EquipmentId && x.Active && x.Kind == Equipment.Autoclave);
                check.That(e is not null, "equipmentId", "Choose an autoclave.");
                if (check.Failed) return check.Result;
                // Test runs are how an autoclave is shown to work again; a normal load is not.
                if (e!.OutOfService && body.Program != SterilizationCycle.TestRun) return Say.No("Out of service", $"{e.Name} must not be used. Record the repair first, or run a test cycle.");
                var c = new SterilizationCycle
                {
                    EquipmentId = e.Id, At = at, Program = body.Program!, Load = load, Machine = body.Machine!, Indicator = body.Indicator!, SporeTest = body.SporeTest ? SterilizationCycle.Pending : SterilizationCycle.NotDone,
                    Note = note, By = http.User.SubjectId(), RecordedAt = time.UtcNow, Number = await Work.NumberAsync(db, time, "STE"),
                };
                db.SterilizationCycles.Add(c);
                AuditLog.Add(db, http.User, c.Passed ? "SterilizationRecorded" : "SterilizationFailed", "Sterilization", c.Id, c.Number);
                await db.SaveChangesAsync();
                return Results.Ok(new { c.Id, c.Number, c.Passed });
            }));

        // A failed spore test stops the autoclave and names every load since the last passed test.
        g.MapPost("/cycles/{id:guid}/spore-test", async (Guid id, SporeRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                if (body.Result is not (SterilizationCycle.Pass or SterilizationCycle.Fail)) return Say.Field("result", "Choose passed or failed.");
                var c = await db.SterilizationCycles.Include(x => x.Equipment).FirstOrDefaultAsync(x => x.Id == id);
                if (c is null) return Results.NotFound();
                if (c.SporeTest != SterilizationCycle.Pending) return Say.No("No result expected", c.SporeReadAt is null ? "No spore test was started with this cycle." : "The result was already recorded.");
                (c.SporeTest, c.SporeReadAt, c.SporeReadBy) = (body.Result, time.UtcNow, http.User.SubjectId());
                AuditLog.Add(db, http.User, "SporeTestRead", "Sterilization", id, $"{c.Number}: {body.Result}");
                var affected = new List<SterilizationCycle>();
                if (body.Result == SterilizationCycle.Fail)
                {
                    Record(db, time, http, c.Equipment, EquipmentRecord.Fault, time.Today, null, $"Spore test of cycle {c.Number} failed", outOfService: true);
                    var safe = await db.SterilizationCycles.Where(x => x.EquipmentId == c.EquipmentId && x.SporeTest == SterilizationCycle.Pass && x.At < c.At).MaxAsync(x => (DateTimeOffset?)x.At);
                    affected = await db.SterilizationCycles.AsNoTracking().Include(x => x.Equipment).Where(x => x.EquipmentId == c.EquipmentId && (safe == null || x.At > safe)).OrderByDescending(x => x.At).ToListAsync();
                }
                await db.SaveChangesAsync();
                var names = await Clinical.StaffNames(db);
                return Results.Ok(new { result = body.Result, affected = affected.Select(x => CycleDto(x, time, names)) });
            }));

        return app;
    }

    private static void Record(ClinicDbContext db, ClinicTime time, HttpContext http, Equipment e, string kind, DateOnly on, string? doneBy, string note, bool outOfService)
    {
        db.EquipmentRecords.Add(new EquipmentRecord { EquipmentId = e.Id, Kind = kind, On = on, DoneBy = doneBy, Note = note, OutOfService = outOfService, RecordedBy = http.User.SubjectId(), RecordedAt = time.UtcNow });
        // A fault or test can only stop it; a repair or service can also bring it back.
        e.OutOfService = outOfService || (e.OutOfService && (kind is EquipmentRecord.Fault or EquipmentRecord.Test));
    }

    /// <summary>Overdue, Soon or Ok; null when there is no fixed service.</summary>
    public static string? ServiceState(Equipment e, DateOnly today) => e.NextServiceOn is not { } next ? null : next < today ? "Overdue" : next <= today.AddDays(ServiceSoonDays) ? "Soon" : "Ok";

    private static object Dto(Equipment e, ClinicTime time, Dictionary<Guid, string> branches, DateOnly? lastService) => new
    {
        e.Id, e.Name, e.Kind, e.SerialNumber, e.BranchId, branch = branches[e.BranchId], e.Location, e.ServiceEveryDays, nextServiceOn = e.NextServiceOn?.ToString("yyyy-MM-dd"),
        lastServiceOn = lastService?.ToString("yyyy-MM-dd"), service = ServiceState(e, time.Today), e.OutOfService, e.Active, e.Version,
    };

    private static object CycleDto(SterilizationCycle c, ClinicTime time, Dictionary<Guid, string> names) => new
    {
        c.Id, c.Number, c.EquipmentId, equipment = c.Equipment.Name, date = time.Date(c.At), time = time.Time(c.At), c.Program, c.Load, c.Machine, c.Indicator, c.SporeTest, c.Note, c.Passed,
        by = names.GetValueOrDefault(c.By), sporeReadBy = c.SporeReadBy is { } r ? names.GetValueOrDefault(r) : null, sporeReadOn = c.SporeReadAt is { } at ? time.Date(at) : null,
    };

    private static async Task<IResult> Save(Guid? id, EquipmentRequest body, HttpContext http, ClinicDbContext db)
    {
        var check = new Check();
        var name = check.Text(body.Name, "name", "Enter a name.", 80);
        var serial = check.Optional(body.SerialNumber, "serialNumber", 60);
        var location = check.Optional(body.Location, "location", 60);
        var next = check.OptionalDate(body.NextServiceOn, "nextServiceOn");
        check.That(Equipment.Kinds.Contains(body.Kind), "kind", "Choose a kind.").That(body.ServiceEveryDays is null or (>= 1 and <= 3650), "serviceEveryDays", "Enter 1 to 3650 days, or leave it empty.")
            .That(await db.Branches.AnyAsync(b => b.Id == body.BranchId && b.Active), "branchId", "Choose a branch.");
        if (check.Failed) return check.Result;
        var e = id is { } known ? await db.Equipment.FirstOrDefaultAsync(x => x.Id == known) : new Equipment();
        if (e is null) return Results.NotFound();
        if (id is null) db.Equipment.Add(e); else db.Entry(e).Property(x => x.Version).OriginalValue = body.Version;
        (e.Name, e.Kind, e.SerialNumber, e.BranchId, e.Location, e.ServiceEveryDays, e.NextServiceOn, e.Active) = (name, body.Kind!, serial, body.BranchId, location, body.ServiceEveryDays, next, id is null || body.Active);
        AuditLog.Add(db, http.User, id is null ? "EquipmentAdded" : "EquipmentChanged", "Equipment", e.Id, name);
        return await Work.SaveAsync(db, "There is already equipment with this name at this branch.") ?? Results.Ok(new { e.Id });
    }
}
