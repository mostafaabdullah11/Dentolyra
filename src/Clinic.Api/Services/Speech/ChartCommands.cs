using System.Text.RegularExpressions;
using Clinic.Domain;

namespace Clinic.Api.Services.Speech;

/// <summary>A proposed chart entry. Nothing is recorded until the dentist confirms it.</summary>
/// <param name="StatusAssumed">The status was not said, so "existing" was assumed (the preview says so).</param>
public sealed record ChartCommand(int Tooth, string Condition, string Surfaces, string Status, string? Material, string Finding, string Heard, bool StatusAssumed);

/// <summary>Speech that was not turned into a chart entry, and why.</summary>
public sealed record ChartRejection(string Heard, string Reason);

public sealed record ChartCommandResult(IReadOnlyList<ChartCommand> Commands, IReadOnlyList<ChartRejection> NotUnderstood);

/// <summary>
/// Reads spoken charting commands ("tooth 36 occlusal caries", "سن 36 تسوس إطباقي") with a fixed grammar (rules, not AI).
/// A command must name an FDI tooth and a chart condition, and <b>every</b> word in it must belong to the charting
/// vocabulary. Ordinary conversation, questions, negations and doubts therefore never become chart entries; they are
/// listed as not understood.
/// </summary>
public static partial class ChartCommands
{
    public const int MaxLength = 2000;

    private enum Kind { Tooth, Condition, Surface, Status, Material, Separator, Filler, Refuse, Number }
    private sealed record Token(Kind Kind, string Value, string Heard);

    private static readonly (Kind Kind, string Value, string Phrases)[] Lexicon =
    [
        (Kind.Tooth, "", "tooth|teeth|tooth number|number|سن|السن|سن رقم|السن رقم|ضرس|الضرس|ضرس رقم|الضرس رقم|سنان|أسنان|اسنان|ناب|رقم|الأسنان|ضروس"),
        // Longest phrase wins: "حشو عصب" is a root canal, not a filling.
        (Kind.Condition, "rct", "root canal treatment|root canal|root canals|rct|endodontic treatment|علاج عصب|علاج العصب|حشو عصب|حشو العصب|سحب عصب|سحب العصب|علاج جذور|علاج الجذور|روت كانال"),
        (Kind.Condition, "caries", "caries|carries|carious|decay|cavity|تسوس|التسوس|سوس|سوسة|مسوس|مسوسة|نخر|كاريز"),
        (Kind.Condition, "fracture", "fracture|fractured|crack|cracked|broken|chipped|كسر|مكسور|مكسورة|كسور|شرخ|مشروخ"),
        (Kind.Condition, "wear", "wear|erosion|attrition|abrasion|worn|تآكل|تاكل|احتكاك|متآكل"),
        (Kind.Condition, "periapical", "periapical lesion|periapical|apical lesion|آفة ذروية|التهاب ذروي|آفة حول الذروة"),
        (Kind.Condition, "watch", "watch|monitor|متابعة|للمتابعة|مراقبة|تحت الملاحظة"),
        (Kind.Condition, "filling", "filling|fillings|restoration|حشو|حشوة|الحشو"),
        (Kind.Condition, "sealant", "fissure sealant|sealant|سد شقوق|مادة سادة|سيلانت"),
        (Kind.Condition, "crown", "crown|crowned|تاج|تلبيسة|تلبيس|طربوش|كراون"),
        (Kind.Condition, "veneer", "veneer|فينير|قشرة|قشرة تجميلية"),
        (Kind.Condition, "implant", "implant|زرعة|زراعة|امبلانت"),
        (Kind.Condition, "abutment", "bridge abutment|abutment|دعامة جسر|دعامة"),
        (Kind.Condition, "pontic", "bridge pontic|pontic|بونتيك|دمية جسر"),
        (Kind.Condition, "extraction", "extraction|extract|خلع"),
        (Kind.Condition, "missing", "missing|absent|مفقود|مفقودة|مخلوع|مخلوعة|ناقص|غير موجود|غير موجودة|مش موجود|مش موجودة"),
        (Kind.Condition, "unerupted", "unerupted|impacted|impaction|مدفون|مدفونة|مطمور|مطمورة|منطمر|غير بازغ"),
        (Kind.Surface, "M", "mesial|mesially|mesio|ميزيال|أنسي"),
        (Kind.Surface, "O", "occlusal|occlusally|oclusal|occluso|incisal|إطباقي|طاحن|أوكلوزال|قاطع|قاطعي"),
        (Kind.Surface, "D", "distal|distally|disto|ديستال|وحشي"),
        (Kind.Surface, "B", "buccal|buccally|labial|facial|بوكال|خدي|دهليزي|شفوي"),
        (Kind.Surface, "L", "lingual|palatal|lingually|لساني|حنكي|لينجوال|بالاتال"),
        (Kind.Surface, "C", "cervical|عنقي|سيرفيكال"),
        (Kind.Status, DentalChart.Existing, "existing|present|old|موجود|موجودة|قديم|قديمة|سابق"),
        (Kind.Status, DentalChart.Planned, "planned|plan|to do|to be done|مخطط|مخطط له|مخططة"),
        (Kind.Status, DentalChart.Completed, "done|completed|done today|completed today|finished|تم|تمت|تم اليوم|اتعمل|اتعملت|خلص"),
        (Kind.Material, "Composite", "composite|كومبوزيت|كمبوزيت|كومبوزت"),
        (Kind.Material, "Amalgam", "amalgam|أملغم|أملجم"),
        (Kind.Material, "Glass ionomer", "glass ionomer|glass ionomer cement|جلاس أيونومر"),
        (Kind.Material, "Temporary", "temporary|provisional|مؤقت|مؤقتة"),
        (Kind.Material, "Zirconia", "zirconia|زركونيا|زيركون|زركون"),
        (Kind.Material, "Lithium disilicate", "lithium disilicate|e-max|emax|e max|إيماكس"),
        (Kind.Material, "Metal-ceramic", "metal-ceramic|metal ceramic|porcelain fused to metal|pfm"),
        (Kind.Material, "Full metal", "full metal|metal|معدن|معدني"),
        (Kind.Material, "Ceramic", "ceramic|porcelain|سيراميك|بورسلين"),
        (Kind.Separator, "", "and|then|also|plus|with|ثم|كمان|مع|و"),
        (Kind.Filler, "", "the|a|an|on|in|at|of|is|has|it has|there is|surface|surfaces|side|chart|record|add|note|please|lesion|سجل|سجلي|اكتب|أضف|في|فيه|فيها|على|علي|السطح|سطح|من|عليه|عليها|الناحية"),
        // Anything that denies, doubts or asks is never charted.
        (Kind.Refuse, "A denial is not a chart entry. If an entry is wrong, remove it by hand.", "no|not|without|isn't|doesn't|never|none|healthy|sound|لا|مش|مفيش|مافيش|بدون|غير|ليس|سليم|سليمة"),
        (Kind.Refuse, "It sounds uncertain. Say it again once you have decided.", "maybe|possible|possibly|probably|might|suspected|suspect|perhaps|think|ممكن|يمكن|احتمال|غالبا|تقريبا|أظن|شكله"),
    ];

