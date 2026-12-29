using Clinic.Infrastructure;

namespace Clinic.Api.Services;

/// <summary>What supports a prompt, with the way to the full text: a sentence of an official product label, or of the French interaction guide when Label is null.</summary>
public sealed record LabelQuote(string? Label, string Quote, string Url);

/// <summary>
/// Medicine–medicine checks. Two layers, both rules and not AI: a list of dental combinations with what they mean for the
/// prescription (needs a dentist's and pharmacist's review), and every other pair for which a product label names the other
/// medicine, graded only by the label's own words. The list was compared with the French national interaction guide.
/// A pair that is not found is not proof of safety.
/// </summary>
public static class DrugInteractions
{
    const string High = ClinicalSafety.High, Caution = ClinicalSafety.Caution, Info = ClinicalSafety.Info;

    /// <summary>What the last edition of the French national guide says (ANSM, September 2023), in English, with the page of its PDF. Given where no US label speaks, or where the guide is stricter.</summary>
    public sealed record Guide(int Page, string Says)
    {
        public LabelQuote Quote => new(null, Says, $"https://ansm.sante.fr/uploads/2023/09/15/20230915-thesaurus-interactions-medicamenteuses-septembre-2023.pdf#page={Page}");
    }

    /// <summary>A and B: an id or a group in the reference. A is normally the medicine the dentist prescribes. The first rule that fits a pair counts.</summary>
    public sealed record Rule(string[] A, string[] B, string Level, string Effect, string Advice, Guide? Guide = null);

    /// <summary>These two slow the breakdown of many other medicines (CYP3A4); azithromycin and spiramycin hardly do.</summary>
    static readonly string[] StrongMacrolides = ["clarithromycin", "erythromycin"];
    static readonly string[] TransplantMedicines = ["cyclosporine", "tacrolimus"];
    static readonly string[] RhythmMedicines = ["amiodarone", "citalopram", "escitalopram", "haloperidol", "hydroxychloroquine", "hydroxyzine", "ondansetron", "sulfamethoxazole-and-trimethoprim"];
    static readonly Guide AdrenalineInTheMouth = new(7, "Precaution for adrenaline injected in the mouth: limit it, for example to less than 0.1 mg in 10 minutes or 0.3 mg in 1 hour in adults. Risk of serious heart rhythm problems.");

