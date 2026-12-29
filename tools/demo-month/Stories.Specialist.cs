using Clinic.Domain;

namespace DemoMonth;

/// <summary>Braces, implants, gums, children, surgery and oral medicine.</summary>
public static partial class Stories
{
    // ---------------- Braces and aligners ----------------

    private static void FixedBraces(Case c)
    {
        var young = c.Chance(0.6);
        if (young) c.Child(12, 16); else c.Adult(18, 29);
        c.With(c.One(Medical.Healthy, Medical.Healthy, Medical.MildAsthma));
        var (upper, lower, overjet) = (c.Between(3, 8), c.Between(2, 7), c.Between(3, 8));
        var second = overjet >= 6;
        var pull = upper >= 7;
        var v = c.See("omar", "Orthodontic consultation", 0, c.One("Crooked front teeth", "Wants braces", "Teeth stick out", "Teeth are crowded and hard to clean"));
        if (young) foreach (var t in new[] { 18, 28, 38, 48 }) v.Has(t, "unerupted"); else c.OldWork(v);
        v.Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Moderate").Exam(young ? null : Bp(c), null, c.One("Good", "Fair"), null)
            .Text($"{(second ? "Upper front teeth forward" : "Crowding in both jaws")}, face in balance, healthy gums. Fixed braces for about {(pull ? 22 : 18)} months{(pull ? ", with removal of the upper first premolars" : ", no teeth need to come out")}. Cleaning around braces shown on a model{(young ? "; the parent was present all the time" : "")}.")
            .Special("braces", "orthodontics", "Fixed braces", [], "Assessment", new
            {
                overjet, overbite = c.Between(2, 5), crowdingUpper = upper, crowdingLower = lower, molarRight = second ? "Class II" : "Class I", molarLeft = second ? "Class II" : "Class I", canineRight = second ? "Class II" : "Class I", canineLeft = second ? "Class II" : "Class I",
                midline = c.One("Coincident", "Lower shifted right", "Upper shifted left"), skeletal = second ? "Class II" : "Class I", incisorClass = second ? "Class II division 1" : "Class I", iotn = c.One("3", "4"), sna = c.Between(79, 84), snb = c.Between(75, 80),
                aims = "Straight front teeth, normal bite, easy cleaning.", plannedMonths = pull ? 22 : 18, extractions = pull ? "14 and 24" : "none",
            }).Scan("upper").Scan("lower")
            .Offers(new("Straight teeth with fixed braces", young ? "Explained to the patient and the parent together." : null,
            [
                new("Fixed metal braces", true, "Works without the need to remember anything. Suits this crowding best.", "Extra cleaning, a visit every four to five weeks, a retainer for years after.", [(1, "High", "Cleaning / scaling", null, 1, null), .. pull ? [(1, "High", "Simple extraction", 14, 1, "Together with 24"), (1, "High", "Simple extraction", (int?)24, 1, null)] : Array.Empty<(int, string, string, int?, int, string?)>(), (2, "Routine", "Orthodontic appliance fitted", null, 18, "About 18 months"), (4, "Routine", "Retainers", null, 2, null)]),
                new("Clear aligners", false, "Nearly invisible, removed for eating.", "Must be worn 22 hours a day. Higher cost.", [(2, "Routine", "Clear aligner treatment", null, 12, "28 aligners, about 12 months")]),
            ], c.Chance(0.85) ? 0 : null)).Back(10);
        c.Pays = Pays.Plan;
        if (v.Talk!.Accept is null) return;
        if (pull)
        {
            var x = c.See("nada", "Oral surgery", c.Between(4, 7), "Remove two premolars before braces").Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Moderate", 14)
                .Text("Both upper first premolars removed as written in the letter from Dr. Omar. Quick, no root left behind. Biting on gauze for 30 minutes, soft food today.")
                .Special("premolars", "oral-surgery", "Simple extraction", [14, 24], "Assessment", new { indication = new[] { "Orthodontic" }, asa = "I", risks = new[] { "Pain and swelling", "Bleeding", "Infection" }, consent = "Signed" })
                .Special("premolars", "oral-surgery", "Simple extraction", [14, 24], "Operation", Operation(c, "Local", "Articaine 4% with adrenaline 1:200,000", 2, "None", false, false, "None", 20))
                .Did("Simple extraction", 14, 24).Uses("Articaine 4% cartridges", 2).Relief().Back(7);
            x.Made(14, "extraction").Made(24, "extraction");
        }
        c.See("omar", "Orthodontic consultation", c.Between(7, 12), "Fit the braces").Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Moderate")
            .Text("Brackets on all teeth up to the first molars, thin first wires. Checked that no wire end scratches. Wax and a small brush given. Pain for three days is normal.")
            .Special("braces", "orthodontics", "Fixed braces", [], "Appliance fitted", new { bracketSystem = c.One("Metal", "Metal", "Ceramic", "Self-ligating"), slot = "0.022", consentSigned = true, wireUpper = "0.014 NiTi", wireLower = "0.014 NiTi", elastics = "None" }, null, 35).Did("Orthodontic appliance fitted").Uses("Bracket kit, metal").Uses("Orthodontic wires, assorted").Back(32);
        string[] wires = ["0.016 NiTi", "0.016×0.022 NiTi", "0.018×0.025 NiTi", "0.019×0.025 steel"];
        for (var n = 0; n < wires.Length; n++)
            c.See("omar", "Follow-up visit", c.Between(28, 35), "Braces: monthly visit").Says(n == 0 ? "Other" : "Routine check-up").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild")
                .Text(c.One("Front teeth are already straighter. Cleaning is good, one area shown again.", "Wires changed, all brackets hold. A little plaque near the gum on the left.", "Teeth move as planned. New elastics chosen by colour."))
                .Special("braces", "orthodontics", "Fixed braces", [], n < 3 ? "Aligning" : "Space and bite correction", new { overjet = Math.Max(2, overjet - n), crowdingUpper = Math.Max(0, upper - 2 * (n + 1)), crowdingLower = Math.Max(0, lower - 2 * (n + 1)), wireUpper = wires[n], wireLower = wires[Math.Max(0, n - 1)], elastics = n > 1 && second ? "Class II" : "None", hygiene = c.One("Good", "Fair", "Good") }, null, 35)
                .Uses("Orthodontic wires, assorted").WithoutCharge("Included in the braces").Back(32);
    }

    private static void Aligners(Case c)
    {
        c.Adult(21, 38).With(Medical.Healthy);
        const string kind = "Clear aligners";
        var total = c.Between(18, 30);
        var v = c.See("omar", "Orthodontic consultation", 0, c.One("Wants straight teeth without visible braces", "Teeth moved again after braces years ago"));
        c.OldWork(v);
        v.Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild").Exam(Bp(c), c.Between(60, 78), "Good", Bpe(c, 0, 1))
            .Text("Mild crowding in both jaws, bite is fine. Suitable for aligners if worn 22 hours a day. Planned movement shown on the screen.")
            .Special("aligners", "orthodontics", kind, [], "Assessment", new { overjet = 3, overbite = 3, crowdingUpper = 3, crowdingLower = 4, molarRight = "Class I", molarLeft = "Class I", skeletal = "Class I", incisorClass = "Class I", iotn = "2", aims = "Straight front teeth, bite unchanged.", plannedMonths = 10, extractions = "none" })
            .Scan("upper").Scan("lower")
            .Offers(new("Clear aligners for both jaws", null, [new($"{total} aligners", true, "Hardly visible, removed for eating and brushing.", "Works only when worn 22 hours a day. A retainer at night afterwards.", [(2, "Elective", "Clear aligner treatment", null, 10, $"{total} aligners, changed every 10 days"), (4, "Routine", "Retainers", null, 1, null)])], 0)).Back(21);
        c.See("omar", "Orthodontic consultation", c.Between(18, 24), "Start the aligners").Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild")
            .Text("Small attachments bonded, first aligner clicks in place. The patient practised taking it out. Change every ten days, always in the evening.")
            .Special("aligners", "orthodontics", kind, [], "Appliance fitted", new { appliance = "Clear aligners, both jaws", consentSigned = true, alignerNow = 1, alignerTotal = total, attachments = "13, 23, 34, 44", alignerFit = "Good" }, null, 30).Did("Clear aligner treatment").Back(30);
        for (var n = 1; n <= 3; n++)
            c.See("omar", "Follow-up visit", c.Between(28, 32), "Aligner check").Says("Routine check-up").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild")
                .Text(c.One("Fit is tight everywhere, no gaps. Next three aligners given.", "Small gap at 22: bite on the soft roll for five minutes a day.", "Worn 21 hours a day by own account. Good progress in the lower front."))
                .Special("aligners", "orthodontics", kind, [], "Aligner review", new { alignerNow = 1 + 3 * n, alignerTotal = total, alignerFit = c.One("Good", "Small gap", "Good"), wearHours = c.Between(20, 22), hygiene = "Good" }, null, 30).WithoutCharge("Included in the aligner treatment").Back(30);
        c.Pays = c.One(Pays.Plan, Pays.Half);
    }

    private static void GrowingBite(Case c)
    {
        c.Child(9, 12).With(Medical.Healthy);
        const string kind = "Removable or functional appliance";
        var v = c.See("omar", "Orthodontic consultation", 0, "Upper front teeth stick out, school dentist sent a letter");
        foreach (var t in new[] { 13, 23, 35, 45 }) v.Has(t, "unerupted");
        v.Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Moderate").Exam(null, null, "Fair", null)
            .Text("Lower jaw sits too far back and the child is still growing. A removable appliance worn afternoon and night uses that growth. Photos of the face explained to the parent. The appliance only helps if it is worn.")
            .Special("growth", "orthodontics", kind, [], "Assessment", new { overjet = 9, overbite = 5, crowdingUpper = 1, crowdingLower = 1, molarRight = "Class II", molarLeft = "Class II", skeletal = "Class II", incisorClass = "Class II division 1", iotn = "4", habits = new[] { "Lip biting" }, anb = 6.5, aims = "Bring the lower jaw forward while the child grows.", plannedMonths = 12, extractions = "none" })
            .Scan("upper").Scan("lower").Order("twin", Shop.Ortho, "Orthodontic appliance", [], "Acrylic", null, "Twin block, bite taken 6 mm forward.", 9, 900)
            .Offers(new("Guide the growth of the lower jaw", "Explained to the child and the parent together.", [new("Twin block appliance", true, "Uses the growth of the next year. Often shortens later braces.", "Speech is unclear for a week. Needs 14 to 16 hours a day.", [(2, "High", "Functional appliance", null, 8, "About 12 months")])], 0)).Back(12);
        c.See("omar", "Orthodontic consultation", 12, "Fit the appliance").Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Moderate")
            .Text("Appliance fits, clasps adjusted. The child can place it alone and read aloud with it. A chart for the fridge to tick the hours.").Special("growth", "orthodontics", kind, [], "Appliance fitted", new { appliance = "Twin block", consentSigned = true }, null, 28).Did("Functional appliance").Fit("twin").Back(28);
        for (var n = 1; n <= 3; n++)
            c.See("omar", "Follow-up visit", c.Between(27, 33), "Check the appliance").Says("Routine check-up").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild")
                .Text(c.One("Chart shows about 14 hours a day. The front teeth are closer already.", "A sore under the tongue side was eased. Proud of the full chart."))
                .Special("growth", "orthodontics", kind, [], "Appliance review", new { overjet = 9 - 1.5 * n, wearHours = c.Between(12, 15), hygiene = "Good" }, null, 30).WithoutCharge("Included in the appliance").Back(30);
        c.Pays = c.One(Pays.Half, Pays.Plan);
    }

