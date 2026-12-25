using System.Security.Claims;
using Clinic.Api.Auth;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Clinic.Api.Services;

/// <summary>Why a booking could not be saved although its time looked free a moment ago.</summary>
public enum SlotConflict { DoctorBusy, DoctorAway, PatientBusy, NoChair }

/// <summary>
/// A booking (<see cref="AppointmentId"/> set) or time off (<see cref="DoctorId"/> null = whole clinic). With a <see cref="ChairId"/>
/// it only says that this chair is taken, by whichever doctor.
/// </summary>
public sealed record BusySpan(DateTimeOffset Start, DateTimeOffset End, Guid? DoctorId, Guid? AppointmentId, Guid? ChairId = null);

public sealed record SlotOffer(Guid DoctorId, string Date, string Time);

/// <summary>
/// One place that decides which times can be booked: working hours, break, time off, clinic closures and existing bookings.
/// Free times are a suggestion; <see cref="SaveAsync"/> and the database constraints are what prevent a double booking.
/// </summary>
public sealed class Scheduling(ClinicDbContext db, ClinicTime time)
{
    public const int MaxDaysAhead = 180;
    private const int SearchDays = 14;
    /// <summary>Usable chairs where each doctor works, for this request. Empty = the branch does not use chairs.</summary>
    private readonly Dictionary<Guid, Guid[]> _chairs = [];

    private static int Min(TimeOnly t) => t.Hour * 60 + t.Minute;

    /// <summary>Start times at which a visit of this length fits the doctor's hours on a date (ignores bookings and time off).</summary>
    public static IEnumerable<TimeOnly> WorkingSlots(DoctorProfile d, DateOnly date, int minutes = AppointmentRules.SlotMinutes)
    {
        if (!d.Active || !d.WorksOn(date.DayOfWeek)) yield break;
        var end = Min(d.WorkEnd);
        for (var m = Min(d.WorkStart); m + minutes <= end; m += AppointmentRules.SlotMinutes)
        {
            var touchesBreak = d.BreakStart is { } bs && d.BreakEnd is { } be && m < Min(be) && m + minutes > Min(bs);
            if (!touchesBreak) yield return new TimeOnly(m / 60, m % 60);
        }
    }

    /// <summary>Everything that blocks these doctors (and, when given, the patient) between two clinic dates, inclusive.</summary>
    public async Task<List<BusySpan>> BusyAsync(IReadOnlyCollection<Guid> doctorIds, DateOnly from, DateOnly to, Guid? patientId = null)
    {
        var (start, end) = (time.DayRange(from).Start, time.DayRange(to).End);
        var busy = await db.Appointments.AsNoTracking()
            .Where(a => doctorIds.Contains(a.DoctorId) && a.StartsAt < end && a.EndsAt > start && AppointmentRules.Active.Contains(a.Status))
            .Select(a => new BusySpan(a.StartsAt, a.EndsAt, a.DoctorId, a.Id)).ToListAsync();
        // The patient's own bookings count for every doctor: nobody can be in two chairs at once.
        if (patientId is { } p)
            busy.AddRange(await db.Appointments.AsNoTracking()
                .Where(a => a.PatientId == p && a.StartsAt < end && a.EndsAt > start && AppointmentRules.Active.Contains(a.Status))
                .Select(a => new BusySpan(a.StartsAt, a.EndsAt, null, a.Id)).ToListAsync());
        busy.AddRange(await TimeOffAsync(doctorIds, start, end));
        busy.AddRange(await ChairsAsync(doctorIds, start, end));
        return busy;
    }

