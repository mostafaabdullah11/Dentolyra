using System.Collections.Concurrent;
using System.Security.Claims;
using Clinic.Api.Auth;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Clinic.Api.Services;

// ============================================================================
// Audit
// ============================================================================

public static class AuditLog
{
    /// <summary>Adds an immutable audit entry (saved with the caller's SaveChanges). Never put clinical text or secrets in <paramref name="detail"/>.</summary>
    public static void Add(ClinicDbContext db, ClaimsPrincipal? user, string action, string entity, object? entityId = null, string? detail = null)
    {
        var authenticated = user?.Identity?.IsAuthenticated == true;
        db.Audit.Add(new AuditEntry
        {
            ActorType = authenticated ? user!.RoleName() : "Anonymous",
            ActorId = authenticated ? user!.SubjectId() : null,
            Action = action,
            Entity = entity,
            EntityId = entityId?.ToString(),
            Detail = detail,
        });
    }
}

// ============================================================================
// Email (development mailbox; real provider is configuration, not code)
// ============================================================================

public sealed record EmailMessage(string To, string Subject, string Body, DateTimeOffset SentAt);

public interface IEmailSender
{
    /// <summary>False when no provider is configured: features that need email (one-time codes) report 503 instead of pretending.</summary>
    bool IsConfigured => true;
    /// <summary>Throws <see cref="EmailDeliveryException"/> when the provider could not accept the message.</summary>
    Task SendAsync(string to, string subject, string body);
}

/// <summary>
/// Local development mailbox (like MailHog) so the OTP demo works offline. Only registered in Development;
/// exposed at /dev/mailbox on the API port, never inside the clinic app.
/// </summary>
public sealed class DevMailbox : IEmailSender
{
    private readonly ConcurrentQueue<EmailMessage> _messages = new();

    public Task SendAsync(string to, string subject, string body)
    {
        _messages.Enqueue(new EmailMessage(to, subject, body, DateTimeOffset.UtcNow));
        while (_messages.Count > 200) _messages.TryDequeue(out _);
        return Task.CompletedTask;
    }

    public IReadOnlyList<EmailMessage> Recent(string? to = null) =>
        _messages.Where(m => to is null || m.To == to).Reverse().Take(50).ToList();
}

/// <summary>Used when no provider is configured: sends nothing (OTP sign-in unavailable) and logs without content.</summary>
public sealed class UnconfiguredEmailSender(ILogger<UnconfiguredEmailSender> log) : IEmailSender
{
    public bool IsConfigured => false;

    public Task SendAsync(string to, string subject, string body)
    {
        log.LogWarning("No email provider configured; message '{Subject}' was not sent.", subject);
        throw new EmailDeliveryException("Email delivery is not configured on this server.");
    }
}

// ============================================================================
// One-time codes
// ============================================================================

public sealed class OtpOptions
{
    public const string Section = "Otp";
    public string HashKey { get; set; } = "";
    public int LifetimeMinutes { get; set; } = 10;
    public int MaxAttempts { get; set; } = 5;
    public int ResendCooldownSeconds { get; set; } = 60;
    public int MaxPerHour { get; set; } = 5;
}

public enum OtpResult { Ok, Invalid, Expired, TooManyAttempts }

public sealed class OtpService(ClinicDbContext db, IEmailSender email, ClinicTime time, Microsoft.Extensions.Options.IOptions<OtpOptions> options)
{
    private readonly OtpOptions _o = options.Value;
    private byte[] Key => System.Text.Encoding.UTF8.GetBytes(_o.HashKey);

