using System.Net;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Phase 3 — the unified chart model: vocabulary, validation and replay (pure).</summary>
public sealed class ChartModelTests
{
    static string RepoFile(string relative)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "DentalClinic.slnx"))) dir = dir.Parent;
        return Path.Combine(dir?.FullName ?? throw new InvalidOperationException("Repository root not found."), relative);
    }

    public static IEnumerable<object[]> Cases()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(RepoFile("tests/fixtures/chart-replay.json")));
        return doc.RootElement.GetProperty("cases").EnumerateArray().Select(c => new object[] { c.GetProperty("name").GetString()!, c.GetRawText() }).ToList();
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void Replay_matches_the_shared_golden_fixture(string name, string json)
    {
        using var doc = JsonDocument.Parse(json);
        var c = doc.RootElement;
        var day = new DateOnly(2026, 1, 1);
        var events = c.GetProperty("events").EnumerateArray().Select((e, i) => new DentalChart.Event(
            e.GetProperty("tooth").GetInt32(), e.GetProperty("condition").GetString()!, e.GetProperty("surfaces").GetString()!, e.GetProperty("status").GetString()!,
            e.TryGetProperty("material", out var m) ? m.GetString() : null, e.TryGetProperty("label", out var l) ? l.GetString()! : e.GetProperty("condition").GetString()!,
            day.AddDays(i), Guid.Empty)).ToList();
        var state = DentalChart.Replay(events);
        var expected = c.GetProperty("expected").EnumerateObject().ToDictionary(p => int.Parse(p.Name), p => p.Value.EnumerateArray().Select(x => x.GetString()!).ToArray());
        Assert.Equal(expected.Keys.Order(), state.Keys);
        foreach (var (tooth, list) in state)
            Assert.True(expected[tooth].SequenceEqual(list.Select(a => $"{a.Condition}|{a.Surfaces}|{a.Status}|{a.Material}|{(a.Condition == "other" ? a.Label : "")}")),
                $"{name}: tooth {tooth} was {string.Join(", ", list.Select(a => $"{a.Condition}|{a.Surfaces}|{a.Status}"))}");
    }

    [Theory]
    [InlineData(46, "caries", "MO", "existing", null, null)]
    [InlineData(11, "caries", "I", "existing", null, null)] // incisal = O
    [InlineData(36, "crown", "", "planned", "Zirconia", null)]
    [InlineData(55, "sealant", "O", "completed", null, null)] // primary tooth
    [InlineData(21, "other", "", "existing", null, "Discoloration")]
    public void Valid_entries(int tooth, string code, string surfaces, string status, string? material, string? other) =>
        Assert.Null(DentalChart.Validate(tooth, code, surfaces, status, material, other));

    [Theory]
    [InlineData(19, "caries", "O", "existing", null, null, "FDI")]
    [InlineData(46, "decay", "O", "existing", null, null, "listed chart condition")]
    [InlineData(46, "caries", "", "existing", null, null, "at least one surface")]
    [InlineData(46, "crown", "O", "planned", null, null, "whole tooth")]
    [InlineData(46, "caries", "O", "planned", null, null, "cannot be planned")]
    [InlineData(46, "extraction", "", "existing", null, null, "cannot be existing")]
    [InlineData(46, "filling", "OX", "existing", null, null, "Surfaces are")]
    [InlineData(46, "filling", "O", "existing", "Gold leaf", null, "listed material")]
    [InlineData(46, "other", "", "existing", null, " ", "Describe")]
    public void Invalid_entries_are_explained(int tooth, string code, string surfaces, string status, string? material, string? other, string message) =>
        Assert.Contains(message, DentalChart.Validate(tooth, code, surfaces, status, material, other));

    [Fact]
    public void Descriptions_are_readable_and_use_incisal_for_front_teeth()
    {
        Assert.Equal("Filling (MO, Composite), done", DentalChart.Describe(46, "filling", "MO", "completed", "Composite"));
        Assert.Equal("Caries (MI)", DentalChart.Describe(11, "caries", "MO", "existing", null));
        Assert.Equal("Crown, planned", DentalChart.Describe(36, "crown", "", "planned", null));
        Assert.Equal("Discoloration (B)", DentalChart.Describe(21, "other", "B", "existing", null, "Discoloration"));
        Assert.Equal("MOD", DentalChart.NormalizeSurfaces("dom"));
        Assert.Equal("OBL", DentalChart.NormalizeSurfaces("I F P")); // incisal, facial, palatal aliases
        Assert.Null(DentalChart.NormalizeSurfaces("Q"));
    }

    [Theory]
    [InlineData("Composite restoration", "filling")]
    [InlineData("Root canal treatment", "rct")]
    [InlineData("Simple extraction", "extraction")]
    [InlineData("Implant placement", "implant")]
    [InlineData("Fissure sealant", "sealant")]
    [InlineData("Crown planning", null)]
    [InlineData("Extraction assessment", null)]
    [InlineData("Cleaning / scaling", null)]
    public void Procedures_map_to_chart_conditions(string procedure, string? condition) =>
        Assert.Equal(condition, DentalChart.ConditionForProcedure(procedure));
}

