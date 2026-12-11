using System.Security.Claims;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record RegisterPatientRequest(string? FullName, string? Phone, string? Email, string? DateOfBirth, bool ConfirmDistinct);
public sealed record IdentityCorrectionRequest(string? FullName, string? DateOfBirth, string? Reason);
public sealed record PortalLinkRequest(string? Email, string? Relationship, bool IdentityConfirmed);
public sealed record CreateAppointmentRequest(Guid PatientId, Guid DoctorId, Guid ServiceId, string? Date, string? Time, string? Reason);
public sealed record RescheduleRequest(string? Date, string? Time, string? Reason, uint Version);
public sealed record ReasonRequest(string? Reason, uint Version);
public sealed record CheckInRequest(Guid? PatientId, uint Version);
public sealed record VersionRequest(uint Version);
public sealed record FollowUpRequest(string? Kind, Guid TargetId, string? Note);

public static class PatientEndpoints
{
    public static IEndpointRouteBuilder MapPatientEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/patients").RequireAuthorization(Policies.ReceptionOnly);

        g.MapGet("/", async (string? q, ClinicDbContext db) =>
        {
            var term = (q ?? "").Trim().ToLower();
            var digits = Codes.NormalizePhone(term);
            var query = db.Patients.AsNoTracking();
            if (term.Length > 0)
                query = query.Where(p => p.FullName.ToLower().Contains(term) || p.Code.ToLower().Contains(term)
                    || (digits.Length >= 4 && p.Phone.Contains(digits)) || (p.Email != null && p.Email.Contains(term)));
            var patients = await query.OrderBy(p => p.FullName).Take(50).ToListAsync();
            var ids = patients.Select(p => p.Id).ToList();
            var lastBooking = await db.Appointments.AsNoTracking().Where(a => a.PatientId != null && ids.Contains(a.PatientId.Value))
                .GroupBy(a => a.PatientId).Select(gr => new { gr.Key, Last = gr.Max(a => a.StartsAt) }).ToDictionaryAsync(x => x.Key!.Value, x => x.Last);
            return Results.Ok(patients.Select(p => new { patient = p.ToDto(true), lastBooking = lastBooking.TryGetValue(p.Id, out var l) ? (DateTimeOffset?)l : null }));
        }).RequireRateLimiting("search");

        g.MapGet("/{id:guid}", async (Guid id, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await db.Patients.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            var appts = await db.Appointments.AsNoTracking().Include(a => a.Doctor).ThenInclude(d => d.User).Include(a => a.Service).Include(a => a.Patient)
                .Where(a => a.PatientId == id).OrderByDescending(a => a.StartsAt).ToListAsync();
            var links = await db.PortalLinks.AsNoTracking().Where(l => l.PatientId == id && l.RevokedAt == null)
                .Join(db.PortalAccounts, l => l.PortalAccountId, a => a.Id, (l, a) => new { l.Id, a.Email, l.Relationship, l.VerifiedAt }).ToListAsync();
            return Results.Ok(new { patient = p.ToDto(true), appointments = appts.Select(a => a.ToDto(time, true)), portalLinks = links });
        });

