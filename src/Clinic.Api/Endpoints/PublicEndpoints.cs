using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

/// <summary>Email is optional contact information: it is not verified and never opens a medical record.</summary>
public sealed record BookingStartRequest(Guid DoctorId, Guid ServiceId, string? Date, string? Time, string? FullName, string? Phone, string? Email, string? Reason);
/// <summary>Date/Time are optional: used to choose another slot after a conflict.</summary>
public sealed record BookingConfirmRequest(Guid BookingRequestId, string? Date, string? Time);

public static class PublicEndpoints
{
    public static IEndpointRouteBuilder MapPublicEndpoints(this IEndpointRouteBuilder app)
    {
        var pub = app.MapGroup("/api/public").AllowAnonymous().RequireRateLimiting("public");

        // emailEnabled tells the web app whether email features (sign-in codes, appointment emails) work on this server.
        // demo is true while the database holds the invented demo clinic; the web app shows its "demonstration environment" notice
        // only then. setup is true on the clinic's own computer while there is no account at all: the web app opens the first page.
        // contacts: where patients come and call, with the branch's name only when there is a choice.
        pub.MapGet("/clinic", async (HttpContext http, ClinicDbContext db, ClinicTime time, IConfiguration config, IWebHostEnvironment env, IEmailSender mail) =>
        {
            var branches = await db.Branches.AsNoTracking().Where(b => b.Active).OrderBy(b => b.Name).ToListAsync();
            var demo = await GoLive.StageAsync(db) == ClinicStage.Demo;
            return Results.Ok(new
            {
                today = time.Today.ToString("yyyy-MM-dd"), now = time.UtcNow, timeZone = time.Zone.Id, slotMinutes = AppointmentRules.SlotMinutes,
                demo,
                previewInbox = demo && env.IsDevelopment() && mail is FolderEmailSender && config.GetValue<bool>("Clinic:PreviewInbox"),
                setup = SystemEndpoints.SetupHere(http, config) && !await db.StaffUsers.AnyAsync(),
                environment = env.EnvironmentName,
                emailEnabled = mail.IsConfigured,
                contacts = branches.Where(b => b.Address is not null || b.Phone is not null).Select(b => new { name = branches.Count > 1 ? b.Name : null, b.Address, b.Phone }),
            });
        });

        pub.MapGet("/doctors", async (ClinicDbContext db) =>
        {
            var several = await db.Branches.CountAsync(b => b.Active) > 1; // say where a doctor works only when there is a choice
            return Results.Ok(await db.Doctors.AsNoTracking().Where(d => d.Active && d.User.Active).OrderBy(d => d.User.FullName)
                .Select(d => new DoctorDto(d.Id, d.User.FullName, d.Specialty, d.Bio, several ? db.Branches.Where(b => b.Id == d.User.BranchId).Select(b => b.Name).FirstOrDefault() : null)).ToListAsync());
        });

        pub.MapGet("/services", async (ClinicDbContext db) =>
            Results.Ok(await db.Services.AsNoTracking().Where(s => s.Active).OrderBy(s => s.SortOrder)
                .Select(s => new ServiceDto(s.Id, s.Name, s.Description, s.DurationMinutes)).ToListAsync()));

        // Public availability: free future times only. Reveals nothing about who is booked.
        // Reception (signed in) may also book the slot that is currently running (walk-ins).
        // `minutes` is the length of the visit: only times where all of it fits are returned.
        pub.MapGet("/slots", async (Guid doctorId, string? date, int? minutes, Guid? ignore, HttpContext http, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
        {
            if (!Validation.TryDate(date, out var d)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["date"] = ["Use yyyy-MM-dd."] });
            var length = minutes ?? AppointmentRules.SlotMinutes;
            if (!AppointmentRules.IsValidLength(length)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["minutes"] = ["Choose a visit length of 30 to 240 minutes."] });
            var doctor = await db.Doctors.AsNoTracking().FirstOrDefaultAsync(x => x.Id == doctorId && x.Active);
            if (doctor is null) return Results.NotFound();
            var reception = http.User.IsInRole(Roles.Reception);
            var bookable = d >= time.Today && d <= time.Today.AddDays(Scheduling.MaxDaysAhead);
            var free = bookable ? await scheduling.FreeSlotsAsync(doctor, d, reception, length, reception ? ignore : null) : [];
            return Results.Ok(new
            {
                date = d.ToString("yyyy-MM-dd"),
                times = free.Select(t => t.ToString("HH:mm")),
                // A full or closed day offers the next free times instead of a dead end.
                next = bookable && free.Count == 0 ? (await scheduling.OffersAsync([doctor], d.AddDays(1), reception, length, 3)).Select(o => new { o.Date, o.Time }) : [],
            });
        });

