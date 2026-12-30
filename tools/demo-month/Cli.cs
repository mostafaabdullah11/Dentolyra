using System.Text.Json;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace DemoMonth;

public sealed record Options(string Connection, string Root, string Pictures, string StateFile, DateTime Until, string Password, bool Continue, bool KeepGoing)
{
    /// <summary>Where the progress and the reason of a stop are written.</summary>
    public Action<string> Say { get; init; } = Console.WriteLine;
}

/// <summary>The clinic's own keys: codes and files made here must open in the clinic later.</summary>
public sealed record Keys(string Otp, string Current, IReadOnlyDictionary<string, string> Storage);

/// <summary>
/// Fills an empty clinic with two invented months of work, or brings an already filled one up to this minute.
/// <code>
/// demo-month calendar                         how many visits each doctor has per day, and mistakes in the stories (touches no database)
/// demo-month films jobs.json [--until …]     the X-rays to draw for the coming run (reads the bookings that stay, changes nothing)
/// demo-month fill | continue [--until "2026-12-29 21:00"] [--keep-going]   (--keep-going: rehearsals only, lists every refusal instead of stopping at the first)
/// </code>
/// Settings come from the environment, never from this file: DEMO_CONNECTION, DEMO_FOLDER, DEMO_PASSWORD and DEMO_MAILBOX (first time only, the mailbox is optional), Otp__HashKey, Storage__CurrentKey, Storage__Keys__*.
/// </summary>
public static class Cli
{
    private static readonly TimeZoneInfo Cairo = TimeZoneInfo.FindSystemTimeZoneById("Africa/Cairo");

    public static async Task<int> Main(string[] args)
    {
        var until = args.SkipWhile(a => a != "--until").Skip(1).FirstOrDefault() is { } u ? DateTime.Parse(u, System.Globalization.CultureInfo.InvariantCulture) : TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Cairo).DateTime;
        switch (args.FirstOrDefault())
        {
            case "calendar": Calendar(until); return 0;
            case "films": await Films(args[1], until); return 0;
            case "fill" or "continue": break;
            default: Console.WriteLine("demo-month calendar | films <file> | fill | continue [--until \"yyyy-MM-dd HH:mm\"]"); return 1;
        }

