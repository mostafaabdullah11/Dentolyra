using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services;

/// <summary>A rule-based safety prompt. "high" alerts must be acknowledged with a reason before signing.</summary>
public sealed record SafetyAlert(string Code, string Level, string Title, string Detail, string[] Sources)
{
    public bool RequiresAcknowledgement => Level == ClinicalSafety.High;
    /// <summary>Sentences from official product labels behind a medicine check; null for the other rules.</summary>
    public IReadOnlyList<LabelQuote>? Quotes { get; init; }
}

/// <summary>What is being done in the visit, for context-dependent rules. Invasive: care known to be invasive without looking it up (specialty records).</summary>
public sealed record SafetyContext(IReadOnlyList<string> Procedures, IReadOnlyList<string> Prescriptions, int? BpSystolic = null, int? BpDiastolic = null, IReadOnlyList<string>? Invasive = null)
{
    public static readonly SafetyContext None = new([], []);
}

/// <summary>
/// Deterministic clinical safety rules over the medical history, the configurable terminology and the visit.
/// These are prompts for the dentist, not AI and not clinical decision-making; they only recognise terms that are
/// in the catalogue or the drug reference (unrecognised medicines are reported as "not checked"). The rule set needs dentist review.
/// </summary>
public static class ClinicalSafety
{
    public const string High = "high", Caution = "caution", Info = "info";

    public static Task<List<CatalogEntry>> LoadCatalog(ClinicDbContext db, CancellationToken ct = default) =>
        db.Catalog.AsNoTracking().Where(c => c.Kind == CatalogKind.Medication || c.Kind == CatalogKind.Condition || c.Kind == CatalogKind.Procedure || c.Kind == CatalogKind.Allergy).ToListAsync(ct);

    static string Norm(string s) => s.Trim().ToLowerInvariant();

    /// <summary>A free-text name matches a catalogue label when one contains the other (min. 4 characters), e.g. "Warfarin 5 mg" ↔ "Warfarin".</summary>
    static CatalogEntry? Match(IEnumerable<CatalogEntry> entries, string name)
    {
        var n = Norm(name);
        if (n.Length == 0) return null;
        return entries.FirstOrDefault(e => Norm(e.Label) == n)
            ?? entries.Where(e => e.Label.Length >= 4 && n.Length >= 4 && (n.Contains(Norm(e.Label)) || Norm(e.Label).Contains(n)))
                .OrderByDescending(e => e.Label.Length).FirstOrDefault();
    }

