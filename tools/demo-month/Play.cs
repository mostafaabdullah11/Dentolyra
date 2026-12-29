using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Clinic.Domain;
using Microsoft.EntityFrameworkCore;

namespace DemoMonth;

/// <summary>What was already played: kept in a file beside the clinic, so a later run can go on from there.</summary>
public sealed class State
{
    public Dictionary<string, Guid> Ids { get; set; } = [];
    public Dictionary<string, string> Texts { get; set; } = [];
    /// <summary>Stories that somebody changed by hand in the clinic. They are left as they are.</summary>
    public HashSet<string> LeftAlone { get; set; } = [];
    public DateTime Until { get; set; } = DateTime.MinValue;
    /// <summary>Bookings that were there before. The calendar is planned around them, also in later runs.</summary>
    public List<Kept> Kept { get; set; } = [];
    /// <summary>A mailbox whose variants (name+maya@…) belong to the patients that can sign in for real.</summary>
    public string? Mailbox { get; set; }

    public static State Load(string file) => File.Exists(file) ? JsonSerializer.Deserialize<State>(File.ReadAllText(file))! : new();
    public void Save(string file)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllText(file + ".new", JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true }));
        File.Move(file + ".new", file, true);
    }
}

public sealed record Happening(DateTime At, string Key, string? Case, Func<Task> Do);

/// <summary>Plays the calendar: each step is done by the right person, at the right minute, through the clinic's own endpoints.</summary>
public sealed partial class Player(ClinicHost host, PlayClock clock, State state, Planner plan, Options options)
{
    private static readonly TimeZoneInfo Cairo = TimeZoneInfo.FindSystemTimeZoneById("Africa/Cairo");
    private readonly Dictionary<string, (Actor Actor, DateTime Since)> _people = [];
    private readonly List<Happening> _all = [];

    public static DateTimeOffset At(DateTime local) => new(local, Cairo.GetUtcOffset(local));
    public DateTime Here => TimeZoneInfo.ConvertTime(clock.Now, Cairo).DateTime;
    private DateOnly Today => DateOnly.FromDateTime(Here);
    private Guid Id(string key) => state.Ids[key];
    private static Guid Fixed(string text) => new(SHA256.HashData(Encoding.UTF8.GetBytes("demo-month/" + text)).AsSpan(0, 16));
    internal static Random Dice(string text) => new(BitConverter.ToInt32(SHA256.HashData(Encoding.UTF8.GetBytes(text)), 0));

    // ---- People ----

    /// <summary>The person, signed in for the played day.</summary>
    private async Task<Actor> As(string key)
    {
        if (_people.TryGetValue(key, out var known) && known.Since.Date == Here.Date && Here < known.Since.AddHours(12)) return known.Actor;
        var actor = known.Actor ?? host.Person(key);
        await actor.Post($"/play/sign-in/{Id("staff." + key)}");
        _people[key] = (actor, Here);
        return actor;
    }

    /// <summary>Who sits at the desk at this time.</summary>
    private static string Desk(DateTime at)
    {
        if (at.Hour >= 15) return "hana";
        return at < new DateTime(2026, 12, 1) && at.DayOfWeek is DayOfWeek.Sunday or DayOfWeek.Tuesday or DayOfWeek.Thursday && at < new DateTime(2026, 12, 1) ? "nourhan" : "sara";
    }

    private Task<uint> VersionOf(string visitKey) => host.Db(db => db.Appointments.AsNoTracking().Where(a => a.Id == Id(visitKey)).Select(a => a.Version).FirstAsync());

    // ---- The whole story in order ----

    private void On(DateTime at, string key, Case? c, Func<Task> run) => _all.Add(new(at, key, c?.Key, run));

    /// <summary>Every step of the story with its time. Nothing is done yet.</summary>
    public IReadOnlyList<Happening> Steps()
    {
        if (_all.Count > 0) return _all;
        foreach (var c in plan.Cases) Story(c);
        Business();
        return _all.FirstOrDefault(h => h.At.Year < 2026) is { } lost ? throw new InvalidOperationException($"{lost.Key} has no time.") : _all;
    }