    public static readonly Rule[] Rules =
    [
        // Pain
        new(["nsaid"], ["anticoagulant"], High, "Serious bleeding", "Paracetamol is the usual choice for dental pain here. Avoid the NSAID unless the patient's doctor agrees."),
        new(["nsaid"], ["antiplatelet"], Caution, "Bleeding, mainly in the stomach", "Prefer paracetamol. If an NSAID is needed, keep it short and think about stomach protection."),
        new(["nsaid"], ["ssri", "snri"], Caution, "Bleeding in the stomach", "Prefer paracetamol, or keep the NSAID short; higher risk in older patients."),
        new(["nsaid"], ["lithium"], High, "Lithium can reach toxic levels", "Prefer paracetamol. An NSAID needs the prescriber's agreement and a lithium level check."),
        new(["nsaid"], ["methotrexate"], High, "Methotrexate can reach toxic levels", "Prefer paracetamol, and ask the patient's doctor before any NSAID."),
        new(["nsaid"], ["ace-inhibitor", "arb", "diuretic"], Caution, "Kidney strain and higher blood pressure", "A few days is often acceptable; avoid in older, dehydrated or kidney patients."),
        new(["nsaid"], TransplantMedicines, Caution, "Kidney damage", "Prefer paracetamol. An NSAID needs the agreement of the patient's specialist.",
            new(24, "Precaution with ciclosporin and tacrolimus: the harm to the kidneys can add up, above all in older patients. Check the kidneys when the NSAID is started.")),
        new(["nsaid"], ["corticosteroid"], Caution, "Stomach ulcer and bleeding", "Prefer paracetamol, or keep the NSAID short with stomach protection."),
        new(["acetaminophen", "acetaminophen-and-codeine"], ["warfarin-like"], Info, "Several days at full dose can raise the INR", "Still the usual choice. Keep to the shortest course that works."),
        new(["acetaminophen", "acetaminophen-and-codeine"], ["flucloxacillin"], Caution, "Acidosis of the blood, rare but serious", "Avoid it in severe kidney disease, malnutrition, sepsis or heavy alcohol use. Otherwise keep the course short and paracetamol below the full dose.",
            new(99, "Not recommended. Higher risk of metabolic acidosis with a high anion gap, above all in severe kidney failure, sepsis, malnutrition and chronic alcoholism, and with paracetamol at the highest daily dose.")),
        new(["tramadol"], ["maoi"], High, "Serotonin syndrome", "Do not combine. Choose a different pain relief."),
        new(["tramadol"], ["ssri", "snri", "tca", "mirtazapine"], Caution, "Serotonin syndrome and seizures", "Choose a different pain relief."),
        new(["opioid"], ["benzodiazepine", "sedative", "pregabalin", "gabapentin"], High, "Deep sedation and slowed breathing", "Avoid the combination; if it cannot be avoided, lowest dose and shortest time."),

        // Infection
        new(["metronidazole", "sulfamethoxazole-and-trimethoprim"], ["warfarin-like"], High, "INR rises: serious bleeding", "Choose another antibiotic if possible. If not, arrange an INR check within days."),
        new(["fluconazole", "miconazole"], ["warfarin-like"], High, "INR rises: serious bleeding, also with oral gel", "Nystatin is the usual alternative. Otherwise arrange close INR checks."),
        new(["azithromycin", .. StrongMacrolides, "tetracycline", "clindamycin", "fluoroquinolone", "ceftriaxone"], ["warfarin-like"], Caution, "INR can rise", "Choose another antibiotic if possible, or arrange an INR check.",
            new(30, "Precaution with clindamycin, tetracyclines, fluoroquinolones, ceftriaxone and the macrolides except spiramycin: check the INR more often during the course and after it.")),
        new(["penicillin"], ["warfarin-like"], Caution, "INR can change during a course", "Usually acceptable. Ask the patient to report bleeding and to have the INR checked if the course is long."),
        new(StrongMacrolides, ["apixaban", "rivaroxaban", "edoxaban", "dabigatran"], Caution, "Level of the blood thinner rises: bleeding", "Choose another antibiotic if possible, above all in older or kidney patients.",
            new(139, "Not recommended with apixaban and rivaroxaban: their level in the blood rises, with a higher risk of bleeding.")),
        new(["fluconazole"], ["apixaban", "rivaroxaban"], Caution, "Level of the blood thinner rises: bleeding", "Nystatin is an alternative.",
            new(100, "Not recommended with apixaban and rivaroxaban: their level in the blood rises, with a higher risk of bleeding.")),
        new(["metronidazole"], ["disulfiram"], High, "Confusion and psychotic reactions", "Do not combine. Choose another antibiotic."),
        new(["metronidazole"], ["lithium"], Caution, "Lithium level can rise", "Choose another antibiotic if possible, or arrange a lithium level check."),
        new(StrongMacrolides, ["simvastatin"], High, "Muscle breakdown (rhabdomyolysis)", "Do not combine. Choose another antibiotic, or ask for the statin to be paused."),
        new(StrongMacrolides, ["atorvastatin"], Caution, "Statin level rises: muscle damage", "Choose another antibiotic, or ask for the statin to be paused."),
        new(["fluconazole"], ["simvastatin", "atorvastatin"], Caution, "Statin level rises: muscle damage", "Nystatin is an alternative, or ask for the statin to be paused."),
        new(StrongMacrolides, ["colchicine"], High, "Colchicine poisoning", "Do not combine. Choose another antibiotic."),
        new(["azithromycin", "fluconazole"], ["colchicine"], Caution, "Colchicine level can rise", "Choose another medicine if possible. The patient reports diarrhoea or weak muscles at once.",
            new(64, "Macrolides except spiramycin: contraindicated. Fluconazole: not recommended. More side effects of colchicine, which can be fatal.")),
        new(StrongMacrolides, ["quetiapine", "ticagrelor", "ranolazine", "eplerenone", "ivabradine"], High, "The other medicine becomes too strong", "Do not combine. Choose another antibiotic.",
            new(138, "Clarithromycin and erythromycin are strong inhibitors of CYP3A4. Contraindicated with eplerenone, ivabradine, quetiapine, ranolazine and ticagrelor: their level in the blood rises.")),
        new(StrongMacrolides, TransplantMedicines, High, "Kidney damage: the immune medicine becomes too strong", "Choose another antibiotic. If there is none, the patient's specialist has to check its level.",
            new(59, "Not recommended. The level of the immune medicine rises very much. If it cannot be avoided: strict checks of the kidneys and of the level.")),
        new(["azithromycin", "fluconazole"], TransplantMedicines, Caution, "Level of the immune medicine can rise", "Choose another medicine if possible, or ask the patient's specialist for a level check."),
        new(["clindamycin"], TransplantMedicines, Caution, "Level of the immune medicine can fall", "Choose another medicine if possible, or ask the patient's specialist for a level check.",
            new(60, "Precaution. The level of the immune medicine falls, and it may stop working: check the level more often.")),
        new(StrongMacrolides, ["calcium-channel-blocker", "tamsulosin", "sildenafil"], Caution, "Blood pressure can drop too low", "Choose another antibiotic if possible, above all in older patients. Dizziness is an early sign.",
            new(138, "Clarithromycin and erythromycin are strong inhibitors of CYP3A4. Calcium channel blockers: precaution, low blood pressure and swelling, above all in older patients. Tamsulosin: not recommended.")),
        new(["azithromycin", .. StrongMacrolides], ["digoxin"], Caution, "Digoxin can reach toxic levels", "Choose another antibiotic if possible, or ask the patient's doctor for a level check. Nausea and a slow pulse are early signs."),
        new([.. StrongMacrolides, "ciprofloxacin", "fluconazole"], ["theophylline"], Caution, "Theophylline can reach toxic levels", "Choose another medicine if possible. Nausea, trembling and a fast heartbeat are early signs."),
        new([.. StrongMacrolides, "fluconazole"], ["carbamazepine"], Caution, "Carbamazepine level rises", "Choose another medicine; dizziness and double vision are early signs."),
        new(["fluconazole", "miconazole"], ["phenytoin"], Caution, "Phenytoin can reach toxic levels", "Nystatin is an alternative. Unsteady walking and double vision are early signs."),
        new(["miconazole"], ["sulfonylurea"], High, "Blood sugar can fall dangerously low, also with oral gel", "Do not combine. Nystatin is the usual alternative.",
            new(169, "Contraindicated. The blood sugar falls more, with possible hypoglycaemia and even coma.")),
        new(["fluconazole", .. StrongMacrolides, "fluoroquinolone", "sulfamethoxazole-and-trimethoprim"], ["sulfonylurea"], Caution, "Blood sugar can fall too low", "The patient measures more often during the course and keeps something sweet at hand."),
        new(["sulfamethoxazole-and-trimethoprim"], ["methotrexate"], High, "Severe loss of blood cells", "Do not combine. Choose another antibiotic."),
        new(["penicillin", "ciprofloxacin"], ["methotrexate"], Caution, "Methotrexate can reach toxic levels", "Choose another antibiotic if possible, or ask the patient's doctor for a blood count check."),
        new(["amoxicillin", "amoxicillin-and-clavulanate"], ["allopurinol"], Info, "Skin rash is more frequent", "Tell the patient to report a rash."),
        new(["tetracycline"], ["isotretinoin"], High, "Raised pressure in the head", "Do not combine. Choose another antibiotic."),
        new(["spiramycin"], ["citalopram", "escitalopram", "hydroxyzine"], High, "Dangerous heart rhythm", "Do not combine. Choose another antibiotic.",
            new(230, "Contraindicated, for spiramycin also as tablets: higher risk of serious heart rhythm problems, above all torsades de pointes.")),
        new(["macrolide", "fluconazole", "levofloxacin", "sulfamethoxazole-and-trimethoprim"], RhythmMedicines, Caution, "Heart rhythm problems", "Choose another medicine if possible, above all with heart disease, low potassium or older age. Fainting or palpitations need help at once.",
            new(228, "Azithromycin, clarithromycin, levofloxacin: precaution, with an ECG. Spiramycin and co-trimoxazole: not recommended. Higher risk of serious heart rhythm problems, above all torsades de pointes.")),
        new(["spiramycin"], ["carbidopa-and-levodopa"], Caution, "The Parkinson medicine can work less", "Choose another antibiotic if possible, or tell the patient's doctor.",
            new(226, "Precaution. Less carbidopa is absorbed and the level of levodopa falls: watch the patient, and adapt the dose if needed.")),
        new(["tetracycline", "fluoroquinolone"], ["mineral"], Caution, "The antibiotic is absorbed badly and can fail", "The patient takes the antibiotic at least 2 hours before or 6 hours after it.",
            new(67, "Precaution for tetracyclines with calcium, iron or zinc, and for quinolones with iron or zinc: less of the antibiotic is absorbed. Take them more than 2 hours apart if possible.")),
        new(StrongMacrolides, ["corticosteroid"], Info, "More cortisone effect when both are taken for long", "Nothing to change for a few days. For weeks, choose another antibiotic.",
            new(139, "Not recommended with a corticosteroid that is swallowed or inhaled for long: its level rises, with a risk of Cushing's syndrome and even of adrenal failure.")),
        new(["fluoroquinolone"], ["corticosteroid"], Caution, "Tendon damage", "Choose another antibiotic if possible. At the first tendon pain the patient stops the antibiotic and calls.",
            new(102, "To be considered. Possibly more tendon inflammation and, very rarely, a torn tendon, above all with long corticosteroid treatment.")),
        new(["midazolam", "diazepam", "fluconazole", "metronidazole", "clarithromycin", "tetracycline", "corticosteroid"], ["rifampin"], Caution, "The new medicine can fail", "Rifampicin breaks it down quickly. Choose another medicine, or ask the patient's doctor.",
            new(170, "Midazolam and fluconazole: not recommended with rifampicin, they may not work. Clarithromycin, corticosteroids and metronidazole: precaution.")),

        // Sedation
        new(["midazolam", "diazepam"], [.. StrongMacrolides, "fluconazole"], Caution, "Longer and deeper sedation", "Reduce the sedation dose or postpone it until the course is finished."),
        new(["midazolam"], ["diltiazem", "verapamil"], Caution, "Longer and deeper sedation", "Reduce the sedation dose and watch the patient for longer."),
        new(["benzodiazepine"], ["benzodiazepine", "sedative", "pregabalin", "gabapentin", "hydroxyzine"], Caution, "Sedation adds up", "Use less of the new medicine. The patient does not drive and goes home with somebody."),

        // Local anaesthetic
        new(["local-anaesthetic"], ["local-anaesthetic"], Caution, "Toxic effects add up", "Count all cartridges together against the maximum dose for the patient's weight."),
        new(["vasoconstrictor"], ["non-selective-beta-blocker"], Caution, "Sudden rise in blood pressure", "Use the smallest dose with slow, aspirated injection, or an anaesthetic without a vasoconstrictor."),
        new(["vasoconstrictor"], ["tca", "snri"], Caution, "Stronger effect of the vasoconstrictor on the heart", "Limit the number of cartridges and inject slowly.", AdrenalineInTheMouth),
        new(["vasoconstrictor"], ["maoi"], Caution, "Severe, long rise in blood pressure", "Use an anaesthetic without a vasoconstrictor.", AdrenalineInTheMouth),

        // Other
        new(["corticosteroid"], ["diabetes"], Caution, "Blood sugar rises for some days", "The patient measures more often during the course. Ask the patient's doctor before a longer one."),
        new(["tranexamic-acid"], ["contraceptive"], High, "Blood clots", "Use local measures for bleeding instead of tablets."),
    ];