        var folder = Need("DEMO_FOLDER");
        var root = Environment.GetEnvironmentVariable("DEMO_ROOT") ?? Directory.GetCurrentDirectory();
        var o = new Options(Need("DEMO_CONNECTION"), root, Path.Combine(folder, "films"), Path.Combine(folder, "played.json"), until, args[0] == "continue" ? "" : Need("DEMO_PASSWORD"), args[0] == "continue", args.Contains("--keep-going"));
        var keys = Environment.GetEnvironmentVariables().Keys.Cast<string>().Where(k => k.StartsWith("Storage__Keys__", StringComparison.OrdinalIgnoreCase)).ToDictionary(k => k[15..], k => Environment.GetEnvironmentVariable(k)!);
        return await Play(o, new Keys(Need("Otp__HashKey"), Need("Storage__CurrentKey"), keys), Environment.GetEnvironmentVariable("DEMO_MAILBOX") is { Length: > 0 } box ? box : null);
    }

    /// <summary>0 when everything was played, 2 when this clinic must not be filled, 3 when the clinic refused a step, 4 when it must not open yet because letters about the played days would be sent.</summary>
    public static async Task<int> Play(Options o, Keys keys, string? mailbox)
    {
        var until = o.Until;
        var state = State.Load(o.StateFile);
        if (!o.Continue) state.Mailbox = mailbox;
        var database = new NpgsqlConnectionStringBuilder(o.Connection).Database;

        await using (var db = new ClinicDbContext(new DbContextOptionsBuilder<ClinicDbContext>().UseNpgsql(o.Connection).Options))
        {
            // Never into a clinic that already has people in it, and never again into one that was filled before.
            var people = await db.Patients.CountAsync() + await db.Visits.CountAsync() + await db.Invoices.CountAsync();
            var staff = await db.StaffUsers.CountAsync();
            if (!o.Continue && (people > 0 || staff != 1 || state.Until > DateTime.MinValue)) { o.Say($"Stopped: \"{database}\" is not empty ({people} records, {staff} accounts) or was filled before. Nothing was changed."); return 2; }
            if (o.Continue && (state.Until == DateTime.MinValue || await db.BusinessSettings.Select(s => s.Stage).SingleAsync() != ClinicStage.Demo)) { o.Say($"Stopped: \"{database}\" was not filled by this program, or it is in real use. Nothing was changed."); return 2; }
            if (!o.Continue) state.Kept = await BookedBefore(db);
            if (state.Kept.Count > 0) o.Say($"{state.Kept.Count} booking(s) made before stay as they are.");
        }

        o.Say($"{(o.Continue ? "Continuing" : "Filling")} \"{database}\" until {until:yyyy-MM-dd HH:mm}");
        var clock = new PlayClock(Player.At(state.Until == DateTime.MinValue ? new DateTime(2026, 10, 25, 9, 0, 0) : state.Until));
        // Started from the clinic's own folder, the solution cannot be found by looking upwards: say where the API's files are.
        Environment.SetEnvironmentVariable("ASPNETCORE_TEST_CONTENTROOT_CLINIC_API", Path.Combine(o.Root, "src", "Clinic.Api"));
        await using var host = new ClinicHost(o.Connection, o.Root, keys.Otp, keys.Current, keys.Storage, clock);
        _ = host.Services;
        void Stopped(Exception e)
        {
            for (Exception? x = e; x is not null; x = x.InnerException) o.Say($"Stopped: {x.Message}");
            o.Say(string.Join('\n', (e.InnerException ?? e).StackTrace?.Split('\n').Where(l => l.Contains("DemoMonth")).Take(6) ?? []));
        }
        var code = 0;
        try
        {
            await new Player(host, clock, state, new Planner(state.Kept), o).RunAsync();
            if (!o.Continue) await host.Db(async db => { db.Audit.Add(new AuditEntry { ActorType = "System", Action = "DemoSeeded", Entity = "Database", Detail = "Two invented months for showing the clinic", At = DateTimeOffset.UtcNow }); return await db.SaveChangesAsync(); });
        }
        catch (Exception e) { Stopped(e); code = 3; } // at the first refusal: what was played so far is kept with its place
        finally { state.Save(o.StateFile); }
        try
        {
            // After a refusal too, because the clinic opens again: nobody may get a letter about last month.
            clock.MoveTo(Player.At(until));
            var letters = await host.Db(db => CloseLetters(db, host.Services.GetRequiredService<ClinicTime>(), host.Mail));
            o.Say($"  {letters} letters handled, {host.Mail.Count} caught, none sent");
        }
        catch (Exception e) { Stopped(e); return 4; }
        return code;
    }

    /// <summary>
    /// Marks the letters of the played days as handled. The clinic does this fifty at a time, and the first round also writes every
    /// reminder and recall that has become due meanwhile. So the open ones can become more at first: what counts is that each round closes some.
    /// </summary>
    private static async Task<int> CloseLetters(ClinicDbContext db, ClinicTime time, IEmailSender mail)
    {
        async Task<int> Closed() => await db.AppointmentNotices.CountAsync(x => x.SentAt != null || x.SkippedReason != null) + await db.PortalNotices.CountAsync(x => x.SentAt != null || x.SkippedReason != null);
        async Task<int> Open() => await db.AppointmentNotices.CountAsync(x => x.SentAt == null && x.SkippedReason == null && x.DueAt <= time.UtcNow) + await db.PortalNotices.CountAsync(x => x.SentAt == null && x.SkippedReason == null && x.DueAt <= time.UtcNow);
        var before = await Closed();
        for (var closed = before; ;)
        {
            await Notices.RunOnceAsync(db, time, mail);
            db.ChangeTracker.Clear();
            var (now, open) = (await Closed(), await Open());
            if (open == 0) return now - before;
            if (now == closed) throw new InvalidOperationException($"{open} letters of the past are still open. Do not start the clinic: they would be sent.");
            closed = now;
        }
    }

    private static string Need(string name) => Environment.GetEnvironmentVariable(name) is { Length: > 0 } v ? v : throw new InvalidOperationException($"{name} is not set.");

    /// <summary>Somebody may have tried the online booking: such a booking stays, and its time is kept free.</summary>
    private static async Task<List<Kept>> BookedBefore(ClinicDbContext db)
    {
        var kept = new List<Kept>();
        foreach (var a in await db.Appointments.AsNoTracking().Where(a => a.Status == AppointmentStatus.Confirmed).OrderBy(a => a.StartsAt).ToListAsync())
        {
            var starts = TimeZoneInfo.ConvertTime(a.StartsAt, Cairo).DateTime;
            kept.Add(new(Worker.Owner, DateOnly.FromDateTime(starts), (int)starts.TimeOfDay.TotalMinutes, a.Minutes));
        }
        return kept;
    }

    private static void Calendar(DateTime until)
    {
        var plan = new Planner();
        var today = DateOnly.FromDateTime(until);
        var visits = plan.Cases.SelectMany(c => c.Visits).ToList();
        Console.WriteLine($"{plan.Cases.Count} people, {plan.Cases.Count(c => c.Start <= today)} until {today}, {visits.Count(v => v.Day <= today)} visits until then, {visits.Where(v => v.Day <= today).Sum(v => v.Films.Count)} X-rays");
        foreach (var g in plan.Cases.Where(c => c.Start <= today).GroupBy(c => c.Kind).OrderByDescending(g => g.Count())) Console.Write($"{g.Key} {g.Count()}, ");
        Console.WriteLine();
        var wrong = Check.Problems(plan);
        Console.WriteLine(wrong.Count == 0 ? "Every visit follows the clinic's rules." : $"{wrong.Count} mistakes in the stories:\n" + string.Join('\n', wrong.GroupBy(w => w[(w.IndexOf(')') + 1)..] + w[..w.IndexOf('(')]).Select(g => $"  {g.Count(),3} × {g.First()}").Take(60)));
        for (var d = Planner.First; d <= today.AddDays(24); d = d.AddDays(1))
        {
            var day = visits.Where(v => v.Day == d).ToList();
            if (day.Count > 0) Console.WriteLine($"{d:ddd MM-dd} {day.Count,3}  " + string.Join("  ", Worker.Team.Where(w => w.IsDoctor).Select(w => $"{w.Key} {day.Count(v => v.Doctor == w.Key),2}")) + (d > today ? $"   booked {day.Count(v => v.Booked < until)}" : ""));
        }
    }

    /// <summary>How much bone hold each tooth has lost on both sides, from the gum chart nearest to that day: the film shows the same.</summary>
    private static object[]? Gums(Case c, Visit v)
    {
        var chart = (c.Visits.Where(x => x.Pockets is not null && x.Day <= v.Day).MaxBy(x => x.Day) ?? c.Visits.Where(x => x.Pockets is not null).MinBy(x => x.Day))?.Pockets;
        // Sites: DB, B, MB, DL, L, ML. Up to 3 mm from the margin is a healthy pocket.
        double Loss(PerioTooth t, params int[] sites) => Math.Round(sites.Average(i => Math.Max(0, (t.Pd[i] ?? 2) + Math.Max(0, t.Recession[i] ?? 0) - 2.5)), 1);
        return chart?.Teeth.Select(t => (object)new { tooth = t.Tooth, mesial = Loss(t, 2, 5), distal = Loss(t, 0, 3) }).ToArray();
    }

    /// <summary>The list for the drawing program: whose teeth, which region, and what the chart said on that day.</summary>
    private static async Task Films(string file, DateTime until)
    {
        // The same calendar as the run that follows, and only the visits that are new since the last one.
        var state = State.Load(Path.Combine(Need("DEMO_FOLDER"), "played.json"));
        await using (var db = new ClinicDbContext(new DbContextOptionsBuilder<ClinicDbContext>().UseNpgsql(Need("DEMO_CONNECTION")).Options))
            if (state.Until == DateTime.MinValue) state.Kept = await BookedBefore(db);
        var (from, to) = (DateOnly.FromDateTime(state.Until), DateOnly.FromDateTime(until));
        var jobs = new Planner(state.Kept).Cases.SelectMany(c => c.Visits.Where(v => v.Outcome == Outcome.Seen && v.Day >= from && v.Day <= to).SelectMany(v => v.Films.Select(f => new
        {
            name = f.Name, patient = c.Who.Name, born = c.Who.Born.ToString("yyyyMMdd"), female = c.Who.Female, day = v.Day.ToString("yyyyMMdd"), kind = f.Kind, tooth = f.Tooth, dicom = f.Dicom, age = c.Who.AgeOn(v.Day), text = f.Note, seed = c.Number * 100 + v.Number,
            teeth = f.Teeth.OrderBy(t => t.Key).Select(t => new { tooth = t.Key, entries = t.Value.Select(e => new { condition = e.Condition, surfaces = e.Surfaces, status = e.Status, material = e.Material }) }),
            gums = Gums(c, v),
        }))).ToList();
        File.WriteAllText(file, JsonSerializer.Serialize(jobs));
        Console.WriteLine($"{jobs.Count} X-rays, {jobs.Count(j => j.dicom)} as DICOM");
    }
}
