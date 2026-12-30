namespace DemoMonth;

/// <summary>
/// The people to show first: complete files that touch many parts of the clinic, each with their own sign-in at home.
/// Their dates are fixed, so they are always at an interesting point of the treatment.
/// </summary>
public static partial class Stories
{
    public static readonly (string Name, DateOnly Start, int At, Action<Case> Tell)[] Stars =
    [
        ("Star: from a check-up to a new crown", new(2026, 11, 3), 10 * 60, Maya),
        ("Star: gum treatment that worked", new(2026, 11, 1), 15 * 60 + 30, Nadia),
        ("Star: a family with two children", new(2026, 11, 8), 12 * 60 + 30, YassinOfTheFamily),
        ("Star: the little sister", new(2026, 11, 8), 13 * 60, JanaOfTheFamily),
        ("Star: an implant step by step", new(2026, 11, 4), 16 * 60, Karim),
        ("Star: braces with monthly payments", new(2026, 11, 2), 17 * 60, Yara),
        ("Star: careful treatment with a blood thinner", new(2026, 11, 10), 11 * 60, Fathy),
    ];

    /// <summary>A brother or sister of a child who was here before.</summary>
    public static void Sister(Case c, Person elder)
    {
        ChildPrevention(c);
        c.Sibling(elder, 5, 9);
        c.Came = "phone";
        var age = c.Who.AgeOn(c.Start);
        if (c.Visits[0].Records[0].Values.ContainsKey("weight")) (c.Visits[0].Records[0].Values["weight"], c.Visits[0].Records[0].Values["height"]) = (18 + (age - 5) * 3, 108 + (age - 5) * 6);
        c.Kind = "Child check-up, brother or sister";
    }

    private static Case Named(this Case c, string name, bool female, DateOnly born, string mailbox)
    {
        c.Adult(30, 40, female);
        (c.Who.Name, c.Who.Born, c.Who.Email) = (name, born, null);
        (c.OwnMailbox, c.Portal, c.Forms, c.Came, c.Cover) = (mailbox, mailbox, true, "phone", null);
        return c;
    }

    private static void Maya(Case c)
    {
        c.Named("Maya Hassan Fahmy", true, new(1997, 6, 14), "maya").With(Medical.Penicillin);
        c.Cover = (Shop.Nile, 80, null);
        c.Pays = Pays.Now;
        var v = c.See(Owner, "Dental consultation", 0, "Check-up, cold water hurts on the right side");
        v.Has(16, "caries", "MOD").Has(36, "filling", "O", "Composite").Has(25, "caries", "DO").Has(18, "missing").Has(28, "unerupted").Has(47, "watch", "O", null, null, "Dark groove, no cavity. Look again next time.");
        v.Says("Sensitivity", "Routine check-up").Finds("Visible cavity", "Sensitivity to cold").Is("Dental caries", "Moderate", 16).Exam("116/74", 72, "Fair", "1 1 2 2 1 1")
            .Text("Two cavities on the X-ray. 25 is small. 16 is very deep and may need a root canal; the nerve still answered today. Swollen lips after amoxicillin as a teenager: penicillin allergy confirmed. Plan explained at the screen.")
            .Will(25, "filling", "DO", "Composite").XRay(16, "Deep decay in 16, small one in 25", dicom: true, bitewing: false).XRay(25, "Decay between 25 and 26", bitewing: true).Explains("caries")
            .Offers(new("Save tooth 16 and fill tooth 25", "Discussed at the screen with the X-ray open.",
            [
                new("Keep the tooth", true, "The own tooth stays. The crown protects it from splitting.", "Two visits for the root and two for the crown.", [(1, "Urgent", "Root canal treatment", 16, 2, "With Dr. Hany"), (1, "Routine", "Composite restoration", 25, 1, null), (2, "High", "Crown", 16, 2, "Zirconia, with Dr. Salma")]),
                new("Remove tooth 16", false, "Quick and lower cost now.", "Leaves a gap. An implant or bridge would be needed later.", [(1, "High", "Simple extraction", 16, 1, null), (3, "Elective", "Implant placement", 16, 4, null)]),
            ], 0)).Back(5);
        c.See(Owner, "Filling", 5, "Filling 25").Says("Other").Finds("Visible cavity").Is("Dental caries", "Mild", 25)
            .Text("Small filling under rubber dam without anaesthetic, as the patient wished. Bite checked. The night before 16 hurt for an hour: root canal treatment brought forward.").Did("Composite restoration", 25).Made(25, "filling", "DO", "Composite").Uses("Composite, shade A2");
        RootCanal(c, 16, 3, "Symptomatic irreversible pulpitis", "Symptomatic apical periodontitis", true);
        CrownSteps(c, 16, "Zirconia", "A2", 12, "Prepare tooth 16 for a crown", "crown");
        CrownFit(c, 16, "Zirconia", 9, "crown").Explains("crown").Back(30);
        c.See(Owner, "Follow-up visit", 24, "Check everything once more").Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild").Exam("114/72", 70, "Good", "0 0 1 1 0 1")
            .Text("Chews on the right side again. Crown and filling are perfect, gums much better. The groove in 47 is unchanged.").WithoutCharge("Final check of the treatment").Back(180);
        c.See(Owner, "Cleaning & prevention", 26, "Cleaning and check-up").Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild").Exam("116/74", 71, "Good", "0 0 1 1 0 0").Text("Cleaning and polishing. No new decay. Next check in six months.").Did("Cleaning / scaling").Back(180);
        c.Writes(1, 1, "20:10", "Doctor", "Is a little pain normal?", "Hello doctor, the new filling is fine but the other tooth hurt again last night for about an hour. Should I take something?",
                ("doctor", 740, "Good morning Maya. That fits with what we saw on the X-ray. One paracetamol 500 mg is fine, please no antibiotics you still have at home. I asked the desk to bring your root canal visit forward."), ("patient", 95, "Thank you, that helps a lot."))
         .Writes(4, 2, "11:20", "Desk", "Invoice for my insurance", "Hi, can I get the invoice for the crown as a PDF for my insurance?", ("desk", 25, "Hello Maya, yes. Open Bills at home and choose Print on the invoice. We already sent the claim to your insurer, so you do not need to do anything."))
         .Writes(6, 1, "19:45", "Desk", "Next cleaning", "Can my cleaning in January be in the afternoon instead of the morning?", ("desk", 860, "Of course. You can also move it yourself under Appointments. We have free times after 15:30."))
         .WritesOn(new(2026, 12, 29), 0, "15:35", "Doctor", "Whitening after the crown?", "Hello doctor, I would like to whiten my teeth before a wedding in February. Is that possible with my new crown?"); // waits for whoever shows the clinic
    }