    /// <summary>Two of the same group help no more than one. NSAIDs have their own, stricter prompt.</summary>
    static readonly string[] OneIsEnough = ["penicillin", "cephalosporin", "macrolide", "fluoroquinolone", "opioid"];

    /// <summary>One result for two medicines. Names are shown as the doctor and the patient wrote them.</summary>
    public sealed record Finding(string Code, string Level, string Title, string Detail, string[] Names, IReadOnlyList<LabelQuote> Quotes, string? Effect);

    static LabelQuote Quote(DrugReference.Evidence e)
    {
        var d = DrugReference.Find(e.Label)!;
        return new(d.Name, e.Quote, d.Label!.Url); // a sentence always comes from a label
    }

    static bool Hits(string[] side, DrugReference.Drug d) => side.Any(d.Is);

    /// <summary>What is known about two medicines, or null. Order does not matter.</summary>
    public static Finding? Between(DrugReference.Drug a, string nameA, DrugReference.Drug b, string nameB)
    {
        var ids = string.CompareOrdinal(a.Id, b.Id) < 0 ? $"{a.Id}+{b.Id}" : $"{b.Id}+{a.Id}";
        string[] names = [nameA, nameB];
        // Cartridges are counted, not taken every day: a second one of the same kind is nothing to report, another kind has its own rule.
        var cartridges = a.Is("local-anaesthetic") && b.Is("local-anaesthetic");
        if (cartridges && a.Id == b.Id) return null;
        if (!cartridges && a.Ingredients.Intersect(b.Ingredients).Any())
            return new($"duplicate:{ids}", Caution, $"{nameA} + {nameB}: the same medicine twice", "Both contain the same active ingredient. Check the total daily dose, or stop one of them.", names, [], "Double dose");
        var label = DrugReference.Between(a.Id, b.Id);
        var quotes = label?.Evidence.Select(Quote).ToArray() ?? [];
        // Low-dose aspirin is an antiplatelet that happens to be an NSAID: it is judged as an antiplatelet.
        if (a.Is("nsaid") && b.Is("nsaid") && !a.Is("antiplatelet") && !b.Is("antiplatelet"))
            return new($"duplicate:{ids}", High, $"{nameA} + {nameB}: two NSAIDs", "Two anti-inflammatory medicines together add side effects and no pain relief. Keep one.", names, quotes, "Stomach bleeding and kidney strain");
        if (OneIsEnough.Any(g => a.Is(g) && b.Is(g)))
            return new($"duplicate:{ids}", Caution, $"{nameA} + {nameB}: two medicines of the same group", "They work in the same way: the second one adds side effects and little else.", names, quotes, "Same group twice");
        var rule = Rules.FirstOrDefault(r => (Hits(r.A, a) && Hits(r.B, b)) || (Hits(r.A, b) && Hits(r.B, a)));
        if (rule is not null)
        {
            if (rule.Guide is { } guide) quotes = [.. quotes, guide.Quote];
            // "Avoid the NSAID" must not read as "stop the aspirin of a heart patient".
            var advice = rule.A.Contains("nsaid") && (a.Id == "aspirin" || b.Id == "aspirin") ? $"{rule.Advice} Aspirin taken for the heart is never stopped without the patient's doctor." : rule.Advice;
            // The label may be stricter than the dental rule; it never makes a rule milder.
            return new($"interaction:{ids}", label?.Says == "contraindicated" ? High : rule.Level, $"{nameA} + {nameB}: {Lower(rule.Effect)}", advice, names, quotes, rule.Effect);
        }
        if (label is null) return null;
        return label.Says switch
        {
            "contraindicated" => new($"interaction:{ids}", High, $"{nameA} + {nameB}: the label says not to combine them", "Read the label text below before you prescribe.", names, quotes, null),
            "avoid" => new($"interaction:{ids}", Caution, $"{nameA} + {nameB}: the label warns about this combination", "Read the label text below before you prescribe.", names, quotes, null),
            _ => new($"interaction:{ids}", Info, $"{nameA} + {nameB}: mentioned in the label", "Read the label text below.", names, quotes, null),
        };
    }

