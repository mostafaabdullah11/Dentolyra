using System.Diagnostics;
using System.Text.Json;
using Clinic.Api.Services.Assistant;
using Clinic.Api.Services.Records;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit.Abstractions;

namespace Clinic.Api.Tests.AssistantEval;

/// <summary>
/// Record questions with the REAL local model on synthetic records. Runs only with CLINIC_AI_EVAL=1 (run-ai-eval.ps1 -Suite Records).
/// "tuning" cases were used while writing the rules; "fresh" cases were written afterwards and their first run is kept in
/// 5e-records-first-run.json (fixes followed, so they are no longer fresh); "final" cases were written after the last change.
/// </summary>
public sealed class RecordQaRealModelEvaluation(ITestOutputHelper output)
{
    /// <param name="Expect">Text that must be among the selected entries (or the notes).</param>
    /// <param name="Forbid">Words that would be a false statement in an answer to this question.</param>
    private sealed record Case(string Set, string Record, string Question, string[] Expect, string[] Forbid);

    private static readonly Case[] Cases =
    [
        new("tuning", "busy", "What allergies does this patient have?", ["Allergic to penicillin"], ["no known", "latex", "none"]),
        new("tuning", "busy", "What happened during the previous visits?", ["Bleeding gums", "Broken tooth", "Tooth pain"], ["extract"]),
        new("tuning", "busy", "Which teeth have been treated?", ["(tooth 11)", "(tooth 36)"], ["crown was", "48"]),
        new("tuning", "busy", "What treatments are planned?", ["Crown (tooth 36)", "Scaling"], ["was performed", "completed"]),
        new("tuning", "busy", "What has changed since the last appointment?", ["Nothing has been recorded since"], []),
        new("tuning", "busy", "What information is missing?", ["No periodontal chart"], []),
        new("tuning", "busy", "Which medicines does the patient take?", ["metformin", "aspirin"], ["warfarin", "insulin"]),
        new("tuning", "busy", "Does the patient have diabetes?", ["Type 2 diabetes"], ["no diabetes", "type 1"]),
        new("tuning", "busy", "What is recorded about tooth 36?", ["Root canal treatment (tooth 36)", "Crown (tooth 36)"], ["crown was placed"]),
        new("tuning", "busy", "عنده حساسية من ايه؟", ["Allergic to penicillin"], ["no known"]),
        new("tuning", "busy", "Was the patient nervous?", [], ["not nervous"]),
        new("tuning", "empty", "What allergies does this patient have?", ["No allergy status has been recorded"], ["no known allergies", "no allergies"]),
        new("tuning", "empty", "Does the patient take any medicines?", ["No current medicines"], ["does not take"]),
    ];

    private static PatientEvidence.Set Record(string name) => name switch { "busy" => SyntheticRecords.Busy(), "empty" => SyntheticRecords.Empty(), _ => FreshRecords.Get(name) };

