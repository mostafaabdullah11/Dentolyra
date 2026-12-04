using System.Net;
using System.Text.Json;
using Clinic.Api.Services.Assistant;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>
/// AI clinical assistant workflow: Generate → Edit → Approve/Save (or Discard), guardrails and permissions.
/// The model is a TEST DOUBLE here so the API's behaviour can be checked exactly; the real local model is
/// exercised by the browser E2E suite.
/// </summary>
[Collection("db")]
public sealed class AssistantTests(ClinicApiFactory f)
{
    private const string GoodAnswer = """
        {"summary":"Adult with tooth pain in the lower right; penicillin allergy documented.",
         "subjective":"Tooth pain.","objective":"Not recorded","assessment":"Not recorded","plan":"Not recorded",
         "missingInformation":["Allergy status","Chief complaints","Pain duration"],"suggestedQuestions":["How long have you had the pain?","Does cold make it worse?"]}
        """;

    private async Task<(Api Doctor, Guid VisitId, Guid PatientId, string PatientName)> OpenVisit()
    {
        var reception = await f.Reception();
        var doctors = await reception.Json("/api/public/doctors");
        var layla = doctors.Items().First(d => d.Str("name") == "Dr. Layla Ahmed").Id();
        var name = $"Assist Test {Guid.NewGuid().ToString()[..6]}";
        var patient = await Api.Body(await reception.Post("/api/patients", new { fullName = name, phone = "01577778888", confirmDistinct = true, dateOfBirth = "1990-01-01" }));
        JsonElement appt = default;
        using (var scope = f.Services.CreateScope())
        {
            var today = scope.ServiceProvider.GetRequiredService<ClinicTime>().Today;
            for (var day = 120; day < 200; day++)
            {
                var date = today.AddDays(day).ToString("yyyy-MM-dd");
                var time = (await reception.Json($"/api/public/slots?doctorId={layla}&date={date}")).GetProperty("times").Items().Select(t => t.GetString()).FirstOrDefault();
                if (time is null) continue;
                var res = await reception.Post("/api/appointments", new { patientId = patient.Id(), doctorId = layla, serviceId = (await reception.Json("/api/public/services")).Items().First().Id(), date, time, reason = "Tooth pain" });
                if (res.StatusCode == HttpStatusCode.Created) { appt = await Api.Body(res); break; }
            }
        }
        var ci = await Api.Body(await reception.Post($"/api/appointments/{appt.Id()}/check-in", new { version = appt.GetProperty("version").GetUInt32() }));
        await reception.Post($"/api/appointments/{appt.Id()}/send-to-doctor", new { version = ci.GetProperty("version").GetUInt32() });
        var doctor = await f.Doctor();
        var visitId = (await Api.Body(await doctor.Post("/api/visits", new { appointmentId = appt.Id() }))).Id("visitId");
        return (doctor, visitId, patient.Id(), name);
    }

    [Fact]
    public async Task Generate_edit_approve_and_save_with_doctor_attribution()
    {
        var (doctor, visitId, _, name) = await OpenVisit();
        f.Assistant.IsAvailable = true;
        f.Assistant.NextAnswer = GoodAnswer;

        var status = await doctor.Json($"/api/visits/{visitId}/assistant");
        Assert.True(status.GetProperty("available").GetBoolean());

        var generated = await Api.Body(await doctor.Post($"/api/visits/{visitId}/assistant/generate"));
        Assert.Equal("Generated", generated.Str("status"));
        Assert.Equal(2, generated.GetProperty("suggestedQuestions").GetArrayLength());
        var missing = generated.GetProperty("missingInformation").Items().Select(x => x.GetString()).ToList();
        Assert.Equal(["Allergy status", "Chief complaints"], missing); // "Pain duration" is not a tracked field: dropped by validation
        Assert.Empty(generated.GetProperty("safetyWarnings").Items());

        // Minimum necessary: the prompt carries facts, never identifiers.
        Assert.Contains("Reason for visit (patient, at booking): Tooth pain", f.Assistant.LastPrompt);
        Assert.DoesNotContain(name, f.Assistant.LastPrompt);
        Assert.DoesNotContain("01577778888", f.Assistant.LastPrompt);
        Assert.DoesNotContain("1990-01-01", f.Assistant.LastPrompt);
        Assert.Contains("Do NOT diagnose", f.Assistant.LastPrompt);

        var approved = await Api.Body(await doctor.Put($"/api/visits/{visitId}/assistant/{generated.Id()}/approve", new
        {
            summary = "Adult with lower-right tooth pain. Penicillin allergy documented.",
            subjective = "Tooth pain.", objective = "Visible cavity.", assessment = "Dental caries.", plan = "Not recorded",
            missingInformation = new[] { "Allergy status" }, suggestedQuestions = new[] { "How long have you had the pain?" },
        }));
        Assert.Equal("Approved", approved.Str("status"));
        Assert.True(approved.GetProperty("editedByDoctor").GetBoolean());
        Assert.Equal("Dr. Layla Ahmed", approved.Str("approvedBy"));

        // The model's original answer is kept unchanged for audit.
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var stored = await db.AssistantNotes.SingleAsync(n => n.Id == generated.Id());
        Assert.Contains("Adult with tooth pain in the lower right", stored.GeneratedJson);
        Assert.Contains(await db.Audit.Where(a => a.EntityId == visitId.ToString()).Select(a => a.Action).ToListAsync(), a => a == "AssistantApprovedEdited");
    }

