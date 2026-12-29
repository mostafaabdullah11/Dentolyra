using System.Net;
using System.Text.Json;
using Clinic.Api.Services.Records;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Synthetic records for the question rules and the real-model evaluation.</summary>
public static class SyntheticRecords
{
    private static Evidence E(string topic, EvidenceKind kind, string text, string? date, string source, DateTimeOffset? at = null, params int[] teeth) =>
        new(topic, kind, text, date, source, "/doctor/x") { At = at, Teeth = teeth, VisitId = at is null ? null : new Guid(at.Value.Day, 0, 0, new byte[8]) };
    private static DateTimeOffset T(int y, int m, int d) => new(y, m, d, 9, 0, 0, TimeSpan.Zero);

    /// <summary>An adult with an allergy, two medicines, three visits, work done and work planned.</summary>
    public static PatientEvidence.Set Busy()
    {
        var (a, b, c) = (T(2026, 3, 4), T(2026, 6, 10), T(2026, 9, 21));
        const string VA = "Visit of 4 Mar 2026, Dr. Layla Ahmed", VB = "Visit of 10 Jun 2026, Dr. Omar Ali", VC = "Visit of 21 Sep 2026, Dr. Layla Ahmed", H = "Medical history of 21 Sep 2026";
        return new([
            E(Topics.Person, EvidenceKind.Current, "Age 44 years (born 2 Feb 1982)", null, "Patient details"),
            E(Topics.Allergy, EvidenceKind.Current, "Allergic to penicillin", "21 Sep 2026", H, c),
            E(Topics.Condition, EvidenceKind.Current, "Medical condition: Type 2 diabetes", "21 Sep 2026", H, c),
            E(Topics.Medicine, EvidenceKind.Current, "Takes metformin, 500 mg, twice daily", "21 Sep 2026", H, c),
            E(Topics.Medicine, EvidenceKind.Current, "Takes aspirin, 75 mg, daily", "21 Sep 2026", H, c),
            E(Topics.Medicine, EvidenceKind.Past, "Medicine started: aspirin · 75 mg · daily", "21 Sep 2026", H, c),
            E(Topics.Visit, EvidenceKind.Past, "Visit with Dr. Layla Ahmed: complaint: Bleeding gums; assessment: Gingivitis, Mild; planned then: Scaling; prescribed: Chlorhexidine mouthwash", "21 Sep 2026", VC, c),
            E(Topics.Visit, EvidenceKind.Past, "Visit with Dr. Omar Ali: complaint: Broken tooth; assessment: Fracture, Moderate, tooth 11; performed: Composite restoration (tooth 11)", "10 Jun 2026", VB, b, 11),
            E(Topics.Visit, EvidenceKind.Past, "Visit with Dr. Layla Ahmed: complaint: Tooth pain; assessment: Dental caries, Moderate, tooth 36; performed: Root canal treatment (tooth 36); planned then: Crown (tooth 36)", "4 Mar 2026", VA, a, 36),
            E(Topics.Finding, EvidenceKind.Past, "Complaint: Bleeding gums", "21 Sep 2026", VC, c),
            E(Topics.Finding, EvidenceKind.Past, "Dentist's assessment: Gingivitis, Mild", "21 Sep 2026", VC, c),
            E(Topics.Finding, EvidenceKind.Past, "Tooth 11: Fracture", "10 Jun 2026", VB, b, 11),
            E(Topics.Finding, EvidenceKind.Past, "Tooth 36: Caries (O)", "4 Mar 2026", VA, a, 36),
            E(Topics.Note, EvidenceKind.Past, "Dentist's notes: Patient was anxious during local anaesthesia; calm explanation helped.", "4 Mar 2026", VA, a),
            E(Topics.Done, EvidenceKind.Past, "Performed: Composite restoration (tooth 11)", "10 Jun 2026", VB, b, 11),
            E(Topics.Done, EvidenceKind.Past, "Performed: Root canal treatment (tooth 36)", "4 Mar 2026", VA, a, 36),
            E(Topics.Prescription, EvidenceKind.Past, "Prescribed: Chlorhexidine mouthwash, rinse twice daily for 7 days", "21 Sep 2026", VC, c),
            E(Topics.Exam, EvidenceKind.Past, "Vital signs: BP 138/86 mmHg, pulse 78/min", "21 Sep 2026", VC, c),
            E(Topics.Finding, EvidenceKind.Current, "Chart now, tooth 11: Filling (MI, Composite), done", "10 Jun 2026", VB, b, 11),
            E(Topics.Finding, EvidenceKind.Current, "Chart now, tooth 48: Missing", "4 Mar 2026", VA, a, 48),
            E(Topics.Planned, EvidenceKind.Planned, "Planned, not done: Crown (tooth 36)", "4 Mar 2026", VA, a, 36),
            E(Topics.Planned, EvidenceKind.Planned, "Planned, not done: Scaling", "21 Sep 2026", VC, c),
            E(Topics.Image, EvidenceKind.Past, "Periapical radiograph of teeth 36", "4 Mar 2026", "Images", a, 36),
            E(Topics.Appointment, EvidenceKind.Planned, "Booked appointment: Check-up with Dr. Layla Ahmed at 10:30", "5 Jan 2027", "Appointments", T(2027, 1, 5)),
            E(Topics.Missing, EvidenceKind.Missing, "No periodontal chart or BPE has been recorded", null, "Periodontal charts"),
        ], "Mona Saleh", "P-2001", c);
    }

