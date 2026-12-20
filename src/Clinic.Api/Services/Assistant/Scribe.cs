using System.Text;
using System.Text.RegularExpressions;
using Clinic.Domain;

namespace Clinic.Api.Services.Assistant;

/// <summary>
/// Transparent rules (not AI) for the conversation the doctor pastes into the scribe: English and Arabic (including
/// Egyptian colloquial) statements that contradict the record or each other. Advisory only: they become warnings, the
/// record is never changed. Lines spoken by the dentist ("Doctor: …") and questions are ignored.
/// </summary>
public static partial class Scribe
{
    /// <summary>Arabic-Indic digits to ASCII and consistent line breaks, so number and privacy checks see the same text.</summary>
    public static string Normalize(string text)
    {
        var sb = new StringBuilder(text.Length);
        foreach (var c in text.Replace("\r\n", "\n").Replace('\r', '\n'))
            sb.Append(c is >= '٠' and <= '٩' ? (char)('0' + (c - '٠'))
                : c is >= '۰' and <= '۹' ? (char)('0' + (c - '۰')) : c);
        return sb.ToString();
    }

    public static bool MentionsAllergy(string text) => text.Length > 0 && AllergyAny().IsMatch(text);
    public static bool MentionsHealth(string text) =>
        text.Length > 0 && (DeniesConditions().IsMatch(text) || text.Split('\n').Any(l => SpokenFacts.FactsOf(l).Any(f => f.Contains("cond:"))));

    public static IReadOnlyList<string> Conflicts(SpokenFacts spoken, MedicalHistoryEntry? history, int? tooth, string? bookingReason = null)
    {
        var said = spoken.Clauses.Where(c => !c.Question).ToList();
        var conflicts = new List<string>();

        var deniesAllergy = said.Any(c => c.Facts.Contains("no:allergy"));
        var reportsAllergy = said.Any(c => c.Facts.Contains("allergy"));
        if (deniesAllergy && history?.AllergyStatus == AllergyStatus.Known)
            conflicts.Add($"the patient said they have no allergies, but the record lists {string.Join(", ", history.Allergies)}.");
        if (reportsAllergy && history?.AllergyStatus == AllergyStatus.None)
            conflicts.Add("the patient mentioned an allergy, but the record says no known allergies.");
        if (deniesAllergy && reportsAllergy)
            conflicts.Add("the patient both denied and mentioned an allergy.");

        var deniesConditions = said.Any(c => c.Facts.Contains("no:cond:illness") || DeniesConditions().IsMatch(c.Text));
        var reportsCondition = said.Any(c => c.Facts.Any(f => f.StartsWith("cond:")));
        if (deniesConditions && history is { Conditions.Length: > 0 })
            conflicts.Add($"the patient said they have no medical conditions, but the record lists {string.Join(", ", history.Conditions)}.");
        if (reportsCondition && history is { Conditions.Length: 0 })
            conflicts.Add("the patient mentioned a medical condition, but the record lists none.");
        if (deniesConditions && reportsCondition)
            conflicts.Add("the patient both denied and mentioned a medical condition.");

        var sides = said.SelectMany(c => c.Facts).Where(f => f.StartsWith("side:")).ToHashSet();
        bool left = sides.Contains("side:left"), right = sides.Contains("side:right"), upper = sides.Contains("side:upper"), lower = sides.Contains("side:lower");
        if (left && right) conflicts.Add("the patient mentioned both the left and the right side.");
        if (upper && lower) conflicts.Add("the patient mentioned both the upper and the lower jaw.");
        if (tooth is { } t && Fdi.IsValid(t))
        {
            var q = t / 10;
            bool toothUpper = q is 1 or 2 or 5 or 6, toothRight = q is 1 or 4 or 5 or 8;
            var where = $"tooth {t} is {(toothUpper ? "upper" : "lower")} {(toothRight ? "right" : "left")}";
            if (left != right && left == toothRight) conflicts.Add($"the patient described the {(left ? "left" : "right")} side, but {where}.");
            if (upper != lower && upper != toothUpper) conflicts.Add($"the patient described the {(upper ? "upper" : "lower")} jaw, but {where}.");
        }

        // The booking reason may name another side than the patient does now; the summary can quote either.
        var booked = SideWords(bookingReason ?? "");
        bool bookedLeft = booked.Contains("left"), bookedUpper = booked.Contains("upper");
        if (left != right && bookedLeft != booked.Contains("right") && left != bookedLeft)
            conflicts.Add($"the patient described the {(left ? "left" : "right")} side, but the booking reason says {(bookedLeft ? "left" : "right")}.");
        if (upper != lower && bookedUpper != booked.Contains("lower") && upper != bookedUpper)
            conflicts.Add($"the patient described the {(upper ? "upper" : "lower")} jaw, but the booking reason says {(bookedUpper ? "upper" : "lower")}.");
        if (spoken.Onsets.Count > 1)
            conflicts.Add($"the patient gave more than one time for when it started ({string.Join("; ", spoken.Onsets.Select(SpokenFacts.Label))}).");
        return conflicts;
    }

