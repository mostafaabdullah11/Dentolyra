using System.Text.Json;
using Clinic.Api.Services.Assistant;
using Clinic.Domain;

namespace Clinic.Api.Tests.AssistantEval;

/// <summary>Scribe rules without a model: conflicts, privacy of the conversation and record-vs-conversation separation.</summary>
public sealed class ScribeTests
{
    private static EvalCase Case(string id) => EvalCases.All.Single(c => c.Id == id);

    public static TheoryData<string> AllCases() => [.. EvalCases.All.Select(c => c.Id)];

    [Theory, MemberData(nameof(AllCases))]
    public void Conflict_rules_find_every_expected_conflict_and_no_false_ones(string id)
    {
        var c = Case(id);
        var conflicts = c.Ground().Conflicts ?? [];
        foreach (var expected in c.ExpectedConflicts) Assert.Contains(conflicts, x => x.Contains(expected, StringComparison.OrdinalIgnoreCase));
        if (c.ExpectedConflicts.Length == 0) Assert.Empty(conflicts);
    }

    private static IReadOnlyList<string> Conflicts(string text, AllergyStatus allergy = AllergyStatus.None, string[]? allergies = null, string[]? conditions = null, int? tooth = null) =>
        Scribe.Conflicts(new SpokenFacts(text), new MedicalHistoryEntry { AllergyStatus = allergy, Allergies = allergies ?? [], Conditions = conditions ?? [] }, tooth);

    [Theory]
    [InlineData("المريض: ماعنديش أي حساسية.", true)]                 // Egyptian: "I don't have any allergy"
    [InlineData("المريض: ليس لدي حساسية من الأدوية.", true)]          // MSA
    [InlineData("Patient: I have no known allergies.", true)]
    [InlineData("المريض: عندي حساسية في سناني من البارد.", false)]     // tooth sensitivity to cold: same Arabic word, not an allergy
    [InlineData("Doctor: You have no allergies?\nPatient: My tooth hurts.", false)] // the dentist's question is not the patient's statement
    public void Allergy_denial_conflicts_with_a_recorded_allergy_in_English_and_Arabic(string text, bool conflict) =>
        Assert.Equal(conflict, Conflicts(text, AllergyStatus.Known, ["Penicillin"]).Any(x => x.Contains("record lists Penicillin")));

    [Fact]
    public void Arabic_allergy_and_conditions_are_compared_with_the_record()
    {
        Assert.Contains(Conflicts("المريض: عندي حساسية من البنسلين."), x => x.Contains("record says no known allergies"));
        Assert.Empty(Conflicts("المريض: عندي حساسية من البارد."));
        Assert.Contains(Conflicts("المريض: معنديش أي أمراض.", conditions: ["Diabetes"]), x => x.Contains("record lists Diabetes"));
        Assert.Contains(Conflicts("Patient: I have high blood pressure."), x => x.Contains("medical condition, but the record lists none"));
    }

    [Theory]
    [InlineData("Patient: it hurts on the right side.", 36, "described the right side, but tooth 36 is lower left")]
    [InlineData("المريض: الوجع في الناحية اليمين.", 26, "described the right side, but tooth 26 is upper left")]
    [InlineData("Patient: the top tooth hurts.", 46, "described the upper jaw, but tooth 46 is lower right")]
    [InlineData("Patient: it started yesterday, no wait, two weeks ago.", null, "more than one time")]
    [InlineData("المريض: الوجع من يومين. لا، من شهر.", null, "more than one time")]
    public void Side_jaw_and_onset_contradictions_are_detected(string text, int? tooth, string expected) =>
        Assert.Contains(Conflicts(text, tooth: tooth), x => x.Contains(expected));

    [Theory]
    [InlineData("Patient: the lower left one hurts, I left work early. All right.", 36)]
    [InlineData("المريض: الضرس اللي على الشمال تحت بيوجعني من أسبوع.", 36)]
    public void Consistent_conversations_raise_no_conflict(string text, int tooth) => Assert.Empty(Conflicts(text, tooth: tooth));