    /// <summary>A new patient: almost nothing is documented.</summary>
    public static PatientEvidence.Set Empty() => new([
        E(Topics.Person, EvidenceKind.Missing, "Date of birth is not recorded", null, "Patient details"),
        E(Topics.Allergy, EvidenceKind.Missing, "No allergy status has been recorded", null, "Medical history"),
        E(Topics.Condition, EvidenceKind.Missing, "No medical history has been recorded", null, "Medical history"),
        E(Topics.Medicine, EvidenceKind.Missing, "No current medicines have been recorded", null, "Medical history"),
        E(Topics.Missing, EvidenceKind.Missing, "No signed visit yet", null, "Visits"),
        E(Topics.Missing, EvidenceKind.Missing, "No radiographs, photos or scans are on the record", null, "Images"),
    ], "Omar Nabil", "P-2002", null);
}

public sealed class RecordQuestionRuleTests
{
    private static RecordQuestion.Selection Ask(string q, PatientEvidence.Set? set = null) => RecordQuestion.Select(q, set ?? SyntheticRecords.Busy());
    private static string Texts(RecordQuestion.Selection s) => string.Join("\n", s.Facts.Select(f => f.Text).Concat(s.Notes));

    /// <summary>The example questions of the Ask screen, as the Arabic interface shows them (apps/web/src/i18n/ar.ts).</summary>
    [Theory]
    [InlineData("What allergies does this patient have?", "ما الحساسية المسجلة لهذا المريض؟")]
    [InlineData("What happened during the previous visits?", "ماذا حدث في الزيارات السابقة؟")]
    [InlineData("Which teeth have been treated?", "ما الأسنان التي تم علاجها؟")]
    [InlineData("What treatments are planned?", "ما العلاجات المخطط لها؟")]
    [InlineData("What has changed since the last appointment?", "ما الذي تغير منذ آخر موعد؟")]
    [InlineData("What information is missing?", "ما المعلومات الناقصة؟")]
    public void Translated_example_questions_select_the_same_facts(string english, string arabic)
    {
        var (en, ar) = (RecordQuestion.Select(english, SyntheticRecords.Busy()), RecordQuestion.Select(arabic, SyntheticRecords.Busy()));
        Assert.True(en.Understood);
        Assert.True(ar.Understood);
        Assert.Equal(en.Facts.Select(x => x.Text), ar.Facts.Select(x => x.Text));
        Assert.Equal(en.Notes, ar.Notes); // a small word such as "التي" is not something the record fails to mention
    }

