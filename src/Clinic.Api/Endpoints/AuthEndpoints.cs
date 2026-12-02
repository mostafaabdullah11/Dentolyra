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

public static class AuthEndpoints
{
    private const int MaxFailedLogins = 5;
    private static readonly string DummyHash = Passwords.Hash("timing-equalizer-not-a-password-1");

    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var auth = app.MapGroup("/api/auth").AllowAnonymous();

        auth.MapPost("/staff/login", async (StaffLoginRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IOptions<ClinicSessionOptions> opts) =>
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
                if (!(user.LockedUntil > time.UtcNow) && ++user.FailedLogins >= MaxFailedLogins)
                {
                    user.LockedUntil = time.UtcNow.AddMinutes(15);
                    user.FailedLogins = 0;
                }
                AuditLog.Add(db, null, "StaffLoginFailed", "StaffUser", user.Id);
                await db.SaveChangesAsync();
                return Results.Problem(generic, statusCode: 401, title: "Sign-in failed");
            }
            user.FailedLogins = 0;
            user.LockedUntil = null;
            var extra = new List<Claim>();
            if (user.Doctor is not null) extra.Add(new Claim(ClinicClaims.DoctorId, user.Doctor.Id.ToString()));
            if (user.CanProvisionStaff) extra.Add(new Claim(ClinicClaims.CanProvision, "true"));
            var expires = await AuthSetup.SignInAsync(http, db, time, "Staff", user.Id, user.Role, user.FullName, TimeSpan.FromHours(opts.Value.StaffHours), extra);
            AuditLog.Add(db, null, "StaffLogin", "StaffUser", user.Id);
            await db.SaveChangesAsync();
            return Results.Ok(SessionPayload(user.Id, user.FullName, user.Role, expires, user.CanProvisionStaff));
        }).RequireRateLimiting("auth");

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
            return Results.Ok(SessionPayload(account.Id, email, Roles.Patient, expires, false));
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
            return Results.Ok(SessionPayload(user.SubjectId(), user.Identity!.Name ?? "", user.RoleName(), expiresAt,
                user.HasClaim(ClinicClaims.CanProvision, "true")));
        });

        // ---- Staff provisioning: primary Doctor with explicit permission only ----
        var staff = app.MapGroup("/api/staff").RequireAuthorization(Policies.StaffProvisioning);
        staff.MapGet("/", async (ClinicDbContext db) =>
            Results.Ok(await db.StaffUsers.AsNoTracking().Include(u => u.Doctor).OrderBy(u => u.Role).ThenBy(u => u.FullName)
                .Select(u => new { u.Id, u.FullName, u.Email, u.Role, u.Active, specialty = u.Doctor != null ? u.Doctor.Specialty : null, u.CanProvisionStaff })
                .ToListAsync()));

        staff.MapPost("/", async (ProvisionStaffRequest body, HttpContext http, ClinicDbContext db) =>
        {
            var errors = new Dictionary<string, string[]>();
            var name = Codes.NormalizeName(body.FullName ?? "");
            var email = Codes.NormalizeEmail(body.Email ?? "");
            if (name.Length < 3) errors["fullName"] = ["Enter the full name."];
            if (!Validation.IsEmail(email)) errors["email"] = ["Enter a valid email address."];
            if (body.Role is not (Roles.Doctor or Roles.Reception)) errors["role"] = ["Choose Doctor or Reception."];
            if (body.Role == Roles.Doctor && string.IsNullOrWhiteSpace(body.Specialty)) errors["specialty"] = ["Enter the specialty."];
            if (Passwords.Validate(body.TemporaryPassword ?? "") is { } pwError) errors["temporaryPassword"] = [pwError];
            if (errors.Count == 0 && await db.StaffUsers.AnyAsync(u => u.Email == email)) errors["email"] = ["A staff account with this email already exists."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var user = new StaffUser { FullName = name, Email = email, Role = body.Role!, PasswordHash = Passwords.Hash(body.TemporaryPassword!) };
            db.StaffUsers.Add(user);
            if (user.Role == Roles.Doctor)
                db.Doctors.Add(new DoctorProfile { User = user, Specialty = body.Specialty!.Trim(), Bio = "" });
            AuditLog.Add(db, http.User, "StaffProvisioned", "StaffUser", user.Id, user.Role);
            await db.SaveChangesAsync();
            return Results.Created($"/api/staff/{user.Id}", new { user.Id, user.FullName, user.Email, user.Role });
        });

        return app;
    }

    private static object SessionPayload(Guid id, string name, string role, DateTimeOffset expiresAt, bool canProvision) =>
        new { user = new { id, displayName = name, role, canProvisionStaff = canProvision }, expiresAt };
}

public static class Validation
{
    public static bool IsEmail(string e) => e.Length <= 200 && System.Text.RegularExpressions.Regex.IsMatch(e, @"^[^@\s]+@[^@\s]+\.[^@\s]+$");
    /// <summary>Egyptian mobile: 11 digits, 010/011/012/015.</summary>
    public static bool IsMobile(string p) => System.Text.RegularExpressions.Regex.IsMatch(p, @"^01[0125]\d{8}$");
    public static bool TryDate(string? s, out DateOnly d) => DateOnly.TryParseExact(s, "yyyy-MM-dd", out d);
    public static bool TryTime(string? s, out TimeOnly t) => TimeOnly.TryParseExact(s, "HH:mm", out t);
}
