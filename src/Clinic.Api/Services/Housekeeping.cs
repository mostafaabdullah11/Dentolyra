using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services;

/// <summary>
/// Background clean-up of short-lived security records (never clinical data):
/// used/expired one-time codes, unconfirmed booking requests and ended sessions past their retention.
/// Safe to run on several instances at once (idempotent set-based deletes).
/// </summary>
public sealed class Housekeeping(IServiceScopeFactory scopes, IConfiguration config, ILogger<Housekeeping> log) : BackgroundService
{
    public static readonly TimeSpan OtpRetention = TimeSpan.FromDays(1);
    public static readonly TimeSpan BookingRequestRetention = TimeSpan.FromDays(2);
    public static readonly TimeSpan SessionRetention = TimeSpan.FromDays(30);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!config.GetValue("Housekeeping:Enabled", true)) return;
        var interval = TimeSpan.FromMinutes(Math.Max(5, config.GetValue("Housekeeping:IntervalMinutes", 60)));
        // Let startup (migrations, seeding) finish first.
        try { await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken); } catch (OperationCanceledException) { return; }
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var removed = await RunOnceAsync(scope.ServiceProvider.GetRequiredService<ClinicDbContext>(),
                    scope.ServiceProvider.GetRequiredService<ClinicTime>().UtcNow, stoppingToken);
                if (removed > 0) log.LogInformation("Housekeeping removed {Count} expired security records", removed);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning("Housekeeping run failed: {Error}", ex.GetType().Name); }
            try { await Task.Delay(interval, stoppingToken); } catch (OperationCanceledException) { return; }
        }
    }

    public static async Task<int> RunOnceAsync(ClinicDbContext db, DateTimeOffset now, CancellationToken ct = default)
    {
        var otpCutoff = now - OtpRetention;
        var bookingCutoff = now - BookingRequestRetention;
        var sessionCutoff = now - SessionRetention;
        var n = await db.OtpChallenges.Where(c => c.ExpiresAt < otpCutoff).ExecuteDeleteAsync(ct);
        n += await db.BookingRequests.Where(r => r.AppointmentId == null && r.ExpiresAt < bookingCutoff).ExecuteDeleteAsync(ct);
        n += await db.Sessions.Where(s => s.ExpiresAt < sessionCutoff || (s.RevokedAt != null && s.RevokedAt < sessionCutoff)).ExecuteDeleteAsync(ct);
        return n;
    }
}
