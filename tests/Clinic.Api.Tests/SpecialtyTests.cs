using System.Net;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Phase 7: specialist care over several visits, end to end against PostgreSQL.</summary>
[Collection("db")]
public sealed class SpecialtyTests(ClinicApiFactory f)
{
    private readonly Flow _flow = new(f);

    private async Task<T> Db<T>(Func<ClinicDbContext, Task<T>> action)
    {
        using var scope = f.Services.CreateScope();
        return await action(scope.ServiceProvider.GetRequiredService<ClinicDbContext>());
    }

    /// <summary>A doctor of their own for each test, so work lists contain only what the test made.</summary>
    private async Task<(string Name, Api Api)> NewDoctor()
    {
        var (_, email) = await _flow.Provision("Doctor");
        var name = await Db(async db =>
        {
            var u = await db.StaffUsers.Include(x => x.Doctor).FirstAsync(x => x.Email == email);
            u.MustChangePassword = false;
            (u.Doctor!.WorkDays, u.Doctor.WorkStart, u.Doctor.WorkEnd) = (127, new(9, 0), new(17, 0));
            await db.SaveChangesAsync();
            return u.FullName;
        });
        return (name, (await _flow.Login(email, "TempPassw0rd!")).Api);
    }

    private static Dictionary<string, object?> Draft(params object[] specialty) => new()
    {
        ["historyReviewed"] = true, ["complaints"] = new[] { "Tooth pain" }, ["category"] = "Other", ["severity"] = "Mild", ["tooth"] = null, ["findings"] = Array.Empty<string>(), ["notes"] = "Synthetic test visit.",
        ["toothFindings"] = Array.Empty<object>(), ["plan"] = Array.Empty<object>(), ["prescriptions"] = Array.Empty<object>(), ["referrals"] = Array.Empty<object>(), ["specialty"] = specialty,
    };

    private static object Entry(Guid caseId, string specialty, string kind, int[] teeth, string stage, object values, string status = "Active", string? reason = null, string? note = null, int? review = null) =>
        new { caseId, specialty, kind, teeth, stage, status, statusReason = reason, values, note, reviewDays = review };

    private async Task<Guid> Open(Api doctor, string doctorName, Guid patient)
    {
        var a = await _flow.Book(patient, doctorName, 3);
        await _flow.HandOff(a);
        return (await Api.Body(await doctor.Post("/api/visits", new { appointmentId = a.Id() }))).Id("visitId");
    }

    private static async Task<HttpResponseMessage> Save(Api doctor, Guid visit, Dictionary<string, object?> draft) =>
        await doctor.Put($"/api/visits/{visit}/draft", new { version = (await doctor.Json($"/api/visits/{visit}")).GetProperty("version").GetUInt32(), draft });

    private static async Task<HttpResponseMessage> Sign(Api doctor, Guid visit, object[]? acknowledgements = null) =>
        await doctor.Post($"/api/visits/{visit}/sign", new { version = (await doctor.Json($"/api/visits/{visit}")).GetProperty("version").GetUInt32(), confirmed = true, acknowledgements });

    private static async Task Ok(HttpResponseMessage res) => Assert.True(res.IsSuccessStatusCode, $"{(int)res.StatusCode}: {await res.Content.ReadAsStringAsync()}");

    private async Task<Guid> Signed(Api doctor, string doctorName, Guid patient, params object[] specialty)
    {
        var visit = await Open(doctor, doctorName, patient);
        await Ok(await Save(doctor, visit, Draft(specialty)));
        await Ok(await Sign(doctor, visit));
        return visit;
    }

    private static async Task<string[]> Problems(HttpResponseMessage res)
    {
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        return [.. (await Api.Body(res)).GetProperty("errors").GetProperty("specialty").Items().Select(x => x.GetString()!)];
    }

    private static async Task<string[]> Blockers(HttpResponseMessage res)
    {
        Assert.Equal(HttpStatusCode.UnprocessableEntity, res.StatusCode);
        return [.. (await Api.Body(res)).GetProperty("blockers").Items().Select(x => x.GetString()!)];
    }

    private static async Task<List<JsonElement>> Records(Api doctor, Guid patient) =>
        (await doctor.Json($"/api/doctor/patients/{patient}/specialties")).GetProperty("records").Items().ToList();

    private static string[] Strings(JsonElement list) => [.. list.EnumerateArray().Select(x => x.GetString()!)];

