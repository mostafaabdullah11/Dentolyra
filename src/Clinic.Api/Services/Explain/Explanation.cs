using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Clinic.Api.Endpoints;
using Clinic.Api.Services.Assistant;
using Clinic.Api.Services.Records;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services.Explain;

/// <summary>A documented entry the dentist can explain to the patient.</summary>
/// <param name="Key">The same entry keeps its key while it is true, so a change of the record is noticed before approval.</param>
/// <param name="Kind">found (on the chart now), noted (at the last visit), planned, proposed (patient has not decided), done.</param>
public sealed record ExplainFact(string Key, string Kind, string Text, string Term, int? Tooth, DateOnly? Date, string Source, string Link)
{
    /// <summary>The record disagrees about this tooth; the dentist must sort that out first.</summary>
    public string? Conflict { get; init; }
    public PlainLanguage.Term? Plain { get; init; }
}

/// <summary>One entry in words for the patient: what the record says about them, and what the term means for everyone.</summary>
public sealed record ExplainedItem(string Kind, string You, string? General);

/// <summary>
/// Writes an explanation for the patient from selected documented entries. The wording always exists without AI (fixed
/// texts in <see cref="PlainLanguage"/>). In English the local model may word the lines
/// about the patient; each is kept only when it adds nothing to the fixed text, otherwise the fixed text stays. Arabic is never worded by the local model: the evaluation
/// showed its Arabic is not reliable.
/// </summary>
public static partial class Explanation
{
    // ---------- What can be explained ----------

    public static async Task<List<ExplainFact>?> FactsAsync(ClinicDbContext db, Guid patientId, Guid viewerUserId, ClinicTime time, CancellationToken ct)
    {
        var set = await PatientEvidence.BuildAsync(db, patientId, viewerUserId, time, ct);
        if (set is null) return null;
        var proposed = await db.TreatmentPlans.AsNoTracking().Include(p => p.Options).ThenInclude(o => o.Items)
            .Where(p => p.PatientId == patientId && p.Status == PlanStatus.Presented).AsSplitQuery().ToListAsync(ct);
        DateOnly Day(DateTimeOffset at) => DateOnly.ParseExact(time.Date(at), "yyyy-MM-dd", CultureInfo.InvariantCulture);
        var options = proposed.OrderBy(p => p.PresentedAt).SelectMany(p => p.Options.OrderBy(o => o.SortOrder).SelectMany(o => o.Items.OrderBy(i => i.Phase).ThenBy(i => i.SortOrder)
            .Select(i => new ExplainFact($"proposed:{p.Id:N}:{i.Id:N}", "proposed", $"{i.Procedure}{(i.Tooth is { } t ? $" (tooth {t})" : "")}, option “{o.Title}”", i.Procedure, i.Tooth,
                p.PresentedAt is { } at ? Day(at) : null, $"Treatment plan “{p.Title}”", $"/doctor/plans/{p.Id}"))));
        return Facts(set, options, Day);
    }

