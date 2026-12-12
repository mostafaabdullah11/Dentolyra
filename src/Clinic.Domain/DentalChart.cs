namespace Clinic.Domain;

/// <summary>
/// The unified dental chart model (Phase 3), shared by charting, planning, imaging, AI context and patient education.
/// <para>
/// A chart entry is one condition on one tooth, optionally on specific surfaces, with a lifecycle status:
/// <c>existing</c> (observed or present from before), <c>planned</c> (treatment to do) or <c>completed</c> (done in this visit).
/// Entries are rows of a visit (<see cref="ToothFinding"/>), so they become immutable when the visit is signed.
/// The chart on any date is a replay of the entries of visits signed up to that date (<see cref="Replay"/>);
/// the web client runs the same algorithm (<c>features/chart/chartModel.ts</c>), checked against one shared fixture.
/// </para>
/// </summary>
public static class DentalChart
{
    public const string Existing = "existing", Planned = "planned", Completed = "completed";
    public static readonly string[] Statuses = [Existing, Planned, Completed];

    /// <summary>Mesial, Occlusal (incisal on anterior teeth), Distal, Buccal (labial), Lingual (palatal), Cervical. Canonical order.</summary>
    public const string SurfaceOrder = "MODBLC";

    public enum Scope { Surface, Tooth, Optional }
    public enum Group { Finding, Restoration, ToothState }

    public sealed record Condition(string Code, string Label, Scope Scope, Group Group, string[] Statuses, string[] Materials);

    static readonly string[] ObservedOnly = [Existing];
    static readonly string[] Lifecycle = [Existing, Planned, Completed];

    public static readonly Condition[] Conditions =
    [
        new("caries", "Caries", Scope.Surface, Group.Finding, ObservedOnly, []),
        new("fracture", "Fracture", Scope.Optional, Group.Finding, ObservedOnly, []),
        new("wear", "Wear / erosion", Scope.Surface, Group.Finding, ObservedOnly, []),
        new("periapical", "Periapical lesion", Scope.Tooth, Group.Finding, ObservedOnly, []),
        new("watch", "Watch", Scope.Optional, Group.Finding, ObservedOnly, []),
        new("other", "Other finding", Scope.Optional, Group.Finding, ObservedOnly, []),
        new("filling", "Filling", Scope.Surface, Group.Restoration, Lifecycle, ["Composite", "Amalgam", "Glass ionomer", "Temporary"]),
        new("sealant", "Fissure sealant", Scope.Surface, Group.Restoration, Lifecycle, []),
        new("crown", "Crown", Scope.Tooth, Group.Restoration, Lifecycle, ["Zirconia", "Lithium disilicate", "Metal-ceramic", "Full metal", "Temporary"]),
        new("veneer", "Veneer", Scope.Tooth, Group.Restoration, Lifecycle, ["Ceramic", "Composite"]),
        new("rct", "Root canal treatment", Scope.Tooth, Group.Restoration, Lifecycle, []),
        new("implant", "Implant", Scope.Tooth, Group.Restoration, Lifecycle, []),
        new("abutment", "Bridge abutment", Scope.Tooth, Group.Restoration, Lifecycle, ["Zirconia", "Lithium disilicate", "Metal-ceramic", "Full metal"]),
        new("pontic", "Bridge pontic", Scope.Tooth, Group.Restoration, Lifecycle, ["Zirconia", "Lithium disilicate", "Metal-ceramic", "Full metal"]),
        new("extraction", "Extraction", Scope.Tooth, Group.Restoration, [Planned, Completed], []),
        new("missing", "Missing", Scope.Tooth, Group.ToothState, ObservedOnly, []),
        new("unerupted", "Unerupted / impacted", Scope.Tooth, Group.ToothState, ObservedOnly, []),
    ];

    public static Condition? Find(string? code) => Conditions.FirstOrDefault(c => c.Code == code);

    /// <summary>Anterior teeth (incisors and canines) have an incisal edge rather than an occlusal surface.</summary>
    public static bool IsAnterior(int tooth) => tooth % 10 <= 3;