    private static void RetentionCheck(Case c)
    {
        c.Adult(17, 27).With(Medical.Healthy);
        var v = c.See("omar", "Orthodontic consultation", 0, "Braces were removed elsewhere, lost the retainer");
        c.OldWork(v);
        v.Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild").Exam(Bp(c), null, "Good", Bpe(c, 0, 1))
            .Text("Braces ended about a year ago in another clinic. The lower front teeth have started to move, less than 1 mm. Thin wire bonded behind them, scan for a clear upper retainer.")
            .Special("retainer", "orthodontics", "Fixed braces", [], "Retention", new { retainerUpper = "Clear removable", retainerLower = "Bonded", retainerWear = "Nights only", stability = "Small relapse", hygiene = "Good" }, null, 90).Scan("upper")
            .Order("clear", Shop.Ortho, "Orthodontic appliance", [], "Clear plastic", null, "Clear upper retainer, 1 mm.", 4, 350).Plans("Retainers").Back(6);
        c.See("omar", "Follow-up visit", c.Between(5, 7), "Collect the clear retainer").Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild")
            .Text("Retainer fits. Every night for the first year, then most nights. Never in hot water.").Special("retainer", "orthodontics", "Fixed braces", [], "Retention", new { retainerUpper = "Clear removable", retainerLower = "Bonded", retainerWear = "Nights only", stability = "Stable" }, null, 180).Did("Retainers").Fit("clear").Back(180);
    }

    /// <summary>Someone whose braces were fitted before this clinic opened and who now comes here every month.</summary>
    private static void RunningBraces(Case c)
    {
        if (c.Chance(0.6)) c.Child(13, 17); else c.Adult(18, 26);
        c.With(Medical.Healthy);
        var v = c.See("omar", "Orthodontic consultation", 0, c.One("Moved to Cairo, needs someone to continue the braces", "A bracket came off and the wire pokes the cheek"));
        v.Has(18, "unerupted").Has(28, "unerupted");
        var tooth = c.One(15, 25, 35, 45, 13, 43);
        v.Says("Other").Finds("Tenderness").Is("Occlusion / orthodontic", "Mild", tooth).Exam(null, null, "Fair", null, sores: ("Buccal mucosa", "Small sore from the wire, 3 mm."))
            .Text($"Braces have been in place for about a year. Bracket on {tooth} was loose: bonded again. Wire end shortened. Records from the other clinic were copied. The treatment continues here every month.")
            .Special("braces", "orthodontics", "Fixed braces", [], "Space and bite correction", new { overjet = c.Between(3, 5), overbite = 3, wireUpper = "0.018×0.025 NiTi", wireLower = "0.016×0.022 NiTi", elastics = "None", brokenBrackets = tooth.ToString(), hygiene = "Fair" }, null, 30).Did("Bracket replaced", tooth).Uses("Orthodontic wires, assorted").Back(30);
        for (var n = 0; n < 3; n++)
            c.See("omar", "Follow-up visit", c.Between(27, 34), "Braces: monthly visit").Says("Routine check-up").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild")
                .Text(c.One("Spaces almost closed. Elastics at night from now on.", "All brackets hold. Wires changed to steel.", "Better cleaning than last month, praised for it."))
                .Special("braces", "orthodontics", "Fixed braces", [], n < 2 ? "Space and bite correction" : "Finishing", new { overjet = 3, wireUpper = "0.019×0.025 steel", wireLower = n == 0 ? "0.018×0.025 NiTi" : "0.019×0.025 steel", elastics = "Class II", hygiene = c.One("Good", "Fair") }, null, 30).Did("Bracket replaced").Back(30);
    }

    private static void BracesQuestion(Case c)
    {
        c.Child(7, 10).With(Medical.Healthy);
        var v = c.See("omar", "Orthodontic consultation", 0, "Parent asks if braces are needed");
        foreach (var t in new[] { 13, 23, 14, 24, 34, 44, 35, 45 }) v.Has(t, "unerupted");
        v.Says("Routine check-up").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild").Exam(null, null, "Good", null)
            .Text("Gap between the front teeth is normal at this age and usually closes when the canines come. Nothing to do now. Look again in a year.")
            .Special("question", "orthodontics", "Fixed braces", [], "Assessment", new { overjet = 3, overbite = 3, molarRight = "Class I", molarLeft = "Class I", skeletal = "Class I", iotn = "1", extractions = "none", aims = "Watch the eruption." }, "No treatment now.", 365, "Completed").Back(365);
    }

    // ---------------- Implants ----------------

