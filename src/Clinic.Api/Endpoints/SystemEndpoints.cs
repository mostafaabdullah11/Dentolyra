using System.Net;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Clinic.Api.Endpoints;

public sealed record ConnectEmailRequest(string? Address, string? AppPassword, string? Password);
public sealed record RecoveryKeysRequest(string? Password);
public sealed record GoLiveRequest(string? Password, bool Understood);
public sealed record SetupRequest(string? FullName, string? Email, string? Specialty, string? Password);

/// <summary>
/// What the clinical lead sets up without a technician: the clinic's own email address, a backup now and the keys that open it
/// elsewhere, the step from the demo to real use, and (on the clinic's own computer) the first account of an empty clinic.
/// </summary>
public static class SystemEndpoints
{
    public static IEndpointRouteBuilder MapSystemEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/ops").RequireAuthorization(Policies.StaffProvisioning);
        MapEmail(g);

        g.MapPost("/backup", async (ClinicBackups backups, CancellationToken ct) =>
        {
            if (!backups.Configured) return Say.No("Backups are not set up", "This server has no backup folder and passphrase. Start the clinic with start-clinic, which sets them.");
            try { return Results.Ok(new { file = Path.GetFileName(await backups.RunAsync(ct)) }); }
            catch (Exception ex) when (ex is not OperationCanceledException) { return Results.Problem("Nothing was lost: earlier backups are still there. The reason is in the server's log.", statusCode: 503, title: "The backup did not work"); }
        }).RequireRateLimiting("auth");

        // Backups and stored files can only be opened with keys that live on this computer. Without a copy elsewhere they would be
        // lost with it, so the clinical lead takes one away: only on the computer itself and with their own password.
        g.MapPost("/recovery-keys", async (RecoveryKeysRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IConfiguration config, ClinicBackups backups) =>
        {
            if (!backups.Configured || !SetupHere(http, config)) return Say.No("Not possible on this server", "The keys of this server are kept by the person who runs it.");
            var user = await db.StaffUsers.FirstAsync(u => u.Id == http.User.SubjectId());
            if (!Passwords.Verify(body.Password ?? "", user.PasswordHash)) return Say.Field("password", "The password is incorrect.");
            AuditLog.Add(db, http.User, KeysSavedAction, "Database");
            await db.SaveChangesAsync();
            return Results.Ok(new { name = $"Dentolyra recovery keys {time.Today:yyyy-MM-dd}.txt", text = RecoveryKeys(config, user.FullName, time.Today) });
        }).RequireRateLimiting("auth");

