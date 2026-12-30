namespace DemoMonth;

/// <summary>A booking that somebody made by hand before the clinic was filled.</summary>
public sealed record Kept(string Doctor, DateOnly Day, int At, int Minutes);

/// <summary>
/// Turns the stories into a calendar: who comes when, to whom, booked how. Everything follows from one seed and never from the
/// current time, so the same clinic comes out every time and a later run can continue exactly where this one stopped.
/// </summary>
public sealed class Planner
{
    public const int Seed = 20261101;
    /// <summary>The opening day, and the last day that new people are invented for.</summary>
    public static readonly DateOnly First = new(2026, 11, 1), Last = new(2027, 3, 31);
    public static readonly DateOnly Holiday = new(2027, 1, 7), HanyIll = new(2026, 12, 9), OmarOff = new(2026, 12, 23);
    public static readonly (DateOnly From, DateOnly To) RaniaAway = (new(2026, 12, 14), new(2026, 12, 16));

    private readonly Dictionary<(string Doctor, DateOnly Day), bool[]> _cells = [];
    private readonly Dictionary<string, HashSet<DateOnly>> _patientDays = [];
    private readonly Dictionary<(string Doctor, DateOnly Day), int> _bookings = [];
    private readonly Names _names = new(new Random(Seed + 1));
    public readonly List<Case> Cases = [];

    public static bool Open(DateOnly d) => d.DayOfWeek != DayOfWeek.Friday && d != Holiday;
    public static bool Works(string doctor, DateOnly d) => Open(d) && !(doctor == "hany" && d == HanyIll) && !(doctor == "omar" && d == OmarOff) && !(doctor == "rania" && d >= RaniaAway.From && d <= RaniaAway.To);
    public static DateOnly NextOpen(DateOnly d) { while (!Open(d)) d = d.AddDays(1); return d; }
    public static DateOnly LastOpen(DateOnly d) { while (!Open(d)) d = d.AddDays(-1); return d; }

    /// <summary>New people per working day: a quiet opening, then word gets around.</summary>
    private static double Rate(DateOnly d) => d < new DateOnly(2026, 11, 8) ? 7.5 : d < new DateOnly(2026, 11, 16) ? 6.5 : d < new DateOnly(2026, 12, 1) ? 8.0 : d < new DateOnly(2027, 1, 1) ? 11.5 : 10;

    /// <param name="kept">Times that were booked in the clinic before it was filled: they stay, and nobody else gets them.</param>
    public Planner(IEnumerable<Kept>? kept = null)
    {
        foreach (var k in kept ?? []) for (var at = k.At / 30 * 30; at < k.At + k.Minutes; at += 30) Cells(k.Doctor, k.Day)[at / 30] = true;
        foreach (var star in Stories.Stars) Add(star.Name, star.Start, star.Tell, star.At);
        var deal = new Random(Seed + 2);
        var deck = new List<(string Name, int Cards, string Doctor, Action<Case> Tell)>();
        Person? parent = null;
        var owed = 0.0;
        for (var day = First; day <= Last; day = day.AddDays(1))
        {
            if (!Open(day)) continue;
            owed += Rate(day);
            for (; owed >= 1; owed--)
            {
                if (parent is not null && deal.NextDouble() < 0.5)
                {
                    var (elder, start) = (parent, day);
                    parent = null;
                    Add("Child check-up", start, c => Stories.Sister(c, elder), null);
                    continue;
                }
                if (deck.Count < 14) deck.InsertRange(0, Stories.Deck.SelectMany(d => Enumerable.Repeat(d, d.Cards)).OrderBy(_ => deal.Next()));
                // Of the next cards, the one for the doctor with the most room this week: nobody sits idle while others are full.
                // The owner's day counts as emptier than it is: whoever shows the clinic signs in as the owner.
                var card = deck[^14..].OrderBy(d => Load(d.Doctor, day) - (d.Doctor == Worker.Owner ? 0.12 : 0)).First();
                deck.RemoveAt(deck.LastIndexOf(card));
                var added = Add(card.Name, day, card.Tell, null);
                if (added.Kind.Contains("brother or sister")) parent = added.Who;
            }
        }
        Move();
        foreach (var day in Cases.SelectMany(c => c.Visits).GroupBy(v => (v.Doctor, v.Day))) Timeline(day.Key.Doctor, [.. day.OrderBy(v => v.At)]);
        foreach (var c in Cases) Bookings(c);
    }

