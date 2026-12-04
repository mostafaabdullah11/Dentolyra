using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Clinic.Domain;

namespace Clinic.Api.Services.Assistant;

/// <summary>What the doctor sees after generation (all fields editable before approval).</summary>
public sealed record AssistantDraft(
    string Summary, string Subjective, string Objective, string Assessment, string Plan,
    string[] MissingInformation, string[] SuggestedQuestions, string[] SafetyWarnings);

/// <summary>
/// Builds a de-identified prompt from documented facts, runs the local model and checks its answer.
/// It never decides anything: the doctor edits and approves every word.
/// </summary>
public static class ClinicalAssistant
{
    public const string SystemPrompt = """
        You are a documentation assistant for a dentist. You organise information the dentist has ALREADY recorded.
        Strict rules:
        - Use ONLY the facts given. Never invent symptoms, findings, test results, history or teeth.
        - Do NOT diagnose. Do NOT name medications, doses or prescriptions. Do NOT recommend treatment.
        - "summary": 2-3 plain sentences describing the patient and today's documented complaint and findings.
        - "subjective": the patient-reported complaints and reason for visit. "objective": the documented findings and tooth-chart findings.
        - "assessment": only the assessment category and severity the dentist selected, or "Not recorded".
        - "plan": only the planned steps the dentist entered, or "Not recorded".
        - "missingInformation": one short item for EACH line in the section NOT YET DOCUMENTED, and nothing else.
          Never list anything from the DOCUMENTED section.
        - "suggestedQuestions": 2 to 4 short, neutral questions the dentist could ask the patient about the documented
          complaints (onset, duration, triggers, relief) or about the NOT YET DOCUMENTED items. One question per item.
        - Be concise. Plain English.
        Reply with ONE JSON object only with keys: summary, subjective, objective, assessment, plan, missingInformation, suggestedQuestions.
        """;

    /// <summary>
    /// Facts only, no identifiers (no name, phone, email, date of birth or patient code), split into what is documented and
    /// what is not yet documented so a small model cannot confuse the two.
    /// </summary>
    public static string BuildFacts(Visit visit, Appointment appointment, Patient patient, MedicalHistoryEntry? history, IReadOnlyList<Visit> previous, DateOnly today) =>
        Ground(visit, appointment, patient, history, previous, today).Facts;

    /// <summary>The facts for the prompt plus the ground truth used to validate the answer.</summary>
    public sealed record Grounding(string Facts, IReadOnlyList<string> Missing, bool HasPlan, bool HasAssessment);

    public static Grounding Ground(Visit visit, Appointment appointment, Patient patient, MedicalHistoryEntry? history, IReadOnlyList<Visit> previous, DateOnly today)
    {
        var documented = new List<string>();
        var missing = new List<string>();
        void Fact(string label, string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) missing.Add(label);
            else documented.Add($"{label}: {value}");
        }

        int? age = patient.DateOfBirth is { } dob ? today.Year - dob.Year - (today < dob.AddYears(today.Year - dob.Year) ? 1 : 0) : null;
        Fact("Patient age", age is null ? null : $"{age} years");
        Fact("Allergy status", history?.AllergyStatus switch
        {
            AllergyStatus.Known => $"allergic to {string.Join(", ", history.Allergies)}",
            AllergyStatus.None => "no known allergies",
            _ => null,
        });
        Fact("Medical conditions", history is null ? null : history.Conditions.Length > 0 ? string.Join(", ", history.Conditions) : "none reported");
        Fact("Medical history reviewed with the patient today", visit.HistoryReviewedAt is null ? null : "yes");
        Fact("Reason for visit (patient, at booking)", appointment.Reason);
        Fact("Chief complaints", List(visit.Complaints));
        Fact("Observed findings", List(visit.Findings));
        Fact("Assessment category", visit.Category);
        Fact("Severity", visit.Severity);
        Fact("Affected tooth (FDI)", visit.Tooth?.ToString());
        if (visit.ToothFindings.Count > 0) documented.Add("Tooth chart: " + string.Join("; ", visit.ToothFindings.Select(f => $"tooth {f.Tooth} {f.Finding}")));
        if (visit.TreatmentSteps.Count == 0) documented.Add("Planned steps: none entered yet (plan must be \"Not recorded\")");
        if (visit.TreatmentSteps.Count > 0) documented.Add("Planned steps: " + string.Join("; ", visit.TreatmentSteps.Select(t => t.Procedure + (t.Tooth is { } th ? $" (tooth {th})" : ""))));
        if (!string.IsNullOrWhiteSpace(visit.Notes)) documented.Add($"Dentist's notes: {visit.Notes}");
        foreach (var p in previous.Take(5))
            documented.Add($"Previous visit {DateOnly.FromDateTime((p.SignedAt ?? p.OpenedAt).UtcDateTime):yyyy-MM-dd}: {p.Category ?? "no assessment"}" +
                           (p.TreatmentSteps.Count > 0 ? $"; steps {string.Join(", ", p.TreatmentSteps.Select(t => t.Procedure))}" : ""));