    private async Task<List<BusySpan>> ChairsAsync(IReadOnlyCollection<Guid> doctorIds, DateTimeOffset start, DateTimeOffset end)
    {
        var places = await db.Doctors.AsNoTracking().Where(d => doctorIds.Contains(d.Id)).Select(d => new { d.Id, d.User.BranchId }).ToListAsync();
        var branches = places.Select(p => p.BranchId).Distinct().ToList();
        var chairs = await db.Chairs.AsNoTracking().Where(c => c.Active && branches.Contains(c.BranchId)).Select(c => new { c.Id, c.BranchId }).ToListAsync();
        foreach (var p in places) _chairs[p.Id] = [.. chairs.Where(c => c.BranchId == p.BranchId).Select(c => c.Id)];
        if (chairs.Count == 0) return [];
        var ids = chairs.Select(c => c.Id).ToList();
        return await db.Appointments.AsNoTracking()
            .Where(a => a.ChairId != null && ids.Contains(a.ChairId.Value) && a.StartsAt < end && a.EndsAt > start && AppointmentRules.Active.Contains(a.Status))
            .Select(a => new BusySpan(a.StartsAt, a.EndsAt, null, a.Id, a.ChairId)).ToListAsync();
    }

    public Task<List<BusySpan>> TimeOffAsync(IReadOnlyCollection<Guid> doctorIds, DateTimeOffset start, DateTimeOffset end) =>
        db.TimeOff.AsNoTracking().Where(o => (o.DoctorId == null || doctorIds.Contains(o.DoctorId.Value)) && o.StartsAt < end && o.EndsAt > start)
            .Select(o => new BusySpan(o.StartsAt, o.EndsAt, o.DoctorId, null)).ToListAsync();

    /// <summary>Public booking needs a future start; Reception may also book the slot that is running now (walk-ins).</summary>
    private DateTimeOffset Earliest(bool reception) => time.UtcNow.AddMinutes(reception ? -AppointmentRules.SlotMinutes : 0);

    public List<TimeOnly> Free(DoctorProfile d, DateOnly date, int minutes, bool reception, IReadOnlyCollection<BusySpan> busy, Guid? ignoreAppointmentId = null)
    {
        var others = busy.Where(b => ignoreAppointmentId is null || b.AppointmentId != ignoreAppointmentId).ToList();
        var mine = others.Where(b => b.ChairId is null && (b.DoctorId is null || b.DoctorId == d.Id)).ToList();
        var chairs = _chairs.GetValueOrDefault(d.Id, []);
        var taken = others.Where(b => b.ChairId is not null).ToLookup(b => b.ChairId!.Value);
        var earliest = Earliest(reception);
        return WorkingSlots(d, date, minutes).Where(t =>
        {
            var start = time.ToUtc(date, t);
            var end = start.AddMinutes(minutes);
            return start > earliest && !mine.Any(b => b.Start < end && b.End > start)
                && (chairs.Length == 0 || chairs.Any(c => !taken[c].Any(b => b.Start < end && b.End > start)));
        }).ToList();
    }

    public async Task<List<TimeOnly>> FreeSlotsAsync(DoctorProfile d, DateOnly date, bool reception, int minutes = AppointmentRules.SlotMinutes, Guid? ignoreAppointmentId = null) =>
        Free(d, date, minutes, reception, await BusyAsync([d.Id], date, date), ignoreAppointmentId);

    /// <summary>Checks a requested time (length, working hours, time off, not in the past). Null = OK. Existing bookings are checked when saving.</summary>
    public async Task<string?> SlotProblemAsync(DoctorProfile d, DateOnly date, TimeOnly t, int minutes, bool reception)
    {
        // The date first: far dates never reach the calendar arithmetic below.
        if (date > time.Today.AddDays(MaxDaysAhead)) return "Bookings can be made up to 6 months ahead.";
        if (date < time.Today) return "This time has already passed.";
        if (!WorkingSlots(d, date, minutes).Contains(t))
            return minutes > AppointmentRules.SlotMinutes && WorkingSlots(d, date).Contains(t)
                ? $"This visit takes {minutes} minutes and does not fit at this time."
                : "This time is outside the doctor's working hours.";
        var start = time.ToUtc(date, t);
        if (start <= Earliest(reception)) return "This time has already passed.";
        var off = await TimeOffAsync([d.Id], start, start.AddMinutes(minutes));
        return off.Count == 0 ? null : off.Any(o => o.DoctorId is null) ? "The clinic is closed at this time." : "The doctor is away at this time.";
    }