    private static readonly Dictionary<string, (Kind Kind, string Value)> Words = Lexicon
        .SelectMany(l => l.Phrases.Split('|').Select(p => (Key: Fold(p), l.Kind, l.Value)))
        .GroupBy(x => x.Key).ToDictionary(g => g.Key, g => (g.First().Kind, g.First().Value));
    private static readonly int LongestPhrase = Words.Keys.Max(k => k.Count(c => c == ' ') + 1);

    /// <summary>Same letter forms for spelling variants (أ إ آ → ا, ى → ي, ة → ه), no diacritics, lower case, Western digits.</summary>
    private static string Fold(string s)
    {
        var t = Regex.Replace(s.Trim().ToLowerInvariant(), "[\u064B-\u0652\u0640]", "");
        t = t.Replace('أ', 'ا').Replace('إ', 'ا').Replace('آ', 'ا').Replace('ى', 'ي').Replace('ة', 'ه').Replace('’', '\'');
        return new string([.. t.Select(c => c is >= '٠' and <= '٩' ? (char)('0' + (c - '٠')) : c)]);
    }

    private static readonly Dictionary<string, int> Units = Numbers(
        "one|واحد|واحدة;two|اتنين|اثنين|اثنان|تنين;three|تلاتة|ثلاثة|تلات|ثلاث;four|أربعة|أربع;five|خمسة|خمس;six|ستة|ست;seven|سبعة|سبع;eight|تمانية|ثمانية|تمنية|ثماني|تمن", 1);
    private static readonly Dictionary<string, int> Teens = Numbers(
        "eleven|حداشر|احداشر|أحد عشر|إحدى عشر;twelve|اتناشر|اثنا عشر|اثني عشر;thirteen|تلتاشر|تلاتاشر|ثلاثة عشر;fourteen|أربعتاشر|أربعة عشر;fifteen|خمستاشر|خمسة عشر;sixteen|ستاشر|ستة عشر;seventeen|سبعتاشر|سبعة عشر;eighteen|تمنتاشر|تمانتاشر|ثمانية عشر", 11);
    private static readonly Dictionary<string, int> Tens = Numbers(
        "ten|عشرة;twenty|عشرين|عشرون;thirty|تلاتين|ثلاثين|ثلاثون;forty|fourty|أربعين|أربعون;fifty|خمسين|خمسون;sixty|ستين|ستون;seventy|سبعين|سبعون;eighty|تمانين|ثمانين|ثمانون", 1, 10);