        g.MapPost("/", async (RegisterPatientRequest body, HttpContext http, ClinicDbContext db) =>
        {
            var errors = new Dictionary<string, string[]>();
            var name = Codes.NormalizeName(body.FullName ?? "");
            var phone = Codes.NormalizePhone(body.Phone ?? "");
            var email = string.IsNullOrWhiteSpace(body.Email) ? null : Codes.NormalizeEmail(body.Email);
            DateOnly? dob = null;
            if (name.Length is < 3 or > 120) errors["fullName"] = ["Enter the full name."];
            if (!Validation.IsMobile(phone)) errors["phone"] = ["Enter an 11-digit mobile number starting with 010, 011, 012 or 015."];
            if (email is not null && !Validation.IsEmail(email)) errors["email"] = ["Enter a valid email address."];
            if (!string.IsNullOrWhiteSpace(body.DateOfBirth))
            {
                if (!Validation.TryDate(body.DateOfBirth, out var d) || d > DateOnly.FromDateTime(DateTime.UtcNow) || d.Year < 1900) errors["dateOfBirth"] = ["Enter a valid date of birth."];
                else dob = d;
            }
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            // Duplicate review: same phone never auto-merges; an exact name+phone match is blocked.
            var samePhone = await db.Patients.AsNoTracking().Where(p => p.Phone == phone).ToListAsync();
            var exact = samePhone.FirstOrDefault(p => p.FullName.Equals(name, StringComparison.OrdinalIgnoreCase));
            if (exact is not null)
                return Results.Json(new { title = "Patient already registered", detail = $"{exact.FullName} ({exact.Code}) is already registered with this phone. Open their record instead.", candidates = new[] { exact.ToDto(true) } }, statusCode: 409);
            if (samePhone.Count > 0 && !body.ConfirmDistinct)
                return Results.Json(new { title = "Possible existing patient", detail = "Someone is already registered with this phone. Confirm this is a different person.", requiresConfirmation = true, candidates = samePhone.Select(p => p.ToDto(true)) }, statusCode: 409);

            var patient = new Patient { Code = await db.NextPatientCodeAsync(), FullName = name, Phone = phone, Email = email, DateOfBirth = dob, CreatedBy = http.User.SubjectId() };
            db.Patients.Add(patient);
            AuditLog.Add(db, http.User, samePhone.Count > 0 ? "PatientRegisteredSharedPhone" : "PatientRegistered", "Patient", patient.Id);
            await db.SaveChangesAsync();
            return Results.Created($"/api/patients/{patient.Id}", patient.ToDto(true));
        });

        g.MapPut("/{id:guid}", async (Guid id, RegisterPatientRequest body, HttpContext http, ClinicDbContext db) =>
        {
            var p = await db.Patients.FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            var phone = Codes.NormalizePhone(body.Phone ?? "");
            var email = string.IsNullOrWhiteSpace(body.Email) ? null : Codes.NormalizeEmail(body.Email);
            var errors = new Dictionary<string, string[]>();
            if (!Validation.IsMobile(phone)) errors["phone"] = ["Enter an 11-digit mobile number starting with 010, 011, 012 or 015."];
            if (email is not null && !Validation.IsEmail(email)) errors["email"] = ["Enter a valid email address."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);
            p.Phone = phone;
            p.Email = email;
            AuditLog.Add(db, http.User, "PatientContactUpdated", "Patient", p.Id);
            await db.SaveChangesAsync();
            return Results.Ok(p.ToDto(true));
        });

