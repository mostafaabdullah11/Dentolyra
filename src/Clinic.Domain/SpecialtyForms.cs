namespace Clinic.Domain;

/// <summary>
/// The specialty forms (Phase 7): what each specialty records, at which stage, and what must be there before signing.
/// DEMONSTRATION CONTENT built from widely used clinical classifications; it needs review by a dentist of each specialty
/// before real use. Nothing here derives a diagnosis: every class, stage and grade is chosen by the dentist.
/// <para>
/// Signed records keep the values and option texts they were signed with. Never reuse a field key for something else and
/// never remove a key or option that records may contain; add new ones instead.
/// </para>
/// </summary>
public static class SpecialtyForms
{
    static FieldDef Choice(string key, string label, params string[] options) => new(key, label, FieldType.Choice) { Options = options };
    static FieldDef Multi(string key, string label, params string[] options) => new(key, label, FieldType.Multi) { Options = options };
    static FieldDef Number(string key, string label, double min, double max, string? unit = null, double step = 1, bool trend = false, string? hint = null) =>
        new(key, label, FieldType.Number) { Min = min, Max = max, Unit = unit, Step = step, Trend = trend ? true : null, Hint = hint };
    static FieldDef Text(string key, string label, int max = Specialties.DefaultText, string? hint = null) => new(key, label, FieldType.Text) { MaxLength = max, Hint = hint };
    static FieldDef Date(string key, string label) => new(key, label, FieldType.Date);
    static FieldDef Flag(string key, string label) => new(key, label, FieldType.Flag);
    static FieldDef Tooth() => new("tooth", "Tooth", FieldType.Number) { Hint = "FDI number" };

    static readonly string[] AngleClasses = ["Class I", "Class II", "Class III"];
    static readonly string[] Shades = ["BL1", "BL2", "BL3", "BL4", "A1", "A2", "A3", "A3.5", "A4", "B1", "B2", "B3", "B4", "C1", "C2", "C3", "C4", "D2", "D3", "D4"];
    static readonly string[] Severity = ["None", "Mild", "Moderate", "Severe"];

    // ---------------- Orthodontics ----------------

    const string Assess = "Assessment";
    static readonly string[] OrthoActive = ["Aligning", "Space and bite correction", "Finishing"];

    static readonly SpecialtyDef Orthodontics = new("orthodontics", "Orthodontics", "Braces, aligners and retention", "none",
        [
            new("Fixed braces"),
            new("Clear aligners") { Stages = [Assess, "Appliance fitted", "Aligner review", "Refinement", "Retention"] },
            new("Removable or functional appliance") { Stages = [Assess, "Appliance fitted", "Appliance review", "Retention"] },
        ],
        [Assess, "Appliance fitted", .. OrthoActive, "Retention"],
        [
            new("Bite measurements",
            [
                Number("overjet", "Overjet", -15, 20, "mm", 0.5, trend: true, hint: "Negative when the lower incisors are in front"),
                Number("overbite", "Overbite", -10, 15, "mm", 0.5, trend: true, hint: "Negative for an open bite"),
                Number("crowdingUpper", "Upper crowding", -20, 20, "mm", 0.5, trend: true, hint: "Negative for spacing"),
                Number("crowdingLower", "Lower crowding", -20, 20, "mm", 0.5, trend: true, hint: "Negative for spacing"),
                Choice("molarRight", "Right molar relation", AngleClasses), Choice("molarLeft", "Left molar relation", AngleClasses),
                Choice("canineRight", "Right canine relation", AngleClasses), Choice("canineLeft", "Left canine relation", AngleClasses),
                Multi("crossbite", "Crossbite", "Anterior", "Posterior right", "Posterior left"),
                Choice("midline", "Midlines", "Coincident", "Upper shifted right", "Upper shifted left", "Lower shifted right", "Lower shifted left"),
            ]),
            new("Diagnosis and treatment need",
            [
                Choice("skeletal", "Skeletal pattern", AngleClasses), Choice("incisorClass", "Incisor relation", "Class I", "Class II division 1", "Class II division 2", "Class III"),
                Choice("iotn", "IOTN dental health", "1", "2", "3", "4", "5"), Multi("habits", "Habits", "Thumb sucking", "Tongue thrust", "Mouth breathing", "Lip biting", "Nail biting"),
                Number("sna", "SNA", 60, 100, "°", 0.5), Number("snb", "SNB", 60, 100, "°", 0.5), Number("anb", "ANB", -15, 20, "°", 0.5), Number("mmpa", "Jaw plane angle (MMPA)", 5, 60, "°", 0.5),
                Text("aims", "Treatment aims", 300), Number("plannedMonths", "Planned length", 1, 60, "months"),
                Text("extractions", "Extractions for this treatment", 120, "Teeth, or “none”"),
            ]) { Stages = [Assess] },
            new("Appliance",
            [
                Choice("bracketSystem", "Brackets", "Metal", "Ceramic", "Self-ligating", "Lingual"), Choice("slot", "Slot", "0.018", "0.022"),
                Text("appliance", "Appliance", 120, "Name or design"), Flag("consentSigned", "Treatment plan accepted and signed"),
            ]) { Stages = ["Appliance fitted"] },
            new("Wires and elastics",
            [
                Choice("wireUpper", "Upper wire", Wires), Choice("wireLower", "Lower wire", Wires),
                Choice("elastics", "Elastics", "None", "Class II", "Class III", "Vertical", "Crossbite"), Text("brokenBrackets", "Broken or loose brackets", 120, "Teeth"),
            ]) { Kinds = ["Fixed braces"], Stages = ["Appliance fitted", .. OrthoActive] },
            new("Aligners",
            [
                Number("alignerNow", "Aligner in use", 1, 120), Number("alignerTotal", "Aligners in the series", 1, 120), Text("attachments", "Attachments", 120, "Teeth"),
                Choice("alignerFit", "Fit", "Good", "Small gap", "Not seated"),
            ]) { Kinds = ["Clear aligners"], Stages = ["Appliance fitted", "Aligner review", "Refinement"] },
            new("Cooperation",
            [
                Choice("hygiene", "Cleaning", "Good", "Fair", "Poor"), Number("wearHours", "Wear per day", 0, 24, "hours"),
                Multi("problems", "Problems", "White spots", "Gum swelling", "Ulcer", "Pain", "Root shortening seen", "Missed visits"),
            ]) { Stages = [.. OrthoActive, "Aligner review", "Refinement", "Appliance review", "Retention"] },
            new("Retention",
            [
                Date("debondOn", "Appliance removed on"), Choice("retainerUpper", "Upper retainer", "Bonded", "Clear removable", "Hawley", "None"), Choice("retainerLower", "Lower retainer", "Bonded", "Clear removable", "Hawley", "None"),
                Choice("retainerWear", "Wear", "Full time", "Nights only", "Some nights", "Fixed only"), Choice("stability", "Result", "Stable", "Small relapse", "Relapse"),
            ]) { Stages = ["Retention"] },
        ])
    {
        Required =
        [
            new(["Appliance fitted"], "consentSigned", "Confirm that the treatment plan was accepted before fitting an appliance."),
            new(["Retention"], "retainerUpper", "Record the upper retainer (or “None”)."),
            new(["Retention"], "retainerLower", "Record the lower retainer (or “None”)."),
        ],
        Actions = [new(["Appliance fitted"], "Appliance fitted") { Procedure = "Orthodontic appliance fitted", ProcedureStatus = "Completed" }],
        ImageKinds = ["panoramic", "cephalometric", "intraoral-photo", "extraoral-photo"],
    };

