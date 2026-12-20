using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Clinic.Api.Services.Assistant;
using Clinic.Domain;

namespace Clinic.Api.Services.Records;

/// <summary>One checked sentence with the numbers of the facts that support it.</summary>
public sealed record AnswerSentence(string Text, int[] Sources);

/// <summary>
/// Lets the language model word an answer from the selected facts only, then checks every sentence against them (rules, not
/// AI). A sentence is kept only when each part of it is found in a single fact; its source numbers come from that check,
/// not from the model, so a citation always points to the entry that says it. Whatever fails is dropped, never repaired.
/// </summary>
public static partial class RecordAnswer
{
    public const string SystemPrompt = """
        You answer a dentist's question about one patient. Use ONLY the numbered record entries given.
        Rules:
        - "entries": the numbers of the entries that answer the question. Empty list if none does.
        - "answer": 1 to 4 short English sentences that answer the question directly, reusing the words, dates and tooth numbers of the entries.
          One fact per sentence, always a full sentence (never only "Yes", "No" or a single word). No source numbers, no advice, no explanation, no conclusion of your own.
        - Never add a diagnosis, medicine, procedure, date or number that is not in the entries.
        - Planned work has NOT been done. Say "planned" for it.
        - If the entries do not answer the question: empty "entries" and empty "answer".
        Reply with ONE JSON object: {"entries":[...],"answer":["..."]}
        """;

    public static readonly OutputFormat Format = new("record_answer",
        """
        root ::= "{" ws "\"entries\":" ws nums "," ws "\"answer\":" ws strs ws "}"
        nums ::= "[" ws ( num more9 )? ws "]"
        more9 ::= ( "," ws num more8 )?
        more8 ::= ( "," ws num more7 )?
        more7 ::= ( "," ws num more6 )?
        more6 ::= ( "," ws num more5 )?
        more5 ::= ( "," ws num more4 )?
        more4 ::= ( "," ws num more3 )?
        more3 ::= ( "," ws num more2 )?
        more2 ::= ( "," ws num )?
        num ::= [1-9] [0-9]?
        strs ::= "[" ws ( str ( "," ws str ( "," ws str ( "," ws str )? )? )? )? ws "]"
        str ::= "\"" ( [^"\\\x7F\x00-\x1F] | "\\" ["\\/bfnrt] ){0,220} "\"" ws
        ws ::= ([ \t\n] ws)?
        """,
        """{"type":"object","additionalProperties":false,"required":["entries","answer"],"properties":{"entries":{"type":"array","items":{"type":"integer"}},"answer":{"type":"array","items":{"type":"string"}}}}""",
        350);

    public sealed record Draft(int[] Entries, string[] Sentences);

    public static string Prompt(string question, IReadOnlyList<Evidence> facts, IReadOnlyList<string> names)
    {
        var sb = new StringBuilder("RECORD ENTRIES:\n");
        for (var i = 0; i < facts.Count; i++)
        {
            var status = facts[i].Kind switch { EvidenceKind.Current => "current", EvidenceKind.Planned => "planned, not done", EvidenceKind.Past => "past", EvidenceKind.Missing => "not documented", _ => "conflict" };
            // Dates are facts of the record here, so they go beside the text; the text itself is stripped of identifiers.
            sb.AppendLine($"{i + 1}. [{status}{(facts[i].Date is { } d ? $", {d}" : "")}] {Redact(facts[i].Text, names)}");
        }
        sb.AppendLine().AppendLine($"QUESTION: {Redact(question, names)}");
        return sb.ToString();
    }

    private static string Redact(string text, IReadOnlyList<string> names) => PromptPrivacy.Redact(text, names);

