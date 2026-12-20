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

    /// <summary>
    /// A clinic-local time as UTC. When summer time starts the clock skips an hour (in Egypt 00:00–01:00), so a skipped
    /// time means the first moment after the gap; otherwise that whole day could not be opened at all.
    /// </summary>
    public DateTimeOffset ToUtc(DateOnly date, TimeOnly time)
    {
        var local = date.ToDateTime(time, DateTimeKind.Unspecified);
        while (Zone.IsInvalidTime(local)) local = local.AddMinutes(1);
        return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(local, Zone), TimeSpan.Zero);
    }

    public DateTime ToLocal(DateTimeOffset utc) => TimeZoneInfo.ConvertTime(utc, Zone).DateTime;

    public DateOnly LocalDate(DateTimeOffset utc) => DateOnly.FromDateTime(ToLocal(utc));

    public TimeOnly LocalTime(DateTimeOffset utc) => TimeOnly.FromDateTime(ToLocal(utc));

    /// <summary>UTC range [start, end) covering one clinic-local calendar day.</summary>
    public (DateTimeOffset Start, DateTimeOffset End) DayRange(DateOnly date) =>
        (ToUtc(date, TimeOnly.MinValue), ToUtc(date.AddDays(1), TimeOnly.MinValue));
}

/// <summary>
/// Development/E2E only: a clock that starts at a fixed clinic-local time today and then advances in real time,
/// so browser tests can rely on same-day appointment slots whatever time they run.
/// </summary>
public sealed class ShiftedTimeProvider(TimeSpan offset) : TimeProvider
{
    public TimeSpan Offset { get; } = offset;
    public override DateTimeOffset GetUtcNow() => System.GetUtcNow() + Offset;

    public static ShiftedTimeProvider StartingAt(TimeOnly localStart, TimeZoneInfo zone)
    {
        var now = DateTimeOffset.UtcNow;
        var localToday = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, zone).DateTime);
        var target = TimeZoneInfo.ConvertTimeToUtc(localToday.ToDateTime(localStart, DateTimeKind.Unspecified), zone);
        return new ShiftedTimeProvider(new DateTimeOffset(target, TimeSpan.Zero) - now);
    }
}