    private string TodayPlus(int days)
    {
        using var scope = f.Services.CreateScope();
        return scope.ServiceProvider.GetRequiredService<ClinicTime>().Today.AddDays(days).ToString("yyyy-MM-dd");
    }

    [Fact]
    public async Task The_web_client_uses_exactly_these_forms()
    {
        var doctor = await f.Doctor();
        var forms = await doctor.Json("/api/doctor/specialties");
        var path = SpecialtyModelTests.RepoFile("tests/fixtures/specialty-forms.json");
        var json = JsonSerializer.Serialize(forms, new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }).ReplaceLineEndings("\n");
        // After changing a form: run this test once with UPDATE_FIXTURES=1.
        if (Environment.GetEnvironmentVariable("UPDATE_FIXTURES") == "1") await File.WriteAllTextAsync(path, json + "\n");
        Assert.Equal((await File.ReadAllTextAsync(path)).ReplaceLineEndings("\n").Trim(), json.Trim());
    }

    [Fact]
    public async Task Only_doctors_with_access_to_the_patient_see_specialist_care()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Special");
        await Signed(doctor, name, patient, Entry(Guid.NewGuid(), "orthodontics", "Fixed braces", [], "Assessment", new { overjet = 6 }));
        var reception = await f.Reception();
        var portal = await f.Patient(Demo.MayaEmail);
        var (_, stranger) = await NewDoctor();
        foreach (var path in new[] { $"/api/doctor/patients/{patient}/specialties", $"/api/doctor/patients/{patient}/perio-evidence" })
        {
            Assert.Equal(HttpStatusCode.OK, (await doctor.Get(path)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await stranger.Get(path)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get(path)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await portal.Get(path)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await f.Client().Get(path)).StatusCode);
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get("/api/doctor/specialties")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.Client().Get("/api/doctor/specialties")).StatusCode);
        Assert.Equal(1, await Db(db => db.Audit.CountAsync(a => a.Action == "PatientSpecialtiesViewed" && a.EntityId == patient.ToString())));
    }

    [Fact]
    public async Task A_root_canal_treatment_runs_over_three_visits()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Endo");
        var id = Guid.NewGuid();
        object E(string stage, object values, string status = "Active", int? review = null) => Entry(id, "endodontics", "Root canal treatment", [36], stage, values, status, review: review);

        // First visit: a draft can be changed freely, even what the record is about.
        var first = await Open(doctor, name, patient);
        await Ok(await Save(doctor, first, Draft(Entry(id, "endodontics", "Root canal treatment", [37], "Assessment", new { cold = "Normal" }))));
        await Ok(await Save(doctor, first, Draft(E("Assessment", new { cold = "No response", pulpDiagnosis = "Pulp necrosis" }))));
        Assert.Equal(["Root canal treatment · 36: Choose the apical diagnosis."], await Blockers(await Sign(doctor, first)));
        await Ok(await Save(doctor, first, Draft(E("Assessment", new { cold = "No response", pulpDiagnosis = "Pulp necrosis", apicalDiagnosis = "Symptomatic apical periodontitis" }, review: 7))));
        Assert.True((await Records(doctor, patient)).Single().GetProperty("draftOnly").GetBoolean());
        await Ok(await Sign(doctor, first));

        // Second visit: continues the record. What the record is about can no longer change, whatever the client sends.
        var second = await Open(doctor, name, patient);
        var offered = (await doctor.Json($"/api/visits/{second}")).GetProperty("specialtyRecords").Items().Single();
        Assert.Equal((id, "Assessment", "Active"), (offered.Id(), offered.Str("stage"), offered.Str("status")));
        await Ok(await Save(doctor, second, Draft(Entry(id, "orthodontics", "Fixed braces", [11], "Cleaning and shaping", new { canals = new[] { new { canal = "MB", length = 20.5 }, new { canal = "Distal", length = 21.0 } } }))));
        await Ok(await Sign(doctor, second));

        var third = await Signed(doctor, name, patient, E("Root filling", new { canals = new[] { new { canal = "MB", length = 20.5, filled = true } }, technique = "Warm vertical", fillingLength = "0–2 mm from the apex" }, "Completed", 180));
        var record = (await Records(doctor, patient)).Single();
        Assert.Equal(("Root canal treatment · 36", "Completed", "Root filling"), (record.Str("title"), record.Str("status"), record.Str("stage")));
        var entries = record.GetProperty("entries").Items().ToList();
        Assert.Equal([first, second, third], entries.Select(e => e.Id("visitId")));
        Assert.All(entries, e => Assert.Equal((name, false), (e.Str("doctor"), e.GetProperty("draft").GetBoolean())));
        Assert.Equal(["Canals: MB: working length 20.5 mm; Distal: working length 21 mm"], Strings(entries[1].GetProperty("lines")));
        Assert.Equal(TodayPlus(180), record.Str("reviewDue"));

        // Signed visits show their own entry, the record page shows it with the visit, and every signature is in the audit log.
        var visit = await doctor.Json($"/api/visits/{first}");
        Assert.Equal("Assessment", visit.GetProperty("specialty").Items().Single().Str("stage"));
        Assert.Empty(visit.GetProperty("specialtyRecords").Items());
        Assert.Equal(3, (await doctor.Json($"/api/doctor/patients/{patient}/record")).GetProperty("visits").Items().Count(v => v.GetProperty("specialty").GetArrayLength() == 1));
        Assert.Equal(3, await Db(db => db.Audit.CountAsync(a => a.Action == "SpecialtyRecordSigned" && a.EntityId == id.ToString())));
        Assert.Equal(1, await Db(db => db.SpecialtyCases.CountAsync(c => c.PatientId == patient)));
    }

    [Fact]
    public async Task An_implant_is_signed_only_when_it_can_be_traced_and_safety_alerts_were_answered()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Implant");
        var id = Guid.NewGuid();
        var visit = await Open(doctor, name, patient);
        await Ok(await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None", conditions = Array.Empty<string>(), medications = new[] { new { name = "Alendronic acid" } } }));

        // Only looking at the area: the risk is a caution. Planning the surgery makes it an alert that must be answered.
        var saved = await Save(doctor, visit, Draft(Entry(id, "implants", "Dental implant", [46], "Maintenance", new { implantDiagnosis = "Healthy" })));
        Assert.Equal("caution", (await Api.Body(saved)).GetProperty("alerts").Items().Single(a => a.Str("code") == "mronj_risk").Str("level"));
        saved = await Save(doctor, visit, Draft(Entry(id, "implants", "Dental implant", [46], "Placement", new { system = "Demo Implant Co.", diameter = 4.1, length = 10 })));
        var alert = (await Api.Body(saved)).GetProperty("alerts").Items().Single(a => a.Str("code") == "mronj_risk");
        Assert.Equal("high", alert.Str("level"));
        Assert.Contains("Dental implant · 46 (placement)", alert.Str("detail"));

        Assert.Equal(["Dental implant · 46: Record the lot number, so the implant can be traced."], await Blockers(await Sign(doctor, visit)));
        await Ok(await Save(doctor, visit, Draft(Entry(id, "implants", "Dental implant", [46], "Placement", new { system = "Demo Implant Co.", lot = "TEST-001", diameter = 4.1, length = 10, isq = 68 }))));
        Assert.Contains("Acknowledge", (await Blockers(await Sign(doctor, visit))).Single());
        await Ok(await Sign(doctor, visit, [new { code = "mronj_risk", reason = "Discussed with the physician, low-dose oral therapy." }]));
        Assert.Contains("Lot number: TEST-001", Strings((await Records(doctor, patient)).Single().GetProperty("entries").Items().Single().GetProperty("lines")));
    }

    [Fact]
    public async Task Laboratory_work_waits_in_the_follow_ups_until_it_is_back()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Crown");
        var id = Guid.NewGuid();
        object E(string stage, object values, string status = "Active", int? review = null) => Entry(id, "prosthodontics", "Crown", [26], stage, values, status, review: review);
        async Task<List<JsonElement>> Work(Api who) => (await who.Json("/api/doctor/follow-ups")).GetProperty("specialties").Items().ToList();

        var draft = await Open(doctor, name, patient);
        await Ok(await Save(doctor, draft, Draft(E("Impression", new { lab = "Demo Lab", labSent = TodayPlus(0), labDue = TodayPlus(9) }, review: 10))));
        Assert.Empty(await Work(doctor)); // nothing is signed yet
        await Ok(await Sign(doctor, draft));
        var row = (await Work(doctor)).Single();
        Assert.Equal(patient, row.Id("patientId"));
        Assert.Equal(TodayPlus(10), row.GetProperty("record").Str("reviewDue"));
        var waiting = row.GetProperty("record").GetProperty("awaiting").Items().Single();
        Assert.Equal(("Laboratory work", TodayPlus(9)), (waiting.Str("label"), waiting.Str("due")));

        // A colleague who takes over has it on their list instead.
        var (otherName, other) = await NewDoctor();
        await Signed(other, otherName, patient, E("Try-in", new { fit = "Needs adjustment" }));
        Assert.Empty(await Work(doctor));
        Assert.Single((await Work(other)).Single().GetProperty("record").GetProperty("awaiting").Items());
        await Signed(other, otherName, patient, E("Fitted", new { labReceived = TodayPlus(0), fit = "Good", cement = "Resin cement" }, "Completed"));
        Assert.Empty(await Work(other)); // finished, nothing due
        var record = (await Records(doctor, patient)).Single();
        Assert.Empty(record.GetProperty("awaiting").Items());
        Assert.Equal([name, otherName, otherName], record.GetProperty("entries").Items().Select(e => e.Str("doctor")));
    }

    [Fact]
    public async Task A_biopsy_stays_open_until_the_result_is_recorded()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Biopsy");
        var id = Guid.NewGuid();
        object Operation(string[] checks) => Entry(id, "oral-surgery", "Biopsy", [], "Operation", new { checks, bleedingControl = "Controlled", aftercare = true, sampleSent = TodayPlus(0) });
        var visit = await Open(doctor, name, patient);
        await Ok(await Save(doctor, visit, Draft(Operation(["Right patient", "Right site"]))));
        Assert.Contains("Tick all four safety checks.", (await Blockers(await Sign(doctor, visit))).Single());
        await Ok(await Save(doctor, visit, Draft(Operation(["Right patient", "Right site", "Allergies checked", "X-ray on screen"]))));
        await Ok(await Sign(doctor, visit));
        Assert.Equal("Biopsy result", (await Records(doctor, patient)).Single().GetProperty("awaiting").Items().Single().Str("label"));
        await Signed(doctor, name, patient, Entry(id, "oral-surgery", "Biopsy", [], "Review", new { socket = "Healing well", resultReceived = TodayPlus(0), histology = "Synthetic result: fibrous tissue.", resultExplained = true }, "Completed"));
        Assert.Empty((await Records(doctor, patient)).Single().GetProperty("awaiting").Items());
    }

    [Fact]
    public async Task Orthodontic_measurements_can_be_followed_and_aligners_have_their_own_stages()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Ortho");
        var braces = Guid.NewGuid();
        object E(string stage, object values) => Entry(braces, "orthodontics", "Fixed braces", [], stage, values);
        await Signed(doctor, name, patient, E("Assessment", new { overjet = 8, crowdingUpper = 6.5, molarRight = "Class II" }));
        await Signed(doctor, name, patient, E("Appliance fitted", new { consentSigned = true, overjet = 7.5, wireUpper = "0.014 NiTi" }));
        await Signed(doctor, name, patient, E("Aligning", new { overjet = 5, crowdingUpper = 2 }));
        var entries = (await Records(doctor, patient)).Single().GetProperty("entries").Items().ToList();
        Assert.Equal([8, 7.5, 5], entries.Select(e => e.GetProperty("values").GetProperty("overjet").GetDouble()));

        var visit = await Open(doctor, name, patient);
        var aligners = Guid.NewGuid();
        Assert.Contains("listed stage", (await Problems(await Save(doctor, visit, Draft(Entry(aligners, "orthodontics", "Clear aligners", [], "Aligning", new { overjet = 5 }))))).Single());
        Assert.Contains("wireUpper", (await Problems(await Save(doctor, visit, Draft(Entry(aligners, "orthodontics", "Clear aligners", [], "Aligner review", new { wireUpper = "None" }))))).Single());
        // Changing the method: stop one record with a reason and start the other in the same visit.
        await Ok(await Save(doctor, visit, Draft(
            Entry(braces, "orthodontics", "Fixed braces", [], "Aligning", new { overjet = 5 }, "Stopped"),
            Entry(aligners, "orthodontics", "Clear aligners", [], "Aligner review", new { alignerNow = 1, alignerTotal = 24 }))));
        Assert.Contains("Say why", (await Blockers(await Sign(doctor, visit))).Single());
        await Ok(await Save(doctor, visit, Draft(
            Entry(braces, "orthodontics", "Fixed braces", [], "Aligning", new { overjet = 5 }, "Stopped", "Patient chose aligners."),
            Entry(aligners, "orthodontics", "Clear aligners", [], "Aligner review", new { alignerNow = 1, alignerTotal = 24 }))));
        await Ok(await Sign(doctor, visit));
        var records = await Records(doctor, patient);
        Assert.Equal([("Clear aligners", "Active"), ("Fixed braces", "Stopped")], records.Select(r => (r.Str("kind"), r.Str("status"))));
        Assert.Contains("Treatment stopped: Patient chose aligners.", Strings(records[1].GetProperty("entries").Items().Last().GetProperty("lines")));
    }

    [Fact]
    public async Task Periodontitis_is_staged_by_the_dentist_next_to_the_facts()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Perio");
        var id = Guid.NewGuid();
        var visit = await Open(doctor, name, patient);
        var draft = Draft(Entry(id, "periodontics", "Periodontal care", [], "Examination and diagnosis", new { perioDiagnosis = "Periodontitis" }));
        draft["perio"] = new
        {
            teeth = new object[]
            {
                new { tooth = 46, pd = new int?[] { 5, 3, 6, 4, 3, 5 }, recession = new int?[] { 1, 0, 2, 0, 0, 1 }, mobility = 1, furcation = new int?[] { 2, null } },
                new { tooth = 11, pd = new int?[] { 2, 2, 2, 2, 2, 2 } },
            },
        };
        draft["toothFindings"] = new[] { new { tooth = 36, condition = "missing", surfaces = "", status = "existing" } };
        await Ok(await Save(doctor, visit, draft));
        Assert.Equal(["Periodontal care: Choose the stage of periodontitis.", "Periodontal care: Choose the grade of periodontitis."], await Blockers(await Sign(doctor, visit)));
        draft["specialty"] = new[] { Entry(id, "periodontics", "Periodontal care", [], "Examination and diagnosis", new { perioDiagnosis = "Periodontitis", perioStage = "III", perioGrade = "B" }) };
        await Ok(await Save(doctor, visit, draft));
        await Ok(await Sign(doctor, visit));

        // The bone level measured on an X-ray of the same tooth: the newest version of the newest image counts.
        await Db(async db =>
        {
            var author = (await db.Visits.Include(v => v.Doctor).FirstAsync(v => v.Id == visit)).Doctor.UserId;
            foreach (var (day, versions) in new[] { (new DateOnly(2026, 6, 1), new[] { 60.0 }), (new DateOnly(2026, 11, 1), new[] { 20.0, 35.0 }) })
            {
                var file = new StoredFile { Sha256 = new string('0', 64), KeyId = "test", CreatedAt = DateTimeOffset.UtcNow };
                var image = new PatientImage { PatientId = patient, Kind = "bitewing", Teeth = [46], TakenOn = day, Format = "png", MediaType = "image/png", FileName = "x.png", Sha256 = file.Sha256, FileId = file.Id, UploadedBy = author, UploadedAt = DateTimeOffset.UtcNow };
                db.AddRange(file, image);
                await db.SaveChangesAsync();
                for (var n = 0; n < versions.Length; n++)
                {
                    db.ImageAnnotations.Add(new ImageAnnotationSet { ImageId = image.Id, Number = n + 1, ItemCount = 1, AuthorId = author, CreatedAt = DateTimeOffset.UtcNow, Content = Annotations.Serialise(new(null, [new("b", "boneLevel", [[0, 0], [0, versions[n]], [0, 100]], null, 46)])) });
                    await db.SaveChangesAsync(); // one by one: versions are numbered in order
                }
            }
            return true;
        });
        var facts = await doctor.Json($"/api/doctor/patients/{patient}/perio-evidence");
        Assert.Equal([36], facts.GetProperty("missingTeeth").Items().Select(t => t.GetInt32()));
        Assert.Equal([11, 46], facts.GetProperty("teeth").Items().Select(t => t.GetProperty("tooth").GetInt32()));
        var molar = facts.GetProperty("teeth").Items().Last();
        Assert.Equal((6, 8, 1, 2), (molar.GetProperty("maxPd").GetInt32(), molar.GetProperty("interdentalCal").GetInt32(), molar.GetProperty("mobility").GetInt32(), molar.GetProperty("furcation").GetInt32()));
        Assert.Equal((35, "2026-11-01"), (molar.GetProperty("bone").GetProperty("percent").GetInt32(), molar.GetProperty("bone").Str("takenOn")));
        // Attachment loss that was not recorded stays unknown, and no conclusion is offered.
        Assert.Equal(JsonValueKind.Null, facts.GetProperty("teeth").Items().First().GetProperty("interdentalCal").ValueKind);
        Assert.DoesNotContain("stage", facts.GetRawText(), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("grade", facts.GetRawText(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task A_childs_care_needs_the_guardians_agreement_and_accepts_primary_teeth()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Child");
        var id = Guid.NewGuid();
        var visit = await Open(doctor, name, patient);

        // Reception's identity check of a guardian is visible as a date, never with the guardian's address.
        async Task<JsonElement> Page() => await doctor.Json($"/api/doctor/patients/{patient}/specialties");
        Assert.Equal(JsonValueKind.Null, (await Page()).GetProperty("guardianVerifiedOn").ValueKind);
        var reception = await f.Reception();
        var email = $"guardian-{patient:N}@example.test";
        var link = await Api.Body(await reception.Post($"/api/patients/{patient}/portal-links", new { email, relationship = "Guardian", personName = "Synthetic Guardian", adultConfirmed = true, identityConfirmed = true }));
        var checkedPage = await Page();
        Assert.Matches(@"^\d{4}-\d{2}-\d{2}$", checkedPage.Str("guardianVerifiedOn"));
        Assert.DoesNotContain(email, checkedPage.GetRawText());
        await Ok(await reception.Http.DeleteAsync($"/api/patients/{patient}/portal-links/{link.Id()}"));
        Assert.Equal(JsonValueKind.Null, (await Page()).GetProperty("guardianVerifiedOn").ValueKind);

        object E(object values) => Entry(id, "paediatric", "Child dental care", [], "Treatment", values);
        var rows = new[] { new { tooth = 74, treatment = "Pulpotomy" }, new { tooth = 75, treatment = "Extraction" } };
        await Ok(await Save(doctor, visit, Draft(E(new { accompaniedBy = "Mother", toothTreatment = rows }))));
        Assert.Contains("guardian agreed", (await Blockers(await Sign(doctor, visit))).Single());
        Assert.Contains("FDI", (await Problems(await Save(doctor, visit, Draft(E(new { accompaniedBy = "Mother", toothTreatment = new[] { new { tooth = 99, treatment = "Filling" } } }))))).Single());
        await Ok(await Save(doctor, visit, Draft(E(new { accompaniedBy = "Mother", guardianConsent = true, behaviour = "3 Positive", toothTreatment = rows }))));
        await Ok(await Sign(doctor, visit));
        Assert.Contains("Teeth treated: 74: treatment Pulpotomy; 75: treatment Extraction", Strings((await Records(doctor, patient)).Single().GetProperty("entries").Items().Single().GetProperty("lines")));
    }

    [Fact]
    public async Task Wrong_input_is_explained_and_nothing_is_saved()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Invalid");
        var visit = await Open(doctor, name, patient);
        async Task Refused(string expected, params object[] entries) => Assert.Contains(await Problems(await Save(doctor, visit, Draft(entries))), p => p.Contains(expected));
        object Endo(int[] teeth, string stage, object values, string status = "Active", string? note = null, int? review = null) =>
            Entry(Guid.NewGuid(), "endodontics", "Root canal treatment", teeth, stage, values, status, note: note, review: review);

        await Refused("listed specialty", Entry(Guid.NewGuid(), "astrology", "x", [], "x", new { }));
        await Refused("kind of treatment", Entry(Guid.NewGuid(), "endodontics", "Braces", [36], "Assessment", new { }));
        await Refused("Choose one tooth", Endo([36, 37], "Assessment", new { }));
        await Refused("listed stage", Endo([36], "Aligning", new { }));
        await Refused("between 8 and 35 mm", Endo([36], "Cleaning and shaping", new { canals = new[] { new { canal = "MB", length = 99 } } }));
        await Refused("no field", Endo([36], "Assessment", new { iban = "x" }));
        await Refused("Choose Active", Endo([36], "Assessment", new { }, "Perfect"));
        await Refused("within one year", Endo([36], "Assessment", new { }, review: 366));
        await Refused("limited to 1000", Endo([36], "Assessment", new { }, note: new string('x', 1001)));
        var twice = Endo([36], "Assessment", new { });
        await Refused("once in a visit", twice, twice);
        await Refused("already has the same record", Endo([36], "Assessment", new { }), Endo([36], "Assessment", new { }));
        await Refused("At most 12", [.. Enumerable.Range(11, 7).Concat(Enumerable.Range(21, 7)).Select(t => Endo([t], "Assessment", new { }))]);
        Assert.Equal(0, await Db(db => db.SpecialtyCases.CountAsync(c => c.PatientId == patient)));
        Assert.Empty(await Records(doctor, patient));
    }

    [Fact]
    public async Task A_record_belongs_to_one_patient_and_a_second_one_for_the_same_treatment_is_refused()
    {
        var (name, doctor) = await NewDoctor();
        var (patient, other) = (await _flow.NewPatient("One"), await _flow.NewPatient("Two"));
        var id = Guid.NewGuid();
        object E(Guid caseId) => Entry(caseId, "periodontics", "Periodontal care", [], "Examination and diagnosis", new { perioDiagnosis = "Gingivitis" });
        await Signed(doctor, name, patient, E(id));
        var visit = await Open(doctor, name, other);
        Assert.Contains("not available for this patient", (await Problems(await Save(doctor, visit, Draft(E(id))))).Single());

        var next = await Open(doctor, name, patient);
        Assert.Contains("Continue it instead", (await Problems(await Save(doctor, next, Draft(E(Guid.NewGuid()))))).Single());
        // Closing the old record in this visit makes room for a new course of the same treatment.
        await Ok(await Save(doctor, next, Draft(Entry(id, "periodontics", "Periodontal care", [], "Re-examination", new { perioDiagnosis = "Periodontal health" }, "Completed"), E(Guid.NewGuid()))));
    }

    [Fact]
    public async Task A_draft_is_private_and_removing_an_entry_removes_the_record_it_started()
    {
        var (name, doctor) = await NewDoctor();
        var (otherName, colleague) = await NewDoctor();
        var patient = await _flow.NewPatient("Private");
        var earlier = Guid.NewGuid();
        object Earlier(object values) => Entry(earlier, "orthodontics", "Fixed braces", [], "Assessment", values);
        await Signed(colleague, otherName, patient, Earlier(new { overjet = 4 }));
        var visit = await Open(doctor, name, patient);
        var started = Guid.NewGuid();
        object Started() => Entry(started, "endodontics", "Root canal treatment", [36], "Assessment", new { cold = "Normal" });
        await Ok(await Save(doctor, visit, Draft(Earlier(new { overjet = 3 }), Started())));
        Assert.Equal([2, 1], (await Records(doctor, patient)).Select(r => r.GetProperty("entries").GetArrayLength()).OrderDescending());
        var seen = (await Records(colleague, patient)).Single(); // the signed entry only
        Assert.Equal(4, seen.GetProperty("entries").Items().Single().GetProperty("values").GetProperty("overjet").GetInt32());
        Assert.Equal(HttpStatusCode.Forbidden, (await colleague.Put($"/api/visits/{visit}/draft", new { version = 0, draft = Draft() })).StatusCode);
        // A colleague cannot write into a record that exists only in someone else's draft.
        var theirs = await Open(colleague, otherName, patient);
        Assert.Contains("not available", (await Problems(await Save(colleague, theirs, Draft(Started())))).Single());

        // Older clients that do not know specialties leave them alone; an empty list removes them.
        var silent = Draft();
        silent.Remove("specialty");
        await Ok(await Save(doctor, visit, silent));
        Assert.Equal(2, (await doctor.Json($"/api/visits/{visit}")).GetProperty("specialty").GetArrayLength());
        await Ok(await Save(doctor, visit, Draft()));
        Assert.Equal((0, 1), await Db(async db => (await db.SpecialtyEntries.CountAsync(e => e.VisitId == visit), await db.SpecialtyCases.CountAsync(c => c.PatientId == patient))));
    }

    [Fact]
    public async Task A_stale_save_is_refused_and_keeps_the_newer_entry()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Stale");
        var visit = await Open(doctor, name, patient);
        var id = Guid.NewGuid();
        object E(int overjet) => Entry(id, "orthodontics", "Fixed braces", [], "Assessment", new { overjet });
        object Perio(Guid caseId) => Entry(caseId, "periodontics", "Periodontal care", [], "Supportive care", new { motivation = "Good" });
        async Task<uint> Version() => (await doctor.Json($"/api/visits/{visit}")).GetProperty("version").GetUInt32();
        var version = await Version();
        await Ok(await Save(doctor, visit, Draft(E(5))));
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Put($"/api/visits/{visit}/draft", new { version, draft = Draft(E(9)) })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Put($"/api/visits/{visit}/draft", new { version, draft = Draft(E(9), Perio(Guid.NewGuid())) })).StatusCode);
        Assert.Equal(5, (await doctor.Json($"/api/visits/{visit}")).GetProperty("specialty").Items().Single().GetProperty("values").GetProperty("overjet").GetInt32());

        // Two windows save at the same moment: one wins, the other is told, and there is one record.
        version = await Version();
        var fresh = Guid.NewGuid();
        var results = await Task.WhenAll(Enumerable.Range(1, 2).Select(n => doctor.Put($"/api/visits/{visit}/draft", new { version, draft = Draft(E(n), Perio(fresh)) })));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], results.Select(r => r.StatusCode).Order());
        Assert.Equal(2, await Db(db => db.SpecialtyEntries.CountAsync(e => e.VisitId == visit)));
    }

    [Fact]
    public async Task Signed_specialist_care_cannot_be_changed_even_in_the_database()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Frozen");
        var id = Guid.NewGuid();
        var visit = await Signed(doctor, name, patient, Entry(id, "orthodontics", "Fixed braces", [], "Assessment", new { overjet = 6 }));
        Assert.Equal(HttpStatusCode.Conflict, (await Save(doctor, visit, Draft())).StatusCode);
        foreach (var sql in new[]
        {
            $"""UPDATE clinic."SpecialtyEntries" SET "Note" = 'changed' WHERE "VisitId" = '{visit}'""",
            $"""DELETE FROM clinic."SpecialtyEntries" WHERE "VisitId" = '{visit}'""",
            $"""UPDATE clinic."SpecialtyCases" SET "Kind" = 'Clear aligners' WHERE "Id" = '{id}'""",
            $"""DELETE FROM clinic."SpecialtyCases" WHERE "Id" = '{id}'""",
            $"""INSERT INTO clinic."SpecialtyEntries" ("Id","CaseId","VisitId","PatientId","AuthorId","Stage","Status","Values","CreatedAt","UpdatedAt") SELECT gen_random_uuid(), "CaseId", "VisitId", "PatientId", "AuthorId", 'Retention', 'Active', "Values", now(), now() FROM clinic."SpecialtyEntries" WHERE "VisitId" = '{visit}'""",
        })
        {
            var ex = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => Db(db => db.Database.ExecuteSqlRawAsync(sql)));
            Assert.StartsWith("immutable:", ex.MessageText);
        }
        Assert.Equal(6, (await Records(doctor, patient)).Single().GetProperty("entries").Items().Single().GetProperty("values").GetProperty("overjet").GetInt32());
    }

    [Fact]
    public async Task The_timeline_the_record_search_and_printed_papers_know_specialist_care()
    {
        var (name, doctor) = await NewDoctor();
        var patient = await _flow.NewPatient("Story");
        var plain = await Open(doctor, name, patient);
        var withPerio = Draft();
        withPerio["perio"] = new { teeth = new[] { new { tooth = 11, pd = new int?[] { 2, 2, 2, 2, 2, 2 } } } };
        await Ok(await Save(doctor, plain, withPerio));
        async Task<HttpResponseMessage> Print(string kind, Guid entity) => await doctor.Post("/api/documents/issue", new { kind, entityId = entity });
        Assert.Equal(HttpStatusCode.Conflict, (await Print("perio-chart", plain)).StatusCode); // a draft is not printed
        await Ok(await Sign(doctor, plain));

        var chart = await Api.Body(await Print("perio-chart", plain));
        var check = await f.Client().Json($"/api/public{chart.Str("verifyPath")}");
        Assert.Equal(("valid", "Periodontal chart"), (check.Str("status"), check.Str("title")));
        Assert.Equal(["1 tooth charted"], Strings(check.GetProperty("facts")));

        var visit = await Signed(doctor, name, patient, Entry(Guid.NewGuid(), "implants", "Dental implant", [46], "Planning", new { imagingReviewed = true, boneWidth = 7 }, note: "Wait for healing."));
        Assert.Equal(HttpStatusCode.Conflict, (await Print("perio-chart", visit)).StatusCode); // no chart in this visit
        var summary = await Api.Body(await Print("visit-summary", visit));
        Assert.Equal("valid", (await f.Client().Json($"/api/public{summary.Str("verifyPath")}")).Str("status"));

        var line = (await doctor.Json($"/api/doctor/patients/{patient}/timeline")).GetProperty("events").Items().Single(e => e.Str("type") == "specialty");
        Assert.Equal(("Dental implant · 46: Planning", "Implants", visit), (line.Str("title"), line.Str("detail"), line.Id("visitId")));
        Assert.Contains("Bone width: 7 mm", Strings(line.GetProperty("items")));

        var answer = await Api.Body(await doctor.Post($"/api/doctor/patients/{patient}/ask", new { question = "What is recorded about tooth 46?" }));
        Assert.Contains("Bone width: 7 mm", answer.GetRawText());
    }
}