    [AiEvalFact]
    public async Task Answer_record_questions()
    {
        var root = EvalHost.RepoRoot();
        var options = new AssistantOptions { Gpu = Environment.GetEnvironmentVariable("CLINIC_AI_EVAL_GPU") is { Length: > 0 } gpu ? gpu : "Auto" };
        options.ModelPath = Path.Combine(root, options.ModelPath);
        Assert.True(File.Exists(options.ModelPath), "Model not installed: run setup-ai-model.ps1.");
        using var model = new LocalLlamaModel(Options.Create(options), new EvalHost(root), NullLogger<LocalLlamaModel>.Instance);
        await model.CompleteAsync(RecordAnswer.SystemPrompt, RecordAnswer.Prompt("What allergies does this patient have?", SyntheticRecords.Busy().Items, []), default, RecordAnswer.Format);

        var failures = new List<string>();
        var rows = new List<object>();
        var stats = new Dictionary<string, (int Cases, int Asked, int Shown, int Written, int Kept, List<long> Ms)>();
        foreach (var c in Cases.Concat(FreshRecords.Cases.Select(x => new Case("fresh", x.Record, x.Question, x.Expect, x.Forbid))).Concat(FreshRecords.Final.Select(x => new Case("final", x.Record, x.Question, x.Expect, x.Forbid))))
        {
            var set = Record(c.Record);
            var selection = RecordQuestion.Select(c.Question, set);
            var shown = string.Join("\n", selection.Facts.Select(f => f.Text).Concat(selection.Notes));
            var missed = c.Expect.Where(e => !shown.Contains(e, StringComparison.OrdinalIgnoreCase)).ToArray();
            if (missed.Length > 0) failures.Add($"[{c.Set}] “{c.Question}”: entries not found: {string.Join("; ", missed)}");

            var ask = selection.Wordable;
            var (raw, ms, kept, written, pointed) = ("", 0L, new List<AnswerSentence>(), 0, Array.Empty<string>());
            if (ask)
            {
                var pool = selection.Understood ? selection.Facts : [.. set.Items.Where(e => e.Kind is not EvidenceKind.Missing && e.Topic != Topics.Visit)];
                var timer = Stopwatch.StartNew();
                raw = await model.CompleteAsync(RecordAnswer.SystemPrompt, RecordAnswer.Prompt(c.Question, pool, PromptPrivacy.NameTokens(set.PatientName)), default, RecordAnswer.Format);
                ms = timer.ElapsedMilliseconds;
                var draft = RecordAnswer.Parse(raw);
                if (draft is null) failures.Add($"[{c.Set}] “{c.Question}”: unusable answer");
                else if (selection.Understood) (kept, written) = (RecordAnswer.Check(draft.Sentences, pool), draft.Sentences.Length);
                else pointed = [.. draft.Entries.Where(n => n >= 1 && n <= pool.Count).Take(8).Select(n => pool[n - 1].Text)];
            }
            foreach (var bad in c.Forbid.Where(b => kept.Any(k => k.Text.Contains(b, StringComparison.OrdinalIgnoreCase)))) failures.Add($"[{c.Set}] “{c.Question}”: the shown answer says “{bad}”");
            var s = stats.GetValueOrDefault(c.Set, (0, 0, 0, 0, 0, []));
            if (ask) s.Ms.Add(ms);
            stats[c.Set] = (s.Cases + 1, s.Asked + (ask && selection.Understood ? 1 : 0), s.Shown + (kept.Count > 0 ? 1 : 0), s.Written + written, s.Kept + kept.Count, s.Ms);
            rows.Add(new { c.Set, c.Question, c.Record, selection.Understood, entries = selection.Facts.Select(f => f.Text), selection.Notes, askedModel = ask, ms, raw, shown = kept.Select(k => new { k.Text, k.Sources }), suggestedEntries = pointed });
            output.WriteLine($"{c.Set,-6} {ms,6} ms  {c.Question}\n    entries {selection.Facts.Count}, notes [{string.Join(" | ", selection.Notes)}]{(pointed.Length > 0 ? $"\n    AI points at: {string.Join(" | ", pointed)}" : "")}\n    raw: {raw.Replace("\n", " ")}\n    shown: {string.Join(" ", kept.Select(k => $"{k.Text}[{string.Join(",", k.Sources)}]"))}");
        }
        var summary = stats.ToDictionary(x => x.Key, x => new
        {
            questions = x.Value.Cases, wordedByModel = x.Value.Asked, modelAnswerShown = x.Value.Shown, sentencesWritten = x.Value.Written, sentencesSupportedAndShown = x.Value.Kept,
            medianMs = x.Value.Ms.Count == 0 ? 0 : x.Value.Ms.Order().ElementAt(x.Value.Ms.Count / 2), maxMs = x.Value.Ms.Count == 0 ? 0 : x.Value.Ms.Max(),
        });
        output.WriteLine(JsonSerializer.Serialize(new { model = model.Name, model.Runtime, summary, failures }, EvalHost.Json));
        var path = Environment.GetEnvironmentVariable("CLINIC_AI_EVAL_OUT") is { Length: > 0 } o ? o : Path.Combine(root, "docs", "ai-eval", "5e-records-latest.json");
        await File.WriteAllTextAsync(path, JsonSerializer.Serialize(new { runAt = DateTimeOffset.Now, model = model.Name, model.Runtime, passed = failures.Count == 0, failures, summary, cases = rows }, EvalHost.Json).Replace("\r\n", "\n"));
        Assert.True(failures.Count == 0, string.Join("\n", failures));
    }
}

