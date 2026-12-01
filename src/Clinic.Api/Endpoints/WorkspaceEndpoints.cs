using Clinic.Domain;

namespace Clinic.Api.Endpoints;

public sealed record WorkspaceInfo(string Area, string Role, string Status);

/// <summary>
/// Role-scoped API groups. Phase 0 exposes only a status endpoint per area so the
/// role boundaries are in place (and tested) before any clinical data exists.
/// </summary>
public static class WorkspaceEndpoints
{
    public static IEndpointRouteBuilder MapWorkspaceEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGroup("/api/doctor").RequireAuthorization(Policies.DoctorOnly)
            .MapGet("/status", () => new WorkspaceInfo("doctor", Roles.Doctor, "ready"));

        app.MapGroup("/api/reception").RequireAuthorization(Policies.ReceptionOnly)
            .MapGet("/status", () => new WorkspaceInfo("reception", Roles.Reception, "ready"));

        app.MapGroup("/api/patient").RequireAuthorization(Policies.PatientOnly)
            .MapGet("/status", () => new WorkspaceInfo("patient", Roles.Patient, "ready"));

        app.MapGroup("/api/staff").RequireAuthorization(Policies.Staff)
            .MapGet("/status", () => new WorkspaceInfo("staff", "Doctor|Reception", "ready"));

        return app;
    }
}