        MapGoLive(g);
        MapSetup(app);
        return app;
    }

    /// <summary>Audit action: somebody took the recovery keys away from this computer.</summary>
    public const string KeysSavedAction = "RecoveryKeysSaved";

    /// <summary>For a person first, and for <c>start-clinic.ps1 -UseRecoveryKeys</c>, which reads the lines with " = ".</summary>
    private static string RecoveryKeys(IConfiguration config, string by, DateOnly today) => string.Join("\r\n",
    [
        "DENTOLYRA: RECOVERY KEYS", $"{today:yyyy-MM-dd}, {by}", "",
        "Whoever has this file and a backup can read every patient record.",
        "Print it, or keep it on a USB stick in a locked place, away from this computer and from the backups.", "",
        "من معه هذا الملف ونسخة احتياطية يستطيع قراءة سجل كل مريض.",
        "اطبعه أو احفظه على فلاشة في مكان مغلق، بعيدًا عن هذا الكمبيوتر وعن النسخ الاحتياطية.", "",
        "On a new computer:  .\\start-clinic.ps1 -UseRecoveryKeys <this file> -Restore <the newest backup>", "",
        $"backup-passphrase = {config["Backup:Passphrase"]}", $"storage-current-key = {config["Storage:CurrentKey"]}",
        .. config.GetSection("Storage:Keys").GetChildren().Select(k => $"storage-key {k.Key} = {k.Value}"), "",
    ]);

    // ---------------- The clinic's own address ----------------

    private static void MapEmail(IEndpointRouteBuilder g)
    {
        // Never returns the app password, only which address is connected and whether it works.
        g.MapGet("/email", async (HttpContext http, ClinicDbContext db, IEmailSender sender, FileVault vault) => Results.Ok(await EmailState(http, db, sender, vault)));

        g.MapPut("/email", async (ConnectEmailRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IEmailSender sender, FileVault vault) =>
        {
            if (sender is not ClinicMail mail) return SetOnServer();
            if (!vault.Configured) return Results.Problem("This server has no encryption key, so an app password cannot be stored safely.", statusCode: 503, title: "Not available");
            var user = await db.StaffUsers.FirstAsync(u => u.Id == http.User.SubjectId());
            var address = Codes.NormalizeEmail(body.Address ?? "");
            // Google shows it in four groups; the spaces are not part of it.
            var appPassword = new string([.. (body.AppPassword ?? "").Where(c => !char.IsWhiteSpace(c))]);
            var check = new Check()
                .That(Validation.IsEmail(address) && mail.CanReach(address), "address", "Enter the clinic's Gmail address.")
                .That(appPassword.Length == 16 && appPassword.All(char.IsAsciiLetterOrDigit), "appPassword", "An app password has 16 letters. It is not the normal Google password.")
                // One-time codes pass through this mailbox, so an unlocked computer alone is not enough to change it.
                .That(Passwords.Verify(body.Password ?? "", user.PasswordHash), "password", "The password is incorrect.");
            if (check.Failed) return check.Result;
            try { await mail.TryAsync(address, appPassword); }
            catch (EmailDeliveryException ex) { return NotSent(ex, "Google did not accept this address with this app password. Check both, or create a new app password."); }

            var account = await db.MailAccounts.SingleOrDefaultAsync();
            if (account is null) db.MailAccounts.Add(account = new MailAccount());
            (account.Address, account.SealedPassword) = (address, vault.SealSecret(account.Id, System.Text.Encoding.UTF8.GetBytes(appPassword)));
            (account.ConnectedAt, account.ConnectedBy) = (time.UtcNow, user.Id);
            AuditLog.Add(db, http.User, "ClinicEmailConnected", "MailAccount", detail: address);
            if (await Work.SaveAsync(db) is { } problem) return problem;
            await mail.LoadAsync(db);
            return Results.Ok(await EmailState(http, db, sender, vault));
        }).RequireRateLimiting("auth");

        g.MapPost("/email/test", async (IEmailSender sender) =>
        {
            if (sender is not ClinicMail mail) return SetOnServer();
            if (!mail.IsConfigured) return Say.No("Not connected", "Connect the clinic's email address first.");
            try { await mail.TestAsync(); }
            catch (EmailDeliveryException ex) { return NotSent(ex, null); }
            return Results.NoContent();
        }).RequireRateLimiting("auth");

        g.MapDelete("/email", async (HttpContext http, ClinicDbContext db, IEmailSender sender) =>
        {
            if (sender is not ClinicMail mail) return SetOnServer();
            if (await db.MailAccounts.ExecuteDeleteAsync() > 0)
            {
                AuditLog.Add(db, http.User, "ClinicEmailDisconnected", "MailAccount");
                await db.SaveChangesAsync();
            }
            await mail.LoadAsync(db);
            return Results.NoContent();
        });
    }

    private static IResult SetOnServer() => Say.No("Set on the server", "The email of this clinic is part of the server's configuration and is changed there.");

    private static IResult NotSent(EmailDeliveryException ex, string? field) => ex.Failure switch
    {
        EmailFailure.SignIn => field is null ? Say.No("Google refused the sign-in", "The saved app password no longer works. Create a new one and connect the address again.") : Say.Field("appPassword", field),
        EmailFailure.Connection => Results.Problem("Google's mail server could not be reached, or it is busy. Check the internet connection of this computer and try again in a few minutes.", statusCode: 503, title: "No connection to Google"),
        _ => Results.Problem("Google accepted the sign-in but not the test message. Wait a few minutes and try again.", statusCode: 503, title: "The test message was not sent"),
    };

    private static async Task<object> EmailState(HttpContext http, ClinicDbContext db, IEmailSender sender, FileVault vault)
    {
        var mail = sender as ClinicMail;
        var account = mail is null ? null : await db.MailAccounts.AsNoTracking().SingleOrDefaultAsync();
        return new
        {
            managed = mail is null, available = vault.Configured, working = sender.IsConfigured && mail?.Problem is null, problem = mail?.Problem, address = account?.Address, connectedAt = account?.ConnectedAt,
            connectedBy = account is null ? null : await db.StaffUsers.Where(u => u.Id == account.ConnectedBy).Select(u => u.FullName).FirstOrDefaultAsync(),
            signInEmail = await db.StaffUsers.Where(u => u.Id == http.User.SubjectId()).Select(u => u.Email).FirstOrDefaultAsync(), // for the browser's password manager
        };
    }

    // ---------------- From the demo to real use ----------------

    private static void MapGoLive(IEndpointRouteBuilder g)
    {
        // What would be deleted, so the person who decides sees it first. "Added" is what people entered after the demo was loaded.
        g.MapGet("/demo-data", async (HttpContext http, ClinicDbContext db, IConfiguration config, ClinicBackups backups, CancellationToken ct) =>
        {
            if (await GoLive.StageAsync(db, ct) != ClinicStage.Demo) return Results.Ok(new { present = false });
            var loaded = (await db.Audit.Where(a => a.Action == "DemoSeeded").MaxAsync(a => (DateTimeOffset?)a.At, ct) ?? DateTimeOffset.MaxValue.AddDays(-1)).AddMinutes(5);
            return Results.Ok(new
            {
                present = true, ready = backups.Configured && SetupHere(http, config), patients = await db.Patients.CountAsync(ct), appointments = await db.Appointments.CountAsync(ct), staff = await db.StaffUsers.CountAsync(ct),
                addedPatients = await db.Patients.CountAsync(p => p.CreatedAt > loaded, ct), addedAppointments = await db.Appointments.CountAsync(a => a.CreatedAt > loaded, ct),
                addedStaff = await db.StaffUsers.CountAsync(u => u.CreatedAt > loaded && !u.Email.EndsWith("@dentalclinic.test"), ct),
            });
        });

        g.MapPost("/go-live", async (GoLiveRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IConfiguration config, ClinicBackups backups, CancellationToken ct) =>
        {
            if (await GoLive.StageAsync(db, ct) != ClinicStage.Demo) return Say.No("Already in real use", "This clinic holds no demo data, so there is nothing to remove.");
            if (!backups.Configured || !SetupHere(http, config))
                return Say.No("Not possible on this server", "Start the clinic with start-clinic on its own computer: it sets up the backup that is made first, and the page where the first account is created.");
            var user = await db.StaffUsers.FirstAsync(u => u.Id == http.User.SubjectId(), ct);
            var check = new Check().That(Passwords.Verify(body.Password ?? "", user.PasswordHash), "password", "The password is incorrect.")
                .That(body.Understood, "understood", "Confirm that you understand what is deleted.");
            if (check.Failed) return check.Result;

            string file;
            try { file = await backups.RunAsync(ct); }
            catch (Exception ex) when (ex is not OperationCanceledException) { return Results.Problem("The backup that has to come first did not work, so nothing was deleted. The reason is in the server's log.", statusCode: 503, title: "Nothing was changed"); }

            db.ChangeTracker.Clear();
            var result = await Work.InTransactionAsync(db, async () =>
            {
                await Work.LockAsync(db, "go-live");
                if (await GoLive.StageAsync(db) != ClinicStage.Demo) return Say.No("Already in real use", "This clinic holds no demo data, so there is nothing to remove.");
                await GoLive.RunAsync(db, time.Today);
                AuditLog.Add(db, http.User, "WentLive", "Database", detail: Path.GetFileName(file));
                await db.SaveChangesAsync();
                return Results.Ok(new { backup = Path.GetFileName(file) });
            });
            if (result is IStatusCodeHttpResult { StatusCode: 200 }) await http.SignOutAsync(AuthSetup.Scheme);
            return result;
        }).RequireRateLimiting("auth");
    }

    // ---------------- The first account ----------------

    /// <summary>
    /// Only when the server allows it (<c>Clinic:SetupInBrowser</c>, set by start-clinic) and only from the clinic's own computer:
    /// whoever creates the first account runs the clinic. Elsewhere <c>clinic-ops first-account</c> does this.
    /// </summary>
    public static bool SetupHere(HttpContext http, IConfiguration config) =>
        config.GetValue<bool>("Clinic:SetupInBrowser") && http.Connection.RemoteIpAddress is { } ip && IPAddress.IsLoopback(ip)
        && http.Request.Host.Host is "localhost" or "127.0.0.1" && !http.Request.Headers.ContainsKey("X-Forwarded-For");

    private static void MapSetup(IEndpointRouteBuilder app) =>
        app.MapPost("/api/setup", (SetupRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IConfiguration config, IOptions<ClinicSessionOptions> opts) => Work.InTransactionAsync(db, async () =>
        {
            if (!SetupHere(http, config)) return Results.NotFound();
            await Work.LockAsync(db, "first-account");
            if (await db.StaffUsers.AnyAsync()) return Say.No("Already set up", "This clinic already has accounts. Sign in, or ask the clinical lead to add you.");
            var check = new Check();
            var name = Codes.NormalizeName(check.Text(body.FullName, "fullName", "Enter the full name.", 120, 3));
            var specialty = check.Text(body.Specialty, "specialty", "Enter the specialty.", 80);
            var email = Codes.NormalizeEmail(body.Email ?? "");
            var weak = Passwords.Validate(body.Password ?? "");
            check.That(Validation.IsEmail(email), "email", "Enter a valid email address.").That(weak is null, "password", weak ?? "");
            if (check.Failed) return check.Result;

            // The owner of a small clinic is also its manager: without every permission they would first need a second account to set a price.
            var user = new StaffUser
            {
                FullName = name, Email = email, Role = Roles.Doctor, PasswordHash = Passwords.Hash(body.Password!), CanProvisionStaff = true, Permissions = Permissions.Keys, PasswordChangedAt = time.UtcNow,
            };
            user.Doctor = new DoctorProfile { User = user, Specialty = specialty, Bio = "" };
            db.StaffUsers.Add(user);
            (await db.BusinessSettings.SingleAsync()).Stage = ClinicStage.Live;
            AuditLog.Add(db, null, "StaffProvisioned", "StaffUser", user.Id, "First account");
            await db.SaveChangesAsync();
            return Results.Ok(await AuthEndpoints.CompleteStaffSignInAsync(http, db, time, opts.Value, user, twoStepMissing: TwoStepEndpoints.Required(config)));
        })).AllowAnonymous().RequireRateLimiting("auth");
}
