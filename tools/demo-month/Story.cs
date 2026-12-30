using Clinic.Domain;

namespace DemoMonth;

public enum Outcome { Seen, NoShow, Cancelled }
public enum Pays { Now, Half, Late, Plan, Advance, Free }

public sealed record Finding(int Tooth, string Condition, string Surfaces, string Status, string? Material, string? Detail, string? Note);
public sealed record Work(string Procedure, int? Tooth, bool Done, bool Shared);
public sealed record Medicine(string Name, string How);
public sealed record Letter(string To, string Why, bool Shared);
/// <summary>One entry in a specialist record. <paramref name="Id"/> names the record inside this patient, so later visits continue it.</summary>
public sealed record Special(string Id, string Specialty, string Kind, int[] Teeth, string Stage, Dictionary<string, object?> Values, string? Note, int? Review, string Status, string? Why);
/// <summary>An X-ray taken in the visit. The picture is drawn from the teeth as they are charted on that day.</summary>
public sealed record Film(string Name, string Kind, int Tooth, string Note, bool Dicom, Dictionary<int, List<Finding>> Teeth, bool After);
/// <summary>Laboratory work: ordered in one visit, given to the patient in a later one.</summary>
public sealed record LabWork(string Id, string Lab, string Work, int[] Teeth, string? Material, string? Shade, string Instructions, int Days, decimal Cost);
public sealed record Offer(string Title, bool Recommended, string Benefits, string Considerations, (int Phase, string Priority, string Procedure, int? Tooth, int Visits, string? Note)[] Items);
public sealed record PlanTalk(string Title, string? Notes, Offer[] Options, int? Accept, string? Decline = null);
public sealed record Exam(string? Bp, int? Pulse, string? Hygiene, string[]? Bpe, string? Tmj, int? Opening, string? Nodes, string? Symmetry, string? Outside, (string Site, string Note)[] Sores);

/// <summary>Something a patient does at home: counted in days from one of their visits, at a time of day.</summary>
public sealed record Home(int Visit, int Days, int At, string What, string To = "", string Subject = "", string Body = "", (string Who, int Later, string Text)[]? Answers = null)
{
    /// <summary>A fixed day instead of some days after a visit.</summary>
    public DateOnly? On { get; init; }
}

/// <summary>One visit as it was planned, written down as plain data before anything is played.</summary>
public sealed class Visit(Case c, string doctor, string service, int minutes, int after, string reason)
{
    public Case Case => c;
    public string Doctor => doctor;
    public string Service => service;
    public int Minutes => minutes;
    /// <summary>Days after the visit before this one.</summary>
    public int Later = after;
    public string Reason => reason;
    public Outcome Outcome = Outcome.Seen;
    public string? Because;
    /// <summary>The booking was moved once: from this many days earlier or later.</summary>
    public string? Moved;
    public bool Urgent;
    public int Number => c.Visits.IndexOf(this);
    public string Key => $"{c.Key}.v{Number}";

    // ---- What the doctor writes ----
    public readonly List<string> Complaints = [], Found = [];
    public string Category = "Preventive review", Severity = "Mild", Notes = "";
    public int? Tooth;
    public readonly List<Finding> Chart = [];
    public readonly List<Work> Works = [];
    public readonly List<Medicine> Medicines = [];
    public readonly List<Letter> Letters = [];
    public readonly List<Special> Records = [];
    public readonly List<Film> Films = [];
    public readonly List<LabWork> Orders = [];
    public readonly List<string> Fits = [];
    public readonly List<string> Scans = [];
    public readonly List<(string Item, int Quantity)> Supplies = [];
    public Exam? Examination;
    public PerioChart? Pockets;
    public PlanTalk? Talk;
    public int? Next;
    public string? Template;
    public (string Reason, string Text)? Correction;
    public (string Title, string Text)? Report;
    public string? Explain;
    public decimal? Advance;
    public string? NoCharge;

    // ---- When, filled by the planner (clinic time) ----
    public DateOnly Day;
    public int At;
    public DateOnly FirstDay;
    public int FirstAt;
    public DateTime Booked, Arrives, Goes, Opens, Signs, Leaves;

    public Visit Says(params string[] complaints) { Complaints.AddRange(complaints); return this; }
    public Visit Finds(params string[] findings) { Found.AddRange(findings); return this; }
    public Visit Is(string category, string severity, int? tooth = null) { (Category, Severity, Tooth) = (category, severity, tooth); return this; }
    public Visit Text(string notes) { Notes = notes; return this; }

    /// <summary>Seen today, or there from before.</summary>
    public Visit Has(int tooth, string condition, string surfaces = "", string? material = null, string? detail = null, string? note = null) => Mark(new(tooth, condition, surfaces, "existing", material, detail, note));
    public Visit Will(int tooth, string condition, string surfaces = "", string? material = null) => Mark(new(tooth, condition, surfaces, "planned", material, null, null));
    public Visit Made(int tooth, string condition, string surfaces = "", string? material = null) => Mark(new(tooth, condition, surfaces, "completed", material, null, null));
    private Visit Mark(Finding f)
    {
        Chart.Add(f);
        c.Remember(f);
        return this;
    }

