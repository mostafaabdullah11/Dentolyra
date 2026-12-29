using System.Net;
using Clinic.Domain;
using Clinic.Infrastructure;
using Clinic.Ops;
using DemoMonth;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Clinic.Api.Tests;

/// <summary>tools/demo-month fills an empty clinic with invented weeks, so that it can be shown at work. It must never reach a clinic in use.</summary>
[Collection("db")]
public sealed class DemoMonthTests
{
    private const string Password = "Shown-To-Everybody-1";

    [Fact]
    public void Every_invented_visit_follows_the_clinics_own_rules() => Assert.Empty(Check.Problems(new Planner()));

    [Fact]
    public void A_booking_that_was_there_before_keeps_its_time()
    {
        var kept = new Kept(Worker.Owner, new(2026, 12, 30), 12 * 60 + 30, 30);
        var there = new Planner([kept]).Cases.SelectMany(c => c.Visits).Where(v => v.Doctor == Worker.Owner && v.Day == kept.Day).ToList();
        Assert.NotEmpty(there);
        Assert.DoesNotContain(there, v => v.At < kept.At + kept.Minutes && kept.At < v.At + Shop.MinutesOf(v.Service));
    }

    [Fact]
    public void Nobody_works_or_writes_at_night()
    {
        var steps = Calendar();
        Assert.True(steps.Count > 20_000, $"{steps.Count} steps");
        bool AtHome(string key) => key.Contains(".home.") || key.Contains(".message.") || key.EndsWith(".look") || key.EndsWith(".1book"); // an online booking is made in the evening
        var night = steps.Where(s => s.At.TimeOfDay < TimeSpan.FromHours(8) || s.At.TimeOfDay > TimeSpan.FromHours(AtHome(s.Key) ? 23.5 : 22)).Select(s => $"{s.At:yyyy-MM-dd HH:mm} {s.Key}").Order().ToList();
        Assert.True(night.Count == 0, $"{night.Count} steps at night: {string.Join(", ", night.Take(20))}");
    }

    /// <summary>A step that comes before what it needs is refused, and the patient is left alone for the rest of the calendar.</summary>
    [Fact]
    public void Every_patient_is_registered_before_anything_else_happens()
    {
        var steps = Calendar().Where(s => s.Case is not null).GroupBy(s => s.Case!).ToDictionary(g => g.Key, g => g.OrderBy(s => s.At).ThenBy(s => s.Key, StringComparer.Ordinal).Select(s => s.Key).ToList());
        var wrong = new List<string>();
        foreach (var (patient, keys) in steps)
        {
            if (!keys[0].EndsWith(".1book") && !keys[0].EndsWith(".register")) wrong.Add($"{keys[0]} is the first step");
            var link = keys.IndexOf($"{patient}.home.0link");
            wrong.AddRange(keys.Where((k, n) => (k.Contains(".home.") || k.Contains(".message.") || k.EndsWith(".look") || k.EndsWith(".4here")) && n < link).Select(k => $"{k} without the portal"));
            // The steps of one visit carry their order in the name: 1book, 5arrive, 7open, 9sign.
            foreach (var visit in keys.Where(k => k.Split('.') is [_, _, [>= '0' and <= '9', _, ..]] && !k.Contains(".home.") && !k.Contains(".message.")).GroupBy(k => k[..k.LastIndexOf('.')]))
                if (!visit.SequenceEqual(visit.Order(StringComparer.Ordinal))) wrong.Add(string.Join(" < ", visit));
        }
        Assert.True(wrong.Count == 0, $"{wrong.Count}: {string.Join(", ", wrong.Take(20))}");
    }

    private static IReadOnlyList<Happening> Calendar() =>
        new Player(null!, new PlayClock(DateTimeOffset.UnixEpoch), new State(), new Planner(), new Options("", "", "", "", DateTime.MinValue, "", Continue: false, KeepGoing: false)).Steps();

