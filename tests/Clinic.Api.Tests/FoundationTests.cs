using System.Net;
using System.Text.Json;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Clinic.Api.Tests;

/// <summary>Phase 1 — foundation repair (audit findings F1–F12).</summary>
[Collection("db")]
public sealed class FoundationTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    // ---------------------------------------------------------------- F1: patient chart numbers

    [Fact]
    public async Task Concurrent_registrations_all_succeed_with_unique_chart_numbers()
    {
        var reception = await f.Reception();
        var tasks = Enumerable.Range(0, 25).Select(i => reception.Post("/api/patients",
            new { fullName = $"Parallel Patient {Guid.NewGuid().ToString()[..6]}", phone = $"0101{i:D7}", confirmDistinct = true })).ToList();
        var responses = await Task.WhenAll(tasks);
        Assert.All(responses, r => Assert.Equal(HttpStatusCode.Created, r.StatusCode));
        var codes = new List<string>();
        foreach (var r in responses) codes.Add((await Api.Body(r)).Str("code"));
        Assert.Equal(codes.Count, codes.Distinct().Count());
        Assert.All(codes, c => Assert.Matches(@"^P-\d+$", c));
    }

    [Fact]
    public async Task New_chart_numbers_continue_after_the_seeded_ones()
    {
        var reception = await f.Reception();
        var body = await Api.Body(await reception.Post("/api/patients", new { fullName = $"Sequence Check {Guid.NewGuid().ToString()[..6]}", phone = "01233334444", confirmDistinct = true }));
        Assert.True(int.Parse(body.Str("code")[2..]) > 1008);
    }

    // ---------------------------------------------------------------- F2: email delivery

    [Fact]
    public async Task Smtp_sender_delivers_through_a_real_smtp_conversation()
    {
        using var server = new SmtpTestServer();
        var sender = new SmtpEmailSender(Options.Create(SmtpOptions(server.Port)), NullLogger<SmtpEmailSender>.Instance);
        await sender.SendAsync("someone@example.test", "Subject line", "Your one-time code is 123456.");
        var message = Assert.Single(server.Messages);
        Assert.Contains("someone@example.test", message.To);
        Assert.Contains("123456", message.Data);
        Assert.Contains("Subject: Subject line", message.Data);
    }

    [Fact]
    public async Task Smtp_failure_is_reported_as_a_delivery_error_not_silence()
    {
        int port;
        using (var probe = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0)) { probe.Start(); port = ((IPEndPoint)probe.LocalEndpoint).Port; probe.Stop(); }
        var options = SmtpOptions(port);
        options.Smtp.TimeoutSeconds = 3;
        var sender = new SmtpEmailSender(Options.Create(options), NullLogger<SmtpEmailSender>.Instance);
        await Assert.ThrowsAsync<EmailDeliveryException>(() => sender.SendAsync("someone@example.test", "S", "B"));
    }

    [Fact]
    public void Smtp_settings_are_validated_at_startup()
    {
        Assert.NotNull(new EmailOptions { Provider = "Smtp" }.SmtpProblem());
        Assert.NotNull(new EmailOptions { Provider = "Smtp", FromAddress = "x@clinic.test", Smtp = { Host = "h", Username = "u" } }.SmtpProblem());
        Assert.Null(SmtpOptions(25).SmtpProblem());
    }

    public static EmailOptions SmtpOptions(int port) => new()
    {
        Provider = "Smtp", FromAddress = "no-reply@dentalclinic.test",
        Smtp = new EmailOptions.SmtpSettings { Host = "127.0.0.1", Port = port, Security = "None", TimeoutSeconds = 10 },
    };

    // ---------------------------------------------------------------- F3: least-privilege clinical access

    [Fact]
    public async Task A_far_future_booking_does_not_open_the_chart_but_a_near_one_does()
    {
        var omar = await f.Staff(Demo.Omar);
        var patientId = await flow.NewPatient("Access Far");
        await flow.Book(patientId, Flow.OmarName, minDays: 20);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{patientId}/record")).StatusCode);
        Assert.DoesNotContain((await omar.Json("/api/doctor/patients")).Items(), p => p.GetProperty("patient").Id() == patientId);
        Assert.Empty((await omar.Json($"/api/doctor/patients?q={patientId}")).Items()); // knowing the id opens nothing

        await flow.Book(patientId, Flow.OmarName, minDays: 1, maxDays: 7);
        Assert.Equal(HttpStatusCode.OK, (await omar.Get($"/api/doctor/patients/{patientId}/record")).StatusCode);
        Assert.Contains((await omar.Json("/api/doctor/patients")).Items(), p => p.GetProperty("patient").Id() == patientId);
        Assert.Equal(patientId, Assert.Single((await omar.Json($"/api/doctor/patients?q={patientId}")).Items()).GetProperty("patient").Id());
    }

    [Fact]
    public async Task A_cancelled_booking_gives_no_access()
    {
        var omar = await f.Staff(Demo.Omar);
        var reception = await f.Reception();
        var patientId = await flow.NewPatient("Access Cancelled");
        var appt = await flow.Book(patientId, Flow.OmarName, minDays: 1, maxDays: 7);
        Assert.Equal(HttpStatusCode.OK, (await omar.Get($"/api/doctor/patients/{patientId}/record")).StatusCode);
        var cancel = await reception.Post($"/api/appointments/{appt.Id()}/cancel", new { reason = "Patient request", version = appt.GetProperty("version").GetUInt32() });
        Assert.Equal(HttpStatusCode.OK, cancel.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{patientId}/record")).StatusCode);
    }

    [Fact]
    public async Task Emergency_access_needs_a_reason_is_time_limited_and_audited()
    {
        var omar = await f.Staff(Demo.Omar);
        var patientId = await flow.NewPatient("Break Glass");
        var code = (await (await f.Reception()).Json($"/api/patients/{patientId}")).GetProperty("patient").Str("code");

        var lookup = await omar.Json($"/api/doctor/patients/lookup?code={code}");
        Assert.False(lookup.GetProperty("hasAccess").GetBoolean());
        Assert.False(lookup.TryGetProperty("phone", out _)); // identity only
        Assert.Equal(HttpStatusCode.BadRequest, (await omar.Get("/api/doctor/patients/lookup?code=Maya")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{patientId}/record")).StatusCode);

        Assert.Equal(HttpStatusCode.BadRequest, (await omar.Post($"/api/doctor/patients/{patientId}/emergency-access", new { reason = "need" })).StatusCode);
        var grant = await Api.Body(await omar.Post($"/api/doctor/patients/{patientId}/emergency-access", new { reason = "Patient collapsed in waiting area; need allergy list" }));
        var expires = grant.GetProperty("expiresAt").GetDateTimeOffset();
        Assert.InRange(expires - DateTimeOffset.UtcNow, TimeSpan.FromHours(3), TimeSpan.FromHours(5));
        Assert.Equal(HttpStatusCode.OK, (await omar.Get($"/api/doctor/patients/{patientId}/record")).StatusCode);

        // The clinical lead sees the grant and its reason; nobody else can.
        var lead = await f.Doctor();
        var grants = await lead.Json("/api/audit/emergency-access");
        Assert.Contains(grants.Items(), g => g.Str("patientId") == patientId.ToString() && g.Str("reason").Contains("allergy list") && g.Str("doctorName") == Flow.OmarName);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get("/api/audit/emergency-access")).StatusCode);

        // An expired grant no longer opens the chart.
        using (var scope = f.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
            await db.EmergencyAccess.Where(g => g.PatientId == patientId).ExecuteUpdateAsync(s => s.SetProperty(g => g.ExpiresAt, DateTimeOffset.UtcNow.AddDays(-10)));
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{patientId}/record")).StatusCode);
    }

    // ---------------------------------------------------------------- F4: signed-record protection and amendments

    [Fact]
    public async Task Only_the_author_or_clinical_lead_can_amend_a_signed_visit()
    {
        var omar = await f.Staff(Demo.Omar);
        var patientId = await flow.NewPatient("Amend Rights");
        var appt = await flow.Book(patientId, Flow.OmarName, minDays: 1);
        var visitId = await flow.Visit(omar, appt, Flow.Draft());

        // Layla has no relationship yet: even the lead must first have access.
        var lead = await f.Doctor();
        Assert.Equal(HttpStatusCode.Forbidden, (await lead.Post($"/api/visits/{visitId}/amendments", new { reason = "Correction", text = "Lead note" })).StatusCode);
        await lead.Post($"/api/doctor/patients/{patientId}/emergency-access", new { reason = "Clinical governance review of record" });
        Assert.Equal(HttpStatusCode.Created, (await lead.Post($"/api/visits/{visitId}/amendments", new { reason = "Correction", text = "Lead note" })).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await omar.Post($"/api/visits/{visitId}/amendments", new { reason = "Late entry", text = "Author note" })).StatusCode);

        // A non-lead doctor who is not the author cannot amend, even with access.
        var other = await flow.Provision("Doctor");
        var (otherApi, _) = await flow.Login(other.Email, "TempPassw0rd!");
        await otherApi.Post("/api/auth/staff/change-password", new { currentPassword = "TempPassw0rd!", newPassword = "OtherDoctor2026x" });
        await otherApi.Post($"/api/doctor/patients/{patientId}/emergency-access", new { reason = "Covering colleague, urgent pain" });
        Assert.Equal(HttpStatusCode.Forbidden, (await otherApi.Post($"/api/visits/{visitId}/amendments", new { reason = "x", text = "y" })).StatusCode);
    }

    [Fact]
    public async Task The_database_itself_rejects_changes_to_signed_and_append_only_records()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var signed = await db.Visits.Include(v => v.ToothFindings).FirstAsync(v => v.Status == VisitStatus.Signed && v.ToothFindings.Any());
        var referral = await db.Referrals.AsNoTracking().FirstAsync(r => db.Visits.Any(v => v.Id == r.VisitId && v.Status == VisitStatus.Signed));

        async Task AssertBlocked(string sql, params object[] args)
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync(sql, args));
            Assert.StartsWith(IntegrityTriggers.MessagePrefix, ex.MessageText);
            Assert.True(ClinicExceptionHandler.IsImmutableViolation(ex));
        }

        await AssertBlocked("""UPDATE clinic."Visits" SET "Notes" = 'tampered' WHERE "Id" = {0}""", signed.Id);
        await AssertBlocked("""DELETE FROM clinic."Visits" WHERE "Id" = {0}""", signed.Id);
        await AssertBlocked("""UPDATE clinic."ToothFindings" SET "Finding" = 'tampered' WHERE "VisitId" = {0}""", signed.Id);
        await AssertBlocked("""DELETE FROM clinic."ToothFindings" WHERE "VisitId" = {0}""", signed.Id);
        await AssertBlocked("""INSERT INTO clinic."Prescriptions" ("Id","VisitId","PatientId","DoctorId","Medication","Instructions","SharedWithPatient","CreatedAt") VALUES (gen_random_uuid(), {0}, {1}, {2}, 'x', 'y', false, now())""", signed.Id, signed.PatientId, signed.DoctorId);
        await AssertBlocked("""UPDATE clinic."Referrals" SET "Reason" = 'tampered' WHERE "Id" = {0}""", referral.Id);
        await AssertBlocked("""UPDATE clinic."Audit" SET "Action" = 'tampered' WHERE "Id" = (SELECT min("Id") FROM clinic."Audit")""");
        await AssertBlocked("""DELETE FROM clinic."MedicalHistory" WHERE ctid = (SELECT ctid FROM clinic."MedicalHistory" LIMIT 1)""");

        // Reception's operational referral status is not clinical content and may change.
        var status = referral.Status == ReferralStatus.Open ? "Arranged" : "Open";
        Assert.Equal(1, await db.Database.ExecuteSqlRawAsync("""UPDATE clinic."Referrals" SET "Status" = {0} WHERE "Id" = {1}""", status, referral.Id));
        await db.Database.ExecuteSqlRawAsync("""UPDATE clinic."Referrals" SET "Status" = {0} WHERE "Id" = {1}""", referral.Status.ToString(), referral.Id);
    }

    // ---------------------------------------------------------------- F5: cross-visit treatment progress

    [Fact]
    public async Task A_step_planned_in_a_signed_visit_is_completed_in_a_later_visit_without_editing_the_plan()
    {
        var doctor = await f.Doctor();
        var patientId = await flow.NewPatient("Progress");
        var first = await flow.Book(patientId, Flow.LaylaName, minDays: 2);
        var plan = new object[] { new { procedure = "Composite restoration", tooth = (int?)36, status = "Planned", shared = true } };
        var visit1 = await flow.Visit(doctor, first, Flow.Draft(plan));

        var followUps = await doctor.Json("/api/doctor/follow-ups");
        var step = followUps.GetProperty("plannedTreatments").Items().Single(s => s.Str("patientId") == patientId.ToString());
        var stepId = step.Id("stepId");

        var second = await flow.Book(patientId, Flow.LaylaName, minDays: 3);
        await flow.HandOff(second);
        var visit2 = (await Api.Body(await doctor.Post("/api/visits", new { appointmentId = second.Id() }))).Id("visitId");
        var v2 = await doctor.Json($"/api/visits/{visit2}");
        var open = v2.GetProperty("openPlannedSteps").Items().ToList();
        Assert.Contains(open, s => s.Id() == stepId && s.Str("procedure") == "Composite restoration");

        // Unknown ids are refused.
        var bad = await doctor.Put($"/api/visits/{visit2}/draft", new { version = v2.GetProperty("version").GetUInt32(), draft = Flow.Draft(completedSteps: [Guid.NewGuid()]) });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);

        var saved = await doctor.Put($"/api/visits/{visit2}/draft", new { version = v2.GetProperty("version").GetUInt32(), draft = Flow.Draft(completedSteps: [stepId]) });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var reloaded = await doctor.Json($"/api/visits/{visit2}");
        Assert.Contains(reloaded.GetProperty("draft").GetProperty("completedSteps").Items(), x => x.GetGuid() == stepId);
        Assert.Contains(reloaded.GetProperty("completedSteps").Items(), x => x.Id("stepId") == stepId && x.Str("procedure") == "Composite restoration");
        var sign = await doctor.Post($"/api/visits/{visit2}/sign", new { version = reloaded.GetProperty("version").GetUInt32(), confirmed = true });
        Assert.Equal(HttpStatusCode.OK, sign.StatusCode);

        // No longer outstanding; the original signed plan entry is unchanged.
        Assert.DoesNotContain((await doctor.Json("/api/doctor/follow-ups")).GetProperty("plannedTreatments").Items(), s => s.Id("stepId") == stepId);
        var record = await doctor.Json($"/api/doctor/patients/{patientId}/record");
        var original = record.GetProperty("visits").Items().Single(v => v.Id() == visit1);
        Assert.Equal("Planned", original.GetProperty("draft").GetProperty("plan")[0].Str("status"));
        var later = record.GetProperty("visits").Items().Single(v => v.Id() == visit2);
        Assert.Equal("Composite restoration", later.GetProperty("completedSteps")[0].Str("procedure"));

        // A third visit cannot complete the same step again.
        var third = await flow.Book(patientId, Flow.LaylaName, minDays: 4);
        await flow.HandOff(third);
        var visit3 = (await Api.Body(await doctor.Post("/api/visits", new { appointmentId = third.Id() }))).Id("visitId");
        var v3 = await doctor.Json($"/api/visits/{visit3}");
        Assert.DoesNotContain(v3.GetProperty("openPlannedSteps").Items(), s => s.Id() == stepId);
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Put($"/api/visits/{visit3}/draft", new { version = v3.GetProperty("version").GetUInt32(), draft = Flow.Draft(completedSteps: [stepId]) })).StatusCode);
    }

    // ---------------------------------------------------------------- F6: staff accounts

    [Fact]
    public async Task Temporary_password_must_be_changed_before_any_other_work()
    {
        var (_, email) = await flow.Provision("Reception");
        var (api, login) = await flow.Login(email, "TempPassw0rd!");
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        Assert.True((await Api.Body(login)).GetProperty("user").GetProperty("mustChangePassword").GetBoolean());

        var blocked = await api.Get("/api/patients?q=maya");
        Assert.Equal(HttpStatusCode.Forbidden, blocked.StatusCode);
        Assert.Equal("password_change_required", (await Api.Body(blocked)).Str("code"));
        Assert.True((await api.Json("/api/auth/session")).GetProperty("user").GetProperty("mustChangePassword").GetBoolean());

        Assert.Equal(HttpStatusCode.BadRequest, (await api.Post("/api/auth/staff/change-password", new { currentPassword = "wrong-password-1", newPassword = "MyOwnPassw0rd" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Post("/api/auth/staff/change-password", new { currentPassword = "TempPassw0rd!", newPassword = "short1" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Post("/api/auth/staff/change-password", new { currentPassword = "TempPassw0rd!", newPassword = "TempPassw0rd!" })).StatusCode);
        var changed = await api.Post("/api/auth/staff/change-password", new { currentPassword = "TempPassw0rd!", newPassword = "MyOwnPassw0rd" });
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await api.Get("/api/patients?q=maya")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await flow.Login(email, "MyOwnPassw0rd")).Response.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await flow.Login(email, "TempPassw0rd!")).Response.StatusCode);
    }

    [Fact]
    public async Task Deactivation_signs_the_person_out_everywhere_and_blocks_sign_in()
    {
        var lead = await f.Doctor();
        var (id, email) = await flow.Provision("Reception");
        var (api, _) = await flow.Login(email, "TempPassw0rd!");
        await api.Post("/api/auth/staff/change-password", new { currentPassword = "TempPassw0rd!", newPassword = "Reception2026ok" });
        Assert.Equal(HttpStatusCode.OK, (await api.Get("/api/patients")).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await lead.Post($"/api/staff/{id}/deactivate", new { confirm = false })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.Get("/api/patients")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await flow.Login(email, "Reception2026ok")).Response.StatusCode);
        var listed = (await lead.Json("/api/staff")).Items().Single(s => s.Id() == id);
        Assert.False(listed.GetProperty("active").GetBoolean());

        Assert.Equal(HttpStatusCode.NoContent, (await lead.Post($"/api/staff/{id}/reactivate")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await flow.Login(email, "Reception2026ok")).Response.StatusCode);
    }

    [Fact]
    public async Task Deactivating_a_doctor_with_bookings_needs_confirmation_and_stops_new_bookings()
    {
        var lead = await f.Doctor();
        var (id, _) = await flow.Provision("Doctor");
        using (var scope = f.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
            var profile = await db.Doctors.FirstAsync(d => d.UserId == id);
            profile.WorkDays = 0b1111111;
            await db.SaveChangesAsync();
        }
        var patientId = await flow.NewPatient("Doctor Leaving");
        var doctorName = (await lead.Json("/api/staff")).Items().Single(s => s.Id() == id).Str("fullName");
        await flow.Book(patientId, doctorName, minDays: 3);

        var first = await lead.Post($"/api/staff/{id}/deactivate", new { confirm = false });
        Assert.Equal(HttpStatusCode.Conflict, first.StatusCode);
        Assert.Equal(1, (await Api.Body(first)).GetProperty("upcomingAppointments").GetInt32());
        Assert.Equal(HttpStatusCode.NoContent, (await lead.Post($"/api/staff/{id}/deactivate", new { confirm = true })).StatusCode);
        Assert.DoesNotContain((await lead.Json("/api/public/doctors")).Items(), d => d.Str("name") == doctorName);
    }

    [Fact]
    public async Task Staff_management_guards_against_locking_everyone_out()
    {
        var lead = await f.Doctor();
        var me = (await lead.Json("/api/auth/session")).GetProperty("user").Id();
        Assert.Equal(HttpStatusCode.Conflict, (await lead.Post($"/api/staff/{me}/deactivate", new { confirm = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await lead.Post($"/api/staff/{me}/reset-password", new { temporaryPassword = "Another0ne123" })).StatusCode);
        var self = (await lead.Json("/api/staff")).Items().Single(s => s.Id() == me);
        var res = await lead.Put($"/api/staff/{me}", new { fullName = self.Str("fullName"), email = self.Str("email"), specialty = self.Str("specialty"), canProvisionStaff = false });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get("/api/staff")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Post($"/api/staff/{me}/deactivate", new { confirm = true })).StatusCode);
    }

    [Fact]
    public async Task Administrator_reset_revokes_sessions_and_requires_a_new_password()
    {
        var lead = await f.Doctor();
        var (id, email) = await flow.Provision("Reception");
        var (api, _) = await flow.Login(email, "TempPassw0rd!");
        await api.Post("/api/auth/staff/change-password", new { currentPassword = "TempPassw0rd!", newPassword = "FirstChoice2026" });

        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Post($"/api/staff/{id}/reset-password", new { temporaryPassword = "weak" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await lead.Post($"/api/staff/{id}/reset-password", new { temporaryPassword = "ResetTemp2026" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.Get("/api/patients")).StatusCode);
        var (again, login) = await flow.Login(email, "ResetTemp2026");
        Assert.True((await Api.Body(login)).GetProperty("user").GetProperty("mustChangePassword").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden, (await again.Get("/api/patients")).StatusCode);
    }

    [Fact]
    public async Task Forgotten_password_is_recovered_with_an_emailed_code()
    {
        var (_, email) = await flow.Provision("Reception");
        var api = f.Client();
        var before = f.Email.Sent.Count;
        Assert.Equal(HttpStatusCode.Accepted, (await api.Post("/api/auth/staff/forgot-password", new { email = "nobody-here@dentalclinic.test" })).StatusCode);
        Assert.Equal(before, f.Email.Sent.Count); // unknown account: same answer, nothing sent

        Assert.Equal(HttpStatusCode.Accepted, (await api.Post("/api/auth/staff/forgot-password", new { email })).StatusCode);
        var code = f.Email.LatestCode(email);
        Assert.Contains(f.Email.Sent, m => m.To == email && m.Subject.Contains("Reset"));

        Assert.Equal(HttpStatusCode.BadRequest, (await api.Post("/api/auth/staff/reset-password", new { email, code = "000000", newPassword = "Recovered2026x" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Post("/api/auth/staff/reset-password", new { email, code, newPassword = "weak" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await api.Post("/api/auth/staff/reset-password", new { email, code, newPassword = "Recovered2026x" })).StatusCode);
        // The code is single-use.
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Post("/api/auth/staff/reset-password", new { email, code, newPassword = "Recovered2026y" })).StatusCode);

        var (_, login) = await flow.Login(email, "Recovered2026x");
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        Assert.False((await Api.Body(login)).GetProperty("user").GetProperty("mustChangePassword").GetBoolean());
    }

    // ---------------------------------------------------------------- F7: identity correction

    [Fact]
    public async Task Identity_corrections_need_a_reason_and_keep_history()
    {
        var reception = await f.Reception();
        var patientId = await flow.NewPatient("Identity Typo");
        var current = (await reception.Json($"/api/patients/{patientId}")).GetProperty("patient");
        var url = $"/api/patients/{patientId}/identity";

        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Put(url, new { fullName = "Identity Corrected Name", dateOfBirth = "1992-03-05", reason = "" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Put(url, new { fullName = current.Str("fullName"), dateOfBirth = "1992-03-04", reason = "No actual change here" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Put(url, new { fullName = "Identity Corrected Name", dateOfBirth = "2999-01-01", reason = "National ID checked" })).StatusCode);
        var ok = await reception.Put(url, new { fullName = "Identity Corrected Name", dateOfBirth = "1992-03-05", reason = "National ID card checked at desk" });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal("Identity Corrected Name", (await Api.Body(ok)).Str("fullName"));

        var history = (await reception.Json($"/api/patients/{patientId}/identity-history")).Items().ToList();
        Assert.Equal(2, history.Count);
        Assert.Contains(history, h => h.Str("field") == "FullName" && h.Str("oldValue") == current.Str("fullName") && h.Str("reason").Contains("National ID"));
        Assert.Contains(history, h => h.Str("field") == "DateOfBirth" && h.Str("oldValue") == "1992-03-04" && h.Str("newValue") == "1992-03-05");

        // Doctors see the correction trail in the chart; they cannot correct identity themselves.
        var doctor = await f.Doctor();
        Assert.Equal(HttpStatusCode.Forbidden, (await doctor.Put(url, new { fullName = "Doctor Changed", reason = "Not allowed here" })).StatusCode);
        await flow.Book(patientId, Flow.LaylaName, minDays: 1, maxDays: 7);
        var record = await doctor.Json($"/api/doctor/patients/{patientId}/record");
        Assert.Equal(2, record.GetProperty("identityCorrections").GetArrayLength());
    }

    // ---------------------------------------------------------------- F8, F10, F12, audit

    [Fact]
    public async Task Clinic_info_reports_environment_and_demo_mode_honestly()
    {
        var info = await f.Client().Json("/api/public/clinic");
        Assert.True(info.GetProperty("demo").GetBoolean()); // the test host seeds synthetic demo data
        Assert.Equal("Testing", info.Str("environment"));
        Assert.True(info.GetProperty("emailEnabled").GetBoolean());
    }

    [Fact]
    public async Task An_approved_ai_note_is_part_of_the_record_and_labelled()
    {
        var doctor = await f.Doctor();
        var patientId = await flow.NewPatient("AI Record");
        var appt = await flow.Book(patientId, Flow.LaylaName, minDays: 5);
        var visitId = await flow.Visit(doctor, appt, Flow.Draft(), sign: false);
        f.Assistant.IsAvailable = true;
        f.Assistant.NextAnswer = """
            {"summary":"Synthetic summary approved.","subjective":"Tooth pain.","objective":"Not recorded","assessment":"Not recorded","plan":"Not recorded","missingInformation":[],"suggestedQuestions":[]}
            """;
        var note = await Api.Body(await doctor.Post($"/api/visits/{visitId}/assistant/generate"));
        var approved = await doctor.Put($"/api/visits/{visitId}/assistant/{note.Id()}/approve", new
        {
            summary = "Synthetic summary approved by doctor.", subjective = "Tooth pain.", objective = "Not recorded", assessment = "Not recorded", plan = "Not recorded",
            missingInformation = Array.Empty<string>(), suggestedQuestions = Array.Empty<string>(),
        });
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        var v = await doctor.Json($"/api/visits/{visitId}");
        Assert.Equal(HttpStatusCode.OK, (await doctor.Post($"/api/visits/{visitId}/sign", new { version = v.GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);

        var record = await doctor.Json($"/api/doctor/patients/{patientId}/record");
        var aiNote = record.GetProperty("visits").Items().Single(x => x.Id() == visitId).GetProperty("assistantNote");
        Assert.Equal("Synthetic summary approved by doctor.", aiNote.Str("summary"));
        Assert.Contains("approved by the doctor", aiNote.Str("label"));
        Assert.Equal(Flow.LaylaName, aiNote.Str("approvedBy"));
    }

    [Fact]
    public async Task Clinical_lead_can_review_the_audit_log_and_nobody_else_can()
    {
        var lead = await f.Doctor();
        for (var i = 0; i < 6; i++) await f.Reception(); // ensure more than one page of audit rows
        var page = await lead.Json("/api/audit?take=5");
        Assert.InRange(page.GetProperty("items").GetArrayLength(), 1, 5);
        var first = page.GetProperty("items")[0];
        Assert.True(first.TryGetProperty("action", out _));
        var next = page.GetProperty("nextBefore").GetInt64();
        var older = await lead.Json($"/api/audit?take=5&before={next}");
        Assert.All(older.GetProperty("items").Items(), i => Assert.True(i.GetProperty("id").GetInt64() < next));

        var logins = await lead.Json("/api/audit?action=StaffLogin&take=50");
        Assert.All(logins.GetProperty("items").Items(), i => Assert.Equal("StaffLogin", i.Str("action")));
        Assert.Contains(logins.GetProperty("items").Items(), i => i.Str("staffName") == "Sara Ahmed"); // sign-ins name the account
        Assert.Contains("StaffLogin", (await lead.Json("/api/audit/actions")).Items().Select(a => a.GetString()));
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Get("/api/audit?from=yesterday")).StatusCode);

        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Get("/api/audit")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get("/api/audit")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.Client().Get("/api/audit")).StatusCode);
    }

    [Fact]
    public async Task Housekeeping_removes_only_expired_security_records()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var now = DateTimeOffset.UtcNow;
        var old = new OtpChallenge { Email = "old@example.test", Purpose = OtpPurpose.Login, CodeHash = "x", CreatedAt = now.AddDays(-3), ExpiresAt = now.AddDays(-3) };
        var fresh = new OtpChallenge { Email = "fresh@example.test", Purpose = OtpPurpose.Login, CodeHash = "x", CreatedAt = now, ExpiresAt = now.AddMinutes(10) };
        db.OtpChallenges.AddRange(old, fresh);
        await db.SaveChangesAsync();
        var patients = await db.Patients.CountAsync();

        Assert.True(await Housekeeping.RunOnceAsync(db, now) >= 1);
        Assert.False(await db.OtpChallenges.AnyAsync(c => c.Id == old.Id));
        Assert.True(await db.OtpChallenges.AnyAsync(c => c.Id == fresh.Id));
        Assert.Equal(patients, await db.Patients.CountAsync());
    }

    [Fact]
    public async Task Responses_carry_baseline_security_headers()
    {
        var res = await f.Client().Get("/api/health");
        Assert.Equal("nosniff", res.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("DENY", res.Headers.GetValues("X-Frame-Options").Single());
        Assert.Contains("frame-ancestors 'none'", res.Headers.GetValues("Content-Security-Policy").Single());
    }
}

/// <summary>Host where the clinic has not connected its email address yet (the first day).</summary>
public sealed class NoEmailFactory : ClinicApiFactory
{
    protected override bool Reset => false;
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<IEmailSender>();
            s.AddSingleton<IEmailSender, ClinicMail>();
        });
    }
}

/// <summary>Host using the real SMTP sender against the in-process test SMTP server.</summary>
public sealed class SmtpFactory : ClinicApiFactory
{
    public SmtpTestServer Smtp { get; } = new();
    protected override bool Reset => false;
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Email:Provider", "Smtp");
        builder.UseSetting("Email:FromAddress", "no-reply@dentalclinic.test");
        builder.UseSetting("Email:Smtp:Host", "127.0.0.1");
        builder.UseSetting("Email:Smtp:Port", Smtp.Port.ToString());
        builder.UseSetting("Email:Smtp:Security", "None");
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<IEmailSender>();
            s.AddSingleton<IEmailSender, SmtpEmailSender>();
        });
    }

    protected override void Dispose(bool disposing)
    {
        Smtp.Dispose();
        base.Dispose(disposing);
    }
}

