using Clinic.Domain;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.IdentityModel.Tokens;

namespace Clinic.Api.Auth;

public static class AuthSetup
{
    public static IServiceCollection AddClinicAuth(this IServiceCollection services, IConfiguration config)
    {
        var options = config.GetSection(AuthOptions.Section).Get<AuthOptions>() ?? new AuthOptions();
        if (string.IsNullOrWhiteSpace(options.JwtSigningKey) || options.JwtSigningKey.Length < AuthOptions.MinimumKeyLength)
        {
            throw new InvalidOperationException(
                $"Auth:JwtSigningKey must be configured with at least {AuthOptions.MinimumKeyLength} characters " +
                "(use the Auth__JwtSigningKey environment variable or user-secrets).");
        }

        services.Configure<AuthOptions>(config.GetSection(AuthOptions.Section));
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<TokenService>();

        services
            .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
            .AddJwtBearer(jwt =>
            {
                jwt.MapInboundClaims = false;
                jwt.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidIssuer = options.Issuer,
                    ValidateAudience = true,
                    ValidAudience = options.Audience,
                    ValidateIssuerSigningKey = true,
                    IssuerSigningKey = TokenService.SigningKey(options),
                    ValidateLifetime = true,
                    ClockSkew = TimeSpan.FromSeconds(30),
                    NameClaimType = ClinicClaims.Name,
                    RoleClaimType = ClinicClaims.Role,
                };
                jwt.Events = new JwtBearerEvents
                {
                    // Defence in depth: a token must carry exactly one of the three known roles.
                    OnTokenValidated = ctx =>
                    {
                        var roles = ctx.Principal?.FindAll(ClinicClaims.Role).Select(c => c.Value).ToList() ?? [];
                        if (roles.Count != 1 || !Roles.IsValid(roles[0]))
                            ctx.Fail("Token does not carry exactly one valid Dental Clinic role.");
                        return Task.CompletedTask;
                    },
                };
            });

        services.AddAuthorizationBuilder()
            // Secure by default: every endpoint requires an authenticated user unless marked AllowAnonymous.
            .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
            .AddPolicy(Policies.DoctorOnly, p => p.RequireAuthenticatedUser().RequireRole(Roles.Doctor))
            .AddPolicy(Policies.ReceptionOnly, p => p.RequireAuthenticatedUser().RequireRole(Roles.Reception))
            .AddPolicy(Policies.PatientOnly, p => p.RequireAuthenticatedUser().RequireRole(Roles.Patient))
            .AddPolicy(Policies.Staff, p => p.RequireAuthenticatedUser().RequireRole(Roles.Doctor, Roles.Reception));

        return services;
    }
}