    /// <summary>The next free times from a date on (two weeks at most), soonest first.</summary>
    public async Task<List<SlotOffer>> OffersAsync(IReadOnlyCollection<DoctorProfile> doctors, DateOnly from, bool reception, int minutes, int max = 4, Guid? ignoreAppointmentId = null, Guid? patientId = null)
    {
        if (from < time.Today) from = time.Today;
        var busy = await BusyAsync(doctors.Select(d => d.Id).ToList(), from, from.AddDays(SearchDays), patientId);
        return Offers(doctors, from, reception, minutes, busy, max, ignoreAppointmentId);
    }

    public List<SlotOffer> Offers(IReadOnlyCollection<DoctorProfile> doctors, DateOnly from, bool reception, int minutes, IReadOnlyCollection<BusySpan> busy, int max, Guid? ignoreAppointmentId = null)
    {
        var result = new List<SlotOffer>();
        for (var date = from; date < from.AddDays(SearchDays) && result.Count < max; date = date.AddDays(1))
        {
            result.AddRange(doctors.SelectMany(d => Free(d, date, minutes, reception, busy, ignoreAppointmentId).Select(t => (d.Id, Time: t)))
                .OrderBy(x => x.Time).Take(max - result.Count)
                .Select(x => new SlotOffer(x.Id, date.ToString("yyyy-MM-dd"), x.Time.ToString("HH:mm"))));
        }
        return result;
    }

    /// <summary>Why a booked appointment no longer fits its doctor's calendar (hours changed, time off, clinic closed). Null = it fits.</summary>
    public string? Misfit(Appointment a, IReadOnlyCollection<BusySpan> timeOff)
    {
        var off = timeOff.Where(o => (o.DoctorId is null || o.DoctorId == a.DoctorId) && o.Start < a.EndsAt && o.End > a.StartsAt).ToList();
        if (off.Any(o => o.DoctorId is null)) return "The clinic is closed";
        if (off.Count > 0) return "The doctor is away";
        return WorkingSlots(a.Doctor, time.LocalDate(a.StartsAt), a.Minutes).Contains(time.LocalTime(a.StartsAt)) ? null : "Outside the doctor's working hours";
    }

    /// <summary>Confirmed future appointments that no longer fit, soonest first. Nothing is moved automatically.</summary>
    public async Task<List<(Appointment Appointment, string Problem)>> MisfitsAsync(Guid? doctorId = null)
    {
        var now = time.UtcNow;
        var booked = await db.Appointments.AsNoTracking().Include(a => a.Doctor).ThenInclude(d => d.User).Include(a => a.Service).Include(a => a.Patient)
            .Where(a => a.Status == AppointmentStatus.Confirmed && a.StartsAt > now && (doctorId == null || a.DoctorId == doctorId)).OrderBy(a => a.StartsAt).ToListAsync();
        if (booked.Count == 0) return [];
        var off = await TimeOffAsync(booked.Select(a => a.DoctorId).Distinct().ToList(), now, booked.Max(a => a.EndsAt));
        return booked.Select(a => (a, Problem: Misfit(a, off))).Where(x => x.Problem is not null).Select(x => (x.a, x.Problem!)).ToList();
    }

