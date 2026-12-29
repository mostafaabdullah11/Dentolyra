namespace DemoMonth;

/// <summary>Everyday dentistry, roots, crowns and dentures.</summary>
public static partial class Stories
{
    // ---------------- Everyday dentistry ----------------

    private static void CheckUp(Case c)
    {
        c.Adult(19, 66).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Healthy, Medical.Healthy, Medical.Thyroid, Medical.Hypertension, Medical.MildAsthma, Medical.Latex));
        var together = c.Chance(0.55);
        var v = c.See(Dentist(c), together ? "Cleaning & prevention" : "Dental consultation", 0, c.One("Check-up and cleaning", "Yearly check-up", "Has not seen a dentist for two years", "Cleaning before a wedding", "Check-up, no pain"));
        c.OldWork(v);
        v.Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild").Exam(Bp(c), c.Between(64, 84), c.One("Good", "Fair", "Fair"), Bpe(c, 0, 2))
            .Text(c.One("No new decay. Thin tartar behind the lower front teeth. Shown how to use small brushes between the back teeth.",
                "Healthy gums apart from the lower front. Old fillings are tight. Advised to drink water after coffee and tea.",
                "Teeth and gums in good order. Mild wear on the canines, no treatment needed now. Next check in six months.",
                "Soft tissues normal. A little staining from tea. Brushes hard: changed to a soft brush and a lighter grip."));
        if (c.Chance(0.3)) v.XRay(c.One(16, 26, 36, 46), "Yearly bitewing", bitewing: true);
        if (together) { v.Did("Cleaning / scaling").From("Check-up and cleaning").Back(180); return; }
        v.Plans("Cleaning / scaling").Back(10);
        c.See(v.Doctor, "Cleaning & prevention", c.Between(3, 9), "Cleaning").Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild")
            .Text("Tartar removed above the gum in all areas, teeth polished. No bleeding after five minutes.").Did("Cleaning / scaling").Back(180);
    }

    private static void SmallCavities(Case c)
    {
        c.Adult(18, 52).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Healthy, Medical.Latex, Medical.Reflux, Medical.Penicillin));
        var teeth = Premolars.Concat(Molars).OrderBy(_ => c.R.Next()).Take(c.Between(1, 3)).Order().ToArray();
        var doctor = Dentist(c);
        var v = c.See(doctor, "Dental consultation", 0, c.One("Pain with sweets", "Cold water hurts for a second", "Food gets stuck between two teeth", "Check-up, thinks there is a cavity"));
        var surfaces = teeth.ToDictionary(t => t, _ => c.One("O", "MO", "DO", "OB", "MOD"));
        c.OldWork(v, teeth);
        v.Says(c.One("Sensitivity", "Tooth pain", "Other")).Finds("Visible cavity", "Sensitivity to cold").Is("Dental caries", teeth.Length > 1 ? "Moderate" : "Mild", teeth[0]).Exam(Bp(c), c.Between(64, 88), "Fair", Bpe(c, 1, 2))
            .Text($"{(teeth.Length == 1 ? "One cavity" : $"{teeth.Length} cavities")} confirmed on the X-ray, none close to the nerve. Cold pain stops at once. Plan: tooth-coloured fillings. Talked about sugar in tea and snacks between meals.");
        foreach (var t in teeth) v.Has(t, "caries", surfaces[t]).Will(t, "filling", surfaces[t], "Composite");
        v.Plans("Composite restoration", teeth).XRay(teeth[0], "Decay between the back teeth", bitewing: true, dicom: false).Back(7);
        if (c.Chance(0.14)) { c.Kind += ", not back yet"; return; }
        for (var n = 0; n < teeth.Length; n += 2)
        {
            var now = teeth.Skip(n).Take(2).ToArray();
            var f = c.See(doctor, "Filling", n == 0 ? c.Between(3, 8) : c.Between(6, 11), $"Filling {string.Join(" and ", now)}").Says(n == 0 ? "Sensitivity" : "Other").Finds("Visible cavity").Is("Dental caries", "Moderate", now[0])
                .Text($"Local anaesthetic, {(c.Health == Medical.Latex ? "latex-free " : "")}rubber dam, decay removed. Floor hard, no exposure. {(now.Length > 1 ? "Two fillings" : "Filling")} placed in layers and polished, bite checked in both jaws.")
                .Did("Composite restoration", now).Uses("Composite, shade A2").Uses("Articaine 4% cartridges");
            foreach (var t in now) f.Made(t, "filling", surfaces[t], "Composite");
            if (n + 2 >= teeth.Length) f.Back(180);
        }
    }

    private static void BleedingGums(Case c)
    {
        var expecting = c.Chance(0.3);
        c.Adult(expecting ? 24 : 20, expecting ? 36 : 58, expecting ? true : null).With(expecting ? Medical.Pregnant : c.One(Medical.Healthy, Medical.Healthy, Medical.Smoker, Medical.Hypertension));
        var doctor = c.Chance(0.55) ? Owner : "rania";
        var v = c.See(doctor, "Cleaning & prevention", 0, expecting ? "Gums bleed during pregnancy" : c.One("Gums bleed when brushing", "Bad breath and bleeding gums", "Red, swollen gums"));
        c.OldWork(v);
        v.Says("Bleeding gums").Finds("Gingival inflammation").Is("Periodontal condition", "Mild").Exam(Bp(c), c.Between(68, 90), "Poor", Bpe(c, 1, 2))
            .Text(expecting ? "Swollen, bleeding margins, worst around the lower front teeth. Explained that hormones make the gums react more and that cleaning is safe and helpful now. No X-ray, no medicine. Left-side position while working."
                : "Generalised bleeding with soft plaque along the gum. No deep pockets. Cleaning done, small brushes chosen for size, the patient tried them in the mirror.")
            .Did("Cleaning / scaling").Uses("Chlorhexidine mouthwash").Back(28);
        if (!expecting) v.Rx("Chlorhexidine 0.12% mouthwash", "Rinse with 15 ml for 30 seconds, morning and night, for 10 days. Not straight after brushing.");
        if (doctor == "rania") v.Perio(Gums(c, 1, MissingTeeth(c), "Bleeding margins, no loss of attachment."))
            .Special("gums", "periodontics", "Periodontal care", [], "Examination and diagnosis", new { perioDiagnosis = "Gingivitis", extent = "Generalised", smoking = c.Health == Medical.Smoker ? "10 or more a day" : "Non-smoker", localFactors = new[] { "Calculus" } }, "Reversible with good home care.", 28);
        if (c.Chance(0.2)) return;
        var r = c.See(doctor, "Follow-up visit", c.Between(24, 32), "Check the gums again").Says("Routine check-up").Finds("No visible abnormality").Is("Periodontal condition", "Mild")
            .Text("Far less bleeding, pink margins. Uses the small brushes on most evenings. Polished the lower front teeth. Keep going the same way.").Back(expecting ? 90 : 180);
        if (doctor == "rania") r.Special("gums", "periodontics", "Periodontal care", [], "Re-examination", new { perioDiagnosis = "Gingivitis", stability = "Stable", homeCare = new[] { "Brushing", "Interdental brushes" }, motivation = "Good" }, null, null, "Completed");
        else r.WithoutCharge("Short check after the cleaning");
    }

    private static void PainToRootCanal(Case c)
    {
        c.Adult(20, 60).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Hypertension, Medical.Asthma, Medical.Diabetes));
        var tooth = c.One(FirstMolars.Concat([37, 47, 25, 35]).ToArray());
        c.Came = c.One("walk-in", "phone", "walk-in");
        var v = c.See(Owner, "Emergency visit", 0, c.One("Strong pain since last night", "Throbbing pain, could not sleep", "Hot drinks hurt a lot")).RightNow();
        c.OldWork(v, tooth);
        v.Has(tooth, "caries", "MOD").Says("Tooth pain").Finds("Visible cavity", "Tenderness").Is("Pulpal condition", "Severe", tooth).Exam(Bp(c), c.Between(78, 98), "Fair")
            .Text($"Deep decay in {tooth}. Cold pain lasts more than a minute, tapping is tender. The nerve cannot recover. Nerve opened and calmed under local anaesthetic, temporary filling. Root canal treatment explained and booked with Dr. Hany.")
            .Did("Temporary filling", tooth).Plans("Root canal treatment", tooth).Will(tooth, "rct").XRay(tooth, "Deep decay reaching the nerve").Uses("Articaine 4% cartridges").Relief(strong: true).Back(3);
        RootCanal(c, tooth, c.Between(1, 4), "Symptomatic irreversible pulpitis", c.One("Symptomatic apical periodontitis", "Normal apical tissues"), true);
        AfterRootCanal(c, tooth);
    }

    private static void BrokenFilling(Case c)
    {
        c.Adult(30, 64).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Thyroid, Medical.HeartStent));
        var tooth = c.One(16, 26, 36, 46, 37, 47);
        var v = c.See("layla", "Dental consultation", 0, c.One("An old filling broke while eating", "A piece of tooth came off", "Sharp edge on a back tooth"));
        v.Has(tooth, "filling", "MOD", "Amalgam");
        c.OldWork(v, tooth);
        v.Has(tooth, "fracture", "L").Says("Broken tooth").Finds("Fractured restoration").Is("Tooth fracture", "Moderate", tooth).Exam(Bp(c), c.Between(66, 84), "Good", Bpe(c, 0, 2));
        if (c.Chance(0.4))
        {
            v.Text($"Large old silver filling in {tooth} with one broken cusp. Tooth is alive, no crack across the floor. Rebuilt with a bonded filling today. A cover for the cusps would last longer; the patient wants to wait.")
                .Did("Composite restoration", tooth).Made(tooth, "filling", "MODL", "Composite").Uses("Composite, shade A3").Back(180);
            c.Pays = Pays.Now;
            return;
        }
        v.Text($"Large old silver filling in {tooth} with one broken cusp. The rest of the tooth is strong and alive. Best option: a ceramic onlay that covers the weak cusps. Scan taken and temporary placed.")
            .Plans("Inlay or onlay", tooth).Scan(Upper(tooth) ? "upper" : "lower")
            .Special("onlay", "prosthodontics", "Inlay or onlay", [tooth], "Impression", new { material = "Lithium disilicate", toothShade = "A2", margin = "Shoulder", marginPosition = "Above the gum", core = "Composite", provisional = "Chairside", impression = "Digital scan", biteRecord = "Digital scan", lab = Shop.Ceramics }, null, 10)
            .Order("onlay", Shop.Ceramics, "Inlay or onlay", [tooth], "Lithium disilicate", "A2", "Cover the broken cusp, 1.5 mm thickness on the biting surface.", 7, 1000).Back(9);
        c.See("layla", "Crowns and bridges", 9, "Fit the ceramic onlay").Says("Other").Finds("No visible abnormality").Is("Tooth fracture", "Mild", tooth)
            .Text("Onlay tried in, edges closed, floss clicks on both sides. Bonded under rubber dam. Bite adjusted with a fine diamond and polished.").Did("Inlay or onlay", tooth).Fit("onlay").Uses("Resin cement")
            .Special("onlay", "prosthodontics", "Inlay or onlay", [tooth], "Fitted", new { fit = "Good", contacts = "Good", occlusion = "Adjusted", appearance = "Yes", cement = "Resin cement", excessRemoved = true }, null, null, "Completed").Back(180);
        c.Pays = c.One(Pays.Now, Pays.Advance);
    }

    private static void BrokenFrontTooth(Case c)
    {
        c.Adult(18, 32, false).With(Medical.Healthy);
        var tooth = c.One(11, 21);
        c.Came = "walk-in";
        var v = c.See("layla", "Emergency visit", 0, c.One("Broke a front tooth playing football", "Fell and broke a front tooth")).RightNow();
        v.Has(tooth, "fracture", "MB", null, null, "Enamel and dentine, no exposure").Says("Broken tooth").Finds("Sensitivity to cold").Is("Tooth fracture", "Moderate", tooth).Exam(Bp(c), c.Between(70, 92), "Good")
            .Text($"One third of the crown of {tooth} is missing, the pulp is covered. Not loose, normal answer to cold. Built up in three shades today. Nerve to be tested again in 6 weeks. A sports guard was recommended.")
            .Did("Composite restoration", tooth).Made(tooth, "filling", "MB", "Composite").XRay(tooth, "Root intact after the accident").Uses("Composite, shade A2").Back(42);
        c.See("layla", "Follow-up visit", 42, "Test the nerve of the front tooth").Says("Routine check-up").Finds("No visible abnormality").Is("Tooth fracture", "Mild", tooth)
            .Text("Normal answer to cold, same as the neighbour. No colour change. Polished the edge.").WithoutCharge("Planned check after the accident").Back(180);
    }

    private static void NightGrinding(Case c)
    {
        c.Adult(26, 50).With(c.One(Medical.Healthy, Medical.Anxious, Medical.Healthy));
        var v = c.See(c.One(Owner, "sherif"), "Dental consultation", 0, c.One("Wakes up with a tired jaw", "Partner hears grinding at night", "Headache in the morning"));
        c.OldWork(v);
        foreach (var t in new[] { 13, 23, 33, 43 }.Where(c.IsFree)) v.Has(t, "wear", "O");
        v.Says("Jaw discomfort").Finds("Tenderness").Is("Occlusion / orthodontic", "Moderate").Exam(Bp(c), c.Between(66, 86), "Good", Bpe(c, 0, 1), "Tender", c.Between(38, 46), outside: "Both chewing muscles are firm and tender to pressure.")
            .Text("Flat canines and tender chewing muscles fit with grinding at night. No joint locking. Upper hard guard planned. Jaw rest during the day: lips together, teeth apart. Scan taken for the laboratory.")
            .Plans("Night guard").Scan("upper").Order("guard", Shop.Dentures, "Night guard", [], "Hard acrylic", null, "Upper guard, even contact on all lower teeth, canine guidance.", 6, 450).Back(8);
        c.See(v.Doctor, "Follow-up visit", 8, "Fit the night guard").Says("Jaw discomfort").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild")
            .Text("Guard seats well and holds. Contacts evened out. Wear every night, clean with a brush and cold water.").Did("Night guard").Fit("guard").Back(30);
        if (c.Chance(0.6)) c.See(v.Doctor, "Follow-up visit", 30, "How the night guard is working").Says("Jaw discomfort").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild")
            .Text("Morning headaches are gone, the muscles are softer. Small marks on the guard show that it is being used. Bring it to every check-up.").WithoutCharge("Included in the night guard").Back(180);
    }

    private static void WornTeeth(Case c)
    {
        c.Adult(28, 48).With(Medical.Reflux);
        var v = c.See("layla", "Dental consultation", 0, "Front teeth look shorter and feel sensitive");
        foreach (var t in new[] { 12, 11, 21, 22 }) v.Has(t, "wear", "L");
        foreach (var t in new[] { 36, 46 }) v.Has(t, "wear", "O");
        v.Says("Sensitivity").Finds("Sensitivity to cold").Is("Other", "Moderate", 11).Exam(Bp(c), c.Between(66, 80), "Good", Bpe(c, 0, 1), sores: ("Oropharynx", "Mild redness, fits with reflux."))
            .Text("Smooth loss of tooth on the inner side of the upper front teeth, typical for acid from the stomach. Not from brushing. Letter to the physician about the reflux. Fluoride first, then thin composite cover.")
            .Did("Desensitising varnish").Plans("Composite restoration", 11, 21).Refer("General medical review", "Tooth wear pattern suggests acid reflux that is not fully controlled. Please review the treatment.").Back(21);
        c.See("layla", "Filling", c.Between(18, 26), "Cover the worn front teeth").Says("Sensitivity").Finds("Sensitivity to cold").Is("Other", "Mild", 11)
            .Text("Physician doubled the omeprazole. Worn inner surfaces of 11 and 21 covered with composite, length kept. The patient notices less sensitivity straight away.")
            .Did("Composite restoration", 11, 21).Made(11, "filling", "L", "Composite").Made(21, "filling", "L", "Composite").Uses("Composite, shade A2").Back(180);
    }

    private static void SensitiveTeeth(Case c)
    {
        c.Adult(25, 45).With(Medical.Healthy);
        var v = c.See(Owner, "Dental consultation", 0, "Teeth hurt with cold water and ice cream");
        foreach (var t in new[] { 14, 24, 34, 44 }) v.Has(t, "wear", "C");
        c.OldWork(v, 14, 24, 34, 44);
        v.Says("Sensitivity").Finds("Sensitivity to cold").Is("Preventive review", "Mild", 24).Exam(Bp(c), c.Between(62, 80), "Good", Bpe(c, 0, 1))
            .Text("Gum has moved back a little on the premolars, no decay. Brushes across with a hard brush. Varnish on the open necks, soft brush, toothpaste for sensitive teeth. If it does not settle in four weeks we cover the necks.")
            .Did("Desensitising varnish").Explains("sensitivity").Back(30);
    }

    private static void SmileImprovement(Case c)
    {
        c.Adult(22, 40, c.Chance(0.75)).With(Medical.Healthy);
        var teeth = new[] { 12, 11, 21, 22 };
        var v = c.See("layla", "Dental consultation", 0, c.One("Wants a brighter smile before a wedding", "Gap between the front teeth", "Not happy with the colour of the front teeth"));
        c.OldWork(v, teeth);
        v.Says("Other").Finds("No visible abnormality").Is("Other", "Mild", 11).Exam(Bp(c), c.Between(64, 80), "Good", Bpe(c, 0, 0))
            .Text("Healthy teeth, colour A3. Options shown with a trial on two teeth: whitening alone, or whitening first and then thin composite on four teeth. The patient chose both steps.")
            .Did("Cleaning / scaling").Plans("Tooth whitening").Plans("Composite veneer", teeth).Back(7);
        c.See("layla", "Crowns and bridges", c.Between(5, 9), "Whitening in the clinic").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", 11)
            .Text("Gums protected, three rounds of 12 minutes. Colour from A3 to A1. A little tingling in the lower front teeth, varnish applied. No coffee or tea for two days.").Did("Tooth whitening").Back(14);
        var last = c.See("layla", "Crowns and bridges", c.Between(14, 18), "Composite on the four front teeth").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", 11)
            .Text("Colour is stable at A1. Four front teeth covered with composite without drilling, the gap is closed, edges polished. The patient is very happy.").Did("Composite veneer", teeth).Uses("Composite, shade A2", 2).Back(180);
        foreach (var t in teeth) last.Made(t, "veneer", "", "Composite");
        c.Pays = c.One(Pays.Now, Pays.Half);
    }

    private static void LooseCrown(Case c)
    {
        c.Adult(38, 66).With(c.One(Medical.Healthy, Medical.Hypertension));
        var tooth = c.One(15, 25, 36, 46);
        c.Came = "walk-in";
        var v = c.See(Owner, "Emergency visit", 0, "The crown came off while eating").RightNow();
        v.Has(tooth, "rct").Has(tooth, "crown", "", "Metal-ceramic");
        c.OldWork(v, tooth);
        v.Says("Other").Finds("Fractured restoration").Is("Other", "Mild", tooth).Exam(Bp(c), c.Between(66, 84), "Fair")
            .Text($"The patient brought the crown of {tooth}. Tooth and crown are intact, no decay. Both cleaned and the crown cemented again. If it comes off a second time, a new one is needed.").Did("Crown re-cemented", tooth).XRay(tooth, "Root before cementing").Back(180);
    }

    private static void DryMouthCare(Case c)
    {
        c.Adult(66, 81).With(Medical.Warfarin);
        var teeth = new[] { 33, 43, 34 };
        var v = c.See(Owner, "Dental consultation", 0, "Dry mouth, and brown spots near the gum");
        foreach (var t in new[] { 16, 26, 36, 46 }) v.Has(t, "missing");
        foreach (var t in teeth) v.Has(t, "caries", "C").Will(t, "filling", "C", "Glass ionomer");
        v.Says("Other").Finds("Visible cavity").Is("Dental caries", "Moderate", 33).Exam(Bp(c), c.Between(64, 82), "Fair", "2 X 2 2 2 2", sores: ("Tongue", "Dry, slightly smooth surface."))
            .Text("Three root cavities near the gum, caused by a dry mouth. Warfarin continues; nothing planned that would bleed. Strong fluoride toothpaste, water at the bedside, sugar-free gum. Glass ionomer fillings because they give off fluoride.")
            .Did("Fluoride application").Plans("Glass ionomer filling", teeth).Refer("General medical review", "Dry mouth with new root decay. Could one of the medicines be changed? Warfarin should not be stopped.").Back(10);
        var f = c.See(Owner, "Filling", c.Between(7, 12), "Fillings near the gum").Says("Other").Finds("Visible cavity").Is("Dental caries", "Moderate", 33)
            .Text("Three fillings near the gum without anaesthetic, soft decay removed by hand. No bleeding. Daughter was shown how to help in the evening.").Did("Glass ionomer filling", teeth).Uses("Glass ionomer capsules", 3).Back(90);
        foreach (var t in teeth) f.Made(t, "filling", "C", "Glass ionomer");
    }

    private static void SecondOpinion(Case c)
    {
        c.Adult(30, 60).With(c.One(Medical.Healthy, Medical.NotAsked));
        var tooth = c.One(16, 26, 36, 46);
        var v = c.See(Owner, "Dental consultation", 0, "Was told to remove a tooth, wants a second opinion");
        v.Has(tooth, "caries", "MOD").Has(tooth, "periapical");
        c.OldWork(v, tooth);
        v.Says("Other").Finds("Radiographic finding", "Visible cavity").Is("Pulpal condition", "Moderate", tooth).Exam(Bp(c), c.Between(66, 88), "Fair", Bpe(c, 1, 2))
            .Text($"Tooth {tooth} can be saved: enough healthy tooth above the gum and no crack seen. Two ways explained: root canal treatment with a crown, or removal and an implant. The patient will decide with the family.")
            .XRay(tooth, "Dark area at the root tip")
            .Offers(new($"Upper or lower molar {tooth}: save or replace", "Both ways were explained with the X-ray on the screen.",
            [
                new("Keep the tooth", true, "Keeps the own tooth. Two visits and a crown.", "Success is high but not certain. The crown is needed soon after.", [(1, "High", "Root canal treatment", tooth, 2, null), (2, "Routine", "Crown", tooth, 2, "Within a month")]),
                new("Remove and replace", false, "Solves the infection at once.", "Months without a tooth, higher cost, a small operation.", [(1, "High", "Simple extraction", tooth, 1, null), (3, "Elective", "Implant placement", tooth, 4, "After healing")]),
            ], null, c.Chance(0.5) ? "The patient wants to think about the cost first." : null)).Back(21);
    }

    private static void HighFilling(Case c)
    {
        c.Adult(22, 50).With(Medical.Healthy);
        var tooth = c.One(26, 36, 46);
        var v = c.See("layla", "Filling", 0, "Wants a silver filling replaced");
        v.Has(tooth, "filling", "O", "Amalgam");
        c.OldWork(v, tooth);
        v.Says("Other").Finds("Fractured restoration").Is("Dental caries", "Mild", tooth).Exam(Bp(c), c.Between(66, 82), "Good", Bpe(c, 0, 1))
            .Text($"Open edge on the old filling in {tooth}, some decay below it. Replaced with composite under rubber dam.").Did("Composite restoration", tooth).Made(tooth, "filling", "OB", "Composite").Uses("Composite, shade A2");
        c.See("layla", "Follow-up visit", c.Between(2, 4), "The new filling feels high").Says("Tooth pain").Finds("Tenderness").Is("Other", "Mild", tooth)
            .Text("Pain on biting since the numbness went away. One high contact, removed and polished. Comfortable straight away. The nerve answers normally.").WithoutCharge("Small correction of our own filling").Back(180);
    }

    // ---------------- Roots ----------------

    /// <summary>The visits of a root canal treatment with Dr. Hany: diagnosis with cleaning, then filling.</summary>
    private static void RootCanal(Case c, int tooth, int after, string pulp, string apical, bool referred, bool oneVisit = false, string? trouble = null)
    {
        const string kind = "Root canal treatment";
        string[] washed = ["Sodium hypochlorite", "EDTA"];
        var dam = c.Health.Allergies.Contains("Latex") ? "latex-free rubber dam" : "rubber dam";
        var first = c.See("hany", kind, after, $"Root canal treatment {tooth}").Says("Tooth pain").Finds("Tenderness", "Radiographic finding").Is("Pulpal condition", "Severe", tooth)
            .Special("root", "endodontics", kind, [tooth], "Assessment", new
            {
                cold = pulp == "Pulp necrosis" ? "No response" : "Lingering pain", percussion = apical == "Normal apical tissues" ? "Not tender" : "Tender", palpation = "Not tender", swelling = "None", probing = c.Between(2, 3),
                pulpDiagnosis = pulp, apicalDiagnosis = apical, restorability = "Yes", difficulty = Molars.Contains(tooth) ? "Moderate" : "Minimal",
            })
            .Uses("Articaine 4% cartridges", 2).Uses("Rotary files, assorted");
        if (!referred) first.Exam(Bp(c), c.Between(72, 92), "Fair", Bpe(c, 0, 2));
        if (oneVisit)
        {
            first.Text($"Single visit: {dam}, canal cleaned, dried and filled. X-ray shows the filling 1 mm from the end of the root. Tooth closed with composite.")
                .Special("root", "endodontics", kind, [tooth], "Root filling", new { canals = Canals(c, tooth, true), isolation = "Rubber dam", irrigants = washed, technique = "Single cone with bioceramic sealer", sealer = "Bioceramic", fillingLength = "0–2 mm from the apex", temporary = "None", medicament = "None" }, null, 180)
                .Did(kind, tooth).Made(tooth, "rct").XRay(tooth, "Root filling, same visit", after: true).Uses("Gutta-percha points").Relief().Back(180);
            return;
        }
        first.Text($"{char.ToUpper(dam[0])}{dam[1..]}, {Canals(c, tooth, false).Length} canals found and cleaned to full length. {(trouble is null ? "Calcium hydroxide inside, tight temporary filling." : trouble)} Mild soreness for two days is normal.")
            .Special("root", "endodontics", kind, [tooth], "Cleaning and shaping", (object)(trouble is null
                ? new { canals = Canals(c, tooth, false), isolation = "Rubber dam", irrigants = washed, medicament = "Calcium hydroxide", temporary = "Glass ionomer", events = Array.Empty<string>() }
                : new { canals = Canals(c, tooth, false), isolation = "Rubber dam", irrigants = washed, medicament = "Calcium hydroxide", temporary = "Glass ionomer", events = new[] { "Separated instrument" } }), null, 10)
            .Relief().Back(9);
        c.See("hany", kind, c.Between(6, 10), $"Fill the roots of {tooth}").Says("Other").Finds("No visible abnormality").Is("Pulpal condition", "Mild", tooth)
            .Text("No pain since the last visit, dry canals, no smell. Roots filled, X-ray checked together with the patient. The tooth is brittle now: a crown within four weeks.")
            .Special("root", "endodontics", kind, [tooth], "Root filling", new { canals = Canals(c, tooth, true), isolation = "Rubber dam", irrigants = washed, technique = c.One("Warm vertical", "Single cone with bioceramic sealer"), sealer = "Bioceramic", fillingLength = "0–2 mm from the apex", temporary = "Glass ionomer" }, null, 180)
            .Did(kind, tooth).Made(tooth, "rct").XRay(tooth, "Root filling to the end of the roots", after: true).Uses("Gutta-percha points").Plans("Crown", tooth).Back(14);
    }

    private static void AfterRootCanal(Case c, int tooth)
    {
        if (c.Chance(0.22)) return; // still waiting for the crown: it shows up in the follow-ups
        var (material, shade) = (c.One("Zirconia", "Zirconia", "Lithium disilicate", "Metal-ceramic"), c.One("A2", "A3", "A2", "B2"));
        CrownSteps(c, tooth, material, shade, c.Between(7, 16), $"Crown for tooth {tooth}", "crown", post: c.Chance(0.3));
        CrownFit(c, tooth, material, 9, "crown").Back(180);
        c.Pays = c.One(Pays.Now, Pays.Half, Pays.Advance, Pays.Plan);
    }

    private static void MolarRootCanal(Case c)
    {
        c.Adult(24, 58).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Latex, Medical.Hypertension, Medical.Epilepsy));
        var tooth = c.One(16, 26, 36, 46, 47);
        var v = c.See("hany", "Root canal consultation", 0, c.One("Referred by another dentist for a root canal", "Pain on biting for two weeks", "Tooth hurts with hot drinks"));
        c.OldWork(v, tooth);
        v.Has(tooth, "caries", "MO").Has(tooth, "periapical").Says("Tooth pain").Finds("Radiographic finding", "Tenderness").Is("Pulpal condition", "Moderate", tooth).Exam(Bp(c), c.Between(68, 90), "Fair", Bpe(c, 0, 2))
            .Text($"No answer to cold on {tooth}, tender when tapped, dark area at the root tips. Root canal treatment in two visits, then a crown. Chances and limits explained.").XRay(tooth, "Dark area at the root tips", dicom: c.Chance(0.25)).Plans("Root canal treatment", tooth).Will(tooth, "rct").Back(5);
        RootCanal(c, tooth, c.Between(2, 5), "Pulp necrosis", "Asymptomatic apical periodontitis", true, trouble: c.Chance(0.18) ? "The tip of a file separated in the MB canal, bypassed to full length and the patient was told." : null);
        AfterRootCanal(c, tooth);
    }

    private static void OneVisitRootCanal(Case c)
    {
        c.Adult(22, 56).With(c.One(Medical.Healthy, Medical.Thyroid));
        var tooth = c.One(15, 25, 35, 45, 12, 22);
        RootCanal(c, tooth, 0, "Symptomatic irreversible pulpitis", "Normal apical tissues", false, oneVisit: true);
        var v = c.Visits[^1];
        v.Has(tooth, "caries", tooth % 10 <= 3 ? "MB" : "DO").Did("Composite restoration", tooth).Made(tooth, "filling", tooth % 10 <= 3 ? "ML" : "DO", "Composite");
    }

    private static void RootCanalAgain(Case c)
    {
        c.Adult(32, 60).With(c.One(Medical.Healthy, Medical.Hypertension));
        var tooth = c.One(16, 26, 36, 46);
        const string kind = "Root canal retreatment";
        var v = c.See("hany", "Root canal consultation", 0, "Pain again in a tooth with an old root canal");
        v.Has(tooth, "rct").Has(tooth, "filling", "MOD", "Composite").Has(tooth, "periapical");
        c.OldWork(v, tooth);
        v.Says("Tooth pain").Finds("Radiographic finding").Is("Pulpal condition", "Moderate", tooth).Exam(Bp(c), c.Between(68, 88), "Good", Bpe(c, 0, 1))
            .Text("Short old root filling with a dark area at one root. One canal was probably never found. Treatment can be done again with a good chance. The alternative is a small operation at the root tip.")
            .Special("again", "endodontics", kind, [tooth], "Assessment", new { cold = "Not tested", percussion = "Tender", biteTest = "Pain on biting", swelling = "None", probing = 3, pulpDiagnosis = "Previously treated", apicalDiagnosis = "Symptomatic apical periodontitis", restorability = "Yes", difficulty = "High" })
            .Plans(kind, tooth).XRay(tooth, "Short old root filling", dicom: true).Back(7);
        c.See("hany", "Root canal treatment", c.Between(4, 8), "Clean the canals again").Says("Tooth pain").Finds("Tenderness").Is("Pulpal condition", "Moderate", tooth)
            .Text("Old filling material removed. The missing canal was found with magnification and cleaned. Calcium hydroxide for two weeks.")
            .Special("again", "endodontics", kind, [tooth], "Cleaning and shaping", new { canals = Canals(c, tooth, false), isolation = "Rubber dam", irrigants = new[] { "Sodium hypochlorite", "EDTA", "Chlorhexidine" }, medicament = "Calcium hydroxide", temporary = "Glass ionomer" }, null, 14).Uses("Rotary files, assorted", 2).Relief().Back(14);
        c.See("hany", "Root canal treatment", c.Between(13, 16), "Fill the canals").Says("Other").Finds("No visible abnormality").Is("Pulpal condition", "Mild", tooth)
            .Text("Free of pain for ten days. All canals filled to the end. New X-ray in six months to see the bone fill in.")
            .Special("again", "endodontics", kind, [tooth], "Root filling", new { canals = Canals(c, tooth, true), isolation = "Rubber dam", irrigants = new[] { "Sodium hypochlorite", "EDTA" }, technique = "Warm vertical", sealer = "Epoxy resin", fillingLength = "0–2 mm from the apex", temporary = "Glass ionomer" }, null, 180).Did(kind, tooth).XRay(tooth, "New root filling", after: true).Uses("Gutta-percha points").Back(180);
        c.Pays = c.One(Pays.Now, Pays.Half);
    }

    private static void SavingThePulp(Case c)
    {
        c.Adult(18, 26).With(Medical.Healthy);
        var tooth = c.One(36, 46, 26);
        var v = c.See("hany", "Root canal consultation", 0, "Deep cavity, wants to avoid a root canal");
        c.OldWork(v, tooth);
        v.Has(tooth, "caries", "MO").Says("Sensitivity").Finds("Visible cavity", "Sensitivity to cold").Is("Pulpal condition", "Moderate", tooth).Exam(Bp(c), c.Between(62, 78), "Fair", Bpe(c, 0, 1))
            .Text("Very deep decay, but cold pain goes away in seconds and the root tips look healthy. Under rubber dam a small part of the nerve was removed, bleeding stopped in three minutes, covered with MTA and closed. The nerve may live on: test in 6 weeks.")
            .Special("pulp", "endodontics", "Vital pulp therapy", [tooth], "Assessment", new { cold = "Lingering pain", percussion = "Not tender", swelling = "None", pulpDiagnosis = "Reversible pulpitis", apicalDiagnosis = "Normal apical tissues", restorability = "Yes" })
            .Special("pulp", "endodontics", "Vital pulp therapy", [tooth], "Pulp treatment", new { pulpProcedure = "Partial pulpotomy", pulpMaterial = "MTA", haemostasis = "Within 5 minutes", pulpIsolation = "Rubber dam" }, null, 42)
            .Did("Vital pulp therapy", tooth).Did("Composite restoration", tooth).Made(tooth, "filling", "MO", "Composite").XRay(tooth, "Deep decay, healthy root tips").Uses("MTA, 1 g").Uses("Composite, shade A2").Back(42);
        c.See("hany", "Follow-up visit", 42, "Test the nerve").Says("Routine check-up").Finds("No visible abnormality").Is("Pulpal condition", "Mild", tooth)
            .Text("No pain at all. The nerve answers normally to cold. X-ray unchanged. The next check is in six months.").Special("pulp", "endodontics", "Vital pulp therapy", [tooth], "Review", new { symptoms = "None", pai = 1, healing = "Healed" }, null, 180).WithoutCharge("Planned check after the pulp treatment").Back(180);
    }

    private static void SwollenFace(Case c)
    {
        c.Adult(24, 55).With(c.One(Medical.Penicillin, Medical.Healthy, Medical.Diabetes));
        var tooth = c.One(36, 46, 14, 24);
        c.Came = "walk-in";
        var v = c.See("hany", "Emergency visit", 0, "Swollen face and strong pain since yesterday").RightNow();
        c.OldWork(v, tooth);
        v.Has(tooth, "caries", "MOD").Has(tooth, "periapical").Says("Swelling", "Tooth pain").Finds("Tenderness", "Radiographic finding").Is("Pulpal condition", "Severe", tooth)
            .Exam(Bp(c), c.Between(88, 104), "Fair", null, "Normal", c.Between(34, 42), "Tender", "Asymmetry", "Soft, warm swelling of the cheek. Swallows and breathes normally. 37.9 °C.")
            .Text($"Abscess from {tooth}. The canal was opened and pus drained, the pressure eased at once. Antibiotic because the face is swollen and there is a fever. Told to go to hospital at once if swallowing or breathing becomes hard. Phone call planned for tomorrow.")
            .Special("root", "endodontics", "Root canal treatment", [tooth], "Assessment", new { cold = "No response", percussion = "Very tender", palpation = "Tender", swelling = "Facial", probing = 3, pulpDiagnosis = "Pulp necrosis", apicalDiagnosis = "Acute apical abscess", restorability = "Yes", difficulty = "Moderate" })
            .Did("Drainage of an abscess", tooth).Plans("Root canal treatment", tooth).Will(tooth, "rct").XRay(tooth, "Dark area at the root tip").Antibiotic().Relief(strong: true).Back(2);
        c.See("hany", "Follow-up visit", 2, "Check the swelling").Says("Swelling").Finds("Tenderness").Is("Pulpal condition", "Moderate", tooth).Exam(null, null, null, null, "Normal", 44, "Palpable", "Asymmetry", "Swelling is half the size, no fever.")
            .Text("Much better, sleeps again. Antibiotic taken as told, no stomach trouble. Root canal treatment can go on next week.").WithoutCharge("Check after the emergency").Back(5);
        var again = c.Visits.Count;
        RootCanal(c, tooth, c.Between(4, 6), "Pulp necrosis", "Acute apical abscess", true);
        c.Visits[again].Records.RemoveAt(0); // the diagnosis was written on the first evening
        AfterRootCanal(c, tooth);
    }

    private static void GreyFrontTooth(Case c)
    {
        c.Adult(20, 38).With(Medical.Healthy);
        var tooth = c.One(11, 21);
        var v = c.See("hany", "Root canal consultation", 0, "One front tooth turned grey after an old accident");
        v.Has(tooth, "periapical").Has(tooth, "other", "", null, "Grey colour after an old accident");
        c.OldWork(v, tooth);
        v.Says("Other").Finds("Radiographic finding").Is("Pulpal condition", "Mild", tooth).Exam(Bp(c), c.Between(62, 80), "Good", Bpe(c, 0, 1))
            .Text("Hit the tooth on a swing about ten years ago. No answer to cold, small dark area at the tip. Cleaned and filled today, whitening from the inside planned at the next visit.")
            .Special("root", "endodontics", "Root canal treatment", [tooth], "Assessment", new { cold = "No response", percussion = "Not tender", palpation = "Not tender", swelling = "None", probing = 2, pulpDiagnosis = "Pulp necrosis", apicalDiagnosis = "Asymptomatic apical periodontitis", restorability = "Yes", difficulty = "Minimal" })
            .Special("root", "endodontics", "Root canal treatment", [tooth], "Root filling", new { canals = Canals(c, tooth, true), isolation = "Rubber dam", irrigants = new[] { "Sodium hypochlorite" }, technique = "Warm vertical", sealer = "Bioceramic", fillingLength = "0–2 mm from the apex" }, null, 90)
            .Did("Root canal treatment", tooth).Made(tooth, "rct").XRay(tooth, "Root filling after the old accident", dicom: c.Chance(0.4), after: true).Uses("Gutta-percha points").Back(14);
        c.See("layla", "Follow-up visit", c.Between(12, 18), "Whitening of the grey tooth").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth)
            .Text("Bleaching paste placed inside the tooth and sealed. Colour already two steps lighter. Will be changed once more if needed.").Did("Tooth whitening", tooth).Back(10);
    }

    // ---------------- Crowns, bridges and dentures ----------------

    private static void SingleCrown(Case c)
    {
        c.Adult(28, 66).With(c.One(Medical.Healthy, Medical.Healthy, Medical.Hypertension, Medical.Diabetes));
        var tooth = c.One(16, 26, 36, 46, 15, 25, 47);
        var remake = c.Chance(0.3);
        var v = c.See("salma", "Dental consultation", 0, c.One("Tooth with a root canal needs a crown", "Large filling keeps breaking", "Wants a crown on a weak tooth"));
        v.Has(tooth, "rct").Has(tooth, "filling", "MOD", "Composite").Has(tooth, "fracture", "B");
        c.OldWork(v, tooth);
        var (material, shade) = (c.One("Zirconia", "Lithium disilicate", "Metal-ceramic"), c.One("A2", "A3", "B2", "A3.5"));
        v.Says("Broken tooth").Finds("Fractured restoration").Is("Tooth fracture", "Moderate", tooth).Exam(Bp(c), c.Between(66, 86), "Good", Bpe(c, 0, 2))
            .Text($"Tooth {tooth} is root filled with a thin outer wall. A crown protects it from splitting. {material} chosen after looking at samples, colour {shade}.")
            .Special("crown", "prosthodontics", "Crown", [tooth], "Planning", new { material, toothShade = shade }).Plans("Crown", tooth).Will(tooth, "crown", "", material).XRay(tooth, "Root filling and bone before the crown").Back(6);
        CrownSteps(c, tooth, material, shade, c.Between(3, 7), $"Prepare tooth {tooth} for a crown", "crown", remake: remake);
        if (remake)
        {
            c.See("salma", "Crowns and bridges", 9, "Fit the new crown").Says("Other").Finds("No visible abnormality").Is("Tooth fracture", "Mild", tooth)
                .Text("Crown is one shade too light and open on the back side. Not accepted. New scan and a photo of the colour sent, the temporary crown is back in place. Apologised for the extra visit.")
                .Special("crown", "prosthodontics", "Crown", [tooth], "Try-in", new { fit = "Remake", contacts = "Open", appearance = "Changes wanted", labNote = "Shade one step darker, close the back contact." }, "Sent back to the laboratory.", 8).WithoutCharge("Crown sent back to the laboratory").Back(8);
        }
        CrownFit(c, tooth, material, remake ? 8 : 9, "crown").Back(180);
        c.Pays = c.One(Pays.Now, Pays.Advance, Pays.Advance, Pays.Half);
    }

    private static void ThreeUnitBridge(Case c)
    {
        c.Adult(36, 64).With(c.One(Medical.Healthy, Medical.Hypertension, Medical.Smoker));
        var (a, gap, b) = c.One((35, 36, 37), (45, 46, 47), (15, 16, 17), (24, 25, 26));
        var v = c.See("salma", "Dental consultation", 0, c.One("Missing tooth, does not want an implant", "Cannot chew on one side"));
        v.Has(gap, "missing").Has(a, "filling", "DO", "Composite").Has(b, "filling", "MO", "Amalgam");
        c.OldWork(v, a, gap, b);
        object[] units = [new { tooth = a, role = "Abutment", condition = "Vital", ferrule = 4 }, new { tooth = gap, role = "Pontic", condition = "Not applicable" }, new { tooth = b, role = "Abutment", condition = "Vital", ferrule = 3.5 }];
        v.Says("Other").Finds("No visible abnormality").Is("Other", "Moderate", gap).Exam(Bp(c), c.Between(66, 86), "Fair", Bpe(c, 1, 2))
            .Text($"Gap at {gap} for about three years. Both neighbours have fillings and good bone, so a bridge is reasonable. Implant explained as the option that leaves the neighbours alone.")
            .Special("bridge", "prosthodontics", "Bridge", [a, gap, b], "Planning", new { material = "Zirconia", toothShade = "A3", units }).Plans("Bridge", gap).Will(a, "abutment", "", "Zirconia").Will(gap, "pontic", "", "Zirconia").Will(b, "abutment", "", "Zirconia")
            .Offers(new($"Replace the missing tooth {gap}", null,
            [
                new("Bridge on the neighbours", true, "Fixed teeth in two weeks, no operation.", "Two neighbouring teeth are prepared. Special floss every day.", [(2, "Routine", "Bridge", gap, 2, "Three units, zirconia")]),
                new("Implant", false, "The neighbours stay untouched.", "A small operation and about four months of healing.", [(3, "Elective", "Implant placement", gap, 4, null), (3, "Elective", "Implant crown", gap, 2, null)]),
            ], 0)).XRay(b, "Bone around the supporting teeth").Back(7);
        c.See("salma", "Crowns and bridges", c.Between(5, 9), "Prepare the bridge").Says("Other").Finds("No visible abnormality").Is("Other", "Moderate", gap)
            .Text("Both supporting teeth prepared, nerves protected. Digital scan of both jaws, temporary bridge in place. The patient was asked to avoid sticky food.")
            .Special("bridge", "prosthodontics", "Bridge", [a, gap, b], "Impression", new { material = "Zirconia", toothShade = "A3", margin = "Chamfer", marginPosition = "At the gum", core = "Not needed", provisional = "Chairside", impression = "Digital scan", biteRecord = "Digital scan", lab = Shop.Ceramics }, null, 14)
            .Scan(Upper(gap) ? "upper" : "lower").Order("bridge", Shop.Ceramics, "Bridge", [a, gap, b], "Zirconia", "A3", "Three units. Leave room under the middle tooth for a small brush.", 9, 2700).Uses("Articaine 4% cartridges", 2).Back(12);
        c.See("salma", "Crowns and bridges", 12, "Fit the bridge").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", gap)
            .Text("Bridge goes down without pressure, edges closed, brush passes under the middle tooth. Cemented, excess removed. Shown how to use super floss.").Did("Bridge", gap).Made(a, "abutment", "", "Zirconia").Made(gap, "pontic", "", "Zirconia").Made(b, "abutment", "", "Zirconia").Fit("bridge").Uses("Resin cement")
            .Special("bridge", "prosthodontics", "Bridge", [a, gap, b], "Fitted", new { fit = "Good", contacts = "Good", occlusion = "Adjusted", appearance = "Yes", cement = "Resin-modified glass ionomer", excessRemoved = true }, null, null, "Completed").Back(180);
        c.Pays = c.One(Pays.Advance, Pays.Plan);
    }

    private static void Veneers(Case c)
    {
        c.Adult(24, 42, true).With(Medical.Healthy);
        int[] teeth = [13, 12, 11, 21, 22, 23];
        var v = c.See("salma", "Dental consultation", 0, "Wants veneers on the upper front teeth");
        foreach (var t in teeth.Where(t => t % 10 <= 2)) v.Has(t, "filling", c.One("M", "D", "MB"), "Composite");
        c.OldWork(v, teeth);
        v.Says("Other").Finds("No visible abnormality").Is("Other", "Mild", 11).Exam(Bp(c), c.Between(62, 78), "Good", Bpe(c, 0, 0))
            .Text("Old, stained fillings on the four front teeth, uneven edges. Six ceramic veneers planned. A trial smile in temporary material was shown and photographed for the patient. Colour BL4 was too white, B1 agreed.")
            .Special("smile", "prosthodontics", "Veneer", teeth, "Planning", new { material = "Lithium disilicate", toothShade = "B1" }).Plans("Veneer", teeth).Scan("upper")
            .Offers(new("Six upper veneers", "The patient saw a trial smile before deciding.",
                [new("Ceramic veneers 13 to 23", true, "Stable colour and shape for many years.", "A thin layer of enamel is removed and cannot be put back.", [(2, "Elective", "Veneer", 11, 3, "Six teeth, 13 to 23")]),
                 new("Composite on four teeth", false, "No drilling, lower cost.", "Needs polishing every year and can stain.", [(2, "Elective", "Composite veneer", 11, 1, "Teeth 12 to 22")])], 0)).Back(9);
        foreach (var t in teeth) v.Will(t, "veneer", "", "Ceramic");
        c.See("salma", "Crowns and bridges", c.Between(7, 11), "Prepare the veneers").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", 11)
            .Text("Six teeth prepared by about half a millimetre, still in enamel. Scan, photos of the colour, temporary veneers from the trial smile.")
            .Special("smile", "prosthodontics", "Veneer", teeth, "Impression", new { material = "Lithium disilicate", toothShade = "B1", stumpShade = "ND2", margin = "Chamfer", marginPosition = "Above the gum", provisional = "Chairside", impression = "Digital scan", lab = Shop.Ceramics }, null, 12)
            .Order("smile", Shop.Ceramics, "Veneer", teeth, "Lithium disilicate", "B1", "Copy the shape of the trial smile. Light surface texture, edges slightly see-through.", 10, 5400).Back(13);
        var fit = c.See("salma", "Crowns and bridges", 13, "Fit the veneers").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", 11)
            .Text("Tried in with colour paste, approved in daylight. Bonded one by one under rubber dam. Bite free when moving forward. A night guard is advised.").Did("Veneer", teeth).Fit("smile").Uses("Resin cement", 2)
            .Special("smile", "prosthodontics", "Veneer", teeth, "Fitted", new { fit = "Good", contacts = "Good", occlusion = "Good", appearance = "Yes", cement = "Resin cement", excessRemoved = true }, null, 14, "Completed").Back(14);
        foreach (var t in teeth) fit.Made(t, "veneer", "", "Ceramic");
        c.Pays = Pays.Plan;
    }

    private static void FullDentures(Case c)
    {
        c.Adult(64, 82).With(c.One(Medical.Hypertension, Medical.Diabetes, Medical.HeartStent, Medical.Healthy));
        const string kind = "Complete denture";
        var v = c.See("salma", "Dentures", 0, c.One("Old denture is loose and hurts", "Has no teeth and wants a denture"));
        foreach (var t in Clinic.Domain.Fdi.Adult) v.Has(t, "missing");
        v.Says("Other").Finds("No visible abnormality").Is("Other", "Moderate").Exam(Bp(c), c.Between(64, 84), null, null, sores: ("Hard and soft palate", "Pressure mark from the old denture."))
            .Text("No teeth in either jaw, lower ridge is low. New upper and lower dentures in about five short visits. Leave the old denture out at night. First impressions today.")
            .Special("denture", "prosthodontics", kind, [], "Planning", new { arch = "Both", @base = "Acrylic", dentureShade = "A3" })
            .Special("denture", "prosthodontics", kind, [], "First impression", new { arch = "Both", impression = "Alginate" }, null, 6).Plans("Denture fitted").Uses("Alginate 450 g").Back(5);
        c.See("salma", "Dentures", c.Between(4, 6), "Second impression").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Edges shaped while the patient moved lips and tongue. Accurate impression of both jaws, sent to the laboratory.")
            .Special("denture", "prosthodontics", kind, [], "Final impression", new { arch = "Both", impression = "Silicone", lab = Shop.Dentures }).Order("denture", Shop.Dentures, "Full denture", [], "Acrylic", "A3", "Upper and lower. Teeth slightly irregular, as in the photo from before.", 21, 2600).Uses("Impression silicone").Back(6);
        c.See("salma", "Dentures", c.Between(5, 7), "Bite and tooth colour").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Height of the bite measured twice with the same result. Tooth shape chosen together with the family, using an old photo.")
            .Special("denture", "prosthodontics", kind, [], "Bite registration", new { biteRecord = "Wax rim", ovd = c.Between(62, 68), restHeight = c.Between(69, 71) }).Back(7);
        c.See("salma", "Dentures", c.Between(6, 8), "Try the denture in wax").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Teeth in wax tried in. Speech is clear, the front teeth are a little too long: shortened by 1 mm. Family likes it.")
            .Special("denture", "prosthodontics", kind, [], "Try-in", new { fit = "Good", occlusion = "Good", appearance = "Yes", labNote = "Shorten the upper front teeth by 1 mm." }).Back(8);
        c.See("salma", "Dentures", c.Between(8, 10), "Receive the new dentures").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Dentures hold well, bite even on both sides. Learns to take them out alone. Soft food for a week, cut into small pieces. Written care sheet given.")
            .Special("denture", "prosthodontics", kind, [], "Fitted", new { fit = "Good", occlusion = "Adjusted", appearance = "Yes", dentureRetention = "Good", dentureStability = "Fair", careExplained = true }, null, 3).Did("Denture fitted").Fit("denture").Back(3);
        c.See("salma", "Follow-up visit", c.Between(3, 5), "Sore spot under the denture").Says("Tooth pain").Finds("Tenderness").Is("Other", "Mild").Text("One red spot at the lower left edge, trimmed and polished. Comfortable again. Eats chicken and rice without trouble.")
            .Special("denture", "prosthodontics", kind, [], "Adjustment", new { fit = "Needs adjustment", dentureRetention = "Good", dentureStability = "Good", soreSpots = "Lower left edge", careExplained = true }, null, null, "Completed").WithoutCharge("Included in the new dentures").Back(180);
        c.Pays = c.One(Pays.Advance, Pays.Half);
    }

    private static void PartialDenture(Case c)
    {
        c.Adult(50, 70).With(c.One(Medical.Diabetes, Medical.Hypertension, Medical.Healthy));
        int[] gone = [36, 37, 46, 47];
        const string kind = "Partial denture";
        var v = c.See("salma", "Dentures", 0, "Cannot chew, lower back teeth are missing");
        foreach (var t in gone) v.Has(t, "missing");
        c.OldWork(v, gone);
        v.Says("Other").Finds("No visible abnormality").Is("Other", "Moderate").Exam(Bp(c), c.Between(66, 86), "Fair", "2 1 2 X 2 X")
            .Text("Lower back teeth missing on both sides. A thin metal denture held by the premolars restores chewing. Gums cleaned first. Impression taken for a special tray.")
            .Special("partial", "prosthodontics", kind, [.. gone.Order()], "Planning", new { arch = "Lower", kennedy = "I", @base = "Cobalt chrome", dentureShade = "A3", clasps = "Clasps on 35 and 45 with rests, bar under the tongue" })
            .Did("Cleaning / scaling").Plans("Denture fitted").Uses("Alginate 450 g").Back(7);
        c.See("salma", "Dentures", c.Between(6, 9), "Accurate impression").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Small rests cut into the premolars and polished. Silicone impression. Metal frame ordered.")
            .Special("partial", "prosthodontics", kind, [.. gone.Order()], "Final impression", new { arch = "Lower", kennedy = "I", @base = "Cobalt chrome", impression = "Silicone", lab = Shop.Dentures }).Order("partial", Shop.Dentures, "Partial denture", gone, "Cobalt chrome", "A3", "Bar under the tongue, clasps on 35 and 45. Send the frame for a try-in first.", 18, 2400).Uses("Impression silicone").Back(12);
        c.See("salma", "Dentures", c.Between(11, 13), "Try the metal frame").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Frame sits without rocking, clasps hold gently. Bite recorded. Teeth to be added.")
            .Special("partial", "prosthodontics", kind, [.. gone.Order()], "Try-in", new { fit = "Good", occlusion = "Good", appearance = "Yes" }).Back(9);
        c.See("salma", "Dentures", c.Between(9, 11), "Receive the partial denture").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Goes in and out easily. The patient learned to place it without a mirror. Brush the clasps and the premolars every evening.")
            .Special("partial", "prosthodontics", kind, [.. gone.Order()], "Fitted", new { fit = "Good", occlusion = "Adjusted", appearance = "Yes", dentureRetention = "Good", dentureStability = "Good", careExplained = true }, null, 14).Did("Denture fitted").Fit("partial").Back(14);
        c.Pays = c.One(Pays.Advance, Pays.Half);
    }

    private static void SoreDenture(Case c)
    {
        c.Adult(66, 84).With(c.One(Medical.Hypertension, Medical.Osteoporosis, Medical.Apixaban));
        var v = c.See("salma", "Dentures", 0, "Lower denture rubs and moves");
        foreach (var t in Clinic.Domain.Fdi.Adult) v.Has(t, "missing");
        v.Says("Other").Finds("Tenderness").Is("Other", "Mild").Exam(Bp(c), c.Between(62, 82), null, null, sores: ("Gingiva", "Small sore at the lower right edge of the denture."))
            .Text("Denture is six years old. Sore from a long edge: shortened. The base no longer follows the ridge, relining is worthwhile. Sent to the laboratory for one night, the patient uses the old one meanwhile.")
            .Special("old", "prosthodontics", "Complete denture", [], "Adjustment", new { fit = "Needs adjustment", dentureRetention = "Poor", dentureStability = "Fair", soreSpots = "Lower right edge" }).Order("reline", Shop.Dentures, "Denture repair", [], "Acrylic", null, "Reline the lower denture with the impression inside.", 2, 500).Plans("Denture relining").Back(3);
        c.See("salma", "Follow-up visit", 3, "Get the denture back").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Holds firmly again. The sore has healed. New dentures may be needed in two or three years.")
            .Special("old", "prosthodontics", "Complete denture", [], "Adjustment", new { fit = "Good", dentureRetention = "Good", dentureStability = "Good", careExplained = true }, null, null, "Completed").Did("Denture relining").Fit("reline").Back(180);
    }
}
