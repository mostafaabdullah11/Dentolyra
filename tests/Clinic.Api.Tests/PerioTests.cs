using System.Net;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Phase 3c — six-site periodontal chart: summary, validation and cleaning (pure).</summary>
public sealed class PerioModelTests
{
    static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    static string RepoFile(string relative)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "DentalClinic.slnx"))) dir = dir.Parent;
        return Path.Combine(dir?.FullName ?? throw new InvalidOperationException("Repository root not found."), relative);
    }

    public static IEnumerable<object[]> Cases()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(RepoFile("tests/fixtures/perio-summary.json")));
        return doc.RootElement.GetProperty("cases").EnumerateArray().Select(c => new object[] { c.GetProperty("name").GetString()!, c.GetRawText() }).ToList();
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void Summary_matches_the_shared_fixture(string name, string json)
    {
        using var doc = JsonDocument.Parse(json);
        var chart = doc.RootElement.GetProperty("chart").Deserialize<PerioChart>(Web)!;
        var expected = doc.RootElement.GetProperty("summary").Deserialize<PerioSummary>(Web)!;
        var summary = Perio.Summarize(chart);
        Assert.True(expected == summary, $"{name}: expected {expected}, got {summary}");
        Assert.Equal(doc.RootElement.GetProperty("line").GetString(), Perio.SummaryLine(summary));
    }

    static PerioTooth Tooth(int tooth, int?[]? pd = null, int?[]? rec = null, int? mobility = null, int?[]? furcation = null) => new()
    {
        Tooth = tooth, Pd = pd ?? new int?[6], Recession = rec ?? new int?[6], Mobility = mobility, Furcation = furcation ?? [],
    };

    [Theory]
    [InlineData(19, "not a valid FDI")]
    [InlineData(46, "probing depth must be between 0 and 15")]
    public void Invalid_teeth_and_depths_are_explained(int tooth, string message)
    {
        var errors = Perio.Validate(new PerioChart { Teeth = [Tooth(tooth, pd: [3, 3, 16, null, null, null])] });
        Assert.Contains(errors, e => e.Contains(message));
    }

    [Fact]
    public void Validation_covers_sites_recession_mobility_furcation_duplicates_and_note()
    {
        Assert.Empty(Perio.Validate(new PerioChart { Teeth = [Tooth(16, pd: [3, 2, 3, 4, 3, 5], rec: [1, 0, -2, null, 2, 0], mobility: 1, furcation: [1, null, 2]), Tooth(55, pd: [2, 2, 2, 2, 2, 2])] }));
        Assert.Contains(Perio.Validate(new PerioChart { Teeth = [new PerioTooth { Tooth = 46, Pd = new int?[5] }] }), e => e.Contains("six sites"));
        Assert.Contains(Perio.Validate(new PerioChart { Teeth = [Tooth(46, rec: [-11, null, null, null, null, null])] }), e => e.Contains("recession"));
        Assert.Contains(Perio.Validate(new PerioChart { Teeth = [Tooth(46, mobility: 4)] }), e => e.Contains("mobility"));
        Assert.Contains(Perio.Validate(new PerioChart { Teeth = [Tooth(46, furcation: [1, 1, 1])] }), e => e.Contains("2 furcation entrances"));
        Assert.Contains(Perio.Validate(new PerioChart { Teeth = [Tooth(11, furcation: [1])] }), e => e.Contains("no furcation"));
        Assert.Contains(Perio.Validate(new PerioChart { Teeth = [Tooth(36, furcation: [4, 0])] }), e => e.Contains("graded 0–3"));
        Assert.Contains(Perio.Validate(new PerioChart { Teeth = [Tooth(36), Tooth(36)] }), e => e.Contains("twice"));
        Assert.Contains(Perio.Validate(new PerioChart { Note = new string('x', 501) }), e => e.Contains("500 characters"));
    }

    [Fact]
    public void Furcation_entrances_follow_tooth_anatomy()
    {
        Assert.Equal(["B", "MP", "DP"], Perio.FurcationSites(17));
        Assert.Equal(["B", "L"], Perio.FurcationSites(36));
        Assert.Equal(["M", "D"], Perio.FurcationSites(24));
        Assert.Empty(Perio.FurcationSites(34));
        Assert.Empty(Perio.FurcationSites(13));
        Assert.Empty(Perio.FurcationSites(75)); // primary molars: not recorded
    }

    [Fact]
    public void Cleaning_drops_empty_teeth_sorts_in_chart_order_and_clears_an_empty_chart()
    {
        var clean = Perio.Clean(new PerioChart
        {
            Note = "  Recall in 3 months.  ",
            Teeth = [Tooth(31, pd: [2, null, null, null, null, null]), Tooth(11), Tooth(18, mobility: 0), Tooth(46, furcation: [null, null])],
        })!;
        Assert.Equal([18, 31], clean.Teeth.Select(t => t.Tooth));
        Assert.Equal("Recall in 3 months.", clean.Note);
        Assert.Null(Perio.Clean(new PerioChart { Teeth = [Tooth(11)], Note = " " }));
    }
}