        // Step 1 (leaving "Your details"): validate everything and create an expiring, unconfirmed request.
        // No code is sent: the email is optional. A cap per mobile number and a per-address rate limit stop one
        // person from filling the calendar.
        pub.MapPost("/booking/start", async (BookingStartRequest body, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
        {
            var errors = new Dictionary<string, string[]>();
            var name = Codes.NormalizeName(body.FullName ?? "");
            var phone = Codes.NormalizePhone(body.Phone ?? "");
            var email = Codes.NormalizeEmail(body.Email ?? "");
            if (name.Length is < 3 or > 120) errors["fullName"] = ["Enter your full name."];
            if (!Validation.IsMobile(phone)) errors["phone"] = ["Enter an 11-digit mobile number starting with 010, 011, 012 or 015."];
            else if (await OnlineLimitReached(db, time, phone)) errors["phone"] = [OnlineLimitMessage];
            if (email.Length > 0 && !Validation.IsEmail(email)) errors["email"] = ["Enter a valid email address."];
            if (!Validation.TryDate(body.Date, out var date) || !Validation.TryTime(body.Time, out var t)) { errors["time"] = ["Choose a date and time."]; date = default; t = default; }
            var doctor = await db.Doctors.FirstOrDefaultAsync(d => d.Id == body.DoctorId && d.Active);
            if (doctor is null) errors["doctorId"] = ["Choose a dentist."];
            var service = await db.Services.AsNoTracking().FirstOrDefaultAsync(s => s.Id == body.ServiceId && s.Active);
            if (service is null) errors["serviceId"] = ["Choose a service."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);
            if (await scheduling.SlotProblemAsync(doctor!, date, t, service!.DurationMinutes, reception: false) is { } slotError)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = [slotError] });
            if (!(await scheduling.FreeSlotsAsync(doctor!, date, false, service.DurationMinutes)).Contains(t))
                return Conflict(await scheduling.OffersAsync([doctor!], date, false, service.DurationMinutes));

            var req = new BookingRequest
            {
                DoctorId = doctor!.Id, ServiceId = body.ServiceId, StartsAt = time.ToUtc(date, t), FullName = name, Phone = phone, Email = email,
                Reason = Trim(body.Reason, 200), CreatedAt = time.UtcNow, ExpiresAt = time.UtcNow.AddMinutes(20),
            };
            db.BookingRequests.Add(req);
            await db.SaveChangesAsync();
            return Results.Ok(new { bookingRequestId = req.Id, expiresAt = req.ExpiresAt });
        }).RequireRateLimiting("booking");

        // Step 2 (the review step): idempotent, atomic confirmation. The database constraints make double booking impossible.
        pub.MapPost("/booking/confirm", async (BookingConfirmRequest body, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
        {
            var req = await db.BookingRequests.FirstOrDefaultAsync(r => r.Id == body.BookingRequestId);
            if (req?.AppointmentId is { } existing)
                return Results.Ok(await Confirmation(db, time, existing)); // retry returns the original result

            if (req is null || req.ExpiresAt <= time.UtcNow)
                return Results.Problem("This booking request has expired. Please start again.", statusCode: 410, title: "Expired");
            // Checked again here: two requests started side by side must not pass the cap together.
            if (await OnlineLimitReached(db, time, req.Phone))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["phone"] = [OnlineLimitMessage] });

            var doctor = await db.Doctors.FirstAsync(d => d.Id == req.DoctorId);
            var minutes = (await db.Services.AsNoTracking().FirstAsync(s => s.Id == req.ServiceId)).DurationMinutes;
            if (body.Date is not null || body.Time is not null)
            {
                if (!Validation.TryDate(body.Date, out var nd) || !Validation.TryTime(body.Time, out var nt))
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = ["Choose a date and time."] });
                if (await scheduling.SlotProblemAsync(doctor, nd, nt, minutes, reception: false) is { } err)
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = [err] });
                req.StartsAt = time.ToUtc(nd, nt);
            }
            // The chosen time may have passed, or the doctor's hours changed, while the code was on its way.
            else if (await scheduling.SlotProblemAsync(doctor, time.LocalDate(req.StartsAt), time.LocalTime(req.StartsAt), minutes, reception: false) is not null)
                return Conflict(await scheduling.OffersAsync([doctor], time.LocalDate(req.StartsAt), false, minutes), SlotConflict.DoctorAway);

            var appointment = new Appointment
            {
                Reference = Codes.AppointmentReference(), DoctorId = req.DoctorId, ServiceId = req.ServiceId, StartsAt = req.StartsAt,
                EndsAt = req.StartsAt.AddMinutes(minutes), Status = AppointmentStatus.Confirmed, Source = "Online",
                Reason = req.Reason, ContactName = req.FullName, ContactPhone = req.Phone, ContactEmail = req.Email.Length > 0 ? req.Email : null, CreatedAt = time.UtcNow,
                // PatientId stays null: an online booking never attaches itself to an existing chart.
            };
            db.Appointments.Add(appointment);
            db.AppointmentEvents.Add(new AppointmentEvent { At = time.UtcNow, AppointmentId = appointment.Id, ActorType = "Public", Action = "Created", ToStatus = "Confirmed", ToStart = appointment.StartsAt });
            req.AppointmentId = appointment.Id;
            AuditLog.Add(db, null, "OnlineBookingConfirmed", "Appointment", appointment.Id);
            Notices.Queue(db, appointment, NoticeKind.Confirmed, time.UtcNow);
            try
            {
                if (await scheduling.SaveAsync(appointment) is { } conflict)
                    // The same request may have been confirmed a moment ago (double click, or a retry after a lost answer).
                    return await Confirmed(db, time, req.Id) ?? Conflict(await scheduling.OffersAsync([doctor], time.LocalDate(req.StartsAt), false, minutes), conflict);
            }
            catch (DbUpdateConcurrencyException)
            {
                db.ChangeTracker.Clear();
                if (await Confirmed(db, time, req.Id) is { } first) return first; // the same request, confirmed for another time
                throw;
            }
            return Results.Ok(await Confirmation(db, time, appointment.Id));
        });

        return app;
    }

    public static IResult Conflict(IEnumerable<SlotOffer> alternatives, SlotConflict kind = SlotConflict.DoctorBusy) =>
        Results.Json(new
        {
            title = kind == SlotConflict.PatientBusy ? "Already booked at this time" : "This time is no longer available",
            detail = kind switch
            {
                SlotConflict.PatientBusy => "This patient already has an appointment at this time. Please choose another time if you need a second one.",
                SlotConflict.DoctorAway => "The dentist is no longer available at this time. Please choose another time.",
                SlotConflict.NoChair => "All treatment chairs are taken at this time. Please choose another time.",
                _ => "Someone else just booked this time. Please choose another time.",
            },
            code = kind.ToString(),
            alternatives = alternatives.Select(o => new { o.Date, o.Time }),
        }, statusCode: StatusCodes.Status409Conflict);

    public const string OnlineLimitMessage = "This mobile number already has 3 upcoming online bookings. To book another visit, please call the clinic.";

    /// <summary>At most <see cref="AppointmentRules.OnlinePerPhone"/> upcoming online bookings per mobile number.</summary>
    private static async Task<bool> OnlineLimitReached(ClinicDbContext db, ClinicTime time, string phone)
    {
        var now = time.UtcNow;
        return await db.Appointments.CountAsync(a => a.Source == "Online" && a.ContactPhone == phone && a.Status == AppointmentStatus.Confirmed && a.StartsAt > now)
            >= AppointmentRules.OnlinePerPhone;
    }

    /// <summary>The result of a booking request that is already confirmed; null when it is not.</summary>
    private static async Task<IResult?> Confirmed(ClinicDbContext db, ClinicTime time, Guid requestId)
    {
        var id = await db.BookingRequests.AsNoTracking().Where(r => r.Id == requestId).Select(r => r.AppointmentId).FirstOrDefaultAsync();
        return id is { } a ? Results.Ok(await Confirmation(db, time, a)) : null;
    }

    /// <summary>Minimum necessary confirmation details (no patient or clinical data).</summary>
    private static async Task<object> Confirmation(ClinicDbContext db, ClinicTime time, Guid appointmentId)
    {
        var a = await db.Appointments.AsNoTracking().Include(x => x.Doctor).ThenInclude(d => d.User).Include(x => x.Service).FirstAsync(x => x.Id == appointmentId);
        return new { reference = a.Reference, date = time.Date(a.StartsAt), time = time.Time(a.StartsAt), doctorName = a.Doctor.User.FullName, serviceName = a.Service.Name, status = a.Status.ToString() };
    }

    public static string? Trim(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
}