    public Visit Plans(string procedure, params int[] teeth) => Add(procedure, teeth, false);
    public Visit Did(string procedure, params int[] teeth) => Add(procedure, teeth, true);
    private Visit Add(string procedure, int[] teeth, bool done)
    {
        if (teeth.Length == 0) Works.Add(new(procedure, null, done, true));
        foreach (var t in teeth) Works.Add(new(procedure, t, done, true));
        return this;
    }

    public Visit Rx(string medicine, string how) { Medicines.Add(new(medicine, how)); return this; }
    public Visit Refer(string to, string why, bool shared = true) { Letters.Add(new(to, why, shared)); return this; }
    public Visit Special(string id, string specialty, string kind, int[] teeth, string stage, object values, string? note = null, int? review = null, string status = "Active", string? why = null)
    {
        var dictionary = values as Dictionary<string, object?> ?? values.GetType().GetProperties().ToDictionary(p => p.Name, p => p.GetValue(values));
        Records.Add(new(id, specialty, kind, teeth, stage, dictionary, note, review, status, why));
        return this;
    }

    public Visit Exam(string? bp = null, int? pulse = null, string? hygiene = "Fair", string? bpe = null, string? tmj = "Normal", int? opening = null, string? nodes = "Normal", string? symmetry = "Normal", string? outside = null, params (string Site, string Note)[] sores)
    {
        Examination = new(bp, pulse, hygiene, bpe?.Split(' '), tmj, opening, nodes, symmetry, outside, sores);
        return this;
    }

    public Visit Perio(PerioChart chart) { Pockets = chart; return this; }

    /// <summary>An X-ray of the region around a tooth, or a bitewing of that side. "After" shows the work of this visit too.</summary>
    public Visit XRay(int tooth, string note, bool dicom = false, bool bitewing = false, bool after = false)
    {
        Films.Add(new($"{Key}-{Films.Count + 1}", bitewing ? "bitewing" : "periapical", tooth, note, dicom, after ? [] : c.Snapshot(), after));
        return this;
    }

    public Visit Scan(string jaw) { Scans.Add(jaw); return this; }
    public Visit Order(string id, string lab, string work, int[] teeth, string? material, string? shade, string instructions, int days, decimal cost) { Orders.Add(new(id, lab, work, teeth, material, shade, instructions, days, cost)); return this; }
    public Visit Fit(string orderId) { Fits.Add(orderId); return this; }
    public Visit Uses(string item, int quantity = 1) { Supplies.Add((item, quantity)); return this; }
    public Visit Offers(PlanTalk talk) { Talk = talk; return this; }
    public Visit Back(int days) { Next = days; return this; }
    public Visit From(string template) { Template = template; return this; }
    public Visit Correct(string reason, string text) { Correction = (reason, text); return this; }
    public Visit Files(string title, string text) { Report = (title, text); return this; }
    public Visit Explains(string about) { Explain = about; return this; }
    public Visit Prepays(decimal amount) { Advance = amount; return this; }
    public Visit WithoutCharge(string reason) { NoCharge = reason; return this; }

    public Visit Missed() { Outcome = Outcome.NoShow; return this; }
    public Visit CalledOff(string why) { (Outcome, Because) = (Outcome.Cancelled, why); return this; }
    public Visit WasMoved(string why) { Moved = why; return this; }
    public Visit RightNow() { Urgent = true; return this; }

    /// <summary>The films show the mouth at the end of the visit when they were taken after the work.</summary>
    public void Close()
    {
        for (var n = 0; n < Films.Count; n++) if (Films[n].After) Films[n] = Films[n] with { Teeth = c.Snapshot() };
    }
}

/// <summary>One patient's story: who they are, what they need, and every visit of it.</summary>
public sealed class Case(int number, int seed, Names names, DateOnly today)
{
    public readonly int Number = number;
    public readonly Random R = new(seed);
    public string Key => $"p{Number:000}";
    public string Kind = "";
    public Person Who = new();
    public Medical Health = Medical.Healthy;
    public readonly List<Visit> Visits = [];
    /// <summary>How they first came: phone, walk-in or online.</summary>
    public string Came = "phone";
    public Pays Pays = Pays.Now;
    /// <summary>Company, percent and yearly limit.</summary>
    public (string Company, decimal Percent, decimal? Limit)? Cover;
    /// <summary>The person who signs in at home for this patient.</summary>
    public string? Portal;
    /// <summary>The address at home: an invented one, or a mailbox that the person who shows the demo can open.</summary>
    public string? OwnMailbox;
    public bool Forms;
    public string PortalAs = "Self";
    public readonly List<Home> AtHome = [];
    /// <summary>The part of the day this person can usually come: 0 morning, 1 afternoon, 2 evening.</summary>
    public int Prefers = 1;
    public DateOnly Start = today;
    private readonly Dictionary<int, List<Finding>> _teeth = [];

