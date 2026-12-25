using System.Net;
using System.Security.Claims;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record PortalBookingRequest(Guid? PatientId, Guid DoctorId, Guid ServiceId, string? Date, string? Time, string? Reason, string? ContactName, string? ContactPhone);
public sealed record PortalRescheduleRequest(string? Date, string? Time);
public sealed record PortalCancelRequest(string? Reason);
public sealed record PreferencesRequest(bool AppointmentReminders, bool ClinicUpdates);

public static class PortalEndpoints
{
    public static IEndpointRouteBuilder MapPortalEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/portal").RequireAuthorization(Policies.PatientOnly);

        g.MapGet("/me", async (HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var account = await db.PortalAccounts.AsNoTracking().FirstAsync(a => a.Id == http.User.SubjectId());
            var links = await LinkedPatients(db, account.Id, time)
                .Select(l => new { patientId = l.PatientId, l.Patient.FullName, l.Patient.Code, l.Relationship, l.PersonName, l.EndsAt }).ToListAsync();
            return Results.Ok(new
            {
                email = account.Email,
                links,
                preferences = new { account.AppointmentReminders, account.ClinicUpdates, account.ConsentUpdatedAt },
            });
        });

        g.MapGet("/appointments", async (HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var account = await db.PortalAccounts.AsNoTracking().FirstAsync(a => a.Id == http.User.SubjectId());
            var linked = await LinkedPatients(db, account.Id, time).Select(l => l.PatientId).ToListAsync();
            var list = await db.Appointments.AsNoTracking().Include(a => a.Doctor).ThenInclude(d => d.User).Include(a => a.Service).Include(a => a.Patient)
                .Where(a => (a.PatientId != null && linked.Contains(a.PatientId.Value)) || a.ContactEmail == account.Email)
                .OrderBy(a => a.StartsAt).ToListAsync();
            return Results.Ok(list.Select(a =>
            {
                var full = a.PatientId is { } pid && linked.Contains(pid);
                return new
                {
                    id = a.Id, reference = a.Reference, date = time.Date(a.StartsAt), time = time.Time(a.StartsAt), status = a.Status.ToString(),
                    doctorId = a.DoctorId, doctorName = a.Doctor.User.FullName, serviceId = a.ServiceId, serviceName = a.Service.Name,
                    // Unlinked bookings (same email, chart not verified) show booking details only.
                    patientId = full ? a.PatientId : null,
                    patientName = full ? a.Patient!.FullName : a.ContactName,
                    linked = full,
                    durationMinutes = a.Minutes,
                    arrivalReported = a.ArrivalReportedAt is not null,
                    canReportArrival = CanReportArrival(a, time),
                };
            }));
        });