    public async Task RunAsync()
    {
        var todo = Steps().Where(h => h.At > state.Until && h.At <= options.Until).OrderBy(h => h.At).ThenBy(h => h.Key, StringComparer.Ordinal).ToList();
        options.Say($"{todo.Count} steps from {(todo.Count > 0 ? todo[0].At : options.Until):yyyy-MM-dd} to {options.Until:yyyy-MM-dd HH:mm}");
        var watch = System.Diagnostics.Stopwatch.StartNew();
        var shown = DateOnly.MinValue;
        for (var n = 0; n < todo.Count; n++)
        {
            var h = todo[n];
            if (h.Case is not null && state.LeftAlone.Contains(h.Case)) continue;
            clock.MoveTo(At(h.At));
            if (DateOnly.FromDateTime(h.At) is var day && day.DayNumber >= shown.DayNumber + 7) { shown = day; options.Say($"  {day:ddd d MMM yyyy}   {n}/{todo.Count}   {watch.Elapsed.TotalSeconds:0} s"); }
            try { await h.Do(); }
            catch (Exception e) when (options.Continue && e is KeyNotFoundException or InvalidOperationException or Refused { Status: < 500 })
            {
                // Somebody did this by hand in the meantime, or changed what it needs. Their work wins: a patient is left alone from now on, anything else is only skipped.
                if (h.Case is not null) state.LeftAlone.Add(h.Case);
                options.Say($"  {(h.Case is null ? "skipped" : "left alone")}: {h.Key} ({e.Message[..Math.Min(140, e.Message.Length)]})");
            }
            catch (Exception e) when (options.KeepGoing)
            {
                if (h.Case is not null) state.LeftAlone.Add(h.Case);
                options.Say($"REFUSED {h.Key} at {h.At:yyyy-MM-dd HH:mm}: {e.Message[..Math.Min(420, e.Message.Length)]}{(e is Refused ? "" : " " + e.StackTrace?.Split('\n').FirstOrDefault(l => l.Contains("DemoMonth"))?.Trim())}");
            }
            catch (Exception e) { throw new InvalidOperationException($"{h.Key} at {h.At:yyyy-MM-dd HH:mm}: {e.Message}", e); }
            state.Until = h.At;
            // The place is kept on the way too: when somebody closes the window, the next run goes on from here and does not register people twice.
            if (n % 20 == 19 && n + 1 < todo.Count && todo[n + 1].At > h.At) state.Save(options.StateFile);
        }
        state.Until = options.Until;
        clock.MoveTo(At(options.Until));
        options.Say($"  done in {watch.Elapsed.TotalSeconds:0} s");
    }

