using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

/// <summary>FromTime/ToTime only for part of one day; without them whole days are blocked.</summary>
public sealed record TimeOffRequest(Guid? DoctorId, bool WholeClinic, string? From, string? To, string? FromTime, string? ToTime, string? Reason);
public sealed record WaitlistRequest(Guid PatientId, Guid? DoctorId, Guid ServiceId, Guid? AppointmentId, string? Note);
public sealed record WaitlistBookRequest(Guid DoctorId, string? Date, string? Time);
/// <summary>Fields left out stay as they are.</summary>
public sealed record ServiceRequestBody(string? Name, string? Description, int? DurationMinutes, bool? Active, int? SortOrder);

/// <summary>Time off and closures, visit lengths, the waiting list, and the handoff back to Reception after a visit.</summary>
public static class SchedulingEndpoints
{
    private static IResult Invalid(string field, string message) => Results.ValidationProblem(new Dictionary<string, string[]> { [field] = [message] });

    public static IEndpointRouteBuilder MapSchedulingEndpoints(this IEndpointRouteBuilder app)
    {
        MapTimeOff(app.MapGroup("/api/time-off").RequireAuthorization(Policies.Staff));
        MapReception(app.MapGroup("/api/reception").RequireAuthorization(Policies.ReceptionOnly));

        // Visit types and their lengths are a clinic-wide rule, so only the clinical lead changes them. Booked appointments keep their length.
        app.MapGet("/api/services", async (ClinicDbContext db) =>
            Results.Ok(await db.Services.AsNoTracking().OrderByDescending(s => s.Active).ThenBy(s => s.SortOrder).ThenBy(s => s.Name).Select(s => new { s.Id, s.Name, s.Description, s.DurationMinutes, s.Active, s.SortOrder }).ToListAsync()))
            .RequireAuthorization(Policies.StaffProvisioning);
        app.MapPost("/api/services", (ServiceRequestBody body, HttpContext http, ClinicDbContext db) => SaveService(null, body, http, db)).RequireAuthorization(Policies.DoctorOnly);
        app.MapPut("/api/services/{id:guid}", (Guid id, ServiceRequestBody body, HttpContext http, ClinicDbContext db) => SaveService(id, body, http, db)).RequireAuthorization(Policies.DoctorOnly);

        return app;
    }

    private static async Task<IResult> SaveService(Guid? id, ServiceRequestBody body, HttpContext http, ClinicDbContext db)
    {
        if (!Clinical.IsClinicalLead(http.User)) return Results.Problem("Only the clinical lead can change visit types and lengths.", statusCode: 403, title: "Not allowed");
        var s = id is { } existing ? await db.Services.FirstOrDefaultAsync(x => x.Id == existing) : new Service { Name = "" };
        if (s is null) return Results.NotFound();
        var name = body.Name?.Trim() ?? s.Name;
        if (name.Length is < 3 or > 80) return Invalid("name", "Give the visit type a name (3 to 80 characters).");
        if (await db.Services.AnyAsync(x => x.Id != s.Id && x.Name.ToLower() == name.ToLower())) return Invalid("name", "There is already a visit type with this name.");
        var description = body.Description?.Trim() ?? s.Description;
        if (description.Length > 200) return Invalid("description", "At most 200 characters.");
        var minutes = body.DurationMinutes ?? s.DurationMinutes;
        if (!AppointmentRules.IsValidLength(minutes)) return Invalid("durationMinutes", "Choose 30 to 240 minutes, in steps of 30.");
        if (id is not null && s.DurationMinutes != minutes) AuditLog.Add(db, http.User, "ServiceLengthChanged", "Service", s.Id, $"{s.DurationMinutes} → {minutes} minutes");
        if (id is null || s.Name != name || s.Description != description || (body.Active ?? s.Active) != s.Active) AuditLog.Add(db, http.User, id is null ? "ServiceAdded" : "ServiceChanged", "Service", s.Id);
        (s.Name, s.Description, s.DurationMinutes, s.Active) = (name, description, minutes, body.Active ?? s.Active);
        s.SortOrder = body.SortOrder ?? (id is null ? await db.Services.MaxAsync(x => (int?)x.SortOrder) + 1 ?? 0 : s.SortOrder);
        if (id is null) db.Services.Add(s);
        await db.SaveChangesAsync();
        return Results.Ok(new { s.Id, s.Name, s.Description, s.DurationMinutes, s.Active, s.SortOrder });
    }

