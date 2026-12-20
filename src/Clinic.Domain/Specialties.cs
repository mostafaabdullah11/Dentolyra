using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Clinic.Domain;

/// <summary>
/// One course of specialist care (a root canal treatment, an implant, a brace…) that runs over several visits (Phase 7).
/// The record itself only says what it is about; everything clinical is in its <see cref="SpecialtyEntry"/> rows, one per
/// visit. Opened in a visit and frozen with it: after that visit is signed the database rejects changes.
/// </summary>
public sealed class SpecialtyCase
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    /// <summary><see cref="SpecialtyDef.Id"/>, e.g. "endodontics".</summary>
    public string Specialty { get; set; } = "";
    /// <summary>What kind of treatment, one of the specialty's <see cref="SpecialtyDef.Kinds"/>.</summary>
    public string Kind { get; set; } = "";
    public int[] Teeth { get; set; } = [];
    /// <summary>The visit that opened the record.</summary>
    public Guid VisitId { get; set; }
    public Guid OpenedBy { get; set; }
    public DateTimeOffset OpenedAt { get; set; }
}

/// <summary>What was recorded for a specialty record in one visit. Editable while the visit is a draft, frozen when it is signed.</summary>
public sealed class SpecialtyEntry
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CaseId { get; set; }
    public SpecialtyCase Case { get; set; } = null!;
    public Guid VisitId { get; set; }
    public Guid PatientId { get; set; }
    public Guid AuthorId { get; set; }
    public string Stage { get; set; } = "";
    /// <summary><see cref="SpecialtyStatus"/>: the dentist's decision about the whole course of care at this visit.</summary>
    public string Status { get; set; } = SpecialtyStatus.Active;
    public string? StatusReason { get; set; }
    /// <summary>Structured values by field key (jsonb), checked against the specialty's form. Blank fields are absent, never "normal".</summary>
    public Dictionary<string, JsonElement> Values { get; set; } = [];
    public string? Note { get; set; }
    /// <summary>The dentist wants to see this again in about this many days.</summary>
    public int? ReviewDays { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public static class SpecialtyStatus
{
    public const string Active = "Active", Completed = "Completed", Stopped = "Stopped";
    public static readonly string[] All = [Active, Completed, Stopped];
}

public static class FieldType
{
    /// <summary>choice: one of Options · multi: several · number · text · date (yyyy-MM-dd) · flag (yes) · table: rows of Columns.</summary>
    public const string Choice = "choice", Multi = "multi", Number = "number", Text = "text", Date = "date", Flag = "flag", Table = "table";
}

/// <summary>One thing that can be recorded. Null properties are left out of the JSON the web client receives.</summary>
public sealed record FieldDef(string Key, string Label, string Type)
{
    public string[]? Options { get; init; }
    public double? Min { get; init; }
    public double? Max { get; init; }
    public double? Step { get; init; }
    public string? Unit { get; init; }
    public string? Hint { get; init; }
    public int? MaxLength { get; init; }
    /// <summary>A measurement worth following over time (drawn as a line in the record).</summary>
    public bool? Trend { get; init; }
    /// <summary>Table only. A column of type number with key "tooth" is an FDI tooth number.</summary>
    public FieldDef[]? Columns { get; init; }
    public int? MaxRows { get; init; }
}

/// <summary>Fields shown together. Open in its Stages (null = every stage), one click away in the others.</summary>
public sealed record GroupDef(string Title, FieldDef[] Fields)
{
    public string[]? Stages { get; init; }
    /// <summary>Only for these kinds of treatment (null = all).</summary>
    public string[]? Kinds { get; init; }
    public string? Hint { get; init; }
}

/// <summary>Must be filled before a visit with an entry at one of these stages can be signed.</summary>
public sealed record RequirementDef(string[] Stages, string Key, string Message)
{
    public string[]? Kinds { get; init; }
    /// <summary>Only when another field has this value.</summary>
    public string? WhenKey { get; init; }
    public string? WhenValue { get; init; }
    /// <summary>multi: every option must be ticked.</summary>
    public bool? All { get; init; }
}

/// <summary>One-click entry in the visit's dental chart and treatment list. Only ever added by the dentist's click.</summary>
public sealed record ChartActionDef(string[] Stages, string Label)
{
    public string[]? Kinds { get; init; }
    /// <summary>Chart condition and status for each tooth of the record; null = treatment list only.</summary>
    public string? Condition { get; init; }
    public string? ChartStatus { get; init; }
    public string? Procedure { get; init; }
    /// <summary>"Planned" or "Completed".</summary>
    public string? ProcedureStatus { get; init; }
}

public sealed record KindDef(string Name)
{
    /// <summary>This kind has its own stages.</summary>
    public string[]? Stages { get; init; }
    /// <summary>"one", "many", "optional" or "none"; overrides the specialty's rule.</summary>
    public string? Teeth { get; init; }
}

/// <summary>Something sent away that must come back: work at the laboratory, a tissue sample.</summary>
public sealed record AwaitDef(string Label, string SentKey, string? DueKey, string ReceivedKey);

public sealed record SpecialtyDef(string Id, string Label, string Summary, string Teeth, KindDef[] Kinds, string[] Stages, GroupDef[] Groups)
{
    public RequirementDef[] Required { get; init; } = [];
    public ChartActionDef[] Actions { get; init; } = [];
    public AwaitDef[] Awaiting { get; init; } = [];
    /// <summary>Stages that plan or perform invasive care: the visit's safety rules then treat the visit as invasive.</summary>
    public string[] InvasiveStages { get; init; } = [];
    /// <summary>Kinds of treatment to which <see cref="InvasiveStages"/> applies (null = all).</summary>
    public string[]? InvasiveKinds { get; init; }
    /// <summary>Image kinds worth showing next to this record besides those of its teeth.</summary>
    public string[] ImageKinds { get; init; } = [];

    public KindDef? Kind(string? name) => Kinds.FirstOrDefault(k => k.Name == name);
    public string[] StagesOf(string? kind) => Kind(kind)?.Stages ?? Stages;
    public string TeethOf(string? kind) => Kind(kind)?.Teeth ?? Teeth;
    [JsonIgnore]
    public IEnumerable<FieldDef> Fields => Groups.SelectMany(g => g.Fields);
    /// <summary>The fields that apply to this kind of treatment.</summary>
    public IEnumerable<FieldDef> FieldsOf(string? kind) => Groups.Where(g => g.Kinds is null || g.Kinds.Contains(kind)).SelectMany(g => g.Fields);
}

/// <summary>
/// Rules shared by every specialty form: checking, cleaning, describing. The web client follows the same definitions
/// (served by the API) and the same wording (<c>features/specialty/specialtyModel.ts</c>); both are checked against
/// <c>tests/fixtures/specialty-entries.json</c>.
/// </summary>
public static class Specialties
{
    public const int MaxNote = 1000, MaxReason = 300, MaxEntriesPerVisit = 12, MaxTeeth = 16, MaxReviewDays = 365, DefaultText = 120;

    public static SpecialtyDef? Find(string? id) => SpecialtyForms.All.FirstOrDefault(d => d.Id == id);

    /// <summary>"Root canal treatment · 36".</summary>
    public static string Title(string kind, int[] teeth) => teeth.Length == 0 ? kind : $"{kind} · {string.Join(", ", teeth)}";

    /// <summary>Distinct teeth in chart order.</summary>
    public static int[] SortTeeth(IEnumerable<int>? teeth) => [.. (teeth ?? []).Distinct().OrderBy(Perio.Order)];

    /// <summary>What a record is about; an error message, or null when it is fine.</summary>
    public static string? ValidateCase(SpecialtyDef def, string? kind, int[] teeth)
    {
        if (def.Kind(kind) is null) return "Choose the kind of treatment.";
        if (teeth.Any(t => !Fdi.IsValidAdult(t))) return "Use permanent FDI tooth numbers (11–48). Treatment of primary teeth is recorded under paediatric care.";
        if (teeth.Length > MaxTeeth) return $"Choose at most {MaxTeeth} teeth.";
        return def.TeethOf(kind) switch
        {
            "one" when teeth.Length != 1 => "Choose one tooth.",
            "many" when teeth.Length == 0 => "Choose at least one tooth.",
            "none" when teeth.Length > 0 => "This record is not about single teeth.",
            _ => null,
        };
    }

    /// <summary>
    /// Checks the values against the form and returns a clean copy: unknown keys are errors, blanks are dropped, choices
    /// must be listed, numbers must be in range. The first problem per field is reported under its key.
    /// </summary>
    public static Dictionary<string, JsonElement> Clean(SpecialtyDef def, string kind, IReadOnlyDictionary<string, JsonElement>? values, Dictionary<string, string> errors)
    {
        var clean = new Dictionary<string, JsonElement>();
        foreach (var (key, raw) in values ?? new Dictionary<string, JsonElement>())
        {
            var field = def.FieldsOf(kind).FirstOrDefault(f => f.Key == key);
            if (field is null) { errors[key] = $"This form has no field “{(key.Length > 40 ? key[..40] : key)}”."; continue; }
            var (value, error) = CleanValue(field, raw);
            if (error is not null) errors[key] = $"{field.Label}: {error}";
            else if (value is { } v) clean[key] = v;
        }
        // The form's order, so records read the same whatever order the values arrived in.
        return def.Fields.Where(f => clean.ContainsKey(f.Key)).ToDictionary(f => f.Key, f => clean[f.Key]);
    }

    static (JsonElement? Value, string? Error) CleanValue(FieldDef f, JsonElement raw)
    {
        if (raw.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) return (null, null);
        switch (f.Type)
        {
            case FieldType.Flag:
                return raw.ValueKind switch { JsonValueKind.True => (raw, null), JsonValueKind.False => (null, null), _ => (null, "expected yes or no.") };
            case FieldType.Number:
                if (raw.ValueKind != JsonValueKind.Number || !raw.TryGetDouble(out var n) || !double.IsFinite(n)) return (null, "enter a number.");
                if (f.Key == "tooth") return Fdi.IsValid((int)n) && n == (int)n ? (raw, null) : (null, "use an FDI tooth number.");
                if (n < f.Min || n > f.Max) return (null, $"must be between {Num(f.Min ?? 0)} and {Num(f.Max ?? 0)}{(f.Unit is null ? "" : " " + f.Unit)}.");
                return (Json(Math.Round(n, 2)), null);
            case FieldType.Multi:
                if (raw.ValueKind != JsonValueKind.Array) return (null, "expected a list.");
                var chosen = raw.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString()! : "\0").ToHashSet();
                if (chosen.Any(c => !f.Options!.Contains(c))) return (null, "choose listed options.");
                return (chosen.Count == 0 ? null : Json(f.Options!.Where(chosen.Contains).ToArray()), null);
            case FieldType.Table:
                if (raw.ValueKind != JsonValueKind.Array) return (null, "expected rows.");
                var rows = new List<Dictionary<string, JsonElement>>();
                foreach (var row in raw.EnumerateArray())
                {
                    if (row.ValueKind != JsonValueKind.Object) return (null, "expected rows.");
                    var clean = new Dictionary<string, JsonElement>();
                    foreach (var cell in row.EnumerateObject())
                    {
                        if (f.Columns!.FirstOrDefault(c => c.Key == cell.Name) is not { } column) return (null, "unknown column.");
                        var (value, error) = CleanValue(column, cell.Value);
                        if (error is not null) return (null, $"{column.Label}: {error}");
                        if (value is { } v) clean[column.Key] = v;
                    }
                    if (clean.Count == 0) continue;
                    // The first column says what the row is about (the canal, the tooth); without it the rest means nothing.
                    if (!clean.ContainsKey(f.Columns![0].Key)) return (null, $"each row needs {f.Columns[0].Label.ToLowerInvariant()}.");
                    rows.Add(f.Columns.Where(c => clean.ContainsKey(c.Key)).ToDictionary(c => c.Key, c => clean[c.Key]));
                }
                if (rows.Count > (f.MaxRows ?? 20)) return (null, $"at most {f.MaxRows ?? 20} rows.");
                return (rows.Count == 0 ? null : Json(rows), null);
        }
        if (raw.ValueKind != JsonValueKind.String) return (null, "expected text.");
        var s = raw.GetString()!.Trim();
        if (s.Length == 0) return (null, null);
        return f.Type switch
        {
            FieldType.Choice => f.Options!.Contains(s) ? (Json(s), null) : (null, "choose a listed option."),
            FieldType.Date => DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) && d.Year is >= 2000 and <= 2100 ? (Json(s), null) : (null, "enter a date."),
            _ => s.Length <= (f.MaxLength ?? DefaultText) ? (Json(s), null) : (null, $"at most {f.MaxLength ?? DefaultText} characters."),
        };
    }

    static JsonElement Json<T>(T value) => JsonSerializer.SerializeToElement(value, JsonSerializerOptions.Web);

    /// <summary>Required items that are missing, for the stage and kind of an entry (checked when the visit is signed).</summary>
    public static List<string> Missing(SpecialtyDef def, SpecialtyCase c, SpecialtyEntry e)
    {
        var list = new List<string>();
        if (e.Values.Count == 0 && string.IsNullOrWhiteSpace(e.Note)) list.Add("Nothing is recorded. Fill in the form or remove it from this visit.");
        else
            foreach (var r in def.Required)
            {
                if (!r.Stages.Contains(e.Stage) || (r.Kinds is not null && !r.Kinds.Contains(c.Kind))) continue;
                if (r.WhenKey is { } when && Text(e.Values, when) != r.WhenValue) continue;
                var have = e.Values.TryGetValue(r.Key, out var value);
                if (have && r.All == true) have = value.GetArrayLength() == def.Fields.First(f => f.Key == r.Key).Options!.Length;
                if (!have) list.Add(r.Message);
            }
        if (e.Status == SpecialtyStatus.Stopped && string.IsNullOrWhiteSpace(e.StatusReason)) list.Add("Say why the treatment was stopped.");
        return list;
    }

    public static string? Text(IReadOnlyDictionary<string, JsonElement> values, string key) =>
        values.TryGetValue(key, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    /// <summary>Invasive care planned or performed by this entry, in words for the safety alert; null when there is none.</summary>
    public static string? Invasive(SpecialtyDef def, SpecialtyCase c, SpecialtyEntry e)
    {
        if (def.InvasiveStages.Contains(e.Stage) && (def.InvasiveKinds is null || def.InvasiveKinds.Contains(c.Kind)))
            return $"{Title(c.Kind, c.Teeth)} ({e.Stage.ToLowerInvariant()})";
        // Teeth taken out as part of a child’s care.
        if (e.Values.TryGetValue("toothTreatment", out var rows) && rows.ValueKind == JsonValueKind.Array)
        {
            var teeth = rows.EnumerateArray().Where(r => r.TryGetProperty("treatment", out var t) && t.GetString() == "Extraction" && r.TryGetProperty("tooth", out _)).Select(r => r.GetProperty("tooth").GetInt32()).ToList();
            if (teeth.Count > 0) return $"Extraction ({string.Join(", ", teeth)})";
        }
        return null;
    }

    // ---------------- Reading ----------------

    static string Num(double n) => n.ToString("0.##", CultureInfo.InvariantCulture);

    /// <summary>A value as it reads in the record: "21.5 mm", "Yes", "MB: working length 20.5 mm, file size 30; DB: …".</summary>
    public static string Show(FieldDef f, JsonElement value) => f.Type switch
    {
        FieldType.Flag => "Yes",
        FieldType.Number => Num(value.GetDouble()) + (f.Unit is null ? "" : " " + f.Unit),
        FieldType.Multi => string.Join(", ", value.EnumerateArray().Select(x => x.GetString())),
        FieldType.Table => string.Join("; ", value.EnumerateArray().Select(row => Row(f, row))),
        FieldType.Date => DateOnly.ParseExact(value.GetString()!, "yyyy-MM-dd", CultureInfo.InvariantCulture).ToString("MMM d, yyyy", CultureInfo.InvariantCulture),
        _ => value.GetString() ?? "",
    };

    static string Row(FieldDef table, JsonElement row)
    {
        var first = table.Columns![0];
        var rest = table.Columns.Skip(1).Where(c => row.TryGetProperty(c.Key, out _))
            .Select(c => c.Type == FieldType.Flag ? Lower(c.Label) : $"{Lower(c.Label)} {Show(c, row.GetProperty(c.Key))}").ToList();
        var head = Show(first, row.GetProperty(first.Key));
        return rest.Count == 0 ? head : $"{head}: {string.Join(", ", rest)}";
    }

    /// <summary>First letter small, unless the word is an abbreviation ("ISQ").</summary>
    static string Lower(string s) => s.Length > 1 && char.IsUpper(s[1]) ? s : char.ToLowerInvariant(s[0]) + s[1..];

    /// <summary>The entry as "Label: value" lines in form order, with the dentist's note last.</summary>
    public static List<string> Lines(SpecialtyDef def, SpecialtyEntry e)
    {
        var lines = def.Fields.Where(f => e.Values.ContainsKey(f.Key)).Select(f => $"{f.Label}: {Show(f, e.Values[f.Key])}").ToList();
        if (!string.IsNullOrWhiteSpace(e.Note)) lines.Add($"Note: {e.Note.Trim()}");
        if (e.Status != SpecialtyStatus.Active) lines.Add($"Treatment {e.Status.ToLowerInvariant()}{(string.IsNullOrWhiteSpace(e.StatusReason) ? "" : $": {e.StatusReason.Trim()}")}");
        return lines;
    }

    /// <summary>The latest value of each field over entries in signing order.</summary>
    public static Dictionary<string, JsonElement> Latest(IEnumerable<SpecialtyEntry> entries)
    {
        var latest = new Dictionary<string, JsonElement>();
        foreach (var e in entries) foreach (var (k, v) in e.Values) latest[k] = v;
        return latest;
    }

    public sealed record Awaited(string Label, DateOnly Sent, DateOnly? Due);

    /// <summary>
    /// Work or results sent away that have not come back, over entries in signing order. Sending again (a later date)
    /// after something came back starts a new wait.
    /// </summary>
    public static List<Awaited> AwaitedFrom(SpecialtyDef def, IEnumerable<SpecialtyEntry> entries)
    {
        var list = entries.ToList();
        var result = new List<Awaited>();
        DateOnly? Date(Dictionary<string, JsonElement> v, string? key) => key is not null && Text(v, key) is { } s ? DateOnly.ParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture) : null;
        foreach (var a in def.Awaiting)
        {
            DateOnly? sent = null, due = null;
            foreach (var e in list)
            {
                if (Date(e.Values, a.SentKey) is { } s) (sent, due) = (s, Date(e.Values, a.DueKey));
                else if (sent is not null && Date(e.Values, a.DueKey) is { } changed) due = changed;
                if (sent is { } at && Date(e.Values, a.ReceivedKey) is { } back && back >= at) (sent, due) = (null, null);
            }
            if (sent is { } open) result.Add(new(a.Label, open, due));
        }
        return result;
    }
}
