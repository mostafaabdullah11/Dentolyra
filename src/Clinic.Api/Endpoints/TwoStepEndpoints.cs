using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Clinic.Api.Endpoints;

public sealed record LoginCodeRequest(string? Ticket, string? Code);
public sealed record TwoStepStartRequest(string? Password);
public sealed record TwoStepCodeRequest(string? Code);
public sealed record TwoStepChangeRequest(string? Password, string? Code);

/// <summary>
/// Two-step sign-in for staff: password, then a code from an authenticator app (or a one-use recovery code). Each person can
/// switch it on; <c>Auth:RequireTwoStep</c> makes it obligatory for everyone with a staff account.
/// </summary>
public static class TwoStepEndpoints
{
    public const int RecoveryCodes = 8;
    private const string Wrong = "This code is not right or was already used. Wait for the next one in your app and try again.";

    private static ITimeLimitedDataProtector Tickets(IDataProtectionProvider p) => p.CreateProtector("staff-second-step").ToTimeLimitedDataProtector();

    /// <summary>Proof that the password was right, valid for five minutes and only while the password stays the same.</summary>
    public static string Ticket(IDataProtectionProvider p, StaffUser user) => Tickets(p).Protect($"{user.Id:N}{user.PasswordHash[^16..]}", TimeSpan.FromMinutes(5));

    public static bool Required(IConfiguration config) => config.GetValue("Auth:RequireTwoStep", false);

