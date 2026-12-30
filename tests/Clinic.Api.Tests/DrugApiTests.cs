using System.Net;

namespace Clinic.Api.Tests;

/// <summary>The medicines pages, the interaction check with a patient's record, the doctor's alerts and signing with a serious interaction.</summary>
[Collection("db")]
public sealed class DrugApiTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    async Task<Guid> PatientOf(string doctorName, object history, string prefix = "Meds")
    {
        var patient = await flow.NewPatient(prefix);
        await flow.Book(patient, doctorName, 1);
        var doctor = await f.Staff(doctorName == Flow.LaylaName ? Demo.Layla : Demo.Omar);
        var res = await doctor.Put($"/api/doctor/patients/{patient}/history", history);
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        return patient;
    }

    [Fact]
    public async Task Only_a_doctor_reads_the_drug_reference()
    {
        var reception = await f.Reception();
        var patient = await f.Patient(Demo.MayaEmail);
        foreach (var url in new[] { "/api/doctor/drugs?q=ibu", "/api/doctor/drugs/ibuprofen", "/api/doctor/alerts" })
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get(url)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await patient.Get(url)).StatusCode);
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/doctor/drugs/check", new { medicines = new[] { "Ibuprofen", "Warfarin" } })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await new Api(f.CreateClient(), f).Get("/api/doctor/drugs?q=ibu")).StatusCode);
    }

    [Fact]
    public async Task A_doctor_finds_a_medicine_by_brand_and_reads_its_label()
    {
        var doctor = await f.Doctor();
        var start = await doctor.Json("/api/doctor/drugs");
        Assert.All(start.GetProperty("drugs").Items(), d => Assert.Equal("dental", d.Str("group")));
        Assert.True(start.GetProperty("total").GetInt32() >= 190);

        var hit = (await doctor.Json("/api/doctor/drugs?q=marevan")).GetProperty("drugs").Items().First();
        Assert.Equal(("warfarin", "marevan"), (hit.Str("id"), hit.Str("alias")));

        var label = await doctor.Json("/api/doctor/drugs/warfarin");
        Assert.StartsWith("https://", label.GetProperty("label").Str("url"));
        Assert.NotEmpty(label.GetProperty("sections").EnumerateObject());
        var with = label.GetProperty("interactions").Items().ToList();
        Assert.Equal("high", with[0].Str("level")); // the most serious come first
        Assert.Contains(with, i => i.GetProperty("with").Str("id") == "ibuprofen" && i.Str("level") == "high");
        Assert.Equal(HttpStatusCode.NotFound, (await doctor.Get("/api/doctor/drugs/no-such-medicine")).StatusCode);
    }

    [Fact]
    public async Task A_misspelled_medicine_is_asked_about_and_not_checked()
    {
        var doctor = await f.Doctor();
        var found = await doctor.Json("/api/doctor/drugs?q=augmantin");
        Assert.True(found.GetProperty("close").GetBoolean());
        Assert.Equal(("amoxicillin-and-clavulanate", "augmentin"), (found.GetProperty("drugs").Items().First().Str("id"), found.GetProperty("drugs").Items().First().Str("alias")));
        Assert.False((await doctor.Json("/api/doctor/drugs?q=augmentin")).GetProperty("close").GetBoolean());
        var nothing = await doctor.Json("/api/doctor/drugs?q=herbal%20tea");
        Assert.False(nothing.GetProperty("close").GetBoolean());
        Assert.Empty(nothing.GetProperty("drugs").Items());

        var check = await Api.Body(await doctor.Post("/api/doctor/drugs/check", new { medicines = new[] { "Marivan 5", "Ibuprofen", "بنادول", "Herbal tea" } }));
        var medicines = check.GetProperty("medicines").Items().ToList();
        Assert.Equal(System.Text.Json.JsonValueKind.Null, medicines[0].GetProperty("drug").ValueKind);
        Assert.Equal(("warfarin", "marevan"), (medicines[0].GetProperty("similar").Items().Single().Str("id"), medicines[0].GetProperty("similar").Items().Single().Str("alias")));
        Assert.Empty(medicines[1].GetProperty("similar").Items());
        Assert.Equal("acetaminophen", medicines[2].GetProperty("drug").Str("id")); // another spelling, not another name
        Assert.Empty(medicines[3].GetProperty("similar").Items());
        Assert.DoesNotContain(check.GetProperty("alerts").Items(), a => a.Str("code").StartsWith("interaction:")); // nothing is concluded from a name that is not certain
    }

    [Fact]
    public async Task A_combined_brand_leads_to_its_parts_and_a_medicine_without_a_us_label_says_so()
    {
        var doctor = await f.Doctor();
        var brand = (await doctor.Json("/api/doctor/drugs?q=rodogyl")).GetProperty("drugs").Items().First();
        Assert.Equal("Rodogyl", brand.Str("name"));
        Assert.Equal(["spiramycin", "metronidazole"], brand.GetProperty("parts").Items().Select(p => p.Str("id")));
        Assert.All(brand.GetProperty("parts").Items(), p => Assert.Equal("dental", p.Str("group")));
        var part = await doctor.Json("/api/doctor/drugs/metronidazole");
        Assert.Contains(part.GetProperty("partOf").Items(), p => p.Str("name") == "Rodogyl" && p.GetProperty("with").Items().Single().GetString() == "Spiramycin");

        var unlabelled = await doctor.Json("/api/doctor/drugs/etoricoxib");
        Assert.Equal(System.Text.Json.JsonValueKind.Null, unlabelled.GetProperty("label").ValueKind);
        var with = unlabelled.GetProperty("interactions").Items().ToList();
        // Also what only a rule knows, because neither of the two has a label.
        Assert.Contains(with, i => i.GetProperty("with").Str("id") == "acenocoumarol" && i.Str("level") == "high" && !i.GetProperty("quotes").Items().Any());

        var res = await Api.Body(await doctor.Post("/api/doctor/drugs/check", new { medicines = new[] { "Rodogyl", "Arcoxia 90", "Marevan" } }));
        var medicines = res.GetProperty("medicines").Items().ToList();
        Assert.Equal(["Spiramycin", "Metronidazole"], medicines[0].GetProperty("known").Items().Select(k => k.GetString()));
        Assert.Equal([true, true, false], medicines.Select(m => m.GetProperty("byGroup").GetBoolean())); // spiramycin and etoricoxib
        Assert.Contains(res.GetProperty("alerts").Items(), a => a.Str("title") == "Rodogyl + Marevan: INR rises: serious bleeding" && a.Str("level") == "high");
        Assert.Contains(res.GetProperty("alerts").Items(), a => a.Str("title") == "Arcoxia 90 + Marevan: serious bleeding" && a.Str("level") == "high");
    }

    [Fact]
    public async Task A_free_check_needs_medicines_and_names_what_it_does_not_know()
    {
        var doctor = await f.Doctor();
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post("/api/doctor/drugs/check", new { medicines = Array.Empty<string>() })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post("/api/doctor/drugs/check", new { medicines = Enumerable.Range(0, 16).Select(i => $"Medicine {i}") })).StatusCode);

        var tooLong = "Ibuprofen" + new string(' ', 155) + "warfarin";
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post("/api/doctor/drugs/check", new { medicines = new[] { tooLong } })).StatusCode);

        var res = await Api.Body(await doctor.Post("/api/doctor/drugs/check", new { medicines = new[] { "Brufen 400", "Marevan", "Herbal tea extract" } }));
        var found = Assert.Single(res.GetProperty("alerts").Items());
        Assert.Equal(("high", "Brufen 400 + Marevan: serious bleeding"), (found.Str("level"), found.Str("title")));
        Assert.NotEmpty(found.GetProperty("quotes").Items());
        var unknown = res.GetProperty("medicines").Items().Single(m => m.Str("name") == "Herbal tea extract");
        Assert.Equal(System.Text.Json.JsonValueKind.Null, unknown.GetProperty("drug").ValueKind);
        Assert.Empty(unknown.GetProperty("known").Items());

        // Two in one line, in the letters patients use: both are named and compared.
        var arabic = await Api.Body(await doctor.Post("/api/doctor/drugs/check", new { medicines = new[] { "بروفين ٤٠٠", "أسبرين ووارفارين" } }));
        Assert.Equal(["Aspirin", "Warfarin sodium"], arabic.GetProperty("medicines").Items().Last().GetProperty("known").EnumerateArray().Select(x => x.GetString()).Order());
        Assert.Contains(arabic.GetProperty("alerts").Items(), a => a.Str("title") == "بروفين ٤٠٠ + Warfarin sodium: serious bleeding" && a.Str("level") == "high");
    }

    [Fact]
    public async Task A_check_with_a_patient_uses_the_record_is_audited_and_stays_with_the_treating_doctor()
    {
        var patient = await PatientOf(Flow.LaylaName, new
        {
            allergyStatus = "Known", allergies = new[] { "Penicillin" },
            medications = new[] { new { name = "Warfarin 5 mg" }, new { name = "Aspirin (low dose)" } },
        });
        var doctor = await f.Doctor();
        var res = await Api.Body(await doctor.Post("/api/doctor/drugs/check", new { medicines = new[] { "Augmentin 1 g" }, patientId = patient }));
        var alerts = res.GetProperty("alerts").Items().ToList();
        Assert.Contains(alerts, a => a.Str("code").StartsWith("allergy_conflict:") && a.Str("level") == "high");
        Assert.Contains(alerts, a => a.Str("title").StartsWith("Augmentin 1 g + Warfarin 5 mg"));
        // What the patient already takes together is shown as well, apart: it is not about the new medicine.
        Assert.Equal(["Warfarin 5 mg + Aspirin (low dose): serious bleeding"], res.GetProperty("taken").Items().Select(a => a.Str("title")));
        Assert.DoesNotContain(alerts, a => a.Str("title").Contains("Warfarin 5 mg + Aspirin"));
        Assert.Equal(2, res.GetProperty("patient").GetProperty("medicines").Items().Count());

        var audit = await doctor.Json("/api/audit?action=MedicineCheck&take=20");
        Assert.Contains(audit.GetProperty("items").Items(), i => i.Str("entityId") == patient.ToString());

        var other = await (await f.Staff(Demo.Omar)).Post("/api/doctor/drugs/check", new { medicines = new[] { "Augmentin" }, patientId = patient });
        Assert.Equal(HttpStatusCode.Forbidden, other.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await doctor.Post("/api/doctor/drugs/check", new { medicines = new[] { "Augmentin" }, patientId = Guid.NewGuid() })).StatusCode);
    }

    [Fact]
    public async Task A_serious_interaction_in_a_prescription_needs_a_reason_before_signing()
    {
        var doctor = await f.Doctor();
        var patient = await flow.NewPatient("Interacts");
        var visit = await flow.Visit(doctor, await flow.Book(patient, Flow.LaylaName, 1), Flow.Draft(), sign: false);
        await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None", medications = new[] { new { name = "Marevan 5 mg" } } });

        async Task<System.Text.Json.JsonElement> Prescribe(string medication)
        {
            var version = (await doctor.Json($"/api/visits/{visit}")).GetProperty("version").GetUInt32();
            return await Api.Body(await doctor.Put($"/api/visits/{visit}/draft", new
            {
                version,
                draft = new
                {
                    historyReviewed = true, complaints = new[] { "Tooth pain" }, category = "Dental caries", severity = "Moderate", tooth = 36, findings = Array.Empty<string>(),
                    notes = "Synthetic interaction test.", toothFindings = Array.Empty<object>(), plan = Array.Empty<object>(), referrals = Array.Empty<object>(),
                    prescriptions = new[] { new { medication, instructions = "After food for 3 days", shared = false } },
                },
            }));
        }

        // Outside the reference: said openly, never passed over as "fine".
        Assert.Contains((await Prescribe("Herbal tea extract")).GetProperty("alerts").Items(), a => a.Str("code") == "prescription_unchecked" && a.Str("level") == "info");

        var saved = await Prescribe("Ibuprofen 400 mg");
        var alert = saved.GetProperty("alerts").Items().Single(a => a.Str("code").StartsWith("interaction:"));
        Assert.Equal("high", alert.Str("level"));
        var again = saved.GetProperty("version").GetUInt32();
        var refused = await doctor.Post($"/api/visits/{visit}/sign", new { version = again, confirmed = true });
        Assert.Equal((HttpStatusCode)422, refused.StatusCode);
        Assert.Contains((await Api.Body(refused)).GetProperty("requiredAcknowledgements").Items(), a => a.Str("code") == alert.Str("code"));

        var signed = await doctor.Post($"/api/visits/{visit}/sign", new { version = again, confirmed = true, acknowledgements = new[] { new { code = alert.Str("code"), reason = "Agreed with the cardiologist; INR check tomorrow (synthetic)." } } });
        Assert.True(signed.IsSuccessStatusCode, await signed.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task The_bell_lists_only_the_doctors_own_work()
    {
        var doctor = await f.Doctor();
        var alerts = await doctor.Json("/api/doctor/alerts");
        foreach (var part in new[] { "patients", "unsigned", "forms" }) Assert.Equal(System.Text.Json.JsonValueKind.Array, alerts.GetProperty(part).ValueKind);
        var omar = await (await f.Staff(Demo.Omar)).Json("/api/doctor/alerts");
        var mine = alerts.GetProperty("unsigned").Items().Select(v => v.Str("visitId")).ToHashSet();
        Assert.DoesNotContain(omar.GetProperty("unsigned").Items(), v => mine.Contains(v.Str("visitId")));
    }
}