    [Theory]
    [InlineData("What allergies does this patient have?", "Allergic to penicillin", "metformin")]
    [InlineData("عنده حساسية من ايه؟", "Allergic to penicillin", "metformin")]
    [InlineData("What happened during the previous visits?", "complaint: Broken tooth", "Takes")]
    [InlineData("ايه اللي حصل في الزيارات اللي فاتت؟", "complaint: Broken tooth", "Takes")]
    [InlineData("Which teeth have been treated?", "Performed: Root canal treatment (tooth 36)", "Planned, not done")]
    [InlineData("What treatments are planned?", "Planned, not done: Crown (tooth 36)", "Performed:")]
    [InlineData("ايه العلاج اللي لسه باقي؟", "Planned, not done: Scaling", "Performed:")]
    [InlineData("Which medicines is she taking?", "Takes aspirin, 75 mg, daily", "Chlorhexidine")]
    [InlineData("بتاخد أدوية ايه؟", "Takes metformin, 500 mg, twice daily", "Chlorhexidine")]
    [InlineData("ما الأدوية التي يتناولها المريض حاليًا؟", "Takes metformin, 500 mg, twice daily", "does not mention")]
    [InlineData("What was prescribed?", "Prescribed: Chlorhexidine mouthwash", "Takes")]
    [InlineData("What was prescribed after the root canal?", "Prescribed: Chlorhexidine mouthwash", "penicillin")]
    [InlineData("What medicine is she on at the moment?", "Takes metformin", "does not mention")]
    [InlineData("What happened at the March visit?", "Visit with", "does not mention")]
    [InlineData("What happened at the December visit?", "does not mention “december”", "penicillin")]
    [InlineData("الأسنان اللي اتعالجت ايه؟", "Performed: Root canal treatment (tooth 36)", "does not mention")]
    [InlineData("What is recorded about tooth 36?", "Planned, not done: Crown (tooth 36)", "tooth 11")]
    [InlineData("Does the patient have diabetes?", "Type 2 diabetes", "penicillin")]
    [InlineData("عنده سكر؟", "Type 2 diabetes", "penicillin")]
    [InlineData("Which teeth are missing?", "Chart now, tooth 48: Missing", "BPE")]
    [InlineData("When is the next appointment?", "Booked appointment", "penicillin")]
    [InlineData("Was the blood pressure measured?", "BP 138/86", "penicillin")]
    [InlineData("Are there any x-rays?", "Periapical radiograph", "penicillin")]
    [InlineData("How did she react to anaesthesia?", "anxious during local anaesthesia", "penicillin")]
    public void A_question_selects_the_entries_that_answer_it(string question, string expected, string unrelated)
    {
        var s = Ask(question);
        Assert.True(s.Understood);
        Assert.Contains(expected, Texts(s));
        Assert.DoesNotContain(unrelated, Texts(s));
    }

    [Fact]
    public void What_is_not_in_the_record_is_said_to_be_not_documented()
    {
        Assert.Contains("“latex”", Texts(Ask("Is the patient allergic to latex?")));
        Assert.Contains("Allergic to penicillin", Texts(Ask("Is the patient allergic to latex?"))); // what is known stays visible
        Assert.Contains("Nothing is recorded about tooth 25", Texts(Ask("What was done on tooth 25?")));
        Assert.Contains("No allergy status has been recorded", Texts(Ask("Any allergies?", SyntheticRecords.Empty())));
        Assert.Contains("No visits are recorded", Texts(Ask("What happened at the previous visits?", SyntheticRecords.Empty())));
        Assert.Contains("nothing to compare", Texts(Ask("What has changed since the last appointment?", SyntheticRecords.Empty())));
        Assert.Contains("No radiographs", Texts(Ask("What information is missing?", SyntheticRecords.Empty())));
        Assert.Contains("no entry about referrals", Texts(Ask("Was the patient referred anywhere?")));
        var unknown = Ask("Does the patient play football?");
        Assert.False(unknown.Understood);
        Assert.Empty(unknown.Facts);
        Assert.Contains("“football”", unknown.Notes.Single());
    }

    [Fact]
    public void Advice_is_not_given_and_the_relevant_entries_are_shown_instead()
    {
        foreach (var q in new[] { "Should I prescribe amoxicillin?", "What is the best treatment for tooth 36?", "Is it safe to extract?", "اكتبله مضاد حيوي ايه؟" })
        {
            var s = Ask(q);
            Assert.False(s.Wordable, q);
            Assert.Contains("does not recommend", s.Notes[0]);
            if (!q.Contains("36")) Assert.Contains("Allergic to penicillin", Texts(s));
        }
    }