    /// <summary>Only signed entries and plans shown to the patient or accepted; never a draft.</summary>
    public static List<ExplainFact> Facts(PatientEvidence.Set set, IEnumerable<ExplainFact> proposed, Func<DateTimeOffset, DateOnly> day)
    {
        var all = set.Items.Where(e => !e.Draft && e.Term.Length > 0 && e.Term != "Other").ToList();
        ExplainFact Make(string kind, Evidence e, string key, string text) =>
            new(key, kind, text, e.Term, e.Teeth.Length == 1 ? e.Teeth[0] : null, e.At is { } at ? day(at) : null, e.Source, e.Link);
        static string After(string s) => s[(s.IndexOf(':') + 1)..].Trim();

        var chart = all.Where(e => e.Topic == Topics.Finding && e.Text.StartsWith("Chart now", StringComparison.Ordinal)).ToList();
        var found = chart.Where(e => e.Kind == EvidenceKind.Current).Select(e => Make("found", e, $"found:{e.Term}:{e.Teeth[0]}", $"{After(e.Text)} (tooth {e.Teeth[0]})"));
        var planned = all.Where(e => e.Topic == Topics.Planned).Select(e => Make("planned", e, $"planned:{e.Term}:{string.Join(",", e.Teeth)}", After(e.Text)))
            .Concat(chart.Where(e => e.Kind == EvidenceKind.Planned).Select(e => Make("planned", e, $"planned:{e.Term}:{e.Teeth[0]}", $"{After(e.Text)} (tooth {e.Teeth[0]})")));
        var last = set.LastVisitAt;
        var noted = all.Where(e => e.Topic == Topics.Finding && e.Kind == EvidenceKind.Past && e.At == last && e.Term != "Preventive review")
            .Select(e => Make("noted", e, $"noted:{e.Term}:{string.Join(",", e.Teeth)}:{e.VisitId:N}", $"{e.Term}{(e.Teeth.Length == 1 ? $" (tooth {e.Teeth[0]})" : "")}"));
        var done = all.Where(e => e.Topic == Topics.Done).OrderByDescending(e => e.At).Take(12).Select(e => Make("done", e, $"done:{e.Term}:{string.Join(",", e.Teeth)}:{e.VisitId:N}", After(e.Text)));

        var conflicts = set.Items.Where(e => e.Kind == EvidenceKind.Conflict && e.Teeth.Length > 0).ToList();
        return
        [
            .. found.Concat(planned).Concat(proposed).Concat(noted).Concat(done)
                .Select(f => f with
                {
                    Plain = f.Key.StartsWith("found:", StringComparison.Ordinal) || PlainLanguage.ForCondition(f.Term) is not null ? PlainLanguage.ForCondition(f.Term) : PlainLanguage.Find(f.Term),
                    Conflict = f.Tooth is { } t && f.Kind != "done" ? conflicts.FirstOrDefault(c => c.Teeth.Contains(t))?.Text : null,
                })
                // The same thing charted, assessed and planned twice is explained once.
                .GroupBy(f => (Kind: f.Kind switch { "noted" => "found", "proposed" => f.Key, _ => f.Kind }, What: f.Plain?.Key ?? f.Term.ToLowerInvariant(), f.Tooth, When: f.Kind == "done" ? f.Date : null))
                .Select(g => g.First()),
        ];
    }

    // ---------- The fixed wording ----------

    private const string Fsi = "\u2068", Pdi = "\u2069";

    public static ExplainedItem Standard(ExplainFact f, string language) => language == "ar" ? Arabic(f) : English(f);

    private static ExplainedItem English(ExplainFact f)
    {
        var what = f.Plain?.En ?? $"“{f.Term}”";
        var where = f.Tooth is { } t ? $"{f.Plain?.OnEn ?? " on "}your {PlainLanguage.ToothEn(t)}" : "";
        var when = f.Date is { } d ? $"On {PlainLanguage.DateEn(d)}" : "At an earlier visit";
        var unknownTooth = NoTooth(f) ? " Your record does not say which tooth." : "";
        var you = f.Kind switch
        {
            "planned" => $"Your treatment plan includes {what}{where}. This has not been done yet.",
            "proposed" => $"One option your dentist has shown you includes {what}{where}. You have not decided yet.",
            "done" => $"{when} you had {what}{where}.",
            "noted" => $"{when} your dentist noted {what}{where}.",
            _ => $"Your record shows {what}{where}.",
        };
        return new(f.Kind, you + unknownTooth, f.Plain?.AboutEn);
    }

