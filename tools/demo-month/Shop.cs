namespace DemoMonth;

/// <summary>What the invented clinic offers, buys and pays: services, price list, shelves, laboratories and insurers.</summary>
public static class Shop
{
    /// <summary>The first six are usually there already. Services of the clinic stay as they are; what is missing is added before the first day.</summary>
    public static readonly (string Name, string About, int Minutes)[] Services =
    [
        ("Dental consultation", "An unhurried assessment and a clear plan.", 30),
        ("Cleaning & prevention", "Scaling, polishing and healthy-habit advice.", 30),
        ("Filling", "Tooth-coloured restorations planned with your dentist.", 30),
        ("Root canal consultation", "Evaluation when tooth pain persists.", 30),
        ("Orthodontic consultation", "Braces and aligner options explained.", 30),
        ("Implant consultation", "Planning for missing teeth.", 30),
        ("Follow-up visit", "A short visit to check how things are healing.", 30),
        ("Emergency visit", "Pain, swelling or a broken tooth: seen on the same day.", 30),
        ("Root canal treatment", "Cleaning and filling the roots under a rubber dam.", 60),
        ("Crowns and bridges", "Rebuilding broken or missing teeth.", 60),
        ("Dentures", "Full and partial dentures, made in a few short visits.", 30),
        ("Scaling and root planing", "Deep cleaning below the gum.", 60),
        ("Oral surgery", "Wisdom teeth and other small operations.", 60),
        ("Implant placement", "Placing a planned implant.", 90),
        ("Paediatric dentistry", "Calm visits for children, from the first tooth.", 30),
    ];

    public static int MinutesOf(string service) => Services.First(s => s.Name == service).Minutes;

    /// <summary>The names are the ones doctors write in a visit, so finished work finds its price by itself.</summary>
    public static readonly (string Name, decimal Price)[] Prices =
    [
        ("Dental consultation", 300), ("Preventive follow-up", 250), ("Emergency visit", 400), ("Cleaning / scaling", 600), ("Fluoride application", 400), ("Fissure sealant", 350),
        ("Composite restoration", 900), ("Glass ionomer filling", 700), ("Composite veneer", 1800), ("Temporary filling", 250), ("Tooth whitening", 3500), ("Night guard", 1800), ("Desensitising varnish", 300),
        ("Root canal evaluation", 350), ("Root canal treatment", 2800), ("Root canal retreatment", 3800), ("Vital pulp therapy", 1800), ("Drainage of an abscess", 700),
        ("Crown planning", 350), ("Crown", 4500), ("Bridge", 12500), ("Veneer", 4800), ("Inlay or onlay", 3600), ("Core build-up", 900), ("Crown re-cemented", 500),
        ("Denture fitted", 9000), ("Denture relining", 2000),
        ("Scaling and root planing", 1100), ("Gum surgery", 5500), ("Gum maintenance", 900),
        ("Implant placement", 14000), ("Implant uncovering", 1500), ("Implant crown", 6500), ("Bone graft", 4500), ("Implant cleaning", 1200),
        ("Orthodontic appliance fitted", 28000), ("Clear aligner treatment", 42000), ("Functional appliance", 9000), ("Retainers", 2500), ("Bracket replaced", 300),
        ("Extraction assessment", 300), ("Simple extraction", 700), ("Surgical extraction", 2400), ("Biopsy", 1500), ("Incision and drainage", 900), ("Cyst removal", 5500), ("Apical surgery", 4800), ("Frenectomy", 1800), ("Tooth exposure", 3200),
        ("Pulpotomy", 900), ("Stainless steel crown", 1300), ("Space maintainer", 1800), ("Splint", 1500), ("Silver diamine fluoride", 300),
    ];

    public static decimal PriceOf(string procedure) => Prices.FirstOrDefault(p => p.Name == procedure).Price;