[Collection("db")]
public sealed class ChartTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    static object DraftWith(object[] chart) => new
    {
        historyReviewed = true, complaints = new[] { "Tooth pain" }, category = "Dental caries", severity = "Moderate", tooth = 46,
        findings = Array.Empty<string>(), notes = "", toothFindings = chart, plan = Array.Empty<object>(),
        prescriptions = Array.Empty<object>(), referrals = Array.Empty<object>(),
    };

    static async Task<HttpResponseMessage> Save(Api doctor, Guid visitId, object[] chart)
    {
        var v = await doctor.Json($"/api/visits/{visitId}");
        return await doctor.Put($"/api/visits/{visitId}/draft", new { version = v.GetProperty("version").GetUInt32(), draft = DraftWith(chart) });
    }

    [Fact]
    public async Task Several_conditions_per_tooth_are_saved_validated_signed_and_replayed()
    {
        var patient = await flow.NewPatient("Chart");
        var doctor = await f.Doctor();
        await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None" });

        // Visit 1: baseline chart.
        var first = await flow.Visit(doctor, await flow.Book(patient, Flow.LaylaName, 1), DraftWith(
        [
            new { tooth = 46, condition = "caries", surfaces = "mod", status = "existing", note = "" },
            new { tooth = 46, condition = "filling", surfaces = "MO", status = "planned", material = "Composite", note = "" },
            new { tooth = 36, condition = "missing", surfaces = "", status = "existing", note = "" },
            new { tooth = 11, condition = "other", surfaces = "B", status = "existing", finding = "White spot", note = "" },
        ]));
        var signed = await doctor.Json($"/api/visits/{first}");
        var entries = signed.GetProperty("draft").GetProperty("toothFindings").Items().ToList();
        Assert.Equal(4, entries.Count);
        Assert.Equal("MOD", entries[0].Str("surfaces"));
        Assert.Equal("Caries (MOD)", entries[0].Str("finding"));
        Assert.Equal("Filling (MO, Composite), planned", entries[1].Str("finding"));
        Assert.Equal("White spot (B)", entries[3].Str("finding"));
        Assert.Equal("White spot", entries[3].Str("detail"));

        // Visit 2 (draft): invalid entries are refused with the tooth named; older clients' free text still works.
        var secondAppt = await flow.Book(patient, Flow.LaylaName, 2);
        var second = await flow.Visit(doctor, secondAppt, DraftWith([]), sign: false);
        foreach (var bad in new object[]
        {
            new { tooth = 46, condition = "caries", surfaces = "", status = "existing" },
            new { tooth = 46, condition = "crown", surfaces = "O", status = "planned" },
            new { tooth = 46, condition = "caries", surfaces = "O", status = "completed" },
            new { tooth = 46, condition = "unicorn", surfaces = "", status = "existing" },
            new { tooth = 46, condition = "filling", surfaces = "O", status = "existing", material = "Gold leaf" },
        })
        {
            var res = await Save(doctor, second, [bad]);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Contains("Tooth 46", await res.Content.ReadAsStringAsync());
        }
        Assert.Equal(HttpStatusCode.OK, (await Save(doctor, second, [new { tooth = 47, finding = "Needs a closer look", note = "" }])).StatusCode);
        var legacy = (await doctor.Json($"/api/visits/{second}")).GetProperty("draft").GetProperty("toothFindings")[0];
        Assert.Equal("other", legacy.Str("condition"));
        Assert.Equal("Needs a closer look", legacy.Str("finding"));
        // Saving the returned entries again (as the web client does) keeps the wording; it is not described twice.
        Assert.Equal(HttpStatusCode.OK, (await Save(doctor, second, [new { tooth = 47, condition = "other", surfaces = "B", status = "existing", detail = "Needs a closer look", finding = "Needs a closer look", note = "" }])).StatusCode);
        var resaved = (await doctor.Json($"/api/visits/{second}")).GetProperty("draft").GetProperty("toothFindings")[0];
        Assert.Equal(HttpStatusCode.OK, (await Save(doctor, second, [resaved])).StatusCode);
        Assert.Equal("Needs a closer look (B)", (await doctor.Json($"/api/visits/{second}")).GetProperty("draft").GetProperty("toothFindings")[0].Str("finding"));

        // The draft sees the signed history as chart events; it then completes the planned filling.
        var draft = await doctor.Json($"/api/visits/{second}");
        Assert.Equal(4, draft.GetProperty("chartEvents").GetArrayLength());
        Assert.Equal(HttpStatusCode.OK, (await Save(doctor, second,
        [
            new { tooth = 46, condition = "filling", surfaces = "MO", status = "completed", material = "Composite", note = "" },
            new { tooth = 46, condition = "filling", surfaces = "MO", status = "completed", material = "Composite", note = "" }, // duplicate collapses
        ])).StatusCode);
        var v = await doctor.Json($"/api/visits/{second}");
        Assert.Equal(1, v.GetProperty("draft").GetProperty("toothFindings").GetArrayLength());
        Assert.Equal(HttpStatusCode.OK, (await doctor.Post($"/api/visits/{second}/sign", new { version = v.GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);

        // The patient chart replays both visits: the filling fulfilled the plan and covered caries on M and O.
        var chart = await doctor.Json($"/api/doctor/patients/{patient}/chart");
        Assert.Equal(5, chart.GetProperty("events").GetArrayLength());
        var teeth = chart.GetProperty("teeth").Items().ToDictionary(t => t.GetProperty("tooth").GetInt32(), t => t.GetProperty("conditions").Items().Select(c => $"{c.Str("condition")}|{c.Str("surfaces")}|{c.Str("status")}").ToArray());
        Assert.Equal(["caries|D|existing", "filling|MO|completed"], teeth[46]);
        Assert.Equal(["missing||existing"], teeth[36]);
        Assert.Equal(["other|B|existing"], teeth[11]);

        // A signed visit shows the chart history as it was when it was signed (not later visits).
        var firstAgain = await doctor.Json($"/api/visits/{first}");
        Assert.Equal(0, firstAgain.GetProperty("chartEvents").GetArrayLength());

        // Signed chart entries are immutable in the database.
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync("""UPDATE clinic."ToothFindings" SET "Status" = 'planned' WHERE "VisitId" = {0}""", first));
        Assert.Contains("immutable", ex.Message);
    }

    [Fact]
    public async Task Database_rejects_malformed_chart_rows()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var row = await db.ToothFindings.AsNoTracking().FirstAsync();
        foreach (var sql in new[]
        {
            """INSERT INTO clinic."ToothFindings" ("Id","VisitId","PatientId","Tooth","Finding","AuthorId","CreatedAt","Status") VALUES (gen_random_uuid(), {0}, {1}, 46, 'x', {2}, now(), 'maybe')""",
            """INSERT INTO clinic."ToothFindings" ("Id","VisitId","PatientId","Tooth","Finding","AuthorId","CreatedAt","Surfaces") VALUES (gen_random_uuid(), {0}, {1}, 46, 'x', {2}, now(), 'OM')""",
        })
            await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(sql, row.VisitId, row.PatientId, row.AuthorId));
    }

    [Fact]
    public async Task Chart_requires_a_care_relationship_and_shows_open_planned_work()
    {
        var patient = await flow.NewPatient("ChartAccess");
        var omar = await f.Staff(Demo.Omar);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{patient}/chart")).StatusCode);

        var doctor = await f.Doctor();
        await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None" });
        await flow.Visit(doctor, await flow.Book(patient, Flow.LaylaName, 1), Flow.Draft(plan: [new { procedure = "Root canal treatment", tooth = 36, status = "Planned", shared = false }]));
        var chart = await doctor.Json($"/api/doctor/patients/{patient}/chart");
        var work = Assert.Single(chart.GetProperty("openWork").Items());
        Assert.Equal(36, work.GetProperty("tooth").GetInt32());
        Assert.Equal("rct", work.Str("condition"));
        Assert.Equal("visit", work.Str("source"));
        // Older clients send free text only (Flow.Draft): it is kept as an "other" finding with the same text.
        Assert.Contains(chart.GetProperty("events").Items(), e => e.Str("label") == "Caries (observed)");
    }

    [Fact]
    public async Task Seeded_patient_has_a_chart_that_changes_over_time()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var maya = await db.Patients.AsNoTracking().FirstAsync(p => p.Code == "P-1001");
        var rows = await db.ToothFindings.AsNoTracking().Where(t => t.PatientId == maya.Id).ToListAsync();
        Assert.True(rows.Count >= 9);
        Assert.All(rows, r => Assert.Null(DentalChart.Validate(r.Tooth, r.Condition, r.Surfaces, r.Status, r.Material, r.Detail ?? "x")));
        Assert.Contains(rows, r => r.Condition == "crown" && r.Status == DentalChart.Planned);
    }
}
