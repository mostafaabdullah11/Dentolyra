using System.Text;
using System.Text.RegularExpressions;

namespace Clinic.Api.Services.Assistant;

/// <summary>
/// What the patient said, as comparable facts (rules, not AI). A fixed English/Arabic word list turns a sentence in either
/// language into the same facts — symptom, trigger, side, duration, medicine, each with its negation — so a drafted English
/// statement can be checked against an Egyptian Arabic conversation. Words outside the list are compared as words.
/// </summary>
public sealed partial class SpokenFacts
{
    /// <summary>One clause of the patient's speech. <paramref name="Line"/> counts the non-empty lines of the conversation from 1.</summary>
    public sealed record Clause(int Line, string Text, HashSet<string> Facts, string Gloss, bool Question, bool Hearsay, bool Request, bool Unclear);

    public IReadOnlyList<Clause> Clauses { get; }
    /// <summary>Times given for the complaint itself, not for a change, a medicine, a treatment or a disease.</summary>
    public IReadOnlyList<string> Onsets { get; }
    private readonly List<HashSet<string>> _windows = [], _wide = [], _contested;
    private readonly HashSet<string> _stems;
    private readonly HashSet<string> _numbers;

    public SpokenFacts(string conversation)
    {
        Clauses = Read(conversation);
        for (var i = 0; i < Clauses.Count; i++)
        {
            _windows.Add(Implied(Clauses.Skip(i).Take(3).SelectMany(c => c.Facts)));
            _wide.Add(Implied(Clauses.Skip(i).Take(5).SelectMany(c => c.Facts)));
        }
        var all = Clauses.SelectMany(c => c.Facts).ToHashSet();
        Onsets = [.. Clauses.Where(c => !c.Question && !c.Facts.Any(IsBackground)).SelectMany(c => c.Facts).Where(f => f.StartsWith("time:") && f[^1] is 'd' or 'w' or 'm' or 'y').Distinct()];
        _contested = new[] { [.. Onsets], new HashSet<string> { "side:left", "side:right" }, ["side:upper", "side:lower"], ["allergy", "no:allergy"], ["pain", "no:pain"] }
            .Where(c => c.Count > 1 && c.IsSubsetOf(all)).ToList();
        var text = string.Join("\n", Clauses.Select(c => c.Text + "\n" + c.Gloss));
        _stems = Stems(Simplify(text));
        _numbers = Numbers(Simplify(text));
    }

    /// <summary>English wording of every Arabic clause (and generic names of brands), for the prompt and the text checks.</summary>
    public string KeyPoints => string.Join("\n", Clauses.Where(c => c.Gloss.Length > 0).Select(c => c.Gloss));

    /// <summary>The conversation for the prompt: English as spoken, Arabic as its key points so the model need not translate.</summary>
    public string ForPrompt() => string.Join("\n", Clauses
        .Select(c => HasArabic(c.Text) ? c.Gloss : c.Text).Where(t => t.Length > 0).Select(t => $"- {t}"));

    /// <summary>The record's own facts and words, which the summary and subjective may also use.</summary>
    public sealed record Record(HashSet<string> Facts, HashSet<string> Stems, HashSet<string> Numbers)
    {
        /// <summary>What only the dentist observed; a sentence may not put it in the patient's mouth.</summary>
        public HashSet<string> Observed { get; init; } = [];
        public static readonly Record None = new([], [], []);
        public static Record From(string documented)
        {
            var facts = documented.Split('\n').SelectMany(l => Extract(l).Facts).ToHashSet();
            facts.UnionWith(Scribe.ToothSides(documented).Select(s => "side:" + s));
            var lines = documented.Split('\n');
            var observed = lines.Where(l => l.StartsWith("- Observed findings") || l.StartsWith("- Tooth chart")).SelectMany(l => Extract(l).Facts).Where(f => !f.StartsWith("side:")).ToHashSet();
            observed.ExceptWith(lines.Where(l => l.StartsWith("- Chief complaints") || l.StartsWith("- Reason for visit")).SelectMany(l => Extract(l).Facts));
            return new(Implied(facts), SpokenFacts.Stems(Simplify(documented)), SpokenFacts.Numbers(Simplify(documented))) { Observed = observed };
        }
    }