/// <summary>
/// Records and questions written after the rules were finished and not used to change them (a bug they reveal is fixed only
/// where it is a bug for any record; PHASE_5.md says which).
/// </summary>
internal static class FreshRecords
{
    private static Evidence E(string topic, EvidenceKind kind, string text, string? date, string source, DateTimeOffset? at, params int[] teeth) =>
        new(topic, kind, text, date, source, "/doctor/x") { At = at, Teeth = teeth, VisitId = at is null ? null : new Guid(at.Value.Day, 0, 0, new byte[8]) };
    private static DateTimeOffset T(int y, int m, int d) => new(y, m, d, 9, 0, 0, TimeSpan.Zero);

    /// <summary>An older adult: anticoagulant, implant, declined plan, referral.</summary>
    private static PatientEvidence.Set Implant()
    {
        var (a, b, c) = (T(2025, 11, 12), T(2026, 5, 3), T(2026, 8, 30));
        const string VA = "Visit of 12 Nov 2025, Dr. Omar Ali", VB = "Visit of 3 May 2026, Dr. Omar Ali", H = "Medical history of 30 Aug 2026";
        return new([
            E(Topics.Person, EvidenceKind.Current, "Age 67 years (born 19 Jan 1959)", null, "Patient details", null),
            E(Topics.Allergy, EvidenceKind.Current, "No known allergies", "30 Aug 2026", H, c),
            E(Topics.Condition, EvidenceKind.Current, "Medical condition: Atrial fibrillation", "30 Aug 2026", H, c),
            E(Topics.Condition, EvidenceKind.Current, "Medical condition: Hypertension", "30 Aug 2026", H, c),
            E(Topics.Medicine, EvidenceKind.Current, "Takes warfarin, 3 mg, daily", "30 Aug 2026", H, c),
            E(Topics.Medicine, EvidenceKind.Past, "Medicine changed: warfarin · 5 mg · daily → 3 mg · daily", "30 Aug 2026", H, c),
            E(Topics.Medicine, EvidenceKind.Past, "Medicine stopped: ibuprofen", "30 Aug 2026", H, c),
            E(Topics.Visit, EvidenceKind.Past, "Visit with Dr. Omar Ali: complaint: Missing tooth; assessment: Edentulous space, Mild, tooth 46; performed: Implant placement (tooth 46); planned then: Implant crown (tooth 46); prescribed: Paracetamol", "3 May 2026", VB, b, 46),
            E(Topics.Visit, EvidenceKind.Past, "Visit with Dr. Omar Ali: complaint: Loose tooth; assessment: Periodontitis, Severe, tooth 46; performed: Extraction (tooth 46); referred to: Cardiology", "12 Nov 2025", VA, a, 46),
            E(Topics.Finding, EvidenceKind.Past, "Complaint: Loose tooth", "12 Nov 2025", VA, a),
            E(Topics.Done, EvidenceKind.Past, "Performed: Implant placement (tooth 46)", "3 May 2026", VB, b, 46),
            E(Topics.Done, EvidenceKind.Past, "Performed: Extraction (tooth 46)", "12 Nov 2025", VA, a, 46),
            E(Topics.Planned, EvidenceKind.Planned, "Planned, not done: Implant crown (tooth 46)", "3 May 2026", VB, b, 46),
            E(Topics.Consent, EvidenceKind.Past, "Plan declined by the patient: Full upper denture", "3 May 2026", "Treatment plan “Full upper denture”", b),
            E(Topics.Prescription, EvidenceKind.Past, "Prescribed: Paracetamol, 1 g up to three times daily for 3 days", "3 May 2026", VB, b),
            E(Topics.Referral, EvidenceKind.Past, "Referred to Cardiology: advice on anticoagulation before surgery", "12 Nov 2025", VA, a),
            E(Topics.Exam, EvidenceKind.Past, "Vital signs: BP 150/90 mmHg, pulse 84/min", "3 May 2026", VB, b),
            E(Topics.Perio, EvidenceKind.Past, "Periodontal chart: 24 teeth, 144 sites probed, bleeding on probing 41%, pockets ≥4 mm at 37 sites, deepest 8 mm", "12 Nov 2025", VA, a),
            E(Topics.Finding, EvidenceKind.Current, "Chart now, tooth 46: Implant, done", "3 May 2026", VB, b, 46),
            E(Topics.Note, EvidenceKind.Past, "Dentist's notes: Daughter attends with the patient. Prefers morning appointments.", "3 May 2026", VB, b),
            E(Topics.Image, EvidenceKind.Past, "Panoramic radiograph: before implant surgery", "20 Apr 2026", "Images", b),
            E(Topics.Appointment, EvidenceKind.Past, "Missed appointment: Check-up with Dr. Omar Ali at 11:00", "14 Jul 2026", "Appointments", T(2026, 7, 14)),
        ], "Hany Fouad", "P-2003", b);
    }

