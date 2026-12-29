using System.Net;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>U06–U11 clinical workflow, U12 portal isolation, U13 role policy, E2E 1, 2 and 4.</summary>
[Collection("db")]
public sealed class ClinicalAndPortalTests(ClinicApiFactory f)
{
    private static object Draft(bool historyReviewed = true, int tooth = 46) => new
    {
        historyReviewed,
        complaints = new[] { "Tooth pain", "Sensitivity" },
        category = "Dental caries",
        severity = "Moderate",
        tooth,
        findings = new[] { "Visible cavity" },
        notes = "Deep occlusal lesion on 46.",
        toothFindings = new[] { new { tooth, finding = "Caries (observed)", note = "" } },
        plan = new[]
        {
            new { procedure = "Composite restoration", tooth = (int?)tooth, status = "Planned", shared = true },
            new { procedure = "Crown planning", tooth = (int?)tooth, status = "Planned", shared = false },
        },
        prescriptions = new[] { new { medication = "Ibuprofen 400 mg (sample)", instructions = "One tablet after meals if needed, max 3 per day", shared = true } },
        referrals = new[] { new { destination = "Imaging review", reason = "Confirm depth (private)", shared = false } },
    };

    /// <summary>Creates a fresh appointment for Layla today/soon and walks it to WithDoctor through Reception.</summary>
    private async Task<(Guid AppointmentId, Guid PatientId)> PatientWithDoctor()
    {
        var reception = await f.Reception();
        var doctors = await reception.Json("/api/public/doctors");
        var services = await reception.Json("/api/public/services");
        var layla = doctors.Items().First(d => d.Str("name") == "Dr. Layla Ahmed").Id();
        var patient = await Api.Body(await reception.Post("/api/patients", new { fullName = $"Clinical Test {Guid.NewGuid().ToString()[..8]}", phone = "01511223344", confirmDistinct = true }));
        JsonElement created = default;
        using (var scope = f.Services.CreateScope())
        {
            var today = scope.ServiceProvider.GetRequiredService<ClinicTime>().Today;
            for (var day = 1; day < 60; day++)
            {
                var date = today.AddDays(day).ToString("yyyy-MM-dd");
                var slots = await reception.Json($"/api/public/slots?doctorId={layla}&date={date}");
                var time = slots.GetProperty("times").Items().Select(t => t.GetString()).FirstOrDefault();
                if (time is null) continue;
                var res = await reception.Post("/api/appointments", new { patientId = patient.Id(), doctorId = layla, serviceId = services.Items().First().Id(), date, time });
                if (res.StatusCode != HttpStatusCode.Created) continue;
                created = await Api.Body(res);
                break;
            }
        }
        var id = created.Id();
        var ci = await Api.Body(await reception.Post($"/api/appointments/{id}/check-in", new { version = await f.DayOfVisit(id) }));
        await reception.Post($"/api/appointments/{id}/send-to-doctor", new { version = ci.GetProperty("version").GetUInt32() });
        return (id, patient.Id());
    }