    public static List<SafetyAlert> Evaluate(MedicalHistoryEntry? history, IReadOnlyCollection<CatalogEntry> catalog, SafetyContext context)
    {
        var alerts = new List<SafetyAlert>();
        var medsCatalog = catalog.Where(c => c.Kind == CatalogKind.Medication).ToList();
        var conditionCatalog = catalog.Where(c => c.Kind == CatalogKind.Condition).ToList();
        var procedureCatalog = catalog.Where(c => c.Kind == CatalogKind.Procedure).ToList();

        // Which risk flags apply, and why.
        var flagSources = new Dictionary<string, List<string>>();
        void Flag(string flag, string source)
        {
            if (!flagSources.TryGetValue(flag, out var list)) flagSources[flag] = list = [];
            if (!list.Contains(source)) list.Add(source);
        }
        foreach (var c in history?.Conditions ?? [])
            foreach (var f in Match(conditionCatalog, c)?.RiskFlags ?? []) Flag(f, c);
        var unchecked_ = new List<string>();
        foreach (var m in history?.Medications ?? [])
        {
            var hit = Match(medsCatalog, m.Name);
            var known = DrugReference.MatchAll(m.Name);
            if (hit is null && known.Count == 0) unchecked_.Add(m.Name);
            // The clinic's own list decides about a medicine it has; of a line that names several it finds only one.
            var flags = (hit?.RiskFlags ?? []).Concat(hit is null || known.Count > 1 ? known.SelectMany(DrugInteractions.RiskFlagsOf) : []);
            foreach (var f in flags) Flag(f, m.Name);
        }

        var invasive = context.Procedures.Where(p => Match(procedureCatalog, p) is { Invasive: true }).Concat(context.Invasive ?? []).Distinct().ToList();
        var rx = context.Prescriptions.Select(p => (name: p, entry: Match(medsCatalog, p))).ToList();
        var knownAllergies = history?.AllergyStatus == AllergyStatus.Known ? history.Allergies : [];

        // 1. Prescription vs recorded allergy (always high).
        foreach (var (name, entry) in rx)
        {
            var drugs = DrugReference.MatchAll(name);
            var conflict = knownAllergies.FirstOrDefault(a =>
                (entry?.DrugClass is { } cls && string.Equals(cls, a, StringComparison.OrdinalIgnoreCase))
                || (a.Length >= 4 && Norm(name).Contains(Norm(a))))
                ?? drugs.Select(d => DrugInteractions.AllergyConflict(d, knownAllergies)).FirstOrDefault(a => a is not null);
            if (conflict is not null)
                alerts.Add(new($"allergy_conflict:{Norm(name)}", High, $"{name} conflicts with a recorded allergy ({conflict})",
                    "The patient's record lists this allergy. Choose an alternative, or record why this medicine is still appropriate.", [name, conflict]));
            else if (drugs.Select(d => DrugInteractions.CrossReaction(d, knownAllergies)).FirstOrDefault(a => a is not null) is { } related)
                alerts.Add(new($"allergy_cross:{Norm(name)}", Caution, $"{name} with a recorded allergy ({related})",
                    "Penicillins and cephalosporins are related, and a few people react to both. Avoid it after a severe reaction such as anaphylaxis.", [name, related]));
        }
        if (history is null || history.AllergyStatus == AllergyStatus.Unknown)
            alerts.Add(new("allergy_unknown", context.Prescriptions.Count > 0 ? High : Caution, "Allergy status not recorded",
                "Ask about allergies (medicines, latex, local anaesthetic) and update the history before prescribing.", []));

        // What is prescribed now, against each other and against what the patient already takes. Two medicines the patient already
        // takes together are the business of whoever prescribed them; the drug reference page still shows them.
        var prescribed = DrugInteractions.Recognise(rx.Select(r => r.name));
        foreach (var f in DrugInteractions.Among([.. prescribed, .. DrugInteractions.Recognise((history?.Medications ?? []).Select(m => m.Name))], prescribed.Count))
            alerts.Add(new(f.Code, f.Level, f.Title, f.Detail, f.Names) { Quotes = f.Quotes });

        // 2. Risks that become high when invasive treatment is planned or performed in this visit.
        void Risk(string flag, string code, string title, string detail)
        {
            if (!flagSources.TryGetValue(flag, out var sources)) return;
            var level = invasive.Count > 0 ? High : Caution;
            alerts.Add(new(code, level, title, invasive.Count > 0 ? $"{detail} Invasive treatment in this visit: {string.Join(", ", invasive)}." : detail, [.. sources]));
        }
        Risk(RiskFlags.Bleeding, "bleeding_risk", "Bleeding risk",
            "Anticoagulant/antiplatelet medicine or a bleeding disorder is recorded. Check the current plan (e.g. INR or dose timing) according to local protocol before invasive treatment.");
        Risk(RiskFlags.Antiresorptive, "mronj_risk", "Medication-related osteonecrosis of the jaw risk",
            "Antiresorptive therapy is recorded. Review the need for extraction or surgery and follow local guidance.");
        Risk(RiskFlags.Radiotherapy, "osteoradionecrosis_risk", "Osteoradionecrosis risk",
            "Head and neck radiotherapy is recorded. Consider specialist advice before extraction or surgery.");

        // Blood pressure measured in this visit (thresholds need local dentist review).
        if (context.BpSystolic is { } sys && context.BpDiastolic is { } dia)
        {
            if (sys >= 180 || dia >= 110)
                alerts.Add(new("bp_very_high", High, $"Very high blood pressure ({sys}/{dia} mmHg)",
                    "Recheck after rest. Defer elective treatment and arrange medical assessment according to local guidance; record why if you proceed with urgent care.", [$"{sys}/{dia}"]));
            else if (sys >= 160 || dia >= 100)
                alerts.Add(new("bp_high", Caution, $"High blood pressure ({sys}/{dia} mmHg)",
                    "Recheck after rest and consider medical referral before invasive treatment.", [$"{sys}/{dia}"]));
        }

        // 3. Caution-level considerations.
        var healing = (flagSources.GetValueOrDefault(RiskFlags.Immunosuppression) ?? []).Concat(flagSources.GetValueOrDefault(RiskFlags.Diabetes) ?? []).Distinct().ToArray();
        if (healing.Length > 0)
            alerts.Add(new("healing_risk", Caution, "Healing and infection risk", "Diabetes or immunosuppression is recorded. Consider glycaemic control and infection risk when planning treatment.", healing));
        if (flagSources.TryGetValue(RiskFlags.Cardiac, out var cardiac))
            alerts.Add(new("cardiac", Caution, "Cardiovascular condition", "Check blood pressure and whether local guidance requires precautions for this patient.", [.. cardiac]));
        if (flagSources.TryGetValue(RiskFlags.Pregnancy, out var pregnancy))
            alerts.Add(new("pregnancy", Caution, "Pregnancy recorded", "Justify any radiograph and check that each medicine is suitable in pregnancy.", [.. pregnancy]));
        if (flagSources.TryGetValue(RiskFlags.Asthma, out var asthma))
            foreach (var (name, entry) in rx.Where(r => string.Equals(r.entry?.DrugClass, "NSAIDs", StringComparison.OrdinalIgnoreCase) || DrugReference.MatchAll(r.name).Any(d => d.Is("nsaid"))))
                alerts.Add(new($"nsaid_asthma:{Norm(name)}", Caution, $"{name} with asthma", "NSAIDs can worsen asthma in some patients. Confirm previous tolerance.", [name, .. asthma]));

        // Silence must not read as "safe": a prescribed medicine that no interaction rule knows is named, and so is one the patient takes that only the clinic's own list has.
        var compared = rx.Select(r => r.name).Concat(rx.Count > 0 ? (history?.Medications ?? []).Select(m => m.Name).Except(unchecked_) : []);
        if (compared.Where(n => DrugReference.Match(n) is null).Distinct().ToArray() is { Length: > 0 } unknown)
            alerts.Add(new("prescription_unchecked", Info, "Interactions were not checked", "The drug reference does not know these medicines. Check them in an approved clinical source.", unknown));
        // Without a US label less is compared: the group of the medicine, and what the labels of the others say about it.
        if (context.Prescriptions.Count > 0 && rx.Select(r => r.name).Concat((history?.Medications ?? []).Select(m => m.Name)).Where(DrugInteractions.ByGroupOnly).Distinct().ToArray() is { Length: > 0 } byGroup)
            alerts.Add(new("checked_by_group", Info, "Checked only by their group", "There is no US label for these medicines, so only the rules for their group and the labels of the other medicines were used. Check them in an approved clinical source.", byGroup));
        if (context.Prescriptions.Count > 0 && knownAllergies.Where(a => !DrugInteractions.Understands(a) && !catalog.Any(c => c.Kind == CatalogKind.Allergy && Norm(c.Label) == Norm(a))).ToArray() is { Length: > 0 } unclear)
            alerts.Add(new("allergies_unchecked", Info, "Some allergies were not compared with the medicines", "These words are not in the clinic's list or the drug reference. Compare them with the prescription yourself.", unclear));
        if (unchecked_.Count > 0)
            alerts.Add(new("medications_unchecked", Info, "Some medicines were not checked", "These names are not in the clinic's list or the drug reference, so no rule could check them.", [.. unchecked_]));

        return alerts.OrderBy(a => a.Level switch { High => 0, Caution => 1, _ => 2 }).ToList();
    }

    /// <summary>Procedures planned or performed and prescriptions in a visit (including earlier steps completed in it).</summary>
    public static async Task<SafetyContext> ContextFor(ClinicDbContext db, Visit v, CancellationToken ct = default)
    {
        var procedures = v.TreatmentSteps.Select(s => s.Procedure).ToList();
        var completedIds = v.Completions.Select(c => c.StepId).ToList();
        if (completedIds.Count > 0)
            procedures.AddRange(await db.TreatmentSteps.AsNoTracking().Where(s => completedIds.Contains(s.Id)).Select(s => s.Procedure).ToListAsync(ct));
        return new(procedures, v.Prescriptions.Select(p => p.Medication).ToList(), v.Examination.BpSystolic, v.Examination.BpDiastolic, SpecialtyRecords.Invasive(v));
    }

    public static async Task<List<SafetyAlert>> ForVisit(ClinicDbContext db, Visit v, CancellationToken ct = default)
    {
        var history = await Clinic.Api.Endpoints.Clinical.HistoryForVisit(db, v);
        return Evaluate(history, await LoadCatalog(db, ct), await ContextFor(db, v, ct));
    }
}