    private static Dictionary<string, int> Numbers(string list, int first, int step = 1) =>
        list.Split(';').SelectMany((words, i) => words.Split('|').Select(w => (Word: Fold(w), Value: (first + i) * step))).DistinctBy(x => x.Word).ToDictionary(x => x.Word, x => x.Value);

    [GeneratedRegex(@"[^.!?؟;؛\r\n]+[.!?؟;؛]*")]
    private static partial Regex Sentence();
    [GeneratedRegex(@"[\p{L}\p{M}'’\-]+|[0-9٠-٩]+|[,،:]")]
    private static partial Regex WordToken();
    /// <summary>Surface shorthand as written on charts ("MOD", "DO"); capitals only, so ordinary words never match.</summary>
    [GeneratedRegex(@"^[MODBLCIFP]{2,5}$")]
    private static partial Regex SurfaceShorthand();

    private sealed record Group(List<int> Teeth, List<Token> Rest)
    {
        public bool HasContent => Rest.Any(r => r.Kind is Kind.Condition or Kind.Surface or Kind.Material or Kind.Status);
    }

    public static ChartCommandResult Parse(string text)
    {
        var commands = new List<ChartCommand>();
        var rejected = new List<ChartRejection>();
        // "Tooth 36." followed by "Occlusal caries." as its own sentence.
        (List<int> Teeth, string Heard)? waiting = null;
        void Reject(string heard, string reason) => rejected.Add(new ChartRejection(heard, reason));
        void DropWaiting()
        {
            if (waiting is { } w) Reject(w.Heard, "No condition was said for this tooth.");
            waiting = null;
        }

        foreach (Match sentence in Sentence().Matches(text.Length > MaxLength ? text[..MaxLength] : text))
        {
            var heard = sentence.Value.Trim();
            if (!heard.Any(char.IsLetterOrDigit)) continue;
            var (groups, problem) = Groups(heard);
            if (problem is not null) { DropWaiting(); Reject(heard, problem); continue; }
            if (groups.Count == 0) continue;
            if (groups[0].Teeth.Count == 0)
            {
                if (waiting is { } w && groups.Count == 1) { groups[0] = groups[0] with { Teeth = w.Teeth }; heard = $"{w.Heard} {heard}"; waiting = null; }
                else { DropWaiting(); Reject(heard, "No tooth number was said."); continue; }
            }
            else DropWaiting();

            foreach (var group in groups)
            {
                if (!group.HasContent)
                {
                    if (groups.Count == 1) waiting = (group.Teeth, heard);
                    else Reject(heard, $"No condition was said for tooth {string.Join(", ", group.Teeth)}.");
                    continue;
                }
                foreach (var piece in Pieces(group.Rest))
                    foreach (var tooth in group.Teeth)
                        if (Build(tooth, piece, heard, out var reason) is { } command)
                        {
                            if (!commands.Any(c => c with { Heard = "" } == command with { Heard = "" })) commands.Add(command);
                        }
                        else Reject(heard, reason!);
            }
        }
        DropWaiting();
        return new ChartCommandResult(commands, rejected);
    }