    static string[] Wires => ["0.012 NiTi", "0.014 NiTi", "0.016 NiTi", "0.016×0.022 NiTi", "0.018×0.025 NiTi", "0.019×0.025 NiTi", "0.016 steel", "0.018 steel", "0.016×0.022 steel", "0.017×0.025 steel", "0.019×0.025 steel", "0.017×0.025 TMA", "0.019×0.025 TMA", "None"];

    // ---------------- Endodontics ----------------

    static readonly SpecialtyDef Endodontics = new("endodontics", "Endodontics", "Root canal treatment and pulp therapy", "one",
        [
            new("Root canal treatment"), new("Root canal retreatment"),
            new("Vital pulp therapy") { Stages = [Assess, "Pulp treatment", "Restoration", "Review"] },
        ],
        [Assess, "Cleaning and shaping", "Root filling", "Restoration", "Review"],
        [
            new("Tests and diagnosis",
            [
                Choice("cold", "Cold test", "Normal", "Lingering pain", "No response", "Not tested"), Number("ept", "Electric pulp test", 0, 80), Choice("percussion", "Percussion", "Not tender", "Tender", "Very tender"),
                Choice("palpation", "Palpation", "Not tender", "Tender"), Choice("biteTest", "Bite test", "No pain", "Pain on biting", "Pain on release"), Choice("swelling", "Swelling", "None", "Inside the mouth", "Facial"),
                Flag("sinusTract", "Sinus tract present"), Number("probing", "Deepest probing", 0, 15, "mm"),
                Choice("pulpDiagnosis", "Pulp diagnosis", "Normal pulp", "Reversible pulpitis", "Symptomatic irreversible pulpitis", "Asymptomatic irreversible pulpitis", "Pulp necrosis", "Previously treated", "Previously initiated therapy"),
                Choice("apicalDiagnosis", "Apical diagnosis", "Normal apical tissues", "Symptomatic apical periodontitis", "Asymptomatic apical periodontitis", "Acute apical abscess", "Chronic apical abscess", "Condensing osteitis"),
                Choice("restorability", "Can it be restored?", "Yes", "Questionable", "No"), Choice("difficulty", "Difficulty", "Minimal", "Moderate", "High"),
            ]) { Stages = [Assess] },
            new("Canals",
            [
                new("canals", "Canals", FieldType.Table)
                {
                    MaxRows = 8,
                    Columns =
                    [
                        Choice("canal", "Canal", "Single", "Buccal", "Palatal", "Lingual", "MB", "MB2", "DB", "ML", "DL", "Distal", "Mesial", "Extra"),
                        Number("length", "Working length", 8, 35, "mm", 0.5), Text("reference", "Reference point", 40), Choice("method", "Measured with", "Apex locator", "X-ray", "Both"),
                        Number("file", "File size", 10, 140), Number("taper", "Taper", 2, 12, "%"), Flag("filled", "Filled"),
                    ],
                },
            ]) { Kinds = ["Root canal treatment", "Root canal retreatment"], Stages = ["Cleaning and shaping", "Root filling"] },
            new("This visit",
            [
                Choice("isolation", "Isolation", "Rubber dam", "Other", "None"), Multi("irrigants", "Irrigation", "Sodium hypochlorite", "EDTA", "Chlorhexidine", "Saline"),
                Choice("medicament", "Medicine in the canal", "None", "Calcium hydroxide", "Ledermix / steroid", "Other"), Choice("temporary", "Temporary filling", "None", "Glass ionomer", "Cavit", "IRM"),
                Choice("technique", "Filling technique", "Lateral condensation", "Warm vertical", "Single cone with bioceramic sealer", "Carrier based"), Text("sealer", "Sealer", 80),
                Choice("fillingLength", "Filling on the X-ray", "0–2 mm from the apex", "Short", "Beyond the apex"),
                Multi("events", "Problems", "Separated instrument", "Perforation", "Ledge", "Canal not found", "Irrigant accident", "Bleeding not controlled"),
            ]) { Kinds = ["Root canal treatment", "Root canal retreatment"], Stages = ["Cleaning and shaping", "Root filling"] },
            new("Pulp treatment",
            [
                Choice("pulpProcedure", "Procedure", "Indirect pulp cap", "Direct pulp cap", "Partial pulpotomy", "Full pulpotomy"), Choice("pulpMaterial", "Material", "MTA", "Biodentine", "Calcium hydroxide"),
                Choice("haemostasis", "Bleeding stopped", "Within 5 minutes", "After 5 minutes", "Not achieved"), Choice("pulpIsolation", "Isolation", "Rubber dam", "Other", "None"),
            ]) { Kinds = ["Vital pulp therapy"], Stages = ["Pulp treatment"] },
            new("Final restoration", [Choice("finalRestoration", "Restoration", "Filling", "Onlay", "Post and crown", "Crown", "Crown planned"), Flag("cuspCoverage", "Cusps covered")]) { Stages = ["Restoration"] },
            new("Review",
            [
                Choice("symptoms", "Symptoms", "None", "Mild", "Pain"), Number("pai", "Periapical index (PAI)", 1, 5, trend: true, hint: "1 normal · 5 severe, read from the X-ray"),
                Choice("healing", "Healing", "Healed", "Healing", "Not healed"),
            ]) { Stages = ["Review"] },
        ])
    {
        Required =
        [
            new([Assess], "pulpDiagnosis", "Choose the pulp diagnosis."),
            new([Assess], "apicalDiagnosis", "Choose the apical diagnosis."),
            new(["Cleaning and shaping", "Root filling"], "canals", "Record at least one canal.") { Kinds = ["Root canal treatment", "Root canal retreatment"] },
            new(["Root filling"], "technique", "Record how the canals were filled.") { Kinds = ["Root canal treatment", "Root canal retreatment"] },
            new(["Pulp treatment"], "pulpProcedure", "Record the pulp procedure.") { Kinds = ["Vital pulp therapy"] },
            new(["Review"], "healing", "Record whether it has healed."),
        ],
        Actions =
        [
            new([Assess], "Plan the root canal treatment") { Kinds = ["Root canal treatment", "Root canal retreatment"], Condition = "rct", ChartStatus = DentalChart.Planned, Procedure = "Root canal treatment", ProcedureStatus = "Planned" },
            new(["Root filling", "Restoration"], "Root canal treatment done") { Kinds = ["Root canal treatment", "Root canal retreatment"], Condition = "rct", ChartStatus = DentalChart.Completed, Procedure = "Root canal treatment", ProcedureStatus = "Completed" },
        ],
        ImageKinds = [],
    };

