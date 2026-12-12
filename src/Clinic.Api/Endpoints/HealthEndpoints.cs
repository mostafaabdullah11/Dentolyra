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

        return app;
    }

    private static IResult Unavailable() =>
        Results.Json(new { status = "unavailable", database = "unreachable" }, statusCode: StatusCodes.Status503ServiceUnavailable);
}
