using System.Security.Claims;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Auth;

/// <summary>
/// What the signed-in person may do in the business part of the system. Read from the database once per request (never from
/// the cookie), so a permission the Manager takes away stops working at once.
/// </summary>
public sealed class StaffPermissions(ClinicDbContext db)
{
    private (Guid User, HashSet<string> Keys)? _loaded;

    public async Task<bool> HasAsync(ClaimsPrincipal user, params string[] anyOf)
    {
        if (user.Identity?.IsAuthenticated != true || !Roles.Staff.Contains(user.RoleName())) return false;
        var id = user.SubjectId();
        if (_loaded?.User != id)
        {
            var staff = await db.StaffUsers.AsNoTracking().Where(u => u.Id == id && u.Active).Select(u => new { u.Role, u.Permissions }).FirstOrDefaultAsync();
            _loaded = (id, staff is null || staff.Role != user.RoleName() ? [] : [.. Permissions.Of(staff.Role, staff.Permissions)]);
        }
        return anyOf.Any(_loaded.Value.Keys.Contains);
    }
}

/// <summary>The person needs at least one of these business permissions.</summary>
public sealed record PermissionRequirement(string[] AnyOf) : IAuthorizationRequirement;

public sealed class PermissionHandler(StaffPermissions permissions) : AuthorizationHandler<PermissionRequirement>
{
    protected override async Task HandleRequirementAsync(AuthorizationHandlerContext context, PermissionRequirement requirement)
    {
        if (await permissions.HasAsync(context.User, requirement.AnyOf)) context.Succeed(requirement);
    }
}

public static class PermissionExtensions
{
    /// <summary>Only for staff with at least one of these permissions (403 otherwise).</summary>
    public static TBuilder RequirePermission<TBuilder>(this TBuilder builder, params string[] anyOf) where TBuilder : IEndpointConventionBuilder =>
        builder.RequireAuthorization(p => p.RequireAuthenticatedUser().AddRequirements(new PermissionRequirement(anyOf)));
}