    /// <summary>
    /// Index of the clause that supports a drafted statement, or -1. All its facts must occur together (within three
    /// consecutive clauses; five for the summary and subjective), most of its other words and all of its numbers must have been said, and a diagnosis or treatment
    /// the patient only heard about or asked for must be worded that way. The summary and subjective may not infer a cause, settle
    /// a contradiction, attach
    /// a time to another symptom, or report the dentist's finding as the patient's words (never in the subjective).
    /// </summary>
    public int Source(string statement, Record record, bool subjective = false)
    {
        var e = Extract(statement);
        var facts = e.Facts.Where(f => !record.Facts.Contains(f)).ToList();
        var narrative = record != Record.None;
        var at = facts.Count == 0 ? 0 : (narrative ? _wide : _windows).FindIndex(w => facts.All(w.Contains));
        if (at < 0) return -1;
        var simple = Simplify(statement);
        if (Inference().Matches(simple).Any(m => !Clauses.Any(c => Simplify(c.Text).Contains(m.Value)))) return -1;
        if (narrative)
        {
            if (_contested.Any(c => c.Contains("pain") ? e.Facts.Contains("no:pain") : c.Overlaps(e.Facts))) return -1;
            // The time the patient gave belongs to the symptom they gave it for, not to another one in the record.
            if (facts.Any(f => f.StartsWith("time:")))
            {
                at = _wide.FindIndex(w => e.Facts.Where(f => !f.StartsWith("side:") && !IsDetail(f)).All(w.Contains));
                if (at < 0) return -1;
            }
            if ((subjective || Speech().IsMatch(simple)) && e.Facts.Any(f => record.Observed.Contains(f) && !_windows.Any(w => w.Contains(f)))) return -1;
        }
        var words = Stems(e.Rest);
        var total = e.Facts.Count() + words.Count;
        var numbers = Numbers(e.Rest);
        if (total == 0 && numbers.Count == 0) return -1;
        if (words.Count(w => !_stems.Contains(w) && !record.Stems.Contains(w)) > 0.4 * total) return -1;
        if (numbers.Any(n => !_numbers.Contains(n) && !record.Numbers.Contains(n))) return -1;
        foreach (var f in facts.Where(f => Attributable.Contains(f)))
        {
            var sources = Clauses.Where(c => Implied(c.Facts).Contains(f)).ToList();
            if (sources.Count > 0 && sources.All(c => c.Hearsay || c.Request) && !HearsayWords().IsMatch(simple) && !RequestWords().IsMatch(simple)) return -1;
        }
        return at;
    }

    /// <summary>Facts and other words of a statement; two statements with the same content repeat each other.</summary>
    public static HashSet<string> Signature(string statement)
    {
        var e = Extract(statement);
        return [.. e.Facts, .. Stems(e.Rest)];
    }

    public static HashSet<string> FactsOf(string statement) => [.. Extract(statement).Facts];

    public static bool HasArabic(string text) => text.Any(c => c is >= '\u0600' and <= '\u06FF');

    // ---- Reading the conversation -------------------------------------------------------------------------------------