    private static void Nadia(Case c)
    {
        c.Named("Nadia Shokry Mansour", true, new(1971, 3, 22), "nadia").With(Medical.Diabetes);
        c.Pays = Pays.Half;
        int[] gone = [17, 38, 48, 28];
        var v = c.See("rania", "Dental consultation", 0, "Bleeding gums and loose front teeth");
        foreach (var t in gone) v.Has(t, "missing");
        v.Has(46, "filling", "MOD", "Amalgam").Has(26, "crown", "", "Metal-ceramic").Has(26, "rct").Has(31, "watch", "", null, null, "Slightly mobile").Has(41, "watch", "", null, null, "Slightly mobile");
        var before = Gums(c, 3, gone, "Deep pockets at the molars, several with openings between the roots.");
        v.Says("Bleeding gums").Finds("Gingival inflammation", "Radiographic finding").Is("Periodontal condition", "Severe").Exam("134/82", 78, "Poor", "3 3 4 4 2 3").Perio(before)
            .Text("Full chart of six points on every tooth. Stage III gum disease, faster because of the diabetes. Shown on the screen: red numbers are deep pockets. It can be stopped; lost bone does not come back. HbA1c is 7.1, good enough to start.")
            .Special("gums", "periodontics", "Periodontal care", [], "Examination and diagnosis", new { perioDiagnosis = "Periodontitis", perioStage = "III", perioGrade = "B", extent = "Generalised", stability = "Unstable", teethLost = 1, smoking = "Former smoker", hba1c = 7.1, localFactors = new[] { "Calculus", "Food trapping" } })
            .Did("Cleaning / scaling").Plans("Scaling and root planing").Plans("Scaling and root planing").XRay(46, "Bone level at the lower molars", dicom: true, bitewing: true).Explains("gum disease")
            .Offers(new("Stop the gum disease", null, [new("Deep cleaning and maintenance", true, "Stops the loss of bone in most people.", "Teeth may feel sensitive for some weeks. Small brushes every evening are half of the treatment.", [(1, "High", "Scaling and root planing", null, 2, "Right side, then left side"), (4, "Routine", "Gum maintenance", null, 4, "Every three months")])], 0)).Back(5);
        string[][] sides = [["Upper right", "Lower right"], ["Upper left", "Lower left"]];
        for (var n = 0; n < 2; n++)
            c.See("rania", "Scaling and root planing", 4, n == 0 ? "Deep cleaning, right side" : "Deep cleaning, left side").Says("Bleeding gums").Finds("Gingival inflammation").Is("Periodontal condition", "Severe").Exam("132/80", 76, null, null)
                .Text(n == 0 ? "Right side cleaned below the gum under local anaesthetic. Had breakfast, sugar 128. Small brushes chosen: pink in front, yellow at the back." : "Left side finished. The right side bleeds far less already. New chart in six weeks.")
                .Special("gums", "periodontics", "Periodontal care", [], "Step 2: Cleaning below the gum", new { quadrants = sides[n], instruments = new[] { "Ultrasonic", "Hand" }, anaesthesia = "Local" }, null, n == 0 ? 7 : 40).Did("Scaling and root planing").Uses("Lidocaine 2% cartridges", 2).Back(n == 0 ? 7 : 40);
        c.See("rania", "Dental consultation", 40, "New gum chart after deep cleaning").Says("Routine check-up").Finds("Gingival inflammation").Is("Periodontal condition", "Moderate").Exam("130/80", 74, "Good", "2 2 3 3 1 2").Perio(Gums(c, 3, gone, "Six weeks after deep cleaning.", before))
            .Text("Compared side by side with the first chart: pockets are clearly shallower, bleeding is down from half of the places to a few. The lower front teeth are firmer. Two deep places at 46 stay under watch. Very proud of the result.")
            .Special("gums", "periodontics", "Periodontal care", [], "Re-examination", new { perioDiagnosis = "Periodontitis", perioStage = "III", perioGrade = "B", stability = "In remission", homeCare = new[] { "Brushing", "Interdental brushes" }, motivation = "Good" }, null, 90).Did("Gum maintenance").Explains("gum disease").Back(90);
        c.See("rania", "Scaling and root planing", 24, "Extra cleaning at tooth 46").Says("Routine check-up").Finds("Gingival inflammation").Is("Periodontal condition", "Mild", 46).Text("Two deep places at 46 cleaned again by hand. No bleeding afterwards.").Special("gums", "periodontics", "Periodontal care", [], "Supportive care", new { perioDiagnosis = "Periodontitis", stability = "In remission", motivation = "Good", quadrants = new[] { "Lower right" }, instruments = new[] { "Hand" } }, null, 90).Did("Gum maintenance").Back(90);
        c.Writes(1, 1, "21:05", "Doctor", "السنان بقت حساسة", "مساء الخير يا دكتورة رانيا، من بعد جلسة التنظيف العميق والسنان بتوجعني من المية الساقعة. ده طبيعي؟",
                ("doctor", 1110, "مساء الخير أستاذة نادية. أيوه طبيعي بعد التنظيف العميق، وبيهدى في خلال أسبوعين تلاتة. استخدمي معجون للأسنان الحساسة وفرشة ناعمة. لو الوجع زاد أو صحّاكي من النوم كلمينا."), ("patient", 40, "شكرًا جدًا يا دكتورة، طمنتيني."))
         .Writes(3, 3, "18:30", "Doctor", "Blood sugar result", "Good evening doctor, my new HbA1c is 6.8. My physician is happy. Do you need the paper?", ("doctor", 65, "Excellent news, Nadia! Please bring it to your next visit so we can add it to your record."))
         .WritesOn(new(2026, 12, 29), 0, "16:40", "Desk", "My husband too", "Good afternoon, my husband would like to come on the same day as me. Is there a free time before or after my visit?", ("desk", 990, "Good morning Nadia, yes, we can keep the time right after yours. Please ask him to call us once, so that we open a file with his own details."));
    }

