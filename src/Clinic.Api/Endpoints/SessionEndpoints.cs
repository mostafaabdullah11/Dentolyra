using Clinic.Api.Auth;
using Clinic.Domain;
using Microsoft.Extensions.Options;

namespace Clinic.Api.Endpoints;

public sealed record DevSessionRequest(string? Role);

public static class SessionEndpoints
{
    /// <summary>Synthetic, clearly fictional users for development sign-in only.</summary>
    private static readonly IReadOnlyDictionary<string, SessionUser> DevUsers = new Dictionary<string, SessionUser>
    {
        [Roles.Doctor] = new("dev-doctor-0001", "Dr. Sample Doctor", Roles.Doctor),
        [Roles.Reception] = new("dev-reception-0001", "Sample Receptionist", Roles.Reception),
        [Roles.Patient] = new("dev-patient-0001", "Sample Patient", Roles.Patient),
    };

    public static IEndpointRouteBuilder MapSessionEndpoints(this IEndpointRouteBuilder app, IWebHostEnvironment env)
    {
        app.MapGet("/api/session/me", (HttpContext http) =>
        {
            var user = http.User;
            return Results.Ok(new SessionUser(
                user.FindFirst(ClinicClaims.Subject)?.Value ?? "",
                user.FindFirst(ClinicClaims.Name)?.Value ?? "",
                user.FindFirst(ClinicClaims.Role)?.Value ?? ""));
        });

        var devLoginEnabled = env.IsDevelopment() &&
                              app.ServiceProvider.GetRequiredService<IOptions<AuthOptions>>().Value.EnableDevLogin;

        // Development-only sign-in as a synthetic user. Never mapped outside Development.
        // Phase 2 replaces this with real staff credentials and patient email OTP.
        if (devLoginEnabled)
        {
            app.MapPost("/api/dev/session", (DevSessionRequest body, TokenService tokens) =>
                {
                    if (!Roles.IsValid(body.Role) || !DevUsers.TryGetValue(body.Role!, out var user))
                    {
                        return Results.ValidationProblem(new Dictionary<string, string[]>
                        {
                            ["role"] = [$"Role must be one of: {string.Join(", ", Roles.All)}."],
                        });
                    }

                    return Results.Ok(tokens.Issue(user));
                })
                .AllowAnonymous();
        }

        return app;
    }
}
