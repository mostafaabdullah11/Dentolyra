using System.Net;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Clinic.Api.Tests;

[Collection("db")]
public sealed class DocumentTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    static object RxDraft() => new
    {
        historyReviewed = true, complaints = new[] { "Tooth pain" }, category = "Dental caries", severity = "Moderate", tooth = 36,
        findings = Array.Empty<string>(), notes = "Synthetic.", toothFindings = Array.Empty<object>(), plan = Array.Empty<object>(),
        prescriptions = new[] { new { medication = "Paracetamol 500 mg", instructions = "1 tablet every 6 hours when needed", shared = true } },
        referrals = Array.Empty<object>(),
    };

    async Task<(Api Layla, Guid Visit)> SignedVisit(object draft, string prefix)
    {
        var layla = await f.Doctor();
        var patient = await flow.NewPatient(prefix);
        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        Assert.Equal(HttpStatusCode.OK, (await layla.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None" })).StatusCode);
        return (layla, await flow.Visit(layla, appt, draft));
    }

    [Fact]
    public async Task A_printed_prescription_gets_a_stable_code_that_anyone_can_verify_without_seeing_the_patient()
    {
        var (layla, visit) = await SignedVisit(RxDraft(), "Print Rx");
        var first = await layla.Post("/api/documents/issue", new { kind = "prescription", entityId = visit });
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var doc = await Api.Body(first);
        var code = doc.Str("code");
        Assert.Matches("^[A-HJKMNP-TV-Z2-9]{12}$", code);
        // Printing the same content again reuses the code.
        Assert.Equal(code, (await Api.Body(await layla.Post("/api/documents/issue", new { kind = "prescription", entityId = visit }))).Str("code"));

        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Post("/api/documents/issue", new { kind = "prescription", entityId = visit })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Post("/api/documents/issue", new { kind = "prescription", entityId = visit })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await layla.Post("/api/documents/issue", new { kind = "letter", entityId = visit })).StatusCode);

        var anonymous = f.Client();
        var res = await anonymous.Get($"/api/public/verify/{code.ToLowerInvariant()[..4]}-{code[4..8]}-{code[8..]}");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var check = await Api.Body(res);
        Assert.Equal("valid", check.Str("status"));
        Assert.Equal("1 medicine(s)", check.GetProperty("facts")[0].GetString());
        Assert.Equal(Flow.LaylaName, check.Str("doctor"));
        var raw = await res.Content.ReadAsStringAsync();
        Assert.DoesNotContain("Print Rx", raw);           // no name
        Assert.DoesNotContain("P. R.", raw);              // not even initials
        Assert.DoesNotContain("1992", raw);               // no birth year
        Assert.DoesNotContain("Paracetamol", raw);        // no medicine names
        Assert.DoesNotContain("every 6 hours", raw);      // no instructions
        Assert.False(check.TryGetProperty("patient", out _));

        // Details read from the paper can be confirmed, never revealed.
        var fullName = (await layla.Json($"/api/visits/{visit}")).GetProperty("patient").Str("fullName");
        async Task<bool> Confirm(string field, string value)
        {
            var r = await anonymous.Post($"/api/public/verify/{code}/confirm", new { field, value });
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            var b = await Api.Body(r);
            Assert.False(b.GetProperty("againstCurrentRecord").GetBoolean());
            return b.GetProperty("match").GetBoolean();
        }
        Assert.True(await Confirm("patient", fullName.ToUpperInvariant()));       // case and spacing do not matter
        Assert.False(await Confirm("patient", "Someone Else"));
        Assert.True(await Confirm("birthDate", "1992-03-04"));
        Assert.False(await Confirm("birthDate", "1992-03-05"));
        Assert.True(await Confirm("medicine", "paracetamol 500mg"));
        Assert.True(await Confirm("medicine", "Paracetamol"));                    // the name without the strength
        Assert.False(await Confirm("medicine", "Amoxicillin"));
        Assert.False(await Confirm("medicine", "Para"));                          // partial words do not count
        Assert.Equal(HttpStatusCode.BadRequest, (await anonymous.Post($"/api/public/verify/{code}/confirm", new { field = "phone", value = "0100" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await anonymous.Post("/api/public/verify/AAAAAAAAAAAA/confirm", new { field = "patient", value = "abc" })).StatusCode);
        // 8 checks so far; 2 more are allowed this hour, then guessing is stopped.
        Assert.False(await Confirm("patient", "Guess One"));
        Assert.False(await Confirm("patient", "Guess Two"));
        Assert.Equal((HttpStatusCode)429, (await anonymous.Post($"/api/public/verify/{code}/confirm", new { field = "patient", value = "Guess Three" })).StatusCode);

        Assert.Equal(HttpStatusCode.NotFound, (await anonymous.Get("/api/public/verify/AAAAAAAAAAAA")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await anonymous.Get("/api/public/verify/short")).StatusCode);

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var ex = await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync($"UPDATE clinic.\"IssuedDocuments\" SET \"ContentHash\" = 'x' WHERE \"Code\" = '{code}'"));
        Assert.StartsWith("immutable:", ex.MessageText);
        Assert.True(await db.Audit.AnyAsync(a => a.Action == "DocumentPrinted" && a.Detail == code));
        Assert.False(await db.Audit.AnyAsync(a => a.Action == "DocumentDetailChecked" && a.Detail!.Contains("Guess"))); // typed values are never stored
    }

    [Fact]
    public async Task A_summary_printed_before_an_amendment_is_reported_as_changed_and_drafts_cannot_be_printed()
    {
        var (layla, visit) = await SignedVisit(Flow.Draft(), "Print Summary");
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Post("/api/documents/issue", new { kind = "prescription", entityId = visit })).StatusCode); // no prescription
        var code = (await Api.Body(await layla.Post("/api/documents/issue", new { kind = "visit-summary", entityId = visit }))).Str("code");
        var anonymous = f.Client();
        var summaryCheck = await anonymous.Get($"/api/public/verify/{code}");
        Assert.Equal("valid", (await Api.Body(summaryCheck)).Str("status"));
        Assert.DoesNotContain("Dental caries", await summaryCheck.Content.ReadAsStringAsync()); // no diagnosis in public

        Assert.Equal(HttpStatusCode.Created, (await layla.Post($"/api/visits/{visit}/amendments", new { reason = "Late entry", text = "Synthetic amendment." })).StatusCode);
        Assert.Equal("changed", (await anonymous.Json($"/api/public/verify/{code}")).Str("status"));
        var reissued = (await Api.Body(await layla.Post("/api/documents/issue", new { kind = "visit-summary", entityId = visit }))).Str("code");
        Assert.NotEqual(code, reissued);
        Assert.Equal("valid", (await anonymous.Json($"/api/public/verify/{reissued}")).Str("status"));

        var patient = await flow.NewPatient("Print Draft");
        var appt = await flow.Book(patient, Flow.LaylaName, 1);
        var draft = await flow.Visit(layla, appt, RxDraft(), sign: false);
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Post("/api/documents/issue", new { kind = "prescription", entityId = draft })).StatusCode);
    }

    [Fact]
    public async Task A_printed_plan_becomes_changed_once_it_is_revised()
    {
        var layla = await f.Doctor();
        var patient = await flow.NewPatient("Print Plan");
        await flow.Book(patient, Flow.LaylaName, 1);
        var plan = await Api.Body(await layla.Post($"/api/doctor/patients/{patient}/plans", new { title = "Upper incisors" }));
        Assert.Equal(HttpStatusCode.Conflict, (await layla.Post("/api/documents/issue", new { kind = "plan", entityId = plan.Id() })).StatusCode); // drafts are not printed
        plan = await Api.Body(await layla.Put($"/api/doctor/plans/{plan.Id()}", new
        {
            version = plan.GetProperty("version").GetUInt32(), title = "Upper incisors",
            options = new[] { new { title = "Composite", recommended = true, items = new[] { new { phase = 3, priority = "Routine", procedure = "Composite restoration", tooth = 11, estimatedVisits = 1 } } } },
        }));
        plan = await Api.Body(await layla.Post($"/api/doctor/plans/{plan.Id()}/present", new { version = plan.GetProperty("version").GetUInt32() }));
        var code = (await Api.Body(await layla.Post("/api/documents/issue", new { kind = "plan", entityId = plan.Id() }))).Str("code");
        var anonymous = f.Client();
        var check = await anonymous.Json($"/api/public/verify/{code}");
        Assert.Equal("valid", check.Str("status"));
        Assert.Equal("Treatment plan", check.Str("title"));
        Assert.DoesNotContain("Upper incisors", check.GetRawText()); // free-text title stays private

        Assert.Equal(HttpStatusCode.Created, (await layla.Post($"/api/doctor/plans/{plan.Id()}/revise", new { version = plan.GetProperty("version").GetUInt32() })).StatusCode);
        Assert.Equal("changed", (await anonymous.Json($"/api/public/verify/{code}")).Str("status"));
    }
}