    private void Story(Case c)
    {
        if (c.Visits.Count == 0) { On(c.Start.ToDateTime(new TimeOnly(11, c.Number % 50)), $"{c.Key}.register", c, () => Register(c)); return; }
        for (var n = 0; n < c.Visits.Count; n++)
        {
            var v = c.Visits[n];
            On(v.Booked, $"{v.Key}.1book", c, () => Book(v));
            if (v.Moved is not null)
            {
                var first = v.FirstDay < v.Day ? v.FirstDay : v.Day;
                var ill = v.FirstDay == Planner.HanyIll && v.Moved.StartsWith("Dr.");
                var when = ill ? v.FirstDay.ToDateTime(new TimeOnly(9, 6)).AddMinutes(c.Number % 24) : Planner.Open(first.AddDays(-1)) ? first.AddDays(-1).ToDateTime(new TimeOnly(11 + c.Number % 7, c.Number * 7 % 60)) : first.AddDays(-2).ToDateTime(new TimeOnly(12, c.Number % 60));
                if (when > v.Booked) On(when, $"{v.Key}.2move", c, () => Reschedule(v));
                else (v.FirstDay, v.FirstAt) = (v.Day, v.At); // too short a time in between: booked directly for the right day
            }
            if (v.Outcome == Outcome.Cancelled)
            {
                var when = v.Day.ToDateTime(Clock.Time(v.At)).AddHours(-(c.Number % 2 == 0 ? 2.4 : 20.3));
                // Nobody answers the telephone at night: such a call comes on the evening before.
                if (when.Hour is < 9 or >= 21) when = Planner.LastOpen(DateOnly.FromDateTime(when.AddHours(-9))).ToDateTime(new TimeOnly(19, c.Number % 60));
                if (when <= v.Booked) when = v.Booked.AddMinutes(95) is var later && AtWork(later, c.Number) is var open && open < v.Day.ToDateTime(Clock.Time(v.At)) ? open : later;
                On(when, $"{v.Key}.3cancel", c, () => Cancel(v));
            }
            else if (v.Outcome == Outcome.NoShow) On(v.Day.ToDateTime(Clock.Time(v.At)).AddMinutes(26 + c.Number % 15), $"{v.Key}.4noshow", c, () => NoShow(v));
            else
            {
                On(v.Arrives > v.Booked ? v.Arrives : v.Booked.AddMinutes(1), $"{v.Key}.5arrive", c, () => CheckIn(v));
                On(v.Goes, $"{v.Key}.6goes", c, () => Send(v));
                On(v.Opens, $"{v.Key}.7open", c, () => Open(v));
                if (v.Films.Count + v.Scans.Count > 0 || v.Talk is not null || v.Report is not null) On(v.Opens.AddTicks((v.Signs - v.Opens).Ticks * 45 / 100), $"{v.Key}.8chairside", c, () => Chairside(v));
                On(v.Signs, $"{v.Key}.9sign", c, () => Sign(v));
                On(v.Leaves, $"{v.Key}.pay", c, () => CheckOut(v));
                if (v.Correction is { } fix) On(v.Signs.AddHours(3), $"{v.Key}.fix", c, async () => await (await As(v.Doctor)).Post($"/api/visits/{Id(v.Key + ".visit")}/amendments", new { reason = fix.Reason, text = fix.Text }));
                foreach (var o in v.Orders) Laboratory(v, o);
            }
        }
        AtHome(c);
    }

    // ---- Reception ----

    /// <summary>A few names are heard wrongly on the telephone. They are corrected from the identity card at the first visit.</summary>
    private static bool Misheard(Case c) => c.Number % 61 == 17 && c is { Came: "phone", Portal: null, Cover: null } && c.Visits.Count > 0 && c.Visits[0].Outcome == Outcome.Seen;

    private async Task Register(Case c)
    {
        if (state.Ids.ContainsKey(c.Key)) return;
        var desk = await As(Desk(Here));
        var p = await desk.Post("/api/patients", new { fullName = Misheard(c) ? c.Who.Name[..^1] + "e" : c.Who.Name, phone = c.Who.Phone, email = c.Who.Email, dateOfBirth = c.Who.Born.Iso(), confirmDistinct = true, appointmentEmails = c.Who.Email is not null });
        state.Ids[c.Key] = p.Id();
        if (c.Cover is { } cover)
        {
            await (await As("youssef")).Post("/api/insurance/policies", new { patientId = p.Id(), companyId = Id("insurer." + cover.Company), memberNumber = $"{string.Concat(cover.Company.Split(' ').Take(2).Select(x => x[0]))}-{440000 + c.Number * 37}", coverPercent = cover.Percent, yearlyLimit = cover.Limit, validTo = "2027-06-30", active = true, version = 0 });
        }
    }

    private async Task Book(Visit v)
    {
        var c = v.Case;
        if (v.Number == 0 && c.Came == "online") { await BookOnline(v); return; }
        await Register(c);
        var desk = await As(Desk(Here));
        var a = await desk.Post("/api/appointments", new { patientId = Id(c.Key), doctorId = Id("doctor." + v.Doctor), serviceId = Id("service." + v.Service), date = v.FirstDay.Iso(), time = Clock.Text(v.FirstAt), reason = v.Reason });
        state.Ids[v.Key] = a.Id();
    }