        // Identity correction (name / date of birth) needs a reason; every change is kept in an append-only history.
        g.MapPut("/{id:guid}/identity", async (Guid id, IdentityCorrectionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await db.Patients.FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            var errors = new Dictionary<string, string[]>();
            var name = Codes.NormalizeName(body.FullName ?? "");
            var reason = PublicEndpoints.Trim(body.Reason, 300);
            DateOnly? dob = null;
            if (name.Length is < 3 or > 120) errors["fullName"] = ["Enter the full name."];
            if (!string.IsNullOrWhiteSpace(body.DateOfBirth))
            {
                if (!Validation.TryDate(body.DateOfBirth, out var d) || d > time.Today || d.Year < 1900) errors["dateOfBirth"] = ["Enter a valid date of birth."];
                else dob = d;
            }
            if (reason is null || reason.Length < 5) errors["reason"] = ["Give the reason for the correction (for example, the ID document checked)."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var changes = new List<PatientIdentityChange>();
            if (p.FullName != name) changes.Add(new PatientIdentityChange { PatientId = id, Field = "FullName", OldValue = p.FullName, NewValue = name });
            if (p.DateOfBirth != dob) changes.Add(new PatientIdentityChange { PatientId = id, Field = "DateOfBirth", OldValue = p.DateOfBirth?.ToString("yyyy-MM-dd"), NewValue = dob?.ToString("yyyy-MM-dd") });
            if (changes.Count == 0) return Results.ValidationProblem(new Dictionary<string, string[]> { ["fullName"] = ["Nothing changed."] });
            foreach (var c in changes) { c.Reason = reason!; c.ChangedBy = http.User.SubjectId(); c.ChangedAt = time.UtcNow; }
            db.PatientIdentityChanges.AddRange(changes);
            p.FullName = name;
            p.DateOfBirth = dob;
            AuditLog.Add(db, http.User, "PatientIdentityCorrected", "Patient", id, string.Join(",", changes.Select(c => c.Field)));
            await db.SaveChangesAsync();
            return Results.Ok(p.ToDto(true));
        });

        g.MapGet("/{id:guid}/identity-history", async (Guid id, ClinicDbContext db) =>
        {
            if (!await db.Patients.AnyAsync(p => p.Id == id)) return Results.NotFound();
            var names = await Clinical.StaffNames(db);
            var rows = await db.PatientIdentityChanges.AsNoTracking().Where(c => c.PatientId == id).OrderByDescending(c => c.ChangedAt).ToListAsync();
            return Results.Ok(rows.Select(c => new { c.Field, c.OldValue, c.NewValue, c.Reason, c.ChangedAt, changedBy = names.GetValueOrDefault(c.ChangedBy) }));
        });

        // Staff-verified identity link: OTP alone never grants chart access.
        g.MapPost("/{id:guid}/portal-links", async (Guid id, PortalLinkRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!body.IdentityConfirmed)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["identityConfirmed"] = ["Confirm you verified the patient's identity in person."] });
            var email = Codes.NormalizeEmail(body.Email ?? "");
            if (!Validation.IsEmail(email)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["email"] = ["Enter a valid email address."] });
            var relationship = body.Relationship is "Guardian" ? "Guardian" : "Self";
            if (!await db.Patients.AnyAsync(p => p.Id == id)) return Results.NotFound();
            var account = await db.PortalAccounts.FirstOrDefaultAsync(a => a.Email == email);
            if (account is null) { account = new PortalAccount { Email = email, CreatedAt = time.UtcNow }; db.PortalAccounts.Add(account); }
            if (await db.PortalLinks.AnyAsync(l => l.PortalAccountId == account.Id && l.PatientId == id && l.RevokedAt == null))
                return Results.Conflict(new { title = "Already linked", detail = "This email is already linked to this patient." });
            var link = new PortalIdentityLink { PortalAccountId = account.Id, PatientId = id, Relationship = relationship, VerifiedByUserId = http.User.SubjectId(), VerifiedAt = time.UtcNow };
            db.PortalLinks.Add(link);
            AuditLog.Add(db, http.User, "PortalLinkCreated", "Patient", id, relationship);
            await db.SaveChangesAsync();
            return Results.Created($"/api/patients/{id}/portal-links/{link.Id}", new { link.Id, account.Email, link.Relationship, link.VerifiedAt });
        });

        g.MapDelete("/{id:guid}/portal-links/{linkId:guid}", async (Guid id, Guid linkId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var link = await db.PortalLinks.FirstOrDefaultAsync(l => l.Id == linkId && l.PatientId == id && l.RevokedAt == null);
            if (link is null) return Results.NotFound();
            link.RevokedAt = time.UtcNow;
            AuditLog.Add(db, http.User, "PortalLinkRevoked", "Patient", id);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        return app;
    }
}

public static class AppointmentEndpoints
{
    private static IQueryable<Appointment> Full(ClinicDbContext db) =>
        db.Appointments.Include(a => a.Doctor).ThenInclude(d => d.User).Include(a => a.Service).Include(a => a.Patient);