    /// <summary>Bookings and time off of one doctor wait for each other, so a time cannot be booked and blocked at the same moment.</summary>
    public async Task LockAsync(IEnumerable<Guid> doctorIds)
    {
        foreach (var id in doctorIds.Distinct().Order())
            await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({"schedule:" + id}, 0))");
    }

    /// <summary>
    /// Saves the tracked changes that place an appointment on a time, in one transaction. Null = saved; otherwise nothing was
    /// changed and the reason is returned. A stale version still throws <see cref="DbUpdateConcurrencyException"/>.
    /// </summary>
    public async Task<SlotConflict?> SaveAsync(Appointment a, bool respectTimeOff = true)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        try
        {
            await LockAsync([a.DoctorId]);
            if (respectTimeOff && (await TimeOffAsync([a.DoctorId], a.StartsAt, a.EndsAt)).Count > 0)
            {
                db.ChangeTracker.Clear();
                return SlotConflict.DoctorAway;
            }
            // It takes place where the doctor works when it is booked, or moved to another doctor.
            if (db.Entry(a) is var entry && (entry.State == EntityState.Added || entry.Property(x => x.DoctorId).IsModified))
                a.BranchId = await db.Doctors.Where(d => d.Id == a.DoctorId).Select(d => d.User.BranchId).FirstAsync();
            if (AppointmentRules.Active.Contains(a.Status) && await SeatAsync(a) is { } full)
            {
                db.ChangeTracker.Clear();
                return full;
            }
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return null;
        }
        catch (Exception ex) when (ConflictOf(ex) is { } conflict)
        {
            db.ChangeTracker.Clear();
            return conflict;
        }
    }

    /// <summary>
    /// Gives the booking a chair: the one it has, the doctor's usual one, or any other that is free. Bookings at one branch wait
    /// for each other here, so the last free chair is given once.
    /// </summary>
    private async Task<SlotConflict?> SeatAsync(Appointment a)
    {
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({"chairs:" + a.BranchId}, 0))");
        var chairs = await db.Chairs.AsNoTracking().Where(c => c.BranchId == a.BranchId && c.Active).OrderBy(c => c.SortOrder).ThenBy(c => c.Name).Select(c => c.Id).ToListAsync();
        if (chairs.Count == 0)
        {
            a.ChairId = null;
            return null;
        }
        var taken = await db.Appointments.Where(x => x.Id != a.Id && x.ChairId != null && x.StartsAt < a.EndsAt && x.EndsAt > a.StartsAt && AppointmentRules.Active.Contains(x.Status))
            .Select(x => x.ChairId!.Value).ToListAsync();
        var usual = await db.Doctors.Where(d => d.Id == a.DoctorId).Select(d => d.ChairId).FirstAsync();
        var moved = db.Entry(a).Property(x => x.DoctorId).IsModified; // a moved booking goes to the new doctor's chair
        var order = new[] { moved ? null : a.ChairId, usual }.OfType<Guid>().Where(chairs.Contains).Concat(chairs);
        var chair = order.Where(c => !taken.Contains(c)).Select(c => (Guid?)c).FirstOrDefault();
        var entry = db.Entry(a);
        var newTime = entry.State == EntityState.Added || moved || entry.Property(x => x.StartsAt).IsModified;
        // Someone who is already here (check-in) is not sent away because every chair is taken: Reception sees "no chair".
        if (chair is null && newTime) return SlotConflict.NoChair;
        a.ChairId = chair;
        return null;
    }

    /// <summary>
    /// Gives a chair to every future booking of a branch that has none (after chairs were added, or one was taken out of use).
    /// Returns how many still have none because all chairs are taken at that time; Reception moves those.
    /// </summary>
    public async Task<int> SeatFutureAsync(Guid branchId)
    {
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({"chairs:" + branchId}, 0))");
        var now = time.UtcNow;
        var chairs = await db.Chairs.AsNoTracking().Where(c => c.BranchId == branchId && c.Active).OrderBy(c => c.SortOrder).ThenBy(c => c.Name).Select(c => c.Id).ToListAsync();
        var booked = await db.Appointments.Include(a => a.Doctor).Where(a => a.BranchId == branchId && a.EndsAt > now && AppointmentRules.Active.Contains(a.Status)).OrderBy(a => a.StartsAt).ToListAsync();
        foreach (var a in booked.Where(a => a.ChairId is { } c && !chairs.Contains(c))) a.ChairId = null;
        if (chairs.Count == 0)
        {
            await db.SaveChangesAsync();
            return 0;
        }
        var without = 0;
        foreach (var a in booked.Where(a => a.ChairId is null))
        {
            var free = chairs.Where(c => !booked.Any(o => o != a && o.ChairId == c && o.StartsAt < a.EndsAt && o.EndsAt > a.StartsAt)).ToList();
            if (free.Count == 0) without++;
            else a.ChairId = a.Doctor.ChairId is { } usual && free.Contains(usual) ? usual : free[0];
        }
        await db.SaveChangesAsync();
        return without;
    }

    /// <summary>Reads the database's answer: which overlap guard refused the change. Null = another kind of error.</summary>
    public static SlotConflict? ConflictOf(Exception? ex)
    {
        for (var e = ex; e is not null; e = e.InnerException)
        {
            if (e is not PostgresException pg) continue;
            return pg switch
            {
                { ConstraintName: "ux_appointments_active_slot" or "ex_appointments_doctor_overlap" } => SlotConflict.DoctorBusy,
                { ConstraintName: "ex_appointments_patient_overlap" } => SlotConflict.PatientBusy,
                { ConstraintName: "ex_appointments_chair_overlap" } => SlotConflict.NoChair,
                // One doctor's bookings are serialised, so only two bookings of the same patient can wait for each other here.
                { SqlState: PostgresErrorCodes.DeadlockDetected } => SlotConflict.PatientBusy,
                _ => null,
            };
        }
        return null;
    }
}