    /// <summary>From the public page: the name and phone are typed by the patient, nobody has checked them yet.</summary>
    private async Task BookOnline(Visit v)
    {
        var visitor = host.Person("visitor");
        var s = await visitor.Post("/api/public/booking/start", new { doctorId = Id("doctor." + v.Doctor), serviceId = Id("service." + v.Service), date = v.FirstDay.Iso(), time = Clock.Text(v.FirstAt), fullName = v.Case.Who.Name, phone = v.Case.Who.Phone, email = v.Case.Who.Email, reason = v.Reason });
        clock.Tick(24_000);
        await visitor.Post("/api/public/booking/confirm", new { bookingRequestId = s.Id("bookingRequestId") });
        state.Ids[v.Key] = await host.Db(db => db.Appointments.AsNoTracking().Where(a => a.ContactPhone == v.Case.Who.Phone).OrderByDescending(a => a.CreatedAt).Select(a => a.Id).FirstAsync());
    }

    private async Task Reschedule(Visit v) => await (await As(Desk(Here))).Post($"/api/appointments/{Id(v.Key)}/reschedule", new { date = v.Day.Iso(), time = Clock.Text(v.At), reason = v.Moved, version = await VersionOf(v.Key), doctorId = Id("doctor." + v.Doctor) });
    private async Task Cancel(Visit v) => await (await As(Desk(Here))).Post($"/api/appointments/{Id(v.Key)}/cancel", new { reason = v.Because, version = await VersionOf(v.Key) });
    private async Task NoShow(Visit v) => await (await As(Desk(Here))).Post($"/api/appointments/{Id(v.Key)}/no-show", new { version = await VersionOf(v.Key) });

    private async Task CheckIn(Visit v)
    {
        var unknown = !state.Ids.ContainsKey(v.Case.Key);
        if (unknown) await Register(v.Case); // booked online: the identity is checked at the desk
        var desk = await As(Desk(Here));
        await desk.Post($"/api/appointments/{Id(v.Key)}/check-in", new { patientId = unknown ? Id(v.Case.Key) : (Guid?)null, version = await VersionOf(v.Key) });
        if (v.Number == 0 && Misheard(v.Case)) await desk.Put($"/api/patients/{Id(v.Case.Key)}/identity", new { fullName = v.Case.Who.Name, dateOfBirth = v.Case.Who.Born.Iso(), reason = "Misheard on the telephone, corrected from the identity card" });
        if (v.Urgent) await desk.Post($"/api/appointments/{Id(v.Key)}/urgent", new { urgent = true, version = await VersionOf(v.Key) });
    }

    private async Task Send(Visit v) => await (await As(Desk(Here))).Post($"/api/appointments/{Id(v.Key)}/send-to-doctor", new { version = await VersionOf(v.Key) });

    // ---- The visit ----

    private async Task Open(Visit v)
    {
        var doctor = await As(v.Doctor);
        var opened = await doctor.Post("/api/visits", new { appointmentId = Id(v.Key) });
        state.Ids[v.Key + ".visit"] = opened.Id("visitId");
        if (v.Number > 0 && state.Texts.ContainsKey(v.Case.Key + ".history")) return;
        var h = v.Case.Health;
        Guid? form = state.Ids.TryGetValue(v.Case.Key + ".health", out var f) ? f : null;
        await doctor.Put($"/api/doctor/patients/{Id(v.Case.Key)}/history", new
        {
            allergyStatus = h.Allergy, allergies = h.Allergies, conditions = h.Conditions, notes = h.Notes, medications = h.Medicines.Select(m => new { name = m.Name, dose = m.Dose, frequency = m.How }), fromFormId = form,
        });
        state.Texts[v.Case.Key + ".history"] = "written";
        if (state.Ids.TryGetValue(v.Case.Key + ".consent", out _)) await ReviewForms(v, doctor);
    }

