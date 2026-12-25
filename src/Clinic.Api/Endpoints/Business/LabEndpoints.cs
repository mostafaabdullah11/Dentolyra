using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

public sealed record LabRequest(string? Name, string? Phone, bool Active, uint Version);
public sealed record LabOrderRequest(Guid PatientId, Guid? DoctorId, Guid LabId, string? Work, int[]? Teeth, string? Material, string? Shade, string? Instructions, string? DueOn, decimal? Cost, uint Version);
public sealed record LabStepRequest(string? Action, string? On, string? Note, string? DueOn, decimal? Cost, uint Version);

/// <summary>
/// Work ordered from dental laboratories: what, for whom, where it is and when it must be back. A doctor sees their own
/// orders; the lab's price is for information (what is paid to a lab is recorded as an expense).
/// </summary>
public static class LabEndpoints
{
    private static readonly LabStatus[] Open = [LabStatus.Ordered, LabStatus.Sent, LabStatus.Received];

    public static IEndpointRouteBuilder MapLabEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/lab").RequirePermission(Permissions.LabManage);

        g.MapGet("/labs", async (ClinicDbContext db) =>
            Results.Ok(await db.Labs.AsNoTracking().OrderByDescending(l => l.Active).ThenBy(l => l.Name).Select(l => new { l.Id, l.Name, l.Phone, l.Active, l.Version }).ToListAsync()));
        g.MapPost("/labs", (LabRequest body, HttpContext http, ClinicDbContext db) => SaveLab(null, body, http, db));
        g.MapPut("/labs/{id:guid}", (Guid id, LabRequest body, HttpContext http, ClinicDbContext db) => SaveLab(id, body, http, db));

        // show = open (default), late, done, all.
        g.MapGet("/orders", async (string? show, string? q, int? skip, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var today = time.Today;
            var list = Visible(db, http).AsNoTracking().Include(o => o.Patient).Include(o => o.Lab).Include(o => o.Doctor).ThenInclude(d => d.User).AsQueryable();
            list = show switch
            {
                "late" => list.Where(o => (o.Status == LabStatus.Ordered || o.Status == LabStatus.Sent) && o.DueOn < today),
                "done" => list.Where(o => o.Status == LabStatus.Fitted || o.Status == LabStatus.Cancelled),
                "all" => list,
                _ => list.Where(o => Open.Contains(o.Status)),
            };
            var term = (q ?? "").Trim().ToLowerInvariant();
            if (term.Length > 0) list = list.Where(o => o.Number.ToLower().Contains(term) || o.Patient.FullName.ToLower().Contains(term) || o.Patient.Code.ToLower().Contains(term) || o.Lab.Name.ToLower().Contains(term));
            const int size = 50;
            var rows = await (show is "done" or "all" ? list.OrderByDescending(o => o.CreatedAt) : list.OrderBy(o => o.DueOn)).ThenBy(o => o.Id).Skip(Math.Max(0, skip ?? 0)).Take(size + 1).ToListAsync();
            var next = await NextVisits(db, time, rows.Select(o => o.PatientId));
            return Results.Ok(new { items = rows.Take(size).Select(o => Dto(o, time, next)), more = rows.Count > size });
        });

        g.MapGet("/orders/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) => await Detail(db, time, http, id) is { } d ? Results.Ok(d) : Results.NotFound());

        g.MapPost("/orders", async (LabOrderRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var o = new LabOrder { CreatedBy = http.User.SubjectId(), CreatedAt = time.UtcNow, PatientId = body.PatientId };
                var doctor = http.User.IsDoctor() ? http.User.DoctorId() : body.DoctorId;
                var known = http.User.IsDoctor() ? await Clinical.CanAccessPatient(db, http.User, body.PatientId, time.UtcNow) : await db.Patients.AnyAsync(p => p.Id == body.PatientId);
                if (await Fill(db, time, o, body, doctor, known, isNew: true) is { } refuse) return refuse;
                o.BranchId = await db.Doctors.Where(d => d.Id == o.DoctorId).Select(d => d.User.BranchId).FirstAsync();
                o.Number = await Work.NumberAsync(db, time, "LAB");
                db.LabOrders.Add(o);
                Event(db, time, http, o, "Ordered", null);
                AuditLog.Add(db, http.User, "LabOrdered", "LabOrder", o.Id, o.Number);
                await db.SaveChangesAsync();
                return Results.Created($"/api/lab/orders/{o.Id}", await Detail(db, time, http, o.Id));
            }));