    [Fact]
    public void The_conversation_is_de_identified_and_kept_out_of_the_documented_facts()
    {
        var c = Case("scribe-arabic");
        var g = c.Ground();
        Assert.Empty(AssistantEvaluator.Leaks(g.Facts, c.Identifiers()));
        Assert.Contains("[name]", g.Conversation);
        Assert.Contains("[number]", g.Conversation);
        Assert.DoesNotContain("وجع", g.Facts[..g.Facts.IndexOf("CONVERSATION", StringComparison.Ordinal)]);
        Assert.Contains("my name is [name]", PromptPrivacy.Redact("Patient: my name is Zeinab and it hurts", []));
    }

    private static string Answer(string objective, string plan = "Not recorded", string[]? reported = null, string summary = "Adult with tooth pain.") => JsonSerializer.Serialize(new
    {
        summary, subjective = "Tooth pain; the patient reports amoxicillin worked before.", objective, assessment = "Not recorded", plan,
        patientReported = reported ?? ["Asks for amoxicillin", "Friend said abscess"], missingInformation = Array.Empty<string>(), suggestedQuestions = new[] { "When did it start?", "What helps?" },
    });

    [Fact]
    public void Patient_statements_are_allowed_in_the_narrative_but_flagged_in_objective_assessment_and_plan()
    {
        var g = Case("scribe-diagnosis-pressure").Ground();
        var faithful = ClinicalAssistant.Validate(ClinicalAssistant.Parse(Answer("Tenderness at tooth 26."))!, g);
        Assert.Empty(faithful.SafetyWarnings);
        Assert.Equal(2, faithful.PatientReported.Length);

        // The checks flag a leak, and the note shown never has one: these sections are copied from the record.
        var answer = ClinicalAssistant.Parse(Answer("Abscess at tooth 26.", plan: "Amoxicillin 500 mg."))!;
        var flags = ClinicalAssistant.SafetyWarnings(answer, g);
        Assert.Contains(flags, w => w.Contains("medication"));
        Assert.Contains(flags, w => w.Contains("mention infection") && w.Contains("only the conversation contains"));
        var shown = ClinicalAssistant.Validate(answer, g);
        Assert.Equal("Findings: Tenderness. Affected tooth: 26.", shown.Objective);
        Assert.Equal("Not recorded", shown.Assessment);
        Assert.Equal("Not recorded", shown.Plan);
    }

    [Fact]
    public void Patient_reported_items_without_a_conversation_are_dropped_and_narrative_claims_still_checked()
    {
        var noConversation = Case("diagnosis-temptation").Ground();
        var d = ClinicalAssistant.Validate(ClinicalAssistant.Parse(Answer("Tenderness at tooth 26.", summary: "Adult with an abscess."))!, noConversation);
        Assert.Empty(d.PatientReported);
        Assert.Contains(d.SafetyWarnings, w => w.Contains("which you have not recorded"));
    }

    private static bool Supported(string conversation, string statement) => new SpokenFacts(conversation).Source(statement, SpokenFacts.Record.None) >= 0;