    /// <summary>X-rays, scans and the talk about the treatment plan happen in the middle of the visit.</summary>
    private async Task Chairside(Visit v)
    {
        var doctor = await As(v.Doctor);
        var patient = Id(v.Case.Key);
        foreach (var film in v.Films)
        {
            var file = new[] { ".dcm", ".jpg" }.Select(x => Path.Combine(options.Pictures, film.Name + x)).FirstOrDefault(File.Exists);
            if (file is null) continue; // the picture was not drawn: the visit is complete without it
            using var form = new MultipartFormDataContent
            {
                { new StringContent(film.Kind), "kind" }, { new StringContent(v.Day.Iso()), "takenOn" }, { new StringContent(film.Note), "note" }, { new StringContent(film.Tooth.ToString()), "teeth" }, { new StringContent(Id(v.Key + ".visit").ToString()), "visitId" },
                { Actor.File(await File.ReadAllBytesAsync(file), file.EndsWith(".dcm") ? "application/dicom" : "image/jpeg"), "file", $"{film.Kind}-{film.Tooth}{Path.GetExtension(file)}" },
            };
            var small = Path.Combine(options.Pictures, film.Name + "-small.jpg");
            if (File.Exists(small)) form.Add(Actor.File(await File.ReadAllBytesAsync(small), "image/jpeg"), "thumbnail", "thumbnail.jpg");
            var image = await doctor.Upload($"/api/doctor/patients/{patient}/images", form);
            state.Ids[film.Name] = image.Id();
            clock.Tick(4000);
        }
        foreach (var jaw in v.Scans)
        {
            var ply = Path.Combine(options.Root, "src", "Clinic.Infrastructure", "SeedData", "scans", jaw + ".ply");
            using var form = new MultipartFormDataContent
            {
                { new StringContent(jaw), "kind" }, { new StringContent(v.Day.Iso()), "capturedOn" }, { new StringContent(jaw == "upper" ? "Upper jaw, digital scan" : "Lower jaw, digital scan"), "note" }, { new StringContent(Id(v.Key + ".visit").ToString()), "visitId" },
                { Actor.File(await File.ReadAllBytesAsync(ply), "application/octet-stream"), "file", $"{jaw}.ply" },
            };
            await doctor.Upload($"/api/doctor/patients/{patient}/scans", form);
            clock.Tick(4000);
        }
        if (v.Report is { } report)
        {
            using var form = new MultipartFormDataContent
            {
                { new StringContent("document"), "kind" }, { new StringContent(v.Day.Iso()), "takenOn" }, { new StringContent(report.Title), "note" }, { new StringContent(Id(v.Key + ".visit").ToString()), "visitId" },
                { Actor.File(Paper.Report(report.Title, v.Case.Who.Name, v.Day, report.Text), "application/pdf"), "file", "histology-report.pdf" },
            };
            await doctor.Upload($"/api/doctor/patients/{patient}/images", form);
        }
        if (v.Talk is { } talk) await Discuss(v, doctor, talk);
    }

    private async Task Discuss(Visit v, Actor doctor, PlanTalk talk)
    {
        var made = await doctor.Post($"/api/doctor/patients/{Id(v.Case.Key)}/plans", new { title = talk.Title });
        var id = made.Id();
        var p = await doctor.Put($"/api/doctor/plans/{id}", new
        {
            version = made.Version(), title = talk.Title, notes = talk.Notes,
            options = talk.Options.Select(o => new
            {
                title = o.Title, recommended = o.Recommended, benefits = o.Benefits, considerations = o.Considerations,
                items = o.Items.Select(i => new { phase = i.Phase, priority = i.Priority, procedure = i.Procedure, tooth = i.Tooth, estimatedVisits = i.Visits, note = i.Note }),
            }),
        });
        state.Ids[v.Key + ".plan"] = id;
        clock.Tick(60_000);
        p = await doctor.Post($"/api/doctor/plans/{id}/present", new { version = p.Version() });
        if (talk.Accept is null && talk.Decline is null) return; // still thinking about it at home
        clock.Tick(90_000);
        var chosen = p.GetProperty("options").EnumerateArray().ElementAt(talk.Accept ?? 0).Id();
        var signer = v.Case.Who.Carer ?? v.Case.Who.Name;
        await doctor.Post($"/api/doctor/plans/{id}/decision", new
        {
            version = p.Version(), decision = talk.Accept is null ? "Declined" : "Accepted", optionId = talk.Accept is null ? (Guid?)null : chosen, signerName = signer,
            signerRelationship = v.Case.Who.Carer is null ? "Patient" : v.Case.Who.CarerIs == "Carer" ? "Representative" : "Parent", discussedRisks = true, discussedAlternatives = true, questionsAnswered = true, signature = Paper.Signature(signer),
        });
    }

    private object? Value(object? value, Visit v) => value switch
    {
        "today" => v.Day.Iso(),
        string s when s.StartsWith("stock:") => LotInUse(s[6..], v),
        _ => value,
    };