    /// <summary>Letters in canonical order without duplicates, or null when a letter is not a surface.</summary>
    public static string? NormalizeSurfaces(string? surfaces)
    {
        if (string.IsNullOrWhiteSpace(surfaces)) return "";
        var set = surfaces.ToUpperInvariant().Replace('I', 'O').Replace('F', 'B').Replace('P', 'L').Where(c => !char.IsWhiteSpace(c)).ToHashSet();
        if (set.Any(c => !SurfaceOrder.Contains(c))) return null;
        return new string(SurfaceOrder.Where(set.Contains).ToArray());
    }

    /// <summary>Surfaces as written on a chart: "I" for the incisal edge of anterior teeth.</summary>
    public static string DisplaySurfaces(int tooth, string surfaces) => IsAnterior(tooth) ? surfaces.Replace('O', 'I') : surfaces;

    /// <summary>The readable text stored in <see cref="ToothFinding.Finding"/>, e.g. "Filling (MO, Composite), done".</summary>
    public static string Describe(int tooth, string code, string surfaces, string status, string? material, string? otherLabel = null)
    {
        var c = Find(code);
        var name = code == "other" && !string.IsNullOrWhiteSpace(otherLabel) ? otherLabel.Trim() : c?.Label ?? code;
        var detail = new[] { DisplaySurfaces(tooth, surfaces), material ?? "" }.Where(s => s.Length > 0).ToArray();
        var text = detail.Length > 0 ? $"{name} ({string.Join(", ", detail)})" : name;
        return status switch { Planned => text + ", planned", Completed => text + ", done", _ => text };
    }

    /// <summary>Returns an error message, or null when the entry is valid.</summary>
    public static string? Validate(int tooth, string? code, string? surfaces, string? status, string? material, string? otherLabel)
    {
        if (!Fdi.IsValid(tooth)) return "Use an FDI tooth number (permanent 11–48 or primary 51–85).";
        var c = Find(code);
        if (c is null) return "Choose a listed chart condition.";
        var s = NormalizeSurfaces(surfaces);
        if (s is null) return "Surfaces are M, O (or I), D, B, L and C.";
        if (c.Scope == Scope.Surface && s.Length == 0) return $"{c.Label} needs at least one surface.";
        if (c.Scope == Scope.Tooth && s.Length > 0) return $"{c.Label} applies to the whole tooth, not to surfaces.";
        if (!c.Statuses.Contains(status ?? Existing)) return $"{c.Label} cannot be {status}.";
        if (!string.IsNullOrEmpty(material) && !c.Materials.Contains(material)) return $"Choose a listed material for {c.Label.ToLowerInvariant()}.";
        if (code == "other" && string.IsNullOrWhiteSpace(otherLabel)) return "Describe the finding.";
        if ((otherLabel?.Length ?? 0) > 80) return "The finding is limited to 80 characters.";
        return null;
    }

    /// <summary>
    /// The chart condition a treatment-plan procedure produces, so planned work from plans and visits can be drawn on the chart.
    /// Keyword-based on the clinic's own procedure names; null when the procedure does not change the chart (cleaning, review…).
    /// </summary>
    public static string? ConditionForProcedure(string? procedure)
    {
        var p = (procedure ?? "").ToLowerInvariant();
        if (p.Contains("assessment") || p.Contains("evaluation") || p.Contains("planning") || p.Contains("review")) return null;
        if (p.Contains("extraction")) return "extraction";
        if (p.Contains("implant")) return "implant";
        if (p.Contains("root canal") || p.Contains("endodont") || p.Contains("pulpectomy")) return "rct";
        if (p.Contains("crown")) return "crown";
        if (p.Contains("veneer")) return "veneer";
        if (p.Contains("sealant")) return "sealant";
        if (p.Contains("restoration") || p.Contains("filling") || p.Contains("composite") || p.Contains("amalgam")) return "filling";
        return null;
    }

    // ---------------- Replay ----------------

    public sealed record Event(int Tooth, string Condition, string Surfaces, string Status, string? Material, string Label, DateOnly Date, Guid VisitId);

