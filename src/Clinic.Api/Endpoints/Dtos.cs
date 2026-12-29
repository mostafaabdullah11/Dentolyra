using System.Globalization;
using Clinic.Domain;

namespace Clinic.Api.Endpoints;

/// <summary>Branch is null while the clinic has only one.</summary>
public sealed record DoctorDto(Guid Id, string Name, string Specialty, string Bio, string? Branch = null);

public sealed record ServiceDto(Guid Id, string Name, string Description, int DurationMinutes);

/// <summary>
/// Appointment as seen by staff. Contact fields are filled for Reception only; the doctor never
/// receives patient phone/email (03_ROLES_AND_SECURITY).
/// </summary>
public sealed record AppointmentDto(
    Guid Id, string Reference, string Date, string Time, string Status,
    Guid DoctorId, string DoctorName, Guid ServiceId, string ServiceName,
    Guid? PatientId, string? PatientName, string? PatientCode, string? Reason, string? CancelReason, string Source,
    string? ContactName, string? ContactPhone, string? ContactEmail, uint Version,
    Guid? VisitId, string? VisitStatus,
    DateTimeOffset StartsAt, int DurationMinutes, string EndTime, string? Room,
    DateTimeOffset? ArrivalReportedAt, DateTimeOffset? CheckedInAt, DateTimeOffset? WithDoctorAt, DateTimeOffset? CompletedAt, DateTimeOffset? CheckedOutAt,
    bool Urgent, int? NextVisitDays, string? Branch = null, Guid? ChairId = null, string? Chair = null, Guid? BranchId = null);

public sealed record PatientSummaryDto(Guid Id, string Code, string FullName, string? DateOfBirth, string? Phone, string? Email, bool? AppointmentEmails = null);

public static class DtoMapping
{
    public static string Date(this ClinicTime t, DateTimeOffset utc) => t.LocalDate(utc).ToString("yyyy-MM-dd");
    public static string Time(this ClinicTime t, DateTimeOffset utc) => t.LocalTime(utc).ToString("HH:mm");

    /// <summary>A day inside a sentence that the server writes, as people read it: "Jan 3, 2027". Fields keep the plain date; screens format those.</summary>
    public static string Words(this DateOnly d) => d.ToString("MMM d, yyyy", CultureInfo.InvariantCulture);
    public static string DayWords(this ClinicTime t, DateTimeOffset utc) => t.LocalDate(utc).Words();
    /// <summary>"10:30 AM".</summary>
    public static string ClockWords(this ClinicTime t, DateTimeOffset utc) => t.LocalTime(utc).ToString("h:mm tt", CultureInfo.InvariantCulture);
    /// <summary>"Jan 3, 2027, 10:30 AM".</summary>
    public static string SlotWords(this ClinicTime t, DateTimeOffset utc) => $"{t.DayWords(utc)}, {t.ClockWords(utc)}";

    public static AppointmentDto ToDto(this Appointment a, ClinicTime t, bool includeContact, Visit? visit = null) => new(
        a.Id, a.Reference, t.Date(a.StartsAt), t.Time(a.StartsAt), a.Status.ToString(),
        a.DoctorId, a.Doctor.User.FullName, a.ServiceId, a.Service.Name,
        a.PatientId, a.Patient?.FullName, a.Patient?.Code, a.Reason, a.CancelReason, a.Source,
        includeContact ? a.ContactName : null, includeContact ? a.ContactPhone : null, includeContact ? a.ContactEmail : null,
        a.Version, visit?.Id, visit?.Status.ToString(),
        a.StartsAt, a.Minutes, t.Time(a.EndsAt), a.Doctor.Room,
        a.ArrivalReportedAt, a.CheckedInAt, a.WithDoctorAt, a.CompletedAt, a.CheckedOutAt, a.Urgent, a.NextVisitDays, a.Branch?.Name, a.ChairId, a.Chair?.Name, a.BranchId);

    /// <summary>Contact details only for Reception (administrative role).</summary>
    public static PatientSummaryDto ToDto(this Patient p, bool includeContact) => new(
        p.Id, p.Code, p.FullName, p.DateOfBirth?.ToString("yyyy-MM-dd"),
        includeContact ? p.Phone : null, includeContact ? p.Email : null, includeContact ? p.AppointmentEmails : null);

    public static DoctorDto ToDto(this DoctorProfile d) => new(d.Id, d.User.FullName, d.Specialty, d.Bio);
}