    public static IEndpointRouteBuilder MapAppointmentEndpoints(this IEndpointRouteBuilder app)
    {
        var staff = app.MapGroup("/api/appointments").RequireAuthorization(Policies.Staff);

        // Reception: whole clinic. Doctor: own schedule only (query-scoped on the server).
        staff.MapGet("/", async (string? date, Guid? doctorId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var q = Full(db).AsNoTracking();
            if (http.User.IsDoctor()) q = q.Where(a => a.DoctorId == http.User.DoctorId());
            else if (doctorId is { } d) q = q.Where(a => a.DoctorId == d);
            if (Validation.TryDate(date, out var day))
            {
                var (s, e) = time.DayRange(day);
                q = q.Where(a => a.StartsAt >= s && a.StartsAt < e);
            }
            else if (date is not null) return Results.ValidationProblem(new Dictionary<string, string[]> { ["date"] = ["Use yyyy-MM-dd."] });
            var list = await q.OrderBy(a => a.StartsAt).Take(500).ToListAsync();
            var visits = await VisitsFor(db, list);
            return Results.Ok(list.Select(a => a.ToDto(time, http.User.IsReception(), visits.GetValueOrDefault(a.Id))));
        });

        var rec = app.MapGroup("/api/appointments").RequireAuthorization(Policies.ReceptionOnly);

        rec.MapGet("/{id:guid}", async (Guid id, ClinicDbContext db, ClinicTime time) =>
        {
            var a = await Full(db).AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (a is null) return Results.NotFound();
            var events = await db.AppointmentEvents.AsNoTracking().Where(e => e.AppointmentId == id).OrderBy(e => e.At).ToListAsync();
            return Results.Ok(new
            {
                appointment = a.ToDto(time, true),
                events = events.Select(e => new { at = e.At, e.ActorType, e.Action, e.FromStatus, e.ToStatus, fromStart = e.FromStart, toStart = e.ToStart, e.Reason }),
            });
        });

        // Possible existing charts for an online booking (identity review). Never auto-selected.
        rec.MapGet("/{id:guid}/identity-candidates", async (Guid id, ClinicDbContext db) =>
        {
            var a = await db.Appointments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (a is null) return Results.NotFound();
            var phone = a.ContactPhone ?? "";
            var email = a.ContactEmail ?? "";
            var name = (a.ContactName ?? "").ToLower();
            var candidates = await db.Patients.AsNoTracking()
                .Where(p => (phone != "" && p.Phone == phone) || (email != "" && p.Email == email) || (name != "" && p.FullName.ToLower() == name))
                .Take(10).ToListAsync();
            return Results.Ok(candidates.Select(p => p.ToDto(true)));
        });

        rec.MapPost("/", async (CreateAppointmentRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
        {
            if (!Validation.TryDate(body.Date, out var date) || !Validation.TryTime(body.Time, out var t))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = ["Choose a date and time."] });
            if (!await db.Patients.AnyAsync(p => p.Id == body.PatientId)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["patientId"] = ["Select a patient."] });
            if (!await db.Services.AnyAsync(s => s.Id == body.ServiceId)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["serviceId"] = ["Select a service."] });
            var doctor = await db.Doctors.FirstOrDefaultAsync(d => d.Id == body.DoctorId && d.Active);
            if (doctor is null) return Results.ValidationProblem(new Dictionary<string, string[]> { ["doctorId"] = ["Select a doctor."] });
            if (scheduling.ValidateSlot(doctor, date, t, reception: true) is { } err)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = [err] });

            var a = new Appointment
            {
                Reference = Codes.AppointmentReference(), PatientId = body.PatientId, DoctorId = doctor.Id, ServiceId = body.ServiceId,
                StartsAt = time.ToUtc(date, t), Status = AppointmentStatus.Confirmed, Source = "Reception", Reason = PublicEndpoints.Trim(body.Reason, 200), CreatedAt = time.UtcNow,
            };
            a.EndsAt = a.StartsAt.AddMinutes(AppointmentRules.SlotMinutes);
            db.Appointments.Add(a);
            db.AppointmentEvents.Add(new AppointmentEvent { At = time.UtcNow, AppointmentId = a.Id, ActorType = Roles.Reception, ActorId = http.User.SubjectId(), Action = "Created", ToStatus = "Confirmed", ToStart = a.StartsAt });
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (Scheduling.IsSlotConflict(ex))
            {
                db.ChangeTracker.Clear();
                return PublicEndpoints.Conflict(await scheduling.AlternativesAsync(doctor, date, true));
            }
            return Results.Created($"/api/appointments/{a.Id}", (await Full(db).AsNoTracking().FirstAsync(x => x.Id == a.Id)).ToDto(time, true));
        });

        rec.MapPost("/{id:guid}/reschedule", async (Guid id, RescheduleRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
        {
            var a = await Full(db).FirstOrDefaultAsync(x => x.Id == id);
            if (a is null) return Results.NotFound();
            if (a.Status is not (AppointmentStatus.Confirmed or AppointmentStatus.CheckedIn))
                return Results.Problem("Only appointments that have not been handed to the doctor can be rescheduled.", statusCode: 409, title: "Cannot reschedule");
            if (string.IsNullOrWhiteSpace(body.Reason)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["reason"] = ["Give a reason for rescheduling."] });
            if (!Validation.TryDate(body.Date, out var date) || !Validation.TryTime(body.Time, out var t))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = ["Choose a date and time."] });
            if (scheduling.ValidateSlot(a.Doctor, date, t, reception: true) is { } err)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = [err] });
            return await Rescheduled(db, scheduling, time, http.User, a, date, t, body.Reason!, body.Version, includeContact: true);
        });

        rec.MapPost("/{id:guid}/cancel", async (Guid id, ReasonRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (string.IsNullOrWhiteSpace(body.Reason)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["reason"] = ["Choose a cancellation reason."] });
            return await Transition(db, time, http.User, id, body.Version, AppointmentStatus.Cancelled, a => a.CancelReason = body.Reason!.Trim(), body.Reason);
        });

        // Check-in confirms identity: an online booking must be attached to a verified chart first.
        rec.MapPost("/{id:guid}/check-in", async (Guid id, CheckInRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            Guid? attach = null;
            if (body.PatientId is { } pid)
            {
                if (!await db.Patients.AnyAsync(p => p.Id == pid)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["patientId"] = ["Select the patient."] });
                attach = pid;
            }
            return await Transition(db, time, http.User, id, body.Version, AppointmentStatus.CheckedIn, a =>
            {
                if (a.PatientId is null && attach is null) throw new ValidationFailure("patientId", "Confirm the patient's identity before check-in.");
                if (a.PatientId is not null && attach is not null && a.PatientId != attach) throw new ValidationFailure("patientId", "This appointment already belongs to another patient.");
                a.PatientId ??= attach;
            });
        });

        rec.MapPost("/{id:guid}/send-to-doctor", async (Guid id, VersionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Transition(db, time, http.User, id, body.Version, AppointmentStatus.WithDoctor));

        rec.MapPost("/{id:guid}/no-show", async (Guid id, VersionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Transition(db, time, http.User, id, body.Version, AppointmentStatus.NoShow, a =>
            {
                if (a.StartsAt > time.UtcNow) throw new ValidationFailure("status", "A no-show can only be recorded after the appointment time.");
            }));

        // ---- Reception operational follow-ups (no clinical content) ----
        app.MapGet("/api/reception/follow-ups", async (ClinicDbContext db, ClinicTime time) =>
        {
            var now = time.UtcNow;
            var handled = await db.FollowUpContacts.AsNoTracking().Select(f => f.TargetId).ToListAsync();
            var unlinked = await Full(db).AsNoTracking().Where(a => a.PatientId == null && a.Status == AppointmentStatus.Confirmed).OrderBy(a => a.StartsAt).ToListAsync();
            var lapsed = await Full(db).AsNoTracking()
                .Where(a => a.PatientId != null && (a.Status == AppointmentStatus.Cancelled || a.Status == AppointmentStatus.NoShow) && a.StartsAt > now.AddDays(-30) && !handled.Contains(a.Id))
                .Where(a => !db.Appointments.Any(o => o.PatientId == a.PatientId && o.StartsAt > now && o.Status == AppointmentStatus.Confirmed))
                .OrderByDescending(a => a.StartsAt).ToListAsync();
            // Referrals: destination only — the clinical reason stays with the doctor.
            var referrals = await db.Referrals.AsNoTracking().Where(r => r.Status == ReferralStatus.Open)
                .Join(db.Visits.Where(v => v.Status == VisitStatus.Signed), r => r.VisitId, v => v.Id, (r, v) => new { r.Id, r.Destination, r.PatientId, v.SignedAt })
                .Join(db.Patients, x => x.PatientId, p => p.Id, (x, p) => new { x.Id, x.Destination, patientId = p.Id, patientName = p.FullName, patientCode = p.Code, phone = p.Phone, requestedAt = x.SignedAt })
                .ToListAsync();
            return Results.Ok(new
            {
                unlinkedBookings = unlinked.Select(a => a.ToDto(time, true)),
                rebook = lapsed.Select(a => new { appointment = a.ToDto(time, true), phone = a.Patient!.Phone }),
                referrals,
            });
        }).RequireAuthorization(Policies.ReceptionOnly);

        app.MapPost("/api/reception/follow-ups", async (FollowUpRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (body.Kind is not ("Appointment" or "Referral")) return Results.ValidationProblem(new Dictionary<string, string[]> { ["kind"] = ["Unknown follow-up type."] });
            if (body.Kind == "Referral")
            {
                var r = await db.Referrals.FirstOrDefaultAsync(x => x.Id == body.TargetId);
                if (r is null) return Results.NotFound();
                r.Status = ReferralStatus.Arranged;
            }
            else if (!await db.Appointments.AnyAsync(a => a.Id == body.TargetId)) return Results.NotFound();
            db.FollowUpContacts.Add(new FollowUpContact { Kind = body.Kind, TargetId = body.TargetId, ContactedBy = http.User.SubjectId(), At = time.UtcNow, Note = PublicEndpoints.Trim(body.Note, 300) });
            AuditLog.Add(db, http.User, "FollowUpHandled", body.Kind, body.TargetId);
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.ReceptionOnly);

        return app;
    }

    public static async Task<Dictionary<Guid, Visit>> VisitsFor(ClinicDbContext db, IEnumerable<Appointment> list)
    {
        var ids = list.Select(a => a.Id).ToList();
        return await db.Visits.AsNoTracking().Where(v => ids.Contains(v.AppointmentId)).ToDictionaryAsync(v => v.AppointmentId);
    }

    private static async Task<IResult> Transition(ClinicDbContext db, ClinicTime time, ClaimsPrincipal user, Guid id, uint version, AppointmentStatus to, Action<Appointment>? before = null, string? reason = null)
    {
        var a = await Full(db).FirstOrDefaultAsync(x => x.Id == id);
        if (a is null) return Results.NotFound();
        if (!AppointmentTransitions.Allowed(a.Status, to))
            return Results.Problem($"This appointment is {a.Status} and cannot become {to}.", statusCode: 409, title: "Not allowed in this status");
        db.Entry(a).Property(x => x.Version).OriginalValue = version;
        try
        {
            before?.Invoke(a);
            AppointmentTransitions.Apply(db, a, to, user, time.UtcNow, reason);
            AuditLog.Add(db, user, $"Appointment{to}", "Appointment", a.Id);
            await db.SaveChangesAsync();
        }
        catch (ValidationFailure v) { return Results.ValidationProblem(new Dictionary<string, string[]> { [v.Field] = [v.Message] }); }
        catch (DbUpdateConcurrencyException) { return StaleResult(); }
        return Results.Ok((await Full(db).AsNoTracking().FirstAsync(x => x.Id == id)).ToDto(time, user.IsReception()));
    }

    public static async Task<IResult> Rescheduled(ClinicDbContext db, Scheduling scheduling, ClinicTime time, ClaimsPrincipal user, Appointment a, DateOnly date, TimeOnly t, string reason, uint? version, bool includeContact)
    {
        var from = a.StartsAt;
        var to = time.ToUtc(date, t);
        if (from == to) return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = ["Choose a different time."] });
        if (version is { } v) db.Entry(a).Property(x => x.Version).OriginalValue = v;
        a.StartsAt = to;
        a.EndsAt = to.AddMinutes(AppointmentRules.SlotMinutes);
        // "Rescheduled" is an audit event, not a status.
        db.AppointmentEvents.Add(new AppointmentEvent { At = time.UtcNow, AppointmentId = a.Id, ActorType = user.RoleName(), ActorId = user.SubjectId(), Action = "Rescheduled", FromStart = from, ToStart = to, Reason = reason.Trim() });
        AuditLog.Add(db, user, "AppointmentRescheduled", "Appointment", a.Id);
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateConcurrencyException) { return StaleResult(); }
        catch (DbUpdateException ex) when (Scheduling.IsSlotConflict(ex))
        {
            db.ChangeTracker.Clear();
            return PublicEndpoints.Conflict(await scheduling.AlternativesAsync(a.Doctor, date, includeContact));
        }
        return Results.Ok((await Full(db).AsNoTracking().FirstAsync(x => x.Id == a.Id)).ToDto(time, includeContact));
    }

    public static IResult StaleResult() =>
        Results.Problem("Someone else changed this appointment. Refresh and try again.", statusCode: 409, title: "Changed by someone else");
}

public sealed class ValidationFailure(string field, string message) : Exception(message)
{
    public string Field { get; } = field;
}
