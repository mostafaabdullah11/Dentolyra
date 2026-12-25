using System.Net;
using System.Text;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Tests;

public sealed class RequiredTwoStepFactory : ClinicApiFactory
{
    protected override bool Reset => false;
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Auth:RequireTwoStep", "true");
    }
}

/// <summary>Two-step sign-in for staff: authenticator app, recovery codes, reset, and the clinic-wide requirement.</summary>
[Collection("db")]
public sealed class TwoStepTests(ClinicApiFactory f)
{
    private const string Url = "/api/auth/staff/two-step", Password = "OwnPassw0rd!1";
    private readonly Business _b = new(f);

    /// <summary>The published RFC 6238 test values (SHA-1), last six digits.</summary>
    [Theory]
    [InlineData(59, "287082")]
    [InlineData(1111111109, "081804")]
    [InlineData(1111111111, "050471")]
    [InlineData(1234567890, "005924")]
    [InlineData(2000000000, "279037")]
    [InlineData(20000000000, "353130")]
    public void Codes_match_the_standard(long seconds, string code)
    {
        var secret = Encoding.ASCII.GetBytes("12345678901234567890");
        var at = DateTimeOffset.FromUnixTimeSeconds(seconds);
        Assert.Equal(code, Totp.Code(secret, Totp.Step(at)));
        Assert.Equal(Totp.Step(at), Totp.Verify(secret, code, at.AddSeconds(30), 0)); // one step late is accepted
        Assert.Null(Totp.Verify(secret, code, at.AddSeconds(90), 0));
        Assert.Null(Totp.Verify(secret, code, at, Totp.Step(at))); // used once
        Assert.Equal("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", Totp.ToBase32(secret));
    }

