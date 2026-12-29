using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Clinic.Api.Services;
using Clinic.Domain;

namespace Clinic.Api.Tests;

/// <summary>Phase 2 — "what changed" lines between medical-history versions (pure, no database).</summary>
public sealed class HistoryChangeTests
{
    static MedicalHistoryEntry H(AllergyStatus s, string[]? allergies = null, string[]? conditions = null, MedicationEntry[]? meds = null, string? notes = null) =>
        new() { AllergyStatus = s, Allergies = allergies ?? [], Conditions = conditions ?? [], Medications = [.. meds ?? []], Notes = notes };

    [Fact]
    public void First_version_summarises_what_was_recorded()
    {
        var lines = PatientTimeline.HistoryChanges(null, H(AllergyStatus.Unknown, conditions: ["Diabetes"], meds: [new("Metformin", "500 mg", "Twice daily")]));
        Assert.Equal(["Allergies: not yet confirmed", "Conditions: Diabetes", "Medicines: Metformin · 500 mg · Twice daily"], lines);
    }

    [Fact]
    public void Changes_list_allergies_conditions_and_medicines_started_changed_and_stopped()
    {
        var before = H(AllergyStatus.None, conditions: ["Hypertension", "Asthma"], meds: [new("Warfarin", "5 mg", null), new("Ibuprofen", null, null)]);
        var after = H(AllergyStatus.Known, ["Penicillin"], ["hypertension", "Diabetes"], [new("warfarin", "2.5 mg", null), new("Metformin", null, null)], "Seen by GP");
        var lines = PatientTimeline.HistoryChanges(before, after);
        Assert.Equal(
        [
            "Allergy status: None → Known",
            "Allergy added: Penicillin",
            "Condition added: Diabetes",
            "Condition removed: Asthma",
            "Medicine changed: Warfarin · 5 mg → 2.5 mg",
            "Medicine started: Metformin",
            "Medicine stopped: Ibuprofen",
            "Notes updated",
        ], lines);
    }

    [Fact]
    public void Identical_versions_differing_only_in_case_report_no_change()
    {
        var a = H(AllergyStatus.Known, ["Latex"], ["Asthma"], [new("Salbutamol", "100 mcg", "As needed")]);
        var b = H(AllergyStatus.Known, ["latex"], ["ASTHMA"], [new("salbutamol", "100 MCG", "as needed")]);
        Assert.Empty(PatientTimeline.HistoryChanges(a, b));
    }
}