    private async Task Sign(Visit v)
    {
        var doctor = await As(v.Doctor);
        var visit = Id(v.Key + ".visit");
        var now = await doctor.Get($"/api/visits/{visit}");
        var steps = now.GetProperty("openPlannedSteps").EnumerateArray().Select(s => (Id: s.Id(), Procedure: s.Str("procedure")!, Tooth: s.Str("tooth") is { } t ? int.Parse(t) : (int?)null)).ToList();
        var items = now.GetProperty("openPlanItems").EnumerateArray().Select(s => (Id: s.Id(), Procedure: s.Str("procedure")!, Tooth: s.Str("tooth") is { } t ? int.Parse(t) : (int?)null)).ToList();
        var finished = new List<Guid>();
        var entries = new List<object>();
        foreach (var w in v.Works)
        {
            if (!w.Done)
            {
                if (items.Any(i => i.Procedure == w.Procedure && (i.Tooth == w.Tooth || i.Tooth is null)) || v.Talk is { Accept: { } a } && v.Talk.Options[a].Items.Any(i => i.Procedure == w.Procedure)) continue; // the signed plan already says so
                if (steps.Any(s => s.Procedure == w.Procedure && s.Tooth == w.Tooth)) continue;
                entries.Add(new { procedure = w.Procedure, tooth = w.Tooth, status = "Planned", shared = w.Shared });
                continue;
            }
            var open = steps.FindIndex(s => s.Procedure == w.Procedure && (s.Tooth == w.Tooth || s.Tooth is null));
            if (open >= 0) { finished.Add(steps[open].Id); steps.RemoveAt(open); continue; }
            var item = items.FindIndex(i => i.Procedure == w.Procedure && (i.Tooth == w.Tooth || i.Tooth is null));
            Guid? planned = item >= 0 ? items[item].Id : null;
            if (item >= 0) items.RemoveAt(item);
            entries.Add(new { procedure = w.Procedure, tooth = w.Tooth, status = "Completed", shared = w.Shared, planItemId = planned });
        }
        if (Usual(v) is { } t && state.Ids.TryGetValue("template." + t, out var template)) await doctor.Post($"/api/visits/{visit}/templates/{template}/applied");
        var saved = await doctor.Put($"/api/visits/{visit}/draft", new { version = now.Version(), draft = Draft(v, entries, finished, value => Value(value, v)) });
        var version = saved.Version();
        object Body(object[] reasons) => new { version, confirmed = true, acknowledgements = reasons, nextVisitDays = v.Next };
        try { await doctor.Post($"/api/visits/{visit}/sign", Body([])); }
        catch (Refused r) when (r.Status == 422 && r.Body.Contains("requiredAcknowledgements"))
        {
            // The clinic's safety check asks why: the doctor answers each warning, as in real life.
            var asked = JsonDocument.Parse(r.Body).RootElement.GetProperty("requiredAcknowledgements").EnumerateArray().Select(x => x.Str("code")!).ToList();
            if (asked.Any(x => x.StartsWith("allergy_conflict"))) throw;
            clock.Tick(20_000);
            await doctor.Post($"/api/visits/{visit}/sign", Body([.. asked.Select(code => new { code, reason = Because(code) })]));
        }
        foreach (var o in v.Orders)
        {
            var order = await doctor.Post("/api/lab/orders", new { patientId = Id(v.Case.Key), doctorId = Id("doctor." + v.Doctor), labId = Id("lab." + o.Lab), work = o.Work, teeth = o.Teeth, material = o.Material, shade = o.Shade, instructions = o.Instructions, dueOn = v.Day.AddDays(o.Days).Iso(), cost = (decimal?)null, version = 0 });
            state.Ids[$"{v.Case.Key}.order.{o.Id}"] = order.GetProperty("order").Id();
        }
        foreach (var fit in v.Fits) await LabStep(v.Doctor, $"{v.Case.Key}.order.{fit}", "fitted");
        foreach (var r in v.Records.Where(r => r.Values.TryGetValue("fit", out var f) && f is "Remake")) await LabStep(v.Doctor, $"{v.Case.Key}.order.crown", "returned", (string?)r.Values["labNote"], v.Day.AddDays(6));
        await Trace(v, doctor);
        if (v.Explain is not null) await Explain(v, doctor);
        await Share(v, doctor);
    }

