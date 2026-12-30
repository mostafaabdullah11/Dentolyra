using System.Net;
using System.Text.Json;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Clinic.Api.Tests;

/// <summary>Chairs, online forms and consent, messages, and who may open a patient's record online.</summary>
[Collection("db")]
public sealed class PatientServiceTests(ClinicApiFactory f)
{
    private readonly Business _b = new(f);
    private static readonly string Signature = "data:image/png;base64," + Convert.ToBase64String([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, .. new byte[400]]);
    private static string Unique(string name) => $"{name} {Guid.NewGuid().ToString()[..8]}";

    private DateOnly Today
    {
        get
        {
            using var scope = f.Services.CreateScope();
            return scope.ServiceProvider.GetRequiredService<ClinicTime>().Today;
        }
    }

    private async Task<Guid> Link(Guid patient, string email, string relationship = "Self", string? person = null, string? until = null, bool adultConfirmed = false)
    {
        var res = await (await f.Reception()).Post($"/api/patients/{patient}/portal-links", new { email, relationship, personName = person, until, identityConfirmed = true, adultConfirmed });
        Assert.True(res.StatusCode == HttpStatusCode.Created, await res.Content.ReadAsStringAsync());
        return (await Api.Body(res)).Id();
    }

    /// <summary>A new patient with a portal account; seen by Dr. Layla when <paramref name="seen"/>.</summary>
    private async Task<(Guid Patient, Api Portal, string Email)> PortalPatient(bool seen = false)
    {
        var patient = await _b.Flow.NewPatient("Portal");
        var email = $"p{Guid.NewGuid():N}@example.test";
        await Link(patient, email);
        if (seen) await _b.Flow.Visit(await f.Doctor(), await _b.Flow.Book(patient, Flow.LaylaName, 1), Flow.Draft());
        return (patient, await f.Patient(email), email);
    }

    private static object Health(Guid patient, Guid? form = null) => new
    {
        formId = form, patientId = patient, signerName = "Synthetic Signer", confirmed = true,
        answers = new { allergyStatus = "Known", allergies = new[] { "Latex" }, conditions = new[] { "Asthma" }, medicines = new[] { "Salbutamol inhaler" }, bloodThinners = "No", pregnant = "NotApplicable", smoking = "Never", notes = "Afraid of needles" },
    };

    // ---------------- Chairs ----------------