    private static void ImplantPath(Case c)
    {
        c.Adult(28, 62).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Hypertension, Medical.Thyroid));
        var tooth = c.One(36, 46, 16, 26, 14, 24, 45, 35);
        var molar = tooth % 10 >= 6;
        var graft = c.Chance(0.35);
        var (item, diameter, length) = molar ? ("Implant 4.5 × 10 mm", 4.5, 10.0) : tooth % 10 == 4 ? ("Implant 3.5 × 11.5 mm", 3.5, 11.5) : ("Implant 4.0 × 10 mm", 4.0, 10.0);
        var v = c.See("tarek", "Implant consultation", 0, c.One("Missing tooth, asks about an implant", "Lost a back tooth last year", "Does not want a bridge"));
        v.Has(tooth, "missing");
        c.OldWork(v, tooth);
        v.Says("Other").Finds("Radiographic finding").Is("Other", "Mild", tooth).Exam(Bp(c), c.Between(64, 84), "Good", Bpe(c, 0, 2))
            .Text($"Gap at {tooth} fully healed. X-ray and 3D scan from the imaging centre reviewed together with the patient. {(graft ? "The ridge is a little narrow, a small bone graft at the same time." : "Enough bone, no graft needed.")} Steps, time and costs explained.")
            .Special("implant", "implants", "Dental implant", [tooth], "Planning", new { boneWidth = graft ? 5.5 : c.Between(7, 9), boneHeight = c.Between(12, 16), boneDensity = c.One("D2", "D3"), nerveDistance = c.Between(3, 6), imagingReviewed = true, timing = "Healed site (type 4)", smoking = "Non-smoker", risksExplained = true })
            .Plans("Implant placement", tooth).Will(tooth, "implant").XRay(tooth, "Bone at the gap", dicom: c.Chance(0.3))
            .Offers(new($"Replace the missing tooth {tooth}", null,
            [
                new("Implant and crown", true, "The neighbouring teeth stay untouched. Feels like an own tooth.", "Small operation, about three months until the crown.", [(3, "Routine", "Implant placement", tooth, 1, graft ? "With a small bone graft" : null), (3, "Routine", "Implant crown", tooth, 2, "About three months later")]),
                new("Bridge", false, "Ready in two weeks.", "Two healthy neighbours must be prepared.", [(2, "Routine", "Bridge", tooth, 2, null)]),
            ], c.Chance(0.85) ? 0 : null)).Back(14);
        c.Pays = c.One(Pays.Plan, Pays.Advance);
        if (v.Talk!.Accept is null) return;
        var op = c.See("tarek", "Implant placement", c.Between(8, 16), $"Place the implant at {tooth}").Says("Other").Finds("No visible abnormality").Is("Other", "Moderate", tooth).Exam(Bp(c), c.Between(66, 88), null, null)
            .Text($"Local anaesthetic, small cut, implant placed with good hold. {(graft ? "Graft and membrane on the outer side." : "Bone was firm.")} Closed without tension. Cool packs today, soft food for a week, no smoking.")
            .Special("implant", "implants", "Dental implant", [tooth], "Placement", new { system = "NovaBone Conical", lot = "stock:" + item, diameter, length, torque = c.Between(32, 45), graft = graft ? "Animal bone" : "None", membrane = graft ? "Resorbable" : "None", sinusLift = "None", healingPart = graft ? "Cover screw" : "Healing abutment", guided = c.Chance(0.5), isq = c.Between(68, 76) }, null, 8)
            .Did("Implant placement", tooth).Made(tooth, "implant").XRay(tooth, "Implant in position", dicom: c.Chance(0.4), after: true).Uses(item).Uses("Articaine 4% cartridges", 2).Uses("Resorbable suture 4-0", 2).Antibiotic().Relief(strong: true).Rx("Chlorhexidine 0.12% mouthwash", "Rinse gently with 15 ml twice a day for 10 days, starting tomorrow.").Back(8);
        if (graft) op.Did("Bone graft", tooth).Uses("Bone graft granules 0.5 g").Uses("Collagen membrane 15 × 20 mm");
        c.See("tarek", "Follow-up visit", c.Between(7, 10), "Remove the stitches").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth)
            .Text("Gum closed, very little swelling, no numbness. Stitches removed. The bone now needs about three months.").Special("implant", "implants", "Dental implant", [tooth], "Healing check", new { softTissue = "Normal" }, null, 42).WithoutCharge("Included in the implant").Back(42);
        c.See("tarek", "Follow-up visit", c.Between(38, 45), "Check the implant").Says("Routine check-up").Finds("No visible abnormality").Is("Other", "Mild", tooth)
            .Text("Firm, dry gum. Stability is rising. Impression for the crown can be taken in about six weeks.").Special("implant", "implants", "Dental implant", [tooth], "Healing check", new { isq = c.Between(74, 80), softTissue = "Normal" }, null, 42).WithoutCharge("Included in the implant").Back(42);
    }

    private static void ImplantCrown(Case c)
    {
        c.Adult(34, 60).With(c.One(Medical.Healthy, Medical.Hypertension));
        var tooth = c.One(46, 36, 25, 15);
        var v = c.See("tarek", "Implant consultation", 0, "Has an implant from another clinic, the crown is still missing");
        v.Has(tooth, "implant", "", null, null, "Placed in another clinic in summer");
        c.OldWork(v, tooth);
        v.Says("Other").Finds("Radiographic finding").Is("Other", "Mild", tooth).Exam(Bp(c), c.Between(64, 82), "Good", Bpe(c, 0, 1))
            .Text("Implant placed abroad about four months ago, papers and sticker brought along. Bone is level with the implant. Opened with a small cut, healing part placed. Scan for the crown in two weeks.")
            .Special("crown", "implants", "Dental implant", [tooth], "Uncovering", new { isq = c.Between(74, 81), softTissue = "Normal" }, null, 14).Did("Implant uncovering", tooth).XRay(tooth, "Bone around the implant").Back(14);
        c.See("tarek", "Crowns and bridges", c.Between(12, 15), "Scan for the implant crown").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth)
            .Text("Gum is calm around the healing part. Digital scan with a scan body, colour A3. Screw-held crown ordered.").Plans("Implant crown", tooth).Scan(Upper(tooth) ? "upper" : "lower")
            .Order("implantcrown", Shop.Ceramics, "Implant crown", [tooth], "Zirconia", "A3", "Screw-held, hole in the middle of the biting surface. Light contacts.", 9, 1900).Back(12);
        c.See("tarek", "Crowns and bridges", c.Between(11, 14), "Fit the implant crown").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth)
            .Text("Crown seated, checked on an X-ray, tightened and closed. Bite slightly lighter than on the neighbours. Clean with floss under the crown.").Special("crown", "implants", "Dental implant", [tooth], "Crown fitted", new { retention = "Screw", abutment = "Titanium base 1.5 mm", crownMaterial = "Zirconia", shade = "A3", finalTorque = 35, seatingChecked = true, biteChecked = true }, null, 180)
            .Did("Implant crown", tooth).Made(tooth, "crown", "", "Zirconia").XRay(tooth, "Crown seated on the implant", after: true).Fit("implantcrown").Back(180);
        c.Pays = c.One(Pays.Advance, Pays.Half);
    }

    private static void InflamedImplant(Case c)
    {
        c.Adult(44, 66).With(c.One(Medical.Smoker, Medical.Diabetes));
        var tooth = c.One(36, 46, 26);
        var v = c.See("tarek", "Implant consultation", 0, "Bleeding and bad taste around an old implant");
        v.Has(tooth, "implant").Has(tooth, "crown", "", "Metal-ceramic");
        c.OldWork(v, tooth);
        v.Says("Bleeding gums", "Swelling").Finds("Gingival inflammation", "Radiographic finding").Is("Periodontal condition", "Moderate", tooth).Exam(Bp(c), c.Between(70, 88), "Poor", Bpe(c, 2, 3))
            .Text("Implant from 2018. Deep, bleeding pocket with a little pus and bone loss on the X-ray. Cleaned with plastic-coated tips and rinsed. Smoking and cleaning discussed openly: both decide how long the implant stays.")
            .Special("care", "implants", "Dental implant", [tooth], "Maintenance", new { implantProbing = 7, boneLoss = 2.5, implantBleeding = true, implantPus = true, implantDiagnosis = "Peri-implantitis" }, null, 42).Did("Implant cleaning", tooth).XRay(tooth, "Bone loss around the implant", dicom: true).Uses("Chlorhexidine mouthwash").Rx("Chlorhexidine 0.12% mouthwash", "Rinse with 15 ml twice a day for 14 days.").Back(40);
        c.See("tarek", "Follow-up visit", c.Between(36, 44), "Check the implant again").Says("Bleeding gums").Finds("Gingival inflammation").Is("Periodontal condition", "Moderate", tooth)
            .Text("Less bleeding, no pus. The pocket is still 5 mm. Cleaned again. If it is not calm in three months, a small operation to clean the surface is planned.").Special("care", "implants", "Dental implant", [tooth], "Maintenance", new { implantProbing = 5, boneLoss = 2.5, implantBleeding = true, implantDiagnosis = "Peri-implantitis" }, null, 90).Did("Implant cleaning", tooth).Back(90);
    }

    private static void ImplantPostponed(Case c)
    {
        c.Adult(48, 64).With(Medical.DiabetesPoor);
        var tooth = c.One(36, 46);
        var v = c.See("tarek", "Implant consultation", 0, "Wants two implants as soon as possible");
        v.Has(tooth, "missing").Has(tooth - 1, "missing");
        c.OldWork(v, tooth, tooth - 1);
        v.Says("Other").Finds("Gingival inflammation").Is("Other", "Moderate", tooth).Exam(Bp(c), c.Between(74, 90), "Poor", Bpe(c, 2, 3))
            .Text("Sugar is not controlled and the gums are inflamed: an implant now has a high risk of failing. Agreed order: gum treatment first, letter to the physician, new blood test in three months, then plan again.")
            .Special("wait", "implants", "Dental implant", [tooth], "Planning", new { boneWidth = 7, boneHeight = 13, imagingReviewed = true, smoking = "Under 10 a day", timing = "Healed site (type 4)", risksExplained = true }, "Postponed until HbA1c is below 7.5%.", 90, "Stopped", "Diabetes not controlled yet")
            .Refer("General medical review", "Implants are planned. HbA1c was 8.9%. Please let us know when it is below 7.5%.").Refer("Periodontics", "Inflamed gums before implant treatment.").XRay(tooth, "Bone at the gap").Back(90);
        c.See("rania", "Cleaning & prevention", c.Between(5, 10), "Gum treatment before implants").Says("Bleeding gums").Finds("Gingival inflammation").Is("Periodontal condition", "Moderate").Perio(Gums(c, 2, MissingTeeth(c), "Before implant planning."))
            .Text("Moderate pockets at the molars. Cleaning above the gum today, deep cleaning in two visits after New Year if the sugar allows.")
            .Special("gums", "periodontics", "Periodontal care", [], "Examination and diagnosis", new { perioDiagnosis = "Periodontitis", perioStage = "II", perioGrade = "C", extent = "Generalised", smoking = "Under 10 a day", hba1c = 8.9 }, null, 21).Did("Cleaning / scaling").Plans("Scaling and root planing").Back(28);
    }

    // ---------------- Gums ----------------

    private static void Periodontitis(Case c)
    {
        var severe = c.Chance(0.5);
        c.Adult(38, 64).With(c.One(Medical.Smoker, Medical.Diabetes, Medical.Healthy, Medical.Hypertension));
        var (stage, grade) = (severe ? "III" : "II", c.Health == Medical.Healthy ? "B" : c.One("B", "C"));
        var smoking = c.Health == Medical.Smoker ? "10 or more a day" : "Non-smoker";
        var v = c.See("rania", "Dental consultation", 0, c.One("Teeth feel loose and gums bleed", "Gums are going back, teeth look longer", "Bad breath, was told about gum disease"));
        if (severe) v.Has(c.One(17, 27, 38), "missing");
        c.OldWork(v);
        foreach (var t in new[] { 31, 41 }.Where(c.IsFree)) v.Has(t, "watch", "", null, null, "Slightly mobile");
        var before = Gums(c, severe ? 3 : 2, MissingTeeth(c), severe ? "Deep pockets at the molars, several with openings between the roots." : "Pockets mostly between the back teeth.");
        v.Says("Bleeding gums").Finds("Gingival inflammation", "Radiographic finding").Is("Periodontal condition", severe ? "Severe" : "Moderate").Exam(Bp(c), c.Between(66, 88), "Poor", severe ? "3 3 4 4 2 3" : "3 2 3 3 2 3").Perio(before)
            .Text($"Full chart of six points on every tooth. Stage {stage} gum disease. Explained with the chart on the screen that it can be stopped but lost bone does not come back. {(smoking == "Non-smoker" ? "Home cleaning comes first." : "Smoking doubles the risk; ready to cut down.")}")
            .Special("gums", "periodontics", "Periodontal care", [], "Examination and diagnosis", new { perioDiagnosis = "Periodontitis", perioStage = stage, perioGrade = grade, extent = "Generalised", stability = "Unstable", teethLost = severe ? 1 : 0, smoking, localFactors = new[] { "Calculus", "Food trapping" } })
            .Plans("Scaling and root planing").Plans("Scaling and root planing").Did("Cleaning / scaling").XRay(c.One(16, 26, 36, 46), "Bone level at the molars", bitewing: true, dicom: c.Chance(0.3)).Explains("gum disease").Back(7);
        string[][] sides = [["Upper right", "Lower right"], ["Upper left", "Lower left"]];
        for (var n = 0; n < 2; n++)
            c.See("rania", "Scaling and root planing", c.Between(5, 9), n == 0 ? "Deep cleaning, right side" : "Deep cleaning, left side").Says("Bleeding gums").Finds("Gingival inflammation").Is("Periodontal condition", severe ? "Severe" : "Moderate")
                .Text(n == 0 ? "Right side cleaned below the gum under local anaesthetic. Hard deposits on the lower molars. Uses the small brushes, colours remembered." : "Left side finished. The right side already bleeds far less. New chart in about six weeks.")
                .Special("gums", "periodontics", "Periodontal care", [], "Step 2: Cleaning below the gum", new { quadrants = sides[n], instruments = new[] { "Ultrasonic", "Hand" }, anaesthesia = "Local" }, null, n == 0 ? 7 : 42).Did("Scaling and root planing").Uses("Lidocaine 2% cartridges", 2).Back(n == 0 ? 7 : 42);
        c.See("rania", "Dental consultation", c.Between(40, 48), "New gum chart after deep cleaning").Says("Routine check-up").Finds("Gingival inflammation").Is("Periodontal condition", "Moderate").Perio(Gums(c, severe ? 3 : 2, MissingTeeth(c), "Six weeks after deep cleaning.", before))
            .Text($"Compared side by side with the first chart: pockets are clearly shallower and most bleeding is gone. {(severe ? "Two deep places at the lower molars stay: small operation discussed." : "Maintenance every three months.")}")
            .Special("gums", "periodontics", "Periodontal care", [], "Re-examination", new { perioDiagnosis = "Periodontitis", perioStage = stage, perioGrade = grade, stability = severe ? "Unstable" : "In remission", homeCare = new[] { "Brushing", "Interdental brushes" }, motivation = "Good" }, null, 90).Did("Gum maintenance").Back(severe ? 21 : 90);
        c.Pays = c.One(Pays.Now, Pays.Now, Pays.Half);
    }

    private static void GumSurgery(Case c)
    {
        c.Adult(24, 48).With(Medical.Healthy);
        var graft = c.Chance(0.5);
        var tooth = graft ? c.One(31, 41, 13, 23) : c.One(46, 36);
        var v = c.See("rania", "Dental consultation", 0, graft ? "The gum has moved back on one front tooth" : "Sent by Dr. Salma: crown needs more tooth above the gum");
        if (graft) v.Has(tooth, "wear", "C"); else v.Has(tooth, "rct").Has(tooth, "fracture", "L", null, null, "Break ends below the gum");
        c.OldWork(v, tooth);
        v.Says(graft ? "Sensitivity" : "Broken tooth").Finds(graft ? "Sensitivity to cold" : "Fractured restoration").Is("Periodontal condition", "Moderate", tooth).Exam(Bp(c), c.Between(62, 80), "Good", Bpe(c, 0, 1))
            .Text(graft ? $"4 mm of root showing on {tooth}, thin gum. A small graft from the palate covers it and stops it from getting worse." : $"The break on the inner side of {tooth} ends below the gum. Lowering gum and bone by about 2 mm makes a crown possible.")
            .Plans("Gum surgery", tooth).XRay(tooth, "Bone before the operation").Back(10);
        c.See("rania", "Oral surgery", c.Between(8, 13), graft ? "Gum graft" : "Crown lengthening").Says("Other").Finds("No visible abnormality").Is("Periodontal condition", "Moderate", tooth).Exam(Bp(c), c.Between(66, 84), null, null)
            .Text(graft ? "Small piece from the palate placed over the root and fixed with fine stitches. No brushing there for two weeks, rinse only." : "Gum lifted, 2 mm of bone removed around the tooth, closed with four stitches. Crown can be started in about six weeks.")
            .Special("operation", "periodontics", "Periodontal care", [], "Step 3: Surgery", new { surgery = graft ? "Gum graft" : "Crown lengthening", surgerySite = tooth.ToString(), sutures = "Resorbable" }, null, 10).Did("Gum surgery", tooth).Uses("Resorbable suture 4-0", 2).Uses("Articaine 4% cartridges", 2).Relief(strong: true).Rx("Chlorhexidine 0.12% mouthwash", "Rinse gently with 15 ml twice a day for 14 days. Do not brush the operated area.").Back(10);
        c.See("rania", "Follow-up visit", c.Between(9, 12), "Check the healing").Says("Other").Finds("No visible abnormality").Is("Periodontal condition", "Mild", tooth).Text("Healing well, no infection. Soft brush again from next week.").Special("operation", "periodontics", "Periodontal care", [], "Supportive care", new { perioDiagnosis = "Other", stability = "Stable", motivation = "Good" }, null, 60).WithoutCharge("Included in the operation").Back(60);
    }

    private static void NecrotisingGums(Case c)
    {
        c.Adult(19, 28).With(Medical.Smoker);
        c.Came = "walk-in";
        var v = c.See("rania", "Emergency visit", 0, "Very painful bleeding gums during exams").RightNow();
        v.Says("Bleeding gums", "Tooth pain").Finds("Gingival inflammation").Is("Periodontal condition", "Severe").Exam(Bp(c), c.Between(80, 96), "Poor", null, "Normal", 44, "Tender", "Normal", null, ("Gingiva", "Grey, painful tips between the lower front teeth."))
            .Text("Gum tips between the lower front teeth are lost, strong smell, tired from exams and hardly sleeping. Gently cleaned with rinsing. Metronidazole because of fever and swollen glands: no alcohol. Rest, water, no smoking this week.")
            .Special("necrotising", "periodontics", "Periodontal care", [], "Examination and diagnosis", new { perioDiagnosis = "Necrotising periodontal disease", extent = "Localised", smoking = "10 or more a day" }, null, 3).Did("Cleaning / scaling").Rx("Metronidazole", "400 mg, 1 tablet every 8 hours for 3 days. No alcohol during the course and for 2 days after.").Rx("Chlorhexidine 0.12% mouthwash", "Rinse with 15 ml twice a day for 7 days.").Relief().Back(3);
        c.See("rania", "Follow-up visit", 3, "Check the gums").Says("Bleeding gums").Finds("Gingival inflammation").Is("Periodontal condition", "Moderate").Text("Pain almost gone, no fever. Deeper cleaning possible now. Smokes half as much.").Special("necrotising", "periodontics", "Periodontal care", [], "Step 2: Cleaning below the gum", new { quadrants = new[] { "Lower left", "Lower right" }, instruments = new[] { "Ultrasonic" }, anaesthesia = "Topical" }, null, 14).Did("Scaling and root planing").Back(14);
        c.See("rania", "Follow-up visit", c.Between(13, 16), "Gums after two weeks").Says("Routine check-up").Finds("No visible abnormality").Is("Periodontal condition", "Mild").Text("Calm, pink gums. Two small dips between the front teeth stay, the special brush keeps them clean.").Special("necrotising", "periodontics", "Periodontal care", [], "Supportive care", new { perioDiagnosis = "Gingivitis", stability = "In remission", homeCare = new[] { "Brushing", "Interdental brushes", "Stopping smoking" }, motivation = "Good" }, null, 90, "Completed").WithoutCharge("Short check after the emergency").Back(90);
    }

    private static void GumMaintenance(Case c)
    {
        c.Adult(46, 70).With(c.One(Medical.Hypertension, Medical.Diabetes, Medical.HeartStent));
        var v = c.See("rania", "Scaling and root planing", 0, "Gum treatment two years ago, wants regular care here");
        v.Has(17, "missing").Has(37, "missing");
        c.OldWork(v);
        v.Says("Routine check-up").Finds("No visible abnormality").Is("Periodontal condition", "Mild").Exam(Bp(c), c.Between(64, 82), "Good", "2 1 2 2 1 2").Perio(Gums(c, 0, MissingTeeth(c), "Stable after treatment two years ago."))
            .Text("Treated for gum disease in 2024 and very careful since then. A few places of 4 mm, no bleeding. Cleaned and polished. Every three to four months from now on.")
            .Special("care", "periodontics", "Periodontal care", [], "Supportive care", new { perioDiagnosis = "Periodontitis", perioStage = "III", perioGrade = "B", stability = "Stable", homeCare = new[] { "Brushing", "Interdental brushes" }, motivation = "Good" }, null, 90).Did("Gum maintenance").Back(90);
    }

    // ---------------- Children ----------------

    private static string By(Case c) => c.Who.Carer is { } name && c.Who.Name.Split(' ')[1] == name.Split(' ')[0] ? "Father" : "Mother";

    private static void ChildPrevention(Case c)
    {
        c.Child(6, 10).With(c.One(Medical.Healthy, Medical.Healthy, Medical.MildAsthma));
        int[] first = [16, 26, 36, 46];
        var v = c.See("mariam", "Paediatric dentistry", 0, c.One("First check-up at the dentist", "School check-up", "Check-up and fluoride"));
        v.Has(75, "filling", "O", "Glass ionomer");
        v.Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild").Exam(null, null, c.One("Fair", "Good"), null)
            .Text("Sat alone in the chair after counting the teeth of the toy lion. New molars have deep grooves: sealed today. Fluoride varnish. The parent brushes again in the evening until the child can write in cursive.")
            .Special("child", "paediatric", "Child dental care", [], "Assessment", new { accompaniedBy = By(c), behaviour = c.One("3 Positive", "4 Definitely positive"), techniques = new[] { "Tell-show-do", "Praise" }, cariesRisk = c.One("Low", "Moderate"), riskFactors = new[] { "Sweet snacks or drinks" }, dentition = "Early mixed", weight = 18 + (c.Who.AgeOn(c.Start) - 5) * 3, height = 108 + (c.Who.AgeOn(c.Start) - 5) * 6 })
            .Special("child", "paediatric", "Child dental care", [], "Prevention", new { accompaniedBy = By(c), guardianConsent = true, fluoride = "Varnish 5%", advice = new[] { "Brushing twice a day", "Fluoride toothpaste amount", "Diet" }, brushingShown = true, toothTreatment = first.Select(t => (object)new { tooth = t, treatment = "Fissure sealant", detail = "Light-cured" }).ToArray() }, null, 180)
            .Did("Fissure sealant", first).Did("Fluoride application").Uses("Fluoride varnish 5%").Back(180);
        foreach (var t in first) v.Made(t, "sealant", "O");
    }

    private static void BabyTeeth(Case c)
    {
        c.Child(4, 7).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Penicillin));
        var (deep, a, b) = c.One((85, 74, 84), (75, 84, 74), (84, 75, 64), (74, 85, 54));
        var v = c.See("mariam", "Paediatric dentistry", 0, c.One("Pain when eating sweets", "Holes in the back teeth", "Cried at night with a toothache"));
        v.Has(deep, "caries", "MOD").Has(a, "caries", "O").Has(b, "caries", "DO").Says("Tooth pain").Finds("Visible cavity").Is("Dental caries", "Moderate", deep).Exam(null, null, "Poor", null)
            .Text("Three decayed baby molars, one very deep. Juice in the bottle at night until last year. Plan: the deep tooth first with a crown, then two fillings. Today only counting, water spray and fluoride, so the child leaves smiling.")
            .Special("child", "paediatric", "Child dental care", [], "Assessment", new { accompaniedBy = By(c), behaviour = "2 Negative", techniques = new[] { "Tell-show-do", "Parent in the room", "Short visit" }, cariesRisk = "High", riskFactors = new[] { "Sweet snacks or drinks", "Bottle or breast at night", "Visible plaque" }, dentition = "Primary", weight = 16 + c.Between(0, 6), height = 104 + c.Between(0, 14) }, null, 7)
            .Did("Fluoride application").Plans("Pulpotomy", deep).Plans("Stainless steel crown", deep).Plans("Composite restoration", a, b).XRay(deep, "Depth of the decay", bitewing: true).Uses("Fluoride varnish 5%").Back(7);
        c.See("mariam", "Paediatric dentistry", c.Between(4, 8), "Treat the painful baby molar").Says("Tooth pain").Finds("Visible cavity").Is("Pulpal condition", "Moderate", deep)
            .Text("Better behaviour than last time, held the parent's hand. Nerve top removed, bleeding stopped quickly, MTA and a steel crown. Chose a sticker and showed the crown to everybody at reception.")
            .Special("child", "paediatric", "Child dental care", [], "Treatment", new { accompaniedBy = By(c), guardianConsent = true, behaviour = "3 Positive", techniques = new[] { "Distraction", "Praise" }, childAnaesthesia = "Lidocaine 2% with adrenaline, half a cartridge", toothTreatment = new object[] { new { tooth = deep, treatment = "Pulpotomy", detail = "MTA" }, new { tooth = deep, treatment = "Stainless steel crown", detail = "Size 4" } } }, null, 10)
            .Did("Pulpotomy", deep).Did("Stainless steel crown", deep).Made(deep, "crown", "", "Full metal").Uses("Stainless steel crowns, children").Uses("Lidocaine 2% cartridges").Relief().Back(9);
        c.See("mariam", "Paediatric dentistry", c.Between(7, 12), "Two fillings").Says("Other").Finds("Visible cavity").Is("Dental caries", "Moderate", a)
            .Text("Came in by themselves. Both small fillings done without an injection. Diet sheet looked at together: juice only at lunch now.")
            .Special("child", "paediatric", "Child dental care", [], "Treatment", new { accompaniedBy = By(c), guardianConsent = true, behaviour = "4 Definitely positive", techniques = new[] { "Praise" }, advice = new[] { "Diet", "Brushing twice a day" }, toothTreatment = new object[] { new { tooth = a, treatment = "Filling" }, new { tooth = b, treatment = "Filling" } } }, null, 90)
            .Did("Composite restoration", a, b).Made(a, "filling", "O", "Composite").Made(b, "filling", "DO", "Composite").Uses("Glass ionomer capsules", 2).Back(90);
        if (c.Chance(0.4)) c.Kind += ", brought a brother or sister";
    }

    private static void ChildTrauma(Case c)
    {
        c.Child(8, 11).With(Medical.Healthy);
        var tooth = c.One(11, 21);
        var other = tooth == 11 ? 21 : 11;
        c.Came = "walk-in";
        var v = c.See("mariam", "Emergency visit", 0, c.One("Fell at school and hit the front teeth", "Fell from a bicycle, a tooth is loose")).RightNow();
        v.Has(tooth, "fracture", "MB", null, null, "Broken edge, pulp not open").Has(other, "watch", "", null, null, "Loose after the fall, splinted").Says("Broken tooth", "Tooth pain").Finds("Tenderness").Is("Tooth fracture", "Severe", tooth).Exam(null, 96, "Good", null, "Normal", 40, "Normal", "Normal", "Small graze on the upper lip. No loss of consciousness, no vomiting.", ("Lips", "Graze 5 mm, clean, no tooth fragment inside."))
            .Text($"Accident one hour ago. {tooth}: broken edge without open nerve, covered. {other}: loose and slightly out of place, moved back and held with a thin wire for two weeks. Soft food, rinse, no ball games. Parent has a sheet with warning signs. Tetanus is up to date.")
            .Special("child", "paediatric", "Child dental care", [], "Treatment", new { accompaniedBy = By(c), guardianConsent = true, behaviour = "3 Positive", techniques = new[] { "Tell-show-do", "Parent in the room" }, trauma = new object[] { new { tooth, injury = "Crown fracture without pulp", splint = "Flexible" }, new { tooth = other, injury = "Subluxation", splint = "Flexible" } }, injuredOn = "today", injuryHow = "Fell in the school yard while running." }, null, 14)
            .Did("Splint").Did("Composite restoration", tooth).Made(tooth, "filling", "MB", "Composite").XRay(tooth, "Roots intact after the fall", dicom: true).Relief().Back(14);
        c.See("mariam", "Paediatric dentistry", 14, "Remove the splint").Says("Other").Finds("No visible abnormality").Is("Tooth fracture", "Moderate", tooth)
            .Text("Wire removed, both teeth firm. No answer to cold yet on one tooth, which is common this early. Next test in four weeks. Sports guard recommended.").Special("child", "paediatric", "Child dental care", [], "Recall", new { accompaniedBy = By(c), cariesRisk = "Low", behaviour = "4 Definitely positive", advice = new[] { "Trauma and mouthguard" } }, null, 28).WithoutCharge("Planned check after the accident").Back(28);
        c.See("mariam", "Paediatric dentistry", c.Between(27, 31), "Test the front teeth").Says("Routine check-up").Finds("No visible abnormality").Is("Tooth fracture", "Mild", tooth)
            .Text("Both teeth answer to cold again, no colour change, X-ray without changes. Next check in three months.").Special("child", "paediatric", "Child dental care", [], "Recall", new { accompaniedBy = By(c), cariesRisk = "Low", behaviour = "4 Definitely positive" }, null, 90).XRay(tooth, "Six weeks after the fall").Back(90);
    }

    private static void KeepingSpace(Case c)
    {
        c.Child(6, 8).With(Medical.Healthy);
        var (gone, side) = c.One((74, "Lower left"), (84, "Lower right"));
        var v = c.See("mariam", "Paediatric dentistry", 0, "Swelling at a baby molar that was treated before");
        v.Has(gone, "filling", "MOD", "Composite").Has(gone, "periapical").Says("Swelling").Finds("Radiographic finding", "Tenderness").Is("Pulpal condition", "Moderate", gone).Exam(null, null, "Fair", null)
            .Text("The baby molar cannot be kept: infection between the roots, new tooth not ready for three years. Removed today with little pain. Without a holder the gap would close, so a small loop is ordered.")
            .Special("child", "paediatric", "Child dental care", [], "Treatment", new { accompaniedBy = By(c), guardianConsent = true, behaviour = "3 Positive", techniques = new[] { "Distraction", "Praise" }, childAnaesthesia = "Lidocaine 2% with adrenaline, three quarters of a cartridge", toothTreatment = new object[] { new { tooth = gone, treatment = "Extraction" } } }, null, 10)
            .Did("Simple extraction", gone).Made(gone, "extraction").Plans("Space maintainer").XRay(gone, "Infection between the roots of the baby molar").Order("loop", Shop.Ortho, "Orthodontic appliance", [gone], "Steel", null, "Band and loop, band on the second baby molar.", 6, 400).Uses("Lidocaine 2% cartridges").Relief().Back(9);
        c.See("mariam", "Paediatric dentistry", c.Between(8, 11), "Fit the space holder").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", gone)
            .Text("Wound closed. Space holder cemented, no pressure on the gum. No sticky sweets. Check every six months until the new tooth comes.").Special("child", "paediatric", "Child dental care", [], "Space and eruption", new { accompaniedBy = By(c), spaceMaintainer = "Fitted today", maintainerType = "Band and loop", maintainerSite = side }, null, 180).Did("Space maintainer").Fit("loop").Back(180);
    }

    private static void FrightenedChild(Case c)
    {
        c.Child(3, 5).With(Medical.Healthy);
        var v = c.See("mariam", "Paediatric dentistry", 0, "Very afraid, did not open the mouth at another clinic");
        v.Has(61, "caries", "M").Has(51, "caries", "M").Says("Other").Finds("Visible cavity").Is("Dental caries", "Mild", 51).Exam(null, null, "Fair", null)
            .Text("First visit without treatment: sat on the mother's lap, counted fingers, then teeth. Opened for ten seconds. That was enough for today. Same room and same faces next time.")
            .Special("child", "paediatric", "Child dental care", [], "Assessment", new { accompaniedBy = "Mother", behaviour = "1 Definitely negative", techniques = new[] { "Tell-show-do", "Parent in the room", "Short visit" }, cariesRisk = "Moderate", riskFactors = new[] { "Bottle or breast at night" }, dentition = "Primary" }, null, 7).Back(7);
        c.See("mariam", "Paediatric dentistry", c.Between(6, 9), "Second get-to-know visit").Says("Other").Finds("Visible cavity").Is("Dental caries", "Mild", 51)
            .Text("Came in holding the toy from last time. Let us brush with the slow brush. Silver fluoride on both front teeth to stop the decay; the mother agreed to the dark colour.")
            .Special("child", "paediatric", "Child dental care", [], "Treatment", new { accompaniedBy = "Mother", guardianConsent = true, behaviour = "3 Positive", techniques = new[] { "Tell-show-do", "Praise", "Short visit" }, toothTreatment = new object[] { new { tooth = 51, treatment = "Silver diamine fluoride" }, new { tooth = 61, treatment = "Silver diamine fluoride" } } }, null, 14).Did("Silver diamine fluoride", 51, 61).Back(21);
        c.See("mariam", "Paediatric dentistry", c.Between(18, 24), "Check and fluoride").Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild")
            .Text("Decay is hard and has stopped. Fluoride on all teeth. Waved goodbye. What a change in five weeks.").Special("child", "paediatric", "Child dental care", [], "Prevention", new { accompaniedBy = "Mother", guardianConsent = true, behaviour = "4 Definitely positive", fluoride = "Varnish 5%", advice = new[] { "Brushing twice a day", "Diet" }, brushingShown = true }, null, 90).Did("Fluoride application").Uses("Fluoride varnish 5%").Back(90);
    }

    private static void Teenager(Case c)
    {
        c.Child(13, 16).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Epilepsy));
        var (a, b) = c.One((36, 46), (26, 16), (37, 47));
        var v = c.See("mariam", "Paediatric dentistry", 0, "White and brown spots, drinks a lot of cola");
        v.Has(a, "caries", "O").Has(b, "caries", "O").Has(18, "unerupted").Has(28, "unerupted").Has(38, "unerupted").Has(48, "unerupted").Says("Sensitivity").Finds("Visible cavity").Is("Dental caries", "Moderate", a).Exam(null, null, "Poor", null)
            .Text("Two cavities and white spots near the gum. Three cans a day. Talked alone with the teenager first, then with the parent: water at school, one can at the weekend. First filling today.")
            .Special("teen", "paediatric", "Child dental care", [], "Assessment", new { accompaniedBy = By(c), behaviour = "4 Definitely positive", cariesRisk = "High", riskFactors = new[] { "Sweet snacks or drinks", "Visible plaque" }, dentition = "Permanent" }, null, 7)
            .Did("Composite restoration", a).Plans("Composite restoration", b).Made(a, "filling", "O", "Composite").XRay(a, "Decay in the grooves", bitewing: true).Uses("Composite, shade A2").Back(8);
        c.See("mariam", "Paediatric dentistry", c.Between(6, 10), "Second filling and fluoride").Says("Sensitivity").Finds("Visible cavity").Is("Dental caries", "Mild", b).Text("Second filling done. Down to one can a day. Fluoride varnish on the white spots. Prize agreed with the parent for zero cans in January.")
            .Special("teen", "paediatric", "Child dental care", [], "Treatment", new { accompaniedBy = By(c), guardianConsent = true, behaviour = "4 Definitely positive", fluoride = "Varnish 5%", advice = new[] { "Diet" }, toothTreatment = new object[] { new { tooth = b, treatment = "Filling" } } }, null, 90).Did("Composite restoration", b).Did("Fluoride application").Made(b, "filling", "O", "Composite").Uses("Fluoride varnish 5%").Back(90);
    }

    private static void Toddler(Case c)
    {
        c.Child(1, 3).With(Medical.Healthy);
        var v = c.See("mariam", "Paediatric dentistry", 0, "First teeth, questions about brushing and the dummy");
        v.Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild").Exam(null, null, "Good", null)
            .Text("Examined knee to knee with the parent. All teeth clean. A smear of fluoride toothpaste twice a day, dummy only for sleeping, no juice in the bottle. Varnish today.")
            .Special("child", "paediatric", "Child dental care", [], "Prevention", new { accompaniedBy = By(c), guardianConsent = true, behaviour = "3 Positive", fluoride = "Varnish 5%", advice = new[] { "Brushing twice a day", "Fluoride toothpaste amount", "Diet", "Stopping a habit" }, brushingShown = true }, null, 180).Did("Fluoride application").Uses("Fluoride varnish 5%").Back(180);
    }

    // ---------------- Surgery ----------------

    private static void WisdomTooth(Case c)
    {
        c.Adult(19, 33).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Penicillin, Medical.Anxious));
        var tooth = c.One(38, 48);
        var position = c.One("Mesioangular", "Horizontal", "Vertical", "Distoangular");
        var near = c.Chance(0.3);
        const string kind = "Impacted tooth removal";
        var v = c.See("nada", "Dental consultation", 0, c.One("Pain behind the last lower tooth", "Swelling around the wisdom tooth, third time this year", "Cannot open the mouth fully"));
        v.Has(tooth, "unerupted", "", null, null, $"{position} wisdom tooth");
        c.OldWork(v, tooth);
        v.Says("Tooth pain", "Swelling").Finds("Radiographic finding", "Tenderness").Is("Other", "Moderate", tooth).Exam(Bp(c), c.Between(66, 88), "Fair", null, "Normal", c.Between(30, 40), "Palpable")
            .Text($"Gum over {tooth} is inflamed for the third time. The tooth lies {position.ToLowerInvariant()} and cannot come out by itself. {(near ? "The nerve is close: a small risk of a numb lip was explained clearly." : "The nerve is well away from the roots.")} Rinsed today, removal next week when it is calm.")
            .Special("wisdom", "oral-surgery", kind, [tooth], "Assessment", new { indication = new[] { "Pain", "Infection" }, asa = "I", impaction = position, ramus = c.One("I", "II"), depth = c.One("A", "B"), nerveRelation = near ? "Close" : "Clear of the roots", risks = new[] { "Pain and swelling", "Bleeding", "Infection", "Dry socket", "Numb lip or tongue" }, consent = "Signed" }, null, 7)
            .Plans("Surgical extraction", tooth).Will(tooth, "extraction").XRay(tooth, "Position of the wisdom tooth and the nerve", dicom: c.Chance(0.25)).Rx("Chlorhexidine 0.12% mouthwash", "Rinse with 15 ml twice a day until the operation.").Back(7);
        c.See("nada", "Oral surgery", c.Between(5, 9), $"Remove wisdom tooth {tooth}").Says("Tooth pain").Finds("Radiographic finding").Is("Other", "Moderate", tooth).Exam(Bp(c), c.Between(70, 92), null, null)
            .Text("Small flap, tooth divided and removed in two pieces, socket rinsed, two stitches. Lip and tongue feel normal after the anaesthetic. The friend who drives also heard the instructions.")
            .Special("wisdom", "oral-surgery", kind, [tooth], "Operation", Operation(c, "Local", "Articaine 4% with adrenaline 1:100,000", 2.5, "Envelope", true, true, "Resorbable", c.Between(20, 45), near ? ["Nerve seen"] : null), null, 7)
            .Did("Surgical extraction", tooth).Made(tooth, "extraction").Uses("Articaine 4% cartridges", 3).Uses("Resorbable suture 4-0", 2).Relief(strong: true).Back(7);
        c.See("nada", "Follow-up visit", c.Between(6, 8), "Check the wound").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth)
            .Text("Swelling was strongest on day two and is almost gone. Opens the mouth well. Rinse the socket after meals for another week.").Special("wisdom", "oral-surgery", kind, [tooth], "Review", new { pain = c.Between(0, 2), surgerySwelling = c.One("None", "Mild"), opening = c.Between(38, 46), socket = "Healing well", sensation = "Normal", suturesRemoved = true }, null, null, "Completed").WithoutCharge("Included in the operation");
    }

    private static void Extraction(Case c)
    {
        c.Adult(34, 68).With(c.One(Medical.Healthy, Medical.Hypertension, Medical.Diabetes, Medical.Smoker));
        var tooth = c.One(17, 27, 36, 46, 24, 14);
        c.Came = c.One("phone", "walk-in");
        var v = c.See("nada", "Oral surgery", 0, c.One("Only the roots of a tooth are left", "A broken tooth that cannot be saved", "Loose, painful back tooth"));
        v.Has(tooth, "caries", "MODBL").Has(tooth, "periapical");
        c.OldWork(v, tooth);
        v.Says("Tooth pain").Finds("Visible cavity", "Radiographic finding").Is("Dental caries", "Severe", tooth).Exam(Bp(c), c.Between(68, 90), "Poor", Bpe(c, 1, 3))
            .Text($"{tooth} is broken down below the gum and cannot be rebuilt. Removed in one piece. Gauze for 30 minutes, bleeding stopped before leaving. Ways to fill the gap will be discussed when it has healed.")
            .Special("out", "oral-surgery", "Simple extraction", [tooth], "Assessment", new { indication = new[] { "Decay that cannot be restored", "Pain" }, asa = c.Health == Medical.Healthy ? "I" : "II", risks = new[] { "Pain and swelling", "Bleeding", "Infection", "Dry socket" }, consent = "Signed" })
            .Special("out", "oral-surgery", "Simple extraction", [tooth], "Operation", Operation(c, "Local", "Articaine 4% with adrenaline 1:200,000", 1.5, "None", false, false, "None", c.Between(10, 25)), null, null, "Completed")
            .Did("Simple extraction", tooth).Made(tooth, "extraction").XRay(tooth, "Before the extraction").Uses("Articaine 4% cartridges", 2).Relief().Back(30);
    }

    private static void ExtractionOnBloodThinner(Case c)
    {
        c.Adult(62, 80).With(c.One(Medical.Warfarin, Medical.Apixaban, Medical.HeartStent));
        var tooth = c.One(16, 26, 47, 37);
        var v = c.See("nada", "Dental consultation", 0, "Loose painful tooth, takes a blood thinner");
        v.Has(tooth, "periapical").Has(tooth, "caries", "MOD");
        c.OldWork(v, tooth);
        v.Says("Tooth pain").Finds("Radiographic finding").Is("Periodontal condition", "Severe", tooth).Exam(Bp(c), c.Between(62, 84), "Fair", "3 2 3 3 2 3")
            .Text("The tooth has to come out. The blood thinner is not stopped: the risk of a clot is worse than a little bleeding. Planned early in the day and early in the week, with stitches and a dressing. Physician informed.")
            .Refer("General medical review", c.Health == Medical.Warfarin ? "One tooth will be removed without stopping warfarin. Please check the INR within 24 hours before (wanted: below 3.5)." : "One tooth will be removed. We do not plan to stop the blood thinner. Please tell us if you see it differently.")
            .Special("out", "oral-surgery", "Simple extraction", [tooth], "Assessment", new { indication = new[] { "Infection", "Gum disease" }, asa = "III", risks = new[] { "Bleeding", "Pain and swelling", "Infection" }, consent = "Signed" }, null, 7).Plans("Simple extraction", tooth).Will(tooth, "extraction").XRay(tooth, "Before the extraction").Back(7);
        c.See("nada", "Oral surgery", c.Between(5, 9), $"Remove tooth {tooth}").Says("Tooth pain").Finds("Radiographic finding").Is("Periodontal condition", "Severe", tooth).Exam(Bp(c), c.Between(62, 84), null, null)
            .Text($"{(c.Health == Medical.Warfarin ? "INR 2.6 this morning. " : "")}Removed gently, sponge and two stitches, pressure for 20 minutes. Stayed 40 minutes in the waiting room: dry. Emergency number written on the sheet. No ibuprofen.")
            .Special("out", "oral-surgery", "Simple extraction", [tooth], "Operation", new Dictionary<string, object?>((Dictionary<string, object?>)Operation(c, "Local", "Articaine 4% with adrenaline 1:200,000", 1.5, "None", false, false, "Resorbable", 30)) { ["bleedingControl"] = "Controlled with a dressing" }, null, 2)
            .Did("Simple extraction", tooth).Made(tooth, "extraction").Uses("Articaine 4% cartridges", 2).Uses("Resorbable suture 4-0", 2).Relief().Back(2);
        c.See("nada", "Follow-up visit", c.Between(2, 4), "Check for bleeding").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth).Text("No bleeding at home, clot is firm. Bruise on the cheek, harmless.").Special("out", "oral-surgery", "Simple extraction", [tooth], "Review", new { pain = 1, surgerySwelling = "Mild", socket = "Healing well", sensation = "Normal" }, null, null, "Completed").WithoutCharge("Planned check after the extraction");
    }

    private static void DrySocket(Case c)
    {
        Extraction(c);
        c.With(Medical.Smoker);
        var first = c.Visits[0];
        var gone = first.Works.First(w => w.Procedure == "Simple extraction").Tooth!.Value;
        c.See("nada", "Emergency visit", 3, "Strong pain three days after the extraction").RightNow().Says("Tooth pain").Finds("Tenderness").Is("Other", "Severe", gone).Exam(Bp(c), c.Between(80, 96), null, null)
            .Text("Empty socket with bad taste, smoked on the first evening. Rinsed with warm salt water, soothing dressing placed: pain eased within minutes. Explained that smoking pulls the clot out.")
            .Special("out", "oral-surgery", "Simple extraction", [gone], "Review", new { pain = 8, surgerySwelling = "None", socket = "Dry socket", sensation = "Normal" }, null, 2).WithoutCharge("Care after our own extraction").Relief(strong: true).Back(2);
        first.Records[^1] = first.Records[^1] with { Status = "Active", Review = 7 };
        c.See("nada", "Follow-up visit", 2, "Change the dressing").Says("Tooth pain").Finds("No visible abnormality").Is("Other", "Moderate", gone).Text("Slept through the night. Dressing changed. Has not smoked for two days.").Special("out", "oral-surgery", "Simple extraction", [gone], "Review", new { pain = 2, surgerySwelling = "None", socket = "Slow healing", sensation = "Normal" }, null, null, "Completed").WithoutCharge("Care after our own extraction");
    }

    private static void JawCyst(Case c)
    {
        c.Adult(26, 48).With(Medical.Healthy);
        var tooth = c.One(12, 22);
        const string kind = "Cyst removal";
        var v = c.See("nada", "Dental consultation", 0, "Round dark area found by chance on an X-ray");
        v.Has(tooth, "rct").Has(tooth, "periapical");
        c.OldWork(v, tooth);
        v.Says("Other").Finds("Radiographic finding").Is("Other", "Moderate", tooth).Exam(Bp(c), c.Between(62, 82), "Good", Bpe(c, 0, 1), outside: "Slight fullness under the upper lip.")
            .Text("Well-defined dark area of about 14 mm at the root tip, slowly growing compared with an old picture. Removal under local anaesthetic, tissue goes to the laboratory.")
            .Special("cyst", "oral-surgery", kind, [tooth], "Assessment", new { indication = new[] { "Cyst or lesion" }, asa = "I", risks = new[] { "Pain and swelling", "Bleeding", "Infection", "Damage to nearby teeth" }, consent = "Signed" }, null, 14).Plans(kind).XRay(tooth, "Dark area around the root tip", dicom: true).Back(12);
        c.See("nada", "Oral surgery", c.Between(9, 14), "Remove the cyst").Says("Other").Finds("Radiographic finding").Is("Other", "Moderate", tooth).Exam(Bp(c), c.Between(66, 86), null, null)
            .Text("Cyst removed in one piece, root tip smoothed and sealed. Closed with fine stitches. Sample sent today. Face may swell for three days.")
            .Special("cyst", "oral-surgery", kind, [tooth], "Operation", Operation(c, "Local", "Articaine 4% with adrenaline 1:100,000", 3, "Triangular", true, false, "Non-resorbable", 55, sample: true), null, 7).Did(kind).Uses("Articaine 4% cartridges", 3).Uses("Resorbable suture 4-0", 2).Relief(strong: true).Back(8);
        c.See("nada", "Follow-up visit", c.Between(7, 9), "Stitches out and result").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth).Text("Wound closed. The report confirms a harmless cyst from an old inflammation. Explained and a copy given. X-ray in six months to see new bone.")
            .Special("cyst", "oral-surgery", kind, [tooth], "Review", new { resultReceived = "today", histology = "Radicular cyst. No sign of malignancy.", resultExplained = true, pain = 1, surgerySwelling = "Mild", socket = "Healing well", sensation = "Normal", suturesRemoved = true }, null, null, "Completed").Files("Histology report", "Radicular cyst. No sign of malignancy.").WithoutCharge("Included in the operation").Back(180);
        c.Pays = Pays.Half;
    }

    private static void RootTipSurgery(Case c)
    {
        c.Adult(28, 52).With(Medical.Healthy);
        var tooth = c.One(12, 22, 15, 25);
        const string kind = "Apical surgery";
        var v = c.See("nada", "Oral surgery", 0, "Sent by Dr. Hany: root tip still infected after two treatments");
        v.Has(tooth, "rct").Has(tooth, "crown", "", "Zirconia").Has(tooth, "periapical");
        c.OldWork(v, tooth);
        v.Says("Tooth pain").Finds("Radiographic finding").Is("Pulpal condition", "Moderate", tooth).Exam(Bp(c), c.Between(64, 84), "Good", Bpe(c, 0, 1))
            .Text("Root canal is well filled, the infection sits only at the tip. Tip removed and sealed with MTA through a small window. The crown stays. Cool packs, soft food.")
            .Special("tip", "oral-surgery", kind, [tooth], "Assessment", new { indication = new[] { "Infection" }, asa = "I", risks = new[] { "Pain and swelling", "Bleeding", "Infection", "Damage to nearby teeth" }, consent = "Signed" })
            .Special("tip", "oral-surgery", kind, [tooth], "Operation", Operation(c, "Local", "Articaine 4% with adrenaline 1:100,000", 2.5, "Semilunar", true, false, "Non-resorbable", 45), null, 6).Did(kind, tooth).Uses("MTA, 1 g").Uses("Resorbable suture 4-0", 2).XRay(tooth, "Infection at the root tip", dicom: true).Relief(strong: true).Back(6);
        c.See("nada", "Follow-up visit", c.Between(6, 8), "Stitches out").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth).Text("Calm, stitches out. No pain when biting. Next X-ray in six months.").Special("tip", "oral-surgery", kind, [tooth], "Review", new { pain = 0, surgerySwelling = "None", socket = "Healing well", sensation = "Normal", suturesRemoved = true }, null, null, "Completed").WithoutCharge("Included in the operation").Back(180);
    }

    private static void TightLip(Case c)
    {
        c.Child(8, 13).With(Medical.Healthy);
        const string kind = "Frenectomy";
        var v = c.See("nada", "Oral surgery", 0, "Sent by Dr. Omar: thick band under the upper lip");
        foreach (var t in new[] { 13, 23 }) v.Has(t, "unerupted");
        v.Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild", 11).Exam(null, null, "Good", null)
            .Text("Band pulls between the front teeth. Released under local anaesthetic in ten minutes, three small stitches that melt. The child listened to a story the whole time. Ice cream allowed.")
            .Special("band", "oral-surgery", kind, [], "Assessment", new { indication = new[] { "Orthodontic" }, asa = "I", risks = new[] { "Pain and swelling", "Bleeding" }, consent = "Signed" })
            .Special("band", "oral-surgery", kind, [], "Operation", Operation(c, "Local", "Lidocaine 2% with adrenaline 1:100,000", 1, "None", false, false, "Resorbable", 12), null, 10).Did(kind).Uses("Lidocaine 2% cartridges").Uses("Resorbable suture 4-0").Relief().Back(9);
        c.See("nada", "Follow-up visit", c.Between(7, 11), "Check the lip").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Healed. Lip moves freely. Back to Dr. Omar.").Special("band", "oral-surgery", kind, [], "Review", new { pain = 0, surgerySwelling = "None", socket = "Healing well" }, null, null, "Completed").Refer("Orthodontics", "Band under the upper lip released, healed. Treatment can go on.").WithoutCharge("Included in the operation");
    }

    // ---------------- Oral medicine ----------------

    private static void LichenPlanus(Case c)
    {
        c.Adult(42, 64, c.Chance(0.7)).With(c.One(Medical.Healthy, Medical.Hypertension, Medical.Thyroid));
        var v = c.See("sherif", "Dental consultation", 0, "White lines and burning inside both cheeks");
        c.OldWork(v);
        v.Says("Other").Finds("Gingival inflammation").Is("Other", "Moderate").Exam(Bp(c), c.Between(64, 84), "Good", Bpe(c, 0, 2), sores: [("Buccal mucosa", "White lace-like lines on both cheeks, one red area 6 mm on the left."), ("Gingiva", "Red, shiny margin at 13 to 23.")])
            .Text("Typical picture of oral lichen planus on both sides, worse with spicy food and stress. Not an infection and not catching. Mild toothpaste without foam, steroid rinse for the red area. Photo of the pattern described in the record, check in four weeks.")
            .Rx("Prednisolone", "5 mg tablet dissolved in 15 ml of water: rinse for 2 minutes morning and night, then spit out. For 2 weeks. Do not swallow.").Explains("lichen").Back(28);
        c.See("sherif", "Follow-up visit", c.Between(25, 31), "Check the white lines").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Exam(null, null, "Good", null, sores: ("Buccal mucosa", "White lines remain, the red area is gone."))
            .Text("Burning is down from 6 to 1 out of 10. Lines remain, that is expected. Look once or twice a year; come earlier if a sore stays longer than two weeks.").Back(180);
    }

    private static void MouthUlcers(Case c)
    {
        c.Adult(18, 36).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Thyroid));
        var v = c.See("sherif", "Dental consultation", 0, c.One("Painful mouth ulcers every month", "Three ulcers since the exams started", "Ulcer on the lip that comes back"));
        c.OldWork(v);
        v.Says("Other").Finds("Tenderness").Is("Other", "Moderate").Exam(Bp(c), c.Between(62, 82), "Good", Bpe(c, 0, 1), sores: [("Lips", "Two round ulcers 3 to 4 mm with a red edge, inside the lower lip."), ("Tongue", "One ulcer 3 mm on the side.")])
            .Text("Small round ulcers that heal within ten days and come back: common mouth ulcers. No fever, no joint or eye trouble. Blood test for iron, folate and B12 suggested. Toothpaste without foam.")
            .Refer("General medical review", "Recurrent mouth ulcers. Please check blood count, ferritin, folate and vitamin B12.").Rx("Chlorhexidine 0.12% mouthwash", "Rinse with 15 ml twice a day while ulcers are present, at most 10 days.").Back(21);
        if (c.Chance(0.5)) return;
        c.See("sherif", "Follow-up visit", c.Between(18, 25), "Blood results").Says("Routine check-up").Finds("No visible abnormality").Is("Other", "Mild").Text("Ferritin was low (9). Iron started by the physician. No new ulcers for two weeks. Come back if they return.").Back(180);
    }

    private static void BurningMouth(Case c)
    {
        c.Adult(52, 68, true).With(c.One(Medical.Hypertension, Medical.Osteoporosis, Medical.Thyroid));
        var v = c.See("sherif", "Dental consultation", 0, "Tongue burns every evening for months");
        c.OldWork(v);
        v.Says("Other").Finds("No visible abnormality").Is("Other", "Moderate").Exam(Bp(c), c.Between(62, 80), "Good", Bpe(c, 0, 2), sores: ("Tongue", "Looks normal, no coating, normal feeling to touch."))
            .Text("Burning is 7 out of 10 in the evening and nothing in the morning. Mouth looks healthy. Told clearly that it is real and is not cancer. Blood tests for iron, B12 and sugar first. Diary of the burning for three weeks.")
            .Refer("General medical review", "Burning mouth without visible cause. Please check iron, vitamin B12, thyroid function and fasting glucose.").Back(24);
        c.See("sherif", "Follow-up visit", c.Between(21, 28), "Results and diary").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Vitamin B12 is low, injections started by the physician. Diary shows less burning on busy days. Sipping cold water helps. Down to 4 out of 10.").Back(42);
    }

    private static void JawJoint(Case c)
    {
        c.Adult(20, 46, c.Chance(0.7)).With(c.One(Medical.Healthy, Medical.Anxious, Medical.Healthy));
        var v = c.See("sherif", "Dental consultation", 0, c.One("Jaw clicks and hurts when chewing", "Cannot open wide since last week", "Pain in front of the ear"));
        c.OldWork(v);
        var opening = c.Between(28, 38);
        v.Says("Jaw discomfort").Finds("Tenderness").Is("Occlusion / orthodontic", "Moderate").Exam(Bp(c), c.Between(66, 88), "Good", Bpe(c, 0, 1), c.One("Clicking", "Tender", "Limited opening"), opening, outside: "Right chewing muscle tender, click in the right joint when opening.")
            .Text($"Opens {opening} mm. Muscles are the main cause, the joint clicks but does not lock. No surgery, no permanent change of the bite. Soft food for two weeks, warmth, three simple exercises practised in the mirror. Guard for the night.")
            .Plans("Night guard").Scan("upper").Order("guard", Shop.Dentures, "Night guard", [], "Hard acrylic", null, "Upper guard, flat, even contact.", 7, 450).Relief().Back(10);
        c.See("sherif", "Follow-up visit", c.Between(9, 12), "Fit the guard and check the opening").Says("Jaw discomfort").Finds("Tenderness").Is("Occlusion / orthodontic", "Mild").Exam(null, null, null, null, "Clicking", opening + c.Between(4, 7))
            .Text("Opens wider already and pain is less in the morning. Guard fitted and evened out. Go on with the exercises.").Did("Night guard").Fit("guard").Back(28);
        c.See("sherif", "Follow-up visit", c.Between(26, 32), "Jaw after four weeks").Says("Jaw discomfort").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild").Exam(null, null, null, null, "Clicking", opening + c.Between(9, 12)).Text("Eats normally again. The click stays without pain, that is fine. No further visits needed unless pain returns.").WithoutCharge("Included in the night guard");
    }

    private static void DentureCandida(Case c)
    {
        c.Adult(64, 82).With(c.One(Medical.Diabetes, Medical.Hypertension, Medical.DiabetesPoor));
        var v = c.See("sherif", "Dental consultation", 0, "Red, sore palate under the denture");
        foreach (var t in Fdi.Adult.Where(t => t < 30)) v.Has(t, "missing");
        c.OldWork(v);
        v.Says("Other").Finds("Tenderness").Is("Other", "Moderate").Exam(Bp(c), c.Between(66, 84), "Fair", null, sores: [("Hard and soft palate", "Even redness exactly under the upper denture."), ("Lips", "Small cracks at both corners.")])
            .Text("Yeast infection under a denture that is worn day and night. Denture out at night, brush it with soap, soak twice a week. The palate should calm down in two weeks; antifungal gel only if not. Sugar control matters.")
            .Rx("Chlorhexidine 0.12% mouthwash", "Rinse with 15 ml twice a day for 14 days, denture out.").Back(14);
        c.See("sherif", "Follow-up visit", c.Between(13, 17), "Check the palate").Says("Routine check-up").Finds("No visible abnormality").Is("Other", "Mild").Exam(null, null, "Good", null, sores: ("Hard and soft palate", "Pale pink again, a little redness at the back edge.")).Text("Sleeps without the denture now. Corners of the mouth have healed. The denture is loose: appointment with Dr. Salma for relining suggested.").Back(90);
    }

    private static void SuspiciousSpot(Case c)
    {
        c.Adult(46, 68).With(c.One(Medical.Smoker, Medical.Hypertension));
        const string kind = "Biopsy";
        var v = c.See("sherif", "Dental consultation", 0, "White patch on the tongue, noticed at a check-up");
        c.OldWork(v);
        v.Says("Other").Finds("No visible abnormality").Is("Other", "Severe").Exam(Bp(c), c.Between(66, 86), "Fair", Bpe(c, 1, 2), sores: ("Tongue", "White patch 9 × 6 mm on the right side, cannot be wiped off, slightly rough."))
            .Text("A patch that does not wipe off and has no sharp tooth beside it must be looked at under the microscope. Small sample by Dr. Nada this week. Most such patches are harmless, but we want to be sure. No smoking at all from today.")
            .Refer("Oral surgery", "White patch on the right side of the tongue, 9 × 6 mm. Please take a sample from the rough part.").Back(5);
        c.See("nada", "Oral surgery", c.Between(1, 4), "Take a small sample from the tongue").Says("Other").Finds("No visible abnormality").Is("Other", "Severe").Exam(Bp(c), c.Between(70, 90), null, null)
            .Text("5 mm sample from the rough edge, two stitches that melt. Marked for direction and sent today. Result in seven to ten days, the patient gets an appointment, never a phone message.")
            .Special("sample", "oral-surgery", kind, [], "Assessment", new { indication = new[] { "Cyst or lesion" }, asa = "II", risks = new[] { "Pain and swelling", "Bleeding", "Numb lip or tongue" }, consent = "Signed" })
            .Special("sample", "oral-surgery", kind, [], "Operation", Operation(c, "Local", "Lidocaine 2% with adrenaline 1:100,000", 1, "None", false, false, "Resorbable", 15, sample: true), null, 10).Did(kind).Uses("Lidocaine 2% cartridges").Uses("Resorbable suture 4-0", 2).Relief().Back(10);
        c.See("nada", "Follow-up visit", c.Between(9, 13), "Result of the sample").Says("Other").Finds("No visible abnormality").Is("Other", "Moderate").Text("Result: thickened surface layer without abnormal cells. Explained face to face, relief. The patch stays under watch every three months with Dr. Sherif. Has stopped smoking for nine days.")
            .Special("sample", "oral-surgery", kind, [], "Review", new { resultReceived = "today", histology = "Hyperkeratosis without dysplasia.", resultExplained = true, pain = 0, socket = "Healing well", sensation = "Normal" }, null, null, "Completed").Files("Histology report", "Hyperkeratosis without dysplasia.").WithoutCharge("Included in the biopsy").Back(90);
    }

    private static void BoneMedicine(Case c)
    {
        c.Adult(64, 79, true).With(Medical.Osteoporosis);
        var tooth = c.One(26, 16, 47);
        var v = c.See("sherif", "Dental consultation", 0, "Takes medicine for the bones, has a bad tooth");
        v.Has(tooth, "caries", "MOD").Has(tooth, "periapical");
        c.OldWork(v, tooth);
        v.Says("Tooth pain").Finds("Visible cavity", "Radiographic finding").Is("Pulpal condition", "Moderate", tooth).Exam(Bp(c), c.Between(62, 80), "Fair", "2 2 3 2 1 3")
            .Text("Alendronic acid for three years. Pulling a tooth carries a small risk of slow bone healing, so the tooth is kept if possible: root canal treatment instead. Letter to the physician. Gums and denture edges checked, no bone showing.")
            .Refer("General medical review", "Takes alendronic acid since 2023. We plan a root canal treatment instead of an extraction. Please tell us before a change to an injection.").XRay(tooth, "Infected root, decision to keep the tooth").Plans("Root canal treatment", tooth).Will(tooth, "rct").Back(7);
        RootCanal(c, tooth, c.Between(4, 8), "Pulp necrosis", "Asymptomatic apical periodontitis", true);
        AfterRootCanal(c, tooth);
    }

    private static void AfterRadiotherapy(Case c)
    {
        c.Adult(48, 66).With(Medical.Radiotherapy);
        var v = c.See("sherif", "Dental consultation", 0, "Very dry mouth since radiotherapy two years ago");
        foreach (var t in new[] { 46, 47 }) v.Has(t, "missing");
        foreach (var t in new[] { 33, 34 }) v.Has(t, "caries", "C").Will(t, "filling", "C", "Glass ionomer");
        v.Says("Other").Finds("Visible cavity").Is("Dental caries", "Moderate", 33).Exam(Bp(c), c.Between(64, 82), "Good", "1 1 2 2 1 X", "Limited opening", 31, sores: ("Tongue", "Dry and smooth."))
            .Text("Right side received 66 Gy. No tooth may be removed there without the hospital. Two early root cavities on the other side: fillings with fluoride material. High-fluoride toothpaste for life, saliva gel at night, jaw stretching five times a day. Check every three months.")
            .Did("Fluoride application").Plans("Glass ionomer filling", 33, 34).Refer("General medical review", "Dental care after radiotherapy is shared with the oncology centre. Please send the field map of the lower right jaw.").Back(10);
        c.See(Owner, "Filling", c.Between(6, 12), "Two fillings near the gum").Says("Other").Finds("Visible cavity").Is("Dental caries", "Mild", 33).Text("Both fillings done without cutting the gum. Trays for fluoride gel ordered. Opens 33 mm today.").Did("Glass ionomer filling", 33, 34).Made(33, "filling", "C", "Glass ionomer").Made(34, "filling", "C", "Glass ionomer").Uses("Glass ionomer capsules", 2).Back(90);
    }

    // ---------------- People who did not get further ----------------

    private static void DidNotCome(Case c)
    {
        c.Adult(19, 55).With(Medical.Healthy);
        c.Came = c.One("online", "phone", "online");
        c.See(c.One(Owner, "layla", "omar", "rania"), "Dental consultation", 0, c.One("Check-up", "Toothache", "Question about whitening")).Missed();
        if (c.Chance(0.45)) CheckAfter(c);
    }

    /// <summary>They call a few days later, excuse themselves and come after all.</summary>
    private static void CheckAfter(Case c)
    {
        var v = c.See(c.Visits[^1].Doctor, "Dental consultation", c.Between(4, 9), "Missed the first appointment, called again");
        c.OldWork(v);
        v.Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild").Exam(Bp(c), c.Between(64, 84), "Fair", Bpe(c, 0, 2)).Text("Apologised for the missed appointment. Teeth are sound, thin tartar in the lower front. Cleaning done in the same visit.").Did("Cleaning / scaling").Back(180);
    }

    private static void CalledToCancel(Case c)
    {
        c.Adult(20, 60).With(Medical.Healthy);
        c.See(c.One(Owner, "salma", "tarek", "omar"), "Dental consultation", 0, c.One("Check-up", "Wants to know prices", "Second opinion")).CalledOff(c.One("Work trip, will call again", "The child is ill", "Found a clinic closer to home", "Feeling better, will call after the holiday"));
        if (c.Chance(0.4)) CheckAfter(c);
        if (c.Visits.Count > 1) c.Visits[1].Text("Came after the work trip. Teeth are sound, a little staining from tea. Cleaning done in the same visit.");
    }

    private static void RegisteredOnly(Case c)
    {
        c.Adult(20, 65).With(Medical.Healthy);
        c.Kind += " (no visit yet)";
    }
}
