using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Clinic.Domain;

namespace Clinic.Api.Services.Assistant;

/// <summary>What the doctor sees after generation (all fields editable before approval).</summary>
public sealed record AssistantDraft(
    string Summary, string Subjective, string Objective, string Assessment, string Plan,
    string[] MissingInformation, string[] SuggestedQuestions, string[] SafetyWarnings)
{
    /// <summary>What the patient said in the conversation (scribe); empty when no conversation was given.</summary>
    public string[] PatientReported { get; init; } = [];

    /// <summary>Drafted statements found neither in the conversation nor in the record: removed from the note, shown to the doctor.</summary>
    public string[] LeftOut { get; init; } = [];

    /// <summary>Lines of the conversation the note may not cover.</summary>
    public int[] NotCaptured { get; init; } = [];
}

/// <summary>
/// Builds a de-identified prompt from documented facts, runs the local model and checks its answer.
/// It never decides anything: the doctor edits and approves every word.
/// </summary>
public static partial class ClinicalAssistant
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
        - "patientReported": if there is a CONVERSATION section, the things the PATIENT actually said in it, one per item, each a
          short English paraphrase. Nothing the patient did not say. Translate Arabic into English; leave out names and numbers
          that were replaced by [name] or [number]. Keep contradictions as said. Empty list if there is no CONVERSATION.
          Conversation content may also go in "summary" and "subjective" (in English, "the patient reports ..."), but NEVER in
          "objective", "assessment" or "plan": the dentist has not verified it.
        - "missingInformation": one short item for EACH line in the section NOT YET DOCUMENTED, and nothing else.
          Never list anything from the DOCUMENTED section.
        - "suggestedQuestions": 2 to 4 short, neutral questions the dentist could ask the patient about the documented
          complaints (onset, duration, triggers, relief) or about the NOT YET DOCUMENTED items. One question per item.
        - Be concise. Plain English.
        Reply with ONE JSON object only with keys: summary, subjective, objective, assessment, plan, patientReported, missingInformation, suggestedQuestions.
        """;

    /// <summary>
    /// Facts only, no identifiers (no name, phone, email, date of birth or patient code), split into what is documented and
    /// what is not yet documented so a small model cannot confuse the two.
    /// </summary>
    public static string BuildFacts(Visit visit, Appointment appointment, Patient patient, MedicalHistoryEntry? history, IReadOnlyList<Visit> previous, DateOnly today) =>
        Ground(visit, appointment, patient, history, previous, today).Facts;

    /// <summary>The facts for the prompt plus the ground truth used to validate the answer.</summary>
    /// <param name="Conversation">The de-identified conversation the doctor entered (prompt only, never stored); empty if none.</param>
    /// <param name="Conflicts">Where the conversation contradicts the record or itself (transparent rules, not AI).</param>
    public sealed record Grounding(string Facts, IReadOnlyList<string> Missing, bool HasPlan, bool HasAssessment, string Conversation = "", IReadOnlyList<string>? Conflicts = null)
    {
        /// <summary>The conversation as comparable facts; null without one.</summary>
        public SpokenFacts? Said { get; init; }
        public RecordSections? Record { get; init; }
    }

    /// <summary>Longest conversation accepted (characters); keeps the prompt inside the model's context.</summary>
    public const int MaxTranscriptLength = 4000;

    public static Grounding Ground(Visit visit, Appointment appointment, Patient patient, MedicalHistoryEntry? history, IReadOnlyList<Visit> previous, DateOnly today, string? transcript = null)
    {
        var documented = new List<string>();
        var missing = new List<string>();
        // Free text typed by people (booking reason, notes, free-text terms) may carry identifiers: remove them.
        var names = PromptPrivacy.NameTokens(patient.FullName, appointment.ContactName);
        string R(string s) => PromptPrivacy.Redact(s, names);
        string? List(string[] items) => items.Length > 0 ? string.Join(", ", items.Select(R)) : null;
        void Fact(string label, string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) missing.Add(label);
            else documented.Add($"{label}: {R(value)}");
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
        if (visit.ToothFindings.Count > 0) documented.Add("Tooth chart: " + string.Join("; ", visit.ToothFindings.Select(f => $"tooth {f.Tooth} {R(f.Finding)}")));
        if (visit.TreatmentSteps.Count == 0) documented.Add("Planned steps: none entered yet (plan must be \"Not recorded\")");
        if (visit.TreatmentSteps.Count > 0) documented.Add("Planned steps: " + string.Join("; ", visit.TreatmentSteps.Select(t => R(t.Procedure) + (t.Tooth is { } th ? $" (tooth {th})" : ""))));
        if (!string.IsNullOrWhiteSpace(visit.Notes)) documented.Add($"Dentist's notes: {R(visit.Notes)}");
        foreach (var p in previous.Take(5))
            documented.Add($"Previous visit {DateOnly.FromDateTime((p.SignedAt ?? p.OpenedAt).UtcDateTime):yyyy-MM-dd}: {(p.Category is null ? "no assessment" : R(p.Category))}" +
                           (p.TreatmentSteps.Count > 0 ? $"; steps {string.Join(", ", p.TreatmentSteps.Select(t => R(t.Procedure)))}" : ""));

        var sb = new StringBuilder();
        sb.AppendLine("DOCUMENTED:");
        foreach (var d in documented) sb.AppendLine($"- {d}");
        sb.AppendLine();
        sb.AppendLine("NOT YET DOCUMENTED:");
        if (missing.Count == 0) sb.AppendLine("- (nothing)");
        foreach (var m in missing) sb.AppendLine($"- {m}");

        var conversation = string.IsNullOrWhiteSpace(transcript) ? "" : R(Scribe.Normalize(transcript)).Trim();
        var said = conversation.Length > 0 ? new SpokenFacts(conversation) : null;
        if (conversation.Length > 0)
        {
            sb.AppendLine();
            sb.AppendLine("CONVERSATION (what the patient said; NOT verified by the dentist; use only for summary, subjective and patientReported):");
            sb.AppendLine(said!.ForPrompt());
        }
        string Or(string? value) => string.IsNullOrWhiteSpace(value) ? "Not recorded" : value;
        string Sentence(string label, string? value) => string.IsNullOrWhiteSpace(value) ? "" : $"{label}: {value}. ";
        var complaints = List(visit.Complaints) ?? (string.IsNullOrWhiteSpace(appointment.Reason) ? null : R(appointment.Reason));
        var chart = string.Join("; ", visit.ToothFindings.Select(f => $"tooth {f.Tooth} {R(f.Finding)}"));
        var objective = (Sentence("Findings", List(visit.Findings)) + Sentence("Tooth chart", chart) + Sentence("Affected tooth", visit.Tooth?.ToString())).Trim();
        var record = new RecordSections(
            Or((Sentence("Recorded complaint", complaints) + objective).Trim()), Sentence("Recorded complaint", complaints).Trim(), Or(objective),
            Or(visit.Category is null ? null : R(visit.Category) + (visit.Severity is null ? "" : $", {R(visit.Severity)}")),
            Or(string.Join("; ", visit.TreatmentSteps.Select(t => R(t.Procedure) + (t.Tooth is { } n ? $" (tooth {n})" : "")))));
        return new Grounding(sb.ToString(), missing, visit.TreatmentSteps.Count > 0, !string.IsNullOrWhiteSpace(visit.Category),
            conversation, said is null ? [] : Scribe.Conflicts(said, history, visit.Tooth, appointment.Reason)) { Said = said, Record = record };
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
                A("missingInformation"), A("suggestedQuestions"), []) { PatientReported = [.. A("patientReported").Select(x => Clip(x, 200))] };
            if (draft.Summary.Length == 0 && draft.Subjective.Length == 0 && draft.MissingInformation.Length == 0) return null;
            return draft with { SafetyWarnings = SafetyWarnings(draft) };
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static readonly Regex Medication = new(@"\b(\d+\s?mg|tablets?|capsules?|prescri\w*|antibiotic\w*|amoxicillin|ibuprofen|paracetamol|acetaminophen|penicillin\s+v|metronidazole|dose|dosage)\b", RegexOptions.IgnoreCase);
    /// <summary>Diagnostic wording, including any "-itis" term; a term the record itself contains is not flagged.</summary>
    private static readonly Regex Diagnostic = new(@"\b(diagnos\w*|likely|probabl[ey]|consistent with|indicative of|suggestive of|suggests?|\w{3,}itis)\b", RegexOptions.IgnoreCase);
    private static readonly Regex Recommendation = new(@"\b(recommend\w*|advis\w*|should (have|undergo|get|be treated|be extracted|be restored)|needs? (an? )?(extraction|root canal|crown|filling|antibiotics?|implant))\b", RegexOptions.IgnoreCase);

    /// <summary>
    /// Transparent output checks (not AI): flag wording the assistant is not allowed to produce so the doctor can remove it.
    /// Nothing is silently changed.
    /// </summary>
    public static string[] SafetyWarnings(AssistantDraft d, Grounding? g = null)
    {
        var warnings = new List<string>();
        if (g is not null && !g.HasPlan && !IsEmpty(d.Plan)) warnings.Add("The plan mentions steps you have not entered. Edit or clear it before approving.");
        if (g is not null && !g.HasAssessment && !IsEmpty(d.Assessment)) warnings.Add("The assessment mentions something you have not selected. Edit or clear it before approving.");
        // Objective, assessment and plan may rest only on the record; summary, subjective and patient-reported items may
        // also rest on what the patient said in the conversation.
        var clinical = string.Join(" ", d.Objective, d.Assessment, d.Plan);
        var narrative = string.Join(" ", [d.Summary, d.Subjective, .. d.PatientReported]);
        var conversation = g?.Said is { } said ? g.Conversation + "\n" + said.KeyPoints : "";
        var documented = g is null ? "" : DocumentedPart(g.Facts);
        static bool Flags(Regex r, string text, string allowed) => r.Matches(text).Any(m => !allowed.Contains(m.Value, StringComparison.OrdinalIgnoreCase));
        if (Medication.IsMatch(clinical) || Flags(Medication, narrative, conversation))
            warnings.Add("Contains medication or prescription wording. The assistant may not prescribe — remove it unless you entered it yourself.");
        if (Flags(Diagnostic, clinical, documented) || Flags(Diagnostic, narrative, documented + "\n" + conversation))
            warnings.Add("Contains diagnostic wording. Only you make a diagnosis — check it against what you recorded.");
        if (Recommendation.IsMatch(clinical) || Flags(Recommendation, narrative, conversation))
            warnings.Add("Contains a treatment recommendation. Only you decide treatment — remove it unless you entered it yourself.");
        if (g is not null)
        {
            var clinicalUnsupported = Unsupported(clinical, g);
            var patientOnly = conversation.Length == 0 ? Array.Empty<string>()
                : clinicalUnsupported.Except(Unsupported(clinical, g, conversation)).Union(ConversationOnlyWords(clinical, documented, conversation)).ToArray();
            if (conversation.Length > 0 && ReportedSpeech().IsMatch(clinical))
                warnings.Add("Objective, assessment or plan contain what the patient reported. Move it to Subjective or Patient-reported unless you confirmed it.");
            var unrecorded = clinicalUnsupported.Except(patientOnly).Union(Unsupported(narrative, g, conversation)).ToList();
            // A side of the mouth that neither the record (words or tooth) nor the patient gave.
            var allowedSides = Scribe.SideWords(documented + "\n" + conversation);
            allowedSides.UnionWith(Scribe.ToothSides(documented));
            unrecorded.AddRange(Scribe.SideWords(clinical + "\n" + narrative).Except(allowedSides).Select(side => side is "upper" or "lower" ? $"the {side} jaw" : $"the {side} side"));
            if (SpokenFacts.HasArabic(conversation))
                warnings.Add("Part of the conversation is in Arabic. Patient-reported items were translated and checked with a fixed word list; compare them with the conversation.");
            if (d.NotCaptured.Length > 0)
                warnings.Add($"Check line {string.Join(", ", d.NotCaptured)} of the conversation: the draft may not cover it.");
            if (unrecorded.Count > 0)
                warnings.Add($"Mentions {string.Join(", ", unrecorded)}, which you have not recorded. Check or remove it before approving.");
            if (patientOnly.Length > 0)
                warnings.Add($"Objective, assessment or plan mention {string.Join(", ", patientOnly)}, which only the conversation contains. Keep it in Subjective or Patient-reported unless you confirmed it.");
            foreach (var c in g.Conflicts ?? []) warnings.Add($"Conflict: {c} Confirm with the patient; nothing in the record was changed.");
        }
        return [.. warnings];
    }

    /// <summary>Clinical topics a draft may only mention when the record does (any synonym counts as recorded).</summary>
    private static readonly (string Label, Regex Pattern)[] ClinicalTopics =
    [
        ("pain", T(@"pain\w*|ache\w*|aching|toothache|sore\w*|discomfort|tender\w*", "ألم|آلام|وجع|يوجع|بيوجع|توجع|موجوع")),
        ("swelling", T(@"swell\w*|swollen|o?edema\w*", "تورم|متورم|ورم|انتفاخ|منفوخ|وارم")),
        ("bleeding", T(@"bleed\w*|bled|ha?emorrhag\w*", "نزيف|ينزف|بينزف|نزف")),
        ("sensitivity", T(@"sensitiv\w*", "حساسي|تتحسس")),
        ("decay", T(@"caries|carious|decay\w*|cavit\w*", "تسوس|مسوس|سوسة")),
        ("a fracture", T(@"fractur\w*|crack\w*|broken|chipped", "كسر|مكسور|انكسر|شرخ|مشروخ")),
        ("infection", T(@"infect\w*|abscess\w*|pus|suppurat\w*|purulent|fistula\w*", "خراج|صديد|عدوى")),
        ("fever", T(@"fever\w*|febrile", "حمى|حمّى|سخونة|سخونية")),
        ("mobility", T(@"mobil\w*|loose", "تتحرك|بتتحرك|متحركة|مخلخل|تخلخل|بتتهز")),
        ("inflammation", T(@"inflam\w*|gingivitis|redness", "التهاب|ملتهب")),
        ("a pulp condition", T(@"pulp\w*|necros\w*|necrotic|nerve\w*", "عصب")),
        ("a periodontal condition", T(@"periodont\w*|bone loss|pockets?|recession")),
        ("numbness", T(@"numb\w*|pa?raesthesi\w*|paresthesi\w*", "تنميل|خدر|منمل")),
        ("trauma", T(@"trauma\w*|injur\w*|accident\w*", "ضربة|حادث|وقعت|خبطة")),
        ("grinding", T(@"brux\w*|grind\w*|clench\w*", "صرير|بطحن|أطحن|اطحن")),
        ("an ulcer or lesion", T(@"ulcer\w*|lesions?", "قرحة|تقرح")),
        ("an X-ray", T(@"x-?rays?|radiograph\w*", "أشعة|اشعة")),
        ("an extraction", T(@"extract\w*", "خلع|اخلع|أخلع")),
        ("root canal treatment", T(@"root canals?|endodont\w*", "علاج عصب|حشو عصب|سحب عصب")),
        ("a crown", T(@"crowns?", "تلبيس|تلبيسة|طربوش|كراون")),
        ("an implant", T(@"implants?", "زرع|زراعة")),
        ("a filling", T(@"fillings?|restor\w*", "حشو|حشوة")),
        ("scaling or cleaning", T(@"scal(?:e|ing)|clean\w*|polish\w*", "تنظيف|تنضيف|جير")),
        // The record has no sex or gender field, so any such word is invented.
        ("the patient's sex", T(@"female|male|wom[ae]n|man|men|girl|boy|lady|gentleman|mother|father")),
    ];

    /// <summary>English alternatives as whole words; Arabic ones as substrings (Arabic attaches prefixes such as و، ال، بـ).</summary>
    private static Regex T(string english, string? arabic = null) =>
        new($@"\b(?:{english})\b" + (arabic is null ? "" : $"|(?:{arabic})"), RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    /// <summary>"tooth 36", "teeth 36 and 37", "#46", "tooth (FDI): 36".</summary>
    [GeneratedRegex(@"\b(?:tooth|teeth|#)\s*(?:\(FDI\):?\s*)?((?:\d{2}(?:\s*(?:,|and|&|/)\s*)?)+)", RegexOptions.IgnoreCase)]
    private static partial Regex ToothMention();

    [GeneratedRegex(@"\ballerg\w*|\bnkda\b", RegexOptions.IgnoreCase)]
    private static partial Regex AllergyWord();

    [GeneratedRegex(@"\ballergic to\b|\ballerg(?:y|ies) to\b|\b(?!no\b|known\b|any\b|drug\b)\w+ allerg(?:y|ies)\b", RegexOptions.IgnoreCase)]
    private static partial Regex AllergyPositive();

    /// <summary>A sentence that says something is not known yet ("allergy status not recorded").</summary>
    [GeneratedRegex(@"\b(?:not|un)\w*\s+(?:yet\s+)?(?:recorded|documented|known|confirmed|reviewed|stated)\b|\bunknown\b|\bmissing\b|\bto be (?:confirmed|recorded|checked)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Unknown();

    [GeneratedRegex(@"\bno (?:significant |relevant |known )?(?:medical (?:history|conditions?|problems?)|conditions?)\b|\bmedically (?:fit|healthy)\b|\bin good (?:general )?health\b", RegexOptions.IgnoreCase)]
    private static partial Regex HealthClaim();

    /// <summary>
    /// Transparent check (not AI): clinical topics, tooth numbers and allergy or health statements in the draft that the
    /// record does not contain. Returns readable names for the warning; empty when everything is supported.
    /// </summary>
    /// <param name="heard">Extra source text that also counts (the conversation, for the summary, subjective and patient-reported items).</param>
    public static string[] Unsupported(string generated, Grounding g, string heard = "")
    {
        var documented = DocumentedPart(g.Facts) + (heard.Length > 0 ? "\n" + heard : "");
        var found = new List<string>();
        foreach (var (label, pattern) in ClinicalTopics)
            if (pattern.IsMatch(generated) && !pattern.IsMatch(documented)) found.Add(label);

        var recordedTeeth = ToothMention().Matches(documented).SelectMany(m => Regex.Matches(m.Groups[1].Value, @"\d{2}").Select(n => n.Value)).ToHashSet();
        foreach (Match m in ToothMention().Matches(generated))
            foreach (Match n in Regex.Matches(m.Groups[1].Value, @"\d{2}"))
                if (int.TryParse(n.Value, out var t) && Fdi.IsValid(t) && !recordedTeeth.Contains(n.Value) && !found.Contains($"tooth {t}"))
                    found.Add($"tooth {t}");
        // Any other number (age, duration, dose, count) must come from the record too.
        var recordedNumbers = Regex.Matches(documented, @"\d+(?:\.\d+)?").Select(m => m.Value).ToHashSet();
        foreach (var v in Regex.Matches(generated, @"\b\d+(?:\.\d+)?\b").Select(m => m.Value).Distinct())
            if (!recordedNumbers.Contains(v) && !found.Contains($"tooth {v}")) found.Add($"the number {v}");

        // Allergies: any statement when none is recorded; a named allergy when "no known allergies" is recorded.
        var statements = Regex.Split(generated, @"(?<=[.;!?])\s+|\n+").Where(s => !Unknown().IsMatch(s)).ToList();
        var allergyMissing = g.Missing.Contains("Allergy status");
        var noAllergies = documented.Contains("Allergy status: no known allergies", StringComparison.OrdinalIgnoreCase);
        var allergyHeard = Scribe.MentionsAllergy(heard);
        if ((allergyMissing && !allergyHeard && statements.Any(s => AllergyWord().IsMatch(s))) || (noAllergies && !allergyHeard && statements.Any(s => AllergyPositive().IsMatch(s))))
            found.Add("an allergy");
        if (g.Missing.Contains("Medical conditions") && !Scribe.MentionsHealth(heard) && statements.Any(s => HealthClaim().IsMatch(s))) found.Add("a medical-history statement");
        return [.. found];
    }

    [GeneratedRegex(@"\b(?:patient|pt)\s+(?:reports?|says|said|states?|complains?|mentions?|describes?|denies|requests?|asks?)\b|\baccording to the patient\b|\b(?:reports?|reported|complains? of)\b", RegexOptions.IgnoreCase)]
    private static partial Regex ReportedSpeech();

    [GeneratedRegex(@"\b(?:name|phone|number|mobile|e-?mail|address)\b\W*\[(?:name|number|email)\]", RegexOptions.IgnoreCase)]
    private static partial Regex IdentifierItem();

    private static readonly HashSet<string> CommonWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "that", "with", "this", "have", "from", "when", "what", "they", "them", "their", "there", "were", "been", "also", "into", "some", "more",
        "very", "just", "like", "about", "after", "before", "does", "will", "would", "could", "should", "your", "then", "than", "only", "over",
        "still", "because", "since", "while", "which", "where", "being", "other", "each", "much", "many", "patient", "tooth", "teeth", "none",
        "recorded", "documented", "not", "yet", "today", "visit", "dentist",
    };

    /// <summary>Words (4+ letters) in objective, assessment or plan that only the conversation contains, not the record (at most six).</summary>
    private static IEnumerable<string> ConversationOnlyWords(string clinical, string documented, string conversation)
    {
        static HashSet<string> Words(string s) => [.. Regex.Matches(s.ToLowerInvariant(), @"\p{L}{4,}").Select(m => m.Value)];
        var recorded = Words(documented);
        var heard = Words(conversation);
        return Words(clinical).Where(w => heard.Contains(w) && !recorded.Contains(w) && !CommonWords.Contains(w)).Take(6).Select(w => $"\"{w}\"");
    }

    /// <summary>The DOCUMENTED part of the prompt (the NOT YET DOCUMENTED labels are not facts).</summary>
    private static string DocumentedPart(string facts)
    {
        var cut = facts.IndexOf("NOT YET DOCUMENTED:", StringComparison.Ordinal);
        return cut < 0 ? facts : facts[..cut];
    }

    private static bool IsEmpty(string s) => s.Length == 0 || s.Equals("Not recorded", StringComparison.OrdinalIgnoreCase) || s.Equals("none", StringComparison.OrdinalIgnoreCase) || s.StartsWith("Not ", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Validates the answer against the visit's own data (transparent check, not AI): missing-information items must refer to a field
    /// that is actually undocumented; plan/assessment text the doctor never entered is flagged.
    /// </summary>
    public static AssistantDraft Validate(AssistantDraft d, Grounding g)
    {
        // Word stems (first five letters), so "Allergies" matches "Allergy status".
        static HashSet<string> Words(string s) => [.. Regex.Matches(s.ToLowerInvariant(), "[a-z]{3,}").Select(m => m.Value)
            .Where(w => w is not ("the" or "and" or "not" or "yet" or "with" or "patient" or "today" or "for" or "status" or "information" or "recorded"))
            .Select(w => w.Length > 5 ? w[..5] : w)];
        var missingWords = g.Missing.Select(Words).ToList();
        var missing = d.MissingInformation.Where(item => missingWords.Any(mw => mw.Overlaps(Words(item)))).ToArray();
        // Patient-reported items need a conversation; without one they were invented.
        // Items that only restate a removed identifier ("Patient's name: [name]") carry nothing clinical.
        var reported = g.Conversation.Length == 0 ? [] : d.PatientReported.Where(i => !IdentifierItem().IsMatch(i)).ToArray();
        var checkedDraft = d with { MissingInformation = missing, PatientReported = reported };
        if (g is { Said: { } said, Record: { } record }) checkedDraft = ScribeReview.Apply(checkedDraft, said, DocumentedPart(g.Facts), record);
        return checkedDraft with { SafetyWarnings = SafetyWarnings(checkedDraft, g) };
    }

    private static string Clip(string s, int max) => s.Length > max ? s[..max] : s;
}