        // Details can change until the work leaves the clinic; afterwards the lab has them on paper.
        g.MapPut("/orders/{id:guid}", async (Guid id, LabOrderRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var o = await Visible(db, http).FirstOrDefaultAsync(x => x.Id == id);
                if (o is null) return Results.NotFound();
                if (o.Status != LabStatus.Ordered) return Say.No("Already sent", "The lab already has this order. Call the lab, and write the change in a note when the work comes back.");
                if (await Fill(db, time, o, body, http.User.IsDoctor() ? o.DoctorId : body.DoctorId, patientKnown: true, isNew: false) is { } refuse) return refuse;
                db.Entry(o).Property(x => x.Version).OriginalValue = body.Version;
                Event(db, time, http, o, "Changed", null);
                AuditLog.Add(db, http.User, "LabOrderChanged", "LabOrder", o.Id, o.Number);
                await db.SaveChangesAsync();
                return Results.Ok(await Detail(db, time, http, id));
            }));

        g.MapPost("/orders/{id:guid}/step", async (Guid id, LabStepRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var o = await Visible(db, http).FirstOrDefaultAsync(x => x.Id == id);
                if (o is null) return Results.NotFound();
                var check = new Check();
                var note = check.Optional(body.Note, "note", 300);
                var on = check.OptionalDate(body.On, "on") ?? time.Today;
                var due = check.OptionalDate(body.DueOn, "dueOn");
                check.That(on <= time.Today, "on", "This date is in the future.").That(body.Cost is null || Money.IsPrice(body.Cost.Value), "cost", "Enter a price with at most two decimals.");
                // The earliest day this step can have happened.
                var after = body.Action switch { "received" => o.SentOn, "returned" or "fitted" => o.ReceivedOn, _ => null } ?? time.LocalDate(o.CreatedAt);
                check.That(on >= after, "on", $"This cannot be before {after:yyyy-MM-dd}.");
                string action;
                switch (body.Action)
                {
                    case "sent" when o.Status == LabStatus.Ordered:
                        (o.Status, o.SentOn, action) = (LabStatus.Sent, on, "Sent to the lab");
                        break;
                    case "received" when o.Status == LabStatus.Sent:
                        (o.Status, o.ReceivedOn, action) = (LabStatus.Received, on, "Back from the lab");
                        break;
                    case "returned" when o.Status == LabStatus.Received:
                        check.That(note is not null, "note", "Say what has to be corrected.").That(due is not null && due >= time.Today, "dueOn", "When must it be back?");
                        (o.Status, o.SentOn, o.ReceivedOn, o.DueOn, o.Returns, action) = (LabStatus.Sent, on, null, due ?? o.DueOn, o.Returns + 1, "Sent back for correction");
                        break;
                    case "fitted" when o.Status == LabStatus.Received:
                        (o.Status, o.FittedOn, action) = (LabStatus.Fitted, on, "Given to the patient");
                        break;
                    case "cancelled" when Open.Contains(o.Status):
                        check.That(note is not null, "note", "Say why it is cancelled.");
                        (o.Status, action) = (LabStatus.Cancelled, "Cancelled");
                        break;
                    case "sent" or "received" or "returned" or "fitted" or "cancelled":
                        return Say.No("Not possible now", $"This order is {StatusText(o.Status)}. Reload to see the latest state.");
                    default:
                        return Say.Field("action", "Choose what happened.");
                }
                if (check.Failed) return check.Result;
                if (body.Cost is not null) o.Cost = body.Cost;
                db.Entry(o).Property(x => x.Version).OriginalValue = body.Version;
                Event(db, time, http, o, action, note);
                AuditLog.Add(db, http.User, "LabOrderMoved", "LabOrder", o.Id, $"{o.Number}: {o.Status}");
                await db.SaveChangesAsync();
                return Results.Ok(await Detail(db, time, http, id));
            }));

        return app;
    }

    /// <summary>A doctor works with their own orders; Reception and the Manager with all.</summary>
    private static IQueryable<LabOrder> Visible(ClinicDbContext db, HttpContext http)
    {
        if (!http.User.IsDoctor()) return db.LabOrders;
        var me = http.User.DoctorId();
        return db.LabOrders.Where(o => o.DoctorId == me);
    }

    private static string StatusText(LabStatus s) => s switch { LabStatus.Ordered => "not sent yet", LabStatus.Sent => "at the lab", LabStatus.Received => "back in the clinic", LabStatus.Fitted => "finished", _ => "cancelled" };

    private static async Task<IResult?> Fill(ClinicDbContext db, ClinicTime time, LabOrder o, LabOrderRequest body, Guid? doctorId, bool patientKnown, bool isNew)
    {
        var check = new Check();
        var material = check.Optional(body.Material, "material", 60);
        var shade = check.Optional(body.Shade, "shade", 20);
        var instructions = check.Optional(body.Instructions, "instructions", 600);
        var due = check.Date(body.DueOn, "dueOn", "When must it be back?");
        var teeth = (body.Teeth ?? []).Distinct().Order().ToArray();
        check.That(patientKnown, "patientId", "Choose one of your patients.")
            .That(doctorId is not null && await db.Doctors.AnyAsync(d => d.Id == doctorId && d.Active), "doctorId", "Choose a doctor.")
            .That(await db.Labs.AnyAsync(l => l.Id == body.LabId && (l.Active || l.Id == o.LabId)), "labId", "Choose a lab.")
            .That(LabOrder.Works.Contains(body.Work), "work", "Choose what is made.")
            .That(teeth.Length <= 32 && teeth.All(Fdi.IsValid), "teeth", "Use FDI tooth numbers, like 11 or 46.")
            .That(body.Work != "Other" || instructions is not null, "instructions", "Describe what is made.")
            .That(due >= time.Today || (!isNew && due == o.DueOn), "dueOn", "This date has passed.")
            .That(body.Cost is null || Money.IsPrice(body.Cost.Value), "cost", "Enter a price with at most two decimals.");
        if (check.Failed) return check.Result;
        (o.DoctorId, o.LabId, o.Work, o.Teeth, o.Material, o.Shade, o.Instructions, o.DueOn, o.Cost) = (doctorId!.Value, body.LabId, body.Work!, teeth, material, shade, instructions, due, body.Cost);
        return null;
    }

    private static void Event(ClinicDbContext db, ClinicTime time, HttpContext http, LabOrder o, string action, string? note) =>
        db.LabOrderEvents.Add(new LabOrderEvent { OrderId = o.Id, At = time.UtcNow, By = http.User.SubjectId(), Action = action, Note = note });

    /// <summary>Each patient's next booking: the work should be back by then.</summary>
    private static async Task<Dictionary<Guid, DateTimeOffset>> NextVisits(ClinicDbContext db, ClinicTime time, IEnumerable<Guid> patients)
    {
        var ids = patients.Distinct().ToList();
        var now = time.UtcNow;
        return await db.Appointments.AsNoTracking().Where(a => a.PatientId != null && ids.Contains(a.PatientId.Value) && a.Status == AppointmentStatus.Confirmed && a.StartsAt >= now)
            .GroupBy(a => a.PatientId!.Value).Select(x => new { x.Key, At = x.Min(a => a.StartsAt) }).ToDictionaryAsync(x => x.Key, x => x.At);
    }

    private static object Dto(LabOrder o, ClinicTime time, Dictionary<Guid, DateTimeOffset> next)
    {
        var waiting = o.Status is LabStatus.Ordered or LabStatus.Sent;
        var visit = next.TryGetValue(o.PatientId, out var at) ? time.LocalDate(at) : (DateOnly?)null;
        return new
        {
            o.Id, o.Number, o.Version, status = o.Status.ToString(), patient = new { o.Patient.Id, o.Patient.Code, o.Patient.FullName }, o.DoctorId, doctor = o.Doctor.User.FullName, o.LabId, lab = o.Lab.Name, labPhone = o.Lab.Phone,
            o.Work, o.Teeth, o.Material, o.Shade, o.Instructions, dueOn = o.DueOn.ToString("yyyy-MM-dd"), sentOn = o.SentOn?.ToString("yyyy-MM-dd"), receivedOn = o.ReceivedOn?.ToString("yyyy-MM-dd"),
            fittedOn = o.FittedOn?.ToString("yyyy-MM-dd"), orderedOn = time.Date(o.CreatedAt), o.Returns, o.Cost, late = waiting && o.DueOn < time.Today,
            nextVisit = visit?.ToString("yyyy-MM-dd"), notBackInTime = waiting && visit is not null && o.DueOn > visit,
        };
    }

    private static async Task<object?> Detail(ClinicDbContext db, ClinicTime time, HttpContext http, Guid id)
    {
        var o = await Visible(db, http).AsNoTracking().Include(x => x.Patient).Include(x => x.Lab).Include(x => x.Doctor).ThenInclude(d => d.User).FirstOrDefaultAsync(x => x.Id == id);
        if (o is null) return null;
        var names = await Clinical.StaffNames(db);
        var events = await db.LabOrderEvents.AsNoTracking().Where(e => e.OrderId == id).OrderByDescending(e => e.Id).ToListAsync();
        return new
        {
            order = Dto(o, time, await NextVisits(db, time, [o.PatientId])), branch = (await Work.BranchNamesAsync(db))[o.BranchId],
            events = events.Select(e => new { e.Id, e.At, by = names.GetValueOrDefault(e.By), e.Action, e.Note }),
        };
    }

    private static async Task<IResult> SaveLab(Guid? id, LabRequest body, HttpContext http, ClinicDbContext db)
    {
        var check = new Check();
        var name = check.Text(body.Name, "name", "Enter a name.", 120);
        var phone = check.Optional(body.Phone, "phone", 20);
        if (check.Failed) return check.Result;
        var l = id is { } known ? await db.Labs.FirstOrDefaultAsync(x => x.Id == known) : new DentalLab();
        if (l is null) return Results.NotFound();
        if (id is null) db.Labs.Add(l); else db.Entry(l).Property(x => x.Version).OriginalValue = body.Version;
        (l.Name, l.Phone, l.Active) = (name, phone, id is null || body.Active);
        AuditLog.Add(db, http.User, id is null ? "LabAdded" : "LabChanged", "DentalLab", l.Id, name);
        return await Work.SaveAsync(db, "This lab is already on the list.") ?? Results.Ok(new { l.Id });
    }
}
