namespace Clinic.Domain;

/// <summary>
/// The clinic's explicit time zone. Appointments are stored in UTC and shown in clinic-local time.
/// </summary>
public sealed class ClinicTime(TimeZoneInfo zone, TimeProvider clock)
{
    public TimeZoneInfo Zone { get; } = zone;

    public static TimeZoneInfo FindZone(string id)
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(id); }
        catch (TimeZoneNotFoundException) when (id == "Africa/Cairo") { return TimeZoneInfo.FindSystemTimeZoneById("Egypt Standard Time"); }
    }

    public DateTimeOffset UtcNow => clock.GetUtcNow();

    public DateTime LocalNow => TimeZoneInfo.ConvertTime(UtcNow, Zone).DateTime;

    public DateOnly Today => DateOnly.FromDateTime(LocalNow);

    public DateTimeOffset ToUtc(DateOnly date, TimeOnly time)
    {
        var local = date.ToDateTime(time, DateTimeKind.Unspecified);
        return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(local, Zone), TimeSpan.Zero);
    }

    public DateTime ToLocal(DateTimeOffset utc) => TimeZoneInfo.ConvertTime(utc, Zone).DateTime;

    public DateOnly LocalDate(DateTimeOffset utc) => DateOnly.FromDateTime(ToLocal(utc));

    public TimeOnly LocalTime(DateTimeOffset utc) => TimeOnly.FromDateTime(ToLocal(utc));

    /// <summary>UTC range [start, end) covering one clinic-local calendar day.</summary>
    public (DateTimeOffset Start, DateTimeOffset End) DayRange(DateOnly date) =>
        (ToUtc(date, TimeOnly.MinValue), ToUtc(date.AddDays(1), TimeOnly.MinValue));
}