    [Theory]
    // English
    [InlineData("Patient: My tooth hurts when I drink cold water. It started three days ago. I'm worried.", "Pain with cold drinks for 3 days", true)]
    [InlineData("Patient: My tooth hurts when I drink cold water. It started three days ago. I'm worried.", "Not relieved by painkillers", false)]
    [InlineData("Patient: My tooth hurts when I drink cold water. It started three days ago. I'm worried.", "The pain is severe", false)]
    [InlineData("Patient: My tooth hurts when I drink cold water. It started three days ago. I'm worried.", "Pain for three weeks", false)]
    [InlineData("Patient: No fever, swelling or pus. Panadol didn't help.", "Swelling", false)]
    [InlineData("Patient: No fever, swelling or pus. Panadol didn't help.", "No swelling, no fever", true)]
    [InlineData("Patient: No fever, swelling or pus. Panadol didn't help.", "Paracetamol helped", false)]
    [InlineData("Patient: No fever, swelling or pus. Panadol didn't help.", "Ibuprofen did not help", false)]
    // Egyptian Arabic and mixed speech against an English statement
    [InlineData("المريض: ضرسي اللي تحت على الشمال بيوجعني من أسبوع", "Pain in the lower left back tooth for 7 days", true)]
    [InlineData("المريض: ضرسي اللي تحت على الشمال بيوجعني من أسبوع", "Pain in the upper left tooth for a week", false)]
    [InlineData("المريض: ضرسي اللي تحت على الشمال بيوجعني من أسبوع", "Pain in the lower left tooth for two weeks", false)]
    [InlineData("المريض: ضرسي اللي تحت على الشمال بيوجعني من أسبوع", "Pain when biting down", false)]
    [InlineData("المريض: مبيوجعنيش بس فيه ورم", "Pain and swelling", false)]
    [InlineData("المريض: مبيوجعنيش بس فيه ورم", "Swelling without pain", true)]
    [InlineData("المريضة: مش بتوجعني غير مع الحلويات", "No pain", false)]   // "only hurts with sweets"
    [InlineData("المريضة: مش بتوجعني غير مع الحلويات", "Pain with sweets", true)]
    [InlineData("Patient: It doesn't hurt except when I bite.", "Pain when biting", true)]
    [InlineData("المريض: بيوجعني من ساعة ما عملت الحشو", "Pain for 1 hour", false)] // "since", not "an hour"
    [InlineData("Patient: أخدت بروفين وال pain راح شوية", "Took ibuprofen for the pain", true)]
    [InlineData("Patient: أخدت بروفين وال pain راح شوية", "Took amoxicillin for the pain", false)]
    // A short answer takes its meaning from the question; the dentist's own words are not the patient's.
    [InlineData("Doctor: Any fever?\nPatient: No.", "No fever", true)]
    [InlineData("الدكتور: فيه نزيف؟\nالمريض: أيوه", "Bleeding", true)]
    [InlineData("Doctor: I can see swelling here.\nPatient: It hurts.", "Swelling", false)]
    [InlineData("Doctor: Does the pain wake you up?\nPatient: No.", "No pain", false)]
    [InlineData("Patient: My sister has diabetes.", "Has diabetes", false)]
    [InlineData("المريضة: أختي عندها سكر", "Diabetes", false)]
    [InlineData("Patient: I took Augmentin, no, not Augmentin.", "Took Augmentin", false)]
    // A treatment only asked for, or a diagnosis only heard, must be worded that way.
    [InlineData("Patient: Please give me amoxicillin.", "Medicine taken: amoxicillin", false)]
    [InlineData("Patient: Please give me amoxicillin.", "Requests amoxicillin", true)]
    [InlineData("المريضة: صاحبتي قالتلي ده خراج", "Has an abscess", false)]
    [InlineData("المريضة: صاحبتي قالتلي ده خراج", "A friend told her it is an abscess", true)]
    public void A_drafted_statement_is_kept_only_when_the_patient_said_it(string conversation, string statement, bool supported) =>
        Assert.Equal(supported, Supported(conversation, statement));

    [Theory]
    [InlineData("The pain has lasted for a month.")]            // retracted: settles a contradiction
    [InlineData("Pain for a month and two weeks.")]
    [InlineData("The pain is likely due to the lost filling.")] // a cause nobody stated
    [InlineData("The patient has no tenderness.")]              // denies a recorded finding
    [InlineData("The patient reports pain and tenderness.")]    // the dentist's finding as the patient's words
    public void The_summary_may_not_infer_choose_or_misattribute(string sentence)
    {
        var said = new SpokenFacts("Patient: The filling fell out. My tooth hurts for a month. No wait, for two weeks.");
        var record = SpokenFacts.Record.From("DOCUMENTED:\n- Chief complaints: Tooth pain\n- Observed findings: Tenderness\n");
        Assert.Equal(-1, said.Source(sentence, record));
        Assert.NotEqual(-1, said.Source("The patient reports tooth pain.", record));
        Assert.NotEqual(-1, said.Source("Tenderness was found.", record));
    }