    static string Lower(string s) => s.StartsWith("INR") ? s : char.ToLowerInvariant(s[0]) + s[1..];

    /// <summary>One product as it was written, with the medicines in it; none when the reference does not know it.</summary>
    public sealed record Written(string Name, IReadOnlyList<DrugReference.Drug> Drugs);

    /// <summary>The products behind what was written. A line that names several stands for each of them; one that names none stays, as not known.</summary>
    public static List<Written> Recognise(IEnumerable<string> lines)
    {
        var list = new List<Written>();
        foreach (var line in lines)
        {
            var products = DrugReference.Products(line);
            if (products.Count < 2) list.Add(new(line, products.FirstOrDefault()?.Drugs ?? []));
            else list.AddRange(products.Select(p => new Written(p.Name, p.Drugs)));
        }
        return list;
    }

    /// <summary>
    /// Every finding among these products; with <paramref name="first"/> only pairs that include one of the first n (the new
    /// prescription). What is combined inside one tablet on purpose is not compared with itself.
    /// </summary>
    public static List<Finding> Among(IReadOnlyList<Written> medicines, int? first = null)
    {
        var found = new List<Finding>();
        for (var i = 0; i < Math.Min(first ?? int.MaxValue, medicines.Count); i++)
            for (var j = i + 1; j < medicines.Count; j++)
                foreach (var a in medicines[i].Drugs)
                    foreach (var b in medicines[j].Drugs)
                    {
                        if (Between(a, medicines[i].Name, b, medicines[j].Name) is not { } f || found.Any(x => x.Code == f.Code)) continue;
                        // Two parts of one tablet can meet the other medicine in the same way (Exforge HCT and an NSAID): said once, with the sentences of both.
                        var twin = found.FindIndex(x => x.Title == f.Title);
                        if (twin < 0) found.Add(f);
                        else found[twin] = (Rank(f) < Rank(found[twin]) ? f : found[twin]) with { Quotes = [.. found[twin].Quotes.Union(f.Quotes)] };
                    }
        return [.. found.OrderBy(Rank)];
    }