    /// <summary>Name, unit, category, warn at, has an expiry date, traced to patients, price, usual delivery.</summary>
    public static readonly (string Name, string Unit, string Category, int LowAt, bool Expires, bool Trace, decimal Cost, int Delivery)[] Stock =
    [
        ("Nitrile gloves, medium", "boxes", "Consumables", 12, false, false, 145, 40),
        ("Face masks", "boxes", "Consumables", 8, false, false, 60, 25),
        ("Patient bibs", "packs", "Consumables", 5, false, false, 95, 15),
        ("Suction tips", "packs", "Consumables", 6, false, false, 70, 20),
        ("Sterilisation pouches", "boxes", "Consumables", 4, false, false, 210, 12),
        ("Surface disinfectant 1 L", "bottles", "Consumables", 4, true, false, 180, 12),
        ("Rubber dam sheets", "boxes", "Consumables", 3, true, false, 260, 8),
        ("Resorbable suture 4-0", "pieces", "Consumables", 12, true, false, 45, 48),
        ("Articaine 4% cartridges", "cartridges", "Medicines and anaesthetics", 60, true, false, 19, 300),
        ("Lidocaine 2% cartridges", "cartridges", "Medicines and anaesthetics", 40, true, false, 14, 150),
        ("Chlorhexidine mouthwash", "bottles", "Medicines and anaesthetics", 10, true, false, 42, 40),
        ("Fluoride varnish 5%", "doses", "Medicines and anaesthetics", 15, true, false, 38, 60),
        ("Composite, shade A2", "syringes", "Materials", 4, true, false, 640, 10),
        ("Composite, shade A3", "syringes", "Materials", 4, true, false, 640, 8),
        ("Bonding agent", "bottles", "Materials", 2, true, false, 1450, 4),
        ("Glass ionomer capsules", "capsules", "Materials", 15, true, false, 55, 50),
        ("Resin cement", "syringes", "Materials", 2, true, false, 1650, 4),
        ("MTA, 1 g", "pieces", "Materials", 3, true, false, 520, 8),
        ("Gutta-percha points", "boxes", "Materials", 3, true, false, 230, 8),
        ("Impression silicone", "sets", "Materials", 3, true, false, 980, 6),
        ("Alginate 450 g", "bags", "Materials", 3, true, false, 190, 8),
        ("Bone graft granules 0.5 g", "vials", "Implants", 2, true, true, 1900, 6),
        ("Collagen membrane 15 × 20 mm", "pieces", "Implants", 2, true, true, 1700, 5),
        ("Implant 3.5 × 11.5 mm", "pieces", "Implants", 2, true, true, 3400, 5),
        ("Implant 4.0 × 10 mm", "pieces", "Implants", 3, true, true, 3400, 8),
        ("Implant 4.5 × 10 mm", "pieces", "Implants", 2, true, true, 3500, 5),
        ("Rotary files, assorted", "packs", "Instruments", 5, false, false, 480, 14),
        ("Diamond burs", "packs", "Instruments", 4, false, false, 220, 10),
        ("Bracket kit, metal", "sets", "Instruments", 2, false, false, 850, 6),
        ("Orthodontic wires, assorted", "packs", "Instruments", 4, false, false, 320, 12),
        ("Stainless steel crowns, children", "pieces", "Materials", 10, false, false, 65, 40),
        ("Printer paper", "packs", "Office", 3, false, false, 160, 8),
    ];

    /// <summary>The lot printed on an implant box; the same number is written into the patient's record.</summary>
    public static string Lot(string item, int delivery) => item switch
    {
        "Implant 3.5 × 11.5 mm" => $"NB35-{4107 + delivery * 212}",
        "Implant 4.0 × 10 mm" => $"NB40-{5230 + delivery * 187}",
        "Implant 4.5 × 10 mm" => $"NB45-{6014 + delivery * 143}",
        "Bone graft granules 0.5 g" => $"GR-{77120 + delivery * 95}",
        "Collagen membrane 15 × 20 mm" => $"CM-{30418 + delivery * 61}",
        _ => $"L26{Array.FindIndex(Stock, s => s.Name == item) + 10}{delivery + 1}",
    };

    public const string Ceramics = "Cairo Ceramics Lab", Dentures = "Smile Line Dental Lab", Ortho = "Ortho-Tech Lab";
    public static readonly (string Name, string Phone)[] Labs = [(Ceramics, "0222700101"), (Dentures, "0222700102"), (Ortho, "0222700103")];
    public static readonly (string Name, string Phone)[] Suppliers = [("Delta Dental Supplies", "0222700201"), ("Nile Medical Trading", "0222700202"), ("Implant House Egypt", "0222700203")];

    public const string Nile = "Nile Care Insurance", Delta = "Delta Health", Lotus = "Lotus Medical Cover";
    public static readonly (string Name, string Phone, string Email, int Days)[] Insurers =
        [(Nile, "0222700301", "claims@nile-care.example.test", 30), (Delta, "0222700302", "dental@delta-health.example.test", 21), (Lotus, "0222700303", "claims@lotus-cover.example.test", 45)];
}
