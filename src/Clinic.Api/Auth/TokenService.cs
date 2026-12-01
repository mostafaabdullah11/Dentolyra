using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Clinic.Domain;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace Clinic.Api.Auth;

public sealed record SessionUser(string Id, string DisplayName, string Role);

public sealed record SessionResponse(string Token, DateTimeOffset ExpiresAt, SessionUser User);

public static class ClinicClaims
{
    public const string Subject = JwtRegisteredClaimNames.Sub;
    public const string Name = "name";
    public const string Role = "role";
}

public sealed class TokenService(IOptions<AuthOptions> options, TimeProvider time)
{
    private readonly AuthOptions _options = options.Value;

    public SessionResponse Issue(SessionUser user)
    {
        if (!Roles.IsValid(user.Role))
            throw new ArgumentException($"Unknown role '{user.Role}'.", nameof(user));

        var now = time.GetUtcNow();
        var expires = now.AddMinutes(_options.TokenLifetimeMinutes);
        var credentials = new SigningCredentials(SigningKey(_options), SecurityAlgorithms.HmacSha256);

        var token = new JwtSecurityToken(
            issuer: _options.Issuer,
            audience: _options.Audience,
            claims:
            [
                new Claim(ClinicClaims.Subject, user.Id),
                new Claim(ClinicClaims.Name, user.DisplayName),
                new Claim(ClinicClaims.Role, user.Role),
                new Claim(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString("N")),
            ],
            notBefore: now.UtcDateTime,
            expires: expires.UtcDateTime,
            signingCredentials: credentials);

        return new SessionResponse(new JwtSecurityTokenHandler().WriteToken(token), expires, user);
    }

    public static SymmetricSecurityKey SigningKey(AuthOptions options) =>
        new(Encoding.UTF8.GetBytes(options.JwtSigningKey));
}