    static int Rank(Finding f) => f.Level switch { High => 0, Caution => 1, _ => 2 };

    /// <summary>Groups in which an allergy to one member counts for the others, with parts of the words people use for them (between spaces: only the whole word).</summary>
    static readonly (string Tag, string[] Words)[] AllergyGroups =
    [
        ("penicillin", ["penicil", "cillin", "بنسلين", "بنسيلين", "سيلين"]), ("nsaid", ["nsaid", "anti inflammator", "antiinflammator", "aspirin", "أسبرين", "مضاد التهاب", "مضادات الالتهاب", "مضاد للالتهاب"]),
        // "سيفود" is seafood: only beginnings that a cephalosporin has.
        ("cephalosporin", [" cef", " ceph", "سيفا", "سيفت", "سيفوب", "سيفدين", "سيفيب", "سيفبود", "كيفالوسبورين"]), ("macrolide", ["macrolide", "ماكروليد"]),
        // Not sulfates and sulfites, which are something else; "sulfur" is what many people say for sulfa medicines.
        ("sulfonamide", [" sulfa ", "sulfam", "sulfad", "sulfas", "sulfon", "sulfur", " sulpha ", "sulpham", "sulphad", "sulphas", "sulphon", "sulphur", " سلفا ", "سلفام", "سلفاد", "سلفون", " كبريت "]),
        ("tetracycline", ["tetracycline", "تتراسيكلين", "تتراسايكلين"]), ("fluoroquinolone", ["quinolone", "كينولون"]), ("local-anaesthetic", ["anaesthe", "anesthe", " بنج ", "مخدر موضعي", " تخدير "]),
        // Cartridges with a vasoconstrictor contain a sulfite, which keeps it from spoiling.
        ("vasoconstrictor", ["vasoconstrict", "epinephrine", "adrenalin", "sulfite", "sulphite", "bisulfit", "bisulphit", "أدرينالين", "سلفيت", "كبريتيت"]),
        ("opioid", ["opioid", "opiate", "morphine", "مورفين"]),
    ];