    /// <summary>How full a doctor's coming week is, from 0 to 1.</summary>
    private double Load(string doctor, DateOnly day)
    {
        var w = Worker.Of(doctor);
        var hours = (w.End - w.Start - 30) / 30.0;
        return Enumerable.Range(0, 7).Select(n => day.AddDays(n)).Where(d => Works(doctor, d)).Select(d => 1 - Cells(doctor, d).Count(x => !x) / hours).DefaultIfEmpty(1).Average();
    }

    /// <summary>Nobody works on Friday. Some people come a day earlier instead, some a day or two later.</summary>
    private static DateOnly Around(Case c, DateOnly day, DateOnly after)
    {
        if (Open(day)) return day;
        var roll = c.R.Next(5);
        var other = day.AddDays(roll < 2 ? -1 : roll < 3 ? 1 : 2);
        return other > after && Open(other) ? other : NextOpen(day);
    }

    private Case Add(string kind, DateOnly start, Action<Case> tell, int? at)
    {
        var c = new Case(Cases.Count + 1, Seed * 31 + Cases.Count * 7919, _names, start) { Kind = kind };
        c.Prefers = c.Between(0, 2);
        c.Came = c.R.NextDouble() switch { < 0.52 => "phone", < 0.76 => "walk-in", _ => "online" };
        c.Pays = c.R.NextDouble() switch { < 0.74 => Pays.Now, < 0.88 => Pays.Half, _ => Pays.Late };
        tell(c);
        if (at is null) { Stories.Home(c); Stories.LifeGetsInTheWay(c); }
        if (c.Came == "walk-in" && c.Visits.Count > 0 && c.Visits[0].Outcome != Outcome.Seen) c.Came = "phone";
        if (c.Who.Carer is not null && c.Came == "online") c.Came = "phone"; // a child is booked by telephone, so the parent's name is asked for
        if (c.Cover is null && c.Who.AgeOn(start) >= 18 && c.Chance(0.17)) c.Cover = c.One<(string, decimal, decimal?)>((Shop.Nile, 80, null), (Shop.Delta, 70, 15000), (Shop.Lotus, 60, 10000));
        foreach (var v in c.Visits) v.Close();
        Cases.Add(c);
        Place(c, at);
        return c;
    }

    // ---- Finding a free time ----

    private bool[] Cells(string doctor, DateOnly day)
    {
        if (_cells.TryGetValue((doctor, day), out var cells)) return cells;
        cells = new bool[48];
        var w = Worker.Of(doctor);
        for (var n = 0; n < 48; n++) cells[n] = n * 30 < w.Start || n * 30 + 30 > w.End || (n * 30 + 30 > w.Pause && n * 30 < w.PauseEnd);
        return _cells[(doctor, day)] = cells;
    }

    private static bool Fits(bool[] cells, int at, int minutes) => Enumerable.Range(at / 30, minutes / 30).All(n => n < 48 && !cells[n]);
    private void Take(string doctor, DateOnly day, int at, int minutes) { foreach (var n in Enumerable.Range(at / 30, minutes / 30)) Cells(doctor, day)[n] = true; }

    /// <summary>The share of a doctor's day that is given away in advance. The rest stays free for people who walk in.</summary>
    private static double Full(string doctor) => doctor == Worker.Owner ? 0.72 : 0.8;

