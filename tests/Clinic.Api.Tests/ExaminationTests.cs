using System.Net;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Phase 2 — structured examination summaries and the blood-pressure rule (pure, no database).</summary>
public sealed class ExaminationRuleTests
{
    static readonly MedicalHistoryEntry NoAllergies = new() { AllergyStatus = AllergyStatus.None };

    [Theory]
    [InlineData(185, 95, "bp_very_high", "high")]
    [InlineData(150, 112, "bp_very_high", "high")]
    [InlineData(165, 90, "bp_high", "caution")]
    [InlineData(140, 100, "bp_high", "caution")]
    public void Blood_pressure_thresholds(int sys, int dia, string code, string level)
    {
        var alert = Assert.Single(ClinicalSafety.Evaluate(NoAllergies, [], new SafetyContext([], [], sys, dia)));
        Assert.Equal(code, alert.Code);
        Assert.Equal(level, alert.Level);
        Assert.Contains($"{sys}/{dia}", alert.Title);
    }

    [Fact]
    public void Normal_or_missing_blood_pressure_raises_nothing()
    {
        Assert.Empty(ClinicalSafety.Evaluate(NoAllergies, [], new SafetyContext([], [], 128, 82)));
        Assert.Empty(ClinicalSafety.Evaluate(NoAllergies, [], new SafetyContext([], [], null, null)));
    }

    [Fact]
    public void Examination_lines_list_abnormal_items_and_the_bpe_grid()
    {
        var lines = PatientTimeline.ExaminationLines(new VisitExamination
        {
            BpSystolic = 132, BpDiastolic = 84, Pulse = 76, Tmj = "Clicking", FacialSymmetry = "Normal", MaxOpeningMm = 42,
            SoftTissue = [new("Lips", "Normal", null), new("Tongue", "Abnormal", "3 mm ulcer, left lateral border")],
            OralHygiene = "Fair", Bpe = ["2", "1", "3*", "2", "0", "X"],
        });
        Assert.Equal(
        [
            "Vital signs: BP 132/84 mmHg, pulse 76/min",
            "Extra-oral: TMJ clicking, opening 42 mm",
            "Soft tissue: Tongue (3 mm ulcer, left lateral border)",
            "Oral hygiene: Fair",
            "BPE: 2 1 3* / X 0 2",
        ], lines);
        Assert.Empty(PatientTimeline.ExaminationLines(new VisitExamination()));
    }
}