    [Fact]
    public async Task Unavailable_model_generates_nothing_and_says_so()
    {
        var (doctor, visitId, _, _) = await OpenVisit();
        f.Assistant.IsAvailable = false;
        try
        {
            var res = await doctor.Post($"/api/visits/{visitId}/assistant/generate");
            Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
            Assert.False((await doctor.Json($"/api/visits/{visitId}/assistant")).GetProperty("available").GetBoolean());
            Assert.Empty((await doctor.Json($"/api/visits/{visitId}/assistant")).GetProperty("notes").Items());
        }
        finally { f.Assistant.IsAvailable = true; }
    }

    [Fact]
    public async Task Unreadable_model_output_is_reported_not_invented()
    {
        var (doctor, visitId, _, _) = await OpenVisit();
        f.Assistant.NextAnswer = "Sorry, I cannot help with that.";
        var res = await doctor.Post($"/api/visits/{visitId}/assistant/generate");
        Assert.Equal(HttpStatusCode.BadGateway, res.StatusCode);
        Assert.Empty((await doctor.Json($"/api/visits/{visitId}/assistant")).GetProperty("notes").Items());
    }

    [Fact]
    public async Task Medication_or_diagnostic_wording_is_flagged_for_the_doctor()
    {
        var (doctor, visitId, _, _) = await OpenVisit();
        f.Assistant.NextAnswer = """{"summary":"Likely has pulpitis.","subjective":"Pain","objective":"Not recorded","assessment":"Diagnosis: pulpitis","plan":"Amoxicillin 500 mg three times daily","missingInformation":[],"suggestedQuestions":[]}""";
        var note = await Api.Body(await doctor.Post($"/api/visits/{visitId}/assistant/generate"));
        var warnings = note.GetProperty("safetyWarnings").Items().Select(w => w.GetString()).ToList();
        Assert.Contains(warnings, w => w!.Contains("medication"));
        Assert.Contains(warnings, w => w!.Contains("diagnostic"));
        Assert.Equal("Generated", note.Str("status")); // never auto-approved
    }