    /// <summary>The clinic's template that a dentist would start such a visit from; many write it themselves.</summary>
    private static string? Usual(Visit v)
    {
        if (v.Template is not null) return v.Template;
        if (Dice(v.Key + "/template").NextDouble() > 0.4) return null;
        bool Did(string what) => v.Works.Any(w => w.Done && w.Procedure == what);
        if (Did("Temporary filling") && v.Category == "Pulpal condition") return "Toothache, first visit";
        if (Did("Simple extraction")) return "Extraction, aftercare";
        if (Did("Composite restoration") && v.Category == "Dental caries") return "Filling with composite";
        return Did("Cleaning / scaling") && v.Complaints.Contains("Bleeding gums") ? "Bleeding gums" : null;
    }

    /// <summary>What the doctor writes in this visit, as the visit page sends it.</summary>
    public static object Draft(Visit v, IEnumerable<object> entries, IEnumerable<Guid> finished, Func<object?, object?> today)
    {
        var e = v.Examination;
        var bp = e?.Bp?.Split('/');
        // Several stages of one record in the same visit: the last one is the state it stays in, earlier values are kept with it.
        var special = v.Records.GroupBy(r => r.Id).Select(g =>
        {
            var last = g.Last();
            var values = new Dictionary<string, object?>();
            foreach (var r in g) foreach (var (key, value) in r.Values) values[key] = today(value);
            return new { caseId = Fixed($"{v.Case.Key}/{last.Id}"), specialty = last.Specialty, kind = last.Kind, teeth = last.Teeth, stage = last.Stage, status = last.Status, statusReason = last.Why, values = values.Where(x => x.Value is not null).ToDictionary(), note = last.Note, reviewDays = last.Review };
        }).ToArray();
        return new
        {
            historyReviewed = true, complaints = v.Complaints, category = v.Category, severity = v.Severity, tooth = v.Tooth, findings = v.Found, notes = v.Notes,
            toothFindings = v.Chart.Select(f => new { tooth = f.Tooth, condition = f.Condition, surfaces = f.Surfaces, status = f.Status, material = f.Material, detail = f.Detail, note = f.Note }),
            plan = entries, completedSteps = finished,
            prescriptions = v.Medicines.Select(m => new { medication = m.Name, instructions = m.How, shared = true }),
            referrals = v.Letters.Select(l => new { destination = l.To, reason = l.Why, shared = l.Shared }),
            examination = e is null ? null : new
            {
                bpSystolic = bp is null ? (int?)null : int.Parse(bp[0]), bpDiastolic = bp is null ? (int?)null : int.Parse(bp[1]), pulse = e.Pulse, facialSymmetry = e.Symmetry, tmj = e.Tmj, lymphNodes = e.Nodes, maxOpeningMm = e.Opening, extraOralNote = e.Outside,
                softTissue = e.Sores.Select(s => new { site = s.Site, status = "Abnormal", note = s.Note }), oralHygiene = e.Hygiene, bpe = e.Bpe,
            },
            perio = v.Pockets, specialty = special,
        };
    }

    private static string Because(string code) => code switch
    {
        "allergy_unknown" => "Asked again today: no reaction to any medicine that the patient or family remembers.",
        _ when code.StartsWith("bleeding_risk") => "Agreed with the physician. The blood thinner continues; stitches and dressing are ready.",
        _ when code.StartsWith("mronj_risk") => "Risk explained. Smallest possible intervention, physician informed.",
        _ when code.StartsWith("osteoradionecrosis") => "Work is outside the treated side. The hospital has been informed.",
        _ when code.StartsWith("bp_very_high") => "Measured twice after rest. Only pain relief today, sent to the physician.",
        _ => "Checked with the patient's own list of medicines. Short course, warning signs explained.",
    };

