using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record BookingStartRequest(Guid DoctorId, Guid ServiceId, string? Date, string? Time, string? FullName, string? Phone, string? Email, string? Reason);
public sealed record BookingResendRequest(Guid BookingRequestId);
/// <summary>Date/Time are optional: used to choose another slot after a conflict (already verified).</summary>
public sealed record BookingConfirmRequest(Guid BookingRequestId, string? Code, string? Date, string? Time);

public static class PublicEndpoints
{
    public static IEndpointRouteBuilder MapPublicEndpoints(this IEndpointRouteBuilder app)
    {
        var pub = app.MapGroup("/api/public").AllowAnonymous().RequireRateLimiting("public");

        // devMailbox tells the web app to label the development-only email mailbox (never true in production).
        // demo is true only where synthetic demo data is seeded (Clinic:DemoMode, or demo seeding enabled); the web app
        // shows its "demonstration environment" notice only then.
        pub.MapGet("/clinic", (ClinicTime time, IServiceProvider sp, IConfiguration config, IWebHostEnvironment env, IEmailSender mail) =>
            Results.Ok(new
            {
                today = time.Today.ToString("yyyy-MM-dd"), now = time.UtcNow, timeZone = time.Zone.Id, slotMinutes = AppointmentRules.SlotMinutes,
                devMailbox = sp.GetService<DevMailbox>() is not null,
                demo = config.GetValue<bool?>("Clinic:DemoMode") ?? config.GetValue<bool>("Database:SeedDemoData"),
                environment = env.EnvironmentName,
                emailEnabled = mail.IsConfigured,
            }));

        pub.MapGet("/doctors", async (ClinicDbContext db) =>
            Results.Ok(await db.Doctors.AsNoTracking().Include(d => d.User).Where(d => d.Active && d.User.Active)
                .OrderBy(d => d.User.FullName).Select(d => new DoctorDto(d.Id, d.User.FullName, d.Specialty, d.Bio)).ToListAsync()));

        pub.MapGet("/services", async (ClinicDbContext db) =>
            Results.Ok(await db.Services.AsNoTracking().Where(s => s.Active).OrderBy(s => s.SortOrder)
                .Select(s => new ServiceDto(s.Id, s.Name, s.Description)).ToListAsync()));

        // Public availability: free future times only. Reveals nothing about who is booked.
        // Reception (signed in) may also book the slot that is currently running (walk-ins).
        pub.MapGet("/slots", async (Guid doctorId, string? date, Guid? ignore, HttpContext http, ClinicDbContext db, Scheduling scheduling) =>
        {
            if (!Validation.TryDate(date, out var d)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["date"] = ["Use yyyy-MM-dd."] });
            var doctor = await db.Doctors.AsNoTracking().FirstOrDefaultAsync(x => x.Id == doctorId && x.Active);
            if (doctor is null) return Results.NotFound();
            var reception = http.User.IsInRole(Roles.Reception);
            var free = await scheduling.FreeSlotsAsync(doctor, d, reception, reception ? ignore : null);
            return Results.Ok(new { date = d.ToString("yyyy-MM-dd"), times = free.Select(t => t.ToString("HH:mm")) });
        });

        // Step 1: validate everything, create an expiring (unconfirmed) request and email a code.
        pub.MapPost("/booking/start", async (BookingStartRequest body, ClinicDbContext db, ClinicTime time, Scheduling scheduling, OtpService otp, IEmailSender mail) =>
        {
            // Online booking is confirmed by an emailed code; without email it cannot work, so say so up front.
            if (!mail.IsConfigured) throw new EmailDeliveryException("Email delivery is not configured on this server.");
            var errors = new Dictionary<string, string[]>();
            var name = Codes.NormalizeName(body.FullName ?? "");
            var phone = Codes.NormalizePhone(body.Phone ?? "");
            var email = Codes.NormalizeEmail(body.Email ?? "");
            if (name.Length is < 3 or > 120) errors["fullName"] = ["Enter your full name."];
            if (!Validation.IsMobile(phone)) errors["phone"] = ["Enter an 11-digit mobile number starting with 010, 011, 012 or 015."];
            if (!Validation.IsEmail(email)) errors["email"] = ["Enter a valid email address."];
            if (!Validation.TryDate(body.Date, out var date) || !Validation.TryTime(body.Time, out var t)) { errors["time"] = ["Choose a date and time."]; date = default; t = default; }
            var doctor = await db.Doctors.FirstOrDefaultAsync(d => d.Id == body.DoctorId && d.Active);
            if (doctor is null) errors["doctorId"] = ["Choose a dentist."];
            if (!await db.Services.AnyAsync(s => s.Id == body.ServiceId && s.Active)) errors["serviceId"] = ["Choose a service."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);
            if (scheduling.ValidateSlot(doctor!, date, t, reception: false) is { } slotError)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = [slotError] });
            if (!(await scheduling.FreeSlotsAsync(doctor!, date, false)).Contains(t))
                return Conflict(await scheduling.AlternativesAsync(doctor!, date, false));