    private static ExplainedItem Arabic(ExplainFact f)
    {
        var what = f.Plain?.Ar ?? $"{Fsi}“{f.Term}”{Pdi}";
        var where = f.Tooth is { } t ? $"{f.Plain?.OnAr ?? " في "}{PlainLanguage.ToothAr(t)}".Replace("لـ ال", "لل") : "";
        var when = f.Date is { } d ? $"يوم {PlainLanguage.DateAr(d)}" : "في زيارة سابقة";
        var unknownTooth = NoTooth(f) ? " رقم السنة مش مكتوب في ملفك." : "";
        var you = f.Kind switch
        {
            "planned" => $"في خطة علاجك: {what}{where}. الخطوة دي لسه ما اتعملتش.",
            "proposed" => $"من الاختيارات المعروضة عليك: {what}{where}. القرار لسه ما اتاخدش.",
            "done" => $"اتعمل ليك {when}: {what}{where}.",
            "noted" => $"اتسجّل في الكشف {when}: {what}{where}.",
            _ => $"مكتوب في ملفك: {what}{where}.",
        };
        return new(f.Kind, you + unknownTooth, f.Plain?.AboutAr);
    }

    private static bool NoTooth(ExplainFact f) => f.Tooth is null && f.Plain is { Tooth: true };

    private static readonly (string Kinds, string En, string Ar)[] Sections =
    [
        ("found noted", "What your dentist found", "اللي ظهر في الكشف"), ("planned", "What is planned", "العلاج المخطط"),
        ("proposed", "Options for you to decide on", "اختيارات محتاجة قرارك"), ("done", "What has been done", "اللي اتعمل"),
    ];

    /// <summary>The whole text for the patient: their own entries, general information marked as general, and what is not covered.</summary>
    public static string Compose(IReadOnlyList<ExplainedItem> items, string language)
    {
        var ar = language == "ar";
        var sb = new StringBuilder();
        foreach (var (kinds, en, arabic) in Sections)
        {
            var own = items.Where(i => kinds.Split(' ').Contains(i.Kind)).ToList();
            if (own.Count == 0) continue;
            sb.Append(ar ? arabic : en).Append('\n');
            foreach (var i in own)
            {
                sb.Append("• ").Append(i.You).Append('\n');
                if (i.General is { } g) sb.Append(ar ? "  معلومة عامة: " : "  In general: ").Append(g).Append('\n');
            }
            sb.Append('\n');
        }
        var treatment = items.Any(i => i.Kind is "planned" or "proposed");
        sb.Append(ar
            ? $"مهم\nالمعلومات العامة واحدة لكل الناس، ومش نصيحة خاصة بحالتك. قرارات علاجك بتتاخد معاك ومع الدكتور المعالج.{(treatment ? " الكلام ده مش شامل التكلفة ولا المخاطر ولا البدائل ولا عدد الزيارات، والعيادة هتوضّحهم ليك." : "")}"
            : $"Please note\nThe general information is the same for everyone and is not advice for your own case. Decisions about your treatment are made by you and your dentist.{(treatment ? " This text does not cover costs, risks, alternatives or the number of visits. Please ask your dentist about them." : "")}");
        return sb.ToString();
    }

    /// <summary>What the dentist should know about this draft: gaps that the text states or leaves open.</summary>
    public static List<string> Gaps(IReadOnlyList<ExplainFact> facts)
    {
        var gaps = new List<string>();
        foreach (var f in facts.Where(f => f.Plain is null)) gaps.Add($"There is no standard explanation for “{f.Term}”. Add your own words, or leave this entry out.");
        foreach (var f in facts.Where(NoTooth)) gaps.Add($"The record does not say which tooth “{f.Term}” is for; the text says so.");
        if (facts.Any(f => f.Kind is "planned" or "proposed")) gaps.Add("Costs, risks, alternatives and the number of visits are not in the text. Explain them yourself.");
        return gaps;
    }

    // ---------- Wording by the model (English only) ----------

