using System.Net;
using System.Text.Json;
using Clinic.Api.Services.Explain;
using Clinic.Api.Services.Records;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>The fixed wording and the check of the model's wording (Phase 5f).</summary>
public sealed class ExplanationRuleTests
{
    internal static ExplainFact Fact(string kind, string term, int? tooth = 36, int day = 3) =>
        new($"{kind}:{term}:{tooth}", kind, term, term, tooth, new DateOnly(2026, 12, day), "Visit of 3 Dec 2026", "/doctor/visits/x") { Plain = PlainLanguage.ForCondition(term) ?? PlainLanguage.Find(term) };

    [Fact]
    public void Every_term_has_both_languages_and_makes_no_promise()
    {
        foreach (var t in PlainLanguage.Terms)
        {
            Assert.Matches(@"\p{IsArabic}", t.Ar);
            Assert.Matches(@"\p{IsArabic}", t.AboutAr);
            Assert.DoesNotMatch(@"\p{IsArabic}", t.En + t.AboutEn);
            Assert.DoesNotMatch(@"(?i)\b(must|should|best|safe|always|guarantee|cost|painless|you need)\b|%", t.AboutEn);
            foreach (var kind in new[] { "found", "noted", "planned", "proposed", "done" })
                foreach (var tooth in new int?[] { 11, 36, 48, 84, null })
                {
                    var (en, ar) = (Explanation.Standard(Fact(kind, t.Names[0], tooth), "en"), Explanation.Standard(Fact(kind, t.Names[0], tooth), "ar"));
                    if (tooth is { } n) { Assert.Contains($"(tooth {n})", en.You); Assert.Contains($"(رقم {n})", ar.You); }
                    Assert.DoesNotContain("  ", en.You + ar.You);
                    Assert.Equal(kind == "planned", en.You.Contains("has not been done yet"));
                    Assert.Equal(kind == "planned", ar.You.Contains("لسه ما اتعملتش"));
                }
        }
        // Every finding, assessment and procedure of the clinic's terminology is covered, except "Other".
        var uncovered = CatalogDefaults.V1.Where(i => i.Kind is CatalogKind.Finding or CatalogKind.Assessment or CatalogKind.ToothFinding or CatalogKind.Procedure && i.Label != "Other" && PlainLanguage.Find(i.Label) is null).Select(i => i.Label);
        Assert.Equal(["Radiographic finding", "Restoration present"], uncovered.Order());
        Assert.Equal(["other"], DentalChart.Conditions.Where(c => PlainLanguage.ForCondition(c.Code) is null).Select(c => c.Code));
    }

    [Theory]
    [InlineData("Crown lengthening")]
    [InlineData("Crown removal")]
    [InlineData("Root canal retreatment")]
    [InlineData("Other")]
    public void Similar_names_are_not_explained_by_guessing(string term)
    {
        Assert.Null(PlainLanguage.Find(term));
        var en = Explanation.Standard(Fact("planned", term), "en");
        Assert.Contains($"“{term}”", en.You);
        Assert.Null(en.General);
        Assert.Contains(Explanation.Gaps([Fact("planned", term)]), g => g.Contains($"no standard explanation for “{term}”"));
    }

    [Fact]
    public void The_text_separates_the_patients_record_from_general_information_and_says_what_is_missing()
    {
        var facts = new[] { Fact("found", "caries"), Fact("planned", "Crown", null), Fact("done", "Root canal treatment", 46) };
        var en = Explanation.Compose([.. facts.Select(f => Explanation.Standard(f, "en"))], "en");
        Assert.Contains("Your record shows a cavity (tooth decay) on your lower left back tooth (tooth 36).\n  In general: A cavity is", en);
        Assert.Contains("What is planned\n• Your treatment plan includes a crown. This has not been done yet. Your record does not say which tooth.", en);
        Assert.Contains("On 3 December 2026 you had root canal treatment on your lower right back tooth (tooth 46).", en);
        Assert.Contains("does not cover costs, risks, alternatives or the number of visits", en);
        var ar = Explanation.Compose([.. facts.Select(f => Explanation.Standard(f, "ar"))], "ar");
        Assert.Contains("مكتوب في ملفك: تسوّس في الضرس الكبير اللي تحت على الشمال (رقم 36).", ar);
        Assert.Contains("اتعمل ليك يوم 3 ديسمبر 2026: علاج عصب في الضرس الكبير اللي تحت على اليمين (رقم 46).", ar);
        Assert.Contains("رقم السنة مش مكتوب في ملفك.", ar);
        Assert.DoesNotMatch("[A-Za-z]", ar);
        Assert.Equal("اتعمل ليك يوم 3 ديسمبر 2026: خلع الضرس الكبير اللي فوق على اليمين (رقم 16).", Explanation.Standard(Fact("done", "Simple extraction", 16), "ar").You);
        // Nothing is planned: there is no treatment to warn about.
        Assert.DoesNotContain("costs", Explanation.Compose([Explanation.Standard(facts[0], "en")], "en"));
    }