    [Fact]
    public async Task Visit_can_only_open_after_handoff()
    {
        var doctor = await f.Doctor();
        var queue = await doctor.Json("/api/doctor/queue");
        var confirmed = queue.GetProperty("appointments").Items().First(a => a.Str("status") == "Confirmed");
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post("/api/visits", new { appointmentId = confirmed.Id() })).StatusCode);
    }

    [Fact]
    public async Task Draft_save_reload_sign_lock_and_amend()
    {
        var (appointmentId, patientId) = await PatientWithDoctor();
        var doctor = await f.Doctor();
        var open = await Api.Body(await doctor.Post("/api/visits", new { appointmentId }));
        var visitId = open.Id("visitId");
        Assert.Equal(visitId, (await Api.Body(await doctor.Post("/api/visits", new { appointmentId }))).Id("visitId")); // idempotent

        // The record leads back to the open visit, for its own doctor only.
        var current = (await doctor.Json($"/api/doctor/patients/{patientId}/record")).GetProperty("current");
        Assert.Equal((visitId, "Draft"), (current.Id("visitId"), current.Str("visitStatus")));
        var omar = await f.Staff(Demo.Omar);
        await omar.Post($"/api/doctor/patients/{patientId}/emergency-access", new { reason = "Synthetic test of the open visit" });
        Assert.Equal(JsonValueKind.Null, (await omar.Json($"/api/doctor/patients/{patientId}/record")).GetProperty("current").ValueKind);

        var visit = await doctor.Json($"/api/visits/{visitId}");
        Assert.Equal("Unknown", visit.GetProperty("history").Str("allergyStatus")); // never "None" by default

        // Signing with nothing documented lists blockers.
        var early = await doctor.Post($"/api/visits/{visitId}/sign", new { version = visit.GetProperty("version").GetUInt32(), confirmed = true });
        Assert.Equal((HttpStatusCode)422, early.StatusCode);

        var saved = await Api.Body(await doctor.Put($"/api/visits/{visitId}/draft", new { version = visit.GetProperty("version").GetUInt32(), draft = Draft() }));
        // Stale save is rejected.
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Put($"/api/visits/{visitId}/draft", new { version = visit.GetProperty("version").GetUInt32(), draft = Draft() })).StatusCode);

        // Reload: the draft persisted exactly.
        var reloaded = await doctor.Json($"/api/visits/{visitId}");
        var d = reloaded.GetProperty("draft");
        Assert.True(d.GetProperty("historyReviewed").GetBoolean());
        Assert.Equal(["Tooth pain", "Sensitivity"], d.GetProperty("complaints").Items().Select(x => x.GetString()!));
        Assert.Equal("46", d.Str("tooth"));
        Assert.Equal(46, d.GetProperty("toothFindings")[0].GetProperty("tooth").GetInt32());
        Assert.Equal(2, d.GetProperty("plan").GetArrayLength());

        var version = saved.GetProperty("version").GetUInt32();
        Assert.Equal((HttpStatusCode)422, (await doctor.Post($"/api/visits/{visitId}/sign", new { version, confirmed = false })).StatusCode);
        // Prescribing with allergy status Unknown is a high safety alert: record the allergy history first.
        Assert.Equal((HttpStatusCode)422, (await doctor.Post($"/api/visits/{visitId}/sign", new { version, confirmed = true })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await doctor.Put($"/api/doctor/patients/{patientId}/history", new { allergyStatus = "None", allergies = Array.Empty<string>(), conditions = Array.Empty<string>() })).StatusCode);
        var signed = await doctor.Post($"/api/visits/{visitId}/sign", new { version, confirmed = true });
        Assert.Equal(HttpStatusCode.OK, signed.StatusCode);

        // Appointment completed in the same transaction; Reception sees Completed.
        var reception = await f.Reception();
        Assert.Equal("Completed", (await reception.Json($"/api/appointments/{appointmentId}")).GetProperty("appointment").Str("status"));

        // Signed = immutable.
        var after = await doctor.Json($"/api/visits/{visitId}");
        var locked = await doctor.Put($"/api/visits/{visitId}/draft", new { version = after.GetProperty("version").GetUInt32(), draft = Draft(tooth: 36) });
        Assert.Equal(HttpStatusCode.Conflict, locked.StatusCode);

        // Reasoned amendment, attributed, original preserved.
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post($"/api/visits/{visitId}/amendments", new { reason = "", text = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await doctor.Post($"/api/visits/{visitId}/amendments", new { reason = "Late entry", text = "Patient reported mild sensitivity on 45 as well." })).StatusCode);
        var record = await doctor.Json($"/api/doctor/patients/{patientId}/record");
        var v = record.GetProperty("visits").Items().Single(x => x.Id() == visitId);
        Assert.Equal("Signed", v.Str("status"));
        Assert.Equal("46", v.GetProperty("draft").Str("tooth"));
        var amendment = v.GetProperty("amendments")[0];
        Assert.Equal("Dr. Layla Ahmed", amendment.Str("author"));
        Assert.Equal("Late entry", amendment.Str("reason"));
        Assert.Equal("Dr. Layla Ahmed", v.Str("signedBy"));
        Assert.Equal(JsonValueKind.Null, record.GetProperty("current").ValueKind); // signed: nothing to go on with
    }

    [Fact]
    public async Task Invalid_fdi_tooth_is_rejected()
    {
        var (appointmentId, _) = await PatientWithDoctor();
        var doctor = await f.Doctor();
        var visitId = (await Api.Body(await doctor.Post("/api/visits", new { appointmentId }))).Id("visitId");
        var visit = await doctor.Json($"/api/visits/{visitId}");
        var res = await doctor.Put($"/api/visits/{visitId}/draft", new { version = visit.GetProperty("version").GetUInt32(), draft = Draft(tooth: 19) });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact]
    public async Task Medical_history_distinguishes_unknown_none_and_known_and_keeps_versions()
    {
        var (_, patientId) = await PatientWithDoctor();
        var doctor = await f.Doctor();
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Put($"/api/doctor/patients/{patientId}/history", new { allergyStatus = "Known", allergies = Array.Empty<string>() })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await doctor.Put($"/api/doctor/patients/{patientId}/history", new { allergyStatus = "None", allergies = new[] { "ignored" } })).StatusCode);
        var known = await Api.Body(await doctor.Put($"/api/doctor/patients/{patientId}/history", new { allergyStatus = "Known", allergies = new[] { "Latex" }, conditions = new[] { "Asthma" } }));
        Assert.Equal("Known", known.Str("allergyStatus"));
        var record = await doctor.Json($"/api/doctor/patients/{patientId}/record");
        Assert.Equal(2, record.GetProperty("historyVersions").GetInt32());
        Assert.Equal("Dr. Layla Ahmed", record.GetProperty("history").Str("recordedBy"));
    }

    [Fact]
    public async Task Reception_and_unauthorized_doctors_cannot_read_clinical_data()
    {
        var reception = await f.Reception();
        var omar = await f.Staff(Demo.Omar);
        var layla = await f.Doctor();
        var karim = (await reception.Json("/api/patients?q=Karim")).Items().First().GetProperty("patient").Id();

        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get($"/api/doctor/patients/{karim}/record")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{karim}/record")).StatusCode); // never treated Karim
        Assert.Equal(HttpStatusCode.OK, (await layla.Get($"/api/doctor/patients/{karim}/record")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Put($"/api/doctor/patients/{karim}/history", new { allergyStatus = "None" })).StatusCode);

        // Reception's patient view has no clinical fields.
        var adminView = await (await reception.Get($"/api/patients/{karim}")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("allerg", adminView, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Preventive review", adminView);
    }

    [Fact]
    public async Task Drafts_are_private_to_their_author()
    {
        var (appointmentId, _) = await PatientWithDoctor();
        var layla = await f.Doctor();
        var visitId = (await Api.Body(await layla.Post("/api/visits", new { appointmentId }))).Id("visitId");
        var omar = await f.Staff(Demo.Omar);
        var reception = await f.Reception();
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/visits/{visitId}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get($"/api/visits/{visitId}")).StatusCode);
    }

    [Fact]
    public async Task Portal_shows_only_own_linked_and_published_information()
    {
        var maya = await f.Patient(Demo.MayaEmail);
        var me = await maya.Json("/api/portal/me");
        var link = Assert.Single(me.GetProperty("links").Items()); // Hana shares the email but is NOT linked
        Assert.Equal("Maya Hassan", link.Str("fullName"));
        var mayaId = link.GetProperty("patientId").GetGuid();

        var care = await (await maya.Get($"/api/portal/care?patientId={mayaId}")).Content.ReadAsStringAsync();
        Assert.Contains("Composite restoration", care);
        Assert.DoesNotContain("Crown planning", care); // unshared item stays private
        var rx = await maya.Json($"/api/portal/prescriptions?patientId={mayaId}");
        Assert.Contains(rx.Items(), p => p.Str("medication").Contains("Chlorhexidine"));

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var hana = await db.Patients.SingleAsync(p => p.Code == "P-1008");
        var karim = await db.Patients.SingleAsync(p => p.Code == "P-1006");
        Assert.Equal(HttpStatusCode.Forbidden, (await maya.Get($"/api/portal/care?patientId={hana.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await maya.Get($"/api/portal/prescriptions?patientId={karim.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await maya.Get($"/api/portal/profile?patientId={hana.Id}")).StatusCode);

        // Hana's appointment is not returned as hers (it is linked to a chart this account may not see).
        var appts = await maya.Json("/api/portal/appointments");
        Assert.DoesNotContain(appts.Items(), a => a.Str("patientName") == "Hana Ali");
    }

    [Fact]
    public async Task Unlinked_account_sees_its_bookings_but_no_clinical_history()
    {
        var email = $"newcomer-{Guid.NewGuid():N}@example.test";
        var api = await f.Patient(email);
        Assert.Empty((await api.Json("/api/portal/me")).GetProperty("links").Items());
        var doctors = await api.Json("/api/public/doctors");
        var services = await api.Json("/api/public/services");
        var layla = doctors.Items().First(d => d.Str("name") == "Dr. Layla Ahmed").Id();
        string? date = null, time = null;
        using (var scope = f.Services.CreateScope())
        {
            var today = scope.ServiceProvider.GetRequiredService<ClinicTime>().Today;
            for (var day = 70; day < 120 && time is null; day++)
            {
                date = today.AddDays(day).ToString("yyyy-MM-dd");
                time = (await api.Json($"/api/public/slots?doctorId={layla}&date={date}")).GetProperty("times").Items().Select(t => t.GetString()).FirstOrDefault();
            }
        }
        var booked = await api.Post("/api/portal/appointments", new { doctorId = layla, serviceId = services.Items().First().Id(), date, time, contactName = "New Comer", contactPhone = "01099990000" });
        Assert.Equal(HttpStatusCode.OK, booked.StatusCode);
        var list = await api.Json("/api/portal/appointments");
        var mine = Assert.Single(list.Items());
        Assert.False(mine.GetProperty("linked").GetBoolean());

        Assert.Equal(HttpStatusCode.NoContent, (await api.Post($"/api/portal/appointments/{mine.Id()}/cancel", new { reason = "Schedule conflict" })).StatusCode);
        // Someone else's appointment cannot be touched.
        var maya = await f.Patient(Demo.MayaEmail);
        var mayaAppt = (await maya.Json("/api/portal/appointments")).Items().First(a => a.Str("status") == "Confirmed");
        Assert.Equal(HttpStatusCode.NotFound, (await api.Post($"/api/portal/appointments/{mayaAppt.Id()}/cancel", new { reason = "x" })).StatusCode);
    }

    [Fact]
    public async Task Reception_links_a_portal_account_only_with_identity_confirmation()
    {
        var reception = await f.Reception();
        var email = $"family-{Guid.NewGuid():N}@example.test";
        var patient = await Api.Body(await reception.Post("/api/patients", new { fullName = $"Linked Person {Guid.NewGuid().ToString()[..6]}", phone = "01255556666", confirmDistinct = true }));
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post($"/api/patients/{patient.Id()}/portal-links", new { email, identityConfirmed = false })).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await reception.Post($"/api/patients/{patient.Id()}/portal-links", new { email, identityConfirmed = true, relationship = "Self" })).StatusCode);

        var portal = await f.Patient(email);
        var link = Assert.Single((await portal.Json("/api/portal/me")).GetProperty("links").Items());
        Assert.Equal(patient.Id(), link.GetProperty("patientId").GetGuid());
    }

    [Fact]
    public async Task Preferences_persist_with_consent_timestamp()
    {
        var api = await f.Patient($"prefs-{Guid.NewGuid():N}@example.test");
        var saved = await Api.Body(await api.Put("/api/portal/preferences", new { appointmentReminders = true, clinicUpdates = false }));
        Assert.True(saved.GetProperty("appointmentReminders").GetBoolean());
        var me = await api.Json("/api/portal/me");
        Assert.NotEqual(JsonValueKind.Null, me.GetProperty("preferences").GetProperty("consentUpdatedAt").ValueKind);
    }
}
