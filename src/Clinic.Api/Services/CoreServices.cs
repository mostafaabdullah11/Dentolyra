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
            .Select(c => new { c.CreatedAt, c.UsedAt })
            .ToListAsync();
        // The wait protects a code that is still on its way; once it was used (signed in, then out again) a new one may go at once.
        if (recent.Count > 0 && recent[0].UsedAt is null && (now - recent[0].CreatedAt).TotalSeconds < _o.ResendCooldownSeconds)
            return _o.ResendCooldownSeconds - (int)(now - recent[0].CreatedAt).TotalSeconds;
        if (recent.Count >= _o.MaxPerHour)
            return (int)Math.Ceiling((recent[^1].CreatedAt.AddHours(1) - now).TotalSeconds);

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
