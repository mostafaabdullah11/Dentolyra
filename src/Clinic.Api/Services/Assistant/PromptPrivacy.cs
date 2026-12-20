using System.Text.RegularExpressions;

namespace Clinic.Api.Services.Assistant;

/// <summary>
/// Removes identifiers from the free text that goes into the assistant's prompt (booking reason, notes, free-text
/// complaints and findings, …). The structured facts never carry identifiers; this covers what a person typed.
/// Same patterns as the template privacy screen, plus the patient's and the booker's own names. Conservative, not a
/// guarantee: it cannot recognise every way a person might be described.
/// </summary>
public static partial class PromptPrivacy
{
    [GeneratedRegex(@"\b[A-Z]-[A-Z0-9]{6}\b")]
    private static partial Regex BookingReference();

    /// <summary>Names introduced in speech ("my name is …", "اسمي …", Arabic honorifics); keeps the lead-in words.</summary>
    [GeneratedRegex(@"(\b(?:my name is|I am called|I'm called|call me)\s+|(?:اسمي|إسمي|أنا اسمي|انا اسمي|السيد|السيدة|الأستاذ|الاستاذ|الأستاذة|الاستاذة|مدام)\s+)\p{L}+(?:\s+\p{Lu}\p{Ll}+)?", RegexOptions.IgnoreCase)]
    private static partial Regex SpokenName();

    /// <summary>Name tokens to remove: the full names and each part of three letters or more.</summary>
    public static string[] NameTokens(params string?[] names) =>
    [
        .. names.Where(n => !string.IsNullOrWhiteSpace(n)).Select(n => n!.Trim())
            .SelectMany(n => new[] { n }.Concat(Regex.Split(n, @"[^\p{L}']+")))
            .Where(t => t.Count(char.IsLetter) >= 3)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderByDescending(t => t.Length),
    ];

    public static string Redact(string text, IReadOnlyList<string> nameTokens)
    {
        if (string.IsNullOrWhiteSpace(text)) return text;
        var s = TemplatePrivacy.Email().Replace(text, "[email]");
        s = BookingReference().Replace(s, "[reference]");
        s = TemplatePrivacy.ChartCode().Replace(s, "[chart code]");
        s = TemplatePrivacy.Date().Replace(s, "[date]");
        s = TemplatePrivacy.LongNumber().Replace(s, "[number]");
        s = TemplatePrivacy.Honorific().Replace(s, "[name]");
        s = SpokenName().Replace(s, m => m.Groups[1].Value + "[name]");
        foreach (var token in nameTokens)
            s = Regex.Replace(s, $@"(?<!\p{{L}}){Regex.Escape(token)}(?!\p{{L}})", "[name]", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        return s;
    }
}