    public static Draft? Parse(string raw)
    {
        var (a, b) = (raw.IndexOf('{'), raw.LastIndexOf('}'));
        if (a < 0 || b <= a) return null;
        try
        {
            using var doc = JsonDocument.Parse(raw[a..(b + 1)]);
            var entries = doc.RootElement.TryGetProperty("entries", out var e) && e.ValueKind == JsonValueKind.Array
                ? e.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Number && x.TryGetInt32(out _)).Select(x => x.GetInt32()).Distinct().ToArray() : [];
            var answer = doc.RootElement.TryGetProperty("answer", out var s) && s.ValueKind == JsonValueKind.Array
                ? s.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!.Trim()).Where(x => x.Length is > 0 and <= 400).Take(6).ToArray() : [];
            return new(entries, answer);
        }
        catch (JsonException) { return null; }
    }

    /// <summary>The sentences the facts support, or an empty list when the answer is not good enough to show.</summary>
    public static List<AnswerSentence> Check(IEnumerable<string> sentences, IReadOnlyList<Evidence> facts)
    {
        var kept = new List<AnswerSentence>();
        foreach (var s in sentences.SelectMany(x => SentenceEnd().Split(x)).Select(x => Capital(YesNo().Replace(x.Trim(), ""))).Where(x => x.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length >= 3))
            if (Sources(s, facts) is { Length: > 0 } sources && !kept.Any(k => Repeats(s, sources, k)))
                kept.Add(new(s.EndsWith('.') || s.EndsWith('!') ? s : s + ".", sources));
        // An answer about allergies or medicines that leaves one out is more dangerous than no answer.
        var told = kept.SelectMany(k => k.Sources).ToHashSet();
        var critical = facts.Select((f, i) => (f, n: i + 1)).Where(x => x.f.Kind == EvidenceKind.Conflict || (x.f.Kind == EvidenceKind.Current && x.f.Topic is Topics.Allergy or Topics.Medicine && x.f.Kind == EvidenceKind.Current));
        return critical.Any(x => !told.Contains(x.n)) ? [] : kept;
    }

    private static string Capital(string s) => s.Length > 0 ? char.ToUpperInvariant(s[0]) + s[1..] : s;

    /// <summary>Says nothing that the earlier sentence did not say about the same entries.</summary>
    private static bool Repeats(string s, int[] sources, AnswerSentence earlier)
    {
        var (a, b) = (Bag.Of(s), Bag.Of(earlier.Text));
        return sources.All(earlier.Sources.Contains) && a.Words.All(b.Has) && a.Numbers.IsSubsetOf(b.Numbers);
    }

    private static readonly HashSet<string> Plain = [.. """
        a an the this that these those it its he she they his her their him them patient patients patient's and or also as at by for from in into of on to with within
        is are was were be been being has have had having does did do currently current now today already yet still so far record records recorded documented document documentation
        according entry entries listed lists shows show noted note notes states stated says reported reports include includes including included following
        visit visits visited seen came attended appointment time date dated day month year last latest previous previously earlier first then later after before since during when where which who
        tooth teeth number numbers one two three four five six both each all only total there were treatment treatments treated procedure procedures work
        performed completed done carried out underwent received given made placed had plan plans planned scheduled pending waiting open remaining needs need to be medical history condition conditions medicine medicines medication medications
        takes taking take taken using uses use prescribed prescription known allergic allergy allergies suffers diagnosed diagnosis assessment assessed finding findings found complaint complained complaining presented present
        for has-been any other another while but however well under very who's doctor dentist dr not no none never
        """.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)];

    [GeneratedRegex(@"(?<=[.!?])(?<!\b(?:Dr|Mr|Mrs|Ms|Prof)\.)\s+(?=\p{Lu})")]
    private static partial Regex SentenceEnd();
    [GeneratedRegex(@"\s*[;,]\s*|\s+(?:and|but|while|as well as|then|also)\s+|\s+-\s+", RegexOptions.IgnoreCase)]
    private static partial Regex ClauseEnd();
    /// <summary>"Yes, he takes warfarin" answers more than the entry says ("Is he allergic to latex?" — "Yes, …"), so only the fact stays.</summary>
    [GeneratedRegex(@"^(?:yes|no)\s*[,:.-]\s*", RegexOptions.IgnoreCase)]
    private static partial Regex YesNo();
    [GeneratedRegex(@"\d+(?:\.\d+)?")]
    private static partial Regex Number();
    [GeneratedRegex(@"[\p{L}][\p{L}'’]*")]
    private static partial Regex Word();
    [GeneratedRegex(@"\b(?:no|not|none|never|without|denies|denied|nothing|isn't|hasn't|doesn't)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Negative();
    [GeneratedRegex(@"\b(?:planned|plans?|pending|to be (?:done|performed|treated)|not (?:been |yet )?(?:done|performed|completed)|scheduled|needs?|waiting|proposed|booked|upcoming)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Intended();
    [GeneratedRegex(@"\b(?:was|were|had|previously|earlier|before|removed|stopped|past|until|no longer|on \d|in \d{4}|→|then|reported|came|complained|received|underwent|visited|performed|completed|done|treated|prescribed|referred|cancelled|missed|recorded|presented|declined|withdrawn|changed|added|started|found|showed|diagnosed|assessed|taken|placed|extracted|filled)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Earlier();

    private readonly record struct Tense(bool Negative, bool Intended, bool Earlier)
    {
        public bool Unknown => !Negative && !Intended && !Earlier;
        public static Tense Of(string s) => new(RecordAnswer.Negative().IsMatch(s), RecordAnswer.Intended().IsMatch(s), RecordAnswer.Earlier().IsMatch(s));
    }

    private static bool Agrees(Evidence f, Tense t)
    {
        var denies = Negative().IsMatch(f.Text) && !f.Text.StartsWith("Planned, not done", StringComparison.Ordinal) && !f.Text.StartsWith("Accepted plan, not done", StringComparison.Ordinal);
        return f.Kind switch
        {
            EvidenceKind.Planned => t.Intended,
            // What was recorded in the past needs past wording; a plan is never reported as done.
            EvidenceKind.Past => (t.Earlier || t.Intended || f.Topic is Topics.Finding or Topics.Exam or Topics.Perio or Topics.Image)
                && (f.Topic == Topics.Visit || t.Intended == f.Text.EndsWith(", planned", StringComparison.Ordinal)) && (t.Negative == denies || f.Topic is Topics.Visit or Topics.Note),
            EvidenceKind.Missing => t.Negative,
            EvidenceKind.Conflict => false,
            _ => t.Negative == denies && !t.Intended,
        };
    }

    /// <summary>The wording of the planned entries themselves.</summary>
    [GeneratedRegex(@"^\W*(?:is |are |it is |has )?not (?:yet |been )*(?:done|performed|completed)\W*$", RegexOptions.IgnoreCase)]
    private static partial Regex NotDone();
    [GeneratedRegex(@"planned then: [^;]*")]
    private static partial Regex PlannedThen();

    /// <summary>Numbers (1-based) of the facts that support the sentence; empty when any part of it has no support.</summary>
    public static int[] Sources(string sentence, IReadOnlyList<Evidence> facts)
    {
        if (sentence.Contains('[') || SpokenFacts.HasArabic(sentence)) return [];
        var indexed = facts.Select((f, i) => (Fact: f, Number: i + 1, All: Bag.Of($"{f.Text} {f.Date} {f.Source}"), Done: Bag.Of($"{PlannedThen().Replace(f.Text, " ")} {f.Date} {f.Source}"), Plan: Bag.Of($"{PlannedThen().Match(f.Text).Value} {f.Date} {f.Source}"))).ToList();

        // "… was performed and a crown was planned": each part has its own tense; a part without one takes it from its neighbour.
        var parts = ClauseEnd().Split(sentence).Select(p => (Bag: Bag.Of(p), Tense: Tense.Of(p))).ToList();
        for (var i = 1; i < parts.Count; i++) if (parts[i].Tense.Unknown) parts[i] = (parts[i].Bag, parts[i - 1].Tense);
        for (var i = parts.Count - 2; i >= 0; i--) if (parts[i].Tense.Unknown) parts[i] = (parts[i].Bag, parts[i + 1].Tense);
        // "… but no work has been done" names nothing that could be checked.
        if (ClauseEnd().Split(sentence).Any(p => Bag.Of(p) is { Words.Count: 0, Numbers.Count: 0 } && Negative().IsMatch(p) && !NotDone().IsMatch(p))) return [];
        parts = [.. parts.Where(p => p.Bag.Words.Count + p.Bag.Numbers.Count > 0)];
        if (parts.Count == 0) return [];

        bool Supports((Evidence Fact, int Number, Bag All, Bag Done, Bag Plan) x, Bag b, Tense t)
        {
            // One visit line holds what was done and what was only planned; a statement may use one or the other.
            var bag = x.Fact.Topic != Topics.Visit ? x.All : t.Intended ? x.Plan : x.Done;
            return Agrees(x.Fact, t) && b.Words.All(bag.Has) && b.Numbers.All(bag.Numbers.Contains);
        }

        // One entry that says all of it is the best source.
        var whole = indexed.FirstOrDefault(x => parts.All(p => Supports(x, p.Bag, p.Tense)));
        var sources = new SortedSet<int>();
        if (whole.Fact is not null) sources.Add(whole.Number);
        else
            for (var i = 0; i < parts.Count; i++)
            {
                var (c, tense) = parts[i];
                // "Teeth 36 and 46 were filled": a part that is only a number belongs to the words next to it.
                var options = c.Words.Count > 0 ? [c]
                    : new[] { i - 1, i + 1 }.Concat(Enumerable.Range(0, parts.Count)).Where(j => j >= 0 && j < parts.Count && j != i && parts[j].Bag.Words.Count > 0)
                        .Select(j => new Bag(parts[j].Bag.Words, c.Numbers)).DefaultIfEmpty(c).ToArray();
                var support = options.Select(o => indexed.Where(x => Supports(x, o, tense)).OrderByDescending(x => sources.Contains(x.Number)).FirstOrDefault()).FirstOrDefault(x => x.Fact is not null);
                if (support.Fact is null) return [];
                sources.Add(support.Number);
            }
        // Each tooth named must be the tooth of a fact that was used, whatever else the sentence says.
        var teeth = Number().Matches(sentence).Select(m => int.TryParse(m.Value, out var n) ? n : 0).Where(Fdi.IsValid).ToHashSet();
        if (sentence.Contains("tooth", StringComparison.OrdinalIgnoreCase) || sentence.Contains("teeth", StringComparison.OrdinalIgnoreCase))
            if (teeth.Any(t => !sources.Any(n => Bag.Of($"{facts[n - 1].Text} {facts[n - 1].Date}").Numbers.Contains(t.ToString())))) return [];
        return [.. sources];
    }

    /// <summary>The words and numbers of a text that carry meaning.</summary>
    private sealed record Bag(HashSet<string> Words, HashSet<string> Numbers)
    {
        public static Bag Of(string text) => new(
            [.. Word().Matches(text.ToLowerInvariant().Replace('’', '\'')).Select(m => m.Value.EndsWith("'s", StringComparison.Ordinal) ? m.Value[..^2] : m.Value).Where(w => w.Length > 1 && !Plain.Contains(w)).Select(Month)],
            [.. Number().Matches(text).Select(m => m.Value)]);

        public bool Has(string word)
        {
            var stem = RecordQuestion.Stem(word);
            return Words.Contains(word) || Words.Any(w => RecordQuestion.Stem(w) == stem || (stem.Length >= 5 && w.StartsWith(stem, StringComparison.Ordinal)) || Same(w, word));
        }

        /// <summary>The same act named as a verb and as a noun.</summary>
        private static bool Same(string a, string b) => Pairs.Any(p => p.Contains(a) && p.Contains(b));
        private static readonly HashSet<string>[] Pairs =
        [
            ["extraction", "extracted", "extractions"], ["filling", "filled", "fillings", "restoration", "restored"], ["decay", "caries", "cavity"], ["x-ray", "radiograph", "xray", "radiographs"], ["pain", "painful", "hurts"],
        ];

        private static string Month(string w) => Months.FirstOrDefault(m => m == w || m.Length > 3 && m == w) is { } full ? full[..3] : w;
        private static readonly string[] Months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    }
}