    // ---------------- Implants ----------------

    static readonly SpecialtyDef Implants = new("implants", "Implants", "From planning to yearly maintenance", "one", [new("Dental implant")],
        ["Planning", "Placement", "Healing check", "Uncovering", "Crown fitted", "Maintenance"],
        [
            new("Site and plan",
            [
                Number("boneWidth", "Bone width", 0, 25, "mm", 0.5), Number("boneHeight", "Bone height", 0, 40, "mm", 0.5), Choice("boneDensity", "Bone density", "D1", "D2", "D3", "D4"),
                Number("nerveDistance", "Distance to nerve or sinus", 0, 40, "mm", 0.5), Flag("imagingReviewed", "X-ray or CBCT reviewed"),
                Choice("timing", "Timing", "Immediate (type 1)", "Early, soft tissue healed (type 2)", "Early, partial bone healing (type 3)", "Healed site (type 4)"),
                Choice("smoking", "Smoking", "Non-smoker", "Under 10 a day", "10 or more a day"), Flag("risksExplained", "Risks and alternatives explained"),
            ]) { Stages = ["Planning"] },
            new("Implant placed",
            [
                Text("system", "Implant system", 80, "Manufacturer and line"), Text("lot", "Lot number", 40, "From the sticker, for recalls"), Number("diameter", "Diameter", 2.5, 7, "mm", 0.1), Number("length", "Length", 4, 20, "mm", 0.5),
                Number("torque", "Insertion torque", 0, 100, "Ncm"), Choice("graft", "Bone graft", "None", "Own bone", "Donor bone", "Animal bone", "Synthetic"), Choice("membrane", "Membrane", "None", "Resorbable", "Non-resorbable"),
                Choice("sinusLift", "Sinus lift", "None", "Crestal", "Lateral window"), Choice("healingPart", "Closed with", "Cover screw", "Healing abutment", "Immediate temporary crown"), Flag("guided", "Surgical guide used"),
            ]) { Stages = ["Placement"] },
            new("Stability and healing",
            [
                Number("isq", "Stability (ISQ)", 1, 100, trend: true), Choice("softTissue", "Gum healing", "Normal", "Red or swollen", "Open wound", "Pus"), Multi("implantProblems", "Problems", "Pain", "Numbness", "Mobility", "Loose screw", "Infection"),
            ]) { Stages = ["Placement", "Healing check", "Uncovering"] },
            new("Crown on the implant",
            [
                Choice("retention", "Held by", "Screw", "Cement"), Text("abutment", "Abutment", 80), Choice("crownMaterial", "Crown material", "Zirconia", "Lithium disilicate", "Metal-ceramic", "Full metal"), Choice("shade", "Shade", Shades),
                Number("finalTorque", "Final torque", 0, 60, "Ncm"), Flag("seatingChecked", "Seating checked on an X-ray"), Flag("biteChecked", "Bite checked"),
            ]) { Stages = ["Crown fitted"] },
            new("Implant health",
            [
                Number("implantProbing", "Deepest probing", 0, 15, "mm", 1, trend: true), Number("boneLoss", "Bone loss since crown", 0, 15, "mm", 0.1, trend: true), Flag("implantBleeding", "Bleeding on probing"), Flag("implantPus", "Pus"),
                Choice("implantDiagnosis", "Dentist’s diagnosis", "Healthy", "Peri-implant mucositis", "Peri-implantitis", "Failed implant"),
            ]) { Stages = ["Maintenance"] },
        ])
    {
        Required =
        [
            new(["Planning"], "imagingReviewed", "Confirm that an X-ray or CBCT was reviewed."),
            new(["Placement"], "system", "Record the implant system."), new(["Placement"], "lot", "Record the lot number, so the implant can be traced."),
            new(["Placement"], "diameter", "Record the implant diameter."), new(["Placement"], "length", "Record the implant length."),
            new(["Crown fitted"], "retention", "Record how the crown is held."),
            new(["Maintenance"], "implantDiagnosis", "Choose the diagnosis for this implant."),
        ],
        Actions =
        [
            new(["Planning"], "Plan the implant") { Condition = "implant", ChartStatus = DentalChart.Planned, Procedure = "Implant placement", ProcedureStatus = "Planned" },
            new(["Placement"], "Implant placed") { Condition = "implant", ChartStatus = DentalChart.Completed, Procedure = "Implant placement", ProcedureStatus = "Completed" },
            new(["Crown fitted"], "Implant crown fitted") { Condition = "crown", ChartStatus = DentalChart.Completed, Procedure = "Implant crown", ProcedureStatus = "Completed" },
        ],
        InvasiveStages = ["Planning", "Placement", "Uncovering"],
        ImageKinds = ["panoramic", "cbct"],
    };