    [Theory]
    [InlineData("planned", "Your treatment plan includes a crown for your lower left back tooth (tooth 36). It has not been done yet.", true)]
    [InlineData("planned", "A crown is planned for your lower left back tooth, tooth 36. This is not done yet.", true)]
    [InlineData("planned", "You had a crown on your lower left back tooth (tooth 36).", false)] // done
    [InlineData("planned", "A crown has been done on your lower left back tooth (tooth 36), not decided yet.", false)]
    [InlineData("planned", "The next step is a crown on your lower left back tooth (tooth 36). This has not been done yet.", false)] // an order nobody documented
    [InlineData("planned", "You need a crown on your lower left back tooth (tooth 36). It has not been done yet.", false)] // advice
    [InlineData("planned", "Your treatment plan includes a crown on your lower left back tooth (tooth 37). It has not been done yet.", false)] // other tooth
    [InlineData("planned", "Your treatment plan includes a crown on your lower left back tooth. It has not been done yet.", false)] // tooth number lost
    [InlineData("planned", "Your treatment plan includes a crown on your lower left back tooth (tooth 36) and an antibiotic. It has not been done yet.", false)] // invented
    [InlineData("planned", "Your treatment plan includes a crown on your lower left back tooth (tooth 36).", false)] // "not done" lost
    [InlineData("found", "Your record shows that you have a cavity, tooth decay, on your lower left back tooth (tooth 36).", true)]
    [InlineData("found", "Your record shows no cavity on your lower left back tooth (tooth 36), no tooth decay.", false)] // negated
    [InlineData("found", "Your lower left back tooth (tooth 36) has a cavity (tooth decay) and will need a filling.", false)]
    public void Reworded_lines_must_say_exactly_what_the_record_says(string kind, string text, bool ok) =>
        Assert.Equal(ok, Explanation.SameMeaning(text, Explanation.Standard(Fact(kind, kind == "found" ? "caries" : "Crown"), "en").You, kind));

    [Fact]
    public void A_line_that_fails_the_check_keeps_the_fixed_wording()
    {
        var standard = new[] { Explanation.Standard(Fact("found", "caries"), "en"), Explanation.Standard(Fact("planned", "Crown"), "en") };
        var drafted = Explanation.Parse("""{"lines":["You have a cavity (tooth decay) on your lower left back tooth (tooth 36).","We placed a crown on tooth 36."]}""")!;
        var (items, reworded) = Explanation.Merge(standard, drafted);
        Assert.Equal(1, reworded);
        Assert.Equal(drafted[0], items[0].You);
        Assert.Equal(standard[0].General, items[0].General);
        Assert.Equal(standard[1], items[1]);
        Assert.Null(Explanation.Parse("not json"));
        Assert.Equal(standard, Explanation.Merge(standard, []).Items);
    }