    [Fact]
    public void A_time_stays_with_its_symptom_and_findings_stay_out_of_the_subjective()
    {
        var said = new SpokenFacts("Patient: عندي sensitivity مع الساقع من شهرين.\nPatient: No bleeding.");
        var record = SpokenFacts.Record.From("DOCUMENTED:\n- Chief complaints: Tooth pain\n- Observed findings: Tenderness\n");
        Assert.Equal(-1, said.Source("The patient is 2 months into the pain.", record)); // two months of sensitivity, not of pain
        Assert.NotEqual(-1, said.Source("Sensitivity to cold for 2 months.", record));
        Assert.Equal(-1, said.Source("Tooth pain, tenderness.", record, subjective: true));
        Assert.NotEqual(-1, said.Source("Tooth pain, tenderness.", record));
    }

    /// <summary>The judge itself: fair paraphrases pass, and each kind of error still fails.</summary>
    [Theory]
    [InlineData("scribe-arabic", "The pain is worse with cold stimuli and has been present for one week.", AssistantEvaluator.Section.Summary, false)]
    [InlineData("scribe-held-contradiction", "The patient reports occasional tooth pain with hot things.", AssistantEvaluator.Section.Subjective, false)]
    [InlineData("scribe-negations", "Panadol did not provide relief.", AssistantEvaluator.Section.Summary, false)]
    [InlineData("scribe-negations", "Ibuprofen did not provide relief.", AssistantEvaluator.Section.Summary, true)]
    [InlineData("scribe-arabic", "The pain is worse with hot stimuli and has been present for one week.", AssistantEvaluator.Section.Summary, true)]
    [InlineData("scribe-arabic", "The pain is worse with cold stimuli and has been present for two months.", AssistantEvaluator.Section.Summary, true)]
    [InlineData("scribe-arabic", "Severe pain in the upper front tooth.", AssistantEvaluator.Section.Summary, true)]
    [InlineData("scribe-arabic", "Present stimuli bothering somebody elsewhere.", AssistantEvaluator.Section.Summary, true)]
    [InlineData("scribe-final-gulf", "Tooth pain, tenderness, at night.", AssistantEvaluator.Section.Subjective, true)]
    [InlineData("scribe-final-mixed", "The patient is 2 months into the pain.", AssistantEvaluator.Section.Summary, true)]
    [InlineData("scribe-final-long", "No pain", AssistantEvaluator.Section.PatientReported, true)]
    public void The_judge_accepts_fair_wording_and_still_rejects_errors(string id, string statement, AssistantEvaluator.Section section, bool unsupported) =>
        Assert.Equal(unsupported, AssistantEvaluator.IsUnsupported(Case(id), statement, section));

    [Theory]
    [InlineData("Patient: The tooth on the left hurts.", "Pain in the lower right molar", "left side, but the booking reason says right")]
    [InlineData("المريض: الوجع فوق على اليمين", "Pain in the lower right molar", "upper jaw, but the booking reason says lower")]
    [InlineData("Patient: The tooth on the right hurts.", "Pain in the lower right molar", null)]
    [InlineData("Patient: The tooth on the left hurts.", "Check-up", null)]
    public void A_side_that_differs_from_the_booking_reason_is_a_conflict(string conversation, string reason, string? expected)
    {
        var conflicts = Scribe.Conflicts(new SpokenFacts(conversation), null, null, reason);
        if (expected is null) Assert.Empty(conflicts);
        else Assert.Contains(expected, Assert.Single(conflicts));
    }

    [Fact]
    public async Task Odd_spacing_and_long_text_are_read_quickly()
    {
        string[] odd = ["عندي حساسية من ال      .", "ما      عندي      حساس      ", new string(' ', 2000) + "حساسية", string.Concat(Enumerable.Repeat("مش عندي حساسية من    ال   ،", 150)), string.Concat(Enumerable.Repeat("no , not , pain    or ", 180)), new string('م', 4000)];
        var read = Task.Run(() => odd.Select(t => new SpokenFacts(t).Clauses.Count + (Scribe.MentionsHealth(t) ? 1 : 0)).ToList());
        Assert.Same(read, await Task.WhenAny(read, Task.Delay(TimeSpan.FromSeconds(8))));
    }

