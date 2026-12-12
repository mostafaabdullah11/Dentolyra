using System.Net;
using System.Text.Json;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Clinic.Api.Tests;

[Collection("db")]
public sealed class PlanTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    /// <summary>Stand-in for the PNG a browser canvas produces (the server checks the PNG signature and size).</summary>
    static readonly string Signature = "data:image/png;base64," + Convert.ToBase64String([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, .. new byte[400]]);

    static object Item(string procedure, int? tooth, int phase = 3, string priority = "Routine", int visits = 1) =>
        new { phase, priority, procedure, tooth, estimatedVisits = visits, note = (string?)null };

    static object[] TwoOptions() =>
    [
        new { title = "Save the tooth", recommended = true, benefits = "Keeps the natural tooth.", considerations = "Several visits.",
              items = new[] { Item("Root canal evaluation", 36, 2, "High", 2), Item("Crown planning", 36, 3, "Routine", 2) } },
        new { title = "Remove the tooth", recommended = false, benefits = "One visit.", considerations = "Leaves a gap.",
              items = new[] { Item("Simple extraction", 36, 1, "Urgent") } },
    ];

    static uint Version(JsonElement plan) => plan.GetProperty("version").GetUInt32();

    async Task<(Api Layla, Guid Patient, JsonElement Plan)> PresentedPlan(string prefix)
    {
        var layla = await f.Doctor();
        var patient = await flow.NewPatient(prefix);
        await flow.Book(patient, Flow.LaylaName, 1, 6);
        var created = await layla.Post($"/api/doctor/patients/{patient}/plans", new { title = "Lower left molar" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var plan = await Api.Body(created);
        var saved = await layla.Put($"/api/doctor/plans/{plan.Id()}", new { version = Version(plan), title = "Lower left molar", notes = "Synthetic plan.", options = TwoOptions() });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var presented = await layla.Post($"/api/doctor/plans/{plan.Id()}/present", new { version = Version(await Api.Body(saved)) });
        Assert.Equal(HttpStatusCode.OK, presented.StatusCode);
        return (layla, patient, await Api.Body(presented));
    }

    static object Accept(JsonElement plan, int option = 0) => new
    {
        version = Version(plan), decision = "Accepted", optionId = plan.GetProperty("options")[option].Id(), signerName = "Synthetic Signer", signerRelationship = "Patient",
        discussedRisks = true, discussedAlternatives = true, questionsAnswered = true, signature = Signature,
    };

    async Task<string> Raw(string sql)
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        try { await db.Database.ExecuteSqlRawAsync(sql); return "ok"; }
        catch (PostgresException ex) { return ex.MessageText; }
    }

    [Fact]
    public async Task A_plan_is_drafted_with_alternatives_frozen_when_presented_and_decided_once_with_a_verifiable_consent()
    {
        var layla = await f.Doctor();
        var patient = await flow.NewPatient("Plan");
        await flow.Book(patient, Flow.LaylaName, 1, 6);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Post($"/api/doctor/patients/{patient}/plans", new { title = "Not my patient" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get($"/api/doctor/patients/{patient}/plans")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post($"/api/doctor/patients/{patient}/plans", new { title = "x" })).StatusCode);

        var plan = await Api.Body(await layla.Post($"/api/doctor/patients/{patient}/plans", new { title = "Lower left molar" }));
        Assert.Equal("Draft", plan.Str("status"));
        Assert.Equal("Option A", plan.GetProperty("options")[0].Str("title"));
        // Presenting needs at least one item per option.
        Assert.Equal((HttpStatusCode)422, (await layla.Post($"/api/doctor/plans/{plan.Id()}/present", new { version = Version(plan) })).StatusCode);

        var url = $"/api/doctor/plans/{plan.Id()}";
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Put(url, new { version = Version(plan), title = "Lower left molar", options = new[] { new { title = "A", recommended = true, items = new[] { Item("Crown planning", 99) } } } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Put(url, new { version = Version(plan), title = "Lower left molar", options = new[] { new { title = "A", recommended = true, items = Array.Empty<object>() }, new { title = "B", recommended = true, items = Array.Empty<object>() } } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Put(url, new { version = Version(plan), title = "Lower left molar", options = new[] { new { title = "A", recommended = true, items = new[] { Item("Crown planning", 36, priority: "Whenever") } } } })).StatusCode);

        var saved = await Api.Body(await layla.Put(url, new { version = Version(plan), title = "Lower left molar", notes = "Synthetic plan.", options = TwoOptions() }));
        var options = saved.GetProperty("options");
        Assert.Equal(4, options[0].GetProperty("summary").GetProperty("visits").GetInt32());
        Assert.Contains("Simple extraction", options[1].GetProperty("summary").GetProperty("invasive").Items().Select(x => x.GetString()));
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Put(url, new { version = Version(plan), title = "Stale", options = TwoOptions() })).StatusCode);

        var presented = await Api.Body(await layla.Post($"{url}/present", new { version = Version(saved) }));
        Assert.Equal("Presented", presented.Str("status"));
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Put(url, new { version = Version(presented), title = "Changed after presenting", options = TwoOptions() })).StatusCode);
        // The database itself refuses to change what the patient was shown.
        Assert.StartsWith("immutable:", await Raw($"UPDATE clinic.\"TreatmentPlanItems\" SET \"Note\" = 'tampered' WHERE \"PlanId\" = '{plan.Id()}'"));
        Assert.StartsWith("immutable:", await Raw($"UPDATE clinic.\"TreatmentPlans\" SET \"Title\" = 'tampered' WHERE \"Id\" = '{plan.Id()}'"));

        // A decision needs the discussion confirmed, a signer and an on-screen signature.
        var decision = $"{url}/decision";
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post(decision, new { version = Version(presented), decision = "Accepted", optionId = options[0].Id(), signerName = "Synthetic Signer", signerRelationship = "Patient", discussedRisks = true, discussedAlternatives = true, questionsAnswered = true, signature = "data:image/png;base64,AAAA" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post(decision, new { version = Version(presented), decision = "Accepted", optionId = options[0].Id(), signerName = "Synthetic Signer", signerRelationship = "Patient", discussedRisks = true, discussedAlternatives = false, questionsAnswered = true, signature = Signature })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post(decision, new { version = Version(presented), decision = "Accepted", optionId = Guid.NewGuid(), signerName = "Synthetic Signer", signerRelationship = "Patient", discussedRisks = true, discussedAlternatives = true, questionsAnswered = true, signature = Signature })).StatusCode);

        var accepted = await Api.Body(await layla.Post(decision, Accept(presented)));
        Assert.Equal("Accepted", accepted.Str("status"));
        var consent = accepted.GetProperty("consent");
        Assert.Equal("verified", consent.Str("integrity"));
        Assert.Contains("I, Synthetic Signer (patient)", consent.Str("consentText"));
        Assert.Contains("\"Save the tooth\"", consent.Str("consentText"));
        Assert.Equal(64, consent.Str("contentHash").Length);
        Assert.Equal(0, accepted.GetProperty("progress").GetProperty("done").GetInt32());
        Assert.Equal(2, accepted.GetProperty("progress").GetProperty("total").GetInt32());
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Post(decision, Accept(accepted))).StatusCode);

        Assert.StartsWith("immutable:", await Raw($"UPDATE clinic.\"TreatmentConsents\" SET \"SignerName\" = 'tampered' WHERE \"PlanId\" = '{plan.Id()}'"));
        Assert.StartsWith("immutable:", await Raw($"UPDATE clinic.\"TreatmentPlans\" SET \"AcceptedOptionId\" = '{options[1].Id()}' WHERE \"Id\" = '{plan.Id()}'"));
        Assert.StartsWith("immutable:", await Raw($"DELETE FROM clinic.\"TreatmentPlans\" WHERE \"Id\" = '{plan.Id()}'"));

        var timeline = await layla.Json($"/api/doctor/patients/{patient}/timeline");
        var titles = timeline.GetProperty("events").Items().Select(e => e.Str("title")).ToList();
        Assert.Contains("Treatment plan accepted: Save the tooth", titles);
        Assert.Contains("Treatment plan presented: Lower left molar", titles);
        var audit = await layla.Json("/api/audit?action=TreatmentPlanAccepted&take=20");
        Assert.Contains(audit.GetProperty("items").Items(), i => i.Str("entityId") == plan.Id().ToString() && i.Str("detail").Contains("Synthetic Signer"));
    }

    [Fact]
    public async Task Accepted_items_are_carried_out_in_visits_and_revising_keeps_only_unfinished_work()
    {
        var (layla, patient, presented) = await PresentedPlan("PlanProgress");
        var plan = await Api.Body(await layla.Post($"/api/doctor/plans/{presented.Id()}/decision", Accept(presented)));
        var chosen = plan.GetProperty("options")[0].GetProperty("items");
        var otherOption = plan.GetProperty("options")[1].GetProperty("items")[0].Id();
        var rct = chosen[0].Id();

        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        await flow.HandOff(appt);
        var visitId = (await Api.Body(await layla.Post("/api/visits", new { appointmentId = appt.Id() }))).Id("visitId");
        var v = await layla.Json($"/api/visits/{visitId}");
        Assert.Equal(2, v.GetProperty("openPlanItems").GetArrayLength());
        var version = Version(v);

        async Task<HttpResponseMessage> Save(object step) => await layla.Put($"/api/visits/{visitId}/draft", new { version, draft = Flow.Draft([step]) });
        Assert.Equal(HttpStatusCode.BadRequest, (await Save(new { procedure = "Root canal evaluation", tooth = 36, status = "Planned", shared = false, planItemId = rct })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Save(new { procedure = "Simple extraction", tooth = 36, status = "Completed", shared = false, planItemId = otherOption })).StatusCode);
        // The server takes procedure and tooth from the plan item.
        var ok = await Save(new { procedure = "Something else", tooth = 11, status = "Completed", shared = true, planItemId = rct });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        version = (await Api.Body(ok)).GetProperty("version").GetUInt32();
        var step = (await layla.Json($"/api/visits/{visitId}")).GetProperty("draft").GetProperty("plan")[0];
        Assert.Equal("Root canal evaluation", step.Str("procedure"));
        Assert.Equal("36", step.Str("tooth"));

        var inVisit = await layla.Json($"/api/doctor/plans/{plan.Id()}");
        Assert.Equal("inVisit", inVisit.GetProperty("options")[0].GetProperty("items")[0].GetProperty("progress").Str("state"));
        Assert.Equal(HttpStatusCode.OK, (await layla.Post($"/api/visits/{visitId}/sign", new { version, confirmed = true })).StatusCode);

        var after = await layla.Json($"/api/doctor/plans/{plan.Id()}");
        var done = after.GetProperty("options")[0].GetProperty("items")[0].GetProperty("progress");
        Assert.Equal("done", done.Str("state"));
        Assert.Equal(visitId, done.Id("visitId"));
        Assert.Equal(1, after.GetProperty("progress").GetProperty("done").GetInt32());

        // A second visit cannot carry out the same item again, and sees only the remaining one.
        var appt2 = await flow.Book(patient, Flow.LaylaName, 1);
        await flow.HandOff(appt2);
        var visit2 = (await Api.Body(await layla.Post("/api/visits", new { appointmentId = appt2.Id() }))).Id("visitId");
        var v2 = await layla.Json($"/api/visits/{visit2}");
        Assert.Equal(chosen[1].Id(), v2.GetProperty("openPlanItems").Items().Single().Id());
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Put($"/api/visits/{visit2}/draft", new { version = Version(v2), draft = Flow.Draft([new { procedure = "x", tooth = 36, status = "Completed", shared = false, planItemId = rct }]) })).StatusCode);
        var linked = await layla.Put($"/api/visits/{visit2}/draft", new { version = Version(v2), draft = Flow.Draft([new { procedure = "x", tooth = 36, status = "Completed", shared = false, planItemId = chosen[1].Id() }]) });
        Assert.Equal(HttpStatusCode.OK, linked.StatusCode);

        // Revising the accepted plan carries over only the unfinished item; the draft visit's link is then stale and signing says so.
        var revised = await layla.Post($"/api/doctor/plans/{plan.Id()}/revise", new { version = Version(after) });
        Assert.Equal(HttpStatusCode.Created, revised.StatusCode);
        var next = await Api.Body(revised);
        Assert.Equal("Draft", next.Str("status"));
        Assert.Equal(plan.Id(), next.Id("revisesPlanId"));
        Assert.Equal("Crown planning", next.GetProperty("options").Items().Single().GetProperty("items").Items().Single().Str("procedure"));
        var old = await layla.Json($"/api/doctor/plans/{plan.Id()}");
        Assert.Equal("Superseded", old.Str("status"));
        Assert.Equal(next.Id(), old.Id("revisedBy"));
        Assert.Equal("verified", old.GetProperty("consent").Str("integrity"));
        var signStale = await layla.Post($"/api/visits/{visit2}/sign", new { version = (await Api.Body(linked)).GetProperty("version").GetUInt32(), confirmed = true });
        Assert.Equal(HttpStatusCode.Conflict, signStale.StatusCode);
        Assert.Contains("revised", await signStale.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task The_portal_shows_a_plan_only_once_it_is_presented_and_never_drafts_or_withdrawn_plans()
    {
        var maya = await f.Patient(Demo.MayaEmail);
        var mayaId = (await maya.Json("/api/portal/me")).GetProperty("links").Items().Single().GetProperty("patientId").GetGuid();
        var layla = await f.Doctor();
        var title = $"Gum care {Guid.NewGuid().ToString()[..6]}";
        var plan = await Api.Body(await layla.Post($"/api/doctor/patients/{mayaId}/plans", new { title }));
        plan = await Api.Body(await layla.Put($"/api/doctor/plans/{plan.Id()}", new { version = Version(plan), title, notes = "Synthetic.", options = new[] { new { title = "Scaling", recommended = true, items = new[] { Item("Cleaning / scaling", null, 2) } } } }));

        async Task<string> Care() => await (await maya.Get($"/api/portal/care?patientId={mayaId}")).Content.ReadAsStringAsync();
        Assert.DoesNotContain(title, await Care());
        plan = await Api.Body(await layla.Post($"/api/doctor/plans/{plan.Id()}/present", new { version = Version(plan) }));
        var care = await Care();
        Assert.Contains(title, care);
        Assert.Contains("Disease control", care);
        Assert.DoesNotContain("contentHash", care);
        Assert.Equal(HttpStatusCode.NoContent, (await layla.Post($"/api/doctor/plans/{plan.Id()}/withdraw", new { version = Version(plan) })).StatusCode);
        Assert.DoesNotContain(title, await Care());
    }

    [Fact]
    public async Task Only_one_of_two_simultaneous_decisions_is_recorded_and_withdrawing_keeps_presented_plans()
    {
        var (layla, patient, presented) = await PresentedPlan("PlanRace");
        var omar = await f.Staff(Demo.Omar);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Post($"/api/doctor/plans/{presented.Id()}/decision", Accept(presented))).StatusCode);

        var results = await Task.WhenAll(layla.Post($"/api/doctor/plans/{presented.Id()}/decision", Accept(presented, 0)), layla.Post($"/api/doctor/plans/{presented.Id()}/decision", Accept(presented, 1)));
        Assert.Single(results, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Single(results, r => r.StatusCode == HttpStatusCode.Conflict);
        using (var scope = f.Services.CreateScope())
            Assert.Equal(1, await scope.ServiceProvider.GetRequiredService<ClinicDbContext>().TreatmentConsents.CountAsync(c => c.PlanId == presented.Id()));

        // A draft that was never shown is deleted; a presented one is kept as Withdrawn.
        var draft = await Api.Body(await layla.Post($"/api/doctor/patients/{patient}/plans", new { title = "Second opinion" }));
        Assert.Equal(HttpStatusCode.NoContent, (await layla.Post($"/api/doctor/plans/{draft.Id()}/withdraw", new { version = Version(draft) })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await layla.Get($"/api/doctor/plans/{draft.Id()}")).StatusCode);

        var (_, patient2, shown) = await PresentedPlan("PlanWithdraw");
        Assert.Equal(HttpStatusCode.NoContent, (await layla.Post($"/api/doctor/plans/{shown.Id()}/withdraw", new { version = Version(shown) })).StatusCode);
        var list = (await layla.Json($"/api/doctor/patients/{patient2}/plans")).Items().ToList();
        Assert.Equal("Withdrawn", list.Single().Str("status"));
        Assert.Contains((await layla.Json($"/api/doctor/patients/{patient2}/timeline")).GetProperty("events").Items(), e => e.Str("title") == "Treatment plan withdrawn: Lower left molar");
    }

    static object Withdrawal(uint version, string method = "By phone", string? signature = null, bool explained = true, string reason = "Family is moving abroad.") => new
    {
        version, signerName = "Synthetic Signer", signerRelationship = "Patient", method, reason, consequencesExplained = explained, signature,
    };

    [Fact]
    public async Task Withdrawing_consent_stops_remaining_items_keeps_done_work_and_allows_a_fresh_revision()
    {
        var (layla, patient, presented) = await PresentedPlan("PlanConsentOff");
        var url = $"/api/doctor/plans/{presented.Id()}";
        // Only an accepted plan can have its consent withdrawn.
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Post($"{url}/withdraw-consent", Withdrawal(Version(presented)))).StatusCode);
        var plan = await Api.Body(await layla.Post($"{url}/decision", Accept(presented)));
        var items = plan.GetProperty("options")[0].GetProperty("items");

        // Item 1 is carried out and signed.
        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        await flow.HandOff(appt);
        var visit1 = (await Api.Body(await layla.Post("/api/visits", new { appointmentId = appt.Id() }))).Id("visitId");
        var v1 = await layla.Json($"/api/visits/{visit1}");
        var saved1 = await layla.Put($"/api/visits/{visit1}/draft", new { version = Version(v1), draft = Flow.Draft([new { procedure = "x", tooth = 36, status = "Completed", shared = false, planItemId = items[0].Id() }]) });
        Assert.Equal(HttpStatusCode.OK, (await layla.Post($"/api/visits/{visit1}/sign", new { version = (await Api.Body(saved1)).GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);

        // A second visit draft links item 2, then the patient withdraws consent.
        var appt2 = await flow.Book(patient, Flow.LaylaName, 1);
        await flow.HandOff(appt2);
        var visit2 = (await Api.Body(await layla.Post("/api/visits", new { appointmentId = appt2.Id() }))).Id("visitId");
        var v2 = await layla.Json($"/api/visits/{visit2}");
        var linked = await layla.Put($"/api/visits/{visit2}/draft", new { version = Version(v2), draft = Flow.Draft([new { procedure = "x", tooth = 36, status = "Completed", shared = false, planItemId = items[1].Id() }]) });
        Assert.Equal(HttpStatusCode.OK, linked.StatusCode);

        var current = await layla.Json(url);
        var v = Version(current);
        // Validation: the consequences must be explained, a reason given, and a signature only when received in person.
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post($"{url}/withdraw-consent", Withdrawal(v, explained: false))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post($"{url}/withdraw-consent", Withdrawal(v, reason: "no"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post($"{url}/withdraw-consent", Withdrawal(v, method: "In person"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post($"{url}/withdraw-consent", Withdrawal(v, method: "By phone", signature: Signature))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post($"{url}/withdraw-consent", Withdrawal(v, method: "By pigeon"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Post($"{url}/withdraw-consent", Withdrawal(v))).StatusCode);

        var withdrawn = await layla.Post($"{url}/withdraw-consent", Withdrawal(v, method: "In person", signature: Signature));
        Assert.Equal(HttpStatusCode.OK, withdrawn.StatusCode);
        var after = await Api.Body(withdrawn);
        Assert.Equal("ConsentWithdrawn", after.Str("status"));
        var w = after.GetProperty("withdrawal");
        Assert.Equal(1, w.GetProperty("itemsDone").GetInt32());
        Assert.Equal(1, w.GetProperty("itemsNotDone").GetInt32());
        Assert.Equal("verified", w.Str("integrity"));
        Assert.Equal("verified", after.GetProperty("consent").Str("integrity"));
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Post($"{url}/withdraw-consent", Withdrawal(Version(after)))).StatusCode);

        // The withdrawal record and the plan's decision are protected by the database.
        Assert.StartsWith("immutable:", await Raw($"UPDATE clinic.\"TreatmentConsentWithdrawals\" SET \"Reason\" = 'tampered' WHERE \"PlanId\" = '{presented.Id()}'"));
        Assert.StartsWith("immutable:", await Raw($"DELETE FROM clinic.\"TreatmentConsentWithdrawals\" WHERE \"PlanId\" = '{presented.Id()}'"));
        Assert.StartsWith("immutable:", await Raw($"UPDATE clinic.\"TreatmentPlans\" SET \"Status\" = 'Accepted' WHERE \"Id\" = '{presented.Id()}'"));

        // Remaining items no longer appear in visits, and the stale draft cannot be signed until it is updated.
        Assert.Equal(0, (await layla.Json($"/api/visits/{visit2}")).GetProperty("openPlanItems").GetArrayLength());
        var sign = await layla.Post($"/api/visits/{visit2}/sign", new { version = (await Api.Body(linked)).GetProperty("version").GetUInt32(), confirmed = true });
        Assert.Equal(HttpStatusCode.Conflict, sign.StatusCode);
        Assert.Contains("consent withdrawn", await sign.Content.ReadAsStringAsync());
        // Work done before the withdrawal stays on record.
        Assert.Equal("done", after.GetProperty("options")[0].GetProperty("items")[0].GetProperty("progress").Str("state"));

        // Timeline, audit and patient portal all show it.
        Assert.Contains((await layla.Json($"/api/doctor/patients/{patient}/timeline")).GetProperty("events").Items(), e => e.Str("title") == "Consent withdrawn: Lower left molar");
        var audit = await layla.Json("/api/audit?action=TreatmentConsentWithdrawn&take=20");
        Assert.Contains(audit.GetProperty("items").Items(), i => i.Str("entityId") == presented.Id().ToString());

        // If the patient later agrees to new care, a revision carries over only the unfinished item.
        var revised = await layla.Post($"{url}/revise", new { version = Version(after) });
        Assert.Equal(HttpStatusCode.Created, revised.StatusCode);
        var next = await Api.Body(revised);
        Assert.Equal("Crown planning", next.GetProperty("options").Items().Single().GetProperty("items").Items().Single().Str("procedure"));
        var old = await layla.Json(url);
        Assert.Equal("Superseded", old.Str("status"));
        Assert.Equal("verified", old.GetProperty("withdrawal").Str("integrity"));
    }
}