    // ---------------- Prosthodontics ----------------

    static readonly string[] FixedWork = ["Crown", "Bridge", "Veneer", "Inlay or onlay"];
    static readonly string[] Dentures = ["Partial denture", "Complete denture"];
    static readonly string[] DentureStages = ["Planning", "First impression", "Final impression", "Bite registration", "Try-in", "Fitted", "Adjustment"];

    static readonly SpecialtyDef Prosthodontics = new("prosthodontics", "Prosthodontics", "Crowns, bridges, veneers and dentures", "many",
        [
            new("Crown"), new("Bridge"), new("Veneer"), new("Inlay or onlay"),
            new("Partial denture") { Stages = DentureStages, Teeth = "optional" }, new("Complete denture") { Stages = DentureStages, Teeth = "none" },
        ],
        ["Planning", "Preparation", "Impression", "Try-in", "Fitted", "Review"],
        [
            new("Design",
            [
                Choice("material", "Material", "Zirconia", "Lithium disilicate", "Metal-ceramic", "Full metal", "Composite"), Choice("toothShade", "Shade", Shades), Choice("stumpShade", "Shade of the prepared tooth", "ND1", "ND2", "ND3", "ND4", "ND5", "ND6", "ND7", "ND8", "ND9"),
                new("units", "Teeth in the bridge", FieldType.Table)
                {
                    MaxRows = 14, Hint = "Say which teeth carry the bridge and which are replaced",
                    Columns = [Tooth(), Choice("role", "Role", "Abutment", "Pontic"), Choice("condition", "Pulp", "Vital", "Root filled", "Not applicable"), Number("ferrule", "Ferrule", 0, 10, "mm", 0.5)],
                },
            ]) { Kinds = FixedWork, Stages = ["Planning", "Preparation", "Impression"] },
            new("Preparation",
            [
                Choice("margin", "Margin", "Chamfer", "Shoulder", "Knife edge"), Choice("marginPosition", "Margin position", "Above the gum", "At the gum", "Below the gum"), Choice("core", "Core", "Not needed", "Composite", "Fibre post", "Cast post"),
                Choice("provisional", "Temporary", "None", "Chairside", "Laboratory"),
            ]) { Kinds = FixedWork, Stages = ["Preparation", "Impression"] },
            new("Denture design",
            [
                Choice("arch", "Jaw", "Upper", "Lower", "Both"), Choice("kennedy", "Kennedy class", "I", "II", "III", "IV"), Choice("base", "Base", "Acrylic", "Cobalt chrome", "Flexible"), Choice("dentureShade", "Tooth shade", Shades), Text("clasps", "Clasps and rests", 200),
            ]) { Kinds = Dentures, Stages = ["Planning", "First impression", "Final impression"] },
            new("Impression and bite",
            [
                Choice("impression", "Impression", "Digital scan", "Silicone", "Polyether", "Alginate"), Choice("biteRecord", "Bite recorded", "Silicone", "Wax rim", "Digital scan", "Not needed"),
                Number("ovd", "Bite height (OVD)", 30, 100, "mm", 0.5), Number("restHeight", "Rest height", 30, 100, "mm", 0.5),
            ]) { Stages = ["Impression", "First impression", "Final impression", "Bite registration"] },
            new("Laboratory", [Text("lab", "Laboratory", 80), Date("labSent", "Sent on"), Date("labDue", "Due back on"), Date("labReceived", "Received on"), Text("labNote", "Instructions", 300)])
                { Stages = ["Impression", "Final impression", "Bite registration", "Try-in", "Fitted"], Hint = "Work that is out and not yet received appears in your Follow-ups." },
            new("Checks in the mouth",
            [
                Choice("fit", "Fit", "Good", "Needs adjustment", "Remake"), Choice("contacts", "Contacts", "Good", "Tight", "Open"), Choice("occlusion", "Bite", "Good", "Adjusted", "High"), Choice("appearance", "Patient likes the look", "Yes", "Changes wanted"),
            ]) { Stages = ["Try-in", "Fitted", "Review", "Adjustment"] },
            new("Cementing", [Choice("cement", "Fixed with", "Resin cement", "Resin-modified glass ionomer", "Glass ionomer", "Zinc phosphate", "Temporary cement"), Flag("excessRemoved", "Excess cement removed")]) { Kinds = FixedWork, Stages = ["Fitted"] },
            new("Denture in use",
            [
                Choice("dentureRetention", "Hold", "Good", "Fair", "Poor"), Choice("dentureStability", "Stability", "Good", "Fair", "Poor"), Text("soreSpots", "Sore spots", 200), Flag("careExplained", "Cleaning and night care explained"),
            ]) { Kinds = Dentures, Stages = ["Fitted", "Adjustment"] },
        ])
    {
        Required =
        [
            new(["Planning"], "units", "List the teeth of the bridge and their role.") { Kinds = ["Bridge"] },
            new(["Planning"], "arch", "Choose the jaw.") { Kinds = Dentures },
            new(["Fitted"], "cement", "Record what it was fixed with.") { Kinds = FixedWork },
            new(["Fitted"], "fit", "Record how it fits."),
        ],
        Actions =
        [
            new(["Planning"], "Plan the crown") { Kinds = ["Crown"], Condition = "crown", ChartStatus = DentalChart.Planned, Procedure = "Crown", ProcedureStatus = "Planned" },
            new(["Fitted"], "Crown fitted") { Kinds = ["Crown"], Condition = "crown", ChartStatus = DentalChart.Completed, Procedure = "Crown", ProcedureStatus = "Completed" },
            new(["Planning"], "Plan the veneer") { Kinds = ["Veneer"], Condition = "veneer", ChartStatus = DentalChart.Planned, Procedure = "Veneer", ProcedureStatus = "Planned" },
            new(["Fitted"], "Veneer fitted") { Kinds = ["Veneer"], Condition = "veneer", ChartStatus = DentalChart.Completed, Procedure = "Veneer", ProcedureStatus = "Completed" },
            // "bridge": the client charts each tooth of the table by its role (abutment or pontic).
            new(["Planning"], "Plan the bridge") { Kinds = ["Bridge"], Condition = "bridge", ChartStatus = DentalChart.Planned, Procedure = "Bridge", ProcedureStatus = "Planned" },
            new(["Fitted"], "Bridge fitted") { Kinds = ["Bridge"], Condition = "bridge", ChartStatus = DentalChart.Completed, Procedure = "Bridge", ProcedureStatus = "Completed" },
            new(["Fitted"], "Inlay or onlay fitted") { Kinds = ["Inlay or onlay"], Procedure = "Inlay or onlay", ProcedureStatus = "Completed" },
            new(["Fitted"], "Denture fitted") { Kinds = Dentures, Procedure = "Denture fitted", ProcedureStatus = "Completed" },
        ],
        Awaiting = [new("Laboratory work", "labSent", "labDue", "labReceived")],
        ImageKinds = ["intraoral-photo"],
    };

