namespace Clinic.Domain;

/// <summary>
/// The four application roles in Dental Clinic. Manager (Phase 8) runs the business side: money, staff pay, stock and
/// reports. A Manager never has access to clinical records; a Doctor or Reception gets business permissions only as
/// listed in <see cref="Permissions"/>.
/// </summary>
public static class Roles
{
    public const string Doctor = "Doctor";
    public const string Reception = "Reception";
    public const string Manager = "Manager";
    public const string Patient = "Patient";

    public static readonly IReadOnlyList<string> All = [Doctor, Reception, Manager, Patient];

    /// <summary>Roles with a staff account.</summary>
    public static readonly IReadOnlyList<string> Staff = [Doctor, Reception, Manager];

    /// <summary>Exact, case-sensitive match against the allowed roles.</summary>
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

    /// <summary>Staff who work with patients: Doctor or Reception. Never Manager or Patient.</summary>
    public const string Staff = nameof(Staff);

    /// <summary>Everyone with a staff account, including the Manager. For things that are not about patients.</summary>
    public const string AnyStaff = nameof(AnyStaff);
}