        g.MapPost("/appointments", async (PortalBookingRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
        {
            var account = await db.PortalAccounts.AsNoTracking().FirstAsync(a => a.Id == http.User.SubjectId());
            if (!Validation.TryDate(body.Date, out var date) || !Validation.TryTime(body.Time, out var t))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = ["Choose a date and time."] });
            var doctor = await db.Doctors.FirstOrDefaultAsync(d => d.Id == body.DoctorId && d.Active);
            var service = await db.Services.AsNoTracking().FirstOrDefaultAsync(s => s.Id == body.ServiceId && s.Active);
            if (doctor is null || service is null)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["doctorId"] = ["Choose a dentist and a visit type."] });
            if (await scheduling.SlotProblemAsync(doctor, date, t, service.DurationMinutes, reception: false) is { } err)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = [err] });

            var a = new Appointment
            {
                Reference = Codes.AppointmentReference(), DoctorId = doctor.Id, ServiceId = body.ServiceId, StartsAt = time.ToUtc(date, t),
                Status = AppointmentStatus.Confirmed, Source = "Portal", Reason = PublicEndpoints.Trim(body.Reason, 200), ContactEmail = account.Email, CreatedAt = time.UtcNow,
            };
            a.EndsAt = a.StartsAt.AddMinutes(service.DurationMinutes);
            if (body.PatientId is { } pid)
            {
                if (!await IsLinked(db, account.Id, pid, time)) return Results.Forbid();
                var p = await db.Patients.AsNoTracking().FirstAsync(x => x.Id == pid);
                (a.PatientId, a.ContactName, a.ContactPhone) = (pid, p.FullName, p.Phone);
            }
            else
            {
                var name = Codes.NormalizeName(body.ContactName ?? "");
                var phone = Codes.NormalizePhone(body.ContactPhone ?? "");
                if (name.Length < 3 || !Validation.IsMobile(phone))
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["contactName"] = ["Enter your full name and an 11-digit mobile number."] });
                (a.ContactName, a.ContactPhone) = (name, phone);
            }
            db.Appointments.Add(a);
            db.AppointmentEvents.Add(new AppointmentEvent { At = time.UtcNow, AppointmentId = a.Id, ActorType = Roles.Patient, ActorId = account.Id, Action = "Created", ToStatus = "Confirmed", ToStart = a.StartsAt });
            AuditLog.Add(db, http.User, "PortalBookingCreated", "Appointment", a.Id);
            Notices.Queue(db, a, NoticeKind.Confirmed, time.UtcNow);
            if (await scheduling.SaveAsync(a) is { } conflict)
            {
                // The same booking sent twice (double click, or a retry after a lost answer) returns the first one.
                var mine = await db.Appointments.AsNoTracking().FirstOrDefaultAsync(x => x.DoctorId == a.DoctorId && x.StartsAt == a.StartsAt && x.ServiceId == a.ServiceId
                    && x.ContactEmail == account.Email && x.PatientId == a.PatientId && x.ContactName == a.ContactName && x.Status == AppointmentStatus.Confirmed);
                if (mine is null) return PublicEndpoints.Conflict(await scheduling.OffersAsync([doctor], date, false, service.DurationMinutes, patientId: a.PatientId), kind: conflict);
                a = mine;
            }
            return Results.Ok(new { reference = a.Reference, date = time.Date(a.StartsAt), time = time.Time(a.StartsAt), doctorName = (await db.Doctors.Include(d => d.User).FirstAsync(d => d.Id == doctor.Id)).User.FullName, status = "Confirmed" });
        });

        g.MapPost("/appointments/{id:guid}/reschedule", async (Guid id, PortalRescheduleRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
        {
            var a = await OwnAppointment(db, http.User, id, time);
            if (a is null) return Results.NotFound();
            if (a.Status != AppointmentStatus.Confirmed || a.StartsAt <= time.UtcNow)
                return Results.Problem("Only upcoming confirmed appointments can be changed online. Please call the clinic.", statusCode: 409, title: "Cannot change");
            if (!Validation.TryDate(body.Date, out var date) || !Validation.TryTime(body.Time, out var t))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = ["Choose a date and time."] });
            if (await scheduling.SlotProblemAsync(a.Doctor, date, t, a.Minutes, reception: false) is { } err)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = [err] });
            var result = await AppointmentEndpoints.Rescheduled(db, scheduling, time, http.User, a, date, t, "Rescheduled by patient online", null, includeContact: false);
            return result;
        });

        g.MapPost("/appointments/{id:guid}/cancel", async (Guid id, PortalCancelRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var a = await OwnAppointment(db, http.User, id, time);
            if (a is null) return Results.NotFound();
            if (string.IsNullOrWhiteSpace(body.Reason)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["reason"] = ["Choose a reason."] });
            if (a.Status != AppointmentStatus.Confirmed || a.StartsAt <= time.UtcNow)
                return Results.Problem("Only upcoming confirmed appointments can be cancelled online. Please call the clinic.", statusCode: 409, title: "Cannot cancel");
            AppointmentTransitions.Apply(db, a, AppointmentStatus.Cancelled, http.User, time.UtcNow, body.Reason!.Trim());
            a.CancelReason = body.Reason!.Trim();
            AuditLog.Add(db, http.User, "PortalBookingCancelled", "Appointment", a.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return AppointmentEndpoints.StaleResult(); }
            return Results.NoContent();
        });

        // "I'm here": tells Reception the patient has arrived. It does not check anyone in; Reception still does that in person.
        g.MapPost("/appointments/{id:guid}/arrived", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var a = await OwnAppointment(db, http.User, id, time);
            if (a is null) return Results.NotFound();
            if (a.Status == AppointmentStatus.Confirmed && a.ArrivalReportedAt is not null) return Results.NoContent();
            if (!CanReportArrival(a, time))
                return Results.Problem("You can tell us you have arrived from two hours before your appointment, on the same day.", statusCode: 409, title: "Not possible now");
            a.ArrivalReportedAt = time.UtcNow;
            db.AppointmentEvents.Add(new AppointmentEvent { At = time.UtcNow, AppointmentId = a.Id, ActorType = Roles.Patient, ActorId = http.User.SubjectId(), Action = "ArrivalReported" });
            AuditLog.Add(db, http.User, "PortalArrivalReported", "Appointment", a.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return AppointmentEndpoints.StaleResult(); }
            return Results.NoContent();
        });

        // Published care only: shared items from signed visits of a linked chart.
        g.MapGet("/care", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            var signed = db.Visits.Where(v => v.PatientId == patientId && v.Status == VisitStatus.Signed);
            var steps = await db.TreatmentSteps.AsNoTracking().Where(t => t.SharedWithPatient)
                .Join(signed, t => t.VisitId, v => v.Id, (t, v) => new { t.Id, t.Procedure, t.Tooth, status = t.Status.ToString(), v.SignedAt, doctorName = v.Doctor.User.FullName })
                .OrderBy(x => x.SignedAt).ToListAsync();
            // Progress recorded in later signed visits (the original plan entry itself is never edited).
            var stepIds = steps.Select(s => s.Id).ToList();
            var done = await db.TreatmentCompletions.AsNoTracking().Where(c => stepIds.Contains(c.StepId))
                .Join(signed, c => c.VisitId, v => v.Id, (c, v) => new { c.StepId, v.SignedAt }).ToDictionaryAsync(x => x.StepId, x => x.SignedAt);
            var referrals = await db.Referrals.AsNoTracking().Where(r => r.SharedWithPatient)
                .Join(signed, r => r.VisitId, v => v.Id, (r, v) => new { r.Id, r.Destination, status = r.Status.ToString(), v.SignedAt })
                .ToListAsync();
            // Treatment plans the patient has been shown (presented) or has accepted; drafts and replaced plans stay internal.
            var plans = await db.TreatmentPlans.AsNoTracking().Include(p => p.Options.OrderBy(o => o.SortOrder)).ThenInclude(o => o.Items.OrderBy(i => i.SortOrder)).AsSplitQuery()
                .Where(p => p.PatientId == patientId && (p.Status == PlanStatus.Presented || p.Status == PlanStatus.Accepted || p.Status == PlanStatus.ConsentWithdrawn)).OrderByDescending(p => p.UpdatedAt).ToListAsync();
            var planProgress = await PlanEndpoints.Progress(db, time, plans.Select(p => p.Id));
            AuditLog.Add(db, http.User, "PortalCareViewed", "Patient", patientId);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                plans = plans.Select(p => new
                {
                    p.Id, p.Title, p.Notes, status = p.Status.ToString(), presentedOn = p.PresentedAt is { } pa ? time.Date(pa) : null,
                    decidedOn = p.DecidedAt is { } da ? time.Date(da) : null, p.AcceptedOptionId,
                    options = p.Options.Where(o => p.AcceptedOptionId is null || o.Id == p.AcceptedOptionId).Select(o => new
                    {
                        o.Id, o.Title, o.Recommended, o.Benefits, o.Considerations,
                        items = o.Items.Select(i => new
                        {
                            i.Id, phase = PlanOptions.Phases[i.Phase - 1], i.Procedure, i.Tooth, i.EstimatedVisits,
                            done = planProgress.GetValueOrDefault(i.Id)?.State == "done",
                            completedOn = planProgress.GetValueOrDefault(i.Id) is { State: "done" } pr ? pr.Date : null,
                        }),
                    }),
                }),
                steps = steps.Select(s => new
                {
                    s.Id, s.Procedure, s.Tooth,
                    status = done.ContainsKey(s.Id) ? "Completed" : s.status,
                    date = s.SignedAt is { } d ? time.Date(d) : null,
                    completedOn = done.TryGetValue(s.Id, out var c) && c is { } cd ? time.Date(cd) : null,
                    s.doctorName,
                }),
                referrals = referrals.Select(r => new { r.Id, r.Destination, r.status, date = r.SignedAt is { } d ? time.Date(d) : null }),
            });
        });

        g.MapGet("/prescriptions", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            var list = await db.Prescriptions.AsNoTracking()
                .Where(p => p.PatientId == patientId && p.SharedWithPatient && p.PublishedAt != null)
                .Join(db.Visits.Where(v => v.Status == VisitStatus.Signed), p => p.VisitId, v => v.Id, (p, v) => new { p.Id, p.Medication, p.Instructions, p.PublishedAt, doctorName = v.Doctor.User.FullName })
                .OrderByDescending(p => p.PublishedAt).ToListAsync();
            AuditLog.Add(db, http.User, "PortalPrescriptionsViewed", "Patient", patientId);
            await db.SaveChangesAsync();
            return Results.Ok(list.Select(p => new { p.Id, p.Medication, p.Instructions, date = time.Date(p.PublishedAt!.Value), p.doctorName }));
        });

        g.MapGet("/profile", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            var p = await db.Patients.AsNoTracking().FirstAsync(x => x.Id == patientId);
            return Results.Ok(p.ToDto(includeContact: true)); // the patient's own contact details
        });

        // Everyone who can open this record online, so a patient can notice access that should end.
        g.MapGet("/access", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            var me = http.User.SubjectId();
            var rows = await db.PortalLinks.AsNoTracking().Where(l => l.PatientId == patientId && l.RevokedAt == null && (l.EndsAt == null || l.EndsAt > time.UtcNow))
                .Join(db.PortalAccounts, l => l.PortalAccountId, a => a.Id, (l, a) => new { l.Relationship, l.PersonName, a.Email, l.VerifiedAt, l.EndsAt, mine = a.Id == me }).ToListAsync();
            return Results.Ok(rows.Select(r => new { r.Relationship, r.PersonName, email = r.mine ? r.Email : Mask(r.Email), since = time.Date(r.VerifiedAt), until = r.EndsAt is { } e ? time.Date(e.AddTicks(-10)) : null, r.mine }));
        });

        g.MapPut("/preferences", async (PreferencesRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var account = await db.PortalAccounts.FirstAsync(a => a.Id == http.User.SubjectId());
            (account.AppointmentReminders, account.ClinicUpdates, account.ConsentUpdatedAt) = (body.AppointmentReminders, body.ClinicUpdates, time.UtcNow);
            AuditLog.Add(db, http.User, "ConsentUpdated", "PortalAccount", account.Id);
            await db.SaveChangesAsync();
            return Results.Ok(new { account.AppointmentReminders, account.ClinicUpdates, account.ConsentUpdatedAt });
        });

        return app;
    }

    private static bool CanReportArrival(Appointment a, ClinicTime time) =>
        a.Status == AppointmentStatus.Confirmed && a.ArrivalReportedAt is null && time.LocalDate(a.StartsAt) == time.Today && a.StartsAt.AddHours(-2) <= time.UtcNow;

    /// <summary>jo…@example.test: enough to recognise an address, not to learn it.</summary>
    private static string Mask(string email) => email.IndexOf('@') is > 0 and var at ? $"{email[..Math.Min(2, at)]}…{email[at..]}" : "…";

    private static IQueryable<PortalIdentityLink> LinkedPatients(ClinicDbContext db, Guid accountId, ClinicTime time)
    {
        var now = time.UtcNow;
        return db.PortalLinks.AsNoTracking().Include(l => l.Patient).Where(l => l.PortalAccountId == accountId && l.RevokedAt == null && (l.EndsAt == null || l.EndsAt > now));
    }

    /// <summary>The staff-verified access of this account to this record, unless it was taken away or has ended.</summary>
    internal static Task<PortalIdentityLink?> LinkAsync(ClinicDbContext db, Guid accountId, Guid patientId, ClinicTime time) =>
        LinkedPatients(db, accountId, time).FirstOrDefaultAsync(l => l.PatientId == patientId);

    internal static async Task<bool> IsLinked(ClinicDbContext db, Guid accountId, Guid patientId, ClinicTime time) =>
        await LinkAsync(db, accountId, patientId, time) is not null;

    /// <summary>Someone can open this record online now.</summary>
    internal static Task<bool> HasPortal(ClinicDbContext db, Guid patientId, ClinicTime time)
    {
        var now = time.UtcNow;
        return db.PortalLinks.AnyAsync(l => l.PatientId == patientId && l.RevokedAt == null && (l.EndsAt == null || l.EndsAt > now));
    }

    /// <summary>Someone with portal access agreed to an email when a message or a form is waiting.</summary>
    internal static Task<bool> EmailsOn(ClinicDbContext db, Guid patientId, ClinicTime time)
    {
        var now = time.UtcNow;
        return db.PortalAccounts.AnyAsync(p => p.ClinicUpdates && db.PortalLinks.Any(l => l.PortalAccountId == p.Id && l.PatientId == patientId && l.RevokedAt == null && (l.EndsAt == null || l.EndsAt > now)));
    }

    /// <summary>An appointment the patient may manage: linked chart, or booked with their verified email.</summary>
    private static async Task<Appointment?> OwnAppointment(ClinicDbContext db, ClaimsPrincipal user, Guid id, ClinicTime time)
    {
        var account = await db.PortalAccounts.AsNoTracking().FirstAsync(a => a.Id == user.SubjectId());
        var linked = await LinkedPatients(db, account.Id, time).Select(l => l.PatientId).ToListAsync();
        return await db.Appointments.Include(a => a.Doctor).ThenInclude(d => d.User).Include(a => a.Service).Include(a => a.Patient)
            .FirstOrDefaultAsync(a => a.Id == id && ((a.PatientId != null && linked.Contains(a.PatientId.Value)) || a.ContactEmail == account.Email));
    }
}