    [Fact]
    public void Facts_are_signed_entries_only_listed_once_with_disagreements_marked()
    {
        var at = new DateTimeOffset(2026, 12, 3, 10, 0, 0, TimeSpan.Zero);
        var visit = Guid.NewGuid();
        Evidence E(string topic, EvidenceKind kind, string text, string term, int tooth, bool draft = false) => new(topic, kind, text, "3 Dec 2026", "Visit", "/v") { Teeth = [tooth], Term = term, At = at, VisitId = visit, Draft = draft };
        var set = new PatientEvidence.Set(
        [
            E(Topics.Finding, EvidenceKind.Current, "Chart now, tooth 36: Caries (O)", "caries", 36),
            E(Topics.Finding, EvidenceKind.Past, "Dentist's assessment: Dental caries, tooth 36", "Dental caries", 36),
            E(Topics.Finding, EvidenceKind.Planned, "Chart now, tooth 36: Crown, planned", "crown", 36),
            E(Topics.Planned, EvidenceKind.Planned, "Planned, not done: Crown (tooth 36)", "Crown", 36),
            E(Topics.Done, EvidenceKind.Past, "Performed: Simple extraction (tooth 48)", "Simple extraction", 48),
            E(Topics.Planned, EvidenceKind.Planned, "Planned, not done: Veneer (tooth 11)", "Veneer", 11, draft: true),
            E(Topics.Finding, EvidenceKind.Conflict, "Two open plans for tooth 36 disagree", "", 36),
        ], "Test Patient", "P-1", at);
        var facts = Explanation.Facts(set, [], d => DateOnly.FromDateTime(d.UtcDateTime));
        Assert.Equal(["found:caries:36", "planned:Crown:36", $"done:Simple extraction:48:{visit:N}"], facts.Select(f => f.Key));
        Assert.Equal(["Caries (O) (tooth 36)", "Crown (tooth 36)", "Simple extraction (tooth 48)"], facts.Select(f => f.Text));
        Assert.Equal([true, true, false], facts.Select(f => f.Conflict is not null));
    }
}

/// <summary>Select → draft → edit → approve → share → withdraw through the API.</summary>
[Collection("db")]
public sealed class ExplanationApiTests(ClinicApiFactory f)
{
    private readonly Flow _flow = new(f);
    private Services.Assistant.IAssistantModel Model => f.Services.GetRequiredService<Services.Assistant.IAssistantModel>();
    private FakeAssistantModel Fake => (FakeAssistantModel)Model;

    private async Task<(Api Doctor, Guid Patient, string Url, Guid Visit)> Record()
    {
        var doctor = await f.Doctor();
        var patient = await _flow.NewPatient("Explained");
        var visit = await _flow.Visit(doctor, await _flow.Book(patient, Flow.LaylaName, 1), Flow.Draft([new { procedure = "Crown", tooth = 36, status = "Planned", shared = false }, new { procedure = "Root canal treatment", tooth = 46, status = "Completed", shared = false }]));
        return (doctor, patient, $"/api/doctor/patients/{patient}/explanations", visit);
    }

    private static async Task<JsonElement> Ok(HttpResponseMessage res)
    {
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        return await Api.Body(res);
    }
    private static string Key(JsonElement page, string text) => page.GetProperty("facts").Items().Single(x => x.Str("text").StartsWith(text)).Str("key");
    private async Task<T> Db<T>(Func<ClinicDbContext, Task<T>> read) { using var scope = f.Services.CreateScope(); return await read(scope.ServiceProvider.GetRequiredService<ClinicDbContext>()); }

    [Fact]
    public async Task An_approved_explanation_is_saved_with_its_sources_and_nothing_is_saved_before()
    {
        var (doctor, patient, url, visit) = await Record();
        var page = await doctor.Json(url);
        var keys = new[] { Key(page, "Crown (tooth 36)"), Key(page, "Root canal treatment (tooth 46)") };
        var draft = await Ok(await doctor.Post($"{url}/draft", new { keys, language = "ar", ai = true }));
        Assert.Contains("في خطة علاجك: طربوش (كراون) على الضرس الكبير اللي تحت على الشمال (رقم 36).", draft.Str("standard"));
        Assert.Equal(JsonValueKind.Null, draft.GetProperty("worded").ValueKind); // Arabic is never worded by the local model
        Assert.Equal(0, await Db(db => db.Explanations.CountAsync(x => x.PatientId == patient)));

        var text = draft.Str("standard") + "\nمستنيينك في الزيارة الجاية.";
        var saved = await Ok(await doctor.Post(url, new { draft = draft.Str("draft"), text, usedAi = true }));
        Assert.Equal((text, "ar", true), (saved.Str("text"), saved.Str("language"), saved.GetProperty("editedByDoctor").GetBoolean()));
        Assert.Equal(JsonValueKind.Null, saved.GetProperty("model").ValueKind); // claiming AI wording that never existed has no effect
        Assert.Equal([$"/doctor/visits/{visit}"], saved.GetProperty("sources").Items().Select(s => s.Str("link")).Distinct());
        Assert.Equal(Flow.LaylaName, saved.Str("approvedBy"));
        Assert.Equal(saved.Id(), (await doctor.Json(url)).GetProperty("saved").Items().Single().Id());

        // The audit names the steps, never the text. The saved text cannot change, whatever the application does.
        var audit = await Db(db => db.Audit.Where(a => a.EntityId == patient.ToString() && a.Action.StartsWith("Explanation")).ToListAsync());
        Assert.Contains(audit, a => a.Action == "ExplanationDrafted" && a.Detail == "ar · 2 entries");
        Assert.Contains(audit, a => a.Action == "ExplanationApprovedEdited");
        Assert.All(audit, a => Assert.DoesNotContain("طربوش", a.Detail + ""));
        foreach (var sql in new[] { "UPDATE clinic.\"PatientExplanations\" SET \"Text\" = 'x' WHERE \"Id\" = {0}", "DELETE FROM clinic.\"PatientExplanations\" WHERE \"Id\" = {0}" })
            Assert.Contains("immutable:", (await Assert.ThrowsAsync<Npgsql.PostgresException>(() => Db(db => db.Database.ExecuteSqlRawAsync(sql, saved.Id())))).Message);
    }