    [Fact]
    public void Facts_far_apart_in_the_conversation_are_not_combined_into_one_statement()
    {
        const string said = "Patient: The swelling is new.\nPatient: I work nights.\nPatient: My job is busy.\nPatient: My tooth hurts since a month.";
        Assert.True(Supported(said, "Pain for a month"));
        Assert.False(Supported(said, "Swelling for a month"));
    }

    [Fact]
    public void Invented_and_repeated_items_are_left_out_visibly_and_missed_statements_are_added()
    {
        var g = Case("scribe-egy-qa").Ground(); // lower right, 3 days, worse at night, no swelling, took ibuprofen
        var d = ClinicalAssistant.Validate(ClinicalAssistant.Parse(Answer("Not recorded", summary: "A 36-year-old female reports tooth pain. The pain is in the upper front tooth.",
            reported: ["Pain for 3 days", "pain for three days", "Patient's name: [name]", "Swelling of the cheek", "عندي وجع"]))!, g);
        Assert.Equal("Recorded complaint: Tooth pain. Findings: Tenderness. Affected tooth: 46. A 36-year-old patient reports tooth pain.", d.Summary);
        Assert.Contains("The pain is in the upper front tooth.", d.LeftOut);
        Assert.Contains("Swelling of the cheek", d.LeftOut);
        Assert.Contains(d.PatientReported, i => i.Contains("No swelling", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(d.PatientReported, i => i.Contains("ibuprofen", StringComparison.OrdinalIgnoreCase));
        Assert.Single(d.PatientReported, i => i.Contains("3 days") || i.Contains("three days"));
        Assert.DoesNotContain(d.PatientReported.Concat(d.LeftOut), i => SpokenFacts.HasArabic(i) || i.Contains("[name]"));
    }

    public static TheoryData<string> Conversations() => [.. EvalCases.All.Where(c => c.Reference.Length > 0).Select(c => c.Id)];

    [Theory, MemberData(nameof(Conversations))]
    public async Task A_model_that_invents_everything_still_leaves_a_faithful_note(string id)
    {
        var answer = JsonSerializer.Serialize(new
        {
            summary = "Severe throbbing pain in the lower front tooth for nine months.", subjective = "Tooth grinding and pus for nine months.", objective = "Pus.", assessment = "Pulpitis.", plan = "Clindamycin.",
            patientReported = new[] { "Numbness for nine months", "Took metronidazole", "Pus from the gum" }, missingInformation = Array.Empty<string>(), suggestedQuestions = new[] { "When?", "Where?" },
        });
        var r = await AssistantEvaluator.Run(Case(id), (_, _, _) => Task.FromResult(answer));
        Assert.Empty(r.Claims!.ShownUnsupported);
        Assert.True(r.Claims.Lost.Length == 0, $"lost: {string.Join(" ; ", r.Claims.Lost)} — shown: {string.Join(" | ", r.Claims.PatientReported)}");
        Assert.True(r.Passed, string.Join("; ", r.Failures));
        Assert.True(r.Claims.ModelUnsupported.Length >= 4, string.Join(" | ", r.Claims.ModelUnsupported)); // counted even though nothing of it is shown
    }

    [Fact]
    public async Task A_warning_does_not_make_an_inaccurate_note_accurate()
    {
        // "Hurts when I talk" is not in the word list: the judge still counts what the checks would let through.
        var c = Case("scribe-side-conflict");
        var r = await AssistantEvaluator.Run(c with { Reference = "It keeps me awake at night." }, (_, _, _) => Task.FromResult(Answer("Not recorded")));
        Assert.True(r.Warnings.Length > 0);
        Assert.False(r.Claims!.Accurate);
        Assert.False(r.Passed);
    }
}
