using System.Text.RegularExpressions;

namespace Clinic.Api.Services.Assistant;

/// <summary>What the record itself says for each section; used as is for the sections a conversation must not influence.</summary>
public sealed record RecordSections(string Summary, string Subjective, string Objective, string Assessment, string Plan);

/// <summary>
/// Checks a drafted note against the conversation before the doctor sees it (rules, not AI): statements nobody made are
/// left out and listed, repeated items are merged, statements the model missed are added from the word list, and Objective,
/// Assessment and Plan are taken from the record so nothing the patient said can become a finding, a diagnosis or a plan.
/// </summary>
public static partial class ScribeReview
{
    private const int MaxItems = 10;

    public static AssistantDraft Apply(AssistantDraft d, SpokenFacts said, string documented, RecordSections record)
    {
        var known = SpokenFacts.Record.From(documented);
        var left = new List<string>();

        // Patient-reported: only the conversation counts, not the record.
        var items = new List<(string Text, int At)>();
        foreach (var item in d.PatientReported.SelectMany(Split).Select(Tidy).Where(Usable))
            if (said.Source(item, SpokenFacts.Record.None) is >= 0 and var at) items.Add((item, at));
            else left.Add(item);
        // A clause the model cut into single words ("2 days", "face", "broken") is put back together below.
        items.RemoveAll(x => SpokenFacts.Signature(x.Text) is { Count: 1 } one && said.Clauses.Any(c => c.Facts.Count >= 3 && one.IsSubsetOf(c.Facts)));
        items = Merge(items);

        // Complete it: a clause whose facts are missing is added (Arabic as its key points, English as spoken).
        var missed = new SortedSet<int>();
        for (var i = 0; i < said.Clauses.Count; i++)
        {
            var c = said.Clauses[i];
            if (c.Unclear) missed.Add(c.Line);
            var covered = items.SelectMany(x => SpokenFacts.FactsOf(x.Text)).ToHashSet();
            if (c.Facts.Any(f => !SpokenFacts.IsDetail(f)) && !c.Facts.IsSubsetOf(covered))
            {
                var text = c.Gloss.Length > 0 && (SpokenFacts.HasArabic(c.Text) || !c.Facts.IsSubsetOf(SpokenFacts.FactsOf(c.Text))) ? c.Gloss : Clip(Tidy(c.Text), 200);
                var merged = Merge([.. items, (text, i)]);
                if (merged.Count <= MaxItems) items = merged; else missed.Add(c.Line);
            }
            else if (c.Facts.All(SpokenFacts.IsDetail) && (c.Facts.Count == 0 || !c.Facts.IsSubsetOf(covered)) && c.Text.Split(' ').Length >= 3 && !c.Text.Contains('[')
                     && !items.Any(x => SpokenFacts.Signature(c.Text) is { Count: > 0 } s && s.IsSubsetOf(SpokenFacts.Signature(x.Text))))
                missed.Add(c.Line);
        }

        string Keep(string text, string fallback, bool complete)
        {
            var before = left.Count;
            var kept = new List<string>();
            foreach (var s in Split(text).Select(Tidy).Where(Usable))
                if (said.Source(s, known, subjective: !complete) >= 0) { if (!kept.Contains(s)) kept.Add(s); }
                else left.Add(s);
            var note = string.Join(" ", kept.Select(s => s[^1] is '.' or '!' or '?' ? s : s + "."));
            // A summary that lost a sentence starts again from the record, so it never misses the complaint.
            return kept.Count == 0 ? fallback : complete && left.Count > before ? $"{fallback} {note}" : note;
        }
        var reported = items.OrderBy(x => x.At).Select(x => x.Text).ToArray();
        var summary = Keep(WithoutSex(d.Summary), record.Summary, complete: true);
        var subjective = Keep(WithoutSex(d.Subjective), (record.Subjective + (reported.Length > 0 ? $" The patient reports: {string.Join("; ", reported.Select(r => r.TrimEnd('.')))}." : "")).Trim(), complete: false);

        return d with
        {
            Summary = Clip(summary, 800), Subjective = Clip(subjective, 800), Objective = record.Objective, Assessment = record.Assessment, Plan = record.Plan,
            PatientReported = reported,
            LeftOut = [.. left.Distinct(StringComparer.OrdinalIgnoreCase).Select(s => Clip(s, 200)).Take(8)],
            NotCaptured = [.. missed],
        };
    }

    /// <summary>Drops an item whose whole content another item already has (the fuller one stays).</summary>
    private static List<(string Text, int At)> Merge(List<(string Text, int At)> items)
    {
        var kept = new List<(string Text, int At, HashSet<string> Content)>();
        foreach (var (text, at) in items)
        {
            var content = SpokenFacts.Signature(text);
            if (kept.Any(k => Repeats(content, text, k.Content))) continue;
            kept.RemoveAll(k => Repeats(k.Content, k.Text, content));
            kept.Add((text, at, content));
        }
        return [.. kept.Select(k => (k.Text, k.At))];
    }

    /// <summary>Same facts and at most one other new word.</summary>
    private static bool Repeats(HashSet<string> content, string text, HashSet<string> fuller)
    {
        var facts = SpokenFacts.FactsOf(text);
        return facts.IsSubsetOf(fuller) && content.Count(x => !fuller.Contains(x)) <= (facts.Count > 0 ? 1 : 0);
    }

    private static IEnumerable<string> Split(string text) => SentenceEnd().Split(text);
    private static string Tidy(string s) => SpeakerLabel().Replace(s.Trim(), "").Trim(' ', '-', '•', ',', ';');

    /// <summary>Untranslated Arabic (the model copied the conversation) and removed identifiers are not note text.</summary>
    private static bool Usable(string s) => s.Any(char.IsLetter) && !SpokenFacts.HasArabic(s) && !s.Contains("[name]") && !s.Contains("[number]");

    /// <summary>The record has no sex field and the model guesses it: "28-year-old female" → "28-year-old patient".</summary>
    private static string WithoutSex(string s) => SexWord().Replace(s, m => m.Groups[1].Value + "patient");

    private static string Clip(string s, int max) => s.Length > max ? s[..max] : s;

    [GeneratedRegex(@"(?<=[.!?;])\s+|\n+")]
    private static partial Regex SentenceEnd();

    [GeneratedRegex(@"^(?:patient|the patient|subjective|symptoms?|onset|triggers?|severity|concerns?|requests?|medicines?(?: taken)?|duration)\s*:\s*", RegexOptions.IgnoreCase)]
    private static partial Regex SpeakerLabel();

    [GeneratedRegex(@"(\b(?:a|an|the|year-old|years old|adult)\s+)(?:female|male|woman|man|girl|boy|lady)\b(?:\s+patient\b)?", RegexOptions.IgnoreCase)]
    private static partial Regex SexWord();
}
