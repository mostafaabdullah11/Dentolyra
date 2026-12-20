using System.Text.Json;
using Clinic.Api.Endpoints;
using Clinic.Domain;

namespace Clinic.Api.Tests;

/// <summary>Phase 7: the specialty forms and their shared rules (pure).</summary>
public sealed class SpecialtyModelTests
{
    internal static string RepoFile(string relative)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "DentalClinic.slnx"))) dir = dir.Parent;
        return Path.Combine(dir?.FullName ?? throw new InvalidOperationException("Repository root not found."), relative);
    }

    public static IEnumerable<object[]> Cases()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(RepoFile("tests/fixtures/specialty-entries.json")));
        return doc.RootElement.GetProperty("cases").EnumerateArray().Select(c => new object[] { c.GetProperty("name").GetString()!, c.GetRawText() }).ToList();
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void Entries_match_the_shared_fixture(string name, string json)
    {
        using var doc = JsonDocument.Parse(json);
        var x = doc.RootElement;
        string[] Strings(string key) => [.. x.GetProperty(key).EnumerateArray().Select(v => v.GetString()!)];
        var def = Specialties.Find(x.Str("specialty"))!;
        var kind = x.Str("kind");
        var errors = new Dictionary<string, string>();
        var values = Specialties.Clean(def, kind, x.GetProperty("values").Deserialize<Dictionary<string, JsonElement>>(), errors);
        var c = new SpecialtyCase { Specialty = def.Id, Kind = kind, Teeth = [.. x.GetProperty("teeth").EnumerateArray().Select(t => t.GetInt32())] };
        var e = new SpecialtyEntry { Stage = x.Str("stage"), Status = x.Str("status"), Note = x.Str("note"), StatusReason = x.Str("statusReason"), Values = values };
        Assert.Equal(Strings("errors").Order(), errors.Keys.Order());
        Assert.Equal(Strings("lines"), Specialties.Lines(def, e));
        Assert.Equal(Strings("missing"), Specialties.Missing(def, c, e));
        Assert.Equal(x.GetProperty("invasive").GetString(), Specialties.Invasive(def, c, e));
        Assert.Null(Specialties.ValidateCase(def, kind, c.Teeth));
        Assert.Contains(e.Stage, def.StagesOf(kind));
        Assert.NotEmpty(name);
    }

    [Fact]
    public void The_roadmap_specialties_are_all_there() =>
        Assert.Equal(["orthodontics", "endodontics", "implants", "prosthodontics", "periodontics", "paediatric", "oral-surgery"], SpecialtyForms.All.Select(d => d.Id));

    public static IEnumerable<object[]> Forms() => SpecialtyForms.All.Select(d => new object[] { d.Id });

    /// <summary>A typo in a form would make a rule silently never apply, so every reference is checked.</summary>
    [Theory]
    [MemberData(nameof(Forms))]
    public void Every_form_refers_only_to_what_exists(string id)
    {
        var def = Specialties.Find(id)!;
        var stages = def.Stages.Concat(def.Kinds.SelectMany(k => k.Stages ?? [])).ToHashSet();
        var kinds = def.Kinds.Select(k => k.Name).ToHashSet();
        void Stages(IEnumerable<string>? list) => Assert.All(list ?? [], s => Assert.Contains(s, stages));
        void Kinds(IEnumerable<string>? list) => Assert.All(list ?? [], k => Assert.Contains(k, kinds));

        Assert.True(def.Id.Length <= 30 && kinds.All(k => k.Length <= 60) && stages.All(s => s.Length <= 60));
        Assert.Equal(def.Kinds.Length, kinds.Count);
        foreach (var k in def.Kinds)
        {
            Assert.Contains(def.TeethOf(k.Name), new[] { "one", "many", "optional", "none" });
            Assert.Equal(def.StagesOf(k.Name).Length, def.StagesOf(k.Name).Distinct().Count());
            // Every stage of every kind opens at least one group, or the dentist would face an empty form.
            Assert.All(def.StagesOf(k.Name), s => Assert.Contains(def.Groups, g => (g.Kinds is null || g.Kinds.Contains(k.Name)) && (g.Stages is null || g.Stages.Contains(s))));
        }
        var keys = def.Fields.Select(f => f.Key).ToList();
        Assert.Equal(keys.Count, keys.Distinct().Count());
        foreach (var f in def.Fields.Concat(def.Fields.SelectMany(f => f.Columns ?? [])))
        {
            Assert.Equal(f.Type is FieldType.Choice or FieldType.Multi, f.Options is { Length: > 1 });
            Assert.Equal(f.Type == FieldType.Table, f.Columns is { Length: > 1 });
            if (f.Options is { } o) Assert.Equal(o.Length, o.Distinct().Count());
            if (f.Type == FieldType.Number && f.Key != "tooth") Assert.True(f.Min < f.Max);
        }
        foreach (var g in def.Groups) { Stages(g.Stages); Kinds(g.Kinds); }
        foreach (var r in def.Required)
        {
            Stages(r.Stages);
            Kinds(r.Kinds);
            Assert.Contains(r.Key, keys);
            if (r.WhenKey is { } when) Assert.Contains(r.WhenValue, def.Fields.First(f => f.Key == when).Options!);
            // The field is open at the stage that requires it, for every kind it is required for.
            foreach (var s in r.Stages)
                foreach (var k in def.Kinds.Where(k => (r.Kinds is null || r.Kinds.Contains(k.Name)) && def.StagesOf(k.Name).Contains(s)))
                    Assert.True(def.Groups.Any(g => g.Fields.Any(f => f.Key == r.Key) && (g.Stages is null || g.Stages.Contains(s)) && (g.Kinds is null || g.Kinds.Contains(k.Name))),
                        $"{id}: {r.Key} is required at {s} for {k.Name} but not shown there");
        }
        foreach (var a in def.Actions)
        {
            Stages(a.Stages);
            Kinds(a.Kinds);
            Assert.Contains(a.ProcedureStatus, new[] { "Planned", "Completed" });
            if (a.Condition is { } code && code is not ("bridge" or "treatment")) Assert.Null(DentalChart.Validate(36, code, "", a.ChartStatus, null, null));
        }
        foreach (var w in def.Awaiting)
            Assert.All(new[] { w.SentKey, w.DueKey ?? w.SentKey, w.ReceivedKey }, k => Assert.Equal(FieldType.Date, def.Fields.First(f => f.Key == k).Type));
        Stages(def.InvasiveStages);
        Kinds(def.InvasiveKinds);
        Assert.All(def.ImageKinds, k => Assert.Contains(k, Imaging.Kinds));
    }

    [Theory]
    [InlineData("endodontics", "Root canal treatment", new[] { 36, 37 }, "Choose one tooth")]
    [InlineData("endodontics", "Root canal treatment", new[] { 75 }, "paediatric care")]
    [InlineData("endodontics", "Braces", new[] { 36 }, "kind of treatment")]
    [InlineData("prosthodontics", "Bridge", new int[0], "at least one tooth")]
    [InlineData("prosthodontics", "Complete denture", new[] { 36 }, "not about single teeth")]
    [InlineData("prosthodontics", "Partial denture", new int[0], null)]
    [InlineData("oral-surgery", "Biopsy", new int[0], null)]
    [InlineData("orthodontics", "Fixed braces", new int[0], null)]
    public void What_a_record_is_about_is_checked(string specialty, string kind, int[] teeth, string? message)
    {
        var error = Specialties.ValidateCase(Specialties.Find(specialty)!, kind, teeth);
        if (message is null) Assert.Null(error);
        else Assert.Contains(message, error);
    }

    static SpecialtyEntry Lab(string? sent = null, string? due = null, string? received = null)
    {
        var v = new Dictionary<string, JsonElement>();
        foreach (var (k, s) in new[] { ("labSent", sent), ("labDue", due), ("labReceived", received) })
            if (s is not null) v[k] = JsonSerializer.SerializeToElement(s);
        return new() { Values = v };
    }

    [Fact]
    public void Work_is_awaited_until_it_is_back_and_again_when_it_is_sent_again()
    {
        var def = Specialties.Find("prosthodontics")!;
        Assert.Empty(Specialties.AwaitedFrom(def, [Lab()]));
        var open = Assert.Single(Specialties.AwaitedFrom(def, [Lab("2026-12-01", "2026-12-10")]));
        Assert.Equal((new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 10)), (open.Sent, open.Due!.Value));
        Assert.Equal(new DateOnly(2026, 12, 15), Assert.Single(Specialties.AwaitedFrom(def, [Lab("2026-12-01", "2026-12-10"), Lab(due: "2026-12-15")])).Due);
        Assert.Empty(Specialties.AwaitedFrom(def, [Lab("2026-12-01"), Lab(received: "2026-12-09")]));
        Assert.Equal(new DateOnly(2026, 12, 12), Assert.Single(Specialties.AwaitedFrom(def, [Lab("2026-12-01"), Lab(received: "2026-12-09"), Lab("2026-12-12")])).Sent); // a remake
        // The same visit can repeat the old return date next to the new dispatch.
        Assert.Single(Specialties.AwaitedFrom(def, [Lab("2026-12-01"), Lab("2026-12-12", received: "2026-12-09")]));
    }

    [Theory]
    [InlineData(30, 30)]
    [InlineData(-5, 0)]
    [InlineData(130, 100)]
    public void Bone_level_is_the_share_of_the_root_the_web_viewer_shows(double crest, int percent) =>
        Assert.Equal(percent, SpecialtyEndpoints.BonePercent([[0, 0], [8, crest], [0, 100]]));
}
