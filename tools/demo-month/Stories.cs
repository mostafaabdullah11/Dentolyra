using Clinic.Domain;

namespace DemoMonth;

/// <summary>
/// The reasons people come to this clinic. Every story is a complete, clinically coherent path (complaint, findings, decision,
/// treatment, review) with its own variations. All of it is invented. Nothing here is advice.
/// </summary>
public static partial class Stories
{
    public const string Owner = Worker.Owner;

    /// <summary>One card per kind of patient; the number says how many of them are in a deck. A deck is dealt again and again.</summary>
    public static readonly (string Name, int Cards, string Doctor, Action<Case> Tell)[] Deck =
    [
        // Everyday dentistry
        ("Check-up and cleaning", 6, Owner, CheckUp), ("Small cavities", 6, Owner, SmallCavities), ("Gum inflammation", 3, "rania", BleedingGums), ("Toothache to root canal", 3, Owner, PainToRootCanal),
        ("Broken filling", 2, "layla", BrokenFilling), ("Broken front tooth", 1, "layla", BrokenFrontTooth), ("Night grinding", 1, Owner, NightGrinding), ("Worn teeth", 1, "layla", WornTeeth), ("Sensitive teeth", 1, Owner, SensitiveTeeth),
        ("Smile improvement", 1, "layla", SmileImprovement), ("Loose crown", 1, Owner, LooseCrown), ("Dry mouth in later life", 1, Owner, DryMouthCare), ("Second opinion", 1, Owner, SecondOpinion), ("High filling", 1, "layla", HighFilling),
        // Roots
        ("Molar root canal", 2, "hany", MolarRootCanal), ("Single-visit root canal", 1, "hany", OneVisitRootCanal), ("Root canal again", 1, "hany", RootCanalAgain), ("Saving the pulp", 1, "hany", SavingThePulp), ("Swollen face", 1, "hany", SwollenFace), ("Grey front tooth", 1, "hany", GreyFrontTooth),
        // Braces
        ("Fixed braces", 2, "omar", FixedBraces), ("Aligners", 1, "omar", Aligners), ("Growing child's bite", 1, "omar", GrowingBite), ("Retainers", 1, "omar", RetentionCheck), ("Broken bracket", 2, "omar", RunningBraces), ("Braces question", 1, "omar", BracesQuestion),
        // Implants
        ("Implant", 3, "tarek", ImplantPath), ("Implant crown", 2, "tarek", ImplantCrown), ("Inflamed implant", 1, "tarek", InflamedImplant), ("Implant postponed", 1, "tarek", ImplantPostponed),
        // Crowns and dentures
        ("Crown", 2, "salma", SingleCrown), ("Bridge", 1, "salma", ThreeUnitBridge), ("Veneers", 1, "salma", Veneers), ("Full dentures", 1, "salma", FullDentures), ("Partial denture", 1, "salma", PartialDenture), ("Sore denture", 1, "salma", SoreDenture),
        // Gums
        ("Periodontitis", 3, "rania", Periodontitis), ("Gum surgery", 1, "rania", GumSurgery), ("Painful gum ulcers", 1, "rania", NecrotisingGums), ("Gum maintenance", 1, "rania", GumMaintenance),
        // Children
        ("Child check-up", 3, "mariam", ChildPrevention), ("Decayed baby teeth", 2, "mariam", BabyTeeth), ("Fallen child", 1, "mariam", ChildTrauma), ("Lost baby molar", 1, "mariam", KeepingSpace), ("Frightened child", 1, "mariam", FrightenedChild), ("Teenager's cavities", 1, "mariam", Teenager), ("Toddler", 1, "mariam", Toddler),
        // Surgery
        ("Wisdom tooth", 3, "nada", WisdomTooth), ("Extraction", 2, "nada", Extraction), ("Extraction with blood thinner", 1, "nada", ExtractionOnBloodThinner), ("Dry socket", 1, "nada", DrySocket), ("Jaw cyst", 1, "nada", JawCyst), ("Infected root tip", 1, "nada", RootTipSurgery), ("Tight lip", 1, "nada", TightLip),
        // Oral medicine
        ("White patches", 1, "sherif", LichenPlanus), ("Mouth ulcers", 2, "sherif", MouthUlcers), ("Burning mouth", 1, "sherif", BurningMouth), ("Jaw joint pain", 2, "sherif", JawJoint), ("Red palate under a denture", 1, "sherif", DentureCandida), ("Spot on the tongue", 1, "sherif", SuspiciousSpot), ("Bone medicine", 1, "sherif", BoneMedicine), ("After radiotherapy", 1, "sherif", AfterRadiotherapy),
        // People who did not get further
        ("Did not come", 2, Owner, DidNotCome), ("Called to cancel", 1, Owner, CalledToCancel), ("Registered only", 1, Owner, RegisteredOnly),
    ];