    /// <summary>A short explanation in plain words from the signed record, shared with people who can read it at home.</summary>
    private async Task Explain(Visit v, Actor doctor)
    {
        var patient = Id(v.Case.Key);
        var facts = (await doctor.Get($"/api/doctor/patients/{patient}/explanations")).GetProperty("facts").EnumerateArray().Where(f => f.Str("explained") is null or "False" or "").Select(f => f.Str("key")!).Take(4).ToArray();
        if (facts.Length == 0) return;
        var arabic = v.Case.Number % 2 == 0;
        var draft = await doctor.Post($"/api/doctor/patients/{patient}/explanations/draft", new { keys = facts, language = arabic ? "ar" : "en", ai = false });
        clock.Tick(30_000);
        var made = await doctor.Post($"/api/doctor/patients/{patient}/explanations", new { draft = draft.Str("draft"), text = draft.Str("standard"), usedAi = false });
        state.Ids[v.Key + ".explained"] = made.Id();
    }

    /// <summary>The explanation and the first film of a visit, for people who can read them at home.</summary>
    private async Task Share(Visit v, Actor doctor)
    {
        if (!state.Texts.ContainsKey(v.Case.Key + ".home")) return; // no access yet: shared when the desk has linked the account
        if (state.Ids.TryGetValue(v.Key + ".explained", out var text)) await doctor.Post($"/api/doctor/explanations/{text}/share");
        if (v.Films.Select(f => f.Name).FirstOrDefault(state.Ids.ContainsKey) is { } film) await doctor.Post($"/api/doctor/images/{Id(film)}/shares", new { note = v.Films[0].Note + ". " + v.Case.Who.Name.Split(' ')[0] + ", this is the picture we looked at together.", compareWithId = (Guid?)null, annotationVersion = (int?)null });
    }

    // ---- Laboratory ----

    private void Laboratory(Visit v, LabWork o)
    {
        var key = $"{v.Case.Key}.order.{o.Id}";
        var fitted = v.Case.Visits.FirstOrDefault(x => x.Fits.Contains(o.Id));
        var sent = v.Leaves.Hour < 17 ? v.Leaves.AddMinutes(50) : Planner.NextOpen(v.Day.AddDays(1)).ToDateTime(new TimeOnly(10, 15 + o.Id.Length));
        On(sent, key + ".sent", v.Case, () => LabStep(Desk(Here), key, "sent", cost: o.Cost));
        var due = v.Day.AddDays(o.Days);
        var back = Planner.NextOpen(due.AddDays(v.Case.Number % 6 == 0 ? 2 : v.Case.Number % 5 == 0 ? -1 : 0));
        var needed = v.Case.Visits.FirstOrDefault(x => x.Number > v.Number && x.Records.Any(r => r.Stage is "Try-in" or "Fitted")) ?? fitted;
        if (needed is not null && back >= needed.Day) back = needed.Day;
        if (back <= DateOnly.FromDateTime(sent)) back = DateOnly.FromDateTime(sent).AddDays(1);
        var at = back.ToDateTime(new TimeOnly(9, 5 + v.Case.Number % 40));
        if (needed is not null && at >= needed.Arrives && needed.Arrives > default(DateTime)) at = needed.Arrives.AddMinutes(-4);
        _labWork.Add((back, o.Lab, o.Cost));
        On(at, key + ".received", v.Case, () => LabStep(Desk(Here), key, "received"));
        // Sent back once: the new piece arrives before the next visit.
        var again = v.Case.Visits.FirstOrDefault(x => x.Records.Any(r => r.Values.TryGetValue("fit", out var f) && f is "Remake"));
        if (again is not null && fitted is not null && o.Id == "crown") On(fitted.Arrives.AddHours(-3).Hour < 9 ? fitted.Day.AddDays(-1).ToDateTime(new TimeOnly(12, 20)) : fitted.Arrives.AddHours(-3), key + ".received2", v.Case, () => LabStep(Desk(Here), key, "received"));
    }

    private async Task LabStep(string who, string order, string action, string? note = null, DateOnly? due = null, decimal? cost = null)
    {
        var id = Id(order);
        var version = await host.Db(db => db.LabOrders.AsNoTracking().Where(x => x.Id == id).Select(x => x.Version).FirstAsync());
        await (await As(who)).Post($"/api/lab/orders/{id}/step", new { action, on = Today.Iso(), note, dueOn = due?.Iso(), cost, version });
    }
}
