using System.Text;
using Clinic.Domain;

namespace Clinic.Infrastructure;

/// <summary>
/// Initial clinical terminology (version 1), inserted by migration <c>ClinicalTerminology</c>.
/// DEMONSTRATION CONTENT: it needs review by a dentist before real use, and the clinical lead can edit it in the app.
/// Do not edit this list to change an existing database: add a new migration instead.
/// </summary>
public static class CatalogDefaults
{
    public sealed record Item(CatalogKind Kind, string Label, string[]? Flags = null, string? DrugClass = null, bool Invasive = false);

    static Item[] Of(CatalogKind kind, params string[] labels) => labels.Select(l => new Item(kind, l)).ToArray();

    public static readonly Item[] V1 =
    [
        .. Of(CatalogKind.Complaint, "Tooth pain", "Sensitivity", "Swelling", "Bleeding gums", "Broken tooth", "Jaw discomfort", "Routine check-up", "Other"),
        .. Of(CatalogKind.Finding, "Visible cavity", "Tenderness", "Sensitivity to cold", "Gingival inflammation", "Fractured restoration", "Radiographic finding", "No visible abnormality"),
        .. Of(CatalogKind.Assessment, "Dental caries", "Pulpal condition", "Periodontal condition", "Tooth fracture", "Occlusion / orthodontic", "Preventive review", "Other"),
        .. Of(CatalogKind.ToothFinding, "Caries (observed)", "Restoration present", "Fracture suspected", "Missing tooth", "Needs review"),
        .. Of(CatalogKind.Procedure, "Composite restoration", "Cleaning / scaling", "Root canal evaluation", "Crown planning", "Extraction assessment", "Preventive follow-up"),
        new(CatalogKind.Procedure, "Simple extraction", Invasive: true),
        new(CatalogKind.Procedure, "Surgical extraction", Invasive: true),
        new(CatalogKind.Procedure, "Scaling and root planing", Invasive: true),
        new(CatalogKind.Procedure, "Implant placement", Invasive: true),
        .. Of(CatalogKind.Procedure, "Root canal treatment", "Fissure sealant", "Fluoride application", "Other"),
        .. Of(CatalogKind.Referral, "Orthodontics", "Oral surgery", "Imaging review", "Periodontics", "General medical review"),
        .. Of(CatalogKind.Allergy, "Penicillin", "Latex", "Local anaesthetic", "NSAIDs", "Chlorhexidine", "Iodine"),
        new(CatalogKind.Condition, "Diabetes", [RiskFlags.Diabetes]),
        new(CatalogKind.Condition, "Hypertension", [RiskFlags.Cardiac]),
        new(CatalogKind.Condition, "Heart condition", [RiskFlags.Cardiac]),
        new(CatalogKind.Condition, "Asthma", [RiskFlags.Asthma]),
        new(CatalogKind.Condition, "Bleeding disorder", [RiskFlags.Bleeding]),
        new(CatalogKind.Condition, "Anticoagulant therapy", [RiskFlags.Bleeding]),
        new(CatalogKind.Condition, "Pregnancy", [RiskFlags.Pregnancy]),
        new(CatalogKind.Condition, "Immunosuppression", [RiskFlags.Immunosuppression]),
        new(CatalogKind.Condition, "Antiresorptive therapy (bisphosphonate / denosumab)", [RiskFlags.Antiresorptive]),
        new(CatalogKind.Condition, "Head and neck radiotherapy", [RiskFlags.Radiotherapy]),
        new(CatalogKind.Medication, "Warfarin", [RiskFlags.Bleeding]),
        new(CatalogKind.Medication, "Apixaban", [RiskFlags.Bleeding]),
        new(CatalogKind.Medication, "Rivaroxaban", [RiskFlags.Bleeding]),
        new(CatalogKind.Medication, "Clopidogrel", [RiskFlags.Bleeding]),
        new(CatalogKind.Medication, "Aspirin (low dose)", [RiskFlags.Bleeding], "NSAIDs"),
        new(CatalogKind.Medication, "Alendronic acid", [RiskFlags.Antiresorptive]),
        new(CatalogKind.Medication, "Denosumab", [RiskFlags.Antiresorptive]),
        new(CatalogKind.Medication, "Prednisolone", [RiskFlags.Immunosuppression]),
        new(CatalogKind.Medication, "Metformin", [RiskFlags.Diabetes]),
        new(CatalogKind.Medication, "Insulin", [RiskFlags.Diabetes]),
        new(CatalogKind.Medication, "Amoxicillin", DrugClass: "Penicillin"),
        new(CatalogKind.Medication, "Amoxicillin + clavulanic acid", DrugClass: "Penicillin"),
        new(CatalogKind.Medication, "Phenoxymethylpenicillin", DrugClass: "Penicillin"),
        new(CatalogKind.Medication, "Ibuprofen", DrugClass: "NSAIDs"),
        new(CatalogKind.Medication, "Diclofenac", DrugClass: "NSAIDs"),
        new(CatalogKind.Medication, "Paracetamol"),
        new(CatalogKind.Medication, "Metronidazole"),
        new(CatalogKind.Medication, "Clindamycin"),
        new(CatalogKind.Medication, "Azithromycin"),
        new(CatalogKind.Medication, "Chlorhexidine 0.12% mouthwash", DrugClass: "Chlorhexidine"),
        new(CatalogKind.Medication, "Lidocaine with adrenaline", DrugClass: "Local anaesthetic"),
    ];

    /// <summary>Idempotent INSERT of <paramref name="items"/> (existing labels of the same kind are kept).</summary>
    public static string InsertSql(IEnumerable<Item> items)
    {
        static string Q(string? s) => s is null ? "NULL" : "'" + s.Replace("'", "''") + "'";
        var sql = new StringBuilder();
        var order = new Dictionary<CatalogKind, int>();
        foreach (var i in items)
        {
            var n = order[i.Kind] = order.GetValueOrDefault(i.Kind) + 10;
            var flags = "ARRAY[" + string.Join(",", (i.Flags ?? []).Select(Q)) + "]::text[]";
            sql.AppendLine($"""
                INSERT INTO clinic."Catalog" ("Id","Kind","Label","Active","SortOrder","RiskFlags","DrugClass","Invasive","UpdatedAt")
                VALUES (gen_random_uuid(), {Q(i.Kind.ToString())}, {Q(i.Label)}, true, {n}, {flags}, {Q(i.DrugClass)}, {(i.Invasive ? "true" : "false")}, now())
                ON CONFLICT ("Kind", lower("Label")) DO NOTHING;
                """);
        }
        return sql.ToString();
    }

    public const string UniqueLabelIndexSql = """CREATE UNIQUE INDEX ux_catalog_kind_label ON clinic."Catalog" ("Kind", lower("Label"));""";
}