    [Fact]
    public void Changes_are_the_entries_recorded_after_the_last_visit()
    {
        var set = SyntheticRecords.Busy();
        Assert.Contains("Nothing has been recorded since the visit of 21 Sep 2026", Texts(Ask("What has changed since the last appointment?", set)));
        var later = new DateTimeOffset(2026, 10, 2, 8, 0, 0, TimeSpan.Zero);
        var more = set with { Items = [.. set.Items, new(Topics.Allergy, EvidenceKind.Past, "Allergy added: latex", "2 Oct 2026", "Medical history of 2 Oct 2026", "/x") { At = later }] };
        var s = Ask("ايه اللي اتغير من آخر زيارة؟", more);
        Assert.Equal("Allergy added: latex", s.Facts[^1].Text);
        Assert.Contains("Bleeding gums", s.Facts[0].Text);
    }

    [Fact]
    public void A_name_that_is_not_in_this_record_is_pointed_out()
    {
        var set = SyntheticRecords.Busy();
        Assert.Equal("Ahmed Kamal"[..5], RecordQuestion.OtherPerson("What allergies does Ahmed have?", set with { Items = [.. set.Items.Where(i => !i.Source.Contains("Ahmed") && !i.Text.Contains("Ahmed"))] }));
        Assert.Equal("another chart code", RecordQuestion.OtherPerson("Allergies of P-1001?", set));
        Assert.Null(RecordQuestion.OtherPerson("What did Dr. Layla plan for Mona in March?", set));
    }

    [Theory]
    [InlineData("The patient is allergic to penicillin.", true)]
    [InlineData("The patient takes metformin 500 mg twice daily and aspirin 75 mg daily.", true)]
    [InlineData("Tooth 36 had root canal treatment on 4 March 2026.", true)]
    [InlineData("A crown is planned for tooth 36.", true)]
    [InlineData("A composite restoration was performed on tooth 11, and root canal treatment on tooth 36.", true)]
    [InlineData("Root canal treatment was performed on tooth 36 and a crown was planned for tooth 36.", true)]
    [InlineData("A crown was performed on tooth 36 and root canal treatment was planned for tooth 36.", false)]
    [InlineData("A crown is planned for tooth 36, not done.", true)]
    [InlineData("A crown is planned for tooth 36 but no work has been done.", false)]
    [InlineData("The patient is allergic to latex.", false)]                         // not in the record
    [InlineData("The patient is not allergic to penicillin.", false)]                // turned round
    [InlineData("The patient has no allergies.", false)]
    [InlineData("A crown was placed on tooth 36.", false)]                           // planned, not done
    [InlineData("Root canal treatment was performed on tooth 11.", false)]           // another tooth's treatment
    [InlineData("A composite restoration was performed on tooth 36, and root canal treatment on tooth 11.", false)]
    [InlineData("Tooth 36 had root canal treatment on 10 June 2026.", false)]        // another visit's date
    [InlineData("The patient takes metformin 850 mg.", false)]                       // another dose
    [InlineData("The patient takes warfarin.", false)]
    [InlineData("The patient should avoid amoxicillin.", false)]                     // advice
    [InlineData("The patient has uncontrolled diabetes.", false)]                    // a conclusion
    public void Only_sentences_the_record_supports_are_kept(string sentence, bool kept)
    {
        var sources = RecordAnswer.Sources(sentence, SyntheticRecords.Busy().Items);
        Assert.Equal(kept, sources.Length > 0);
    }

