namespace Clinic.Domain;

/// <summary>
/// Six-site periodontal chart recorded in a visit (Phase 3c). Stored as jsonb on the visit, so it is frozen with the
/// visit when it is signed. Blank values mean "not recorded", never "healthy".
/// <para>
/// Sites per tooth, in stored order (<see cref="Perio.Sites"/>): distobuccal, buccal, mesiobuccal, distolingual, lingual,
/// mesiolingual ("lingual" is palatal on upper teeth). Recession is the gingival margin's distance from the
/// cemento-enamel junction: positive when the margin is apical to it (recession), negative when it is coronal
/// (enlargement). Clinical attachment level (CAL) = probing depth + recession.
/// </para>
/// The web client computes the same summary (<c>features/perio/perioModel.ts</c>); both are checked against
/// <c>tests/fixtures/perio-summary.json</c>.
/// </summary>
public sealed class PerioChart
{
    public List<PerioTooth> Teeth { get; set; } = [];
    public string? Note { get; set; }
}

public sealed class PerioTooth
{
    public int Tooth { get; set; }
    /// <summary>Probing depth in mm per site; null = not probed.</summary>
    public int?[] Pd { get; set; } = new int?[6];
    /// <summary>Recession in mm per site (negative = margin coronal to the CEJ); null = not recorded.</summary>
    public int?[] Recession { get; set; } = new int?[6];
    public bool[] Bleeding { get; set; } = new bool[6];
    public bool[] Suppuration { get; set; } = new bool[6];
    public bool[] Plaque { get; set; } = new bool[6];
    /// <summary>Tooth mobility, Miller grade 0–3; null = not recorded.</summary>
    public int? Mobility { get; set; }
    /// <summary>Furcation grade 0–3 per entrance, in the order of <see cref="Perio.FurcationSites"/>; empty if the tooth has none.</summary>
    public int?[] Furcation { get; set; } = [];
}

/// <summary>Plain figures computed from a chart. Facts only: no diagnosis, stage or grade is derived.</summary>
public sealed record PerioSummary(
    int Teeth,
    int SitesProbed,
    double? MeanPd,
    double? MeanCal,
    int Pd4Plus,
    int Pd6Plus,
    int? BleedingPercent,
    int? PlaquePercent,
    int SuppurationSites,
    int? MaxPd,
    int? MaxInterdentalCal,
    int MobileTeeth,
    int FurcationTeeth);

public static class Perio
{
    public static readonly string[] Sites = ["DB", "B", "MB", "DL", "L", "ML"];
    /// <summary>Interdental sites (distal and mesial, both sides): the ones the 2017 classification uses for attachment loss.</summary>
    public static readonly int[] Interdental = [0, 2, 3, 5];
    public const int MaxPd = 15, MinRecession = -10, MaxRecession = 15, MaxNote = 500;

    /// <summary>
    /// Furcation entrances that are recorded for a tooth: upper molars buccal, mesiopalatal and distopalatal; lower molars
    /// buccal and lingual; upper first premolars mesial and distal. Primary teeth: none.
    /// </summary>
    public static string[] FurcationSites(int tooth)
    {
        if (!Fdi.IsValidAdult(tooth)) return [];
        var upper = tooth / 10 is 1 or 2;
        var position = tooth % 10;
        if (position >= 6) return upper ? ["B", "MP", "DP"] : ["B", "L"];
        if (position == 4 && upper) return ["M", "D"];
        return [];
    }

    /// <summary>Chart order: upper right to upper left, then lower right to lower left; primary teeth after.</summary>
    public static int Order(int tooth)
    {
        var i = Array.IndexOf(Fdi.Adult, tooth);
        return i >= 0 ? i : 100 + tooth;
    }

    /// <summary>Error messages for a chart as sent by a client (empty when valid).</summary>
    public static List<string> Validate(PerioChart chart)
    {
        var errors = new List<string>();
        if ((chart.Note?.Length ?? 0) > MaxNote) errors.Add($"The periodontal note is limited to {MaxNote} characters.");
        if (chart.Teeth.Count > 52) errors.Add("Too many teeth in the periodontal chart.");
        var seen = new HashSet<int>();
        foreach (var t in chart.Teeth)
        {
            if (!Fdi.IsValid(t.Tooth)) { errors.Add($"Tooth {t.Tooth} is not a valid FDI tooth number."); continue; }
            if (!seen.Add(t.Tooth)) { errors.Add($"Tooth {t.Tooth} appears twice in the periodontal chart."); continue; }
            if (t.Pd.Length != 6 || t.Recession.Length != 6 || t.Bleeding.Length != 6 || t.Suppuration.Length != 6 || t.Plaque.Length != 6)
            { errors.Add($"Tooth {t.Tooth}: six sites are expected."); continue; }
            if (t.Pd.Any(v => v is < 0 or > MaxPd)) errors.Add($"Tooth {t.Tooth}: probing depth must be between 0 and {MaxPd} mm.");
            if (t.Recession.Any(v => v is < MinRecession or > MaxRecession)) errors.Add($"Tooth {t.Tooth}: recession must be between {MinRecession} and {MaxRecession} mm.");
            if (t.Mobility is < 0 or > 3) errors.Add($"Tooth {t.Tooth}: mobility is graded 0–3.");
            var furcations = FurcationSites(t.Tooth).Length;
            if (t.Furcation.Length != 0 && t.Furcation.Length != furcations) errors.Add($"Tooth {t.Tooth}: {(furcations == 0 ? "no furcation is recorded for this tooth" : $"{furcations} furcation entrances are expected")}.");
            else if (t.Furcation.Any(v => v is < 0 or > 3)) errors.Add($"Tooth {t.Tooth}: furcation is graded 0–3.");
        }
        return errors;
    }