    private int? Free(Case c, string doctor, DateOnly day, int minutes, int earliest, bool squeeze)
    {
        if (!Works(doctor, day)) return null;
        var cells = Cells(doctor, day);
        var w = Worker.Of(doctor);
        var working = Enumerable.Range(0, 48).Count(n => n * 30 >= w.Start && n * 30 + 30 <= w.End && !(n * 30 + 30 > w.Pause && n * 30 < w.PauseEnd));
        var taken = working - cells.Count(x => !x);
        if (!squeeze && taken + minutes / 30 > working * Full(doctor)) return null;
        var times = Enumerable.Range(0, 48).Select(n => n * 30).Where(at => at >= earliest && Fits(cells, at, minutes)).ToList();
        if (times.Count == 0) return null;
        if (squeeze) return times[0];
        // Their usual part of the day first, and next to another booking rather than alone in the middle of nowhere.
        var third = (w.End - w.Start) / 3;
        return times.OrderBy(at => (Math.Clamp((at - w.Start) / third, 0, 2) == c.Prefers ? 0 : 2) + (cells[Math.Max(0, at / 30 - 1)] ? 0 : 1) + c.R.NextDouble()).First();
    }

    private void Place(Case c, int? firstAt)
    {
        var mine = _patientDays[c.Key] = [];
        var start = NextOpen(c.Start);
        for (var n = 0; n < c.Visits.Count; n++)
        {
            var v = c.Visits[n];
            DateOnly day;
            int? at = null;
            if (n == 0)
            {
                var today = v.Urgent || c.Came == "walk-in";
                day = firstAt is not null || today ? start : Around(c, start.AddDays(c.Between(1, 5)), start);
                if (firstAt is { } fixedAt)
                {
                    while (!Works(v.Doctor, day) || !Fits(Cells(v.Doctor, day), fixedAt, v.Minutes)) day = day.AddDays(1);
                    at = fixedAt;
                }
                else if (today)
                {
                    var w = Worker.Of(v.Doctor);
                    at = Free(c, v.Doctor, day, v.Minutes, w.Start + 30 * c.Between(0, (w.End - w.Start) / 30 - 4), true);
                    if (at is null) { c.Came = "phone"; day = day.AddDays(1); }
                }
            }
            else
            {
                var before = c.Visits[n - 1];
                day = Around(c, before.Day.AddDays(Math.Max(1, v.Later)), before.Day);
            }
            if (at is null)
            {
                // The quietest of the days around it, as a receptionist would suggest.
                var after = n == 0 ? start : c.Visits[n - 1].Day;
                int Booked(DateOnly d) => _bookings.GetValueOrDefault((v.Doctor, d));
                day = new[] { 0, 1, -1, 2, -2 }.Select(day.AddDays).Where(d => d > after && Works(v.Doctor, d) && !mine.Contains(d)).DefaultIfEmpty(day).MinBy(Booked);
            }
            for (var tries = 0; at is null; tries++)
            {
                while (!Open(day) || mine.Contains(day)) day = day.AddDays(1);
                at = Free(c, v.Doctor, day, v.Minutes, 0, tries > 5);
                if (at is null) day = day.AddDays(1);
            }
            (v.Day, v.At) = (day, at.Value);
            (v.FirstDay, v.FirstAt) = (day, at.Value);
            mine.Add(day);
            _bookings[(v.Doctor, day)] = _bookings.GetValueOrDefault((v.Doctor, day)) + 1;
            Take(v.Doctor, day, at.Value, v.Minutes);
        }
    }