    private static void YassinOfTheFamily(Case c)
    {
        c.Child(7, 7, false);
        (c.Who.Name, c.Who.Born, c.Who.Carer, c.Who.CarerIs, c.Who.Email) = ("Yassin Tarek Nassar", new(2019, 4, 9), "Heba Samir Nassar", "Parent", null);
        (c.OwnMailbox, c.Portal, c.PortalAs, c.Forms, c.Came, c.Pays) = ("heba", "heba", "Parent", true, "phone", Pays.Now);
        c.With(Medical.MildAsthma);
        var v = c.See("mariam", "Paediatric dentistry", 0, "Pain when chewing on the left side");
        v.Has(75, "caries", "MOD").Has(74, "caries", "O").Has(65, "filling", "O", "Glass ionomer").Says("Tooth pain").Finds("Visible cavity").Is("Dental caries", "Moderate", 75).Exam(null, null, "Fair", null)
            .Text("Two decayed baby molars on the lower left, one is deep. Very curious about the instruments, afraid of the word needle: we say sleepy water. Today only pictures, counting and fluoride. The inhaler is in the bag.")
            .Special("child", "paediatric", "Child dental care", [], "Assessment", new { accompaniedBy = "Mother", behaviour = "3 Positive", techniques = new[] { "Tell-show-do", "Praise" }, cariesRisk = "High", riskFactors = new[] { "Sweet snacks or drinks", "Decay in the last year" }, dentition = "Early mixed", weight = 24, height = 121 }, null, 7)
            .Did("Fluoride application").Plans("Pulpotomy", 75).Plans("Stainless steel crown", 75).Plans("Composite restoration", 74).XRay(75, "Depth of the decay in the baby molars", bitewing: true, dicom: true).Uses("Fluoride varnish 5%").Explains("child").Back(6);
        c.See("mariam", "Paediatric dentistry", 6, "Treat the deep baby molar").Says("Tooth pain").Finds("Visible cavity").Is("Pulpal condition", "Moderate", 75)
            .Text("Listened to a story with headphones. Nerve top removed, MTA, silver crown: calls it the robot tooth. Mother stayed next to the chair.")
            .Special("child", "paediatric", "Child dental care", [], "Treatment", new { accompaniedBy = "Mother", guardianConsent = true, behaviour = "3 Positive", techniques = new[] { "Distraction", "Praise", "Parent in the room" }, childAnaesthesia = "Lidocaine 2% with adrenaline, half a cartridge", toothTreatment = new object[] { new { tooth = 75, treatment = "Pulpotomy", detail = "MTA" }, new { tooth = 75, treatment = "Stainless steel crown", detail = "Size 4" } } }, null, 14)
            .Did("Pulpotomy", 75).Did("Stainless steel crown", 75).Made(75, "crown", "", "Full metal").Uses("Stainless steel crowns, children").Uses("Lidocaine 2% cartridges").Relief().Back(14);
        c.See("mariam", "Paediatric dentistry", 14, "Filling and sealants").Says("Other").Finds("Visible cavity").Is("Dental caries", "Mild", 74)
            .Text("Small filling without an injection. All four new molars sealed. Got the bravery certificate.").Special("child", "paediatric", "Child dental care", [], "Treatment", new { accompaniedBy = "Mother", guardianConsent = true, behaviour = "4 Definitely positive", techniques = new[] { "Praise" }, advice = new[] { "Diet", "Brushing twice a day" }, toothTreatment = new object[] { new { tooth = 74, treatment = "Filling" }, new { tooth = 16, treatment = "Fissure sealant" }, new { tooth = 26, treatment = "Fissure sealant" }, new { tooth = 36, treatment = "Fissure sealant" }, new { tooth = 46, treatment = "Fissure sealant" } } }, null, 60)
            .Did("Composite restoration", 74).Did("Fissure sealant", 16, 26, 36, 46).Made(74, "filling", "O", "Composite").Made(16, "sealant", "O").Made(26, "sealant", "O").Made(36, "sealant", "O").Made(46, "sealant", "O").Uses("Glass ionomer capsules").Back(60);
        c.See("mariam", "Paediatric dentistry", 44, "Check and fluoride").Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild").Text("No new decay, robot tooth is fine.").Special("child", "paediatric", "Child dental care", [], "Prevention", new { accompaniedBy = "Mother", guardianConsent = true, behaviour = "4 Definitely positive", fluoride = "Varnish 5%", advice = new[] { "Brushing twice a day" } }, null, 90).Did("Fluoride application").Back(90);
        c.Writes(1, 1, "09:40", "Doctor", "ياسين والطربوش الفضي", "صباح الخير يا دكتورة مريم، ياسين مبسوط بالسنة الفضي 😊 ينفع ياكل حاجات ناشفة النهارده؟",
                ("doctor", 210, "صباح النور يا مدام هبة. النهارده أكل طري بس، ومن بكرة ياكل عادي. نبعد عن الحلويات اللي بتلزق زي الكراميل عشان الطربوش يفضل ثابت."), ("patient", 15, "تمام، شكرًا يا دكتورة."));
    }

