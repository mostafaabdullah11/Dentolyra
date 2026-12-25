using System.Security.Claims;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Auth;

public static class ClinicClaims
{
    public const string Subject = "sub";
    public const string Name = "name";
    public const string Role = "role";
    public const string Session = "sid";
    public const string DoctorId = "doctor_id";
    public const string CanProvision = "can_provision";
    public const string MustChangePassword = "must_change_password";
    public const string MustSetUpTwoStep = "must_set_up_two_step";
}

public sealed class ClinicSessionOptions
{
    public const string Section = "Sessions";
    public int StaffHours { get; set; } = 10;
    public int PatientMinutes { get; set; } = 60;
    /// <summary>"Always" outside local development (HTTPS).</summary>
    public string CookieSecure { get; set; } = "Always";
}

public static class AuthSetup
{
    public const string Scheme = CookieAuthenticationDefaults.AuthenticationScheme;
    public const string CookieName = "dc_session";

    public static IServiceCollection AddClinicAuth(this IServiceCollection services, IConfiguration config)
    {
        var options = config.GetSection(ClinicSessionOptions.Section).Get<ClinicSessionOptions>() ?? new ClinicSessionOptions();
        services.Configure<ClinicSessionOptions>(config.GetSection(ClinicSessionOptions.Section));

        services.AddAuthentication(Scheme).AddCookie(Scheme, c =>
        {
            c.Cookie.Name = CookieName;
            c.Cookie.HttpOnly = true;
            c.Cookie.SameSite = SameSiteMode.Strict;
            c.Cookie.SecurePolicy = options.CookieSecure == "SameAsRequest" ? CookieSecurePolicy.SameAsRequest : CookieSecurePolicy.Always;
            c.Cookie.Path = "/";
            c.SlidingExpiration = false;
            // APIs answer with status codes, never login redirects.
            c.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = StatusCodes.Status401Unauthorized; return Task.CompletedTask; };
            c.Events.OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode = StatusCodes.Status403Forbidden; return Task.CompletedTask; };
            c.Events.OnValidatePrincipal = ValidateSessionAsync;
        });

        services.AddAuthorizationBuilder()
            .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
            .AddPolicy(Policies.DoctorOnly, p => p.RequireRole(Roles.Doctor))
            .AddPolicy(Policies.ReceptionOnly, p => p.RequireRole(Roles.Reception))
            .AddPolicy(Policies.PatientOnly, p => p.RequireRole(Roles.Patient))
            .AddPolicy(Policies.Staff, p => p.RequireRole(Roles.Doctor, Roles.Reception))
            .AddPolicy(Policies.AnyStaff, p => p.RequireRole([.. Roles.Staff]))
            .AddPolicy(Policies.StaffProvisioning, p => p.RequireRole(Roles.Doctor).RequireClaim(ClinicClaims.CanProvision, "true"));

        services.AddScoped<StaffPermissions>();
        services.AddScoped<IAuthorizationHandler, PermissionHandler>();
        return services;
    }

    /// <summary>Every request re-checks the server-side session: revoked or expired sessions stop working immediately.</summary>
    private static async Task ValidateSessionAsync(CookieValidatePrincipalContext ctx)
    {
        var sid = ctx.Principal?.FindFirstValue(ClinicClaims.Session);
        var role = ctx.Principal?.FindFirstValue(ClinicClaims.Role);
        if (!Guid.TryParse(sid, out var sessionId) || !Roles.IsValid(role))
        {
            ctx.RejectPrincipal();
            return;
        }
        var db = ctx.HttpContext.RequestServices.GetRequiredService<ClinicDbContext>();
        var time = ctx.HttpContext.RequestServices.GetRequiredService<ClinicTime>();
        var session = await db.Sessions.AsNoTracking().FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session is null || session.RevokedAt is not null || session.ExpiresAt <= time.UtcNow || session.Role != role)
        {
            ctx.RejectPrincipal();
            await ctx.HttpContext.SignOutAsync(Scheme);
        }
    }

    public static async Task<DateTimeOffset> SignInAsync(HttpContext http, ClinicDbContext db, ClinicTime time, string subjectType, Guid subjectId, string role, string displayName, TimeSpan lifetime, IEnumerable<Claim>? extra = null)
    {
        var session = new AuthSession { SubjectType = subjectType, SubjectId = subjectId, Role = role, CreatedAt = time.UtcNow, ExpiresAt = time.UtcNow.Add(lifetime) };
        db.Sessions.Add(session);
        await db.SaveChangesAsync();

        var claims = new List<Claim>
        {
            new(ClinicClaims.Subject, subjectId.ToString()),
            new(ClinicClaims.Name, displayName),
            new(ClinicClaims.Role, role),
            new(ClinicClaims.Session, session.Id.ToString()),
        };
        if (extra is not null) claims.AddRange(extra);
        var identity = new ClaimsIdentity(claims, Scheme, ClinicClaims.Name, ClinicClaims.Role);
        // The cookie handler and the DB session both run on the clinic clock (the DI TimeProvider).
        // The browser times its own sign-out on the real clock, so it receives the real-time equivalent.
        await http.SignInAsync(Scheme, new ClaimsPrincipal(identity), new AuthenticationProperties
        {
            IsPersistent = false,
            ExpiresUtc = session.ExpiresAt,
            AllowRefresh = false,
        });
        return DateTimeOffset.UtcNow.Add(lifetime);
    }
}