    [Fact]
    public async Task The_first_days_are_played_into_an_empty_clinic_and_into_no_other()
    {
        var name = $"dental_clinic_shown_{Guid.NewGuid():N}"[..40];
        var folder = Directory.CreateTempSubdirectory("dental-shown-test");
        var connection = new NpgsqlConnectionStringBuilder(ClinicApiFactory.TestConnection) { Database = name }.ConnectionString;
        var owner = new { fullName = "Dr. First Owner", email = "owner@clinic.eg", specialty = "General Dentistry", password = "a-Long-Own-Passphrase-77" };
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(root!.FullName, "DentalClinic.slnx"))) root = root.Parent;

        var said = new List<string>();
        Task<int> Run(string until, bool more) => Cli.Play(
            new Options(connection, root.FullName, Path.Combine(folder.FullName, "films"), Path.Combine(folder.FullName, "played.json"), DateTime.Parse(until), more ? "" : Password, more, KeepGoing: false) { Say = said.Add },
            new Keys("TEST-ONLY-otp-hash-key-for-dental-clinic-integration", "test-1", new Dictionary<string, string> { ["test-1"] = ClinicApiFactory.TestVaultKey }), "shown@example.test");
        async Task<T> Read<T>(Func<ClinicDbContext, Task<T>> read)
        {
            await using var db = new ClinicDbContext(new DbContextOptionsBuilder<ClinicDbContext>().UseNpgsql(connection).Options);
            return await read(db);
        }
        Task<int> Signed() => Read(db => db.Visits.CountAsync(v => v.Status == VisitStatus.Signed));

        try
        {
            await using (var empty = new LastDemoDayFactory(name, folder.FullName, seed: false))
                Assert.True((await empty.Client().Post("/api/setup", owner)).IsSuccessStatusCode);

            Assert.Equal(2, await Run("2026-11-01 21:30", more: true)); // it was never filled by this program
            Assert.True(await Run("2026-11-02 21:30", more: false) == 0, string.Join("\n", said));
            var (patients, visits) = (await Read(db => db.Patients.CountAsync()), await Signed());
            Assert.True(patients > 10 && visits > 5, $"{patients} patients, {visits} visits");
            Assert.True(await Read(db => db.Invoices.AnyAsync()) && await Read(db => db.Prescriptions.AnyAsync()));
            Assert.Equal(ClinicStage.Demo, await Read(db => db.BusinessSettings.Select(s => s.Stage).SingleAsync()));
            Assert.Equal(0, await Read(db => db.AppointmentNotices.CountAsync(n => n.SentAt == null && n.SkippedReason == null && n.DueAt < new DateTimeOffset(2026, 11, 2, 19, 0, 0, TimeSpan.Zero))));

            // The owner keeps their password; everybody else signs in with the one that was given for the demo.
            await using (var open = new LastDemoDayFactory(name, folder.FullName, seed: false))
            {
                Assert.True((await open.Client().Json("/api/public/clinic")).GetProperty("demo").GetBoolean());
                foreach (var (email, password) in new[] { (owner.email, owner.password), ("sara.ahmed@dentalclinic.test", Password), ("mona.farid@dentalclinic.test", Password), ("hany.fouad@dentalclinic.test", Password) })
                    Assert.Equal(HttpStatusCode.OK, (await open.Client().Post("/api/auth/staff/login", new { email, password })).StatusCode);
                // Whoever shows the clinic tries the clock by hand.
                var hana = open.Client();
                await hana.Post("/api/auth/staff/login", new { email = "hana.mostafa@dentalclinic.test", password = Password });
                Assert.True((await hana.Post("/api/team/clock-in", new { })).IsSuccessStatusCode);
            }

            Assert.Equal(2, await Run("2026-11-03 21:30", more: false)); // not empty any more
            Assert.Equal(visits, await Signed());
            // After a long pause the first round writes more reminders than it can close (fifty).
            await Read(async db =>
            {
                var (branch, service, doctors) = (await db.Branches.Select(b => b.Id).FirstAsync(), await db.Services.Select(s => s.Id).FirstAsync(), await db.Doctors.Select(d => d.Id).ToListAsync());
                for (var i = 0; i < 80; i++)
                {
                    var at = new DateTimeOffset(2026, 11, 3, 22, 0, 0, TimeSpan.Zero).AddMinutes(i / doctors.Count * 30);
                    db.Appointments.Add(new Appointment { Reference = $"NIGHT-{i}", DoctorId = doctors[i % doctors.Count], ServiceId = service, BranchId = branch, StartsAt = at, EndsAt = at.AddMinutes(30), ContactName = "Night Owl", ContactPhone = $"010990000{i:00}", ContactEmail = $"night{i}@example.test", CreatedAt = new(2026, 10, 30, 9, 0, 0, TimeSpan.Zero) });
                }
                return await db.SaveChangesAsync();
            });
            Assert.True(await Run("2026-11-03 21:30", more: true) == 0, string.Join("\n", said)); // the next day follows
            Assert.True(await Signed() > visits);
            Assert.Equal(80, await Read(db => db.AppointmentNotices.CountAsync(n => n.Kind == NoticeKind.Reminder && n.SentAt != null && db.Appointments.Any(a => a.Id == n.AppointmentId && a.ContactName == "Night Owl"))));
            Assert.Equal(0, await Read(db => db.AppointmentNotices.CountAsync(n => n.SentAt == null && n.SkippedReason == null && n.DueAt < new DateTimeOffset(2026, 11, 3, 19, 31, 0, TimeSpan.Zero))));
            Assert.Contains(said, s => s.Contains("skipped: in.2026-11-03.hana")); // what was done by hand stays, the rest of the day goes on

            await Read(db => db.BusinessSettings.ExecuteUpdateAsync(s => s.SetProperty(x => x.Stage, ClinicStage.Live)));
            visits = await Signed();
            Assert.Equal(2, await Run("2026-11-04 21:30", more: true)); // in real use: never again
            Assert.Equal(visits, await Signed());
        }
        finally
        {
            NpgsqlConnection.ClearAllPools();
            await new BackupService(ClinicApiFactory.TestConnection).DropDatabaseAsync(name);
            folder.Delete(recursive: true);
        }
    }
}
