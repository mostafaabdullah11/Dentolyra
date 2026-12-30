using Clinic.Infrastructure;
using Clinic.Ops;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services;

/// <summary>
/// Encrypted backups that nobody has to remember: once a day while the server runs, before an update changes the database, and
/// when the clinical lead asks for one. Each is restored into a scratch copy and compared before it counts. Off until
/// <c>Backup:Folder</c> and <c>Backup:Passphrase</c> are set (a server with its own <c>clinic-ops nightly</c> job leaves them empty).
/// </summary>
public sealed class ClinicBackups(IServiceScopeFactory scopes, IConfiguration config, ILogger<ClinicBackups> log) : BackgroundService
{
    private static readonly TimeSpan Every = TimeSpan.FromHours(24), Look = TimeSpan.FromMinutes(15), AfterFailure = TimeSpan.FromHours(6);
    public static readonly TimeSpan TooOld = TimeSpan.FromHours(36);
    private readonly SemaphoreSlim _one = new(1, 1);

    public string? Folder { get; } = config["Backup:Folder"] is { Length: > 0 } folder ? Path.GetFullPath(folder) : null;
    public bool Configured => Folder is not null && EncryptedArchive.PassphraseProblem(config["Backup:Passphrase"]) is null;
    /// <summary>True after a backup failed, until one succeeds.</summary>
    public bool Failing { get; private set; }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!Configured) return;
        var wait = TimeSpan.FromMinutes(2); // the clinic's morning starts first
        while (true)
        {
            try { await Task.Delay(wait, stoppingToken); } catch (OperationCanceledException) { return; }
            wait = Look;
            try
            {
                if (await LastAsync(stoppingToken) is { } last && DateTimeOffset.UtcNow - last < Every) continue;
                await RunAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (Exception) { wait = Failing ? AfterFailure : Look; }
        }
    }

    /// <summary>Makes, restores and compares one backup and removes archives past their time. Returns the file.</summary>
    public async Task<string> RunAsync(CancellationToken ct = default)
    {
        if (!Configured) throw new InvalidOperationException("Backups are not set up on this server (Backup:Folder and Backup:Passphrase).");
        await _one.WaitAsync(ct);
        try
        {
            var file = await Nightly.RunAsync(config.GetConnectionString("Clinic")!, config["Backup:Passphrase"]!, Folder!, config.GetValue("Backup:KeepDaily", 14), config.GetValue("Backup:KeepMonthly", 12), _ => { }, ct: ct);
            Failing = false;
            log.LogInformation("A backup was made, restored and compared.");
            return file;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            Failing = true;
            log.LogError(ex, "The backup failed.");
            throw;
        }
        finally { _one.Release(); }
    }

    private async Task<DateTimeOffset?> LastAsync(CancellationToken ct)
    {
        using var scope = scopes.CreateScope();
        return await LastVerifiedAsync(scope.ServiceProvider.GetRequiredService<ClinicDbContext>(), ct);
    }

    /// <summary>Written to the audit log by every verified backup, also by one that ran outside the API.</summary>
    public static Task<DateTimeOffset?> LastVerifiedAsync(ClinicDbContext db, CancellationToken ct) => db.Audit.Where(a => a.Action == Nightly.AuditAction).MaxAsync(a => (DateTimeOffset?)a.At, ct);
}