            var req = new BookingRequest
            {
                DoctorId = doctor!.Id, ServiceId = body.ServiceId, StartsAt = time.ToUtc(date, t), FullName = name, Phone = phone, Email = email,
                Reason = Trim(body.Reason, 200), CreatedAt = time.UtcNow, ExpiresAt = time.UtcNow.AddMinutes(20),
            };
            db.BookingRequests.Add(req);
            await db.SaveChangesAsync();
            var wait = await otp.IssueAsync(email, OtpPurpose.Booking, req.Id);
            return Results.Ok(new { bookingRequestId = req.Id, retryAfterSeconds = wait, expiresAt = req.ExpiresAt });
        });

        pub.MapPost("/booking/resend", async (BookingResendRequest body, ClinicDbContext db, ClinicTime time, OtpService otp) =>
        {
            var req = await db.BookingRequests.FirstOrDefaultAsync(r => r.Id == body.BookingRequestId);
            if (req is null || req.ExpiresAt <= time.UtcNow || req.AppointmentId is not null)
                return Results.Problem("This booking request has expired. Please start again.", statusCode: 410, title: "Expired");
            var wait = await otp.IssueAsync(req.Email, OtpPurpose.Booking, req.Id);
            return Results.Ok(new { retryAfterSeconds = wait });
        }).RequireRateLimiting("otp");

        // Step 2: idempotent, atomic confirmation. The unique index makes double booking impossible.
        pub.MapPost("/booking/confirm", async (BookingConfirmRequest body, ClinicDbContext db, ClinicTime time, Scheduling scheduling, OtpService otp) =>
        {
            var req = await db.BookingRequests.FirstOrDefaultAsync(r => r.Id == body.BookingRequestId);
            if (req?.AppointmentId is { } existing)
                return Results.Ok(await Confirmation(db, time, existing)); // retry returns the original result

            if (req is null || req.ExpiresAt <= time.UtcNow)
                return Results.Problem("This booking request has expired. Please start again.", statusCode: 410, title: "Expired");

            if (req.VerifiedAt is null)
            {
                var result = await otp.VerifyAsync(req.Email, OtpPurpose.Booking, body.Code ?? "", req.Id);
                if (result != OtpResult.Ok) return Results.Problem(OtpService.Message(result), statusCode: 400, title: "Verification failed");
                req.VerifiedAt = time.UtcNow;
                await db.SaveChangesAsync();
            }

            var doctor = await db.Doctors.FirstAsync(d => d.Id == req.DoctorId);
            if (body.Date is not null || body.Time is not null)
            {
                if (!Validation.TryDate(body.Date, out var nd) || !Validation.TryTime(body.Time, out var nt))
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = ["Choose a date and time."] });
                if (scheduling.ValidateSlot(doctor, nd, nt, false) is { } err)
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["time"] = [err] });
                req.StartsAt = time.ToUtc(nd, nt);
            }

            var appointment = new Appointment
            {
                Reference = Codes.AppointmentReference(), DoctorId = req.DoctorId, ServiceId = req.ServiceId, StartsAt = req.StartsAt,
                EndsAt = req.StartsAt.AddMinutes(AppointmentRules.SlotMinutes), Status = AppointmentStatus.Confirmed, Source = "Online",
                Reason = req.Reason, ContactName = req.FullName, ContactPhone = req.Phone, ContactEmail = req.Email, CreatedAt = time.UtcNow,
                // PatientId stays null: an online booking never attaches itself to an existing chart.
            };
            db.Appointments.Add(appointment);
            db.AppointmentEvents.Add(new AppointmentEvent { At = time.UtcNow, AppointmentId = appointment.Id, ActorType = "Public", Action = "Created", ToStatus = "Confirmed", ToStart = appointment.StartsAt });
            req.AppointmentId = appointment.Id;
            AuditLog.Add(db, null, "OnlineBookingConfirmed", "Appointment", appointment.Id);
            try
            {
                await db.SaveChangesAsync();
            }
            catch (DbUpdateException ex) when (Scheduling.IsSlotConflict(ex))
            {
                db.ChangeTracker.Clear();
                return Conflict(await scheduling.AlternativesAsync(doctor, time.LocalDate(req.StartsAt), false), verified: true);
            }
            return Results.Ok(await Confirmation(db, time, appointment.Id));
        });

        return app;
    }

    public static IResult Conflict(List<object> alternatives, bool verified = false) =>
        Results.Json(new
        {
            title = "This time is no longer available",
            detail = "Someone else just booked this time. Please choose another time.",
            alternatives,
            verified,
        }, statusCode: StatusCodes.Status409Conflict);

    /// <summary>Minimum necessary confirmation details (no patient or clinical data).</summary>
    private static async Task<object> Confirmation(ClinicDbContext db, ClinicTime time, Guid appointmentId)
    {
        var a = await db.Appointments.AsNoTracking().Include(x => x.Doctor).ThenInclude(d => d.User).Include(x => x.Service).FirstAsync(x => x.Id == appointmentId);
        return new { reference = a.Reference, date = time.Date(a.StartsAt), time = time.Time(a.StartsAt), doctorName = a.Doctor.User.FullName, serviceName = a.Service.Name, status = a.Status.ToString() };
    }

    public static string? Trim(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
}