    /// <summary>The tooth groups of one sentence, or why the sentence is not a charting command.</summary>
    private static (List<Group> Groups, string? Problem) Groups(string sentence)
    {
        if (sentence.EndsWith('?') || sentence.EndsWith('؟')) return ([], "A question is not a charting command.");
        var (tokens, unknown) = Read(sentence);
        if (tokens.FirstOrDefault(t => t.Kind == Kind.Refuse) is { } refuse) return ([], refuse.Value);
        if (unknown.Count > 0) return ([], $"Not in the charting vocabulary: “{string.Join("”, “", unknown.Distinct().Take(4))}”.");
        var groups = new List<Group>();
        foreach (var t in tokens.Where(t => t.Kind != Kind.Tooth))
        {
            if (t.Kind == Kind.Number)
            {
                if (!int.TryParse(t.Value, out var n) || !Fdi.IsValid(n)) return ([], $"“{t.Heard}” is not an FDI tooth number (11–48, or 51–85 for primary teeth).");
                if (groups.Count > 0 && groups[^1].Teeth.Count > 0 && !groups[^1].HasContent) groups[^1].Teeth.Add(n); // "36 and 37"
                else groups.Add(new Group([n], []));
            }
            else if (groups.Count > 0) groups[^1].Rest.Add(t);
            else if (t.Kind is not (Kind.Separator or Kind.Filler)) groups.Add(new Group([], [t])); // condition before any tooth
        }
        // "Occlusal caries on tooth 36", "Composite on 14 occlusal": the condition came before the tooth.
        if (groups is [{ Teeth.Count: 0 } first, var second] && !second.Rest.Any(t => t.Kind is Kind.Condition or Kind.Material))
            groups = [new Group(second.Teeth, [.. first.Rest, .. second.Rest])];
        return (groups, null);
    }

    /// <summary>"mesial and occlusal caries, crown planned" → one piece per condition; surfaces stay with their condition.</summary>
    private static List<List<Token>> Pieces(List<Token> rest)
    {
        var pieces = new List<List<Token>> { new() };
        foreach (var t in rest)
        {
            if (t.Kind == Kind.Separator) { if (pieces[^1].Count > 0) pieces.Add([]); }
            else if (t.Kind != Kind.Filler) pieces[^1].Add(t);
        }
        // "caries, mesial" / "crown, zirconia, planned": what follows a condition belongs to it; what precedes one, to the next.
        var result = new List<List<Token>>();
        var carry = new List<Token>();
        for (var i = 0; i < pieces.Count; i++)
        {
            var piece = pieces[i];
            if (piece.Any(t => t.Kind == Kind.Condition)) { result.Add([.. carry, .. piece]); carry = []; }
            else if (result.Count > 0 && !(piece.All(t => t.Kind == Kind.Surface) && pieces.Skip(i + 1).Any(p => p.Any(t => t.Kind == Kind.Condition)))) result[^1].AddRange(piece);
            else carry.AddRange(piece);
        }
        if (carry.Count > 0) { if (result.Count > 0) result[^1].AddRange(carry); else result.Add(carry); }
        return result;
    }

    private static ChartCommand? Build(int tooth, List<Token> piece, string heard, out string? reason)
    {
        List<string> Said(Kind kind) => [.. piece.Where(t => t.Kind == kind).Select(t => t.Value).Distinct()];
        var (conditions, materials, statuses) = (Said(Kind.Condition), Said(Kind.Material), Said(Kind.Status));
        // "Composite on 36 occlusal" names a filling by its material.
        if (conditions.Count == 0 && materials is ["Composite" or "Amalgam" or "Glass ionomer"]) conditions.Add("filling");
        reason = conditions.Count switch { 0 => $"No condition was said for tooth {tooth}.", 1 => null, _ => $"Several conditions were said together for tooth {tooth}. Say them one at a time." };
        if (reason is null && materials.Count > 1) reason = $"Several materials were said for tooth {tooth}.";
        if (reason is null && statuses.Count > 1) reason = $"Both {string.Join(" and ", statuses)} were said for tooth {tooth}.";
        if (reason is not null) return null;

        var condition = conditions[0];
        var status = statuses.FirstOrDefault();
        if (status is null && condition == "extraction") { reason = $"Say whether the extraction of tooth {tooth} is planned or done."; return null; }
        var surfaces = DentalChart.NormalizeSurfaces(string.Concat(piece.Where(t => t.Kind == Kind.Surface).Select(t => t.Value)))!;
        var material = materials.FirstOrDefault();
        if (DentalChart.Validate(tooth, condition, surfaces, status ?? DentalChart.Existing, material, null) is { } invalid) { reason = $"Tooth {tooth}: {invalid}"; return null; }
        return new ChartCommand(tooth, condition, surfaces, status ?? DentalChart.Existing, material,
            DentalChart.Describe(tooth, condition, surfaces, status ?? DentalChart.Existing, material), heard,
            status is null && DentalChart.Find(condition)!.Statuses.Length > 1);
    }