    public T One<T>(params T[] list) => list[R.Next(list.Length)];
    public bool Chance(double p) => R.NextDouble() < p;
    public int Between(int from, int to) => R.Next(from, to + 1);

    public Case Adult(int from, int to, bool? female = null) => Named(from, to, female ?? Chance(0.55), null);
    public Case Child(int from, int to, bool? female = null)
    {
        Named(from, to, female ?? Chance(0.5), null);
        var parts = Who.Name.Split(' ');
        var mother = Chance(0.65);
        Who.Carer = names.Parent(mother, parts[1], parts[2]);
        return this;
    }

    /// <summary>A brother or sister: the same father, the same phone, the same person who brings them.</summary>
    public Case Sibling(Person other, int from, int to)
    {
        var parts = other.Name.Split(' ');
        Named(from, to, Chance(0.5), (parts[1], parts[2]));
        (Who.Phone, Who.Carer, Who.CarerIs, Who.Email) = (other.Phone, other.Carer, other.CarerIs, other.Email);
        return this;
    }

    private Case Named(int from, int to, bool female, (string Father, string Family)? family)
    {
        var age = Between(from, to);
        var born = Start.AddYears(-age).AddDays(-Between(5, 350));
        var (full, _, _) = names.New(female, age, family?.Father, family?.Family);
        Who = new() { Name = full, Female = female, Born = born, Phone = names.Phone() };
        if (Chance(0.45)) Who.Email = Names.Mail(full);
        return this;
    }

    public Case With(Medical health) { Health = health; return this; }

    /// <summary>A message from home, with the answers that followed (who, minutes later, text).</summary>
    public Case Writes(int visit, int days, string at, string to, string subject, string body, params (string Who, int Later, string Text)[] answers)
    {
        AtHome.Add(new(visit, days, Clock.Minutes(at), "message", to, subject, body, answers));
        return this;
    }

    /// <summary>A message on a certain day: something that still waits for its answer when the clinic is shown.</summary>
    public Case WritesOn(DateOnly day, int visit, string at, string to, string subject, string body, params (string Who, int Later, string Text)[] answers)
    {
        AtHome.Add(new(visit, 0, Clock.Minutes(at), "message", to, subject, body, answers) { On = day });
        return this;
    }

    public Visit See(string doctor, string service, int after, string reason)
    {
        var v = new Visit(this, doctor, service, Shop.MinutesOf(service), after, reason);
        Visits.Add(v);
        return v;
    }

    public void Remember(Finding f)
    {
        if (!_teeth.TryGetValue(f.Tooth, out var list)) _teeth[f.Tooth] = list = [];
        list.Add(f);
    }

    public Dictionary<int, List<Finding>> Snapshot() => _teeth.ToDictionary(x => x.Key, x => x.Value.ToList());
    public bool IsFree(int tooth) => !_teeth.ContainsKey(tooth);

    /// <summary>What an adult mouth already has: old fillings, a crown, a missing tooth. More with age; never on the teeth of the story.</summary>
    public void OldWork(Visit v, params int[] keep)
    {
        var age = Who.AgeOn(Start);
        if (age < 18) return;
        var spare = Fdi.Adult.Where(t => !keep.Contains(t) && IsFree(t)).ToList();
        int Take(Func<int, bool> fits)
        {
            var some = spare.Where(fits).ToList();
            if (some.Count == 0) return 0;
            var t = some[R.Next(some.Count)];
            spare.Remove(t);
            return t;
        }
        static bool Molar(int t) => t % 10 is 6 or 7;
        static bool Back(int t) => t % 10 is >= 4 and <= 7;
        foreach (var wisdom in new[] { 18, 28, 38, 48 }.Where(spare.Contains)) if (Chance(age < 24 ? 0.25 : 0.4)) { v.Has(wisdom, age < 24 ? "unerupted" : "missing"); spare.Remove(wisdom); }
        for (var n = Between(0, 1 + age / 22); n > 0; n--) if (Take(Back) is > 0 and var t) v.Has(t, "filling", One("O", "MO", "DO", "O"), age > 40 && Chance(0.6) ? "Amalgam" : "Composite");
        if (age > 38 && Chance(0.45) && Take(Molar) is > 0 and var c) { v.Has(c, "rct"); v.Has(c, "crown", "", One("Metal-ceramic", "Zirconia")); }
        if (age > 48) for (var n = Between(0, (age - 40) / 11); n > 0; n--) if (Take(Back) is > 0 and var gone) v.Has(gone, "missing");
        if (Chance(0.18) && Take(Molar) is > 0 and var w) v.Has(w, "watch", "O", null, null, "Dark groove, no cavity. Look again next time.");
        if (age is > 30 and < 60 && Chance(0.15) && Take(t => t % 10 is 3 or 4) is > 0 and var worn) v.Has(worn, "wear", "C");
    }
}
