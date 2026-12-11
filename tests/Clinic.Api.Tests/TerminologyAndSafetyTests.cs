using System.Net;
using System.Text.Json;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Phase 2 — rule-based clinical safety checks (pure rules, no database).</summary>
public sealed class SafetyRuleTests
{
    static readonly List<CatalogEntry> Catalog = CatalogDefaults.V1
        .Select(i => new CatalogEntry { Kind = i.Kind, Label = i.Label, RiskFlags = i.Flags ?? [], DrugClass = i.DrugClass, Invasive = i.Invasive }).ToList();

    static MedicalHistoryEntry History(AllergyStatus status = AllergyStatus.None, string[]? allergies = null, string[]? conditions = null, params string[] meds) => new()
    {
        AllergyStatus = status, Allergies = allergies ?? [], Conditions = conditions ?? [],
        Medications = meds.Select(m => new MedicationEntry(m, null, null)).ToList(),
    };

    static List<SafetyAlert> Run(MedicalHistoryEntry? h, string[]? procedures = null, string[]? rx = null) =>
        ClinicalSafety.Evaluate(h, Catalog, new SafetyContext(procedures ?? [], rx ?? []));

    [Fact]
    public void Penicillin_allergy_blocks_amoxicillin_by_drug_class()
    {
        var alerts = Run(History(AllergyStatus.Known, ["Penicillin"]), rx: ["Amoxicillin 500 mg capsules"]);
        var a = Assert.Single(alerts, x => x.Code.StartsWith("allergy_conflict:"));
        Assert.Equal("high", a.Level);
        Assert.True(a.RequiresAcknowledgement);
        Assert.DoesNotContain(Run(History(AllergyStatus.Known, ["Penicillin"]), rx: ["Paracetamol 500 mg"]), x => x.Code.StartsWith("allergy_conflict"));
    }

    [Fact]
    public void Allergy_named_in_the_medicine_is_a_conflict_even_without_a_catalogue_match()
    {
        var alerts = Run(History(AllergyStatus.Known, ["Chlorhexidine"]), rx: ["Chlorhexidine gel 1%"]);
        Assert.Contains(alerts, x => x.Code.StartsWith("allergy_conflict:") && x.Level == "high");
    }

    [Fact]
    public void Unknown_allergy_status_is_high_only_when_prescribing()
    {
        Assert.Equal("caution", Assert.Single(Run(History(AllergyStatus.Unknown)), x => x.Code == "allergy_unknown").Level);
        Assert.Equal("high", Assert.Single(Run(null, rx: ["Paracetamol"]), x => x.Code == "allergy_unknown").Level);
        Assert.DoesNotContain(Run(History(AllergyStatus.None), rx: ["Paracetamol"]), x => x.Code == "allergy_unknown");
    }

    [Fact]
    public void Bleeding_risk_from_medicine_becomes_high_with_invasive_treatment()
    {
        var h = History(AllergyStatus.None, meds: "Warfarin 3 mg");
        var calm = Assert.Single(Run(h, ["Composite restoration"]), x => x.Code == "bleeding_risk");
        Assert.Equal("caution", calm.Level);
        Assert.Contains("Warfarin 3 mg", calm.Sources);
        var surgical = Assert.Single(Run(h, ["Simple extraction"]), x => x.Code == "bleeding_risk");
        Assert.Equal("high", surgical.Level);
        Assert.Contains("Simple extraction", surgical.Detail);
    }

    [Fact]
    public void Condition_flags_raise_their_own_alerts()
    {
        var alerts = Run(History(AllergyStatus.None, conditions: ["Antiresorptive therapy (bisphosphonate / denosumab)", "Diabetes", "Pregnancy", "Hypertension"]), ["Implant placement"]);
        Assert.Equal("high", alerts.Single(a => a.Code == "mronj_risk").Level);
        Assert.Contains(alerts, a => a.Code == "healing_risk" && a.Sources.Contains("Diabetes"));
        Assert.Contains(alerts, a => a.Code == "pregnancy");
        Assert.Contains(alerts, a => a.Code == "cardiac");
        Assert.Equal("high", alerts[0].Level); // high alerts are listed first
    }

    [Fact]
    public void Nsaid_with_asthma_is_a_caution_and_unrecognised_medicines_are_reported()
    {
        var alerts = Run(History(AllergyStatus.None, conditions: ["Asthma"], meds: "Herbal tea extract"), rx: ["Ibuprofen 400 mg"]);
        Assert.Contains(alerts, a => a.Code.StartsWith("nsaid_asthma:") && a.Level == "caution");
        var info = Assert.Single(alerts, a => a.Code == "medications_unchecked");
        Assert.Equal(["Herbal tea extract"], info.Sources);
    }