    [Fact]
    public async Task Ai_wording_is_checked_and_failures_fall_back_to_the_standard_wording()
    {
        var (doctor, _, url, _) = await Record();
        var keys = new[] { Key(await doctor.Json(url), "Crown (tooth 36)") };
        async Task<JsonElement> Draft(bool ai = true) => await Ok(await doctor.Post($"{url}/draft", new { keys, language = "en", ai }));
        try
        {
            Fake.NextAnswer = """{"lines":["A crown is planned on your lower left back tooth (tooth 36). It has not been done yet."]}""";
            var d = await Draft();
            Assert.Contains("• A crown is planned on your lower left back tooth (tooth 36).", d.Str("worded"));
            Assert.Contains("A crown is a cap", d.Str("worded"));
            Assert.DoesNotContain("Explained", Fake.LastPrompt); // the patient's name never reaches the model
            var saved = await Ok(await doctor.Post(url, new { draft = d.Str("draft"), text = d.Str("worded"), usedAi = true }));
            Assert.Equal(("test-double", false), (saved.Str("model"), saved.GetProperty("editedByDoctor").GetBoolean()));

            Fake.NextAnswer = """{"lines":["We placed your crown. It will last for 15 years."]}""";
            Assert.Contains("did not say exactly what the record says", (await Draft()).Str("problem"));
            Fake.Fail = new InvalidOperationException("boom");
            d = await Draft();
            Assert.Equal(JsonValueKind.Null, d.GetProperty("worded").ValueKind);
            Assert.Contains("The AI model failed", d.Str("problem"));
            Assert.Contains("Your treatment plan includes a crown", d.Str("standard"));
            (Fake.Fail, Fake.IsAvailable) = (null, false);
            Assert.Contains("not installed", (await Draft()).Str("problem"));
            Assert.Equal(JsonValueKind.Null, (await Draft(ai: false)).GetProperty("problem").ValueKind);
        }
        finally { (Fake.Fail, Fake.IsAvailable, Fake.NextAnswer) = (null, true, "{}"); }
    }

    [Fact]
    public async Task Only_the_treating_doctor_can_explain_and_drafts_belong_to_one_patient()
    {
        var (doctor, patient, url, _) = await Record();
        var keys = new[] { Key(await doctor.Json(url), "Crown (tooth 36)") };
        var draft = (await Ok(await doctor.Post($"{url}/draft", new { keys, language = "en", ai = false }))).Str("draft");
        var text = new string('a', 60);
        foreach (var (api, status) in new[] { (await f.Staff(Demo.Omar), HttpStatusCode.Forbidden), (await f.Reception(), HttpStatusCode.Forbidden), (await f.Patient(Demo.MayaEmail), HttpStatusCode.Forbidden), (f.Client(), HttpStatusCode.Unauthorized) })
        {
            Assert.Equal(status, (await api.Get(url)).StatusCode);
            Assert.Equal(status, (await api.Post($"{url}/draft", new { keys, language = "en" })).StatusCode);
            Assert.Equal(status, (await api.Post(url, new { draft, text })).StatusCode);
        }
        // Another patient of the same doctor, a changed draft, and bad input.
        var other = await _flow.NewPatient("Neighbour");
        await _flow.Visit(doctor, await _flow.Book(other, Flow.LaylaName, 1), Flow.Draft());
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post($"/api/doctor/patients/{other}/explanations", new { draft, text })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post($"/api/doctor/patients/{other}/explanations/draft", new { keys, language = "en", ai = false })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post(url, new { draft = draft[..^6] + "AAAAAA", text })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post(url, new { draft = "", text })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post(url, new { draft, text = " short " })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post($"{url}/draft", new { keys, language = "fr" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post($"{url}/draft", new { keys = Array.Empty<string>(), language = "en" })).StatusCode);
        Assert.Equal(0, await Db(db => db.Explanations.CountAsync(x => x.PatientId == patient || x.PatientId == other)));
    }

