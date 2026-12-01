using Clinic.Infrastructure;

namespace Clinic.Api.Endpoints;

public static class HealthEndpoints
{
    public static IEndpointRouteBuilder MapHealthEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/health", () => Results.Ok(new { status = "ok", service = "Dental Clinic API" }))
            .AllowAnonymous();

        // Readiness: verifies PostgreSQL is reachable. Returns no connection details.
        app.MapGet("/api/health/db", async (ClinicDbContext db, CancellationToken ct) =>
            {
                bool reachable;
                try { reachable = await db.Database.CanConnectAsync(ct); }
                catch (Exception) { reachable = false; }

                return reachable
                    ? Results.Ok(new { status = "ok", database = "reachable" })
                    : Results.Json(new { status = "unavailable", database = "unreachable" }, statusCode: StatusCodes.Status503ServiceUnavailable);
            })
            .AllowAnonymous();

        return app;
    }
}