/// <summary>Host using the Folder provider (automated tests only) in a fresh temporary directory.</summary>
public sealed class FolderEmailFactory : ClinicApiFactory
{
    public string Folder { get; } = Path.Combine(Path.GetTempPath(), $"dental-clinic-mail-{Guid.NewGuid():N}");
    protected override bool Reset => false;
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Email:Provider", "Folder");
        builder.UseSetting("Email:Folder", Folder);
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<IEmailSender>();
            s.AddSingleton<IEmailSender, FolderEmailSender>();
        });
    }

    protected override void Dispose(bool disposing)
    {
        if (Directory.Exists(Folder)) Directory.Delete(Folder, recursive: true);
        base.Dispose(disposing);
    }
}

[Collection("db")]
public sealed class EmailConfigurationTests : IClassFixture<NoEmailFactory>, IClassFixture<SmtpFactory>, IClassFixture<FolderEmailFactory>
{
    private readonly NoEmailFactory _none;
    private readonly SmtpFactory _smtp;
    private readonly FolderEmailFactory _folder;
    public EmailConfigurationTests(NoEmailFactory none, SmtpFactory smtp, FolderEmailFactory folder) => (_none, _smtp, _folder) = (none, smtp, folder);

    [Fact]
    public async Task Without_an_email_provider_code_features_say_so_instead_of_pretending()
    {
        var api = _none.Client();
        var res = await api.Post("/api/auth/patient/request-code", new { email = "maya@example.test" });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
        Assert.Contains("not configured", (await Api.Body(res)).Str("detail"));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await api.Post("/api/auth/staff/forgot-password", new { email = Demo.Sara })).StatusCode);
        Assert.False((await api.Json("/api/public/clinic")).GetProperty("emailEnabled").GetBoolean());

        // Online booking does not depend on email: name and mobile are enough.
        var doctor = (await api.Json("/api/public/doctors"))[0].Id();
        var service = (await api.Json("/api/public/services"))[0].Id();
        var (date, time) = await FreeSlot(api, doctor);
        var booking = await api.Post("/api/public/booking/start", new { doctorId = doctor, serviceId = service, date, time, fullName = "No Email", phone = $"012{Random.Shared.Next(0, 100_000_000):D8}" });
        Assert.Equal(HttpStatusCode.OK, booking.StatusCode);
        var confirmed = await api.Post("/api/public/booking/confirm", new { bookingRequestId = (await Api.Body(booking)).Id("bookingRequestId") });
        Assert.Equal("Confirmed", (await Api.Body(confirmed)).Str("status"));
    }

    private static async Task<(string Date, string Time)> FreeSlot(Api api, Guid doctor)
    {
        var today = DateOnly.Parse((await api.Json("/api/public/clinic")).Str("today"));
        for (var day = 50; day < 80; day++)
        {
            var date = today.AddDays(day).ToString("yyyy-MM-dd");
            var times = (await api.Json($"/api/public/slots?doctorId={doctor}&date={date}")).GetProperty("times");
            if (times.GetArrayLength() > 0) return (date, times[times.GetArrayLength() - 1].GetString()!);
        }
        throw new InvalidOperationException("No free online slot in the coming weeks.");
    }

    [Fact]
    public async Task The_folder_provider_saves_each_email_as_a_whole_file()
    {
        var api = _folder.Client();
        var email = $"folder-{Guid.NewGuid():N}@example.test";
        Assert.Equal(HttpStatusCode.Accepted, (await api.Post("/api/auth/patient/request-code", new { email })).StatusCode);
        var files = Directory.GetFiles(_folder.Folder);
        Assert.DoesNotContain(files, f => f.EndsWith(".tmp"));
        var saved = files.Select(f => JsonDocument.Parse(File.ReadAllText(f)).RootElement).Single(m => m.Str("to") == email);
        Assert.Matches(@"code is \d{6}\b", saved.Str("body"));
        Assert.True((await api.Json("/api/public/clinic")).GetProperty("emailEnabled").GetBoolean());
    }

    [Fact]
    public async Task Patient_sign_in_code_is_sent_through_smtp()
    {
        var api = _smtp.Client();
        var email = $"smtp-{Guid.NewGuid():N}@example.test";
        Assert.Equal(HttpStatusCode.Accepted, (await api.Post("/api/auth/patient/request-code", new { email })).StatusCode);
        var message = _smtp.Smtp.Messages.Single(m => m.To.Contains(email));
        Assert.Matches(@"\b\d{6}\b", message.Data);
        Assert.Contains("no-reply@dentalclinic.test", message.Data);
    }
}