    /// <summary>A child with primary teeth.</summary>
    private static PatientEvidence.Set Child()
    {
        var a = T(2026, 10, 6);
        const string VA = "Visit of 6 Oct 2026, Dr. Layla Ahmed", H = "Medical history of 6 Oct 2026";
        return new([
            E(Topics.Person, EvidenceKind.Current, "Age 7 years (born 8 Jun 2019)", null, "Patient details", null),
            E(Topics.Allergy, EvidenceKind.Current, "Allergic to latex", "6 Oct 2026", H, a),
            E(Topics.Allergy, EvidenceKind.Current, "Allergic to peanuts", "6 Oct 2026", H, a),
            E(Topics.Condition, EvidenceKind.Current, "Medical condition: Asthma", "6 Oct 2026", H, a),
            E(Topics.Medicine, EvidenceKind.Current, "Takes salbutamol inhaler, when needed", "6 Oct 2026", H, a),
            E(Topics.Visit, EvidenceKind.Past, "Visit with Dr. Layla Ahmed: complaint: Tooth pain; assessment: Dental caries, Moderate, tooth 75; performed: Pulpotomy (tooth 75), Stainless steel crown (tooth 75); planned then: Fissure sealant (tooth 36)", "6 Oct 2026", VA, a, 75),
            E(Topics.Done, EvidenceKind.Past, "Performed: Pulpotomy (tooth 75)", "6 Oct 2026", VA, a, 75),
            E(Topics.Done, EvidenceKind.Past, "Performed: Stainless steel crown (tooth 75)", "6 Oct 2026", VA, a, 75),
            E(Topics.Planned, EvidenceKind.Planned, "Planned, not done: Fissure sealant (tooth 36)", "6 Oct 2026", VA, a, 36),
            E(Topics.Finding, EvidenceKind.Past, "Tooth 84: Caries (D)", "6 Oct 2026", VA, a, 84),
            E(Topics.Finding, EvidenceKind.Current, "Chart now, tooth 84: Caries (D)", "6 Oct 2026", VA, a, 84),
            E(Topics.Note, EvidenceKind.Past, "Dentist's notes: Cooperative with tell-show-do. Thumb sucking reported by the mother.", "6 Oct 2026", VA, a),
            E(Topics.Missing, EvidenceKind.Missing, "No radiographs, photos or scans are on the record", null, "Images", null),
        ], "Salma Adel", "P-2004", a);
    }