    [Fact]
    public async Task Chairs_limit_bookings_are_given_automatically_and_can_be_changed()
    {
        var (manager, reception) = (await _b.Manager(), await f.Reception());
        var branch = (await Api.Body(await manager.Post("/api/manage/branches", new { name = Unique("Chairs") }))).Id();
        var (staff1, _) = await _b.Flow.Provision("Doctor");
        var (staff2, _) = await _b.Flow.Provision("Doctor");
        try
        {
            foreach (var s in new[] { staff1, staff2 }) Assert.Equal(HttpStatusCode.NoContent, (await manager.Put($"/api/manage/staff/{s}", new { branchId = branch })).StatusCode);
            var doctors = await _b.Db(db => db.Doctors.Where(d => d.UserId == staff1 || d.UserId == staff2).ToDictionaryAsync(d => d.UserId, d => d.Id));
            var d2 = doctors[staff2];
            var name1 = await _b.Db(db => db.StaffUsers.Where(u => u.Id == staff1).Select(u => u.FullName).FirstAsync());

            // Without chairs nothing changes: the booking has no chair.
            var before = await _b.Flow.Book(await _b.Flow.NewPatient("Chair"), name1, 3);
            Assert.Equal(JsonValueKind.Null, before.GetProperty("chairId").ValueKind);

            // Only people who manage settings may add chairs.
            Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/manage/chairs", new { name = "Chair 1", branchId = branch, active = true })).StatusCode);
            var one = (await Api.Body(await manager.Post("/api/manage/chairs", new { name = "Chair 1", branchId = branch, active = true, sortOrder = 1 }))).Id();
            Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/manage/chairs", new { name = "chair 1", branchId = branch, active = true })).StatusCode);
            // The earlier booking got the new chair.
            Assert.Equal(one, await _b.Db(db => db.Appointments.Where(a => a.Id == before.Id()).Select(a => a.ChairId).FirstAsync()));

            // One chair: while doctor 1 has a patient, doctor 2 cannot be booked at that time, although free otherwise.
            var (date, time) = (before.Str("date"), before.Str("time"));
            var slots = (await reception.Json($"/api/public/slots?doctorId={d2}&date={date}")).GetProperty("times").Items().Select(t => t.GetString()!).ToList();
            Assert.DoesNotContain(time, slots);
            Assert.NotEmpty(slots);
            var service = (await reception.Json("/api/public/services")).Items().First().Id();
            async Task<HttpResponseMessage> Book2(string at) => await reception.Post("/api/appointments", new { patientId = await _b.Flow.NewPatient("Chair"), doctorId = d2, serviceId = service, date, time = at });
            var refused = await Book2(time);
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
            Assert.Contains("chairs are taken", await refused.Problem());

            // A second chair opens the time; the doctor's usual chair is used when it is free.
            var two = (await Api.Body(await manager.Post("/api/manage/chairs", new { name = "Chair 2", branchId = branch, active = true, sortOrder = 2 }))).Id();
            Assert.Equal(HttpStatusCode.NoContent, (await manager.Put("/api/manage/chairs/usual", new { doctorId = d2, chairId = two })).StatusCode);
            var second = await Api.Body(await Book2(time));
            Assert.Equal(two, second.Id("chairId"));
            var later = await Api.Body(await Book2(slots[0]));
            Assert.Equal("Chair 2", later.Str("chair"));

            // Moving a booking to a taken chair is refused; to a free one works.
            Assert.Equal(HttpStatusCode.Conflict, (await reception.Put($"/api/appointments/{second.Id()}/chair", new { chairId = one, version = second.Version() })).StatusCode);
            Assert.Equal("Chair 1", (await Api.Body(await reception.Put($"/api/appointments/{later.Id()}/chair", new { chairId = one, version = later.Version() }))).Str("chair"));

            // Several people ask for the same time at once: one gets it.
            var results = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => Book2(slots[^1])));
            Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));

            // Taking a chair out of use: bookings move to the other one, and those that do not fit are counted.
            var row = (await manager.Json("/api/chairs")).GetProperty("chairs").Items().First(c => c.Id() == two);
            var closed = await Api.Body(await manager.Put($"/api/manage/chairs/{two}", new { name = "Chair 2", active = false, sortOrder = 2, version = row.Version() }));
            Assert.Equal(1, closed.GetProperty("bookingsWithoutChair").GetInt32());
            Assert.Null(await _b.Db(db => db.Doctors.Where(d => d.Id == d2).Select(d => d.ChairId).FirstAsync()));

            var ex = await Assert.ThrowsAsync<PostgresException>(() => _b.Db(db => db.Database.ExecuteSqlRawAsync("""UPDATE clinic."Appointments" SET "ChairId" = {0} WHERE "Id" = {1}""", one, second.Id())));
            Assert.Equal("ex_appointments_chair_overlap", ex.ConstraintName);
        }
        finally
        {
            foreach (var s in new[] { staff1, staff2 }) await (await f.Doctor()).Post($"/api/staff/{s}/deactivate", new { confirm = true });
        }
    }

    // ---------------- Forms and consent ----------------

    [Fact]
    public async Task Forms_are_asked_filled_in_online_reviewed_by_the_doctor_and_never_shown_to_reception()
    {
        var (patient, portal, _) = await PortalPatient(seen: true);
        var (reception, layla) = (await f.Reception(), await f.Doctor());
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post($"/api/patients/{patient}/forms", new { })).StatusCode);
        var asked = await Api.Body(await reception.Post($"/api/patients/{patient}/forms", new { firstVisit = true }));
        Assert.Equal(3, asked.GetProperty("asked").GetInt32()); // health answers and the two first-visit consents
        Assert.Equal(0, (await Api.Body(await reception.Post($"/api/patients/{patient}/forms", new { firstVisit = true }))).GetProperty("asked").GetInt32()); // pressed twice

        var toDo = (await portal.Json($"/api/portal/forms?patientId={patient}")).GetProperty("toDo").Items().ToList();
        Assert.Equal(3, toDo.Count);
        Assert.Equal(3, (await portal.Json($"/api/portal/waiting?patientId={patient}")).GetProperty("forms").GetInt32());

        // Health answers: validated, sent once.
        var health = toDo.Single(x => x.Str("kind") == "Health").Id();
        var bad = await portal.Post("/api/portal/forms/health", new { formId = health, patientId = patient, signerName = "", confirmed = false, answers = new { allergyStatus = "Known", allergies = Array.Empty<string>(), bloodThinners = "Maybe" } });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var problems = (await Api.Body(bad)).GetProperty("errors");
        foreach (var field in new[] { "signerName", "confirmed", "allergies", "bloodThinners" }) Assert.True(problems.TryGetProperty(field, out _), field);
        Assert.Equal(HttpStatusCode.OK, (await portal.Post("/api/portal/forms/health", Health(patient, health))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await portal.Post("/api/portal/forms/health", Health(patient, health))).StatusCode);

        // Consent: needs agreement and a signature; the wording is frozen with it.
        var consent = toDo.First(x => x.Str("kind") == "Consent").Id();
        Assert.Equal(HttpStatusCode.BadRequest, (await portal.Post($"/api/portal/forms/{consent}/sign", new { signerName = "Synthetic Signer", agreed = false, signature = Signature })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await portal.Post($"/api/portal/forms/{consent}/sign", new { signerName = "Synthetic Signer", agreed = true, signature = "data:image/png;base64,AAAA" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await portal.Post($"/api/portal/forms/{consent}/sign", new { signerName = "Synthetic Signer", agreed = true, signature = Signature, language = "ar" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await portal.Post($"/api/portal/forms/{consent}/sign", new { signerName = "Someone Else", agreed = true, signature = Signature })).StatusCode);

        // Reception sees the state, and the signed consent, but not the health answers.
        var desk = await reception.Json($"/api/patients/{patient}/forms");
        Assert.Equal("To review", desk.GetProperty("forms").Items().Single(x => x.Id() == health).Str("state"));
        Assert.DoesNotContain("Latex", desk.GetRawText());
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get($"/api/patients/{patient}/forms/{health}")).StatusCode);
        var signed = await reception.Json($"/api/patients/{patient}/forms/{consent}");
        Assert.True(signed.GetProperty("unchanged").GetBoolean());
        Assert.Equal("ar", signed.Str("language"));

        // The doctor reads the answers and takes them into the history in one step; the history itself did not change before.
        Assert.Contains((await layla.Json("/api/doctor/forms")).Items(), x => x.Id() == health);
        var answers = await layla.Json($"/api/patients/{patient}/forms/{health}");
        Assert.Equal("Latex", answers.GetProperty("answers").GetProperty("allergies")[0].GetString());
        Assert.False(await _b.Db(db => db.MedicalHistory.AnyAsync(h => h.PatientId == patient)));
        Assert.Equal(HttpStatusCode.OK, (await layla.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "Known", allergies = new[] { "Latex" }, conditions = new[] { "Asthma" }, fromFormId = health })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None", fromFormId = health })).StatusCode);
        Assert.Equal(1, await _b.Db(db => db.MedicalHistory.CountAsync(h => h.PatientId == patient)));
        Assert.DoesNotContain((await layla.Json("/api/doctor/forms")).Items(), x => x.Id() == health);
        // A doctor without a care relationship sees nothing.
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Get($"/api/patients/{patient}/forms/{health}")).StatusCode);

        // The patient can start a new health form alone; "no change needed" closes it.
        var own = (await Api.Body(await portal.Post("/api/portal/forms/health", Health(patient)))).Id();
        var version = (await layla.Json($"/api/patients/{patient}/forms/{own}")).Version();
        Assert.Equal(HttpStatusCode.NoContent, (await layla.Post($"/api/doctor/forms/{own}/review", new { version })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Post($"/api/doctor/forms/{own}/review", new { version })).StatusCode);

        // Consent can be withdrawn; the signed form stays. An unanswered request can be cancelled, a sent one cannot.
        Assert.Equal(HttpStatusCode.NoContent, (await portal.Post($"/api/portal/forms/{consent}/withdraw")).StatusCode);
        Assert.Equal("Withdrawn", (await reception.Json($"/api/patients/{patient}/forms")).GetProperty("forms").Items().Single(x => x.Id() == consent).Str("state"));
        var open = toDo.Last(x => x.Str("kind") == "Consent").Id();
        Assert.Equal(HttpStatusCode.NoContent, (await reception.Http.DeleteAsync($"/api/patients/{patient}/forms/{open}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await reception.Http.DeleteAsync($"/api/patients/{patient}/forms/{consent}")).StatusCode);

        // Another patient's account gets nothing, and the database refuses changes to what was sent.
        var maya = await f.Patient(Demo.MayaEmail);
        Assert.Equal(HttpStatusCode.Forbidden, (await maya.Get($"/api/portal/forms?patientId={patient}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await maya.Get($"/api/portal/forms/{health}")).StatusCode);
        foreach (var sql in new[]
        {
            """UPDATE clinic."PatientForms" SET "SignerName" = 'x' WHERE "Id" = {0}""", """DELETE FROM clinic."PatientForms" WHERE "Id" = {0}""",
            """UPDATE clinic."PatientForms" SET "WithdrawnAt" = NULL WHERE "Id" = {0}""", """UPDATE clinic."ConsentForms" SET "Body" = 'x' WHERE "Id" = (SELECT "ConsentFormId" FROM clinic."PatientForms" WHERE "Id" = {0})""",
        })
            Assert.StartsWith("immutable:", (await Assert.ThrowsAsync<PostgresException>(() => _b.Db(db => db.Database.ExecuteSqlRawAsync(sql, consent)))).MessageText);
    }

    [Fact]
    public async Task A_new_version_of_a_consent_form_replaces_the_old_wording_only_for_the_future()
    {
        var (layla, reception) = (await f.Doctor(), await f.Reception());
        var (patient, portal, _) = await PortalPatient();
        object Text(Guid? key, string body, string? ar = null) => new { formKey = key, title = Unique("Whitening"), body = $"I agree to tooth whitening. {body} My questions were answered.", bodyArabic = ar };
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/consent-forms", Text(null, "v1"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Post("/api/consent-forms", Text(null, "v1"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post("/api/consent-forms", Text(null, "v1", "نص عربي بلا عنوان"))).StatusCode);
        var v1 = await Api.Body(await layla.Post("/api/consent-forms", Text(null, "Wording one.")));
        await reception.Post($"/api/patients/{patient}/forms", new { consentFormIds = new[] { v1.Id() } });
        var first = (await portal.Json($"/api/portal/forms?patientId={patient}")).GetProperty("toDo")[0].Id();

        var v2 = await Api.Body(await layla.Post("/api/consent-forms", Text(v1.Id("formKey"), "Wording two.")));
        Assert.Equal(2, v2.GetProperty("version").GetInt32());
        // The open request now shows the new wording; the old one can no longer be signed or asked for.
        Assert.Equal(HttpStatusCode.Conflict, (await portal.Post($"/api/portal/forms/{first}/sign", new { signerName = "Synthetic Signer", agreed = true, signature = Signature })).StatusCode);
        var second = (await portal.Json($"/api/portal/forms?patientId={patient}")).GetProperty("toDo").Items().Single().Id();
        Assert.Contains("Wording two.", (await portal.Json($"/api/portal/forms/{second}")).GetProperty("consent").Str("body"));
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post($"/api/patients/{patient}/forms", new { consentFormIds = new[] { v1.Id() } })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Put($"/api/consent-forms/{v1.Id()}", new { active = true, firstVisit = false })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await layla.Put($"/api/consent-forms/{v2.Id()}", new { active = false, firstVisit = false })).StatusCode);
    }

    // ---------------- Messages ----------------

    [Fact]
    public async Task Messages_reach_only_the_desk_or_the_chosen_doctor_and_the_email_says_nothing()
    {
        var (patient, portal, email) = await PortalPatient(seen: true);
        var (reception, layla, omar) = (await f.Reception(), await f.Doctor(), await f.Staff(Demo.Omar));
        // Staff see whether an email goes out at all; it needs the patient's consent.
        Assert.False((await reception.Json($"/api/patients/{patient}/forms")).GetProperty("emailsOn").GetBoolean());
        await portal.Put("/api/portal/preferences", new { appointmentReminders = false, clinicUpdates = true });
        Assert.True((await reception.Json($"/api/patients/{patient}/forms")).GetProperty("emailsOn").GetBoolean());
        var laylaId = (await portal.Json($"/api/portal/messages?patientId={patient}")).GetProperty("doctors").Items().Single().Id(); // only the dentist who saw them
        var omarId = await _b.Flow.DoctorId(Flow.OmarName);

        Assert.Equal(HttpStatusCode.BadRequest, (await portal.Post("/api/portal/messages", new { patientId = patient, to = "Doctor", doctorId = omarId, subject = "Question", body = "Hello there" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await portal.Post("/api/portal/messages", new { patientId = patient, to = "Desk", subject = "", body = new string('x', 2001) })).StatusCode);
        var clinical = (await Api.Body(await portal.Post("/api/portal/messages", new { patientId = patient, to = "Doctor", doctorId = laylaId, subject = "After my visit", body = "It still hurts a little." }))).Id();
        var admin = (await Api.Body(await portal.Post("/api/portal/messages", new { patientId = patient, to = "Desk", subject = "My bill", body = "Can I pay in two parts?" }))).Id();

        // Clinical threads: only that doctor. Desk threads: only Reception. Never the Manager.
        Assert.Contains((await layla.Json("/api/messages")).Items(), t => t.Id() == clinical);
        Assert.DoesNotContain((await layla.Json("/api/messages")).Items(), t => t.Id() == admin);
        Assert.DoesNotContain((await reception.Json("/api/messages")).Items(), t => t.Id() == clinical);
        Assert.Equal(HttpStatusCode.NotFound, (await reception.Get($"/api/messages/{clinical}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await omar.Get($"/api/messages/{clinical}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await omar.Post($"/api/messages/{clinical}/replies", new { body = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await _b.Manager()).Get("/api/messages")).StatusCode);

        // The doctor answers: the patient gets a neutral email, and an unread mark until they open it.
        Assert.Equal(HttpStatusCode.NoContent, (await layla.Post($"/api/messages/{clinical}/replies", new { body = "Please come in if it hurts tomorrow too." })).StatusCode);
        Assert.Equal(1, (await portal.Json($"/api/portal/waiting?patientId={patient}")).GetProperty("messages").GetInt32());
        using (var scope = f.Services.CreateScope())
            await Notices.RunOnceAsync(scope.ServiceProvider.GetRequiredService<ClinicDbContext>(), scope.ServiceProvider.GetRequiredService<ClinicTime>(), f.Email);
        var mail = f.Email.Sent.Single(m => m.To == email && m.Subject == Letters.Portal(null).Subject);
        Assert.DoesNotContain("hurts", mail.Body);
        Assert.DoesNotContain("Layla", mail.Body);
        var thread = await portal.Json($"/api/portal/messages/{clinical}");
        Assert.Equal(["Patient", "Clinic"], thread.GetProperty("messages").Items().Select(m => m.Str("from")));
        Assert.Equal(0, (await portal.Json($"/api/portal/waiting?patientId={patient}")).GetProperty("messages").GetInt32());

        // Reception passes a question on to the doctor and then no longer sees it. The doctor cannot pass it back.
        var version = (await reception.Json($"/api/messages/{admin}")).Version();
        Assert.Equal(HttpStatusCode.NoContent, (await reception.Post($"/api/messages/{admin}/pass-on", new { doctorId = laylaId, version })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await reception.Get($"/api/messages/{admin}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await layla.Post($"/api/messages/{admin}/pass-on", new { doctorId = omarId, version })).StatusCode);

        // Closed by the doctor, opened again by a new question.
        Assert.Equal(HttpStatusCode.NoContent, (await layla.Post($"/api/messages/{admin}/close")).StatusCode);
        Assert.Contains((await layla.Json("/api/messages?box=closed")).Items(), t => t.Id() == admin);
        Assert.Equal(HttpStatusCode.NoContent, (await portal.Post($"/api/portal/messages/{admin}/replies", new { body = "One more thing" })).StatusCode);
        Assert.Contains((await layla.Json("/api/messages")).Items(), t => t.Id() == admin && t.GetProperty("unread").GetBoolean());

        // Other accounts get nothing; a sent message can never be changed.
        Assert.Equal(HttpStatusCode.NotFound, (await (await f.Patient(Demo.MayaEmail)).Get($"/api/portal/messages/{clinical}")).StatusCode);
        Assert.StartsWith("immutable:", (await Assert.ThrowsAsync<PostgresException>(() => _b.Db(db => db.Database.ExecuteSqlRawAsync("""UPDATE clinic."ThreadMessages" SET "Body" = 'x' WHERE "ThreadId" = {0}""", clinical)))).MessageText);

        // Reception can write first, but only to someone who can read it.
        Assert.Equal(HttpStatusCode.Created, (await reception.Post("/api/messages", new { patientId = patient, subject = "Your receipt", body = "It is ready at the desk." })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await reception.Post("/api/messages", new { patientId = await _b.Flow.NewPatient("NoPortal"), subject = "Hello", body = "Hello there" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Post("/api/messages", new { patientId = patient, subject = "Hello", body = "Hello there" })).StatusCode);
    }

    // ---------------- Parents, guardians and carers ----------------

    [Fact]
    public async Task The_account_shows_its_email_until_reception_has_checked_whose_it_is_and_then_their_name()
    {
        static async Task<string?> Name(Api a) => (await a.Json("/api/auth/session")).GetProperty("user").Str("displayName");
        var reception = await f.Reception();
        var patient = await _b.Flow.NewPatient("Named");
        var full = (await reception.Json($"/api/patients/{patient}")).GetProperty("patient").Str("fullName");

        // The patient: the name on their record, from the moment the account is linked, and only while it is.
        var email = $"n{Guid.NewGuid():N}@example.test";
        var self = await f.Patient(email);
        Assert.Equal(email, await Name(self));
        var link = await Link(patient, email);
        Assert.Equal(full, await Name(self));

        // Someone who opens another person's record: their own name, never the patient's.
        var other = $"o{Guid.NewGuid():N}@example.test";
        await Link(patient, other, "Carer", "Synthetic Helper", adultConfirmed: true);
        Assert.Equal("Synthetic Helper", await Name(await f.Patient(other)));

        Assert.Equal(HttpStatusCode.NoContent, (await reception.Http.DeleteAsync($"/api/patients/{patient}/portal-links/{link}")).StatusCode);
        Assert.Equal(email, await Name(self));
    }

    [Fact]
    public async Task Guardian_access_is_named_can_end_by_itself_and_is_reviewed_when_the_child_grows_up()
    {
        var reception = await f.Reception();
        async Task<Guid> Person(DateOnly born) => (await Api.Body(await reception.Post("/api/patients", new { fullName = Unique("Child"), phone = "01522334455", confirmDistinct = true, dateOfBirth = born.ToString("yyyy-MM-dd") }))).Id();
        var today = Today;
        var child = await Person(today.AddYears(-9));
        var adult = await Person(today.AddYears(-30));
        static string Url(Guid p) => $"/api/patients/{p}/portal-links";
        var email = $"g{Guid.NewGuid():N}@example.test";

        // Who it is must be a known relationship, with a name; an adult patient has to agree.
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(Url(child), new { email, relationship = "Friend", identityConfirmed = true })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(Url(child), new { email, relationship = "Parent", identityConfirmed = true })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(Url(adult), new { email, relationship = "Guardian", personName = "Synthetic Guardian", identityConfirmed = true })).StatusCode);
        await Link(child, email, "Parent", "Synthetic Parent");
        await Link(adult, email, "Carer", "Synthetic Parent", until: today.ToString("yyyy-MM-dd"));

        // One login, two people; what the parent writes carries the parent's name.
        var portal = await f.Patient(email);
        Assert.Equal(2, (await portal.Json("/api/portal/me")).GetProperty("links").Items().Count());
        Assert.Equal(HttpStatusCode.Created, (await portal.Post("/api/portal/messages", new { patientId = child, to = "Desk", subject = "School note", body = "Can you write one?" })).StatusCode);
        var written = (await reception.Json($"/api/messages?patientId={child}")).Items().Single().Id();
        Assert.StartsWith("Synthetic Parent (parent of", (await reception.Json($"/api/messages/{written}")).GetProperty("messages")[0].Str("senderName"));
        Assert.Equal(HttpStatusCode.OK, (await portal.Get($"/api/portal/care?patientId={adult}")).StatusCode);

        // The carer's access ends by itself: every page of that record closes at once.
        await _b.Db(db => db.PortalLinks.Where(l => l.PatientId == adult).ExecuteUpdateAsync(s => s.SetProperty(l => l.EndsAt, DateTimeOffset.UtcNow.AddMinutes(-1))));
        foreach (var page in new[] { "care", "prescriptions", "profile", "forms", "messages", "waiting", "access", "images", "bills", "explanations" })
        {
            var status = (await portal.Get($"/api/portal/{page}?patientId={adult}")).StatusCode;
            Assert.True(status == HttpStatusCode.Forbidden, $"{page}: {status}");
        }
        Assert.Single((await portal.Json("/api/portal/me")).GetProperty("links").Items());
        await Link(adult, email, "Carer", "Synthetic Parent"); // it can be given again
        Assert.Equal(HttpStatusCode.OK, (await portal.Get($"/api/portal/care?patientId={adult}")).StatusCode);

        // The child turns 18: Reception is asked to check; "keep" settles it, removing ends it.
        static JsonElement Row(JsonElement record) => record.GetProperty("portalLinks").Items().Single();
        Assert.False(Row(await reception.Json($"/api/patients/{child}")).GetProperty("needsReview").GetBoolean());
        await _b.Db(db => db.Patients.Where(p => p.Id == child).ExecuteUpdateAsync(s => s.SetProperty(p => p.DateOfBirth, today.AddYears(-18))));
        var link = Row(await reception.Json($"/api/patients/{child}"));
        Assert.True(link.GetProperty("needsReview").GetBoolean());
        Assert.Equal(HttpStatusCode.NoContent, (await reception.Post($"{Url(child)}/{link.Id()}/keep")).StatusCode);
        Assert.False(Row(await reception.Json($"/api/patients/{child}")).GetProperty("needsReview").GetBoolean());

        // The grown-up child sees who can open the record; other addresses are shortened.
        var self = $"s{Guid.NewGuid():N}@example.test";
        await Link(child, self);
        var access = await (await f.Patient(self)).Json($"/api/portal/access?patientId={child}");
        Assert.Equal(2, access.Items().Count());
        Assert.DoesNotContain(email, access.GetRawText());
        Assert.Equal(HttpStatusCode.NoContent, (await reception.Http.DeleteAsync($"{Url(child)}/{link.Id()}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await portal.Get($"/api/portal/care?patientId={child}")).StatusCode);
    }
}
