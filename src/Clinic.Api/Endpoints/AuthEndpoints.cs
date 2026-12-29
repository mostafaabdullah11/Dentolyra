using System.Security.Claims;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Clinic.Api.Endpoints;

public sealed record StaffLoginRequest(string? Email, string? Password);
public sealed record OtpRequest(string? Email);
public sealed record OtpVerifyRequest(string? Email, string? Code);
public sealed record ProvisionStaffRequest(string? FullName, string? Email, string? Role, string? Specialty, string? TemporaryPassword);
public sealed record UpdateStaffRequest(string? FullName, string? Email, string? Specialty, bool? CanProvisionStaff);
public sealed record DeactivateStaffRequest(bool Confirm);
public sealed record ResetStaffPasswordRequest(string? TemporaryPassword);
public sealed record ChangePasswordRequest(string? CurrentPassword, string? NewPassword);
public sealed record StaffResetRequest(string? Email, string? Code, string? NewPassword);

public static class AuthEndpoints
{
    private const int MaxFailedLogins = 5;
    private static readonly string DummyHash = Passwords.Hash("timing-equalizer-not-a-password-1");

    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var auth = app.MapGroup("/api/auth").AllowAnonymous();

        auth.MapPost("/staff/login", async (StaffLoginRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IOptions<ClinicSessionOptions> opts, IConfiguration config, Microsoft.AspNetCore.DataProtection.IDataProtectionProvider protection) =>
        {
            const string generic = "Email or password is incorrect, or the account is temporarily locked.";
            var email = Codes.NormalizeEmail(body.Email ?? "");
            var user = await db.StaffUsers.Include(u => u.Doctor).FirstOrDefaultAsync(u => u.Email == email);
            if (user is null || !user.Active)
            {
                Passwords.Verify(body.Password ?? "", DummyHash); // equalize timing; no account enumeration
                AuditLog.Add(db, null, "StaffLoginFailed", "StaffUser");
                await db.SaveChangesAsync();
                return Results.Problem(generic, statusCode: 401, title: "Sign-in failed");
            }
            if (user.LockedUntil > time.UtcNow || !Passwords.Verify(body.Password ?? "", user.PasswordHash))
            {
                if (!(user.LockedUntil > time.UtcNow)) CountFailure(user, time.UtcNow);
                AuditLog.Add(db, null, "StaffLoginFailed", "StaffUser", user.Id);
                await db.SaveChangesAsync();
                return Results.Problem(generic, statusCode: 401, title: "Sign-in failed");
            }
            // The right password is only the first step. Wrong attempts keep counting until the code is right too, so the
            // password cannot be used to get endless tries at the code.
            var twoStep = await db.StaffTwoStep.AnyAsync(t => t.StaffId == user.Id && t.EnabledAt != null);
            if (twoStep) return Results.Ok(new { twoStep = true, ticket = TwoStepEndpoints.Ticket(protection, user) });
            user.FailedLogins = 0;
            user.LockedUntil = null;
            var payload = await CompleteStaffSignInAsync(http, db, time, opts.Value, user, twoStepMissing: TwoStepEndpoints.Required(config));
            AuditLog.Add(db, null, "StaffLogin", "StaffUser", user.Id);
            await db.SaveChangesAsync();
            return Results.Ok(payload);
        }).RequireRateLimiting("auth");