    // ---- Time off and clinic closures: a doctor manages their own; Reception manages any doctor's and the whole clinic's. ----
    private static void MapTimeOff(RouteGroupBuilder g)
    {
        g.MapGet("/", async (HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var mine = http.User.IsDoctor() ? http.User.DoctorId() : (Guid?)null;
            var now = time.UtcNow;
            var list = await db.TimeOff.AsNoTracking().Include(o => o.Doctor).ThenInclude(d => d!.User)
                .Where(o => o.EndsAt > now && (mine == null || o.DoctorId == null || o.DoctorId == mine)).OrderBy(o => o.StartsAt).Take(200).ToListAsync();
            return Results.Ok(list.Select(o => Dto(o, time)));
        });

        g.MapPost("/", async (TimeOffRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
        {
            var isDoctor = http.User.IsDoctor();
            if (isDoctor && (body.WholeClinic || (body.DoctorId is { } d && d != http.User.DoctorId())))
                return Results.Problem("You can only change your own time off. Reception can close the whole clinic.", statusCode: 403, title: "Not allowed");
            Guid? doctorId = isDoctor ? http.User.DoctorId() : body.WholeClinic ? null : body.DoctorId;
            if (doctorId is null && !body.WholeClinic) return Invalid("doctorId", "Choose a doctor or the whole clinic.");
            if (doctorId is { } id && !await db.Doctors.AnyAsync(x => x.Id == id && x.Active)) return Invalid("doctorId", "Choose a doctor.");
            if (!Validation.TryDate(body.From, out var from) || !Validation.TryDate(body.To ?? body.From, out var to)) return Invalid("from", "Choose the first and last day.");
            if (to < from) return Invalid("to", "The last day cannot be before the first day.");
            if (to < time.Today) return Invalid("to", "Choose today or a later day.");
            if (to > time.Today.AddDays(366)) return Invalid("to", "Time off can be planned up to one year ahead.");

            var (start, end) = (time.DayRange(from).Start, time.DayRange(to).End);
            if (!string.IsNullOrEmpty(body.FromTime) || !string.IsNullOrEmpty(body.ToTime))
            {
                if (from != to) return Invalid("fromTime", "Times can only be used for a single day.");
                if (!Validation.TryTime(body.FromTime, out var t1) || !Validation.TryTime(body.ToTime, out var t2) || t1 >= t2)
                    return Invalid("fromTime", "Choose a start time before the end time.");
                (start, end) = (time.ToUtc(from, t1), time.ToUtc(from, t2));
            }

            var off = new TimeOff { DoctorId = doctorId, StartsAt = start, EndsAt = end, Reason = PublicEndpoints.Trim(body.Reason, 120), CreatedBy = http.User.SubjectId(), CreatedAt = time.UtcNow };
            await using (var tx = await db.Database.BeginTransactionAsync())
            {
                // Waits for bookings that are being saved right now, so none can slip into the blocked time unseen.
                await scheduling.LockAsync(doctorId is { } one ? [one] : await db.Doctors.Select(x => x.Id).ToListAsync());
                db.TimeOff.Add(off);
                AuditLog.Add(db, http.User, "TimeOffAdded", doctorId is null ? "Clinic" : "DoctorProfile", doctorId);
                await db.SaveChangesAsync();
                await tx.CommitAsync();
            }
            var affected = (await scheduling.MisfitsAsync(doctorId)).Count(x => x.Appointment.StartsAt < end && x.Appointment.EndsAt > start);
            var saved = await db.TimeOff.AsNoTracking().Include(o => o.Doctor).ThenInclude(x => x!.User).FirstAsync(o => o.Id == off.Id);
            return Results.Created($"/api/time-off/{off.Id}", new { timeOff = Dto(saved, time), needMoving = affected });
        });

        g.MapDelete("/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db) =>
        {
            var off = await db.TimeOff.FirstOrDefaultAsync(o => o.Id == id);
            if (off is null) return Results.NoContent(); // already removed
            if (http.User.IsDoctor() && off.DoctorId != http.User.DoctorId())
                return Results.Problem("You can only change your own time off.", statusCode: 403, title: "Not allowed");
            db.TimeOff.Remove(off);
            AuditLog.Add(db, http.User, "TimeOffRemoved", off.DoctorId is null ? "Clinic" : "DoctorProfile", off.DoctorId);
            try { await db.SaveChangesAsync(); } catch (DbUpdateConcurrencyException) { /* removed by someone else at the same moment */ }
            return Results.NoContent();
        });
    }

    private static object Dto(TimeOff o, ClinicTime time)
    {
        // The end is exclusive; a period that ends at midnight shows the day before as its last day.
        var (first, last) = (time.LocalDate(o.StartsAt), time.LocalDate(o.EndsAt.AddTicks(-10)));
        var wholeDays = time.DayRange(first).Start == o.StartsAt && time.DayRange(last).End == o.EndsAt;
        return new
        {
            o.Id, o.DoctorId, doctorName = o.Doctor?.User.FullName, from = first.ToString("yyyy-MM-dd"), to = last.ToString("yyyy-MM-dd"),
            fromTime = wholeDays ? null : time.Time(o.StartsAt), toTime = wholeDays ? null : time.Time(o.EndsAt), o.Reason,
        };
    }

    private static void MapReception(RouteGroupBuilder g)
    {
        // Patients whose visit is signed today and who have not left yet. No clinical content: only the requested next visit.
        g.MapGet("/departures", async (ClinicDbContext db, ClinicTime time) =>
        {
            var (s, e) = time.DayRange(time.Today);
            var list = await AppointmentEndpoints.Full(db).AsNoTracking()
                .Where(a => a.Status == AppointmentStatus.Completed && a.CheckedOutAt == null && a.PatientId != null && a.StartsAt >= s && a.StartsAt < e)
                .OrderBy(a => a.CompletedAt).ToListAsync();
            var next = await NextBookings(db, time, list.Select(a => a.PatientId!.Value));
            return Results.Ok(list.Select(a => new { appointment = a.ToDto(time, true), next = next.GetValueOrDefault(a.PatientId!.Value) }));
        });

        g.MapPost("/waitlist", async (WaitlistRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await db.Patients.AnyAsync(p => p.Id == body.PatientId)) return Invalid("patientId", "Select a patient.");
            if (!await db.Services.AnyAsync(s => s.Id == body.ServiceId && s.Active)) return Invalid("serviceId", "Select a service.");
            if (body.DoctorId is { } d && !await db.Doctors.AnyAsync(x => x.Id == d && x.Active)) return Invalid("doctorId", "Select a doctor.");
            if (body.AppointmentId is { } aid && !await db.Appointments.AnyAsync(a => a.Id == aid && a.PatientId == body.PatientId && a.Status == AppointmentStatus.Confirmed))
                return Invalid("appointmentId", "Only a confirmed appointment of this patient can be brought forward.");
            var entry = new WaitlistEntry
            {
                PatientId = body.PatientId, DoctorId = body.DoctorId, ServiceId = body.ServiceId, AppointmentId = body.AppointmentId,
                Note = PublicEndpoints.Trim(body.Note, 200), CreatedBy = http.User.SubjectId(), CreatedAt = time.UtcNow,
            };
            db.Waitlist.Add(entry);
            AuditLog.Add(db, http.User, "WaitlistAdded", "Patient", body.PatientId);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { ConstraintName: "ux_waitlist_open" })
            {
                return Results.Problem("This patient is already on the waiting list for this service.", statusCode: 409, title: "Already on the waiting list");
            }
            return Results.Created($"/api/reception/waitlist/{entry.Id}", new { entry.Id });
        });