    /// <summary>
    /// Issues a code unless throttled. Callers always respond generically, so this never reveals
    /// whether an email is known. Returns seconds to wait when throttled.
    /// </summary>
    public async Task<int?> IssueAsync(string emailAddress, string purpose, Guid? bookingRequestId = null)
    {
        if (!email.IsConfigured) throw new EmailDeliveryException("Email delivery is not configured on this server.");
        var now = time.UtcNow;
        var recent = await db.OtpChallenges
            .Where(c => c.Email == emailAddress && c.Purpose == purpose && c.CreatedAt > now.AddHours(-1))
            .OrderByDescending(c => c.CreatedAt)
            .Select(c => c.CreatedAt)
            .ToListAsync();
        if (recent.Count > 0 && (now - recent[0]).TotalSeconds < _o.ResendCooldownSeconds)
            return _o.ResendCooldownSeconds - (int)(now - recent[0]).TotalSeconds;
        if (recent.Count >= _o.MaxPerHour)
            return (int)Math.Ceiling((recent[^1].AddHours(1) - now).TotalSeconds);

        var challenge = new OtpChallenge { Email = emailAddress, Purpose = purpose, BookingRequestId = bookingRequestId, CreatedAt = now, ExpiresAt = now.AddMinutes(_o.LifetimeMinutes) };
        var code = Codes.OtpCode();
        challenge.CodeHash = Codes.HashOtp(Key, challenge.Id, code);
        db.OtpChallenges.Add(challenge);
        await db.SaveChangesAsync();

        var subject = purpose switch
        {
            OtpPurpose.Booking => "Confirm your Dental Clinic booking",
            OtpPurpose.StaffReset => "Reset your Dental Clinic staff password",
            _ => "Your Dental Clinic sign-in code",
        };
        try
        {
            await email.SendAsync(emailAddress, subject,
                $"Your one-time code is {code}. It expires in {_o.LifetimeMinutes} minutes and can be used once. If you did not request it, ignore this email.");
        }
        catch (Exception ex)
        {
            // A code nobody received must not stay usable.
            challenge.UsedAt = now;
            await db.SaveChangesAsync();
            throw ex as EmailDeliveryException ?? new EmailDeliveryException("The email could not be sent.", ex);
        }
        return null;
    }

    /// <summary>Checks the newest live challenge. Each wrong code consumes an attempt; success consumes the code.</summary>
    public async Task<OtpResult> VerifyAsync(string emailAddress, string purpose, string code, Guid? bookingRequestId = null)
    {
        var now = time.UtcNow;
        var challenge = await db.OtpChallenges
            .Where(c => c.Email == emailAddress && c.Purpose == purpose && c.UsedAt == null && (bookingRequestId == null || c.BookingRequestId == bookingRequestId))
            .OrderByDescending(c => c.CreatedAt)
            .FirstOrDefaultAsync();
        if (challenge is null) return OtpResult.Invalid;
        if (challenge.ExpiresAt <= now) return OtpResult.Expired;
        if (challenge.Attempts >= _o.MaxAttempts) return OtpResult.TooManyAttempts;

        var clean = new string((code ?? "").Where(char.IsDigit).ToArray());
        if (clean.Length != 6 || !Codes.OtpMatches(Key, challenge.Id, clean, challenge.CodeHash))
        {
            challenge.Attempts++;
            await db.SaveChangesAsync();
            return challenge.Attempts >= _o.MaxAttempts ? OtpResult.TooManyAttempts : OtpResult.Invalid;
        }
        challenge.UsedAt = now;
        await db.SaveChangesAsync();
        return OtpResult.Ok;
    }

    public static string Message(OtpResult r) => r switch
    {
        OtpResult.Expired => "This code has expired. Request a new code.",
        OtpResult.TooManyAttempts => "Too many incorrect attempts. Request a new code.",
        _ => "The code is incorrect or has expired.",
    };
}

// ============================================================================
// Scheduling
// ============================================================================

public sealed class Scheduling(ClinicDbContext db, ClinicTime time)
{
    /// <summary>All slot start times a doctor works on a date (ignores existing bookings).</summary>
    public static IEnumerable<TimeOnly> WorkingSlots(DoctorProfile d, DateOnly date)
    {
        if (!d.Active || !d.WorksOn(date.DayOfWeek)) yield break;
        static int Min(TimeOnly t) => t.Hour * 60 + t.Minute;
        var end = Min(d.WorkEnd);
        for (var m = Min(d.WorkStart); m + AppointmentRules.SlotMinutes <= end; m += AppointmentRules.SlotMinutes)
        {
            var t = new TimeOnly(m / 60, m % 60);
            var inBreak = d.BreakStart is { } bs && d.BreakEnd is { } be && t >= bs && t < be;
            if (!inBreak) yield return t;
        }
    }