[Collection("db")]
public sealed class ExaminationTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    static object Exam(int? sys = 128, int? dia = 82, string? tmj = "Normal", object[]? softTissue = null, string[]? bpe = null, string? hygiene = "Good") => new
    {
        bpSystolic = sys, bpDiastolic = dia, pulse = 72, facialSymmetry = "Normal", tmj, lymphNodes = "Normal", maxOpeningMm = 45,
        extraOralNote = "", softTissue = softTissue ?? [new { site = "Tongue", status = "Normal", note = "" }], oralHygiene = hygiene,
        bpe = bpe ?? ["1", "0", "2", "2", "0", "1"],
    };

    static object DraftWithExam(object exam) => new
    {
        historyReviewed = true, complaints = new[] { "Tooth pain" }, category = "Dental caries", severity = "Moderate", tooth = 36,
        findings = Array.Empty<string>(), notes = "", toothFindings = Array.Empty<object>(), plan = Array.Empty<object>(),
        prescriptions = Array.Empty<object>(), referrals = Array.Empty<object>(), examination = exam,
    };

    async Task<(Api Doctor, Guid Patient, Guid Visit)> OpenDraft(string name)
    {
        var patient = await flow.NewPatient(name);
        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        var doctor = await f.Doctor();
        var visitId = await flow.Visit(doctor, appt, Flow.Draft(), sign: false);
        await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None" });
        return (doctor, patient, visitId);
    }

    static async Task<HttpResponseMessage> Save(Api doctor, Guid visitId, object exam)
    {
        var v = await doctor.Json($"/api/visits/{visitId}");
        return await doctor.Put($"/api/visits/{visitId}/draft", new { version = v.GetProperty("version").GetUInt32(), draft = DraftWithExam(exam) });
    }

    [Fact]
    public async Task Examination_is_saved_validated_and_frozen_with_the_signed_visit()
    {
        var (doctor, _, visitId) = await OpenDraft("Exam");

        foreach (var bad in new[]
        {
            Exam(sys: 300), Exam(sys: 120, dia: 130), Exam(sys: 120, dia: null), Exam(tmj: "Wobbly"), Exam(hygiene: "Excellent"),
            Exam(softTissue: [new { site = "Tongue", status = "Abnormal", note = "" }]), Exam(softTissue: [new { site = "Ear", status = "Normal", note = "" }]),
            Exam(bpe: ["1", "2"]), Exam(bpe: ["5", "0", "0", "0", "0", "0"]),
        })
            Assert.Equal(HttpStatusCode.BadRequest, (await Save(doctor, visitId, bad)).StatusCode);

        var ok = await Save(doctor, visitId, Exam(softTissue: [new { site = "Tongue", status = "Abnormal", note = "3 mm ulcer" }, new { site = "Lips", status = "Normal", note = "" }]));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var exam = (await doctor.Json($"/api/visits/{visitId}")).GetProperty("draft").GetProperty("examination");
        Assert.Equal(128, exam.GetProperty("bpSystolic").GetInt32());
        Assert.Equal(["Lips", "Tongue"], exam.GetProperty("softTissue").Items().Select(t => t.Str("site")).ToArray()); // fixed site order
        Assert.Equal(HttpStatusCode.OK, (await Save(doctor, visitId, Exam(bpe: ["1", "0", "3*", "2", "0", "X"]))).StatusCode);

        // A draft saved without the examination keeps it (older clients).
        var v = await doctor.Json($"/api/visits/{visitId}");
        var keep = await doctor.Put($"/api/visits/{visitId}/draft", new { version = v.GetProperty("version").GetUInt32(), draft = Flow.Draft() });
        Assert.Equal(HttpStatusCode.OK, keep.StatusCode);
        v = await doctor.Json($"/api/visits/{visitId}");
        Assert.Equal("3*", v.GetProperty("draft").GetProperty("examination").GetProperty("bpe")[2].GetString());

        Assert.Equal(HttpStatusCode.OK, (await doctor.Post($"/api/visits/{visitId}/sign", new { version = v.GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(
            """UPDATE clinic."Visits" SET "Examination" = jsonb_build_object() WHERE "Id" = {0}""", visitId));
        Assert.Contains("immutable", ex.Message);
    }

    [Fact]
    public async Task Very_high_blood_pressure_needs_a_reason_to_sign()
    {
        var (doctor, _, visitId) = await OpenDraft("Pressure");
        var saved = await Api.Body(await Save(doctor, visitId, Exam(sys: 186, dia: 112)));
        Assert.Contains(saved.GetProperty("alerts").Items(), a => a.Str("code") == "bp_very_high" && a.Str("level") == "high");
        var version = saved.GetProperty("version").GetUInt32();
        Assert.Equal((HttpStatusCode)422, (await doctor.Post($"/api/visits/{visitId}/sign", new { version, confirmed = true })).StatusCode);
        var signed = await doctor.Post($"/api/visits/{visitId}/sign", new
        {
            version, confirmed = true, acknowledgements = new[] { new { code = "bp_very_high", reason = "Rechecked 150/95 after rest; emergency pulpal pain only (synthetic)" } },
        });
        Assert.Equal(HttpStatusCode.OK, signed.StatusCode);
    }

    [Fact]
    public async Task A_signed_visit_shows_the_history_it_was_signed_with()
    {
        var (doctor, patient, visitId) = await OpenDraft("Then");
        var v = await doctor.Json($"/api/visits/{visitId}");
        Assert.False(v.GetProperty("historyChangedSinceSigning").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await doctor.Post($"/api/visits/{visitId}/sign", new { version = v.GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);

        await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "Known", allergies = new[] { "Latex" } });
        var after = await doctor.Json($"/api/visits/{visitId}");
        Assert.Equal("None", after.GetProperty("history").Str("allergyStatus"));
        Assert.True(after.GetProperty("historyChangedSinceSigning").GetBoolean());
        // The record itself shows the current history.
        Assert.Equal("Known", (await doctor.Json($"/api/doctor/patients/{patient}/record")).GetProperty("history").Str("allergyStatus"));
    }
}