[Collection("db")]
public sealed class PerioTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    /// <summary>A visit draft with a periodontal chart (other parts as the shared test draft).</summary>
    static object DraftWithPerio(object? perio) => new
    {
        historyReviewed = true, complaints = new[] { "Bleeding gums" }, category = "Gingivitis", severity = "Moderate", tooth = (int?)null,
        findings = Array.Empty<string>(), notes = "", toothFindings = Array.Empty<object>(), plan = Array.Empty<object>(),
        prescriptions = Array.Empty<object>(), referrals = Array.Empty<object>(), perio,
    };

    static object Chart(int pd46, bool bleeding) => new
    {
        note = "Probed with a WHO probe.",
        teeth = new object[]
        {
            new { tooth = 46, pd = new int?[] { pd46, 4, 5, 4, 3, 6 }, recession = new int?[] { 1, 0, 1, null, null, 0 }, bleeding = new[] { bleeding, false, true, false, false, true },
                  suppuration = new bool[6], plaque = new[] { true, false, false, false, false, false }, mobility = 1, furcation = new int?[] { 1, null } },
            new { tooth = 11, pd = new int?[] { 2, 1, 2, 2, 1, 2 }, recession = (int?[]?)null, bleeding = (bool[]?)null, suppuration = (bool[]?)null, plaque = (bool[]?)null, mobility = (int?)null, furcation = (int?[]?)null },
            new { tooth = 21 }, // nothing recorded: dropped
        },
    };

    [Fact]
    public async Task Perio_chart_is_saved_validated_signed_frozen_and_compared_with_the_next_visit()
    {
        var patient = await flow.NewPatient("Perio");
        var doctor = await f.Doctor();
        await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None" });

        // Visit 1: a full chart is saved (empty teeth dropped, missing arrays mean "not recorded") and signed.
        var first = await flow.Visit(doctor, await flow.Book(patient, Flow.LaylaName, 1), DraftWithPerio(Chart(pd46: 6, bleeding: true)));
        var signed = await doctor.Json($"/api/visits/{first}");
        var perio = signed.GetProperty("draft").GetProperty("perio");
        Assert.Equal([11, 46], perio.GetProperty("teeth").Items().Select(t => t.GetProperty("tooth").GetInt32()));
        Assert.Equal("Probed with a WHO probe.", perio.Str("note"));
        var t11 = perio.GetProperty("teeth")[0]; // chart order: upper teeth first
        Assert.Equal(JsonValueKind.Null, t11.GetProperty("recession")[0].ValueKind);
        Assert.False(t11.GetProperty("bleeding")[0].GetBoolean());
        Assert.Equal(JsonValueKind.Null, signed.GetProperty("previousPerio").ValueKind);

        // Visit 2 (draft): invalid charts are refused with the tooth named; the previous signed chart is offered for comparison.
        var second = await flow.Visit(doctor, await flow.Book(patient, Flow.LaylaName, 2), DraftWithPerio(null), sign: false);
        foreach (var bad in new object[]
        {
            new { teeth = new object[] { new { tooth = 46, pd = new int?[] { 20, null, null, null, null, null } } } },
            new { teeth = new object[] { new { tooth = 46, pd = new int?[] { 3, 3 } } } },
            new { teeth = new object[] { new { tooth = 13, furcation = new int?[] { 1 } } } },
            new { teeth = new object[] { new { tooth = 46, mobility = 5 } } },
        })
        {
            var v = await doctor.Json($"/api/visits/{second}");
            var res = await doctor.Put($"/api/visits/{second}/draft", new { version = v.GetProperty("version").GetUInt32(), draft = DraftWithPerio(bad) });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Contains("Tooth", await res.Content.ReadAsStringAsync());
        }
        var draft = await doctor.Json($"/api/visits/{second}");
        var previous = draft.GetProperty("previousPerio");
        Assert.Equal(first, previous.Id("visitId"));
        Assert.Equal(Flow.LaylaName, previous.Str("doctorName"));
        Assert.Equal(6, previous.GetProperty("summary").GetProperty("maxPd").GetInt32());
        Assert.Equal(JsonValueKind.Null, draft.GetProperty("draft").GetProperty("perio").ValueKind);

        // Leaving the chart out keeps it; an empty chart clears it.
        Assert.True((await doctor.Put($"/api/visits/{second}/draft", new { version = draft.GetProperty("version").GetUInt32(), draft = DraftWithPerio(Chart(pd46: 4, bleeding: false)) })).IsSuccessStatusCode);
        var withChart = await doctor.Json($"/api/visits/{second}");
        Assert.True((await doctor.Put($"/api/visits/{second}/draft", new { version = withChart.GetProperty("version").GetUInt32(), draft = Flow.Draft() })).IsSuccessStatusCode);
        var kept = await doctor.Json($"/api/visits/{second}");
        Assert.Equal(2, kept.GetProperty("draft").GetProperty("perio").GetProperty("teeth").GetArrayLength());
        Assert.True((await doctor.Put($"/api/visits/{second}/draft", new { version = kept.GetProperty("version").GetUInt32(), draft = DraftWithPerio(new { teeth = Array.Empty<object>(), note = "" }) })).IsSuccessStatusCode);
        var cleared = await doctor.Json($"/api/visits/{second}");
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("draft").GetProperty("perio").ValueKind);

        // Sign visit 2 with a better chart; the patient's exams come newest first with summaries.
        Assert.True((await doctor.Put($"/api/visits/{second}/draft", new { version = cleared.GetProperty("version").GetUInt32(), draft = DraftWithPerio(Chart(pd46: 4, bleeding: false)) })).IsSuccessStatusCode);
        var ready = await doctor.Json($"/api/visits/{second}");
        Assert.Equal(HttpStatusCode.OK, (await doctor.Post($"/api/visits/{second}/sign", new { version = ready.GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);
        var exams = (await doctor.Json($"/api/doctor/patients/{patient}/perio")).GetProperty("exams").Items().ToList();
        Assert.Equal([second, first], exams.Select(e => e.Id("visitId")));
        Assert.Equal(17, exams[0].GetProperty("summary").GetProperty("bleedingPercent").GetInt32()); // 2 of 12 probed sites
        Assert.Equal(25, exams[1].GetProperty("summary").GetProperty("bleedingPercent").GetInt32()); // 3 of 12
        // A signed visit compares with the chart signed before it, not a later one.
        Assert.Equal(first, (await doctor.Json($"/api/visits/{second}")).GetProperty("previousPerio").Id("visitId"));
        Assert.Equal(JsonValueKind.Null, (await doctor.Json($"/api/visits/{first}")).GetProperty("previousPerio").ValueKind);

        // The timeline names the chart in plain figures.
        var timeline = await doctor.Json($"/api/doctor/patients/{patient}/timeline");
        Assert.Contains("Periodontal chart: 2 teeth, 12 sites probed; bleeding on probing 25%", timeline.GetRawText());

        // The signed chart is frozen in the database.
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync("""UPDATE clinic."Visits" SET "Perio" = NULL WHERE "Id" = {0}""", first));
        Assert.Contains("immutable", ex.Message);
        Assert.True(await db.Audit.AnyAsync(a => a.Action == "PatientPerioViewed" && a.EntityId == patient.ToString()));
    }

    [Fact]
    public async Task Seeded_patient_has_two_valid_perio_exams_with_pseudo_pockets_in_the_later_one()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var maya = await db.Patients.AsNoTracking().FirstAsync(p => p.Code == "P-1001");
        var doctor = await f.Doctor();
        var exams = (await doctor.Json($"/api/doctor/patients/{maya.Id}/perio")).GetProperty("exams").Items().ToList();
        Assert.True(exams.Count >= 2);
        var (later, earlier) = (exams[^2], exams[^1]); // the two seeded exams are the oldest
        foreach (var exam in new[] { later, earlier })
        {
            var chart = exam.GetProperty("chart").Deserialize<PerioChart>(new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
            Assert.Empty(Perio.Validate(chart));
            Assert.Equal(31, chart.Teeth.Count); // all adult teeth except the missing 28
            Assert.DoesNotContain(chart.Teeth, t => t.Tooth == 28);
        }
        var (s1, s2) = (earlier.GetProperty("summary"), later.GetProperty("summary"));
        Assert.Equal(0, s1.GetProperty("pd4Plus").GetInt32());
        Assert.True(s2.GetProperty("pd4Plus").GetInt32() > 10);
        Assert.True(s2.GetProperty("bleedingPercent").GetInt32() > s1.GetProperty("bleedingPercent").GetInt32() + 20);
        // Swelling, not attachment loss: the deepest interdental CAL is the same in both exams.
        Assert.Equal(s1.GetProperty("maxInterdentalCal").GetInt32(), s2.GetProperty("maxInterdentalCal").GetInt32());
    }

    [Fact]
    public async Task Perio_history_requires_a_care_relationship()
    {
        var patient = await flow.NewPatient("PerioAccess");
        var omar = await f.Staff(Demo.Omar);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{patient}/perio")).StatusCode);
        var reception = await f.Reception();
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get($"/api/doctor/patients/{patient}/perio")).StatusCode);
    }
}