    private static void JanaOfTheFamily(Case c)
    {
        c.Child(4, 4, true);
        (c.Who.Name, c.Who.Born, c.Who.Carer, c.Who.CarerIs, c.Who.Email) = ("Jana Tarek Nassar", new(2022, 1, 17), "Heba Samir Nassar", "Parent", null);
        (c.OwnMailbox, c.Portal, c.PortalAs, c.Forms, c.Came, c.Pays) = ("heba", "heba", "Parent", true, "phone", Pays.Now);
        c.With(Medical.Healthy);
        var v = c.See("mariam", "Paediatric dentistry", 0, "First visit, came with her brother");
        v.Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild").Exam(null, null, "Good", null).Text("Watched her brother first and then climbed into the chair alone. Twenty healthy baby teeth. Thumb sucking at night: a star chart instead of telling off.")
            .Special("child", "paediatric", "Child dental care", [], "Assessment", new { accompaniedBy = "Mother", behaviour = "4 Definitely positive", techniques = new[] { "Tell-show-do" }, cariesRisk = "Low", dentition = "Primary", weight = 17, height = 104, childHabits = new[] { "Thumb sucking" } })
            .Special("child", "paediatric", "Child dental care", [], "Prevention", new { accompaniedBy = "Mother", guardianConsent = true, fluoride = "Varnish 5%", advice = new[] { "Brushing twice a day", "Fluoride toothpaste amount", "Stopping a habit" }, brushingShown = true }, null, 60).Did("Fluoride application").Uses("Fluoride varnish 5%").Back(60);
        c.See("mariam", "Paediatric dentistry", 64, "Check and fluoride, together with Yassin").Says("Routine check-up").Finds("No visible abnormality").Is("Preventive review", "Mild").Text("Star chart is full: no thumb for three weeks.").Special("child", "paediatric", "Child dental care", [], "Recall", new { accompaniedBy = "Mother", cariesRisk = "Low", behaviour = "4 Definitely positive" }, null, 180).Did("Fluoride application").Back(180);
        c.WritesOn(new(2026, 12, 29), 0, "17:05", "Doctor", "نجوم جنى", "دكتورة مريم، جنى بقالها أسبوع كامل من غير ما تمص صباعها! نجيب لوحة النجوم معانا الزيارة الجاية؟", ("doctor", 1000, "برافو يا جنى! أيوه طبعًا هاتوها، وفيه مفاجأة صغيرة مستنياها هنا."));
    }