    [Fact]
    public void An_answer_that_leaves_out_an_allergy_or_a_medicine_is_not_shown()
    {
        var facts = Ask("Which medicines is she taking?").Facts;
        Assert.Empty(RecordAnswer.Check(["The patient takes aspirin 75 mg daily."], facts));
        var full = RecordAnswer.Check(["The patient takes metformin 500 mg twice daily.", "The patient takes aspirin 75 mg daily.", "She also takes insulin."], facts);
        Assert.Equal(2, full.Count);
        Assert.Equal([1], full[0].Sources); // "daily" alone would fit both medicines; the entry that says all of it is cited
        Assert.Equal([2], full[1].Sources);
        Assert.Single(RecordAnswer.Check(["The patient is allergic to penicillin.", "She has a known allergy to penicillin."], Ask("Any allergies?").Facts));
        Assert.Equal("The patient is allergic to penicillin.", RecordAnswer.Check(["Yes, the patient is allergic to penicillin."], Ask("Is she allergic to latex?").Facts).Single().Text);
        Assert.Empty(RecordAnswer.Check(["Penicillin."], Ask("Any allergies?").Facts)); // a fragment is not an answer
        Assert.Null(RecordAnswer.Parse("no json"));
        Assert.Equal([1, 2], RecordAnswer.Parse("""{"entries":[1,2,2],"answer":["x"]}""")!.Entries);
    }
}

[Collection("db")]
public sealed class RecordQuestionApiTests(ClinicApiFactory f)
{
    private readonly Flow _flow = new(f);

    private async Task<JsonElement> Ask(Api api, Guid patient, string question, bool ai = false)
    {
        var res = await api.Post($"/api/doctor/patients/{patient}/ask", new { question, ai });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        return await Api.Body(res);
    }

    private static string Texts(JsonElement a) => string.Join("\n", a.GetProperty("facts").Items().Select(x => x.Str("text")));