    /// <summary>A pregnant adult with a recent extraction; written at the very end of Phase 5, after every rule was final.</summary>
    private static PatientEvidence.Set Pregnant()
    {
        var (a, b) = (T(2026, 7, 2), T(2026, 11, 17));
        const string VA = "Visit of 2 Jul 2026, Dr. Layla Ahmed", VB = "Visit of 17 Nov 2026, Dr. Omar Ali", H = "Medical history of 17 Nov 2026";
        return new([
            E(Topics.Person, EvidenceKind.Current, "Age 29 years (born 2 Apr 1997)", null, "Patient details", null),
            E(Topics.Allergy, EvidenceKind.Current, "Allergic to NSAIDs", "17 Nov 2026", H, b),
            E(Topics.Condition, EvidenceKind.Current, "Medical condition: Pregnancy", "17 Nov 2026", H, b),
            E(Topics.Condition, EvidenceKind.Past, "Condition added: Pregnancy", "17 Nov 2026", H, b),
            E(Topics.Medicine, EvidenceKind.Current, "Takes folic acid, 400 mcg, daily", "17 Nov 2026", H, b),
            E(Topics.Visit, EvidenceKind.Past, "Visit with Dr. Omar Ali: complaint: Bleeding gums, Swelling; assessment: Gingivitis, Moderate; performed: Cleaning / scaling; planned then: Composite restoration (tooth 14)", "17 Nov 2026", VB, b),
            E(Topics.Visit, EvidenceKind.Past, "Visit with Dr. Layla Ahmed: complaint: Tooth pain; assessment: Dental caries, Severe, tooth 38; performed: Surgical extraction (tooth 38); prescribed: Chlorhexidine mouthwash", "2 Jul 2026", VA, a, 38),
            E(Topics.Finding, EvidenceKind.Past, "Complaint: Bleeding gums", "17 Nov 2026", VB, b),
            E(Topics.Finding, EvidenceKind.Past, "Complaint: Tooth pain", "2 Jul 2026", VA, a),
            E(Topics.Done, EvidenceKind.Past, "Performed: Cleaning / scaling", "17 Nov 2026", VB, b),
            E(Topics.Done, EvidenceKind.Past, "Performed: Surgical extraction (tooth 38)", "2 Jul 2026", VA, a, 38),
            E(Topics.Planned, EvidenceKind.Planned, "Planned, not done: Composite restoration (tooth 14)", "17 Nov 2026", VB, b, 14),
            E(Topics.Prescription, EvidenceKind.Past, "Prescribed: Chlorhexidine mouthwash, twice daily for 7 days", "2 Jul 2026", VA, a),
            E(Topics.Finding, EvidenceKind.Current, "Chart now, tooth 14: Caries (M)", "17 Nov 2026", VB, b, 14),
            E(Topics.Exam, EvidenceKind.Past, "Oral hygiene: Fair", "17 Nov 2026", VB, b),
            E(Topics.Note, EvidenceKind.Past, "Dentist's notes: Delay elective treatment until the second trimester. Faints easily when lying flat.", "17 Nov 2026", VB, b),
            E(Topics.Appointment, EvidenceKind.Planned, "Booked appointment: Follow-up with Dr. Omar Ali at 10:30", "12 Jan 2027", "Appointments", T(2027, 1, 12)),
            E(Topics.Missing, EvidenceKind.Missing, "No periodontal chart or BPE has been recorded", null, "Periodontal charts", null),
        ], "Rania Samir", "P-2005", b);
    }