    /// <summary>
    /// Free slots. Public/patient booking needs a future start; Reception may also book the slot
    /// that is currently running (walk-ins).
    /// </summary>
    public async Task<List<TimeOnly>> FreeSlotsAsync(DoctorProfile d, DateOnly date, bool reception, Guid? ignoreAppointmentId = null)
    {
        var (start, end) = time.DayRange(date);
        var taken = await db.Appointments
            .Where(a => a.DoctorId == d.Id && a.StartsAt >= start && a.StartsAt < end && a.Id != ignoreAppointmentId && AppointmentRules.Active.Contains(a.Status))
            .Select(a => a.StartsAt)
            .ToListAsync();
        var takenLocal = taken.Select(time.LocalTime).ToHashSet();
        var earliest = time.UtcNow.AddMinutes(reception ? -AppointmentRules.SlotMinutes : 0);
        return WorkingSlots(d, date)
            .Where(t => !takenLocal.Contains(t) && time.ToUtc(date, t) > earliest)
            .ToList();
    }

    /// <summary>Validates a requested slot (alignment, working hours, not in the past). Null = OK.</summary>
    public string? ValidateSlot(DoctorProfile d, DateOnly date, TimeOnly t, bool reception)
    {
        if (!WorkingSlots(d, date).Contains(t)) return "This time is outside the doctor's working hours.";
        var earliest = time.UtcNow.AddMinutes(reception ? -AppointmentRules.SlotMinutes : 0);
        if (time.ToUtc(date, t) <= earliest) return "This time has already passed.";
        if (date > time.Today.AddDays(180)) return "Bookings can be made up to 6 months ahead.";
        return null;
    }

    public static bool IsSlotConflict(DbUpdateException ex) =>
        ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg && pg.ConstraintName == "ux_appointments_active_slot";

    /// <summary>Up to <paramref name="max"/> nearby free alternatives for a conflict response.</summary>
    public async Task<List<object>> AlternativesAsync(DoctorProfile d, DateOnly date, bool reception, int max = 4)
    {
        var result = new List<object>();
        for (var day = 0; day < 14 && result.Count < max; day++)
        {
            var dt = date.AddDays(day);
            foreach (var t in await FreeSlotsAsync(d, dt, reception))
            {
                result.Add(new { date = dt.ToString("yyyy-MM-dd"), time = t.ToString("HH:mm") });
                if (result.Count >= max) break;
            }
        }
        return result;
    }
}

/// <summary>Allowed appointment state transitions (single vocabulary, see 02_CONNECTED_FLOWS).</summary>
public static class AppointmentTransitions
{
    public static bool Allowed(AppointmentStatus from, AppointmentStatus to) => (from, to) switch
    {
        (AppointmentStatus.Confirmed, AppointmentStatus.CheckedIn) => true,
        (AppointmentStatus.Confirmed, AppointmentStatus.Cancelled) => true,
        (AppointmentStatus.Confirmed, AppointmentStatus.NoShow) => true,
        (AppointmentStatus.CheckedIn, AppointmentStatus.WithDoctor) => true,
        (AppointmentStatus.CheckedIn, AppointmentStatus.Cancelled) => true,
        (AppointmentStatus.WithDoctor, AppointmentStatus.Completed) => true,
        _ => false,
    };

    public static void Apply(ClinicDbContext db, Appointment a, AppointmentStatus to, ClaimsPrincipal actor, DateTimeOffset at, string? reason = null)
    {
        if (!Allowed(a.Status, to)) throw new InvalidOperationException($"Cannot change an appointment from {a.Status} to {to}.");
        db.AppointmentEvents.Add(new AppointmentEvent
        {
            At = at, AppointmentId = a.Id, ActorType = actor.RoleName(), ActorId = actor.SubjectId(), Action = "StatusChanged",
            FromStatus = a.Status.ToString(), ToStatus = to.ToString(), Reason = reason,
        });
        a.Status = to;
    }
}
