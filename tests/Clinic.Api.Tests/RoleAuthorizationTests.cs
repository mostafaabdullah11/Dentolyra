using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using Clinic.Api.Auth;
using Clinic.Domain;
using Microsoft.IdentityModel.Tokens;

namespace Clinic.Api.Tests;

public sealed class RoleAuthorizationTests(ClinicApiFactory factory) : IClassFixture<ClinicApiFactory>
{
    private readonly HttpClient _client = factory.CreateClient();

    private async Task<SessionResponse> SignInAs(string role)
    {
        var res = await _client.PostAsJsonAsync("/api/dev/session", new { role });
        res.EnsureSuccessStatusCode();
        return (await res.Content.ReadFromJsonAsync<SessionResponse>())!;
    }

    private async Task<HttpStatusCode> GetAs(string? token, string path)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, path);
        if (token is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return (await _client.SendAsync(req)).StatusCode;
    }

    [Fact]
    public void Exactly_three_roles_exist()
    {
        Assert.Equal(["Doctor", "Reception", "Patient"], Roles.All);
        Assert.False(Roles.IsValid("Manager"));
        Assert.False(Roles.IsValid("doctor")); // case-sensitive
    }

    [Fact]
    public async Task Health_is_public()
    {
        Assert.Equal(HttpStatusCode.OK, await GetAs(null, "/api/health"));
    }

    [Theory]
    [InlineData("/api/session/me")]
    [InlineData("/api/doctor/status")]
    [InlineData("/api/reception/status")]
    [InlineData("/api/patient/status")]
    [InlineData("/api/staff/status")]
    public async Task Protected_endpoints_reject_anonymous(string path)
    {
        Assert.Equal(HttpStatusCode.Unauthorized, await GetAs(null, path));
    }

    [Theory]
    // role,       doctor, reception, patient, staff
    [InlineData("Doctor", 200, 403, 403, 200)]
    [InlineData("Reception", 403, 200, 403, 200)]
    [InlineData("Patient", 403, 403, 200, 403)]
    public async Task Each_role_reaches_only_its_own_area(string role, int doctor, int reception, int patient, int staff)
    {
        var token = (await SignInAs(role)).Token;
        Assert.Equal((HttpStatusCode)doctor, await GetAs(token, "/api/doctor/status"));
        Assert.Equal((HttpStatusCode)reception, await GetAs(token, "/api/reception/status"));
        Assert.Equal((HttpStatusCode)patient, await GetAs(token, "/api/patient/status"));
        Assert.Equal((HttpStatusCode)staff, await GetAs(token, "/api/staff/status"));
    }

    [Fact]
    public async Task Me_returns_signed_in_role()
    {
        var session = await SignInAs(Roles.Doctor);
        using var req = new HttpRequestMessage(HttpMethod.Get, "/api/session/me");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", session.Token);
        var me = await (await _client.SendAsync(req)).Content.ReadFromJsonAsync<SessionUser>();
        Assert.Equal(Roles.Doctor, me!.Role);
    }

    [Theory]
    [InlineData("Manager")]
    [InlineData("Moderator")]
    [InlineData("Sales")]
    [InlineData("doctor")]
    [InlineData("")]
    public async Task Dev_sign_in_rejects_unknown_roles(string role)
    {
        var res = await _client.PostAsJsonAsync("/api/dev/session", new { role });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact]
    public async Task Correctly_signed_token_with_foreign_role_is_rejected()
    {
        var token = ForgeToken(ClinicApiFactoryBase.TestSigningKey, "Manager");
        Assert.Equal(HttpStatusCode.Unauthorized, await GetAs(token, "/api/session/me"));
    }

    [Fact]
    public async Task Token_with_two_roles_is_rejected()
    {
        var token = ForgeToken(ClinicApiFactoryBase.TestSigningKey, Roles.Patient, Roles.Doctor);
        Assert.Equal(HttpStatusCode.Unauthorized, await GetAs(token, "/api/doctor/status"));
    }

    [Fact]
    public async Task Token_signed_with_wrong_key_is_rejected()
    {
        var token = ForgeToken("an-attacker-controlled-key-of-sufficient-length!!", Roles.Doctor);
        Assert.Equal(HttpStatusCode.Unauthorized, await GetAs(token, "/api/doctor/status"));
    }

    private static string ForgeToken(string key, params string[] roles)
    {
        var claims = new List<Claim> { new("sub", "x"), new("name", "x") };
        claims.AddRange(roles.Select(r => new Claim("role", r)));
        var token = new JwtSecurityToken(
            "dental-clinic", "dental-clinic-web", claims,
            DateTime.UtcNow, DateTime.UtcNow.AddMinutes(5),
            new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(key)), SecurityAlgorithms.HmacSha256));
        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}

public sealed class ProductionHardeningTests(ProductionApiFactory factory) : IClassFixture<ProductionApiFactory>
{
    [Fact]
    public async Task Dev_sign_in_is_not_available_outside_development()
    {
        var client = factory.CreateClient();
        var res = await client.PostAsJsonAsync("/api/dev/session", new { role = Roles.Doctor });
        // Not mapped → falls through to the authenticated fallback/404, never issues a token.
        Assert.Contains(res.StatusCode, new[] { HttpStatusCode.NotFound, HttpStatusCode.Unauthorized, HttpStatusCode.MethodNotAllowed });
        Assert.DoesNotContain("token", await res.Content.ReadAsStringAsync(), StringComparison.OrdinalIgnoreCase);
    }
}