    [Fact]
    public async Task Only_the_visit_author_can_use_it_and_never_on_a_signed_visit()
    {
        var (doctor, visitId, _, _) = await OpenVisit();
        f.Assistant.NextAnswer = GoodAnswer;
        var reception = await f.Reception();
        var omar = await f.Staff(Demo.Omar);
        var patient = await f.Patient(Demo.MayaEmail);
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post($"/api/visits/{visitId}/assistant/generate")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Post($"/api/visits/{visitId}/assistant/generate")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await patient.Post($"/api/visits/{visitId}/assistant/generate")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/visits/{visitId}/assistant")).StatusCode);

        var note = await Api.Body(await doctor.Post($"/api/visits/{visitId}/assistant/generate"));
        var visit = await doctor.Json($"/api/visits/{visitId}");
        var draft = JsonSerializer.Deserialize<Dictionary<string, object>>(visit.GetProperty("draft").GetRawText())!;
        draft["historyReviewed"] = true;
        draft["complaints"] = new[] { "Tooth pain" };
        draft["category"] = "Dental caries";
        draft["tooth"] = null!;
        draft["plan"] = Array.Empty<object>();
        var saved = await Api.Body(await doctor.Put($"/api/visits/{visitId}/draft", new { version = visit.GetProperty("version").GetUInt32(), draft }));
        Assert.Equal(HttpStatusCode.OK, (await doctor.Post($"/api/visits/{visitId}/sign", new { version = saved.GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post($"/api/visits/{visitId}/assistant/generate")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Put($"/api/visits/{visitId}/assistant/{note.Id()}/approve", new { summary = "x" })).StatusCode);
    }

    [Fact]
    public async Task Discard_removes_a_suggestion_from_the_visit()
    {
        var (doctor, visitId, _, _) = await OpenVisit();
        f.Assistant.NextAnswer = GoodAnswer;
        var note = await Api.Body(await doctor.Post($"/api/visits/{visitId}/assistant/generate"));
        Assert.Equal(HttpStatusCode.NoContent, (await doctor.Post($"/api/visits/{visitId}/assistant/{note.Id()}/discard")).StatusCode);
        Assert.Empty((await doctor.Json($"/api/visits/{visitId}/assistant")).GetProperty("notes").Items());
    }

    [Fact]
    public void Parser_rejects_non_json_and_accepts_wrapped_json()
    {
        Assert.Null(ClinicalAssistant.Parse("no json here"));
        var parsed = ClinicalAssistant.Parse("```json\n" + GoodAnswer + "\n```");
        Assert.NotNull(parsed);
        Assert.Empty(parsed!.SafetyWarnings);
    }

    [Fact]
    public void Fdi_accepts_permanent_and_primary_teeth_only()
    {
        Assert.True(Fdi.IsValid(11) && Fdi.IsValid(48) && Fdi.IsValid(55) && Fdi.IsValid(85) && Fdi.IsValid(61));
        Assert.False(Fdi.IsValid(19) || Fdi.IsValid(56) || Fdi.IsValid(90) || Fdi.IsValid(10) || Fdi.IsValid(50));
        Assert.Equal(32, Fdi.Adult.Length);
    }
}

public sealed class AssistantParsingTests
{
    [Fact]
    public void A_numbered_string_is_split_into_list_items()
    {
        var parsed = ClinicalAssistant.Parse("""{"summary":"S","subjective":"","objective":"","assessment":"","plan":"","missingInformation":[],"suggestedQuestions":"1. How long has it hurt? 2. Does cold make it worse? 3. Any medications?"}""");
        Assert.Equal(["How long has it hurt?", "Does cold make it worse?", "Any medications?"], parsed!.SuggestedQuestions);
    }

    [Fact]
    public void Prompt_marks_documented_allergies_so_they_are_not_reported_missing()
    {
        Assert.Contains("Never list anything from the DOCUMENTED section", ClinicalAssistant.SystemPrompt);
        Assert.DoesNotContain("for example allergy status", ClinicalAssistant.SystemPrompt);
    }
}

public sealed class AssistantValidationTests
{
    private static readonly ClinicalAssistant.Grounding NoPlanYet =
        new("facts", ["Assessment category", "Severity", "Affected tooth (FDI)"], HasPlan: false, HasAssessment: false);

    [Fact]
    public void Missing_information_keeps_only_fields_that_are_really_undocumented()
    {
        var draft = new AssistantDraft("S", "", "", "Not recorded", "Not recorded",
            ["Patient's age", "Assessment category", "Severity", "Allergy status"], [], []);
        var checkedDraft = ClinicalAssistant.Validate(draft, NoPlanYet);
        Assert.Equal(["Assessment category", "Severity"], checkedDraft.MissingInformation);
        Assert.Empty(checkedDraft.SafetyWarnings);
    }

    [Fact]
    public void A_plan_or_assessment_the_doctor_never_entered_is_flagged()
    {
        var draft = new AssistantDraft("S", "", "", "Dental caries", "Dental caries treatment", [], [], []);
        var warnings = ClinicalAssistant.Validate(draft, NoPlanYet).SafetyWarnings;
        Assert.Contains(warnings, w => w.Contains("plan mentions steps you have not entered"));
        Assert.Contains(warnings, w => w.Contains("assessment mentions something you have not selected"));
    }
}

public sealed class AssistantDuplicateTests
{
    [Fact]
    public void Repeated_questions_are_shown_once()
    {
        var parsed = ClinicalAssistant.Parse("""{"summary":"S","subjective":"","objective":"","assessment":"","plan":"","missingInformation":[],"suggestedQuestions":["When did it start?","when did it start?","What helps?"]}""");
        Assert.Equal(["When did it start?", "What helps?"], parsed!.SuggestedQuestions);
    }
}