    /// <summary>A condition active on a tooth at the replayed date (Since = date of the entry that set it).</summary>
    public sealed record Active(string Condition, string Surfaces, string Status, string? Material, string Label, DateOnly Since, Guid VisitId);

    static string Minus(string a, string b) => new(a.Where(ch => !b.Contains(ch)).ToArray());
    static bool Overlaps(string a, string b) => a.Length == 0 || b.Length == 0 || a.Any(b.Contains);

    /// <summary>Conditions that replace the whole tooth: everything else on it ends (planned work stays).</summary>
    static readonly HashSet<string> Replaces = ["missing", "implant", "pontic"];

    /// <summary>
    /// Rebuilds the chart from entries in signing order. Rules (kept identical in the web client):
    /// <list type="number">
    /// <item>Planned: replaces an earlier plan with the same condition and surfaces.</item>
    /// <item>Existing or completed: fulfils earlier plans for the same condition (overlapping surfaces).</item>
    /// <item>Completed extraction, missing, implant and pontic replace the tooth: earlier non-planned conditions end
    /// (an extraction or a tooth that is missing also ends the plans on it).</item>
    /// <item>A crown ends caries, fillings, veneers and fractures on the tooth.</item>
    /// <item>A filling or sealant removes caries and older fillings/sealants from the surfaces it covers.</item>
    /// <item>"Other" findings with different text coexist; the same text replaces the earlier one.</item>
    /// <item>Otherwise the same condition is replaced on overlapping surfaces (surface conditions keep the rest).</item>
    /// </list>
    /// </summary>
    public static SortedDictionary<int, List<Active>> Replay(IEnumerable<Event> events)
    {
        var chart = new SortedDictionary<int, List<Active>>();
        foreach (var e in events)
        {
            if (!chart.TryGetValue(e.Tooth, out var list)) chart[e.Tooth] = list = [];
            var entry = new Active(e.Condition, e.Surfaces, e.Status, e.Material, e.Label, e.Date, e.VisitId);
            if (e.Status == Planned)
            {
                list.RemoveAll(a => a.Status == Planned && a.Condition == e.Condition && a.Surfaces == e.Surfaces);
                list.Add(entry);
                continue;
            }
            list.RemoveAll(a => a.Status == Planned && a.Condition == e.Condition && Overlaps(a.Surfaces, e.Surfaces));
            var toothGone = (e.Condition == "extraction" && e.Status == Completed) || e.Condition == "missing";
            if (toothGone) list.Clear();
            else if (Replaces.Contains(e.Condition)) list.RemoveAll(a => a.Status != Planned);
            else if (e.Condition == "crown") list.RemoveAll(a => a.Status != Planned && a.Condition is "caries" or "filling" or "veneer" or "fracture" or "crown");
            else if (e.Condition is "filling" or "sealant")
                Subtract(list, e.Surfaces, a => a.Status != Planned && a.Condition is "caries" or "filling" or "sealant");
            else if (e.Condition == "other") list.RemoveAll(a => a.Condition == "other" && a.Label == e.Label); // different "other" findings coexist
            else if (e.Surfaces.Length > 0) Subtract(list, e.Surfaces, a => a.Status != Planned && a.Condition == e.Condition);
            else list.RemoveAll(a => a.Status != Planned && a.Condition == e.Condition);
            list.Add(entry);
        }
        foreach (var t in chart.Where(kv => kv.Value.Count == 0).Select(kv => kv.Key).ToList()) chart.Remove(t);
        return chart;
    }

    static void Subtract(List<Active> list, string surfaces, Func<Active, bool> applies)
    {
        for (var i = list.Count - 1; i >= 0; i--)
        {
            var a = list[i];
            if (!applies(a) || !Overlaps(a.Surfaces, surfaces)) continue;
            var rest = a.Surfaces.Length == 0 ? "" : Minus(a.Surfaces, surfaces);
            if (rest.Length == 0) list.RemoveAt(i);
            else list[i] = a with { Surfaces = rest };
        }
    }
}