    /// <summary>Some bookings were moved once. Both times stay reserved, so the calendar was never double-booked.</summary>
    private void Move()
    {
        var r = new Random(Seed + 3);
        // Dr. Hany woke up ill on 9 December: his patients of that day were called and came later in the week.
        var hany = Cases.SelectMany(c => c.Visits).Where(v => v.Doctor == "hany" && v.Number > 0 && v.Day > HanyIll && v.Day <= HanyIll.AddDays(7) && v.Case.Visits[v.Number - 1].Day < HanyIll.AddDays(-1)).OrderBy(v => v.Day).Take(4).ToList();
        foreach (var v in hany)
        {
            var cells = Cells("hany", HanyIll);
            var at = Enumerable.Range(0, 48).Select(n => n * 30).Where(x => Fits(cells, x, v.Minutes)).Cast<int?>().FirstOrDefault();
            if (at is null) break;
            Take("hany", HanyIll, at.Value, v.Minutes);
            (v.FirstDay, v.FirstAt, v.Moved) = (HanyIll, at.Value, "Dr. Hany is ill today");
        }
        string[] why = ["Has to work", "The child is ill", "Asked for a later time", "Exam on that day", "Family visit", "Asked for an earlier time"];
        foreach (var v in Cases.SelectMany(c => c.Visits).Where(v => v is { Number: > 0, Moved: null, Outcome: Outcome.Seen, Urgent: false } && v.Case.Portal is null).ToList())
        {
            if (r.NextDouble() > 0.08) continue;
            var before = v.Case.Visits[v.Number - 1].Day;
            var day = v.Day.AddDays(r.Next(2) == 0 ? -r.Next(1, 3) : r.Next(1, 4));
            if (day <= before.AddDays(1) || !Works(v.Doctor, day) || _patientDays[v.Case.Key].Contains(day)) continue;
            var cells = Cells(v.Doctor, day);
            var at = Enumerable.Range(0, 48).Select(n => n * 30).Where(x => Fits(cells, x, v.Minutes)).Cast<int?>().FirstOrDefault();
            if (at is null) continue;
            Take(v.Doctor, day, at.Value, v.Minutes);
            (v.FirstDay, v.FirstAt, v.Moved) = (day, at.Value, why[r.Next(why.Length)]);
        }
    }

    // ---- The minutes of a day ----

    private static DateTime When(DateOnly day, double minutes) => day.ToDateTime(TimeOnly.MinValue).AddMinutes(minutes);

    private static void Timeline(string doctor, List<Visit> visits)
    {
        double free = Worker.Of(doctor).Start;
        foreach (var v in visits)
        {
            var r = new Random(v.Case.Number * 1000 + v.Number * 17 + 5);
            double Some(double from, double to) => from + r.NextDouble() * (to - from);
            if (v.Outcome != Outcome.Seen) continue;
            var walk = v is { Number: 0 } && v.Case.Came == "walk-in";
            var arrive = v.At + (r.NextDouble() < 0.1 && !walk ? Some(3, 12) : -Some(3, walk ? 24 : 16));
            arrive = Math.Max(arrive, 8 * 60 + 50);
            var goes = Math.Max(Math.Max(v.At - 2, arrive + (v.Number == 0 ? 6 : 3)), free + 1.5) + Some(0, 5);
            var opens = goes + Some(0.8, 2);
            var signs = opens + v.Minutes * Some(0.6, 0.88);
            (v.Arrives, v.Goes, v.Opens, v.Signs, v.Leaves) = (When(v.Day, arrive), When(v.Day, goes), When(v.Day, opens), When(v.Day, signs), When(v.Day, signs + Some(2.5, 8)));
            free = signs + 1;
        }
    }

    /// <summary>When each booking was made: by telephone or online some days before, at the desk, or when leaving the visit before.</summary>
    private static void Bookings(Case c)
    {
        var r = new Random(c.Number * 131 + 7);
        foreach (var v in c.Visits)
        {
            if (v.Number == 0)
            {
                var early = NextOpen(c.Start);
                v.Booked = c.Came == "walk-in" ? v.Arrives.AddMinutes(1.5)
                    : c.Came == "online" ? When(early >= v.Day ? v.Day.AddDays(-1) : early, r.Next(17 * 60, 22 * 60 + 40) + r.NextDouble())
                    : early < v.Day ? When(early, r.Next(9 * 60 + 5, 20 * 60 + 30) + r.NextDouble()) : When(v.Day.AddDays(-1).DayOfWeek == DayOfWeek.Friday ? v.Day.AddDays(-2) : v.Day.AddDays(-1), r.Next(9 * 60 + 5, 18 * 60));
                continue;
            }
            var before = c.Visits[v.Number - 1];
            v.Booked = before.Outcome == Outcome.Seen ? before.Leaves.AddMinutes(1.2)
                : When(NextOpen(before.Day.AddDays(1)) is var d && d < v.Day ? d : before.Day, before.Day == v.Day ? 20 * 60 : r.Next(9 * 60 + 10, 20 * 60));
        }
    }
}