    // ---------------- Periodontics ----------------

    static readonly string[] PerioSteps = ["Examination and diagnosis", "Step 1: Home care and risk factors", "Step 2: Cleaning below the gum", "Re-examination", "Step 3: Surgery", "Supportive care"];

    static readonly SpecialtyDef Periodontics = new("periodontics", "Periodontics", "Gum disease: staging, treatment steps and recall", "none", [new("Periodontal care")], PerioSteps,
        [
            new("Diagnosis",
            [
                Choice("perioDiagnosis", "Diagnosis", "Periodontal health", "Gingivitis", "Periodontitis", "Necrotising periodontal disease", "Other"),
                Choice("perioStage", "Stage", "I", "II", "III", "IV"), Choice("perioGrade", "Grade", "A", "B", "C"), Choice("extent", "Extent", "Localised", "Generalised", "Molar–incisor pattern"),
                Choice("stability", "Current state", "Stable", "In remission", "Unstable"), Number("teethLost", "Teeth lost to gum disease", 0, 32),
            ]) { Stages = ["Examination and diagnosis", "Re-examination", "Supportive care"], Hint = "You choose the stage and grade. The figures above are facts from this patient’s charts and X-rays." },
            new("Risk factors", [Choice("smoking", "Smoking", "Non-smoker", "Former smoker", "Under 10 a day", "10 or more a day"), Number("hba1c", "HbA1c", 3, 20, "%", 0.1, trend: true), Multi("localFactors", "Local factors", "Calculus", "Overhanging filling", "Crowding", "Dry mouth", "Food trapping")])
                { Stages = ["Examination and diagnosis", "Step 1: Home care and risk factors"] },
            new("Home care", [Multi("homeCare", "Taught or checked", "Brushing", "Interdental brushes", "Floss", "Mouthwash", "Stopping smoking"), Choice("motivation", "Cooperation", "Good", "Fair", "Poor"), Flag("cleaningAbove", "Cleaning above the gum done")])
                { Stages = ["Step 1: Home care and risk factors", "Re-examination", "Supportive care"] },
            new("Treatment below the gum", [Multi("quadrants", "Areas treated", "Upper right", "Upper left", "Lower left", "Lower right"), Multi("instruments", "Instruments", "Ultrasonic", "Hand"), Choice("anaesthesia", "Anaesthesia", "None", "Topical", "Local"), Text("adjunct", "Additional medicine", 120)])
                { Stages = ["Step 2: Cleaning below the gum", "Supportive care"] },
            new("Surgery", [Choice("surgery", "Operation", "Access flap", "Bone reshaping", "Regeneration", "Gum graft", "Crown lengthening"), Text("surgerySite", "Teeth", 80), Text("perioMaterials", "Materials", 120), Choice("sutures", "Stitches", "None", "Resorbable", "Non-resorbable")])
                { Stages = ["Step 3: Surgery"] },
        ])
    {
        Required =
        [
            new(["Examination and diagnosis"], "perioDiagnosis", "Choose the periodontal diagnosis."),
            new(["Examination and diagnosis"], "perioStage", "Choose the stage of periodontitis.") { WhenKey = "perioDiagnosis", WhenValue = "Periodontitis" },
            new(["Examination and diagnosis"], "perioGrade", "Choose the grade of periodontitis.") { WhenKey = "perioDiagnosis", WhenValue = "Periodontitis" },
            new(["Step 2: Cleaning below the gum"], "quadrants", "Record which areas were treated."),
            new(["Step 3: Surgery"], "surgery", "Record the operation."),
        ],
        Actions =
        [
            new(["Examination and diagnosis", "Step 1: Home care and risk factors"], "Plan cleaning below the gum") { Procedure = "Scaling and root planing", ProcedureStatus = "Planned" },
            new(["Step 2: Cleaning below the gum"], "Cleaning below the gum done") { Procedure = "Scaling and root planing", ProcedureStatus = "Completed" },
        ],
        InvasiveStages = ["Step 2: Cleaning below the gum", "Step 3: Surgery"],
        ImageKinds = ["panoramic", "bitewing"],
    };