    [Fact]
    public void Nothing_recorded_and_nothing_planned_gives_only_the_allergy_prompt()
    {
        Assert.Equal(["allergy_unknown"], Run(null).Select(a => a.Code));
        Assert.Empty(Run(History()));
    }
}

/// <summary>Phase 2 — configurable terminology, medications and the safety acknowledgement at signing.</summary>
[Collection("db")]
public sealed class TerminologyAndSafetyTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    static object DraftWith(object[] plan, object[] prescriptions) => new
    {
        historyReviewed = true,
        complaints = new[] { "Tooth pain" },
        category = "Dental caries",
        severity = "Moderate",
        tooth = 36,
        findings = Array.Empty<string>(),
        notes = "Synthetic safety test.",
        toothFindings = Array.Empty<object>(),
        plan,
        prescriptions,
        referrals = Array.Empty<object>(),
    };

    [Fact]
    public async Task Staff_read_active_terminology_and_patients_cannot()
    {
        var catalog = await (await f.Reception()).Json("/api/catalog");
        Assert.Contains(catalog.GetProperty("procedure").Items(), p => p.Str("label") == "Simple extraction" && p.GetProperty("invasive").GetBoolean());
        Assert.Contains(catalog.GetProperty("medication").Items(), m => m.Str("label") == "Amoxicillin" && m.Str("drugClass") == "Penicillin");
        Assert.Contains(catalog.GetProperty("complaint").Items(), c => c.Str("label") == "Tooth pain");
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Patient(Demo.MayaEmail)).Get("/api/catalog")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await new Api(f.CreateClient(), f).Get("/api/catalog")).StatusCode);
    }

    [Fact]
    public async Task Clinical_lead_manages_terminology_with_validation_concurrency_and_audit()
    {
        var lead = await f.Doctor();
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Get("/api/catalog/manage")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Post("/api/catalog/manage", new { kind = "Procedure", label = "X-ray" })).StatusCode);

        var label = $"Pulpotomy {Guid.NewGuid().ToString()[..4]}";
        var created = await lead.Post("/api/catalog/manage", new { kind = "Procedure", label, invasive = false });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var entry = await Api.Body(created);
        Assert.Contains((await lead.Json("/api/catalog")).GetProperty("procedure").Items(), p => p.Str("label") == label);

        // Duplicates are case-insensitive; flags must fit the list; unknown flags and kinds are refused.
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Post("/api/catalog/manage", new { kind = "Procedure", label = label.ToUpperInvariant() })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Post("/api/catalog/manage", new { kind = "Procedure", label = "Flagged proc", riskFlags = new[] { "bleeding" } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Post("/api/catalog/manage", new { kind = "Medication", label = "Odd drug", riskFlags = new[] { "magic" } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Post("/api/catalog/manage", new { kind = "Complaint", label = "Hurts", invasive = true })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Post("/api/catalog/manage", new { kind = "Pet", label = "Cat" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Post("/api/catalog/manage", new { kind = "Procedure", label = " " })).StatusCode);

        // Deactivate: hidden from pickers, still listed for the lead. A stale version is refused.
        var version = entry.GetProperty("version").GetUInt32();
        var off = await lead.Put($"/api/catalog/manage/{entry.Id()}", new { version, label, active = false, invasive = true });
        Assert.Equal(HttpStatusCode.OK, off.StatusCode);
        Assert.True((await Api.Body(off)).GetProperty("invasive").GetBoolean());
        Assert.DoesNotContain((await lead.Json("/api/catalog")).GetProperty("procedure").Items(), p => p.Str("label") == label);
        Assert.Contains((await lead.Json("/api/catalog/manage")).GetProperty("entries").Items(), e => e.Str("label") == label && !e.GetProperty("active").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await lead.Put($"/api/catalog/manage/{entry.Id()}", new { version, label, active = true })).StatusCode);

        var audit = await lead.Json("/api/audit?action=CatalogEntryChanged&take=20");
        Assert.Contains(audit.GetProperty("items").Items(), i => i.Str("detail").Contains("deactivated"));
    }

    [Fact]
    public async Task Current_medicines_are_validated_and_kept_in_the_history_version()
    {
        var patient = await flow.NewPatient("Meds");
        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        var doctor = await f.Doctor();
        await flow.Visit(doctor, appt, Flow.Draft(), sign: false); // establishes the care relationship

        var bad = await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None", medications = new[] { new { name = " ", dose = "5 mg" } } });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var ok = await doctor.Put($"/api/doctor/patients/{patient}/history", new
        {
            allergyStatus = "None", conditions = new[] { "Hypertension" },
            medications = new[] { new { name = "Warfarin", dose = (string?)"3 mg", frequency = (string?)"Once daily" }, new { name = "warfarin", dose = (string?)null, frequency = (string?)null } },
        });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var meds = (await Api.Body(ok)).GetProperty("medications");
        Assert.Equal(1, meds.GetArrayLength()); // duplicate names collapse
        Assert.Equal("3 mg", meds[0].Str("dose"));

        var record = await doctor.Json($"/api/doctor/patients/{patient}/record");
        Assert.Contains(record.GetProperty("alerts").Items(), a => a.Str("code") == "bleeding_risk" && a.Str("level") == "caution");
        Assert.Contains(record.GetProperty("alerts").Items(), a => a.Str("code") == "cardiac");
    }

    [Fact]
    public async Task Allergy_conflict_must_be_acknowledged_with_a_reason_that_is_frozen_with_the_visit()
    {
        var patient = await flow.NewPatient("Allergic");
        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        var doctor = await f.Doctor();
        var visitId = await flow.Visit(doctor, appt, Flow.Draft(), sign: false);
        await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "Known", allergies = new[] { "Penicillin" } });

        var v = await doctor.Json($"/api/visits/{visitId}");
        var saved = await doctor.Put($"/api/visits/{visitId}/draft", new
        {
            version = v.GetProperty("version").GetUInt32(),
            draft = DraftWith([], [new { medication = "Amoxicillin 500 mg", instructions = "Three times daily for 5 days", shared = false }]),
        });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var body = await Api.Body(saved);
        var conflict = body.GetProperty("alerts").Items().Single(a => a.Str("code").StartsWith("allergy_conflict:"));
        Assert.Equal("high", conflict.Str("level"));
        var version = body.GetProperty("version").GetUInt32();

        // Another doctor cannot read alerts of someone else's draft.
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Get($"/api/visits/{visitId}/alerts")).StatusCode);

        var refused = await doctor.Post($"/api/visits/{visitId}/sign", new { version, confirmed = true });
        Assert.Equal((HttpStatusCode)422, refused.StatusCode);
        Assert.Contains((await Api.Body(refused)).GetProperty("requiredAcknowledgements").Items(), a => a.Str("code") == conflict.Str("code"));
        var tooShort = await doctor.Post($"/api/visits/{visitId}/sign", new { version, confirmed = true, acknowledgements = new[] { new { code = conflict.Str("code"), reason = "ok" } } });
        Assert.Equal((HttpStatusCode)422, tooShort.StatusCode);

        const string reason = "Specialist confirmed the reaction was not allergic (synthetic).";
        var signed = await doctor.Post($"/api/visits/{visitId}/sign", new { version, confirmed = true, acknowledgements = new[] { new { code = conflict.Str("code"), reason } } });
        Assert.Equal(HttpStatusCode.OK, signed.StatusCode);
        var after = await doctor.Json($"/api/visits/{visitId}");
        var ack = Assert.Single(after.GetProperty("safetyAcknowledgements").Items());
        Assert.Equal(reason, ack.Str("reason"));
        var audit = await doctor.Json("/api/audit?action=SafetyAlertOverridden&take=20");
        Assert.Contains(audit.GetProperty("items").Items(), i => i.Str("entityId") == visitId.ToString());

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(
            """UPDATE clinic."Visits" SET "SafetyAcknowledgements" = '[]' WHERE "Id" = {0}""", visitId));
        Assert.Contains("immutable", ex.Message);
    }

    [Fact]
    public async Task Bleeding_risk_with_an_extraction_needs_acknowledgement_but_a_filling_does_not()
    {
        var doctor = await f.Doctor();
        async Task<(Guid Visit, HttpResponseMessage Sign)> Try(string procedure)
        {
            var patient = await flow.NewPatient("Bleeds");
            var appt = await flow.Book(patient, Flow.LaylaName, 1);
            var visitId = await flow.Visit(doctor, appt, Flow.Draft(), sign: false);
            await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None", medications = new[] { new { name = "Apixaban 5 mg" } } });
            var v = await doctor.Json($"/api/visits/{visitId}");
            var saved = await Api.Body(await doctor.Put($"/api/visits/{visitId}/draft", new
            {
                version = v.GetProperty("version").GetUInt32(),
                draft = DraftWith([new { procedure, tooth = (int?)36, status = "Completed", shared = false }], []),
            }));
            return (visitId, await doctor.Post($"/api/visits/{visitId}/sign", new { version = saved.GetProperty("version").GetUInt32(), confirmed = true }));
        }

        var (_, filling) = await Try("Composite restoration");
        Assert.Equal(HttpStatusCode.OK, filling.StatusCode);
        var (extraction, refused) = await Try("Simple extraction");
        Assert.Equal((HttpStatusCode)422, refused.StatusCode);
        var alerts = await doctor.Json($"/api/visits/{extraction}/alerts");
        Assert.Contains(alerts.Items(), a => a.Str("code") == "bleeding_risk" && a.Str("level") == "high");
    }
}