    private static void Karim(Case c)
    {
        c.Named("Karim Adel Soliman", false, new(1984, 9, 2), "karim").With(Medical.Hypertension);
        c.Pays = Pays.Plan;
        c.Cover = (Shop.Delta, 70, 15000);
        const int tooth = 36;
        const string item = "Implant 4.5 × 10 mm";
        var v = c.See("tarek", "Implant consultation", 0, "Lost a lower molar last year, wants a fixed tooth");
        v.Has(tooth, "missing").Has(46, "filling", "MO", "Amalgam").Has(27, "crown", "", "Metal-ceramic").Has(27, "rct").Has(18, "missing").Has(48, "unerupted");
        v.Says("Other").Finds("Radiographic finding").Is("Other", "Mild", tooth).Exam("142/88", 74, "Good", "1 0 1 1 1 1")
            .Text("Gap at 36 healed for a year. 3D scan from the imaging centre reviewed together: enough width, 5 mm to the nerve. Blood pressure slightly high, medicine taken late today. Steps, time and costs explained with the 3D model.")
            .Special("implant", "implants", "Dental implant", [tooth], "Planning", new { boneWidth = 8.5, boneHeight = 14, boneDensity = "D2", nerveDistance = 5, imagingReviewed = true, timing = "Healed site (type 4)", smoking = "Non-smoker", risksExplained = true })
            .Plans("Implant placement", tooth).Will(tooth, "implant").XRay(tooth, "Bone at the gap 36", dicom: true)
            .Offers(new("Replace the missing tooth 36", "Shown on the 3D model of the own mouth.",
            [
                new("Implant and crown", true, "Neighbouring teeth stay untouched. Feels like an own tooth.", "A small operation and about three months until the crown.", [(3, "Routine", "Implant placement", tooth, 1, "4.5 × 10 mm"), (3, "Routine", "Implant crown", tooth, 2, "About three months later")]),
                new("Bridge", false, "Ready in two weeks, no operation.", "Two healthy neighbours must be prepared.", [(2, "Routine", "Bridge", tooth, 2, null)]),
                new("Leave the gap", false, "No treatment, no cost now.", "The upper tooth may grow down and the neighbours tilt.", [(4, "Routine", "Preventive follow-up", tooth, 1, "Look at the neighbours once a year")]),
            ], 0)).Explains("implant").Back(12);
        c.See("tarek", "Implant placement", 10, "Place the implant at 36").Says("Other").Finds("No visible abnormality").Is("Other", "Moderate", tooth).Exam("136/84", 76, null, null)
            .Text("Blood pressure 136/84 before starting. Guided placement, firm hold, healing part screwed in. Closed without tension. Wife was present for the instructions. Called by phone the next day: a little swelling, no pain.")
            .Special("implant", "implants", "Dental implant", [tooth], "Placement", new { system = "NovaBone Conical", lot = "stock:" + item, diameter = 4.5, length = 10, torque = 40, graft = "None", membrane = "None", sinusLift = "None", healingPart = "Healing abutment", guided = true, isq = 72 }, null, 8)
            .Did("Implant placement", tooth).Made(tooth, "implant").XRay(tooth, "Implant in position", dicom: true, after: true).Uses(item).Uses("Articaine 4% cartridges", 2).Uses("Resorbable suture 4-0", 2).Antibiotic().Relief(strong: true).Rx("Chlorhexidine 0.12% mouthwash", "Rinse gently with 15 ml twice a day for 10 days, starting tomorrow.").Explains("implant").Back(8);
        c.See("tarek", "Follow-up visit", 8, "Remove the stitches").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth).Text("Gum closed, no swelling, no numbness. Stitches removed. The bone now needs about three months.").Special("implant", "implants", "Dental implant", [tooth], "Healing check", new { softTissue = "Normal" }, null, 40).WithoutCharge("Included in the implant").Back(40);
        c.See("tarek", "Follow-up visit", 43, "Check the implant").Says("Routine check-up").Finds("No visible abnormality").Is("Other", "Mild", tooth).Text("Firm, dry gum. Stability went up from 72 to 78. Scan for the crown in the middle of February.").Special("implant", "implants", "Dental implant", [tooth], "Healing check", new { isq = 78, softTissue = "Normal" }, null, 40).WithoutCharge("Included in the implant").Back(40);
        c.Writes(1, 1, "13:15", "Doctor", "Swelling after the implant", "Hello Dr. Tarek, my cheek is a little swollen today. Is that OK? I am using the cool packs.",
                ("doctor", 170, "Hello Karim, yes, swelling is strongest on the second day and then goes down. Please call us at once if it grows after day three, or if you get a fever."), ("patient", 1500, "It is already better today. Thank you!"))
         .Writes(2, 12, "10:30", "Desk", "Monthly payment", "Can I pay the December instalment by mobile wallet?", ("desk", 18, "Yes, of course. Please write your file number in the note. You will see the receipt under Bills the same day."));
    }

    private static void Yara(Case c)
    {
        c.Named("Yara Khaled Radwan", true, new(2003, 11, 30), "yara").With(Medical.Healthy);
        c.Pays = Pays.Plan;
        var v = c.See("omar", "Orthodontic consultation", 0, "Crowded front teeth, wants braces before graduation");
        v.Has(18, "unerupted").Has(28, "unerupted").Has(38, "unerupted").Has(48, "unerupted").Has(16, "filling", "O", "Composite");
        v.Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Moderate").Exam("108/70", 68, "Good", "0 0 1 1 0 0")
            .Text("Crowding of 5 mm above and 6 mm below, good profile, healthy gums. No teeth need to come out. About 18 months. Decided for ceramic brackets above because of graduation photos.")
            .Special("braces", "orthodontics", "Fixed braces", [], "Assessment", new { overjet = 3.5, overbite = 4, crowdingUpper = 5, crowdingLower = 6, molarRight = "Class I", molarLeft = "Class I", canineRight = "Class I", canineLeft = "Class II", midline = "Lower shifted right", skeletal = "Class I", incisorClass = "Class I", iotn = "3", sna = 82, snb = 79.5, anb = 2.5, aims = "Straight front teeth, lower midline to the middle, easy cleaning.", plannedMonths = 18, extractions = "none" })
            .Scan("upper").Scan("lower")
            .Offers(new("Straight teeth with fixed braces", "Decision taken at home with the parents and signed at the clinic.",
            [
                new("Fixed braces", true, "Works without the need to remember anything.", "Extra cleaning, a visit every four to five weeks, a retainer for years after.", [(1, "Routine", "Cleaning / scaling", null, 1, null), (2, "Routine", "Orthodontic appliance fitted", null, 18, "About 18 months"), (4, "Routine", "Retainers", null, 2, null)]),
                new("Clear aligners", false, "Nearly invisible, removed for eating.", "22 hours a day, higher cost.", [(2, "Routine", "Clear aligner treatment", null, 12, "28 aligners")]),
            ], 0)).Explains("braces").Back(7);
        c.See("omar", "Orthodontic consultation", 7, "Fit the braces").Says("Other").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Moderate").Text("Ceramic brackets above, metal below, first thin wires. Wax, small brush and a card with foods to avoid.")
            .Special("braces", "orthodontics", "Fixed braces", [], "Appliance fitted", new { bracketSystem = "Ceramic", slot = "0.022", consentSigned = true, wireUpper = "0.014 NiTi", wireLower = "0.014 NiTi", elastics = "None" }, null, 32).Did("Orthodontic appliance fitted").Uses("Bracket kit, metal").Uses("Orthodontic wires, assorted").Back(30);
        (string Wire, string Below, int Up, int Down, string Text)[] visits =
        [
            ("0.016 NiTi", "0.014 NiTi", 3, 4, "Upper front teeth are clearly straighter after one month. Cleaning is excellent. Bracket at 35 was loose and is bonded again."),
            ("0.016×0.022 NiTi", "0.016 NiTi", 1, 2, "Moves as planned. Little sore from the wire end on the left, wire shortened."),
            ("0.018×0.025 NiTi", "0.016×0.022 NiTi", 0, 1, "Upper crowding is gone. Elastics from the next visit."),
        ];
        foreach (var (wire, below, up, down, text) in visits)
            c.See("omar", "Follow-up visit", up == 3 ? 30 : up == 1 ? 24 : 32, "Braces: monthly visit").Says("Routine check-up").Finds("No visible abnormality").Is("Occlusion / orthodontic", "Mild").Text(text)
                .Special("braces", "orthodontics", "Fixed braces", [], "Aligning", new { overjet = 3, crowdingUpper = up, crowdingLower = down, wireUpper = wire, wireLower = below, elastics = "None", hygiene = "Good" }, null, 32).Uses("Orthodontic wires, assorted").WithoutCharge("Included in the braces").Back(32);
        c.Writes(1, 2, "22:10", "Doctor", "السلك بيشوك", "مساء الخير يا دكتور عمر، السلك من ورا بيشوك في خدي من إمبارح. أعمل إيه لحد معادي؟",
                ("doctor", 1010, "مساء الخير يا يارا. حطي حتة شمع صغيرة على طرف السلك، ولو فضل يضايقك عدّي علينا في أي وقت من 3 لـ 9 ونقصّه في دقيقتين من غير معاد."), ("patient", 55, "الشمع حل الموضوع، شكرًا يا دكتور."));
    }

    private static void Fathy(Case c)
    {
        c.Named("Fathy Kamal Barakat", false, new(1951, 5, 6), "fathy").With(Medical.Warfarin);
        (c.PortalAs, c.Who.Carer, c.Who.CarerIs) = ("Carer", "Mona Fathy Barakat", "Carer");
        c.Pays = Pays.Now;
        const int tooth = 47;
        var v = c.See("nada", "Dental consultation", 0, "Loose painful tooth, takes warfarin");
        v.Has(tooth, "caries", "MOD").Has(tooth, "periapical").Has(46, "missing").Has(36, "missing").Has(37, "missing").Has(16, "rct").Has(16, "crown", "", "Metal-ceramic").Has(26, "missing");
        v.Says("Tooth pain").Finds("Radiographic finding").Is("Periodontal condition", "Severe", tooth).Exam("138/80", 66, "Fair", "3 2 3 X 2 3")
            .Text("The tooth has to come out. Warfarin is not stopped: a clot is worse than a little bleeding. Planned for a morning early in the week, with stitches and a dressing. Letter to the heart centre given to the daughter.")
            .Refer("General medical review", "One tooth will be removed without stopping warfarin. Please check the INR within 24 hours before (wanted: below 3.5).")
            .Special("out", "oral-surgery", "Simple extraction", [tooth], "Assessment", new { indication = new[] { "Infection", "Gum disease" }, asa = "III", risks = new[] { "Bleeding", "Pain and swelling", "Infection" }, consent = "Signed" }, null, 7).Plans("Simple extraction", tooth).Will(tooth, "extraction").XRay(tooth, "Before the extraction of 47", dicom: true).Back(6);
        c.See("nada", "Oral surgery", 5, "Remove tooth 47").Says("Tooth pain").Finds("Radiographic finding").Is("Periodontal condition", "Severe", tooth).Exam("134/78", 64, null, null)
            .Text("INR 2.4 this morning, paper copied. Removed gently, sponge and two stitches, pressure for 20 minutes. Stayed 40 minutes in the waiting room: dry. No ibuprofen, only paracetamol: written in large letters.")
            .Special("out", "oral-surgery", "Simple extraction", [tooth], "Operation", new Dictionary<string, object?>((Dictionary<string, object?>)Operation(c, "Local", "Articaine 4% with adrenaline 1:200,000", 1.5, "None", false, false, "Resorbable", 30)) { ["bleedingControl"] = "Controlled with a dressing" }, null, 2)
            .Did("Simple extraction", tooth).Made(tooth, "extraction").Uses("Articaine 4% cartridges", 2).Uses("Resorbable suture 4-0", 2).Relief().Explains("aftercare").Back(2);
        c.See("nada", "Follow-up visit", 2, "Check for bleeding").Says("Other").Finds("No visible abnormality").Is("Other", "Mild", tooth).Text("No bleeding at home. Clot is firm. Small bruise on the cheek, harmless.").Special("out", "oral-surgery", "Simple extraction", [tooth], "Review", new { pain = 1, surgerySwelling = "Mild", socket = "Healing well", sensation = "Normal" }, null, null, "Completed").WithoutCharge("Planned check after the extraction")
            .Correct("The INR value was missing", "INR on the day of the extraction was 2.4 (heart centre, same morning).").Back(28);
        int[] gone = [36, 37, 46, 47];
        const string kind = "Partial denture";
        c.See("salma", "Dentures", 26, "Lower denture to chew again").Says("Other").Finds("No visible abnormality").Is("Other", "Moderate").Exam("136/80", 66, "Fair", null)
            .Text("Socket healed. A thin metal denture held by the premolars restores chewing on both sides. Nothing that needs surgery. Impression for a special tray.")
            .Special("partial", "prosthodontics", kind, gone, "Planning", new { arch = "Lower", kennedy = "I", @base = "Cobalt chrome", dentureShade = "A3.5", clasps = "Clasps on 35 and 45 with rests, bar under the tongue" }).Plans("Denture fitted").Uses("Alginate 450 g").Back(7);
        c.See("salma", "Dentures", 6, "Accurate impression").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Small rests cut and polished. Silicone impression. Metal frame ordered.")
            .Special("partial", "prosthodontics", kind, gone, "Final impression", new { arch = "Lower", kennedy = "I", @base = "Cobalt chrome", impression = "Silicone", lab = Shop.Dentures }).Order("partial", Shop.Dentures, "Partial denture", gone, "Cobalt chrome", "A3.5", "Bar under the tongue, clasps on 35 and 45. Frame for a try-in first.", 17, 2400).Uses("Impression silicone").Back(11);
        c.See("salma", "Dentures", 11, "Try the metal frame").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Frame sits without rocking. Bite recorded.").Special("partial", "prosthodontics", kind, gone, "Try-in", new { fit = "Good", occlusion = "Good", appearance = "Yes" }).Back(9);
        c.See("salma", "Dentures", 9, "Receive the denture").Says("Other").Finds("No visible abnormality").Is("Other", "Mild").Text("Goes in and out easily. The daughter practised it too.").Special("partial", "prosthodontics", kind, gone, "Fitted", new { fit = "Good", occlusion = "Adjusted", appearance = "Yes", dentureRetention = "Good", dentureStability = "Good", careExplained = true }, null, 14).Did("Denture fitted").Fit("partial").Back(14);
        c.Writes(1, 0, "18:20", "Doctor", "Father after the extraction", "Good evening doctor, I am Mona, his daughter. The gauze is slightly pink. Should I worry?",
            ("doctor", 38, "Good evening Mona. Slightly pink is normal today. Fresh gauze, firm bite for 20 minutes, sitting up. If the mouth fills with blood, press and call us or go to the hospital."), ("patient", 160, "It stopped. He is sleeping now. Thank you so much."));
    }
}