    // ---------------- Paediatric dentistry ----------------

    static readonly SpecialtyDef Paediatric = new("paediatric", "Paediatric dentistry", "Children: behaviour, prevention, eruption and primary teeth", "none", [new("Child dental care")],
        [Assess, "Prevention", "Treatment", "Space and eruption", "Recall"],
        [
            new("With the child", [Choice("accompaniedBy", "Came with", "Mother", "Father", "Legal guardian", "Other relative", "Came alone"), Flag("guardianConsent", "Parent or guardian agreed to today’s care"), Choice("behaviour", "Behaviour (Frankl)", "1 Definitely negative", "2 Negative", "3 Positive", "4 Definitely positive"), Multi("techniques", "What helped", "Tell-show-do", "Distraction", "Praise", "Parent in the room", "Short visit", "Nitrous oxide")]),
            new("Risk and growth",
            [
                Choice("cariesRisk", "Caries risk", "Low", "Moderate", "High"), Multi("riskFactors", "Risk factors", "Sweet snacks or drinks", "Bottle or breast at night", "No fluoride toothpaste", "Visible plaque", "Decay in the last year", "Special health needs", "Dry mouth"),
                Choice("dentition", "Dentition", "Primary", "Early mixed", "Late mixed", "Permanent"), Number("weight", "Weight", 2, 150, "kg", 0.1, trend: true), Number("height", "Height", 40, 210, "cm", 0.5, trend: true), Multi("childHabits", "Habits", "Thumb sucking", "Dummy", "Mouth breathing", "Tongue thrust", "Grinding", "Nail biting"),
            ]) { Stages = [Assess, "Recall"] },
            new("Prevention", [Choice("fluoride", "Fluoride", "None", "Varnish 5%", "Gel"), Multi("advice", "Advice given", "Brushing twice a day", "Fluoride toothpaste amount", "Diet", "Trauma and mouthguard", "Stopping a habit"), Flag("brushingShown", "Brushing practised with the child")]) { Stages = ["Prevention", "Recall", "Treatment"] },
            new("Teeth treated",
            [
                new("toothTreatment", "Teeth treated", FieldType.Table)
                {
                    MaxRows = 12,
                    Columns = [Tooth(), Choice("treatment", "Treatment", "Fissure sealant", "Filling", "Silver diamine fluoride", "Pulpotomy", "Pulpectomy", "Stainless steel crown", "Hall crown", "Strip crown", "Extraction"), Text("detail", "Detail", 80)],
                },
                Text("childAnaesthesia", "Anaesthetic and dose", 120),
            ]) { Stages = ["Treatment", "Prevention"] },
            new("Space and eruption",
            [
                Choice("spaceMaintainer", "Space maintainer", "Not needed", "Planned", "Fitted today", "In place", "Removed"), Choice("maintainerType", "Type", "Band and loop", "Lingual arch", "Nance", "Distal shoe", "Removable"), Text("maintainerSite", "Where", 60),
                Text("eruptionConcern", "Eruption concern", 200, "For example: 22 not erupted, 12 in place for a year"), Flag("orthoOpinion", "Orthodontic opinion wanted"),
            ]) { Stages = ["Space and eruption", "Recall"] },
            new("Dental injury",
            [
                new("trauma", "Injured teeth", FieldType.Table)
                {
                    MaxRows = 8,
                    Columns = [Tooth(), Choice("injury", "Injury", "Enamel fracture", "Crown fracture without pulp", "Crown fracture with pulp", "Root fracture", "Concussion", "Subluxation", "Extrusion", "Lateral luxation", "Intrusion", "Avulsion"), Choice("splint", "Splint", "None", "Flexible", "Rigid")],
                },
                Date("injuredOn", "Injured on"), Text("injuryHow", "How it happened", 200),
            ]) { Stages = [Assess, "Treatment"] },
        ])
    {
        Required =
        [
            new([Assess, "Prevention", "Treatment", "Space and eruption", "Recall"], "accompaniedBy", "Record who came with the child."),
            new(["Prevention", "Treatment"], "guardianConsent", "Confirm that the parent or guardian agreed to today’s care."),
            new([Assess, "Recall"], "cariesRisk", "Choose the caries risk."),
        ],
        Actions =
        [
            // "treatment": the client charts each row of the table (sealant, crown, extraction, pulp treatment).
            new(["Treatment", "Prevention"], "Add the treated teeth") { Condition = "treatment", ChartStatus = DentalChart.Completed, Procedure = "treatment", ProcedureStatus = "Completed" },
            new(["Prevention", "Recall"], "Fluoride applied") { Procedure = "Fluoride application", ProcedureStatus = "Completed" },
        ],
        ImageKinds = ["panoramic", "bitewing", "intraoral-photo"],
    };