public static class PrincipalExtensions
{
    public static Guid SubjectId(this ClaimsPrincipal user) => Guid.Parse(user.FindFirstValue(ClinicClaims.Subject)!);
    public static string RoleName(this ClaimsPrincipal user) => user.FindFirstValue(ClinicClaims.Role) ?? "";
    public static Guid? SessionId(this ClaimsPrincipal user) => Guid.TryParse(user.FindFirstValue(ClinicClaims.Session), out var id) ? id : null;
    /// <summary>The DoctorProfile id of a signed-in doctor.</summary>
    public static Guid DoctorId(this ClaimsPrincipal user) => Guid.Parse(user.FindFirstValue(ClinicClaims.DoctorId)!);
    public static bool IsDoctor(this ClaimsPrincipal user) => user.IsInRole(Roles.Doctor);
    public static bool IsReception(this ClaimsPrincipal user) => user.IsInRole(Roles.Reception);
    public static bool IsManager(this ClaimsPrincipal user) => user.IsInRole(Roles.Manager);
}

/// <summary>Baseline browser security headers for every response (API and served web app).</summary>
public sealed class SecurityHeadersMiddleware(RequestDelegate next)
{
    public const string ContentSecurityPolicy =
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; " +
        "connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

    public Task InvokeAsync(HttpContext ctx)
    {
        var h = ctx.Response.Headers;
        h["X-Content-Type-Options"] = "nosniff";
        h["X-Frame-Options"] = "DENY";
        h["Referrer-Policy"] = "no-referrer";
        h["Permissions-Policy"] = "camera=(), geolocation=(), payment=(), microphone=(self)";
        h["Content-Security-Policy"] = ContentSecurityPolicy;
        if (ctx.Request.Path.StartsWithSegments("/api")) h.CacheControl = "no-store";
        return next(ctx);
    }
}

/// <summary>
/// A staff member signed in with a temporary password may only read their session, change the password or sign out. When the
/// clinic requires two-step sign-in, someone without it can only set it up.
/// </summary>
public sealed class MustChangePasswordMiddleware(RequestDelegate next)
{
    private static readonly string[] Allowed = ["/api/auth/session", "/api/auth/logout", "/api/auth/staff/change-password", "/api/health"];

    public Task InvokeAsync(HttpContext ctx)
    {
        if (ctx.User.HasClaim(ClinicClaims.MustChangePassword, "true") && ctx.Request.Path.StartsWithSegments("/api")
            && !Allowed.Any(p => ctx.Request.Path.StartsWithSegments(p)))
        {
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
            return ctx.Response.WriteAsJsonAsync(new { title = "Password change required", detail = "Choose your own password before continuing.", code = "password_change_required" });
        }
        if (ctx.User.HasClaim(ClinicClaims.MustSetUpTwoStep, "true") && ctx.Request.Path.StartsWithSegments("/api")
            && !Allowed.Append("/api/auth/staff/two-step").Any(p => ctx.Request.Path.StartsWithSegments(p)))
        {
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
            return ctx.Response.WriteAsJsonAsync(new { title = "Two-step sign-in required", detail = "Set up two-step sign-in before continuing.", code = "two_step_required" });
        }
        return next(ctx);
    }
}

/// <summary>
/// CSRF defence for cookie auth: state-changing API calls must carry a custom header that browsers
/// cannot add cross-site without a CORS preflight (and no CORS is enabled). Combined with SameSite=Strict.
/// </summary>
public sealed class CsrfHeaderMiddleware(RequestDelegate next)
{
    public const string Header = "X-Requested-With";
    public const string Value = "DentalClinic";

    public Task InvokeAsync(HttpContext ctx)
    {
        var method = ctx.Request.Method;
        var unsafeMethod = !(HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method));
        if (unsafeMethod && ctx.Request.Path.StartsWithSegments("/api") && ctx.Request.Headers[Header] != Value)
        {
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
            return ctx.Response.WriteAsJsonAsync(new { title = "Missing request verification header." });
        }
        return next(ctx);
    }
}