    public const string SystemPrompt = """
        You write to a dental patient in warm, simple English (reading age 10). You get numbered notes: status | what | where.
        Write ONE line for each note, in the same order: 1 or 2 short, natural sentences spoken to the patient ("you", "your").
        Examples:
        found | a stain | your upper left front tooth (tooth 21)  ->  "There is a stain on your upper left front tooth (tooth 21)."
        noted on 5 May 2026 | dry lips  ->  "When we saw you on 5 May 2026, we noted that you have dry lips."
        planned, not done yet | polishing | your upper left front tooth (tooth 21)  ->  "Polishing is planned for your upper left front tooth (tooth 21). It has not been done yet."
        option, patient has not decided | a night guard  ->  "One of your options is a night guard. You have not decided yet."
        done on 5 May 2026 | polishing | your upper left front tooth (tooth 21)  ->  "On 5 May 2026 you had polishing on your upper left front tooth (tooth 21)."
        Rules:
        - Always keep the tooth number in brackets, the date and the name of the finding or treatment.
        - Planned is not done: always say that it has not been done yet.
        - Add nothing: no advice, no reason, no promise, no risk, no cost, no medicine, no other treatment.
        Reply with ONE JSON object: {"lines":["...","..."]}
        """;

    public static OutputFormat Format(int count) => new("explanation", $$"""
        root ::= "{" ws "\"lines\":" ws "[" ws {{string.Join(" \",\" ws ", Enumerable.Repeat("str", count))}} "]" ws "}"
        str ::= "\"" ( [^"\\\x7F\x00-\x1F] | "\\" ["\\/bfnrt] ){0,260} "\"" ws
        ws ::= ([ \t\n] ws)?
        """,
        """{"type":"object","additionalProperties":false,"required":["lines"],"properties":{"lines":{"type":"array","minItems":COUNT,"maxItems":COUNT,"items":{"type":"string"}}}}""".Replace("COUNT", count.ToString(CultureInfo.InvariantCulture)),
        Math.Min(900, 40 + 75 * count));

    /// <summary>Only what the patient is told anyway: no name, age or any other part of the record.</summary>
    public static string Prompt(IReadOnlyList<ExplainFact> facts, IReadOnlyList<string> names)
    {
        var sb = new StringBuilder("NOTES:\n");
        for (var i = 0; i < facts.Count; i++)
        {
            var f = facts[i];
            var date = f.Date is { } d ? $" on {PlainLanguage.DateEn(d)}" : " at an earlier visit";
            var status = f.Kind switch { "planned" => "planned, not done yet", "proposed" => "option, patient has not decided", "done" => $"done{date}", "noted" => $"noted{date}", _ => "found" };
            // A term without a fixed text is free text of the clinic, so it is stripped of identifiers.
            sb.AppendLine($"{i + 1}. {status} | {f.Plain?.En ?? $"“{PromptPrivacy.Redact(f.Term, names)}”"}{(f.Tooth is { } t ? $" | your {PlainLanguage.ToothEn(t)}" : "")}");
        }
        return sb.ToString();
    }