        // Signed-in staff choose a new password (required after a temporary one). Other sessions are signed out.
        app.MapPost("/api/auth/staff/change-password", async (ChangePasswordRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IOptions<ClinicSessionOptions> opts, IConfiguration config) =>
        {
            var user = await db.StaffUsers.Include(u => u.Doctor).FirstOrDefaultAsync(u => u.Id == http.User.SubjectId());
            if (user is null || !user.Active) return Results.Unauthorized();
            if (!Passwords.Verify(body.CurrentPassword ?? "", user.PasswordHash))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["currentPassword"] = ["The current password is incorrect."] });
            if (Passwords.Validate(body.NewPassword ?? "") is { } pwError)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["newPassword"] = [pwError] });
            if (Passwords.Verify(body.NewPassword!, user.PasswordHash))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["newPassword"] = ["Choose a password different from the current one."] });

            user.PasswordHash = Passwords.Hash(body.NewPassword!);
            user.MustChangePassword = false;
            user.PasswordChangedAt = time.UtcNow;
            await RevokeStaffSessionsAsync(db, user.Id, time.UtcNow);
            AuditLog.Add(db, http.User, "StaffPasswordChanged", "StaffUser", user.Id);
            await db.SaveChangesAsync();
            var missing = TwoStepEndpoints.Required(config) && !await db.StaffTwoStep.AnyAsync(t => t.StaffId == user.Id && t.EnabledAt != null);
            return Results.Ok(await CompleteStaffSignInAsync(http, db, time, opts.Value, user, missing));
        }).RequireAuthorization(Policies.AnyStaff);

        // Password recovery by emailed one-time code. Same answer whether or not the account exists.
        auth.MapPost("/staff/forgot-password", async (OtpRequest body, ClinicDbContext db, OtpService otp, IEmailSender mail) =>
        {
            var email = Codes.NormalizeEmail(body.Email ?? "");
            if (!Validation.IsEmail(email))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["email"] = ["Enter a valid email address."] });
            if (!mail.IsConfigured) throw new EmailDeliveryException("Email delivery is not configured on this server.");
            if (await db.StaffUsers.AnyAsync(u => u.Email == email && u.Active))
                await otp.IssueAsync(email, OtpPurpose.StaffReset);
            AuditLog.Add(db, null, "StaffResetRequested", "OtpChallenge");
            await db.SaveChangesAsync();
            return Results.Accepted(value: new { message = "If this is an active staff account, a 6-digit code is on its way. It expires in 10 minutes." });
        }).RequireRateLimiting("otp");

        auth.MapPost("/staff/reset-password", async (StaffResetRequest body, ClinicDbContext db, ClinicTime time, OtpService otp) =>
        {
            var email = Codes.NormalizeEmail(body.Email ?? "");
            if (Passwords.Validate(body.NewPassword ?? "") is { } pwError)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["newPassword"] = [pwError] });
            var result = await otp.VerifyAsync(email, OtpPurpose.StaffReset, body.Code ?? "");
            var user = result == OtpResult.Ok ? await db.StaffUsers.FirstOrDefaultAsync(u => u.Email == email && u.Active) : null;
            if (user is null)
            {
                AuditLog.Add(db, null, "StaffResetRejected", "OtpChallenge", detail: result.ToString());
                await db.SaveChangesAsync();
                return Results.Problem(OtpService.Message(result == OtpResult.Ok ? OtpResult.Invalid : result), statusCode: 400, title: "Reset failed");
            }
            user.PasswordHash = Passwords.Hash(body.NewPassword!);
            user.MustChangePassword = false;
            user.PasswordChangedAt = time.UtcNow;
            user.FailedLogins = 0;
            user.LockedUntil = null;
            await RevokeStaffSessionsAsync(db, user.Id, time.UtcNow);
            AuditLog.Add(db, null, "StaffPasswordReset", "StaffUser", user.Id, "EmailCode");
            await db.SaveChangesAsync();
            return Results.Ok(new { message = "Your password was changed. Sign in with the new password." });
        }).RequireRateLimiting("otp");

        // Always the same answer, whether or not the email is known (no account enumeration).
        auth.MapPost("/patient/request-code", async (OtpRequest body, ClinicDbContext db, OtpService otp) =>
        {
            var email = Codes.NormalizeEmail(body.Email ?? "");
            if (!Validation.IsEmail(email))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["email"] = ["Enter a valid email address."] });
            var wait = await otp.IssueAsync(email, OtpPurpose.Login);
            AuditLog.Add(db, null, "PatientCodeRequested", "OtpChallenge");
            await db.SaveChangesAsync();
            return Results.Accepted(value: new
            {
                message = "If this address can receive email, a 6-digit code is on its way. It expires in 10 minutes.",
                retryAfterSeconds = wait,
            });
        }).RequireRateLimiting("otp");

        auth.MapPost("/patient/verify", async (OtpVerifyRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, OtpService otp, IOptions<ClinicSessionOptions> opts) =>
        {
            var email = Codes.NormalizeEmail(body.Email ?? "");
            var result = await otp.VerifyAsync(email, OtpPurpose.Login, body.Code ?? "");
            if (result != OtpResult.Ok)
            {
                AuditLog.Add(db, null, "PatientCodeRejected", "OtpChallenge", detail: result.ToString());
                await db.SaveChangesAsync();
                return Results.Problem(OtpService.Message(result), statusCode: 400, title: "Verification failed");
            }
            // OTP proves control of the mailbox only. Record access still needs a staff-verified PortalIdentityLink.
            var account = await db.PortalAccounts.FirstOrDefaultAsync(a => a.Email == email);
            if (account is null)
            {
                account = new PortalAccount { Email = email, CreatedAt = time.UtcNow };
                db.PortalAccounts.Add(account);
            }
            account.LastLoginAt = time.UtcNow;
            await db.SaveChangesAsync();
            var expires = await AuthSetup.SignInAsync(http, db, time, "Portal", account.Id, Roles.Patient, email, TimeSpan.FromMinutes(opts.Value.PatientMinutes));
            AuditLog.Add(db, null, "PatientLogin", "PortalAccount", account.Id);
            await db.SaveChangesAsync();
            return Results.Ok(SessionPayload(account.Id, await PortalEndpoints.PersonName(db, account.Id, time) ?? email, Roles.Patient, expires, false));
        }).RequireRateLimiting("otp");

        app.MapPost("/api/auth/logout", async (HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (http.User.SessionId() is { } sid)
            {
                var s = await db.Sessions.FindAsync(sid);
                if (s is not null) s.RevokedAt = time.UtcNow;
                AuditLog.Add(db, http.User, "Logout", "AuthSession", sid);
                await db.SaveChangesAsync();
            }
            await http.SignOutAsync(AuthSetup.Scheme);
            return Results.NoContent();
        }).AllowAnonymous();

        app.MapGet("/api/auth/session", async (HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var user = http.User;
            var s = await db.Sessions.AsNoTracking().FirstAsync(x => x.Id == user.SessionId());
            var expiresAt = DateTimeOffset.UtcNow + (s.ExpiresAt - time.UtcNow); // real-clock equivalent for the browser
            var custom = s.SubjectType == "Staff" ? await db.StaffUsers.AsNoTracking().Where(u => u.Id == s.SubjectId).Select(u => u.Permissions).FirstOrDefaultAsync() : null;
            // Looked up each time, so the name appears as soon as Reception has linked the account.
            var name = (s.SubjectType == "Portal" ? await PortalEndpoints.PersonName(db, s.SubjectId, time) : null) ?? user.Identity!.Name ?? "";
            return Results.Ok(SessionPayload(user.SubjectId(), name, user.RoleName(), expiresAt,
                user.HasClaim(ClinicClaims.CanProvision, "true"), user.HasClaim(ClinicClaims.MustChangePassword, "true"), custom, user.HasClaim(ClinicClaims.MustSetUpTwoStep, "true")));
        });

        // ---- Staff accounts: primary Doctor with explicit permission only ----
        var staff = app.MapGroup("/api/staff").RequireAuthorization(Policies.StaffProvisioning);
        staff.MapGet("/", async (ClinicDbContext db) =>
            Results.Ok(await db.StaffUsers.AsNoTracking().Include(u => u.Doctor).OrderBy(u => u.Role).ThenBy(u => u.FullName)
                .Select(u => new
                {
                    u.Id, u.FullName, u.Email, u.Role, u.Active, specialty = u.Doctor != null ? u.Doctor.Specialty : null, u.CanProvisionStaff,
                    u.MustChangePassword, u.DeactivatedAt, u.PasswordChangedAt, locked = u.LockedUntil != null, twoStep = db.StaffTwoStep.Any(t => t.StaffId == u.Id && t.EnabledAt != null),
                })
                .ToListAsync()));

        staff.MapPut("/{id:guid}", async (Guid id, UpdateStaffRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var user = await db.StaffUsers.Include(u => u.Doctor).FirstOrDefaultAsync(u => u.Id == id);
            if (user is null) return Results.NotFound();
            var errors = new Dictionary<string, string[]>();
            var name = Codes.NormalizeName(body.FullName ?? "");
            var email = Codes.NormalizeEmail(body.Email ?? "");
            if (name.Length is < 3 or > 120) errors["fullName"] = ["Enter the full name."];
            if (!Validation.IsEmail(email)) errors["email"] = ["Enter a valid email address."];
            else if (email != user.Email && await db.StaffUsers.AnyAsync(u => u.Email == email && u.Id != id)) errors["email"] = ["A staff account with this email already exists."];
            if (user.Doctor is not null && string.IsNullOrWhiteSpace(body.Specialty)) errors["specialty"] = ["Enter the specialty."];
            if (body.CanProvisionStaff is true && user.Role != Roles.Doctor) errors["canProvisionStaff"] = ["Only a doctor can manage staff accounts."];
            if (body.CanProvisionStaff is false && user.CanProvisionStaff)
            {
                if (id == http.User.SubjectId()) errors["canProvisionStaff"] = ["You cannot remove your own staff-management permission."];
                else if (!await AnotherActiveProvisioner(db, id)) errors["canProvisionStaff"] = ["At least one active doctor must be able to manage staff."];
            }
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var changes = new List<string>();
            if (user.FullName != name) changes.Add("name");
            if (user.Email != email) changes.Add("email");
            user.FullName = name;
            user.Email = email;
            if (user.Doctor is not null && user.Doctor.Specialty != body.Specialty!.Trim()) { user.Doctor.Specialty = body.Specialty.Trim(); changes.Add("specialty"); }
            if (body.CanProvisionStaff is { } cp && cp != user.CanProvisionStaff)
            {
                user.CanProvisionStaff = cp;
                changes.Add(cp ? "permission-granted" : "permission-removed");
                // Permissions live in the session cookie, so a change takes effect at the next sign-in.
                await RevokeStaffSessionsAsync(db, user.Id, time.UtcNow);
            }
            AuditLog.Add(db, http.User, "StaffUpdated", "StaffUser", user.Id, string.Join(",", changes));
            await db.SaveChangesAsync();
            return Results.Ok(new { user.Id, user.FullName, user.Email, user.Role, user.CanProvisionStaff });
        });

        staff.MapPost("/{id:guid}/deactivate", async (Guid id, DeactivateStaffRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var user = await db.StaffUsers.Include(u => u.Doctor).FirstOrDefaultAsync(u => u.Id == id);
            if (user is null) return Results.NotFound();
            if (id == http.User.SubjectId()) return Results.Problem("You cannot deactivate your own account.", statusCode: 409, title: "Not allowed");
            if (!user.Active) return Results.Problem("This account is already deactivated.", statusCode: 409, title: "Already deactivated");
            if (user.CanProvisionStaff && !await AnotherActiveProvisioner(db, id))
                return Results.Problem("At least one active doctor must be able to manage staff.", statusCode: 409, title: "Not allowed");
            if (user.Doctor is not null)
            {
                var now = time.UtcNow;
                var upcoming = await db.Appointments.CountAsync(a => a.DoctorId == user.Doctor.Id && a.StartsAt > now && AppointmentRules.Active.Contains(a.Status));
                if (upcoming > 0 && !body.Confirm)
                    return Results.Json(new
                    {
                        title = "Doctor has upcoming appointments",
                        detail = $"{upcoming} upcoming appointment(s) stay booked with this doctor. Reception must reschedule or cancel them. Confirm to deactivate anyway.",
                        upcomingAppointments = upcoming, requiresConfirmation = true,
                    }, statusCode: 409);
                user.Doctor.Active = false; // no new bookings
            }
            user.Active = false;
            user.DeactivatedAt = time.UtcNow;
            await RevokeStaffSessionsAsync(db, user.Id, time.UtcNow);
            AuditLog.Add(db, http.User, "StaffDeactivated", "StaffUser", user.Id);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        staff.MapPost("/{id:guid}/reactivate", async (Guid id, HttpContext http, ClinicDbContext db) =>
        {
            var user = await db.StaffUsers.Include(u => u.Doctor).FirstOrDefaultAsync(u => u.Id == id);
            if (user is null) return Results.NotFound();
            if (user.Active) return Results.Problem("This account is already active.", statusCode: 409, title: "Already active");
            user.Active = true;
            user.DeactivatedAt = null;
            user.FailedLogins = 0;
            user.LockedUntil = null;
            if (user.Doctor is not null) user.Doctor.Active = true;
            AuditLog.Add(db, http.User, "StaffReactivated", "StaffUser", user.Id);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // Administrative reset: a temporary password the person must replace at next sign-in.
        staff.MapPost("/{id:guid}/reset-password", async (Guid id, ResetStaffPasswordRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var user = await db.StaffUsers.FirstOrDefaultAsync(u => u.Id == id);
            if (user is null) return Results.NotFound();
            if (id == http.User.SubjectId()) return Results.Problem("Use Change password for your own account.", statusCode: 409, title: "Not allowed");
            if (Passwords.Validate(body.TemporaryPassword ?? "") is { } pwError)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["temporaryPassword"] = [pwError] });
            user.PasswordHash = Passwords.Hash(body.TemporaryPassword!);
            user.MustChangePassword = true;
            user.PasswordChangedAt = time.UtcNow;
            user.FailedLogins = 0;
            user.LockedUntil = null;
            await RevokeStaffSessionsAsync(db, user.Id, time.UtcNow);
            AuditLog.Add(db, http.User, "StaffPasswordReset", "StaffUser", user.Id, "Administrator");
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        staff.MapPost("/", async (ProvisionStaffRequest body, HttpContext http, ClinicDbContext db) =>
        {
            var errors = new Dictionary<string, string[]>();
            var name = Codes.NormalizeName(body.FullName ?? "");
            var email = Codes.NormalizeEmail(body.Email ?? "");
            if (name.Length < 3) errors["fullName"] = ["Enter the full name."];
            if (!Validation.IsEmail(email)) errors["email"] = ["Enter a valid email address."];
            if (!Roles.Staff.Contains(body.Role)) errors["role"] = ["Choose Doctor, Reception or Manager."];
            if (body.Role == Roles.Doctor && string.IsNullOrWhiteSpace(body.Specialty)) errors["specialty"] = ["Enter the specialty."];
            if (Passwords.Validate(body.TemporaryPassword ?? "") is { } pwError) errors["temporaryPassword"] = [pwError];
            if (errors.Count == 0 && await db.StaffUsers.AnyAsync(u => u.Email == email)) errors["email"] = ["A staff account with this email already exists."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var user = new StaffUser { FullName = name, Email = email, Role = body.Role!, PasswordHash = Passwords.Hash(body.TemporaryPassword!), MustChangePassword = true };
            db.StaffUsers.Add(user);
            if (user.Role == Roles.Doctor)
                db.Doctors.Add(new DoctorProfile { User = user, Specialty = body.Specialty!.Trim(), Bio = "" });
            AuditLog.Add(db, http.User, "StaffProvisioned", "StaffUser", user.Id, user.Role);
            await db.SaveChangesAsync();
            return Results.Created($"/api/staff/{user.Id}", new { user.Id, user.FullName, user.Email, user.Role });
        });

        return app;
    }

    private static object SessionPayload(Guid id, string name, string role, DateTimeOffset expiresAt, bool canProvision, bool mustChangePassword = false, string[]? custom = null, bool mustSetUpTwoStep = false) =>
        new { user = new { id, displayName = name, role, canProvisionStaff = canProvision, mustChangePassword, mustSetUpTwoStep, permissions = Permissions.Of(role, custom) }, expiresAt };

    internal static void CountFailure(StaffUser user, DateTimeOffset now)
    {
        if (++user.FailedLogins < MaxFailedLogins) return;
        (user.LockedUntil, user.FailedLogins) = (now.AddMinutes(15), 0);
    }

    /// <summary>Starts the session (cookie plus server-side row) and returns what the web app needs to know about it.</summary>
    internal static async Task<object> CompleteStaffSignInAsync(HttpContext http, ClinicDbContext db, ClinicTime time, ClinicSessionOptions opts, StaffUser user, bool twoStepMissing)
    {
        var expires = await StaffSignInAsync(http, db, time, opts, user, twoStepMissing);
        return SessionPayload(user.Id, user.FullName, user.Role, expires, user.CanProvisionStaff, user.MustChangePassword, user.Permissions, twoStepMissing);
    }

    private static Task<DateTimeOffset> StaffSignInAsync(HttpContext http, ClinicDbContext db, ClinicTime time, ClinicSessionOptions opts, StaffUser user, bool twoStepMissing)
    {
        var extra = new List<Claim>();
        if (user.Doctor is not null) extra.Add(new Claim(ClinicClaims.DoctorId, user.Doctor.Id.ToString()));
        if (user.CanProvisionStaff) extra.Add(new Claim(ClinicClaims.CanProvision, "true"));
        if (user.MustChangePassword) extra.Add(new Claim(ClinicClaims.MustChangePassword, "true"));
        if (twoStepMissing) extra.Add(new Claim(ClinicClaims.MustSetUpTwoStep, "true"));
        return AuthSetup.SignInAsync(http, db, time, "Staff", user.Id, user.Role, user.FullName, TimeSpan.FromHours(opts.StaffHours), extra);
    }

    /// <summary>Signs a staff member out everywhere (server-side sessions are checked on every request).</summary>
    public static Task RevokeStaffSessionsAsync(ClinicDbContext db, Guid userId, DateTimeOffset now) =>
        db.Sessions.Where(s => s.SubjectType == "Staff" && s.SubjectId == userId && s.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, now));

    private static Task<bool> AnotherActiveProvisioner(ClinicDbContext db, Guid exceptId) =>
        db.StaffUsers.AnyAsync(u => u.Id != exceptId && u.Active && u.CanProvisionStaff);
}

public static class Validation
{
    public static bool IsEmail(string e) => e.Length <= 200 && System.Text.RegularExpressions.Regex.IsMatch(e, @"^[^@\s]+@[^@\s]+\.[^@\s]+$");
    /// <summary>Egyptian mobile: 11 digits, 010/011/012/015.</summary>
    public static bool IsMobile(string p) => System.Text.RegularExpressions.Regex.IsMatch(p, @"^01[0125]\d{8}$");
    public static bool TryDate(string? s, out DateOnly d) => DateOnly.TryParseExact(s, "yyyy-MM-dd", out d);
    public static bool TryTime(string? s, out TimeOnly t) => TimeOnly.TryParseExact(s, "HH:mm", out t);
}