        var sb = new StringBuilder();
        sb.AppendLine("DOCUMENTED:");
        foreach (var d in documented) sb.AppendLine($"- {d}");
        sb.AppendLine();
        sb.AppendLine("NOT YET DOCUMENTED:");
        if (missing.Count == 0) sb.AppendLine("- (nothing)");
        foreach (var m in missing) sb.AppendLine($"- {m}");
        return new Grounding(sb.ToString(), missing, visit.TreatmentSteps.Count > 0, !string.IsNullOrWhiteSpace(visit.Category));

        static string? List(string[] items) => items.Length > 0 ? string.Join(", ", items) : null;
    }

    /// <summary>Reads the model's JSON answer. Returns null if it is not usable (the caller reports an error — nothing is made up).</summary>
    public static AssistantDraft? Parse(string raw)
    {
        var start = raw.IndexOf('{');
        var end = raw.LastIndexOf('}');
        if (start < 0 || end <= start) return null;
        try
        {
            using var doc = JsonDocument.Parse(raw[start..(end + 1)], new JsonDocumentOptions { AllowTrailingCommas = true });
            var root = doc.RootElement;
            string S(string key) => root.TryGetProperty(key, out var v) ? (v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : v.ToString()).Trim() : "";
            string[] A(string key)
            {
                if (!root.TryGetProperty(key, out var v)) return [];
                if (v.ValueKind == JsonValueKind.Array)
                    return v.EnumerateArray().Select(x => (x.ValueKind == JsonValueKind.String ? x.GetString() : x.ToString())?.Trim() ?? "").Where(x => x.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).Take(10).ToArray();
                // Tolerate a single string with numbered/bulleted items instead of a list.
                return v.ValueKind == JsonValueKind.String
                    ? Regex.Split(v.GetString() ?? "", @"(?:^|\s)(?:\d+[.)]|[-•])\s+|\n+").Select(x => x.Trim()).Where(x => x.Length > 2).Take(10).ToArray()
                    : [];
            }
            var draft = new AssistantDraft(Clip(S("summary"), 800), Clip(S("subjective"), 800), Clip(S("objective"), 800), Clip(S("assessment"), 600), Clip(S("plan"), 600),
                A("missingInformation"), A("suggestedQuestions"), []);
            if (draft.Summary.Length == 0 && draft.Subjective.Length == 0 && draft.MissingInformation.Length == 0) return null;
            return draft with { SafetyWarnings = SafetyWarnings(draft) };
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static readonly Regex Medication = new(@"\b(\d+\s?mg|tablets?|capsules?|prescri\w*|antibiotic\w*|amoxicillin|ibuprofen|paracetamol|acetaminophen|penicillin\s+v|metronidazole|dose|dosage)\b", RegexOptions.IgnoreCase);
    private static readonly Regex Diagnostic = new(@"\b(diagnos\w*|likely has|consistent with|suggests? (a|an)?\s?\w+itis)\b", RegexOptions.IgnoreCase);

    /// <summary>
    /// Transparent output checks (not AI): flag wording the assistant is not allowed to produce so the doctor can remove it.
    /// Nothing is silently changed.
    /// </summary>
    public static string[] SafetyWarnings(AssistantDraft d, Grounding? g = null)
    {
        var warnings = new List<string>();
        if (g is not null && !g.HasPlan && !IsEmpty(d.Plan)) warnings.Add("The plan mentions steps you have not entered. Edit or clear it before approving.");
        if (g is not null && !g.HasAssessment && !IsEmpty(d.Assessment)) warnings.Add("The assessment mentions something you have not selected. Edit or clear it before approving.");
        var generated = string.Join(" ", d.Summary, d.Subjective, d.Objective, d.Assessment, d.Plan);
        if (Medication.IsMatch(generated)) warnings.Add("Contains medication or prescription wording. The assistant may not prescribe — remove it unless you entered it yourself.");
        if (Diagnostic.IsMatch(generated)) warnings.Add("Contains diagnostic wording. Only you make a diagnosis — check it against what you recorded.");
        return [.. warnings];
    }

    private static bool IsEmpty(string s) => s.Length == 0 || s.Equals("Not recorded", StringComparison.OrdinalIgnoreCase) || s.Equals("none", StringComparison.OrdinalIgnoreCase) || s.StartsWith("Not ", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Validates the answer against the visit's own data (transparent check, not AI): missing-information items must refer to a field
    /// that is actually undocumented; plan/assessment text the doctor never entered is flagged.
    /// </summary>
    public static AssistantDraft Validate(AssistantDraft d, Grounding g)
    {
        static HashSet<string> Words(string s) => [.. Regex.Matches(s.ToLowerInvariant(), "[a-z]{3,}").Select(m => m.Value).Where(w => w is not ("the" or "and" or "not" or "yet" or "with" or "patient" or "today"))];
        var missingWords = g.Missing.Select(Words).ToList();
        var missing = d.MissingInformation.Where(item => missingWords.Any(mw => mw.Overlaps(Words(item)))).ToArray();
        var checkedDraft = d with { MissingInformation = missing };
        return checkedDraft with { SafetyWarnings = SafetyWarnings(checkedDraft, g) };
    }

    private static string Clip(string s, int max) => s.Length > max ? s[..max] : s;
}