/// <summary>Allowed appointment state transitions (single vocabulary, see 02_CONNECTED_FLOWS).</summary>
public static class AppointmentTransitions
{
    public static bool Allowed(AppointmentStatus from, AppointmentStatus to) => (from, to) switch
    {
        (AppointmentStatus.Confirmed, AppointmentStatus.CheckedIn) => true,
        (AppointmentStatus.Confirmed, AppointmentStatus.Cancelled) => true,
        (AppointmentStatus.Confirmed, AppointmentStatus.NoShow) => true,
        (AppointmentStatus.NoShow, AppointmentStatus.CheckedIn) => true, // arrived after all (same day, time still free)
        (AppointmentStatus.CheckedIn, AppointmentStatus.WithDoctor) => true,
        (AppointmentStatus.CheckedIn, AppointmentStatus.Cancelled) => true,
        (AppointmentStatus.CheckedIn, AppointmentStatus.Confirmed) => true, // checked in by mistake, or moved to another day
        (AppointmentStatus.WithDoctor, AppointmentStatus.CheckedIn) => true, // sent too early; only before the visit has content
        (AppointmentStatus.WithDoctor, AppointmentStatus.Completed) => true,
        _ => false,
    };

    public static void Apply(ClinicDbContext db, Appointment a, AppointmentStatus to, ClaimsPrincipal actor, DateTimeOffset at, string? reason = null)
    {
        if (!Allowed(a.Status, to)) throw new InvalidOperationException($"Cannot change an appointment from {a.Status} to {to}.");
        db.AppointmentEvents.Add(new AppointmentEvent
        {
            At = at, AppointmentId = a.Id, ActorType = actor.RoleName(), ActorId = actor.SubjectId(), Action = "StatusChanged",
            FromStatus = a.Status.ToString(), ToStatus = to.ToString(), Reason = reason,
        });
        switch (to)
        {
            case AppointmentStatus.Confirmed: (a.CheckedInAt, a.ArrivalReportedAt, a.Urgent) = (null, null, false); break;
            case AppointmentStatus.CheckedIn when a.Status == AppointmentStatus.WithDoctor: a.WithDoctorAt = null; break; // keeps their place in the queue
            case AppointmentStatus.CheckedIn: a.CheckedInAt = at; break;
            case AppointmentStatus.WithDoctor: a.WithDoctorAt = at; break;
            case AppointmentStatus.Completed: a.CompletedAt = at; break;
            case AppointmentStatus.Cancelled when a.Status == AppointmentStatus.Confirmed: Notices.Queue(db, a, NoticeKind.Cancelled, at); break;
        }
        a.Status = to;
    }
}