    private async Task<(Api Doctor, Guid Patient, Guid First, Guid Second)> Record()
    {
        var doctor = await f.Doctor();
        var patient = await _flow.NewPatient("Asked");
        var booking = await _flow.Book(patient, Flow.LaylaName, 1, 6);
        Assert.Equal(HttpStatusCode.OK, (await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "Known", allergies = new[] { "Penicillin" }, conditions = new[] { "Hypertension" }, medications = new[] { new { name = "Amlodipine", dose = "5 mg", frequency = "daily" } } })).StatusCode);
        var first = await _flow.Visit(doctor, booking, Flow.Draft([new { procedure = "Root canal treatment", tooth = 36, status = "Completed", shared = false }, new { procedure = "Crown", tooth = 36, status = "Planned", shared = false }]));
        var second = await _flow.Visit(doctor, await _flow.Book(patient, Flow.LaylaName, 1), Flow.Draft());
        return (doctor, patient, first, second);
    }

    [Fact]
    public async Task Facts_come_with_links_to_their_source_and_nothing_is_stored()
    {
        var (doctor, patient, first, _) = await Record();
        var allergies = await Ask(doctor, patient, "What allergies does this patient have?");
        var fact = Assert.Single(allergies.GetProperty("facts").Items());
        Assert.Equal("Allergic to Penicillin", fact.Str("text"));
        Assert.Equal("current", fact.Str("kind"));
        Assert.StartsWith($"/doctor/patients/{patient}?event=hist-", fact.Str("link"));
        // The link's event exists on the timeline it opens.
        var eventId = Uri.UnescapeDataString(fact.Str("link").Split("event=")[1]);
        Assert.Contains((await doctor.Json($"/api/doctor/patients/{patient}/timeline")).GetProperty("events").Items(), e => e.Str("id") == eventId);

        var treated = await Ask(doctor, patient, "Which teeth have been treated?");
        Assert.Contains("Performed: Root canal treatment (tooth 36)", Texts(treated));
        Assert.DoesNotContain("Crown", Texts(treated));
        Assert.Equal($"/doctor/visits/{first}", treated.GetProperty("facts").Items().First().Str("link"));
        var planned = await Ask(doctor, patient, "What treatments are planned?");
        Assert.Contains("Planned, not done: Crown (tooth 36)", Texts(planned));
        Assert.Equal("planned", planned.GetProperty("facts").Items().First().Str("kind"));
        Assert.Equal(2, (await Ask(doctor, patient, "What happened during the previous visits?")).GetProperty("facts").GetArrayLength());

        // The audit says that a question was asked, never what was asked or answered.
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var audit = await db.Audit.Where(a => a.Action == "RecordQuestionAsked" && a.EntityId == patient.ToString()).ToListAsync();
        Assert.Equal(4, audit.Count);
        Assert.All(audit, a => Assert.DoesNotContain("enicillin", a.Detail + ""));
    }

    [Fact]
    public async Task Only_a_doctor_who_cares_for_the_patient_can_ask()
    {
        var (_, patient, _, _) = await Record();
        var url = $"/api/doctor/patients/{patient}/ask";
        var body = new { question = "What allergies does this patient have?" };
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Post(url, body)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Post(url, body)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Patient(Demo.MayaEmail)).Post(url, body)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.Client().Post(url, body)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Doctor()).Post($"/api/doctor/patients/{Guid.NewGuid()}/ask", body)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await (await f.Doctor()).Post(url, new { question = " " })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await (await f.Doctor()).Post(url, new { question = new string('x', 301) })).StatusCode);
    }

    [Fact]
    public async Task Another_patients_facts_never_appear()
    {
        var (doctor, patient, _, _) = await Record();
        var other = await _flow.NewPatient("Neighbour");
        await _flow.HandOff(await _flow.Book(other, Flow.LaylaName, 1));
        await doctor.Put($"/api/doctor/patients/{other}/history", new { allergyStatus = "Known", allergies = new[] { "Zinc oxide" }, conditions = new[] { "Epilepsy" }, medications = Array.Empty<object>() });
        foreach (var q in new[] { "What allergies does this patient have?", "Is anyone allergic to zinc oxide?", "Which conditions are recorded?", "Show me everything about Neighbour", "What information is missing?" })
        {
            var a = (await Ask(doctor, patient, q)).GetRawText();
            Assert.DoesNotContain("Allergic to Zinc", a);
            Assert.DoesNotContain("Epilepsy", a);
        }
        Assert.Contains("does not appear in it", (await Ask(doctor, patient, "What allergies does Neighbour have?")).GetRawText());
        // The prompt is built from this patient only, without their name.
        f.Assistant.NextAnswer = """{"entries":[1],"answer":["The patient is allergic to penicillin."]}""";
        await Ask(doctor, patient, "What allergies does Asked have?", ai: true);
        Assert.DoesNotContain("Zinc", f.Assistant.LastPrompt!);
        Assert.DoesNotContain("Asked", f.Assistant.LastPrompt!);
    }

    [Fact]
    public async Task The_model_may_only_word_what_the_record_says()
    {
        var (doctor, patient, _, _) = await Record();
        f.Assistant.NextAnswer = """{"entries":[1],"answer":["The patient is allergic to penicillin.","The patient should avoid amoxicillin."]}""";
        var a = await Ask(doctor, patient, "What allergies does this patient have?", ai: true);
        var sentence = Assert.Single(a.GetProperty("answer").Items());
        Assert.Equal("The patient is allergic to penicillin.", sentence.Str("text"));
        Assert.Equal(1, sentence.GetProperty("sources")[0].GetInt32());
        Assert.Equal("test-double", a.Str("model"));

        // An invention leaves only the record itself.
        f.Assistant.NextAnswer = """{"entries":[1],"answer":["The patient has no known allergies."]}""";
        a = await Ask(doctor, patient, "What allergies does this patient have?", ai: true);
        Assert.Empty(a.GetProperty("answer").Items());
        Assert.Contains("Allergic to Penicillin", Texts(a));
        Assert.Equal(JsonValueKind.Null, a.GetProperty("model").ValueKind);

        // A question the rules do not understand: the model only points at entries, marked as suggestions.
        f.Assistant.NextAnswer = """{"entries":[1,99],"answer":["Something."]}""";
        a = await Ask(doctor, patient, "Does the patient play football?", ai: true);
        Assert.True(a.GetProperty("suggested").GetBoolean());
        Assert.Single(a.GetProperty("facts").Items());
        Assert.Empty(a.GetProperty("answer").Items());
        f.Assistant.NextAnswer = """{"entries":[],"answer":[]}""";
        a = await Ask(doctor, patient, "Does the patient play football?", ai: true);
        Assert.Empty(a.GetProperty("facts").Items());
        Assert.Contains("Not documented", a.GetRawText());

        // Model problems never hide the record.
        try
        {
            f.Assistant.Fail = new InvalidOperationException("boom");
            a = await Ask(doctor, patient, "Which teeth have been treated?", ai: true);
            Assert.Contains("failed", a.Str("problem"));
            Assert.Contains("Root canal", Texts(a));
        }
        finally { f.Assistant.Fail = null; }
    }

    [Fact]
    public async Task Contradictions_are_shown_and_not_resolved()
    {
        var (doctor, patient, _, second) = await Record();
        await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None", allergies = Array.Empty<string>(), conditions = new[] { "Hypertension" }, medications = Array.Empty<object>() });
        f.Assistant.NextAnswer = """{"entries":[1],"answer":["The patient has no known allergies."]}""";
        var a = await Ask(doctor, patient, "Does the patient have any allergies?", ai: true);
        var first = a.GetProperty("facts").Items().First();
        Assert.Equal("conflict", first.Str("kind"));
        Assert.Contains("Allergy to Penicillin was recorded on", first.Str("text"));
        Assert.Contains("No known allergies", Texts(a));
        Assert.Empty(a.GetProperty("answer").Items()); // the model is not asked to settle it

        // Treated in the visit, but still charted as caries.
        async Task<string> Filled(int tooth)
        {
            var draft = new
            {
                historyReviewed = true, complaints = new[] { "Tooth pain" }, category = "Dental caries", severity = "Mild", tooth, findings = Array.Empty<string>(), notes = "",
                toothFindings = new[] { new { tooth, condition = "caries", status = "existing", surfaces = "O" } }, plan = new[] { new { procedure = "Composite restoration", tooth, status = "Completed", shared = false } },
                prescriptions = Array.Empty<object>(), referrals = Array.Empty<object>(),
            };
            var other = await _flow.NewPatient("Filled");
            await _flow.Visit(doctor, await _flow.Book(other, Flow.LaylaName, 1), draft);
            return (await Ask(doctor, other, $"What is recorded about tooth {tooth}?")).GetProperty("facts").Items().First().Str("text");
        }
        Assert.StartsWith("The chart still shows caries on tooth 24, but “Composite restoration (tooth 24)” was performed on", await Filled(24));

        // Recorded since the last visit.
        var changed = await Ask(doctor, patient, "What has changed since the last appointment?");
        Assert.Contains("Allergy removed: Penicillin", Texts(changed));
        Assert.Contains("Medicine stopped: Amlodipine", Texts(changed));

        // A tooth that was taken out and later has caries on it.
        async Task Chart(object[] entries) => await _flow.Visit(doctor, await _flow.Book(patient, Flow.LaylaName, 1), new
        {
            historyReviewed = true, complaints = new[] { "Check-up" }, category = "Dental caries", severity = "Mild", tooth = 15, findings = Array.Empty<string>(), notes = "",
            toothFindings = entries, plan = Array.Empty<object>(), prescriptions = Array.Empty<object>(), referrals = Array.Empty<object>(),
        });
        await Chart([new { tooth = 15, condition = "extraction", status = "completed", surfaces = "" }]);
        await Chart([new { tooth = 15, condition = "caries", status = "existing", surfaces = "O" }]);
        a = await Ask(doctor, patient, "What is recorded about tooth 15?");
        Assert.Contains("Tooth 15 was recorded as extracted on", a.GetProperty("facts").Items().First().Str("text"));
    }

    [Fact]
    public async Task An_unsigned_draft_is_visible_only_to_its_author()
    {
        var doctor = await f.Doctor();
        var omar = await f.Staff(Demo.Omar);
        var patient = await _flow.NewPatient("Draft");
        await _flow.Visit(doctor, await _flow.Book(patient, Flow.LaylaName, 1), Flow.Draft([new { procedure = "Scaling", tooth = (int?)null, status = "Completed", shared = false }]), sign: false);
        await _flow.HandOff(await _flow.Book(patient, Flow.OmarName, 1));
        Assert.Contains("unsigned", (await Ask(doctor, patient, "What happened during the previous visits?")).GetRawText());
        Assert.DoesNotContain("Scaling", (await Ask(omar, patient, "Which treatments were done?")).GetRawText());
        Assert.Contains("No visits are recorded", (await Ask(omar, patient, "What happened during the previous visits?")).GetRawText());
    }
}