    private static (List<Token> Tokens, List<string> Unknown) Read(string sentence)
    {
        var raw = WordToken().Matches(sentence).Select(m => m.Value.Trim('-', '\'')).Where(w => w.Length > 0).ToList();
        var folded = raw.Select(Fold).ToList();
        var tokens = new List<Token>();
        var unknown = new List<string>();
        for (var i = 0; i < raw.Count;)
        {
            if (raw[i] is "," or "،" or ":") { tokens.Add(new Token(Kind.Separator, "", raw[i++])); continue; }
            if (Number(folded, i) is ({ } value, var used)) { tokens.Add(new Token(Kind.Number, value, string.Join(" ", raw.Skip(i).Take(used)))); i += used; continue; }
            if (SurfaceShorthand().IsMatch(raw[i])) { tokens.Add(new Token(Kind.Surface, raw[i], raw[i])); i++; continue; }
            if (Phrase(folded, i, out var length) is { } hit) { tokens.Add(new Token(hit.Kind, hit.Value, string.Join(" ", raw.Skip(i).Take(length)))); i += length; continue; }
            // Arabic attaches "و" (and) and "ال" (the) to the next word; hyphenated English joins two words.
            if (folded[i].Length > 2 && folded[i][0] == 'و' && Known(folded[i][1..])) { tokens.Add(new Token(Kind.Separator, "", "و")); (folded[i], raw[i]) = (folded[i][1..], raw[i][1..]); continue; }
            if (folded[i].Length > 4 && folded[i].StartsWith("ال", StringComparison.Ordinal) && Known(folded[i][2..])) { (folded[i], raw[i]) = (folded[i][2..], raw[i][2..]); continue; }
            if (raw[i].Split('-', StringSplitOptions.RemoveEmptyEntries) is { Length: > 1 } parts)
            {
                raw.RemoveAt(i); folded.RemoveAt(i);
                raw.InsertRange(i, parts); folded.InsertRange(i, parts.Select(Fold));
                continue;
            }
            unknown.Add(raw[i++]);
        }
        return (tokens, unknown);
        static bool Known(string w) => Words.ContainsKey(w) || Units.ContainsKey(w) || Teens.ContainsKey(w) || Tens.ContainsKey(w) || (w.StartsWith("ال", StringComparison.Ordinal) && Words.ContainsKey(w[2..]));
    }

    private static (Kind Kind, string Value)? Phrase(List<string> words, int i, out int length)
    {
        for (length = Math.Min(LongestPhrase, words.Count - i); length > 0; length--)
            if (Words.TryGetValue(string.Join(' ', words.Skip(i).Take(length)), out var hit)) return hit;
        return null;
    }

    /// <summary>"36", "3 6", "thirty six", "three six", "ستة وتلاتين", "تلاتة ستة". Returns the digits and how many words they used.</summary>
    private static (string? Value, int Used) Number(List<string> w, int i)
    {
        string? At(int k) => k < w.Count ? w[k] : null;
        static bool Digits(string? s) => s is { Length: > 0 } && s.All(char.IsAsciiDigit);
        static int? Unit(string? s) => s is null ? null : Units.TryGetValue(s, out var u) ? u : Digits(s) && s.Length == 1 ? s[0] - '0' : null;
        var here = At(i)!;
        if (Digits(here) && here.Length != 1) return (here, 1);
        if (At(i + 1) is { } pair && Teens.TryGetValue($"{here} {pair}", out var teen2)) return ($"{teen2}", 2);
        if (Teens.TryGetValue(here, out var teen)) return ($"{teen}", 1);
        if (Tens.TryGetValue(here, out var ten)) return Unit(At(i + 1)) is { } u1 ? ($"{ten + u1}", 2) : ($"{ten}", 1);
        if (Unit(here) is not { } unit) return (null, 0);
        // Arabic order: unit, "و" + tens ("ستة وتلاتين").
        if (At(i + 1) is { } next && next.StartsWith('و') && Tens.TryGetValue(next[1..], out var t1)) return ($"{t1 + unit}", 2);
        if (At(i + 1) == "و" && At(i + 2) is { } after && Tens.TryGetValue(after, out var t2)) return ($"{t2 + unit}", 3);
        return Unit(At(i + 1)) is { } second ? ($"{unit}{second}", 2) : ($"{unit}", 1);
    }
}
