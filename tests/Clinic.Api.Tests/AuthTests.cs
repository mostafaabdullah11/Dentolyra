using System.Net;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>U13 staff role policy, U15 environment safety, E2E 5 OTP abuse & session enforcement.</summary>
[Collection("db")]
public sealed class AuthTests(ClinicApiFactory f)
{
    [Fact]
    public void Exactly_four_roles_exist()
    {
        // Manager was added by the owner in Phase 8; there is still no Admin, Moderator or Sales role.
        Assert.Equal(["Doctor", "Reception", "Manager", "Patient"], Roles.All);
        Assert.False(Roles.IsValid("Admin"));
        Assert.False(Roles.IsValid("doctor"));
    }

    [Theory]
    [InlineData("/api/auth/session")]
    [InlineData("/api/doctor/queue")]
    [InlineData("/api/appointments")]
    [InlineData("/api/patients")]
    [InlineData("/api/portal/me")]
    [InlineData("/api/reception/follow-ups")]
    [InlineData("/api/staff")]
    public async Task Protected_endpoints_reject_anonymous(string url)
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.Client().Get(url)).StatusCode);
    }

    [Fact]
    public async Task Each_role_reaches_only_its_own_area()
    {
        var doctor = await f.Doctor();
        var reception = await f.Reception();
        var patient = await f.Patient(Demo.MayaEmail);

        Assert.Equal(HttpStatusCode.OK, (await doctor.Get("/api/doctor/queue")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await doctor.Get("/api/patients")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await doctor.Get("/api/portal/me")).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await reception.Get("/api/patients")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get("/api/doctor/queue")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get("/api/portal/me")).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await patient.Get("/api/portal/me")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await patient.Get("/api/appointments")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await patient.Get("/api/doctor/queue")).StatusCode);
    }

    [Fact]
    public async Task Wrong_password_is_generic_and_repeated_failures_lock_the_account()
    {
        var api = f.Client();
        var unknown = await api.Post("/api/auth/staff/login", new { email = "nobody@dentalclinic.test", password = "whatever123" });
        var wrong = await api.Post("/api/auth/staff/login", new { email = Demo.Omar, password = "wrong-password-1" });
        Assert.Equal(HttpStatusCode.Unauthorized, unknown.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        Assert.Equal((await Api.Body(unknown)).Str("detail"), (await Api.Body(wrong)).Str("detail")); // no enumeration

        for (var i = 0; i < 5; i++) await api.Post("/api/auth/staff/login", new { email = "nada.karim@dentalclinic.test", password = "wrong-password-1" });
        var locked = await api.Post("/api/auth/staff/login", new { email = "nada.karim@dentalclinic.test", password = Seeder.DemoPassword });
        Assert.Equal(HttpStatusCode.Unauthorized, locked.StatusCode);

        // Unlock for other tests.
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        await db.StaffUsers.Where(u => u.Email == "nada.karim@dentalclinic.test").ExecuteUpdateAsync(s => s.SetProperty(u => u.LockedUntil, (DateTimeOffset?)null));
    }

    [Fact]
    public async Task State_changes_require_the_csrf_header()
    {
        var api = await f.Reception();
        var plain = f.CreateClient(); // no X-Requested-With header
        Assert.Equal(HttpStatusCode.Forbidden, (await plain.PostAsync("/api/auth/staff/login", new StringContent("{}", System.Text.Encoding.UTF8, "application/json"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await api.Get("/api/auth/session")).StatusCode);
    }

    [Fact]
    public async Task Logout_revokes_the_server_session()
    {
        var api = await f.Reception();
        Assert.Equal(HttpStatusCode.OK, (await api.Get("/api/auth/session")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await api.Post("/api/auth/logout")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.Get("/api/auth/session")).StatusCode);
    }

    [Fact]
    public async Task Expired_session_is_rejected()
    {
        var api = await f.Reception();
        using (var scope = f.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
            var latest = await db.Sessions.OrderByDescending(s => s.CreatedAt).FirstAsync();
            latest.ExpiresAt = DateTimeOffset.UtcNow.AddMinutes(-1);
            await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.Get("/api/patients")).StatusCode);
    }

    [Fact]
    public async Task Otp_request_is_generic_and_bad_expired_or_used_codes_fail()
    {
        var api = f.Client();
        var email = $"otp-{Guid.NewGuid():N}@example.test";
        var r1 = await api.Post("/api/auth/patient/request-code", new { email });
        var r2 = await api.Post("/api/auth/patient/request-code", new { email = Demo.MayaEmail + ".unknown" });
        Assert.Equal(HttpStatusCode.Accepted, r1.StatusCode);
        Assert.Equal((await Api.Body(r1)).Str("message"), (await Api.Body(r2)).Str("message"));

        var code = f.Email.LatestCode(email);
        // Resend cooldown while the code is still unused: no second code.
        var early = await Api.Body(await api.Post("/api/auth/patient/request-code", new { email }));
        Assert.True(early.GetProperty("retryAfterSeconds").GetInt32() > 0);
        Assert.Equal(code, f.Email.LatestCode(email));
        var wrong = code == "000000" ? "111111" : "000000";
        var bad = await api.Post("/api/auth/patient/verify", new { email, code = wrong });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.Equal("The code is incorrect or has expired.", (await Api.Body(bad)).Str("detail"));

        Assert.Equal(HttpStatusCode.OK, (await api.Post("/api/auth/patient/verify", new { email, code })).StatusCode);
        // One use only.
        Assert.Equal(HttpStatusCode.BadRequest, (await f.Client().Post("/api/auth/patient/verify", new { email, code })).StatusCode);

        // Signed out and back in at once: the used code does not hold the next one back.
        var again = await api.Post("/api/auth/patient/request-code", new { email });
        Assert.Equal(HttpStatusCode.Accepted, again.StatusCode);
        Assert.False((await Api.Body(again)).TryGetProperty("retryAfterSeconds", out var wait) && wait.ValueKind == System.Text.Json.JsonValueKind.Number && wait.GetInt32() > 0);
        Assert.NotEqual(code, f.Email.LatestCode(email));
    }

    [Fact]
    public async Task Otp_attempts_are_limited_and_expiry_is_enforced()
    {
        var api = f.Client();
        var email = $"limit-{Guid.NewGuid():N}@example.test";
        await api.Post("/api/auth/patient/request-code", new { email });
        var code = f.Email.LatestCode(email);
        var wrong = code == "000000" ? "111111" : "000000";
        for (var i = 0; i < 5; i++) await api.Post("/api/auth/patient/verify", new { email, code = wrong });
        var blocked = await api.Post("/api/auth/patient/verify", new { email, code });
        Assert.Equal(HttpStatusCode.BadRequest, blocked.StatusCode);
        Assert.Contains("Too many", (await Api.Body(blocked)).Str("detail"));

        var email2 = $"expiry-{Guid.NewGuid():N}@example.test";
        await api.Post("/api/auth/patient/request-code", new { email = email2 });
        using (var scope = f.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
            await db.OtpChallenges.Where(c => c.Email == email2).ExecuteUpdateAsync(s => s.SetProperty(c => c.ExpiresAt, DateTimeOffset.UtcNow.AddMinutes(-1)));
        }
        var expired = await api.Post("/api/auth/patient/verify", new { email = email2, code = f.Email.LatestCode(email2) });
        Assert.Contains("expired", (await Api.Body(expired)).Str("detail"));
    }

    [Fact]
    public async Task Otp_codes_are_stored_hashed_not_in_plain_text()
    {
        var email = $"hash-{Guid.NewGuid():N}@example.test";
        await f.Client().Post("/api/auth/patient/request-code", new { email });
        var code = f.Email.LatestCode(email);
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var stored = await db.OtpChallenges.Where(c => c.Email == email).Select(c => c.CodeHash).SingleAsync();
        Assert.DoesNotContain(code, stored);
        Assert.Equal(64, stored.Length);
    }

    [Fact]
    public async Task Only_the_primary_doctor_can_provision_staff()
    {
        var primary = await f.Doctor();
        var other = await f.Staff(Demo.Omar);
        var reception = await f.Reception();
        var body = new { fullName = "Dr. Test Provisioned", email = $"new-{Guid.NewGuid():N}@dentalclinic.test", role = "Doctor", specialty = "Endodontics", temporaryPassword = "TempPassw0rd!" };

        Assert.Equal(HttpStatusCode.Forbidden, (await other.Post("/api/staff", body)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/staff", body)).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await primary.Post("/api/staff", body)).StatusCode);
        // The clinical lead creates the manager's account (Phase 8); no other role exists.
        var manager = await primary.Post("/api/staff", new { fullName = "Some Manager", email = $"m-{Guid.NewGuid():N}@dentalclinic.test", role = "Manager", specialty = "", temporaryPassword = "TempPassw0rd!" });
        Assert.Equal(HttpStatusCode.Created, manager.StatusCode);
        foreach (var role in new[] { "Admin", "Patient", "manager" })
            Assert.Equal(HttpStatusCode.BadRequest, (await primary.Post("/api/staff", new { fullName = "Some Admin", email = $"a-{Guid.NewGuid():N}@dentalclinic.test", role, specialty = "", temporaryPassword = "TempPassw0rd!" })).StatusCode);
        // The new account can sign in.
        Assert.Equal(HttpStatusCode.OK, (await f.Client().Post("/api/auth/staff/login", new { email = body.email, password = body.temporaryPassword })).StatusCode);
    }

    [Fact]
    public async Task Audit_records_logins_without_secrets()
    {
        await f.Reception();
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var entry = await db.Audit.OrderByDescending(a => a.Id).FirstAsync(a => a.Action == "StaffLogin");
        Assert.Null(entry.Detail);
    }
}

[Collection("db")]
public sealed class RateLimitTests : IClassFixture<StrictRateLimitFactory>
{
    private readonly StrictRateLimitFactory _f;
    public RateLimitTests(StrictRateLimitFactory f) => _f = f;

    [Fact]
    public async Task Sign_in_attempts_are_throttled()
    {
        var api = _f.Client();
        var codes = new List<HttpStatusCode>();
        for (var i = 0; i < 5; i++)
            codes.Add((await api.Post("/api/auth/staff/login", new { email = "nobody@dentalclinic.test", password = "x" })).StatusCode);
        Assert.Contains(HttpStatusCode.TooManyRequests, codes);
    }
}

[Collection("db")]
public sealed class ProductionModeTests : IClassFixture<ProductionFactory>
{
    private readonly ProductionFactory _f;
    public ProductionModeTests(ProductionFactory f) => _f = f;

    [Fact]
    public async Task There_is_no_development_mailbox()
    {
        var api = _f.Client();
        var res = await api.Get("/api/dev/mailbox");
        Assert.NotEqual(HttpStatusCode.OK, res.StatusCode);
        Assert.NotEqual(HttpStatusCode.OK, (await api.Get("/dev/mailbox")).StatusCode);
    }
}

public sealed class ProductionClockFactory : ClinicApiFactory
{
    protected override bool Reset => false;
    protected override string Environment => "Production";
    protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Dev:ClockStartsAt", "09:05");
    }
}

/// <summary>Production host asked to save emails to a folder: one-time codes on disk must be refused.</summary>
public sealed class ProductionFolderEmailFactory : ClinicApiFactory
{
    protected override bool Reset => false;
    protected override string Environment => "Production";
    protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Email:Provider", "Folder");
        builder.UseSetting("Email:Folder", Path.Combine(Path.GetTempPath(), "dental-clinic-never-written"));
    }
}

[Collection("db")]
public sealed class EnvironmentSafetyTests(ClinicApiFactory f)
{
    [Fact]
    public void Development_clock_override_is_refused_outside_development()
    {
        using var factory = new ProductionClockFactory();
        var ex = Assert.ThrowsAny<Exception>(() => factory.CreateClient());
        Assert.Contains("Dev:ClockStartsAt", ex.ToString());
    }

    [Fact]
    public void Folder_email_is_refused_in_production()
    {
        using var factory = new ProductionFolderEmailFactory();
        var ex = Assert.ThrowsAny<Exception>(() => factory.CreateClient());
        Assert.Contains("refused in Production", ex.ToString());
    }

    [Fact]
    public async Task Seeding_twice_never_duplicates_demo_data()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var before = await db.Patients.CountAsync();
        await Seeder.SeedAsync(db, scope.ServiceProvider.GetRequiredService<ClinicTime>(), scope.ServiceProvider.GetRequiredService<FileVault>());
        Assert.Equal(before, await db.Patients.CountAsync());
        Assert.Equal(1, await db.StaffUsers.CountAsync(u => u.Email == Demo.Sara));
    }

    [Fact]
    public async Task Synthetic_seed_uses_reserved_test_domains_only()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var emails = await db.Patients.Where(p => p.Email != null).Select(p => p.Email!).ToListAsync();
        emails.AddRange(await db.StaffUsers.Select(u => u.Email).ToListAsync());
        Assert.All(emails, e => Assert.True(e.EndsWith(".test"), $"{e} is not a reserved .test address"));
    }
}