public static class DevEndpoints
{
    /// <summary>Development-only local mailbox (separate from the clinic app). Never mapped outside Development.</summary>
    public static IEndpointRouteBuilder MapDevMailbox(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dev/mailbox", (string? to, DevMailbox box) => Results.Ok(box.Recent(to?.Trim().ToLowerInvariant())))
            .AllowAnonymous();

        app.MapGet("/dev/mailbox", (DevMailbox box) =>
        {
            var rows = string.Join("", box.Recent().Select(m =>
                $"<article><header><strong>{WebUtility.HtmlEncode(m.Subject)}</strong><span>to {WebUtility.HtmlEncode(m.To)} · {m.SentAt.ToLocalTime():HH:mm:ss}</span></header><p>{WebUtility.HtmlEncode(m.Body)}</p></article>"));
            var html = $$"""
                <!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
                <meta http-equiv="refresh" content="5"><title>Development mailbox · Dental Clinic</title>
                <style>body{font-family:Segoe UI,system-ui,sans-serif;background:#f6f9fa;color:#173449;max-width:760px;margin:32px auto;padding:0 16px}
                h1{color:#153448;font-size:22px}.note{background:#fdf4e3;border:1px solid #f2dfb8;border-radius:12px;padding:12px 16px;font-size:14px}
                article{background:#fff;border:1px solid #dfe9ee;border-radius:14px;padding:14px 18px;margin:12px 0}
                header{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}span{color:#667f8d;font-size:13px}p{margin:8px 0 0;white-space:pre-line}</style></head>
                <body><h1>Development mailbox</h1><p class="note">Local development tool only — emails the API would send (one-time codes and appointment emails). Not part of the clinic app and not available in production. Refreshes every 5 seconds.</p>
                {{(rows.Length > 0 ? rows : "<p>No messages yet.</p>")}}</body></html>
                """;
            return Results.Content(html, "text/html");
        }).AllowAnonymous();
        return app;
    }
}