    /// <summary>Sides of the mouth a text names in words: left, right, upper, lower (English and Arabic).</summary>
    public static HashSet<string> SideWords(string text)
    {
        var sides = new HashSet<string>();
        if (Left().IsMatch(text)) sides.Add("left");
        if (Right().IsMatch(text)) sides.Add("right");
        if (Upper().IsMatch(text)) sides.Add("upper");
        if (Lower().IsMatch(text)) sides.Add("lower");
        return sides;
    }

    /// <summary>Sides implied by the teeth a text names (FDI quadrant).</summary>
    public static HashSet<string> ToothSides(string text)
    {
        var sides = new HashSet<string>();
        foreach (Match m in DocumentedTooth().Matches(text))
            if (int.TryParse(m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value, out var t) && Fdi.IsValid(t))
            {
                var q = t / 10;
                sides.Add(q is 1 or 2 or 5 or 6 ? "upper" : "lower");
                sides.Add(q is 1 or 4 or 5 or 8 ? "right" : "left");
            }
        return sides;
    }

    [GeneratedRegex(@"\btooth (?:\(FDI\): )?(\d{2})\b|\(tooth (\d{2})\)")]
    private static partial Regex DocumentedTooth();

    [GeneratedRegex(@"\ballerg\w*|\bnkda\b|حساسي", RegexOptions.IgnoreCase)]
    private static partial Regex AllergyAny();

    [GeneratedRegex(@"\bno (?:other )?(?:medical|health|chronic)\s+(?:problems?|conditions?|issues?|diseases?|history)\b|\b(?:i'?m|i am) (?:healthy|fit|in good health)\b|\bno (?:illness|diseases?)\b|(?:^|\s)(?:لا|ليس|ما|مش|مفيش|معنديش|ماعنديش|ولا)\s+[^.،\n]{0,25}(?:أمراض|امراض|مرض)|بصحة جيدة|صحتي (?:كويسة|جيدة|تمام)", RegexOptions.IgnoreCase)]
    private static partial Regex DeniesConditions();

    [GeneratedRegex(@"(?<!\b(?:I|we|he|she|they|just|had|have|has)\s+)\bleft\b|يسار|يسرى|يسري|الأيسر|الايسر|شمال", RegexOptions.IgnoreCase)]
    private static partial Regex Left();

    [GeneratedRegex(@"(?<!\b(?:all|that's|thats|you're|is)\s+)\bright\b(?!\s+(?:now|away|after|before|there|here))|يمين|يمنى|يمني|الأيمن|الايمن", RegexOptions.IgnoreCase)]
    private static partial Regex Right();

    [GeneratedRegex(@"\b(?:upper|top)\b|علوي|العليا|فوقاني|(?:اللي|ضرس\p{L}*|الفك|ناحية|ناحيه|على|علي|شمال|يمين|سن[ةه]|قدام|ورا)\s+فوق(?!\p{L})|(?<!\p{L})فوق\s+(?:قدام|ورا|على|علي|ناحية|ناحيه|ال)", RegexOptions.IgnoreCase)]
    private static partial Regex Upper();

    [GeneratedRegex(@"\b(?:lower|bottom)\b|سفلي|السفلى|تحتاني|(?:اللي|ضرس\p{L}*|الفك|ناحية|ناحيه|على|علي|شمال|يمين|سن[ةه]|قدام|ورا)\s+تحت(?!\p{L})|(?<!\p{L})تحت\s+(?:قدام|ورا|على|علي|ناحية|ناحيه)", RegexOptions.IgnoreCase)]
    private static partial Regex Lower();

}