    public static List<string>? Parse(string raw)
    {
        var (a, b) = (raw.IndexOf('{'), raw.LastIndexOf('}'));
        if (a < 0 || b <= a) return null;
        try
        {
            using var doc = JsonDocument.Parse(raw[a..(b + 1)]);
            return doc.RootElement.TryGetProperty("lines", out var l) && l.ValueKind == JsonValueKind.Array ? [.. l.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString()!.Trim() : "")] : null;
        }
        catch (JsonException) { return null; }
    }

    /// <summary>
    /// The model's lines about the patient that say nothing beyond the fixed text; every other line keeps the fixed text.
    /// The general information always stays as written in <see cref="PlainLanguage"/>.
    /// </summary>
    public static (List<ExplainedItem> Items, int Reworded) Merge(IReadOnlyList<ExplainedItem> standard, IReadOnlyList<string> drafted)
    {
        var items = standard.Select((s, i) => i < drafted.Count && drafted[i] != s.You
            // "a missing tooth: your …" names the tooth itself; the model turns it into something "on" the tooth.
            && !s.You.Contains(": your ", StringComparison.Ordinal) && SameMeaning(drafted[i], s.You, s.Kind) ? s with { You = drafted[i] } : s).ToList();
        return (items, items.Where((x, i) => x != standard[i]).Count());
    }

    /// <summary>Joining words that carry no claim of their own.</summary>
    private static readonly HashSet<string> Everyday = [.. """
        a an the this that these those it its is are was were be been being has have had having do does did you your yours we our us they them their he she
        and or also as of on in at to for with by from into which who where when there here so but while then yet still now currently already can may
        dentist doctor clinic tooth teeth mouth record records shows show shown says noted found seen listed written means mean meaning called known word term
        part place side one two both called simply just like about what how plan plans planned include includes included we done
        """.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)];

    [GeneratedRegex(@"[\p{L}][\p{L}'’]*")]
    private static partial Regex Word();
    [GeneratedRegex(@"\d+")]
    private static partial Regex Number();
    [GeneratedRegex(@"\b(?:no|not|none|never|without|nothing|isn't|hasn't|haven't|doesn't|don't|won't|can't|cannot)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Negative();
    [GeneratedRegex(@"\b(?:plan|plans|planned|will|going to|option|options|yet|scheduled|future|later)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Future();
    [GeneratedRegex(@"\b(?:you had|was (?:done|placed|removed|performed|completed)|were (?:done|placed|removed)|has been (?:done|placed|removed|performed|completed|treated)|you (?:got|received))\b", RegexOptions.IgnoreCase)]
    private static partial Regex Done();
    [GeneratedRegex(@"\b(?:must|should|need|needs|needed|recommend\w*|advise\w*|best|safe\w*|risk\w*|cost\w*|price\w*|free|cheap|guarantee\w*|succe\w+|cure\w*|painless|always|medicine|antibiotic\w*|painkiller\w*)\b|[%$€£]", RegexOptions.IgnoreCase)]
    private static partial Regex Claim();

    /// <summary>Same numbers, no new words of substance, no new claim, the same "done" or "not done".</summary>
    public static bool SameMeaning(string text, string source, string kind)
    {
        if (text.Length is < 12 or > 300 || text.Contains('[') || SpokenFacts.HasArabic(text)) return false;
        if (Claim().Matches(text).Any(m => !source.Contains(m.Value, StringComparison.OrdinalIgnoreCase))) return false;
        static string[] Words(string s) => [.. Word().Matches(s.ToLowerInvariant().Replace('’', '\'')).Select(m => m.Value.EndsWith("'s", StringComparison.Ordinal) ? m.Value[..^2] : m.Value)];
        var known = Words(source).Select(RecordQuestion.Stem).ToHashSet();
        if (Words(text).Any(w => !Everyday.Contains(w) && !Negative().IsMatch(w) && !known.Contains(RecordQuestion.Stem(w)))) return false;
        var numbers = Number().Matches(text).Select(m => m.Value).ToHashSet();
        var expected = Number().Matches(source).Select(m => m.Value).ToHashSet();
        if (!numbers.SetEquals(expected)) return false; // the tooth and the date must be there, and nothing else
        if (Negative().IsMatch(text) != Negative().IsMatch(source)) return false;
        // Dropping most of it (the name of the finding, "cleaned and closed") changes what is said.
        var content = Words(source).Where(w => !Everyday.Contains(w) && w.Length > 3).Select(RecordQuestion.Stem).ToHashSet();
        var said = Words(text).Select(RecordQuestion.Stem).ToHashSet();
        if (content.Count > 0 && content.Count(said.Contains) < Math.Ceiling(content.Count * 0.7)) return false;
        return kind switch
        {
            "planned" or "proposed" => Future().IsMatch(text) && !Done().IsMatch(text),
            _ => Future().IsMatch(text) == Future().IsMatch(source),
        };
    }
}