    public static IEndpointRouteBuilder MapTwoStepEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/auth/staff/login/code", async (LoginCodeRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault, IDataProtectionProvider protection, IOptions<ClinicSessionOptions> opts) =>
        {
            var again = Results.Problem("Please enter your email and password again.", statusCode: 401, title: "Sign-in expired");
            string plain;
            try { plain = Tickets(protection).Unprotect(body.Ticket ?? ""); }
            catch (System.Security.Cryptography.CryptographicException) { return again; }
            if (!Guid.TryParseExact(plain[..32], "N", out var id)) return again;
            await using var tx = await db.Database.BeginTransactionAsync();
            await Work.LockAsync(db, "two-step:" + id); // a code works once, also when it is sent twice at the same moment
            var user = await db.StaffUsers.Include(u => u.Doctor).FirstOrDefaultAsync(u => u.Id == id && u.Active);
            if (user is null || user.PasswordHash[^16..] != plain[32..]) return again;
            if (user.LockedUntil > time.UtcNow) return Results.Problem("Too many wrong codes. Try again in 15 minutes.", statusCode: 401, title: "Sign-in failed");
            if (!await AcceptAsync(db, vault, time, id, body.Code ?? "", allowRecovery: true))
            {
                AuthEndpoints.CountFailure(user, time.UtcNow);
                AuditLog.Add(db, null, "StaffSecondStepFailed", "StaffUser", id);
                await db.SaveChangesAsync();
                await tx.CommitAsync();
                return Results.Problem(Wrong, statusCode: 401, title: "Sign-in failed");
            }
            (user.FailedLogins, user.LockedUntil) = (0, null);
            var payload = await AuthEndpoints.CompleteStaffSignInAsync(http, db, time, opts.Value, user, twoStepMissing: false);
            AuditLog.Add(db, null, "StaffLogin", "StaffUser", id, "TwoStep");
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.Ok(payload);
        }).AllowAnonymous().RequireRateLimiting("auth");

        var g = app.MapGroup("/api/auth/staff/two-step").RequireAuthorization(Policies.AnyStaff);

        g.MapGet("/", async (HttpContext http, ClinicDbContext db, FileVault vault, IConfiguration config) =>
        {
            var id = http.User.SubjectId();
            var t = await db.StaffTwoStep.AsNoTracking().FirstOrDefaultAsync(x => x.StaffId == id && x.EnabledAt != null);
            return Results.Ok(new
            {
                available = vault.Configured, enabled = t is not null, enabledAt = t?.EnabledAt, required = Required(config),
                recoveryCodesLeft = t is null ? 0 : await db.StaffRecoveryCodes.CountAsync(c => c.StaffId == id && c.UsedAt == null),
            });
        });

        g.MapPost("/start", async (TwoStepStartRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault) =>
        {
            if (!vault.Configured) return Results.Problem("This server has no encryption key, so two-step sign-in cannot be set up.", statusCode: 503, title: "Not available");
            var user = await db.StaffUsers.FirstAsync(u => u.Id == http.User.SubjectId());
            if (!Passwords.Verify(body.Password ?? "", user.PasswordHash)) return Say.Field("password", "The password is incorrect.");
            var t = await db.StaffTwoStep.FirstOrDefaultAsync(x => x.StaffId == user.Id);
            if (t?.EnabledAt is not null) return Say.No("Already on", "Two-step sign-in is already on. Switch it off first to use another phone.");
            if (t is null) db.StaffTwoStep.Add(t = new StaffTwoStep { StaffId = user.Id });
            var secret = Totp.NewSecret();
            (t.SealedSecret, t.CreatedAt, t.LastStep) = (vault.SealSecret(user.Id, secret), time.UtcNow, 0);
            return await Work.SaveAsync(db) ?? Results.Ok(new { key = Totp.ToBase32(secret), uri = Totp.Uri(secret, user.Email) });
        }).RequireRateLimiting("auth");

        g.MapPost("/enable", async (TwoStepCodeRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault, IOptions<ClinicSessionOptions> opts) =>
        {
            var user = await db.StaffUsers.Include(u => u.Doctor).FirstAsync(u => u.Id == http.User.SubjectId());
            var t = await db.StaffTwoStep.FirstOrDefaultAsync(x => x.StaffId == user.Id && x.EnabledAt == null);
            if (t is null) return Say.No("Start again", "Open the set-up again and scan the new code.");
            if (Totp.Verify(vault.OpenSecret(user.Id, t.SealedSecret), body.Code ?? "", time.UtcNow, t.LastStep) is not { } step) return Say.Field("code", Wrong);
            (t.EnabledAt, t.LastStep) = (time.UtcNow, step);
            var codes = await NewRecoveryCodesAsync(db, user.Id);
            AuditLog.Add(db, http.User, "TwoStepEnabled", "StaffUser", user.Id);
            if (await Work.SaveAsync(db) is { } problem) return problem;
            // Everyone signed in with only the password is signed out; this browser gets a fresh session.
            await AuthEndpoints.RevokeStaffSessionsAsync(db, user.Id, time.UtcNow);
            var session = await AuthEndpoints.CompleteStaffSignInAsync(http, db, time, opts.Value, user, twoStepMissing: false);
            return Results.Ok(new { recoveryCodes = codes, session });
        }).RequireRateLimiting("auth");

        g.MapPost("/disable", (TwoStepChangeRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault, IConfiguration config) => Work.InTransactionAsync(db, async () =>
        {
            if (Required(config)) return Say.No("Required by the clinic", "The clinic requires two-step sign-in, so it cannot be switched off.");
            if (await ConfirmAsync(body, http, db, time, vault) is { } refused) return refused;
            await RemoveAsync(db, http.User.SubjectId());
            AuditLog.Add(db, http.User, "TwoStepDisabled", "StaffUser", http.User.SubjectId());
            await db.SaveChangesAsync();
            return Results.NoContent();
        })).RequireRateLimiting("auth");

        g.MapPost("/recovery-codes", (TwoStepChangeRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault) => Work.InTransactionAsync(db, async () =>
        {
            if (await ConfirmAsync(body, http, db, time, vault) is { } refused) return refused;
            var codes = await NewRecoveryCodesAsync(db, http.User.SubjectId());
            AuditLog.Add(db, http.User, "RecoveryCodesReplaced", "StaffUser", http.User.SubjectId());
            await db.SaveChangesAsync();
            return Results.Ok(new { recoveryCodes = codes });
        })).RequireRateLimiting("auth");

        // Lost phone and no recovery codes left: the clinical lead checks who it is and removes the second step.
        app.MapPost("/api/staff/{id:guid}/two-step/reset", (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) => Work.InTransactionAsync(db, async () =>
        {
            if (id == http.User.SubjectId()) return Say.No("Not allowed", "Use My account for your own two-step sign-in.");
            if (!await db.StaffTwoStep.AnyAsync(t => t.StaffId == id)) return Results.NotFound();
            await RemoveAsync(db, id);
            await AuthEndpoints.RevokeStaffSessionsAsync(db, id, time.UtcNow);
            AuditLog.Add(db, http.User, "TwoStepReset", "StaffUser", id, "Administrator");
            await db.SaveChangesAsync();
            return Results.NoContent();
        })).RequireAuthorization(Policies.StaffProvisioning);

        return app;
    }

    private static async Task<IResult?> ConfirmAsync(TwoStepChangeRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, FileVault vault)
    {
        var user = await db.StaffUsers.AsNoTracking().FirstAsync(u => u.Id == http.User.SubjectId());
        await Work.LockAsync(db, "two-step:" + user.Id);
        if (!Passwords.Verify(body.Password ?? "", user.PasswordHash)) return Say.Field("password", "The password is incorrect.");
        if (!await db.StaffTwoStep.AnyAsync(t => t.StaffId == user.Id && t.EnabledAt != null)) return Say.No("Not on", "Two-step sign-in is not switched on.");
        return await AcceptAsync(db, vault, time, user.Id, body.Code ?? "", allowRecovery: true) ? null : Say.Field("code", Wrong);
    }

    /// <summary>Checks and uses up a code. The caller saves.</summary>
    private static async Task<bool> AcceptAsync(ClinicDbContext db, FileVault vault, ClinicTime time, Guid staffId, string code, bool allowRecovery)
    {
        var t = await db.StaffTwoStep.FirstOrDefaultAsync(x => x.StaffId == staffId && x.EnabledAt != null);
        if (t is null) return false;
        if (Totp.Verify(vault.OpenSecret(staffId, t.SealedSecret), code, time.UtcNow, t.LastStep) is { } step)
        {
            t.LastStep = step;
            return true;
        }
        if (!allowRecovery || code.Count(char.IsLetterOrDigit) != 12) return false;
        var hash = Codes.HashRecovery(staffId, code);
        var recovery = await db.StaffRecoveryCodes.FirstOrDefaultAsync(c => c.StaffId == staffId && c.CodeHash == hash && c.UsedAt == null);
        if (recovery is null) return false;
        recovery.UsedAt = time.UtcNow;
        return true;
    }

    private static async Task<string[]> NewRecoveryCodesAsync(ClinicDbContext db, Guid staffId)
    {
        db.StaffRecoveryCodes.RemoveRange(await db.StaffRecoveryCodes.Where(c => c.StaffId == staffId).ToListAsync());
        var codes = Enumerable.Range(0, RecoveryCodes).Select(_ => Codes.Recovery()).ToArray();
        db.StaffRecoveryCodes.AddRange(codes.Select(c => new StaffRecoveryCode { StaffId = staffId, CodeHash = Codes.HashRecovery(staffId, c) }));
        return codes;
    }

    private static async Task RemoveAsync(ClinicDbContext db, Guid staffId)
    {
        db.StaffRecoveryCodes.RemoveRange(await db.StaffRecoveryCodes.Where(c => c.StaffId == staffId).ToListAsync());
        db.StaffTwoStep.RemoveRange(await db.StaffTwoStep.Where(c => c.StaffId == staffId).ToListAsync());
    }
}
