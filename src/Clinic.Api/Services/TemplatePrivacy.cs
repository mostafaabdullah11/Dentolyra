using System.Text.RegularExpressions;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services;

/// <summary>
/// Templates are reused for many patients (clinic-wide ones by every doctor), so their free text must not carry anything
/// that identifies one patient. This is a conservative screen, not a guarantee: it catches the common slips (a phone
/// number, e-mail, chart code, date, ID number, a registered patient's name or a "Mr./Mrs. Name" phrase) and tells the
/// doctor exactly which field to fix. Matches are never logged or echoed back.
/// </summary>
public static partial class TemplatePrivacy
{
    [GeneratedRegex(@"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", RegexOptions.IgnoreCase)]
    internal static partial Regex Email();

    /// <summary>Eight or more digits, optionally separated by spaces, dots or dashes (phone, national ID, file numbers).</summary>
    [GeneratedRegex(@"(?<![\w])\+?\d(?:[\s.\-]?\d){7,}(?![\w])")]
    internal static partial Regex LongNumber();

    [GeneratedRegex(@"\bP-?\d{3,}\b", RegexOptions.IgnoreCase)]
    internal static partial Regex ChartCode();

    /// <summary>Calendar dates such as 12/03/2026, 3-12-26 or 2026-12-03.</summary>
    [GeneratedRegex(@"\b(?:\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2})\b")]
    internal static partial Regex Date();

    [GeneratedRegex(@"\b(?:Mr|Mrs|Ms|Miss|Mx)\.?\s+\p{Lu}\p{Ll}+")]
    internal static partial Regex Honorific();

    public static string? Kind(string text)
    {
        if (Email().IsMatch(text)) return "an e-mail address";
        if (ChartCode().IsMatch(text)) return "a patient chart code";
        if (Date().IsMatch(text)) return "a date";
        if (LongNumber().IsMatch(text)) return "a phone or ID number";
        if (Honorific().IsMatch(text)) return "a person’s name";
        return null;
    }

    static string Message(string kind) => $"This looks like patient-specific information ({kind}). Templates are reused for other patients: remove it.";

    /// <summary>Adds an error for each field whose text looks patient-specific. <paramref name="fields"/> maps the API field name to its texts.</summary>
    public static async Task Check(ClinicDbContext db, IReadOnlyList<(string Field, IEnumerable<string?> Texts)> fields, Dictionary<string, string[]> errors)
    {
        var all = new List<(string Field, string Text)>();
        foreach (var (field, texts) in fields)
            foreach (var t in texts)
                if (!string.IsNullOrWhiteSpace(t)) all.Add((field, t));

        foreach (var (field, text) in all)
        {
            if (errors.ContainsKey(field)) continue;
            if (Kind(text) is { } kind) errors[field] = [Message(kind)];
        }

        // A registered patient's full name anywhere in the text (case-insensitive; one query over all fields).
        var remaining = all.Where(x => !errors.ContainsKey(x.Field)).ToList();
        if (remaining.Count == 0) return;
        var joined = string.Join("\n", remaining.Select(x => x.Text)).ToLowerInvariant();
        var names = await db.Patients.AsNoTracking()
            .Where(p => p.FullName.Length >= 5 && joined.Contains(p.FullName.ToLower()))
            .Select(p => p.FullName.ToLower()).Take(20).ToListAsync();
        if (names.Count == 0) return;
        foreach (var (field, text) in remaining)
        {
            if (errors.ContainsKey(field)) continue;
            var lower = text.ToLowerInvariant();
            if (names.Any(lower.Contains)) errors[field] = [Message("a patient’s name")];
        }
    }
}