    // ---------------- Oral surgery ----------------

    static readonly string[] Removal = ["Simple extraction", "Surgical extraction", "Impacted tooth removal"];
    static readonly string[] SafetyChecks = ["Right patient", "Right site", "Allergies checked", "X-ray on screen"];

    static readonly SpecialtyDef OralSurgery = new("oral-surgery", "Oral surgery", "Extractions, biopsies and minor surgery", "many",
        [
            new("Simple extraction"), new("Surgical extraction"), new("Impacted tooth removal"), new("Apical surgery"), new("Tooth exposure"),
            new("Biopsy") { Teeth = "optional" }, new("Cyst removal") { Teeth = "optional" }, new("Incision and drainage") { Teeth = "optional" }, new("Frenectomy") { Teeth = "none" },
        ],
        [Assess, "Operation", "Review"],
        [
            new("Before the operation",
            [
                Multi("indication", "Reason", "Pain", "Infection", "Decay that cannot be restored", "Gum disease", "Orthodontic", "Cyst or lesion", "Fracture", "Prevention"), Choice("asa", "ASA class", "I", "II", "III", "IV"),
                Choice("impaction", "Position (Winter)", "Vertical", "Mesioangular", "Horizontal", "Distoangular", "Not impacted"), Choice("ramus", "Space (Pell & Gregory)", "I", "II", "III"), Choice("depth", "Depth (Pell & Gregory)", "A", "B", "C"),
                Choice("nerveRelation", "Nerve canal on the X-ray", "Clear of the roots", "Close", "Overlapping", "Not applicable"),
                Multi("risks", "Risks explained", "Pain and swelling", "Bleeding", "Infection", "Dry socket", "Numb lip or tongue", "Opening into the sinus", "Damage to nearby teeth"), Choice("consent", "Consent", "Spoken", "Signed"),
            ]) { Stages = [Assess] },
            new("Safety check", [Multi("checks", "Checked just before starting", SafetyChecks)]) { Stages = ["Operation"] },
            new("Operation",
            [
                Choice("surgeryAnaesthesia", "Anaesthesia", "Local", "Local and sedation", "General"), Text("drug", "Anaesthetic", 80, "Drug and strength"), Number("cartridges", "Cartridges", 0, 12, null, 0.5), Choice("flap", "Flap", "None", "Envelope", "Triangular", "Semilunar"),
                Flag("boneRemoved", "Bone removed"), Flag("sectioned", "Tooth divided"), Choice("surgerySutures", "Stitches", "None", "Resorbable", "Non-resorbable"), Number("duration", "Duration", 1, 480, "minutes"),
                Choice("bleedingControl", "Bleeding", "Controlled", "Controlled with a dressing", "Not controlled"), Multi("complications", "Problems", "Root tip left", "Sinus opened", "Nerve seen", "Nearby tooth damaged", "Heavy bleeding", "Jaw fracture"), Flag("aftercare", "Aftercare explained, also in writing"),
            ]) { Stages = ["Operation"] },
            new("Tissue sample", [Date("sampleSent", "Sent to the laboratory on"), Date("resultReceived", "Result received on"), Text("histology", "Result", 400), Flag("resultExplained", "Result explained to the patient")])
                { Kinds = ["Biopsy", "Cyst removal", "Apical surgery"], Stages = ["Operation", "Review"], Hint = "A sample without a result stays in your Follow-ups." },
            new("Healing",
            [
                Number("pain", "Pain now", 0, 10, "/10", trend: true), Choice("surgerySwelling", "Swelling", Severity), Number("opening", "Mouth opening", 0, 80, "mm", trend: true), Choice("socket", "Wound", "Healing well", "Slow healing", "Dry socket", "Infected", "Opened"),
                Choice("sensation", "Feeling in lip and tongue", "Normal", "Reduced lip", "Reduced tongue", "Painful or altered"), Flag("suturesRemoved", "Stitches removed"),
            ]) { Stages = ["Review"] },
        ])
    {
        Required =
        [
            new([Assess], "risks", "Record which risks were explained."), new([Assess], "consent", "Record the consent."),
            new(["Operation"], "checks", "Tick all four safety checks.") { All = true },
            new(["Operation"], "bleedingControl", "Record whether bleeding was controlled."), new(["Operation"], "aftercare", "Confirm that aftercare was explained."),
            new(["Operation"], "sampleSent", "Record when the sample was sent.") { Kinds = ["Biopsy"] },
            new(["Review"], "socket", "Record how the wound is healing."),
        ],
        Actions =
        [
            new([Assess], "Plan the extraction") { Kinds = ["Simple extraction"], Condition = "extraction", ChartStatus = DentalChart.Planned, Procedure = "Simple extraction", ProcedureStatus = "Planned" },
            new(["Operation"], "Tooth removed") { Kinds = ["Simple extraction"], Condition = "extraction", ChartStatus = DentalChart.Completed, Procedure = "Simple extraction", ProcedureStatus = "Completed" },
            new([Assess], "Plan the extraction") { Kinds = ["Surgical extraction", "Impacted tooth removal"], Condition = "extraction", ChartStatus = DentalChart.Planned, Procedure = "Surgical extraction", ProcedureStatus = "Planned" },
            new(["Operation"], "Tooth removed") { Kinds = ["Surgical extraction", "Impacted tooth removal"], Condition = "extraction", ChartStatus = DentalChart.Completed, Procedure = "Surgical extraction", ProcedureStatus = "Completed" },
            new(["Operation"], "Operation done") { Kinds = ["Apical surgery", "Tooth exposure", "Biopsy", "Cyst removal", "Incision and drainage", "Frenectomy"], Procedure = "kind", ProcedureStatus = "Completed" },
        ],
        Awaiting = [new("Biopsy result", "sampleSent", null, "resultReceived")],
        InvasiveStages = [Assess, "Operation"],
        ImageKinds = ["panoramic", "cbct"],
    };

    public static readonly SpecialtyDef[] All = [Orthodontics, Endodontics, Implants, Prosthodontics, Periodontics, Paediatric, OralSurgery];

    /// <summary>Kinds of oral surgery that take a tooth out.</summary>
    public static bool RemovesTooth(string kind) => Removal.Contains(kind);
}