    private async Task<(Guid Id, string Email, Api Api)> Person(ClinicApiFactory? host = null)
    {
        var (id, email) = await _b.Flow.Provision("Doctor", "TempPassw0rd!");
        await _b.Db(db => db.StaffUsers.Where(u => u.Id == id).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, Passwords.Hash(Password)).SetProperty(u => u.MustChangePassword, false)));
        var api = (host ?? f).Client();
        Assert.Equal(HttpStatusCode.OK, (await api.Post("/api/auth/staff/login", new { email, password = Password })).StatusCode);
        return (id, email, api);
    }

    private static byte[] FromBase32(string s)
    {
        var bits = string.Concat(s.Select(c => Convert.ToString("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".IndexOf(c), 2).PadLeft(5, '0')));
        return [.. Enumerable.Range(0, bits.Length / 8).Select(i => Convert.ToByte(bits.Substring(i * 8, 8), 2))];
    }

    private static string Code(byte[] secret) => Totp.Code(secret, Totp.Step(DateTimeOffset.UtcNow));

    /// <summary>Test setup: time passes, so the code that was just used can be used again.</summary>
    private Task NextCode(Guid id) => _b.Db(db => db.StaffTwoStep.Where(t => t.StaffId == id).ExecuteUpdateAsync(s => s.SetProperty(t => t.LastStep, 0L)));

    private static async Task<(byte[] Secret, string[] Recovery)> TurnOn(Api api)
    {
        var start = await Api.Body(await api.Post($"{Url}/start", new { password = Password }));
        var secret = FromBase32(start.Str("key"));
        Assert.StartsWith("otpauth://totp/Dental%20Clinic:", start.Str("uri"));
        var on = await api.Post($"{Url}/enable", new { code = Code(secret) });
        Assert.True(on.IsSuccessStatusCode, await on.Problem());
        return (secret, [.. (await Api.Body(on)).GetProperty("recoveryCodes").Items().Select(c => c.GetString()!)]);
    }

    [Fact]
    public async Task Sign_in_needs_the_code_once_it_is_switched_on()
    {
        var (id, email, api) = await Person();
        var other = f.Client();
        await other.Post("/api/auth/staff/login", new { email, password = Password });

        Assert.Equal(HttpStatusCode.BadRequest, (await api.Post($"{Url}/start", new { password = "wrong" })).StatusCode);
        await api.Post($"{Url}/start", new { password = Password });
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Post($"{Url}/enable", new { code = "12345" })).StatusCode);
        Assert.False((await api.Json(Url)).GetProperty("enabled").GetBoolean()); // not on before a code proved the phone works
        var (secret, recovery) = await TurnOn(api);
        Assert.Equal(8, recovery.Distinct().Count());
        Assert.Equal(HttpStatusCode.OK, (await api.Get("/api/doctor/queue")).StatusCode); // this browser stays signed in
        Assert.Equal(HttpStatusCode.Unauthorized, (await other.Get("/api/doctor/queue")).StatusCode); // the others do not
        // Neither the key nor the recovery codes can be read from the database.
        var row = await _b.Db(db => db.StaffTwoStep.AsNoTracking().FirstAsync(t => t.StaffId == id));
        Assert.DoesNotContain(Totp.ToBase32(secret), row.SealedSecret);
        Assert.DoesNotContain(await _b.Db(db => db.StaffRecoveryCodes.Where(c => c.StaffId == id).Select(c => c.CodeHash).ToListAsync()), h => recovery.Contains(h));

        // The password alone opens nothing.
        await NextCode(id);
        var web = f.Client();
        async Task<string> Ticket() => (await Api.Body(await web.Post("/api/auth/staff/login", new { email, password = Password }))).Str("ticket");
        var ticket = await Ticket();
        Assert.Equal(HttpStatusCode.Unauthorized, (await web.Get("/api/doctor/queue")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await web.Post("/api/auth/staff/login/code", new { ticket = ticket + "x", code = Code(secret) })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await web.Post("/api/auth/staff/login/code", new { ticket, code = "123" })).StatusCode);
        var code = Code(secret);
        var twice = await Task.WhenAll(web.Post("/api/auth/staff/login/code", new { ticket, code }), f.Client().Post("/api/auth/staff/login/code", new { ticket, code }));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Unauthorized], twice.Select(r => r.StatusCode).Order()); // a code works once, even at the same moment

        // A recovery code works once.
        var lost = f.Client();
        Assert.Equal(HttpStatusCode.OK, (await lost.Post("/api/auth/staff/login/code", new { ticket = await Ticket(), code = recovery[0].ToLowerInvariant().Replace("-", " ") })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.Client().Post("/api/auth/staff/login/code", new { ticket = await Ticket(), code = recovery[0] })).StatusCode);
        Assert.Equal(7, (await lost.Json(Url)).GetProperty("recoveryCodesLeft").GetInt32());

        // New recovery codes replace the old ones; switching off needs password and code.
        var fresh = (await Api.Body(await lost.Post($"{Url}/recovery-codes", new { password = Password, code = recovery[1] }))).GetProperty("recoveryCodes").Items().Select(c => c.GetString()!).ToList();
        Assert.Equal(HttpStatusCode.BadRequest, (await lost.Post($"{Url}/disable", new { password = Password, code = recovery[2] })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await lost.Post($"{Url}/disable", new { password = Password, code = fresh[0] })).StatusCode);
        Assert.True((await Api.Body(await f.Client().Post("/api/auth/staff/login", new { email, password = Password }))).TryGetProperty("user", out _));
        Assert.False((await lost.Json(Url)).GetProperty("enabled").GetBoolean());
    }

    [Fact]
    public async Task Guessing_the_code_locks_the_account_even_with_the_right_password_in_between()
    {
        var (id, email, api) = await Person();
        await TurnOn(api);
        var thief = f.Client();
        for (var i = 0; i < 5; i++)
        {
            var ticket = (await Api.Body(await thief.Post("/api/auth/staff/login", new { email, password = Password }))).Str("ticket");
            Assert.Equal(HttpStatusCode.Unauthorized, (await thief.Post("/api/auth/staff/login/code", new { ticket, code = "12345" })).StatusCode);
        }
        Assert.Equal(HttpStatusCode.Unauthorized, (await thief.Post("/api/auth/staff/login", new { email, password = Password })).StatusCode);
        Assert.NotNull(await _b.Db(db => db.StaffUsers.Where(u => u.Id == id).Select(u => u.LockedUntil).FirstAsync()));

        // The clinical lead removes the second step for someone who lost the phone; nobody else can.
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Post($"/api/staff/{id}/two-step/reset")).StatusCode);
        var lead = await f.Doctor();
        Assert.True((await lead.Json("/api/staff")).Items().Single(u => u.Id() == id).GetProperty("twoStep").GetBoolean());
        Assert.Equal(HttpStatusCode.NoContent, (await lead.Post($"/api/staff/{id}/two-step/reset")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.Get("/api/doctor/queue")).StatusCode);
    }

    [Fact]
    public async Task When_the_clinic_requires_it_nothing_else_works_before_it_is_set_up()
    {
        await using var strict = new RequiredTwoStepFactory();
        var (_, _, api) = await Person(strict);
        var blocked = await api.Get("/api/doctor/queue");
        Assert.Equal(HttpStatusCode.Forbidden, blocked.StatusCode);
        Assert.Contains("two_step_required", await blocked.Problem());
        Assert.True((await api.Json("/api/auth/session")).GetProperty("user").GetProperty("mustSetUpTwoStep").GetBoolean());
        var (_, recovery) = await TurnOn(api);
        Assert.Equal(HttpStatusCode.OK, (await api.Get("/api/doctor/queue")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await api.Post($"{Url}/disable", new { password = Password, code = recovery[0] })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await (await strict.Patient(Demo.MayaEmail)).Get("/api/portal/me")).StatusCode); // patients are not affected
    }
}