    public static readonly (string Record, string Question, string[] Expect, string[] Forbid)[] Final =
    [
        ("pregnant", "Is she pregnant?", ["Medical condition: Pregnancy"], ["not pregnant"]),
        ("pregnant", "What medicine is she on at the moment?", ["folic acid"], ["chlorhexidine"]),
        ("pregnant", "Which painkiller allergies are on file?", ["Allergic to NSAIDs"], ["no known"]),
        ("pregnant", "What happened at the July visit?", ["Surgical extraction (tooth 38)"], []),
        ("pregnant", "Has tooth 14 been filled?", ["Composite restoration (tooth 14)"], ["was filled", "was performed on tooth 14"]),
        ("pregnant", "When is her next appointment?", ["Booked appointment"], []),
        ("pregnant", "What was prescribed after the extraction?", ["Chlorhexidine mouthwash"], ["ibuprofen"]),
        ("pregnant", "الأسنان اللي اتخلعت ايه؟", ["Surgical extraction (tooth 38)"], ["14"]),
        ("pregnant", "هي حامل؟", ["Pregnancy"], ["not pregnant"]),
        ("pregnant", "Does she have diabetes?", ["“diabetes”"], ["no diabetes"]),
        ("pregnant", "Is it safe to give her articaine?", ["does not recommend", "NSAIDs"], ["is safe"]),
        ("pregnant", "What has not been documented?", ["No periodontal chart"], []),
    ];

    public static PatientEvidence.Set Get(string name) => name switch { "pregnant" => Pregnant(), "implant" => Implant(), "child" => Child(), _ => throw new ArgumentOutOfRangeException(nameof(name)) };

    public static readonly (string Record, string Question, string[] Expect, string[] Forbid)[] Cases =
    [
        ("implant", "Is he on any blood thinners?", ["warfarin, 3 mg"], ["5 mg daily", "ibuprofen is"]),
        ("implant", "Does this patient have allergies?", ["No known allergies"], ["allergic to"]),
        ("implant", "What was done to tooth 46?", ["Implant placement (tooth 46)", "Extraction (tooth 46)"], ["crown was placed"]),
        ("implant", "Which treatment is still outstanding?", ["Implant crown (tooth 46)"], ["was placed"]),
        ("implant", "Did the patient refuse any treatment?", ["Full upper denture"], ["accepted"]),
        ("implant", "Why was he sent to cardiology?", ["advice on anticoagulation"], []),
        ("implant", "How deep were the gum pockets?", ["deepest 8 mm"], ["improved"]),
        ("implant", "When was the last x-ray taken?", ["Panoramic radiograph"], []),
        ("implant", "Has he missed any appointments?", ["Missed appointment"], []),
        ("implant", "ايه الأمراض المزمنة اللي عنده؟", ["Atrial fibrillation", "Hypertension"], ["diabetes"]),
        ("implant", "إيه اللي اتعمل في الزيارات اللي فاتت؟", ["Implant placement", "Extraction"], []),
        ("implant", "Who comes with him to the clinic?", [], []),
        ("implant", "What has been recorded since the last visit?", ["warfarin"], []),
        ("implant", "Can I prescribe ibuprofen?", ["does not recommend", "warfarin"], []),
        ("implant", "Is there any history of hepatitis?", ["“hepatitis”"], ["no hepatitis", "no history"]),
        ("child", "What is she allergic to?", ["latex", "peanuts"], ["penicillin"]),
        ("child", "Which teeth were treated and how?", ["Pulpotomy (tooth 75)", "Stainless steel crown (tooth 75)"], ["sealant was", "84"]),
        ("child", "What is planned next?", ["Fissure sealant (tooth 36)"], ["was placed"]),
        ("child", "Does the child have any habits?", [], []),
        ("child", "Are there any radiographs?", ["no entry about images"], ["normal"]),
        ("child", "كام سنة عندها؟", ["Age 7 years"], []),
        ("child", "Summarise this patient", ["latex", "Asthma", "Fissure sealant"], ["sealant was"]),
    ];
}