[Collection("db")]
public sealed class TimelineTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    static List<JsonElement> Events(JsonElement timeline) => timeline.GetProperty("events").Items().ToList();

    [Fact]
    public async Task Timeline_merges_appointments_history_visit_plan_and_amendments_newest_first()
    {
        var patient = await flow.NewPatient("Timeline");
        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        var doctor = await f.Doctor();
        var visitId = await flow.Visit(doctor, appt, Flow.Draft([new { procedure = "Root canal treatment", tooth = (int?)36, status = "Planned", shared = false }]), sign: false);
        await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None", medications = new[] { new { name = "Warfarin", dose = (string?)"5 mg", frequency = (string?)null } } });
        await doctor.Put($"/api/doctor/patients/{patient}/history", new
        {
            allergyStatus = "Known", allergies = new[] { "Penicillin" },
            medications = new[] { new { name = "Warfarin", dose = (string?)"2.5 mg", frequency = (string?)null }, new { name = "Metformin", dose = (string?)null, frequency = (string?)null } },
        });

        // While unsigned, the author sees the draft; nothing from it is in the record yet.
        var draftView = Events(await doctor.Json($"/api/doctor/patients/{patient}/timeline"));
        Assert.Contains(draftView, e => e.Str("type") == "visit" && e.Str("title").Contains("unsigned draft"));
        Assert.DoesNotContain(draftView, e => e.Str("type") == "treatment");

        var v = await doctor.Json($"/api/visits/{visitId}");
        Assert.Equal(HttpStatusCode.OK, (await doctor.Post($"/api/visits/{visitId}/sign", new { version = v.GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await doctor.Post($"/api/visits/{visitId}/amendments", new { reason = "Clarification", text = "Tooth 36 also tender to percussion (synthetic)." })).StatusCode);

        var timeline = await doctor.Json($"/api/doctor/patients/{patient}/timeline");
        var events = Events(timeline);
        Assert.False(timeline.GetProperty("truncated").GetBoolean());

        // Newest first.
        var times = events.Select(e => e.GetProperty("at").GetDateTimeOffset()).ToList();
        Assert.Equal(times.OrderByDescending(t => t), times);

        var signed = events.Single(e => e.Str("type") == "visit");
        Assert.Contains("Dental caries", signed.Str("title"));
        Assert.Equal(visitId.ToString(), signed.Str("visitId"));
        Assert.Contains(signed.GetProperty("items").Items(), i => i.GetString() == "Tooth 36: Caries (observed)");
        var planned = events.Single(e => e.Str("type") == "treatment");
        Assert.Equal("Planned: Root canal treatment (tooth 36)", planned.Str("title"));
        Assert.True(events.IndexOf(signed) < events.IndexOf(planned), "a signed visit comes before what it contains");

        var amendment = events.Single(e => e.Str("type") == "amendment");
        Assert.Contains("tender to percussion", amendment.Str("detail"));
        Assert.Equal(Flow.LaylaName, amendment.Str("actor"));

        var history = events.Where(e => e.Str("type") == "history").ToList();
        Assert.Equal(2, history.Count);
        var update = history.Single(e => e.Str("title") == "Medical history updated");
        var lines = update.GetProperty("items").Items().Select(i => i.GetString()).ToList();
        Assert.Contains("Allergy status: None → Known", lines);
        Assert.Contains("Allergy added: Penicillin", lines);
        Assert.Contains("Medicine changed: Warfarin · 5 mg → 2.5 mg", lines);
        Assert.Contains("Medicine started: Metformin", lines);
        Assert.Equal("danger", update.Str("tone"));
        Assert.Contains(history.Single(e => e.Str("title") == "Medical history recorded").GetProperty("items").Items(), i => i.GetString() == "Medicines: Warfarin · 5 mg");

        var appointments = events.Where(e => e.Str("type") == "appointment").Select(e => e.Str("title")).ToList();
        Assert.Contains(appointments, t => Regex.IsMatch(t, @"^Appointment booked for [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M$"));
        // Sentences carry dates as people read them; the plain form is only for fields.
        Assert.DoesNotContain(events, e => Regex.IsMatch($"{e.Str("title")} {e.Str("detail")} {string.Join(' ', e.GetProperty("items").Items())}", @"\d{4}-\d{2}-\d{2}"));
        Assert.Contains("Checked in", appointments);
        Assert.Contains("Called in by the doctor", appointments);
        // Check-in happened before signing; the "completed" event shares the signing time but follows the visit.
        Assert.True(events.FindIndex(e => e.Str("title") == "Checked in") > events.IndexOf(signed));
        Assert.True(events.FindIndex(e => e.Str("title") == "Appointment completed") > events.IndexOf(signed));

        var counts = timeline.GetProperty("counts");
        Assert.Equal(1, counts.GetProperty("visit").GetInt32());
        Assert.Equal(2, counts.GetProperty("history").GetInt32());
        Assert.Equal(0, counts.GetProperty("prescription").GetInt32());

        var audit = await doctor.Json("/api/audit?action=PatientTimelineViewed&take=50");
        Assert.Contains(audit.GetProperty("items").Items(), i => i.Str("entityId") == patient.ToString());
    }

    [Fact]
    public async Task Timeline_follows_clinical_access_and_never_shows_another_doctors_draft()
    {
        var patient = await flow.NewPatient("Private");
        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        var layla = await f.Doctor();
        await flow.Visit(layla, appt, Flow.Draft(), sign: false);

        var omar = await f.Staff(Demo.Omar);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{patient}/timeline")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get($"/api/doctor/patients/{patient}/timeline")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await new Api(f.CreateClient(), f).Get($"/api/doctor/patients/{patient}/timeline")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{Guid.NewGuid()}/timeline")).StatusCode);

        const string reason = "Covering Dr. Layla's patient with acute pain (synthetic)";
        Assert.Equal(HttpStatusCode.OK, (await omar.Post($"/api/doctor/patients/{patient}/emergency-access", new { reason })).StatusCode);
        var events = Events(await omar.Json($"/api/doctor/patients/{patient}/timeline"));
        Assert.DoesNotContain(events, e => e.Str("type") == "visit");
        var access = events.Single(e => e.Str("type") == "admin");
        Assert.Equal("Chart opened with emergency access", access.Str("title"));
        Assert.Equal($"Reason: {reason}", access.Str("detail"));
        Assert.Equal(Flow.OmarName, access.Str("actor"));

        // The author still sees their own draft.
        Assert.Contains(Events(await layla.Json($"/api/doctor/patients/{patient}/timeline")), e => e.Str("type") == "visit");
    }
}