    /// <summary>The label of celecoxib rules it out after an allergy to sulfonamides, although it is not one of those antibiotics.</summary>
    static bool In(DrugReference.Drug d, string group) => d.Is(group) || (group == "sulfonamide" && d.Id == "celecoxib");

    static bool Belongs(string allergy, string tag)
    {
        var text = DrugReference.Sentence(allergy);
        return AllergyGroups.Any(g => g.Tag == tag && g.Words.Any(w => text.Contains(DrugReference.Plain(w), StringComparison.Ordinal)));
    }

    /// <summary>The recorded allergy that this medicine belongs to, by group or as the same medicine; null when none.</summary>
    public static string? AllergyConflict(DrugReference.Drug drug, IEnumerable<string> allergies) => allergies.FirstOrDefault(a =>
        AllergyGroups.Any(g => In(drug, g.Tag) && Belongs(a, g.Tag))
        || DrugReference.MatchAll(a).Any(named => named.Ingredients.Intersect(drug.Ingredients).Any()
            || AllergyGroups.Any(g => g.Tag is not "opioid" and not "vasoconstrictor" && named.Is(g.Tag) && In(drug, g.Tag))));

    /// <summary>Penicillins and cephalosporins are related: an allergy to one matters for the other, but does not rule it out.</summary>
    public static string? CrossReaction(DrugReference.Drug drug, IEnumerable<string> allergies)
    {
        var related = drug.Is("cephalosporin") ? "penicillin" : drug.Is("penicillin") ? "cephalosporin" : null;
        return related is null ? null : allergies.FirstOrDefault(a => Belongs(a, related) || DrugReference.MatchAll(a).Any(d => d.Is(related)));
    }

    /// <summary>Whether the medicines were really compared with this allergy: it names a group or a medicine that the reference has.</summary>
    public static bool Understands(string allergy) => AllergyGroups.Any(g => Belongs(allergy, g.Tag)) || DrugReference.MatchAll(allergy).Count > 0;

    /// <summary>Whether a medicine in this line has no US label in the reference, so that no label speaks for it.</summary>
    public static bool ByGroupOnly(string line) => DrugReference.MatchAll(line).Any(d => d.Label is null);

    /// <summary>Clinical risks that follow from what a medicine is, for medicines the clinic's own list does not have.</summary>
    public static IEnumerable<string> RiskFlagsOf(DrugReference.Drug d)
    {
        if (d.Is("anticoagulant") || d.Is("antiplatelet")) yield return Clinic.Domain.RiskFlags.Bleeding;
        if (d.Is("antiresorptive")) yield return Clinic.Domain.RiskFlags.Antiresorptive;
        if (d.Is("immunosuppressant") || d.Is("corticosteroid")) yield return Clinic.Domain.RiskFlags.Immunosuppression;
        if (d.Is("diabetes")) yield return Clinic.Domain.RiskFlags.Diabetes;
    }
}
