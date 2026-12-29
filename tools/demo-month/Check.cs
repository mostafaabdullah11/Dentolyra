using System.Text.Json;
using Clinic.Api.Endpoints;
using Clinic.Domain;
using Clinic.Infrastructure;

namespace DemoMonth;

/// <summary>Reads every invented visit against the clinic's own rules, without a database: a mistake in a story shows here, not in the middle of a run.</summary>
public static class Check
{
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    public static List<string> Problems(Planner plan)
    {
        var found = new List<string>();
        var words = CatalogDefaults.V1.GroupBy(i => i.Kind).ToDictionary(g => g.Key, g => g.Select(i => i.Label).ToHashSet());
        var prices = Shop.Prices.Select(p => p.Name).ToHashSet();
        var services = Shop.Services.Select(s => s.Name).ToHashSet();
        var stock = Shop.Stock.Select(s => s.Name).ToHashSet();
        foreach (var c in plan.Cases)
        {
            var records = new Dictionary<string, (string Kind, int[] Teeth)>();
            foreach (var v in c.Visits)
            {
                void Bad(string what) => found.Add($"{c.Kind} ({v.Key}, {v.Service}): {what}");
                if (!services.Contains(v.Service)) Bad($"no service \"{v.Service}\"");
                if (v.Outcome != Outcome.Seen) continue;
                if (v.Complaints.Count == 0) Bad("no complaint");
                if (string.IsNullOrEmpty(v.Category)) Bad("no assessment");
                foreach (var x in v.Complaints.Where(x => !words[CatalogKind.Complaint].Contains(x))) Bad($"complaint \"{x}\"");
                foreach (var x in v.Found.Where(x => !words[CatalogKind.Finding].Contains(x))) Bad($"finding \"{x}\"");
                if (v.Category is { } a && !words[CatalogKind.Assessment].Contains(a)) Bad($"assessment \"{a}\"");
                foreach (var w in v.Works.Where(w => !prices.Contains(w.Procedure))) Bad($"no price for \"{w.Procedure}\"");
                foreach (var (item, _) in v.Supplies.Where(s => !stock.Contains(s.Item))) Bad($"no stock item \"{item}\"");
                foreach (var o in v.Talk?.Options ?? [])
                    if (o.Items.Length == 0 || o.Items.Any(i => i.Phase < 1 || i.Phase > PlanOptions.Phases.Length)) Bad($"plan option \"{o.Title}\" has no item or a wrong phase");

                object? Today(object? value) => value switch { "today" => v.Day.Iso(), string s when s.StartsWith("stock:") => stock.Contains(s[6..]) ? "LOT-1" : null, _ => value };
                var draft = JsonSerializer.Deserialize<DraftInput>(JsonSerializer.Serialize(Player.Draft(v, v.Works.Select(w => (object)new { procedure = w.Procedure, tooth = w.Tooth, status = w.Done ? "Completed" : "Planned", shared = w.Shared }), [], Today), Web), Web)!;
                foreach (var (field, messages) in Clinical.ValidateDraft(draft) ?? []) Bad($"{field}: {string.Join(" ", messages)}");
                foreach (var s in draft.Specialty ?? [])
                {
                    if (Specialties.Find(s.Specialty) is not { } def) { Bad($"no form \"{s.Specialty}\""); continue; }
                    if (Specialties.ValidateCase(def, s.Kind, s.Teeth ?? []) is { } wrong) { Bad($"{s.Kind}: {wrong}"); continue; }
                    if (!def.StagesOf(s.Kind).Contains(s.Stage)) Bad($"{s.Kind} has no stage \"{s.Stage}\"");
                    var errors = new Dictionary<string, string>();
                    var clean = Specialties.Clean(def, s.Kind!, s.Values, errors);
                    foreach (var e in errors.Values) Bad($"{s.Kind}, {s.Stage}: {e}");
                    foreach (var m in Specialties.Missing(def, new SpecialtyCase { Specialty = def.Id, Kind = s.Kind!, Teeth = s.Teeth ?? [] }, new SpecialtyEntry { Stage = s.Stage!, Status = s.Status ?? SpecialtyStatus.Active, StatusReason = s.StatusReason, Values = clean, Note = s.Note })) Bad($"{s.Kind}, {s.Stage}: {m}");
                    var key = s.CaseId.ToString()!;
                    if (records.TryGetValue(key, out var before) && (before.Kind != s.Kind || !before.Teeth.SequenceEqual(s.Teeth ?? []))) Bad($"{s.Kind}: the same record had another kind or other teeth before");
                    records[key] = (s.Kind!, s.Teeth ?? []);
                }
            }
        }
        return found;
    }
}