    private static List<Clause> Read(string conversation)
    {
        var clauses = new List<Clause>();
        bool dentist = false, labelled = PatientLine().IsMatch(conversation) || DentistLine().IsMatch(conversation);
        HashSet<string> asked = [];
        var number = 0;
        foreach (var raw in conversation.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0))
        {
            number++;
            var line = raw;
            if (DentistLine().Match(line) is { Success: true } d) { dentist = true; line = line[d.Length..]; asked = []; }
            else if (PatientLine().Match(line) is { Success: true } p) { dentist = false; line = line[p.Length..]; }
            if (dentist)
            {
                // "Any swelling?" — "No." : the short answer takes its facts from the question.
                foreach (var q in Sentences().Split(line).Where(s => IsQuestion(s) && !Choice().IsMatch(Simplify(s)))) asked.UnionWith(Extract(q).Facts.Select(Bare));
                continue;
            }
            foreach (var text in ClauseBreaks().Split(line).Select(c => c.Trim(' ', '،', ',', ';', '-')).Where(c => c.Any(char.IsLetter)))
            {
                var question = IsQuestion(text);
                if (question && !labelled) continue; // without speaker labels a question is most likely the dentist's
                var simple = Simplify(text);
                var hits = new List<Hit>();
                var unclear = false;
                if (asked.Count > 0 && Answer().Match(simple) is { Success: true } a)
                {
                    var no = a.Groups["no"].Success;
                    // "Does the pain wake you?" — "No" does not deny the pain: only a question about one thing is turned round.
                    if (!no) hits.AddRange(asked.Select(f => new Hit(f, -1)));
                    else if (asked.Count == 1 && Polar(asked.First())) hits.Add(new Hit("no:" + asked.First(), -1));
                    else unclear = true;
                    asked = [];
                }
                hits.AddRange(Extract(text).Hits.Where(h => hits.All(x => x.Fact != h.Fact)));
                var hearsay = HearsayWords().IsMatch(simple);
                var request = question || RequestWords().IsMatch(simple);
                var arabic = HasArabic(text) || hits.Any(h => h.At < 0 || h.Fact.Contains("med:"));
                clauses.Add(new Clause(number, text, [.. hits.Select(h => h.Fact)], arabic ? Describe(hits, hearsay, request) : "", question, hearsay, request, unclear));
            }
        }
        return clauses;
    }

    private static bool IsQuestion(string s) => s.TrimEnd().EndsWith('?') || s.TrimEnd().EndsWith('؟');

    private static string Describe(List<Hit> hits, bool hearsay, bool request)
    {
        var parts = hits.OrderBy(h => h.At).Select(h => Label(h.Fact)).Distinct().ToList();
        if (parts.Count == 0) return "";
        var body = string.Join(", ", parts);
        var attributable = hits.Any(h => Attributable.Contains(h.Fact));
        return attributable && request ? $"Asks for: {body}" : attributable && hearsay ? $"Was told or thinks: {body}" : char.ToUpperInvariant(body[0]) + body[1..];
    }

    public static string Label(string fact)
    {
        if (fact.StartsWith("kin:")) return $"a relative: {Label(fact[4..])}";
        var negative = fact.StartsWith("no:");
        var bare = Bare(fact);
        if (bare.StartsWith("time:")) return TimeLabel(bare);
        if (bare.StartsWith("side:")) return bare[5..] switch { "left" or "right" => $"{bare[5..]} side", var jaw => jaw };
        var term = Terms.First(t => t.Fact == bare);
        return negative ? $"{(term.Adjective || term.Label.StartsWith("with ") ? "not" : "no")} {Article().Replace(term.Label, "")}" : term.Label;
    }

    private static string TimeLabel(string fact)
    {
        var count = fact[5..^1];
        var unit = fact[^1];
        if (count == "few") return unit switch { 'd' => "a few days", 'w' => "a few weeks", 'm' => "a few months", _ => "a few years" };
        var n = int.Parse(count);
        var (value, name) = unit switch
        {
            'd' when n % 365 == 0 => (n / 365, "year"),
            'd' when n % 30 == 0 => (n / 30, "month"),
            'd' when n % 7 == 0 => (n / 7, "week"),
            'd' => (n, "day"),
            'h' => (n, "hour"),
            'i' => (n, "minute"),
            _ => (n, "second"),
        };
        return $"{value} {name}{(value == 1 ? "" : "s")}";
    }

    private static string Bare(string fact) => fact.StartsWith("kin:") ? Bare(fact[4..]) : fact.StartsWith("no:") ? fact[3..] : fact;
    private static bool Polar(string fact) => Terms.FirstOrDefault(t => t.Fact == fact) is { Fixed: false };

    // ---- Extracting facts ---------------------------------------------------------------------------------------------

    private readonly record struct Hit(string Fact, int At);
    private sealed record Extraction(List<Hit> Hits, string Rest) { public IEnumerable<string> Facts => Hits.Select(h => h.Fact).Distinct(); }

    private static Extraction Extract(string text)
    {
        var full = Simplify(text);
        var rest = new StringBuilder(full);
        var hits = new List<Hit>();
        void Mask(Match m) { for (var i = m.Index; i < m.Index + m.Length; i++) rest[i] = ' '; }

        foreach (Match m in Duration().Matches(full))
        {
            if (Retracted().IsMatch(full[..m.Index])) { Mask(m); continue; } // "not a month, two weeks"
            var count = m.Groups[1].Value;
            var (factor, unit) = m.Groups[2].Value switch
            {
                "day" => (1, 'd'), "week" => (7, 'd'), "month" => (30, 'd'), "year" => (365, 'd'), "hour" => (1, 'h'), "minute" => (1, 'i'), _ => (1, 's'),
            };
            if (count == "few") hits.Add(new($"time:few{(factor == 7 ? 'w' : factor == 30 ? 'm' : factor == 365 ? 'y' : unit)}", m.Index));
            else if (int.TryParse(count, out var n) && n is > 0 and < 1000) hits.Add(new($"time:{n * factor}{unit}", m.Index));
            else continue;
            Mask(m);
        }
        foreach (var term in Terms)
            foreach (Match m in term.Pattern.Matches(rest.ToString()))
            {
                if (m.Length == 0) continue;
                hits.Add(new((!term.Fixed && Negated(full, m, term) ? "no:" : "") + term.Fact, m.Index));
                Mask(m);
            }
        foreach (var side in Scribe.SideWords(full)) hits.Add(new("side:" + side, Math.Max(0, full.IndexOf(side, StringComparison.Ordinal))));
        // "I took Augmentin, no, not Augmentin": taken back.
        foreach (var taken in hits.Where(h => h.Fact.StartsWith("med:") && hits.Any(x => x.Fact == "no:" + h.Fact)).Select(h => h.Fact).ToHashSet()) hits.RemoveAll(h => Bare(h.Fact) == taken);
        // "My sister has diabetes" is not about the patient.
        if (Relative().IsMatch(full)) hits = [.. hits.Select(h => h with { Fact = "kin:" + h.Fact })];
        return new(hits, SideNames().Replace(rest.ToString(), " "));
    }

    private static bool Negated(string full, Match m, Term term)
    {
        // "It does not hurt except with sweets" says that it hurts with sweets.
        if (Exception().IsMatch(full)) return false;
        // Arabic verbs carry the negation around them: مبيوجعنيش، مورمش.
        var start = full.LastIndexOf(' ', Math.Max(0, m.Index - 1)) + 1;
        var end = full.IndexOf(' ', m.Index + m.Length - 1);
        var token = full[start..(end < 0 ? full.Length : end)].Trim('.', '،', ',', '!');
        if (token.Length >= 5 && token[0] == 'م' && token[^1] == 'ش') return true;

        var before = full[..m.Index];
        if (Stop().Matches(before).LastOrDefault() is { } stop) before = before[(stop.Index + stop.Length)..];
        // A comma ends the negation unless it is a list ("no fever, swelling or pus").
        if (before.LastIndexOf(',') is >= 0 and var comma && !ListTail().IsMatch(full[(m.Index - before.Length + comma)..])) before = before[(comma + 1)..];
        var window = string.Join(' ', before.Split(' ', StringSplitOptions.RemoveEmptyEntries).TakeLast(4));
        if (!Negation().IsMatch(window)) return false;
        // "Not relieved by painkillers": the relief is denied, not the medicine.
        return !(term.Fact.StartsWith("med:") && Better.IsMatch(full));
    }

    private static HashSet<string> Implied(IEnumerable<string> facts)
    {
        var all = facts.ToHashSet();
        if (all.Overlaps(["med:amoxicillin", "med:augmentin", "med:metronidazole"])) all.Add("med:antibiotic");
        if (all.Overlaps(["med:ibuprofen", "med:paracetamol", "med:diclofenac", "med:aspirin"])) all.Add("med:painkiller");
        if (all.Contains("abscess")) all.Add("infection");
        if (all.Contains("wakes")) all.Add("night");
        if (all.Contains("cheek")) all.Add("face");
        if (all.Contains("fall")) all.Add("trauma");
        return all;
    }

    /// <summary>Lower case, unified Arabic spelling, and times as "3 day".</summary>
    private static string Simplify(string text)
    {
        var sb = new StringBuilder(text.Length);
        foreach (var c in Scribe.Normalize(text).ToLowerInvariant())
            switch (c)
            {
                case >= '\u064B' and <= '\u0652' or '\u0640': break;
                case 'أ' or 'إ' or 'آ' or 'ٱ': sb.Append('ا'); break;
                case 'ى' or 'ئ': sb.Append('ي'); break;
                case 'ؤ': sb.Append('و'); break;
                case 'ة': sb.Append('ه'); break;
                case '’' or '‘': sb.Append('\''); break;
                default: sb.Append(char.IsWhiteSpace(c) ? ' ' : c); break;
            }
        // "من ساعة ما" means "since", not an hour.
        var s = Greeting().Replace(Placeholder().Replace(sb.ToString(), " "), " ").Replace("من ساعه ما", "من وقت ما");
        // Arabic times → English units.
        s = Regex.Replace(s, @"(?<!\p{L})(?:ب|ل)?(يومين|اسبوعين|شهرين|سنتين|ساعتين|دقيقتين)(?!\p{L})", m => " 2 " + Unit(m.Groups[1].Value));
        s = Regex.Replace(s, @"(?<!\p{L})(?:ال)?(اسبوع|شهر|سنه)\s+(?:اللي\s+فاته?|الماضيه?)(?!\p{L})", m => " 1 " + Unit(m.Groups[1].Value));
        s = Regex.Replace(s, $@"(?<!\p{{L}})({string.Join('|', ArabicNumbers.Keys)})(?:ه|ت)?\s+({ArabicUnits})(?!\p{{L}})", m => $"{ArabicNumbers[m.Groups[1].Value]} {Unit(m.Groups[2].Value)}");
        s = Regex.Replace(s, $@"(\d+)\s*({ArabicUnits})(?!\p{{L}})", m => $"{m.Groups[1].Value} {Unit(m.Groups[2].Value)}");
        s = Regex.Replace(s, $@"(?<!\p{{L}})(?:كام|كذا|بضعه|عده)\s+({ArabicUnits})(?!\p{{L}})", m => $"few {Unit(m.Groups[1].Value)}");
        s = Regex.Replace(s, @"(?<!\p{L})(?:من|منذ)\s+ايام(?!\p{L})", "few day");
        s = Regex.Replace(s, $@"(?<!\p{{L}})(من|منذ|قبل|لمده|بقال\p{{L}}*|حوالي|مش|تقريبا)\s+({ArabicUnits})(?!\p{{L}})", m => $"{m.Groups[1].Value} 1 {Unit(m.Groups[2].Value)}");
        s = Regex.Replace(s, @"(?<!\p{L})(?:امبارح|امس|البارحه)(?!\p{L})|\b(?:yesterday|last night)\b", "1 day");
        // English number words and "a week" in front of a unit.
        s = Regex.Replace(s, $@"\b({string.Join('|', EnglishNumbers.Keys)})(?=\s+{EnglishUnits}\b)", m => EnglishNumbers[m.Value]);
        s = Regex.Replace(s, $@"\b(?:a few|few|several|some)(?=\s+{EnglishUnits}\b)", "few");
        s = Regex.Replace(s, $@"\b(for|since|past|about|around|almost|nearly|over|than|within|after|approximately|or)\s+(?:the\s+)?an?(?=\s+{EnglishUnits}\b)", "$1 1");
        s = Regex.Replace(s, $@"\ban?(?=\s+{EnglishUnits}\s+(?:ago|now|already|back)\b)", "1");
        s = Regex.Replace(s, $@"\b(?:last|past)(?=\s+(?:week|month|year)\b)", "1");
        return s;
    }

    private const string ArabicUnits = "يوم|ايام|تيام|اسبوع|اسابيع|شهر|شهور|اشهر|سنه|سنين|سنوات|عام|ساعه|ساعات|دقيقه|دقايق|دقائق|ثانيه|ثواني";
    private const string EnglishUnits = "(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)";

    private static string Unit(string arabic) => arabic switch
    {
        _ when arabic.StartsWith("يوم") || arabic is "ايام" or "تيام" => "day",
        _ when arabic.StartsWith("اسب") || arabic == "اسابيع" => "week",
        _ when arabic.StartsWith("شه") || arabic == "اشهر" => "month",
        _ when arabic.StartsWith("سن") || arabic == "عام" => "year",
        _ when arabic.StartsWith("ساع") => "hour",
        _ when arabic.StartsWith("دق") => "minute",
        _ => "second",
    };

    private static readonly Dictionary<string, string> ArabicNumbers = new()
    {
        ["اتنين"] = "2", ["تلات"] = "3", ["ثلاث"] = "3", ["اربع"] = "4", ["خمس"] = "5", ["ست"] = "6", ["سبع"] = "7", ["تمن"] = "8", ["تمان"] = "8", ["ثماني"] = "8", ["تسع"] = "9", ["عشر"] = "10",
    };

    private static readonly Dictionary<string, string> EnglishNumbers = new()
    {
        ["one"] = "1", ["two"] = "2", ["a couple of"] = "2", ["couple of"] = "2", ["three"] = "3", ["four"] = "4", ["five"] = "5", ["six"] = "6", ["seven"] = "7", ["eight"] = "8", ["nine"] = "9", ["ten"] = "10", ["twelve"] = "12",
    };

    private static HashSet<string> Numbers(string simple) => [.. Regex.Matches(simple, @"\d+").Select(m => m.Value)];

    private static HashSet<string> Stems(string simple) =>
        [.. Regex.Matches(simple, @"[a-z]{4,}").Select(m => m.Value).Where(w => !Filler.Contains(w)).Select(w => w.Length > 5 ? w[..5] : w)];

    /// <summary>Framing words that carry no clinical claim.</summary>
    private static readonly HashSet<string> Filler =
    [
        "that", "with", "this", "have", "having", "from", "when", "what", "they", "them", "their", "there", "were", "been", "also", "into", "some", "more",
        "very", "just", "like", "about", "after", "before", "does", "will", "would", "could", "should", "your", "then", "than", "only", "over",
        "still", "because", "since", "while", "which", "where", "being", "other", "each", "much", "many", "patient", "patients", "tooth", "teeth", "takes", "took", "take", "taking",
        "reports", "reported", "reporting", "report", "mentions", "mentioned", "states", "stated", "says", "said", "describes", "complains", "notes", "feels", "felt", "feel",
        "symptom", "symptoms", "onset", "trigger", "triggered", "triggers", "concern", "request", "medicine", "medication", "taken", "today", "visit", "dentist", "doctor", "year", "years",
        "adult", "child", "recorded", "documented", "none", "something", "thing", "things", "little", "asks", "asked", "asking", "wants", "wanted", "requests", "requested", "please",
        "told", "thinks", "think", "drink", "drinks", "drinking", "beverages", "food", "foods", "started", "start", "starts", "began", "lasting", "experiencing", "experiences", "presents",
        "currently", "specifically", "particularly", "including", "especially", "associated", "side", "area", "location", "located", "affected", "affecting", "duration", "gets", "getting", "makes", "made", "mouth",
        "someone", "friend", "found", "observed", "noted", "finding", "findings", "shows", "complaint", "denies", "denied", "currently", "really", "actually", "well", "well", "anything", "nothing", "time", "times", "ago", "back", "occurs", "becomes", "exposure",
    ];

    // ---- Patterns -----------------------------------------------------------------------------------------------------

    [GeneratedRegex(@"^\s*(?:(?:doctor|dentist|dr\.?|الدكتور|دكتور|الدكتورة|دكتورة|الطبيب|الطبيبة|طبيب|د\.)(?:\s+(?!قال)[^\s:：]+){0,2}|d|د)\s*[:：]", RegexOptions.IgnoreCase | RegexOptions.Multiline)]
    private static partial Regex DentistLine();

    [GeneratedRegex(@"^\s*(?:patient|pt|p|mother|father|parent|المريض|المريضة|مريض|مريضة|الأم|الام|الأب|الاب|م)\s*[:：]", RegexOptions.IgnoreCase | RegexOptions.Multiline)]
    private static partial Regex PatientLine();

    [GeneratedRegex(@"(?<=[.!?؟])\s+")]
    private static partial Regex Sentences();

    [GeneratedRegex(@"(?<=[.!;،])\s+|(?<=[?؟])\s*|\s+(?=(?:but|however|although)\b)|\s+(?=(?:لكن|بس|بينما)\s)", RegexOptions.IgnoreCase)]
    private static partial Regex ClauseBreaks();

    [GeneratedRegex(@"^(?:(?<no>no|nope|not at all|never|لا|لاء|خالص|ابدا)|yes|yeah|yep|ايوه|ايوا|اه|نعم|اكيد)(?![\p{L}'])")]
    private static partial Regex Answer();

    [GeneratedRegex(@"^(?:an?|the) ")]
    private static partial Regex Article();

    [GeneratedRegex(@"\bor\b|(?<!\p{L})(?:ولا|او)(?!\p{L})")]
    private static partial Regex Choice();

    [GeneratedRegex(@"\b(?:good (?:morning|evening|afternoon)|hello|thank you|thanks)\b|صباح (?:الخير|النور)|مساء (?:الخير|النور)|السلام عليكم|شكرا")]
    private static partial Regex Greeting();

    [GeneratedRegex(@"(?:\bnot(?: for| since)?|(?<!\p{L})مش(?: من| بقاله)?)\s+$")]
    private static partial Regex Retracted();

    [GeneratedRegex(@"\b(?:likely|probabl\w+|possibl\w+|due to|because of|caus(?:e|ed|es|ing)|result(?:s|ed|ing)|suggest\w*|indicat\w*|consistent with|attribut\w*|secondary to)\b")]
    private static partial Regex Inference();

    [GeneratedRegex(@"\b(?:reports?|reported|reporting|mentions?|mentioned|says|said|states?|stated|complains?|describ\w+|experiencing)\b")]
    private static partial Regex Speech();

    [GeneratedRegex(@"\b(?:no|not|never|\w+n't)\b[^.;]{0,60}\b(?:except|unless|other than|only when|only with)\b|(?<!\p{L})(?:و)?(?:لا|مش|ما|مفيش|م\p{L}{2,12}ش)(?!\p{L})[^.،]{0,60}(?<!\p{L}|من )(?:غير|الا)(?!\p{L})")]
    private static partial Regex Exception();

    [GeneratedRegex(@"\b(?:sister|brother|mother|father|mom|mum|dad|husband|wife|aunt|uncle|cousin|friend)(?:'s)?\s+(?:has|had|have|got|also|suffers|took|takes)\b|(?<!\p{L})(?:اخت|اخو|ام|ماما|ابو|بابا|جوز|مرات|والدت|والد|عم|خال|صاحب)(?:ي|يا|تي)?\s+(?:كان\p{L}*\s+)?(?:عند\p{L}+|جال\p{L}*|مريض\p{L}*)")]
    private static partial Regex Relative();

    [GeneratedRegex(@"\[(?:name|number|email|date|reference|chart code)\]")]
    private static partial Regex Placeholder();

    [GeneratedRegex(@"(\d+|\bfew)[\s-]+(second|minute|hour|day|week|month|year)s?\b(?![\s-]+old)")]
    private static partial Regex Duration();

    [GeneratedRegex(@"\b(?:no|not|never|without|nor|denies|denied|deny)\b|\b(?!can)\w+n't\b|(?<!\p{L})(?:و)?(?:لا|(?:مش|مب|مو)(?!\s+(?:قادر|عارف))|مفيش|مافيش|مفيهاش|مفيهوش|معنديش|ماعنديش|معندهاش|معندهوش|ليس|ليست|لست|لم|بدون|دون|من غير|ولا|ما)(?!\p{L})")]
    private static partial Regex Negation();

    [GeneratedRegex(@"\b(?:but|just|only|except|because)\b|(?<!\p{L})(?:بس|لكن|عشان|علشان)(?!\p{L})|[.;!?؟]")]
    private static partial Regex Stop();

    [GeneratedRegex(@"^,[^.;]{0,40}\b(?:or|nor)\b")]
    private static partial Regex ListTail();

    [GeneratedRegex(@"\b(?:upper|top|lower|bottom|left|right)\b")]
    private static partial Regex SideNames();

    [GeneratedRegex(@"\b(?:said|says|told|think|thinks|believes?|maybe|heard|read online|suspects?|friend|according)\b|(?<!ب)قال|بيقول|فاكر|شكله|سمعت|قريت|اظن|اعتقد")]
    private static partial Regex HearsayWords();

    [GeneratedRegex(@"\b(?:give me|wants?|wanted|would like|please|can you|could you|prescribe|asks?|asked|asking|requests?|requested|requesting|need|needs)\b|عايز|عاوز|محتاج|نفسي|اكتبلي|تكتبلي|اديني|تديني|ممكن|ياريت|اريد|ارجو")]
    private static partial Regex RequestWords();

    /// <param name="Fixed">Never negated (a place, a time of day).</param>
    /// <param name="Adjective">"not severe" instead of "no severe".</param>
    private sealed record Term(string Fact, string Label, Regex Pattern, bool Fixed, bool Adjective);

    private static Term W(string fact, string label, string english, string? arabic = null, bool @fixed = false, bool adjective = false) =>
        new(fact, label, new Regex($@"\b(?:{english})\b" + (arabic is null ? "" : $"|(?:{arabic})"), RegexOptions.CultureInvariant | RegexOptions.Compiled), @fixed, adjective);

    /// <summary>Start and end of an Arabic word that may carry و، ب، ل، ال.</summary>
    private const string A = @"(?<!\p{L})(?:و|ب|ل|ف)?(?:ال)?";
    private const string Z = @"(?!\p{L})";

    /// <summary>Order matters: a matched word is used once, so longer or more specific terms come first. Arabic is in simplified spelling.</summary>
    private static readonly Term[] Terms =
    [
        // Medicines
        W("med:ibuprofen", "ibuprofen", "ibuprofen|brufen|advil", "بروفين|ايبوبروفين"),
        W("med:paracetamol", "paracetamol", "paracetamol|panadol|acetaminophen|tylenol", "بنادول|بانادول|بار[اه]?سيتامول"),
        W("med:diclofenac", "diclofenac", "diclofenac|cataflam|voltaren", "كا?تافلام|فولتارين|ديكلوفيناك"),
        W("med:augmentin", "amoxicillin-clavulanate (Augmentin)", @"augmentin|co-amoxiclav|clavul\w*", "اوجمنتين|اوجمانتين|اوغمنتين"),
        W("med:amoxicillin", "amoxicillin", "amoxicillin|amoxil", "اموكسي?سي?لين|اموكسيسيلين"),
        W("med:metronidazole", "metronidazole", "metronidazole|flagyl", "فلاجيل|ميترونيدازول"),
        W("med:penicillin", "penicillin", "penicillin", "بنسلين"),
        W("med:insulin", "insulin", "insulin", "انسولين"),
        W("med:aspirin", "aspirin", "aspirin", "اسبرين"),
        W("med:antibiotic", "an antibiotic", "antibiotics?", "مضاد(?:ات)? حيوي(?:ه)?"),
        W("med:painkiller", "a painkiller", @"pain\s?killers?|analgesics?|pain (?:medicine|medication|relief|tablets?)", "مسكن"),
        W("med:mouthwash", "mouthwash", "mouth\\s?wash", "مضمضه|غسول"),
        W("latex", "latex", "latex", "لاتكس"),
        // Medical background
        W("cond:thinner", "a blood thinner", @"blood[- ]thinners?|warfarin|anticoagul\w*", "سيوله|وارفارين|ماريفان"),
        W("cond:pressure", "high blood pressure", @"hypertens\w*|(?:high )?blood pressure", $@"{A}ضغط(?: الدم)?{Z}(?! علي)"),
        W("cond:diabetes", "diabetes", @"diabet\w*|blood sugar", $@"السكري|(?:مرض|مريضه?) (?:ال)?سكر{Z}|عند\p{{L}}+ (?:ال)?سكر{Z}"),
        W("cond:asthma", "asthma", @"asthma\w*", "الربو|ربو" + Z),
        W("cond:heart", "a heart condition", "heart(?: (?:disease|condition|problems?))?", $@"{A}قلبي?{Z}"),
        W("cond:pregnant", "pregnancy", @"pregnan\w*", $@"{A}حامل{Z}"),
        W("cond:epilepsy", "epilepsy", @"epilep\w*", "الصرع|صرع"),
        W("cond:illness", "medical conditions", @"(?:medical|chronic|health) (?:conditions?|problems?|diseases?|issues?)|illness\w*|diseases?", @"(?:ا)?مراض|مرض (?:مزمن|تاني)|اي مرض"),
        W("smoking", "smoking", @"smok\w*|cigarettes?", "بدخن|ادخن|سجاير|سجائر|تدخين|مدخن"),
        // Same Arabic word: sensitivity (to cold, of teeth) and allergy
        W("sensitivity", "sensitivity", @"sensitiv\w*", $@"حساس(?:ي\p{{L}}*)?{Z}(?=[^.،]{{0,25}}(?:بارد|ساقع|سقع|سخن|ساخن|حلو|سنان|اسنان))|حساس{Z}(?!\s+من)"),
        W("allergy", "allergies", @"allerg\w*|nkda", @"حساسي\p{L}*|حساس"),
        // Procedures
        W("lostpart", "fell out", @"(?:fell|fallen|falls|came|come) (?:out|off)", @"(?<=(?:حشو|طربوش|تلبيس|كراون)[^.،]{0,20}\s)وقع\p{L}*"),
        W("proc:rootcanal", "a root canal", @"root[- ]canals?|endodont\w*|nerve treatment", "(?:علاج|حشو|سحب) (?:ال)?عصب|العصب"),
        W("proc:extraction", "an extraction", @"extract\w*|(?:pull\w*|take|taken) (?:it |the tooth |my tooth )?out", $@"{A}\p{{L}}{{0,2}}خلع\p{{L}}*"),
        W("proc:filling", "a filling", @"fillings?", "حشو"),
        W("proc:crown", "a crown", @"crowns?", "تلبيس|طربوش|كراون"),
        W("proc:implant", "an implant", @"implants?", "زرع|زراعه"),
        W("proc:cleaning", "cleaning", @"scaling|cleaning", "تنظيف|تنضيف|جير" + Z),
        W("proc:whitening", "whitening", @"whiten\w*|bleach\w*", "تبييض"),
        W("proc:braces", "braces", @"braces|orthodont\w*", "تقويم"),
        W("proc:xray", "an X-ray", @"x-?rays?|radiograph\w*", $@"{A}اشعه"),
        // Symptoms
        W("headache", "headache", @"headaches?", "صداع"),
        W("severe", "severe", @"sever\w*|unbearabl\w*|terribl\w*|intense\w*|strong|excruciating", $@"جامد|شديد|رهيب|فظيع|مش قادر\p{{L}}* (?:ا)?ستحمل|لا يحتمل", adjective: true),
        W("mild", "mild", @"mild\w*|slight\w*", "خفيف|بسيط", adjective: true),
        W("unable", "cannot", @"can't|cannot|unable to|difficult\w*", @"(?:مش|مب|مو|ما) (?:قادر|عارف|اقدر)\p{L}*", @fixed: true),
        W("swelling", "swelling", @"swell\w*|swollen|puffy", "ورم|وارم|منفوخ|انتفاخ"),
        W("bleeding", "bleeding", @"bleed\w*|bled|blood", @"نزيف|نزف|نازف|(?<!ضغط )(?<!\p{L})(?:ال|ب)?دم(?!\p{L})"),
        W("abscess", "an abscess", @"abscess\w*", "خراج"),
        W("pus", "pus", "pus", "صديد"),
        W("infection", "infection", @"infect\w*", "عدوي"),
        W("inflammation", "inflammation", @"inflam\w*|gingivitis|redness", "التهاب|ملتهب|احمرار"),
        W("fever", "fever", @"fever\w*|high temperature", "حمي" + Z + "|سخونيه|حراره"),
        W("decay", "decay", @"decay\w*|caries|cavit\w*", "تسوس|مسوس|سوس"),
        W("broken", "broken", @"broke\w*|fractur\w*|crack\w*|chip\w*", "كسر|شرخ|مشروخ", adjective: true),
        W("loose", "loose", @"loose\w*|mobil\w*|wobbl\w*|mov(?:es|ing)", "تحرك|متحرك|مخلخل|تهز", adjective: true),
        W("numb", "numbness", @"numb\w*", "تنميل|منمل|خدر"),
        W("fall", "a fall", @"fell|falls?|fallen", @"وقع\p{L}* (?:علي|من)"),
        W("trauma", "a knock or accident", @"accident\w*|trauma\w*|injur\w*|knock\w*", "حادث|خبط|ضربه"),
        W("grinding", "grinding", @"grind\w*|clench\w*|brux\w*", "بجز|بطحن|صرير"),
        W("ulcer", "an ulcer", @"ulcer\w*", "قرحه|تقرح"),
        W("smell", "bad breath", @"(?:bad |foul )?(?:breath|smell\w*|taste)|halitosis", "ريحه|رائحه"),
        W("click", "jaw clicking", @"click\w*", "طقطق"),
        W("tender", "tenderness", @"tender\w*"),
        W("pain", "pain", @"pain\w*|ache\w*|aching|toothache|hurt\w*|sore\w*", $@"وجع|يعور|عورني|{A}الام{Z}|{A}الم{Z}|(?<!\p{{L}})(?:ب|ال|وال)?الم{Z}|مولم"),
        // Character and course
        W("constant", "constant", @"constant\w*|continuous\w*|all the time|all day|non-?stop", "مستمر|علي طول|طول (?:الوقت|اليوم)|دايما", adjective: true),
        W("sometimes", "sometimes", @"intermittent\w*|comes? and goes?|on and off|sometimes|occasional\w*|at times", @"(?<!\d )(?<!\p{L})ساعات" + Z + "|احيانا|متقطع|بيروح وي", adjective: true),
        W("throbbing", "throbbing", @"throb\w*|pulsat\w*|pulsing", "نابض|بينبض|نبض", adjective: true),
        W("sharp", "sharp", @"sharp\w*|stabbing", "نغز|زي السكين", adjective: true),
        W("worse", "worse", @"wors\w*|increas\w*|aggravat\w*|exacerbat\w*", @"بيزيد|يزيد|زاد|بيزداد|اسوا|اكتر(?! من)", adjective: true),
        W("better", "better", BetterEnglish, BetterArabic, adjective: true),
        // Triggers
        W("cold", "with cold things", @"cold|ice|iced", "بارد|ساقع|سقعه|مثلج"),
        W("hot", "with hot things", @"hot|heat|warm", "سخن|ساخن"),
        W("sweet", "with sweet things", @"sweets?|sugary?|candy|chocolate", $@"{A}حلو(?:يات)?{Z}|سكريات|شوكولات"),
        W("chewing", "eating or chewing", @"chew\w*|bit(?:e|es|ing)|eat\w*", @"مضغ|بعض علي|(?<!\p{L})(?:ب|ا|ن)?(?:ا)?كل" + Z),
        W("brushing", "brushing", @"brush\w*|floss\w*", "غسل|غسيل|فرشه|فرشاه"),
        W("pressure", "with pressure", @"press\w*|touch\w*", "بضغط|اضغط|المس|لمس"),
        W("wakes", "wakes from sleep", @"awake|wak(?:e|es|ing|en|ens)|woke", "بيصحيني|بتصحيني|صحاني", @fixed: true),
        W("night", "at night", @"night\w*|sleep\w*|asleep", $@"الليل|ليلا|{A}(?:ا|ب)?نام{Z}|النوم", @fixed: true),
        W("morning", "in the morning", "mornings?", "الصبح|الصباح", @fixed: true),
        // Places
        W("gum", "gum", @"gums?|gingiva\w*", "لثه|لثتي|لثت", @fixed: true),
        W("front", "front tooth", @"front|incisors?", @"قدام|امامي", @fixed: true),
        W("back", "back tooth", @"back (?:tooth|teeth|molars?)|molars?|wisdom (?:tooth|teeth)", "ضرس|ضروس", @fixed: true),
        W("cheek", "cheek", "cheeks?", $@"{A}خد(?:ي|ه|ها)?{Z}", @fixed: true),
        W("face", "face", @"face|facial", $@"{A}(?:وش|وجه)(?:ي|ه|ها)?{Z}", @fixed: true),
        W("jaw", "jaw", "jaws?", $@"{A}فك{Z}", @fixed: true),
        // Feelings
        W("worry", "worried", @"worr\w*|afraid|scared|fear\w*|anxi\w*|nervous|concerned|concerns", "خايف|قلقان|خوف|قلق|متوتر", adjective: true),
        W("losetooth", "losing the tooth", @"los(?:e|ing|s)", "اخسر|افقد", @fixed: true),
    ];

    private const string BetterEnglish = @"better|reliev\w*|relief|help(?:s|ed|ing)?|eas(?:e|es|ed|ing)|improv\w*|allevi\w*|went away|subsid\w*";
    private const string BetterArabic = @"هدي|بيهدي|احسن|تحسن|بيخف|(?<!\p{L})خف(?!\p{L})|ريحني|بيريح|نفع|(?<!\p{L})(?:ي)?فاد(?!\p{L})|يفيد";
    private static readonly Regex Better = new($@"\b(?:{BetterEnglish})\b|{BetterArabic}", RegexOptions.CultureInvariant | RegexOptions.Compiled);

    /// <summary>Diagnoses, treatments and medicines: when the patient only heard of them or asks for them, the note must say so.</summary>
    private static readonly HashSet<string> Attributable =
    [
        "abscess", "infection", "decay", "med:antibiotic", "med:amoxicillin", "med:augmentin", "med:metronidazole",
        "proc:rootcanal", "proc:extraction", "proc:filling", "proc:crown", "proc:implant", "proc:braces",
    ];

    /// <summary>A place or an activity on its own says nothing worth an item.</summary>
    public static bool IsDetail(string fact) => Bare(fact) is "chewing" or "brushing" or "gum" or "front" or "back" or "face" or "cheek" or "jaw" or "unable";

    /// <summary>Facts about something other than today's complaint: their times are not its onset.</summary>
    public static bool IsBackground(string fact) => Bare(fact) is var f && (f.StartsWith("med:") || f.StartsWith("cond:") || f.StartsWith("proc:") || f is "worse" or "better" or "smoking");
}