    /// <summary>Drops teeth with nothing recorded, sorts by chart order and trims the note. Null when nothing is left.</summary>
    public static PerioChart? Clean(PerioChart chart)
    {
        var teeth = chart.Teeth
            .Select(t => new PerioTooth
            {
                Tooth = t.Tooth, Pd = t.Pd, Recession = t.Recession, Bleeding = t.Bleeding, Suppuration = t.Suppuration, Plaque = t.Plaque,
                Mobility = t.Mobility, Furcation = t.Furcation.Any(v => v is not null) ? t.Furcation : [],
            })
            .Where(HasData)
            .OrderBy(t => Order(t.Tooth))
            .ToList();
        var note = string.IsNullOrWhiteSpace(chart.Note) ? null : chart.Note.Trim();
        return teeth.Count == 0 && note is null ? null : new PerioChart { Teeth = teeth, Note = note };
    }

    static bool HasData(PerioTooth t) =>
        t.Pd.Any(v => v is not null) || t.Recession.Any(v => v is not null) || t.Bleeding.Any(b => b) || t.Suppuration.Any(b => b)
        || t.Plaque.Any(b => b) || t.Mobility is not null || t.Furcation.Any(v => v is not null);

    /// <summary>
    /// CAL at a site: probing depth plus recession, never below 0. Only where both were recorded: a blank recession is
    /// unknown (in health the margin usually sits above the CEJ, so counting it as 0 would overstate attachment loss).
    /// </summary>
    public static int? Cal(PerioTooth t, int site) => t.Pd[site] is { } pd && t.Recession[site] is { } rec ? Math.Max(0, pd + rec) : null;

    /// <summary>
    /// Figures over the probed sites: bleeding and plaque percentages use the probed sites as the denominator; mean CAL
    /// uses the sites where CAL is known. Means are rounded to one decimal, percentages to whole numbers (half away from zero).
    /// </summary>
    public static PerioSummary Summarize(PerioChart? chart)
    {
        var teeth = chart?.Teeth ?? [];
        int probed = 0, pdSum = 0, calSites = 0, calSum = 0, pd4 = 0, pd6 = 0, bleeding = 0, plaque = 0, suppuration = 0;
        int? maxPd = null, maxCal = null;
        foreach (var t in teeth)
            for (var s = 0; s < 6; s++)
            {
                if (t.Suppuration[s]) suppuration++;
                if (t.Pd[s] is not { } pd) continue;
                probed++;
                pdSum += pd;
                if (pd >= 4) pd4++;
                if (pd >= 6) pd6++;
                if (t.Bleeding[s]) bleeding++;
                if (t.Plaque[s]) plaque++;
                if (maxPd is null || pd > maxPd) maxPd = pd;
                if (Cal(t, s) is not { } cal) continue;
                calSites++;
                calSum += cal;
                if (Interdental.Contains(s) && (maxCal is null || cal > maxCal)) maxCal = cal;
            }
        return new PerioSummary(
            Teeth: teeth.Count,
            SitesProbed: probed,
            MeanPd: probed == 0 ? null : Math.Round(pdSum * 10.0 / probed, MidpointRounding.AwayFromZero) / 10,
            MeanCal: calSites == 0 ? null : Math.Round(calSum * 10.0 / calSites, MidpointRounding.AwayFromZero) / 10,
            Pd4Plus: pd4,
            Pd6Plus: pd6,
            BleedingPercent: probed == 0 ? null : (int)Math.Round(bleeding * 100.0 / probed, MidpointRounding.AwayFromZero),
            PlaquePercent: probed == 0 ? null : (int)Math.Round(plaque * 100.0 / probed, MidpointRounding.AwayFromZero),
            SuppurationSites: suppuration,
            MaxPd: maxPd,
            MaxInterdentalCal: maxCal,
            MobileTeeth: teeth.Count(t => t.Mobility is > 0),
            FurcationTeeth: teeth.Count(t => t.Furcation.Any(v => v is > 0)));
    }

    /// <summary>One line for summaries and the timeline, e.g. "28 teeth, 168 sites probed; bleeding 23%; …".</summary>
    public static string SummaryLine(PerioSummary s)
    {
        var parts = new List<string> { $"{s.Teeth} {(s.Teeth == 1 ? "tooth" : "teeth")}, {s.SitesProbed} {(s.SitesProbed == 1 ? "site" : "sites")} probed" };
        if (s.BleedingPercent is { } bop) parts.Add($"bleeding on probing {bop}%");
        if (s.PlaquePercent is { } pl && pl > 0) parts.Add($"plaque {pl}%");
        if (s.SitesProbed > 0) parts.Add(s.Pd4Plus == 0 ? "no pocket ≥4 mm" : $"pockets ≥4 mm at {s.Pd4Plus} {(s.Pd4Plus == 1 ? "site" : "sites")}{(s.Pd6Plus > 0 ? $" (≥6 mm at {s.Pd6Plus})" : "")}");
        if (s.MaxPd is { } mp && s.Pd4Plus > 0) parts.Add($"deepest {mp} mm");
        if (s.MaxInterdentalCal is { } cal && cal > 0) parts.Add($"max interdental CAL {cal} mm");
        if (s.SuppurationSites > 0) parts.Add($"suppuration at {s.SuppurationSites} {(s.SuppurationSites == 1 ? "site" : "sites")}");
        if (s.MobileTeeth > 0) parts.Add($"mobility on {s.MobileTeeth} {(s.MobileTeeth == 1 ? "tooth" : "teeth")}");
        if (s.FurcationTeeth > 0) parts.Add($"furcation involvement on {s.FurcationTeeth} {(s.FurcationTeeth == 1 ? "tooth" : "teeth")}");
        return string.Join("; ", parts);
    }
}
