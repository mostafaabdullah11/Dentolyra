namespace Clinic.Domain;

/// <summary>
/// The only three application roles in Dental Clinic.
/// There is intentionally no Manager, Moderator, Sales or Admin role.
/// </summary>
public static class Roles
{
    public const string Doctor = "Doctor";
    public const string Reception = "Reception";
    public const string Patient = "Patient";

    public static readonly IReadOnlyList<string> All = [Doctor, Reception, Patient];

    /// <summary>Exact, case-sensitive match against the three allowed roles.</summary>
    public static bool IsValid(string? role) => role is not null && All.Contains(role, StringComparer.Ordinal);
}

/// <summary>Named authorization policies enforced by the API.</summary>
public static class Policies
{
    public const string DoctorOnly = nameof(DoctorOnly);
    public const string ReceptionOnly = nameof(ReceptionOnly);
    public const string PatientOnly = nameof(PatientOnly);

    /// <summary>Primary Doctor holding the explicit staff-provisioning permission (not a role).</summary>
    public const string StaffProvisioning = nameof(StaffProvisioning);

    /// <summary>Clinic staff: Doctor or Reception. Never Patient.</summary>
    public const string Staff = nameof(Staff);
}
