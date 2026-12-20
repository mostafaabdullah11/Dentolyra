using System.Net;
using System.Text.Json;

namespace Clinic.Api.Tests;

[Collection("db")]
public sealed class TemplateTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    static object Content(string complaint = "Tooth pain", string? severity = "Moderate") => new
    {
        complaints = new[] { complaint }, findings = new[] { "Visible cavity" }, category = "Dental caries", severity,
        notes = "Synthetic template note.", plan = new[] { new { procedure = "Composite restoration", onVisitTooth = true, status = "Completed" } },
        prescriptions = Array.Empty<object>(), referrals = Array.Empty<string>(), softTissuesNormal = false, oralHygiene = (string?)null,
    };

    // The letter matters: six random digits after a number ("Post-extraction 36 123456") rightly look like a phone number to the check.
    static string Unique(string prefix) => $"{prefix} t{Guid.NewGuid().ToString()[..6]}";

    [Fact]
    public async Task Doctors_see_clinic_templates_and_only_their_own_personal_ones()
    {
        var layla = await f.Doctor();
        var omar = await f.Staff(Demo.Omar);
        var list = (await layla.Json("/api/templates")).Items().ToList();
        Assert.Contains(list, t => t.Str("name") == "Routine check-up" && t.Str("scope") == "clinic" && t.GetProperty("canEdit").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get("/api/templates")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Patient(Demo.MayaEmail)).Get("/api/templates")).StatusCode);

        var name = Unique("Omar sealants");
        var created = await omar.Post("/api/templates", new { name, scope = "personal", content = Content() });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var mine = await Api.Body(created);
        Assert.Equal("personal", mine.Str("scope"));

        Assert.Contains((await omar.Json("/api/templates")).Items(), t => t.Str("name") == name);
        Assert.DoesNotContain((await layla.Json("/api/templates")).Items(), t => t.Str("name") == name);
        Assert.Equal(HttpStatusCode.NotFound, (await layla.Put($"/api/templates/{mine.Id()}", new { version = mine.GetProperty("version").GetUInt32(), name, active = false })).StatusCode);

        // Only the clinical lead creates or edits clinic-wide templates.
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Post("/api/templates", new { name = Unique("Clinic"), scope = "clinic", content = Content() })).StatusCode);
        var clinic = (await omar.Json("/api/templates")).Items().First(t => t.Str("scope") == "clinic");
        Assert.False(clinic.GetProperty("canEdit").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Put($"/api/templates/{clinic.Id()}", new { version = clinic.GetProperty("version").GetUInt32(), name = clinic.Str("name"), active = false })).StatusCode);
    }

    [Fact]
    public async Task Templates_are_validated_unique_per_scope_and_edited_with_optimistic_concurrency()
    {
        var layla = await f.Doctor();
        var name = Unique("Lead template");
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post("/api/templates", new { name = "ab", scope = "clinic", content = Content() })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post("/api/templates", new { name, scope = "everyone", content = Content() })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post("/api/templates", new { name, scope = "clinic", content = Content(severity: "Extreme") })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post("/api/templates", new
        {
            name, scope = "clinic",
            content = new { complaints = Array.Empty<string>(), findings = Array.Empty<string>(), plan = Array.Empty<object>(), prescriptions = Array.Empty<object>(), referrals = Array.Empty<string>(), softTissuesNormal = false },
        })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post("/api/templates", new
        {
            name, scope = "clinic",
            content = new { complaints = new[] { "Tooth pain" }, prescriptions = new[] { new { medication = "Paracetamol", instructions = "" } }, softTissuesNormal = false },
        })).StatusCode);

        var created = await Api.Body(await layla.Post("/api/templates", new { name, scope = "clinic", content = Content() }));
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post("/api/templates", new { name = name.ToUpperInvariant(), scope = "clinic", content = Content() })).StatusCode);
        // The same name is fine in another scope.
        Assert.Equal(HttpStatusCode.Created, (await layla.Post("/api/templates", new { name, scope = "personal", content = Content() })).StatusCode);

        var version = created.GetProperty("version").GetUInt32();
        var archived = await layla.Put($"/api/templates/{created.Id()}", new { version, name, description = "Archived for review", active = false });
        Assert.Equal(HttpStatusCode.OK, archived.StatusCode);
        Assert.Equal("Dental caries", (await Api.Body(archived)).GetProperty("content").Str("category")); // content kept when omitted
        Assert.DoesNotContain((await layla.Json("/api/templates")).Items(), t => t.Id() == created.Id());
        Assert.Contains((await layla.Json("/api/templates/manage")).Items(), t => t.Id() == created.Id() && !t.GetProperty("active").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Put($"/api/templates/{created.Id()}", new { version, name, active = true })).StatusCode);

        var audit = await layla.Json("/api/audit?action=VisitTemplateChanged&take=20");
        Assert.Contains(audit.GetProperty("items").Items(), i => i.Str("entityId") == created.Id().ToString() && i.Str("detail").Contains("archived"));
    }

    [Fact]
    public async Task Applying_a_template_counts_usage_atomically_only_on_the_authors_draft()
    {
        var layla = await f.Doctor();
        var template = await Api.Body(await layla.Post("/api/templates", new { name = Unique("Usage"), scope = "personal", content = Content() }));
        var patient = await flow.NewPatient("Template");
        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        var visitId = await flow.Visit(layla, appt, Flow.Draft(), sign: false);
        var url = $"/api/visits/{visitId}/templates/{template.Id()}/applied";

        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Post(url, new { })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await layla.Post($"/api/visits/{visitId}/templates/{Guid.NewGuid()}/applied", new { })).StatusCode);

        var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => layla.Post(url, new { })));
        Assert.All(results, r => Assert.Equal(HttpStatusCode.NoContent, r.StatusCode));
        var after = (await layla.Json("/api/templates")).Items().Single(t => t.Id() == template.Id());
        Assert.Equal(8, after.GetProperty("usageCount").GetInt32());
        Assert.NotEqual(JsonValueKind.Null, after.GetProperty("lastUsedAt").ValueKind);

        var v = await layla.Json($"/api/visits/{visitId}");
        Assert.Equal(HttpStatusCode.OK, (await layla.Post($"/api/visits/{visitId}/sign", new { version = v.GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Post(url, new { })).StatusCode);
    }

    static object Privacy(string? notes = null, string? instructions = null, string? referral = null, string complaint = "Tooth pain") => new
    {
        complaints = new[] { complaint }, findings = Array.Empty<string>(), category = (string?)null, severity = (string?)null, notes,
        plan = Array.Empty<object>(),
        prescriptions = instructions is null ? Array.Empty<object>() : new object[] { new { medication = "Ibuprofen 400 mg", instructions } },
        referrals = referral is null ? Array.Empty<string>() : new[] { referral }, softTissuesNormal = false, oralHygiene = (string?)null,
    };

    [Theory]
    [InlineData("Call back on 0100 000 0101 if pain persists.", "notes", "phone or ID number")]
    [InlineData("Send results to someone@example.test.", "notes", "e-mail")]
    [InlineData("Same as P-1001.", "notes", "chart code")]
    [InlineData("Review on 14/06/2027.", "notes", "date")]
    [InlineData("Discussed with Mrs. Hassan.", "notes", "person’s name")]
    [InlineData("Maya Hassan prefers mornings.", "notes", "patient’s name")]
    public async Task Templates_refuse_free_text_that_looks_patient_specific(string notes, string field, string kind)
    {
        var layla = await f.Doctor();
        var response = await layla.Post("/api/templates", new { name = Unique("Privacy"), scope = "personal", content = Privacy(notes) });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        var errors = JsonDocument.Parse(body).RootElement.GetProperty("errors");
        Assert.Contains(kind, errors.GetProperty(field)[0].GetString());
        // The offending text is never echoed back.
        Assert.DoesNotContain(notes, body);
    }

    [Fact]
    public async Task Template_privacy_checks_every_free_text_field_but_allows_ordinary_clinical_wording()
    {
        var layla = await f.Doctor();
        async Task<JsonElement> Errors(object content, string? name = null, string? description = null)
        {
            var r = await layla.Post("/api/templates", new { name = name ?? Unique("Privacy"), description, scope = "personal", content });
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            return JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.GetProperty("errors");
        }
        Assert.True((await Errors(Privacy(instructions: "Take after meals; phone 01000000101"))).TryGetProperty("prescriptions", out _));
        Assert.True((await Errors(Privacy(referral: "Dr. Clinic, ref 2026-12-03"))).TryGetProperty("referrals", out _));
        Assert.True((await Errors(Privacy(), description: "For maya@example.test")).TryGetProperty("description", out _));
        Assert.True((await Errors(Privacy(), name: "Maya Hassan follow-up")).TryGetProperty("name", out _));

        // Doses, tooth numbers, durations and short counts are ordinary template content.
        var ok = await layla.Post("/api/templates", new
        {
            name = Unique("Post-extraction 36"), scope = "personal",
            content = Privacy(notes: "Review tooth 36 in 7–10 days. Bite on gauze 30 min.", instructions: "1 tablet every 8 hours for 3 days, maximum 1200 mg/day."),
        });
        Assert.Equal(HttpStatusCode.Created, ok.StatusCode);
        // Editing is screened too.
        var t = await Api.Body(ok);
        var edit = await layla.Put($"/api/templates/{t.Id()}", new { version = t.GetProperty("version").GetUInt32(), name = t.Str("name"), description = (string?)null, active = true, content = Privacy(notes: "Patient code P-1002") });
        Assert.Equal(HttpStatusCode.BadRequest, edit.StatusCode);
    }
}
