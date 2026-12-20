using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public static class HealthEndpoints
{
    public static IEndpointRouteBuilder MapHealthEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/health", () => Results.Ok(new { status = "ok", service = "Dental Clinic API" }))
            .AllowAnonymous();

        // Readiness: PostgreSQL reachable and migrations applied. Returns no connection details.
        app.MapGet("/api/health/db", async (ClinicDbContext db, CancellationToken ct) =>
            {
                try
                {
                    if (!await db.Database.CanConnectAsync(ct)) return Unavailable();
                    var pending = (await db.Database.GetPendingMigrationsAsync(ct)).Count();
                    return Results.Ok(new { status = "ok", database = "reachable", pendingMigrations = pending });
                }
                catch (Exception) { return Unavailable(); }
            })
            .AllowAnonymous();

        // Latency by endpoint since the API started (route templates only, no identifiers). Clinical lead only.
        app.MapGet("/api/ops/performance", (Clinic.Api.Services.RequestTimings timings) => Results.Ok(timings.Snapshot()))
            .RequireAuthorization(Clinic.Domain.Policies.StaffProvisioning);

        // Which AI writes drafts, where its text goes, and whether it answers now. The access key is never returned.
        app.MapGet("/api/ops/ai", async (Clinic.Api.Services.Assistant.IAssistantModel model, Clinic.Api.Services.Speech.ISpeechModel speech,
            Microsoft.Extensions.Options.IOptions<Clinic.Api.Services.Assistant.AssistantOptions> options, CancellationToken ct) =>
        {
            var health = await model.HealthAsync(ct);
            return Results.Ok(new
            {
                model = model.Name, server = options.Value.UsesServer, external = model.External, ok = health.Ok, message = health.Message,
                approval = model.External ? options.Value.Server.PrivacyApproval.Trim() : null,
                speech = new { model = speech.Name, ok = speech.IsAvailable },
            });
        }).RequireAuthorization(Clinic.Domain.Policies.StaffProvisioning).RequireRateLimiting("search");

        return app;
    }

    private static IResult Unavailable() =>
        Results.Json(new { status = "unavailable", database = "unreachable" }, statusCode: StatusCodes.Status503ServiceUnavailable);
}