    [Fact]
    public async Task A_draft_cannot_be_approved_after_the_record_changed()
    {
        var (doctor, patient, url, _) = await Record();
        var draft = await Ok(await doctor.Post($"{url}/draft", new { keys = new[] { Key(await doctor.Json(url), "Crown (tooth 36)") }, language = "en", ai = false }));
        // The crown is placed in the next visit, so "not done yet" is no longer true.
        var booking = await _flow.Book(patient, Flow.LaylaName, 1);
        await _flow.HandOff(booking);
        var visit = (await Ok(await doctor.Post("/api/visits", new { appointmentId = booking.Id() }))).Id("visitId");
        var v = await doctor.Json($"/api/visits/{visit}");
        var step = v.GetProperty("openPlannedSteps").Items().Single().Id();
        var saved = await Ok(await doctor.Put($"/api/visits/{visit}/draft", new { version = v.GetProperty("version").GetUInt32(), draft = Flow.Draft(completedSteps: [step]) }));
        // Still a draft: the record has not changed yet, and the draft itself cannot be explained.
        Assert.DoesNotContain((await doctor.Json(url)).GetProperty("facts").Items(), x => x.Str("source").Contains("draft"));
        await Ok(await doctor.Post($"/api/visits/{visit}/sign", new { version = saved.GetProperty("version").GetUInt32(), confirmed = true }));
        var res = await doctor.Post(url, new { draft = draft.Str("draft"), text = draft.Str("standard") });
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        Assert.Contains("The record has changed", (await Api.Body(res)).Str("title"));
        Assert.Contains((await doctor.Json(url)).GetProperty("facts").Items(), x => x.Str("kind") == "done" && x.Str("text") == "Crown (tooth 36)");
    }

    [Fact]
    public async Task The_patient_sees_it_only_while_it_is_shared()
    {
        var (doctor, patient, url, _) = await Record();
        var draft = await Ok(await doctor.Post($"{url}/draft", new { keys = new[] { Key(await doctor.Json(url), "Crown (tooth 36)") }, language = "en", ai = false }));
        var id = (await Ok(await doctor.Post(url, new { draft = draft.Str("draft"), text = draft.Str("standard") }))).Id();
        var share = $"/api/doctor/explanations/{id}/share";
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post(share, new { })).StatusCode); // no portal account
        var email = $"explain-{Guid.NewGuid().ToString()[..8]}@example.test";
        Assert.Equal(HttpStatusCode.Created, (await (await f.Reception()).Post($"/api/patients/{patient}/portal-links", new { email, identityConfirmed = true, relationship = "Self" })).StatusCode);
        var portal = await f.Patient(email);
        var mine = $"/api/portal/explanations?patientId={patient}";
        Assert.Equal(0, (await portal.Json(mine)).GetArrayLength()); // approval alone shares nothing

        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Post(share, new { })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await doctor.Post(share, new { })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post(share, new { })).StatusCode);
        var shown = (await portal.Json(mine)).Items().Single();
        Assert.Equal((draft.Str("standard"), Flow.LaylaName, true), (shown.Str("text"), shown.Str("dentist"), shown.GetProperty("isNew").GetBoolean()));
        Assert.False(shown.TryGetProperty("sources", out _));
        Assert.False((await portal.Json(mine)).Items().Single().GetProperty("isNew").GetBoolean());
        Assert.NotEqual(JsonValueKind.Null, (await doctor.Json($"/api/doctor/explanations/{id}")).GetProperty("explanation").GetProperty("firstViewedAt").ValueKind);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Patient(Demo.MayaEmail)).Get(mine)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await doctor.Get(mine)).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await doctor.Post($"/api/doctor/explanations/{id}/withdraw", new { })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post($"/api/doctor/explanations/{id}/withdraw", new { })).StatusCode);
        Assert.Equal(0, (await portal.Json(mine)).GetArrayLength());
        Assert.Equal(1, await Db(db => db.Audit.CountAsync(a => a.Action == "ExplanationShared" && a.EntityId == patient.ToString())));
    }
}