        // Books the offered time: brings the existing appointment forward, or books a new one, and closes the request in the same transaction.
        g.MapPost("/waitlist/{id:guid}/book", async (Guid id, WaitlistBookRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
        {
            var entry = await db.Waitlist.Include(w => w.Service).FirstOrDefaultAsync(w => w.Id == id);
            if (entry is null) return Results.NotFound();
            if (entry.ClosedAt is not null) return Results.Problem("This request was already handled.", statusCode: 409, title: "Already handled");
            if (!Validation.TryDate(body.Date, out var date) || !Validation.TryTime(body.Time, out var t)) return Invalid("time", "Choose a date and time.");
            var doctor = await db.Doctors.Include(d => d.User).FirstOrDefaultAsync(d => d.Id == body.DoctorId && d.Active);
            if (doctor is null) return Invalid("doctorId", "Select a doctor.");
            (entry.ClosedAt, entry.ClosedReason) = (time.UtcNow, "Booked");
            var current = entry.AppointmentId is { } aid ? await AppointmentEndpoints.Full(db).FirstOrDefaultAsync(a => a.Id == aid && a.Status == AppointmentStatus.Confirmed) : null;
            try
            {
                if (current is null) return await AppointmentEndpoints.Booked(db, scheduling, time, http.User, entry.PatientId, doctor, entry.Service, date, t, entry.Note);
                if (await scheduling.SlotProblemAsync(doctor, date, t, current.Minutes, reception: true) is { } err) return Invalid("time", err);
                return await AppointmentEndpoints.Rescheduled(db, scheduling, time, http.User, current, date, t, "Earlier time from the waiting list", null, includeContact: true, doctor);
            }
            catch (DbUpdateConcurrencyException) { return Results.Problem("Someone else just handled this request. Refresh the list.", statusCode: 409, title: "Already handled"); }
        });

        g.MapDelete("/waitlist/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var entry = await db.Waitlist.FirstOrDefaultAsync(w => w.Id == id);
            if (entry is null || entry.ClosedAt is not null) return Results.NoContent();
            (entry.ClosedAt, entry.ClosedReason) = (time.UtcNow, "Removed");
            AuditLog.Add(db, http.User, "WaitlistRemoved", "Patient", entry.PatientId);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Results.Problem("Someone else just handled this request. Refresh the list.", statusCode: 409, title: "Already handled"); }
            return Results.NoContent();
        });
    }

    /// <summary>Each patient's next confirmed appointment.</summary>
    internal static async Task<Dictionary<Guid, object>> NextBookings(ClinicDbContext db, ClinicTime time, IEnumerable<Guid> patientIds)
    {
        var ids = patientIds.Distinct().ToList();
        var now = time.UtcNow;
        var future = await db.Appointments.AsNoTracking().Where(a => a.PatientId != null && ids.Contains(a.PatientId.Value) && a.Status == AppointmentStatus.Confirmed && a.StartsAt > now)
            .OrderBy(a => a.StartsAt).Select(a => new { PatientId = a.PatientId!.Value, a.StartsAt }).ToListAsync();
        return future.GroupBy(a => a.PatientId).ToDictionary(x => x.Key, x => (object)new { date = time.Date(x.First().StartsAt), time = time.Time(x.First().StartsAt) });
    }

    /// <summary>The work list Reception goes through by phone: bookings that no longer fit, requested next visits, the waiting list, and days not closed.</summary>
    internal static async Task<object> WorkList(ClinicDbContext db, ClinicTime time, Scheduling scheduling)
    {
        var now = time.UtcNow;
        var today = time.DayRange(time.Today).Start;

        var misfits = await scheduling.MisfitsAsync();

        // Signed visits whose requested next visit is not booked. Contacted patients leave the list.
        var asked = await AppointmentEndpoints.Full(db).AsNoTracking()
            .Where(a => a.NextVisitDays != null && a.PatientId != null && a.Status == AppointmentStatus.Completed && a.StartsAt > now.AddDays(-400)
                && (a.CheckedOutAt != null || a.StartsAt < today) && !db.FollowUpContacts.Any(f => f.TargetId == a.Id)
                && !db.Appointments.Any(o => o.PatientId == a.PatientId && o.StartsAt > a.StartsAt && (o.Status == AppointmentStatus.Completed || AppointmentRules.Active.Contains(o.Status))))
            .OrderBy(a => a.CompletedAt).ToListAsync();

        // Earlier days that were never closed: still confirmed, waiting or with the doctor.
        var open = await AppointmentEndpoints.Full(db).AsNoTracking().Where(a => a.StartsAt < today && AppointmentRules.Active.Contains(a.Status)).OrderBy(a => a.StartsAt).Take(100).ToListAsync();
        var openVisits = await AppointmentEndpoints.VisitsFor(db, open);

        var waiting = await db.Waitlist.AsNoTracking().Include(w => w.Patient).Include(w => w.Service).Include(w => w.Appointment)
            .Where(w => w.ClosedAt == null).OrderBy(w => w.CreatedAt).Take(100).ToListAsync();
        var doctors = await db.Doctors.AsNoTracking().Include(d => d.User).Where(d => d.Active && d.User.Active).ToListAsync();
        var names = doctors.ToDictionary(d => d.Id, d => d.User.FullName);
        var busy = waiting.Count == 0 ? [] : await scheduling.BusyAsync(doctors.Select(d => d.Id).ToList(), time.Today, time.Today.AddDays(14));
        return new
        {
            needsMoving = misfits.Select(x => new { appointment = x.Appointment.ToDto(time, true), phone = x.Appointment.Patient?.Phone ?? x.Appointment.ContactPhone, problem = x.Problem }),
            nextVisits = asked.Select(a => new { appointment = a.ToDto(time, true), phone = a.Patient!.Phone, dueDate = time.LocalDate(a.CompletedAt ?? a.EndsAt).AddDays(a.NextVisitDays!.Value).ToString("yyyy-MM-dd") }),
            notClosed = open.Select(a => a.ToDto(time, true, openVisits.GetValueOrDefault(a.Id))),
            waitlist = waiting.Select(w =>
            {
                var booking = w.Appointment is { Status: AppointmentStatus.Confirmed } b && b.StartsAt > now ? b : null;
                var candidates = doctors.Where(d => w.DoctorId is null || d.Id == w.DoctorId).ToList();
                // With a booking, only an earlier time helps.
                var offer = scheduling.Offers(candidates, time.Today, false, booking?.Minutes ?? w.Service.DurationMinutes, busy, 1, booking?.Id).FirstOrDefault();
                if (offer is not null && booking is not null && string.CompareOrdinal($"{offer.Date} {offer.Time}", $"{time.Date(booking.StartsAt)} {time.Time(booking.StartsAt)}") >= 0) offer = null;
                return new
                {
                    w.Id, w.PatientId, patientName = w.Patient.FullName, patientCode = w.Patient.Code, phone = w.Patient.Phone, serviceName = w.Service.Name, w.Note,
                    doctorName = w.DoctorId is { } d ? names.GetValueOrDefault(d) : null,
                    current = booking is null ? null : new { date = time.Date(booking.StartsAt), time = time.Time(booking.StartsAt) },
                    offer = offer is null ? null : new { offer.DoctorId, doctorName = names[offer.DoctorId], offer.Date, offer.Time },
                };
            }),
        };
    }
}