    // ---- Small helpers shared by the stories ----

    private static readonly int[] Molars = [16, 26, 36, 46, 17, 27, 37, 47], Premolars = [14, 15, 24, 25, 34, 35, 44, 45], FirstMolars = [16, 26, 36, 46];
    private static bool Upper(int t) => t / 10 is 1 or 2 or 5 or 6;
    private static bool Right(int t) => t / 10 is 1 or 4 or 5 or 8;
    /// <summary>The general dentist or the colleague for fillings: most people see the owner of the clinic first.</summary>
    private static string Dentist(Case c) => c.Chance(0.8) ? Owner : "layla";

    private static string Bp(Case c)
    {
        var high = c.Health.Conditions.Contains("Hypertension");
        return high ? $"{c.Between(134, 156)}/{c.Between(82, 94)}" : $"{c.Between(108, 128)}/{c.Between(66, 82)}";
    }

    private static string Bpe(Case c, int low, int high) => string.Join(' ', Enumerable.Range(0, 6).Select(_ => c.Between(low, high)));

    /// <summary>Pain relief that fits the patient: nobody gets a medicine that their history speaks against.</summary>
    private static Visit Relief(this Visit v, bool strong = false)
    {
        var h = v.Case.Health;
        var child = v.Case.Who.AgeOn(v.Case.Start) < 14;
        if (child)
        {
            // 15 mg for each kilogram, with syrup of 250 mg in 5 ml.
            var age = v.Case.Who.AgeOn(v.Case.Start);
            var weight = v.Case.Visits.SelectMany(x => x.Records).Select(r => r.Values.GetValueOrDefault("weight")).OfType<int>().DefaultIfEmpty(age < 11 ? 2 * (age + 4) : 3 * age + 7).First();
            var ml = Math.Round(weight * 15 / 50m * 2, MidpointRounding.ToZero) / 2;
            return v.Rx("Paracetamol", $"Syrup 250 mg in 5 ml: {ml.ToString("0.#", System.Globalization.CultureInfo.InvariantCulture)} ml every 6 hours if needed, for {weight} kg. No more than 4 doses in a day.");
        }
        var noNsaid = h.Allergies.Contains("NSAIDs") || h.Medicines.Length > 0 || h.Conditions.Any(x => x is "Bleeding disorder" or "Anticoagulant therapy" or "Pregnancy" or "Heart condition" or "Immunosuppression");
        return noNsaid ? v.Rx("Paracetamol", "500 mg, 2 tablets every 6 hours if needed, for 3 days. No more than 8 tablets in a day.")
            : strong ? v.Rx("Ibuprofen", "400 mg, 1 tablet every 8 hours after food, for 3 days.").Rx("Paracetamol", "500 mg, 2 tablets every 6 hours if the pain is not controlled. No more than 8 tablets in a day.")
            : v.Rx("Ibuprofen", "400 mg, 1 tablet every 8 hours after food if needed, for 3 days.");
    }

    private static Visit Antibiotic(this Visit v) => v.Case.Health.Allergies.Contains("Penicillin")
        ? v.Rx("Clindamycin", "300 mg, 1 capsule every 6 hours for 5 days. Stop and call us if severe diarrhoea starts.")
        : v.Rx("Amoxicillin", "500 mg, 1 capsule every 8 hours for 5 days. Finish the course.");

    /// <summary>The canals of a tooth. The same tooth has the same canals and lengths at every visit.</summary>
    private static object[] Canals(Case c, int tooth, bool filled)
    {
        var d = Player.Dice($"{c.Key}/canals/{tooth}");
        double L(double from, double to) => Math.Round((from + d.NextDouble() * (to - from)) * 2) / 2;
        object Row(string canal, double length, string reference, int file, int taper) => new { canal, length, reference, method = d.Next(3) == 0 ? "Apex locator" : "Both", file, taper, filled };
        var place = tooth % 10;
        if (place >= 6 && Upper(tooth))
        {
            List<object> rows = [Row("MB", L(19, 21), "MB cusp", 25, 6), Row("DB", L(18.5, 20.5), "DB cusp", 25, 6), Row("Palatal", L(20.5, 22.5), "Palatal cusp", 35, 4)];
            if (d.NextDouble() < 0.6) rows.Insert(1, Row("MB2", L(18.5, 20.5), "MB cusp", 25, 4));
            return [.. rows];
        }
        if (place >= 6) return [Row("MB", L(19.5, 21.5), "MB cusp", 25, 6), Row("ML", L(19.5, 21), "ML cusp", 25, 6), Row("Distal", L(19.5, 21.5), "Distobuccal cusp", 35, 4)];
        if (place == 4 && Upper(tooth)) return [Row("Buccal", L(20, 21.5), "Buccal cusp", 30, 4), Row("Palatal", L(19.5, 21), "Palatal cusp", 30, 4)];
        return [Row("Single", place == 3 ? L(25, 27) : place <= 2 && Upper(tooth) ? L(22, 24) : L(20.5, 22.5), place <= 3 ? "Incisal edge" : "Buccal cusp", place <= 3 && Upper(tooth) ? 45 : 35, 4)];
    }

    private static Visit CrownSteps(Case c, int tooth, string material, string shade, int after, string reason, string orderId, bool post = false, bool remake = false)
    {
        var prep = c.See("salma", "Crowns and bridges", after, reason).Says("Broken tooth", "Other").Finds("Fractured restoration").Is("Tooth fracture", "Moderate", tooth)
            .Text($"Core rebuilt, tooth {tooth} prepared for a full crown with a 1 mm chamfer. Digital scan taken, temporary crown in place. Bite and shade checked together with the patient.")
            .Will(tooth, "crown", "", material).Plans("Crown", tooth).Did("Core build-up", tooth)
            .Special("crown", "prosthodontics", "Crown", [tooth], "Impression", new { material, toothShade = shade, margin = "Chamfer", marginPosition = "At the gum", core = post ? "Fibre post" : "Composite", provisional = "Chairside", impression = "Digital scan", biteRecord = "Digital scan", lab = Shop.Ceramics }, null, 14)
            .Order(orderId, Shop.Ceramics, "Crown", [tooth], material, shade, "Natural contacts, light contact in the bite. Please keep the marginal ridges at the same height as the neighbours.", c.Between(6, 8), material == "Lithium disilicate" ? 1150 : 950)
            .Uses("Composite, shade A2").Back(9);
        if (remake) prep.Orders[^1] = prep.Orders[^1] with { Instructions = "Shade as in the photo. Light contact in the bite." };
        return prep;
    }

    private static Visit CrownFit(Case c, int tooth, string material, int after, string orderId) =>
        c.See("salma", "Crowns and bridges", after, "Fit the new crown").Says("Other").Finds("No visible abnormality").Is("Tooth fracture", "Mild", tooth)
            .Text($"Crown {tooth} tried in: edges closed, contacts hold floss, colour liked by the patient. Cemented under cotton-roll isolation, excess removed, bite adjusted once.")
            .Made(tooth, "crown", "", material).Did("Crown", tooth).Fit(orderId).Uses("Resin cement")
            .Special("crown", "prosthodontics", "Crown", [tooth], "Fitted", new { material, fit = "Good", contacts = "Good", occlusion = c.One("Good", "Adjusted"), appearance = "Yes", cement = material == "Lithium disilicate" ? "Resin cement" : "Resin-modified glass ionomer", excessRemoved = true }, "Clean along the gum every evening, floss once a day.", null, "Completed");

    /// <summary>Six readings per tooth. Severity 0 is healthy, 1 inflamed gums, 2 moderate and 3 severe loss of support.</summary>
    private static PerioChart Gums(Case c, int severity, IEnumerable<int> missing, string note, PerioChart? before = null)
    {
        var gone = missing.ToHashSet();
        var teeth = new List<PerioTooth>();
        foreach (var tooth in Fdi.Adult.Where(t => t % 10 != 8 && !gone.Contains(t)))
        {
            var t = new PerioTooth { Tooth = tooth };
            var old = before?.Teeth.FirstOrDefault(x => x.Tooth == tooth);
            var molar = tooth % 10 >= 6;
            var bad = severity >= 2 && c.Chance(severity == 3 ? (molar ? 0.75 : 0.45) : molar ? 0.55 : 0.25);
            for (var s = 0; s < 6; s++)
            {
                var between = Perio.Interdental.Contains(s);
                int pd, recession;
                bool bleeding, plaque;
                if (old is not null)
                {
                    // After cleaning: deep readings come down by a third to a half, partly because the gum shrinks a little.
                    var was = old.Pd[s] ?? 2;
                    pd = was >= 7 ? was - c.Between(2, 3) : was >= 5 ? was - c.Between(1, 3) : was == 4 ? c.Between(2, 3) : was;
                    recession = (old.Recession[s] ?? 0) + (was >= 5 ? 1 : 0);
                    bleeding = pd >= 5 ? c.Chance(0.55) : c.Chance(0.1);
                    plaque = c.Chance(between ? 0.2 : 0.08);
                }
                else
                {
                    pd = bad && between ? c.Between(severity == 3 ? 5 : 4, severity == 3 ? 8 : 6) : bad ? c.Between(3, 4) : severity == 0 ? c.Between(1, 3) : between ? c.Between(2, severity == 1 ? 4 : 3) : c.Between(1, 3);
                    recession = bad ? c.Between(0, severity == 3 ? 3 : 1) : severity == 1 ? -c.Between(1, 2) : -c.Between(0, 2);
                    bleeding = c.Chance(severity == 0 ? 0.05 : pd >= 4 ? 0.8 : severity == 1 ? 0.35 : 0.25);
                    plaque = c.Chance(severity == 0 ? 0.08 : between ? 0.6 : 0.3);
                }
                (t.Pd[s], t.Recession[s], t.Bleeding[s], t.Plaque[s]) = (pd, recession, bleeding, plaque);
                t.Suppuration[s] = old is null && pd >= 7 && c.Chance(0.35);
            }
            var deepest = t.Pd.Max() ?? 0;
            if (deepest >= 7 && !molar) t.Mobility = 1;
            else if (deepest >= 8) t.Mobility = c.Between(1, 2);
            var entrances = Perio.FurcationSites(tooth).Length;
            if (entrances > 0 && molar && deepest >= 6) t.Furcation = [.. Enumerable.Range(0, entrances).Select(_ => (int?)c.Between(0, deepest >= 8 ? 2 : 1))];
            teeth.Add(t);
        }
        return new() { Teeth = teeth, Note = note };
    }

    private static int[] MissingTeeth(Case c) => [.. c.Snapshot().Where(x => x.Value.Any(f => f.Condition is "missing" or "unerupted" or "implant" or "pontic")).Select(x => x.Key)];

    /// <summary>The checks before any operation, the same for every surgeon.</summary>
    private static object Operation(Case c, string anaesthesia, string drug, double cartridges, string flap, bool bone, bool cut, string sutures, int minutes, string[]? trouble = null, bool sample = false)
    {
        var values = new Dictionary<string, object?>
        {
            ["checks"] = new[] { "Right patient", "Right site", "Allergies checked", "X-ray on screen" }, ["surgeryAnaesthesia"] = anaesthesia, ["drug"] = drug, ["cartridges"] = cartridges, ["flap"] = flap,
            ["surgerySutures"] = sutures, ["duration"] = minutes, ["bleedingControl"] = "Controlled", ["aftercare"] = true,
        };
        if (bone) values["boneRemoved"] = true;
        if (cut) values["sectioned"] = true;
        if (trouble is not null) values["complications"] = trouble;
        if (sample) values["sampleSent"] = "today";
        return values;
    }
}
