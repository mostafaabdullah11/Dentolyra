namespace DemoMonth;

/// <summary>Someone who works in the demo clinic. The first doctor is the owner's own account, which already exists and is never changed.</summary>
public sealed record Worker(string Key, string Name, string Role, string Specialty = "", string Bio = "", int Chair = 0, string From = "09:00", string To = "15:00", string PauseFrom = "12:00", string PauseTo = "12:30",
    decimal Salary = 0, decimal Percent = 0)
{
    public const string Owner = "owner";
    public string Email => $"{Name.Replace("Dr. ", "").ToLowerInvariant().Replace(' ', '.')}@dentalclinic.test";
    public bool IsDoctor => Role == "Doctor";
    public int Start => Clock.Minutes(From);
    public int End => Clock.Minutes(To);
    public int Pause => Clock.Minutes(PauseFrom);
    public int PauseEnd => Clock.Minutes(PauseTo);

    public static readonly Worker[] Team =
    [
        new(Owner, "", "Doctor", "General Dentistry", Chair: 1, From: "09:00", To: "17:00", PauseFrom: "13:00", PauseTo: "13:30"),
        new("layla", "Dr. Layla Ahmed", "Doctor", "Restorative Dentistry", "Tooth-coloured fillings, veneers and worn teeth.", 2, Salary: 18000, Percent: 25),
        new("nada", "Dr. Nada Karim", "Doctor", "Oral Surgery", "Wisdom teeth, difficult extractions and biopsies.", 3, Salary: 16000, Percent: 30),
        new("salma", "Dr. Salma Refaat", "Doctor", "Prosthodontics", "Crowns, bridges and dentures.", 4, Salary: 16000, Percent: 25),
        new("sherif", "Dr. Sherif Lotfy", "Doctor", "Oral Medicine", "Mouth sores, dry mouth and jaw pain.", 5, Salary: 15000, Percent: 25),
        new("mariam", "Dr. Mariam Nabil", "Doctor", "Paediatric dentistry", "Calm first visits, sealants and care for baby teeth.", 6, "12:00", "19:00", "15:30", "16:00", 16000, 30),
        new("omar", "Dr. Omar Ali", "Doctor", "Orthodontics", "Braces, aligners and retention.", 2, "15:00", "21:00", "18:00", "18:30", 16000, 30),
        new("hany", "Dr. Hany Fouad", "Doctor", "Endodontics", "Root canal treatment and saving badly damaged teeth.", 3, "15:00", "21:00", "18:00", "18:30", 15000, 35),
        new("tarek", "Dr. Tarek Mansour", "Doctor", "Implants", "Planning, placing and restoring dental implants.", 4, "15:00", "21:00", "18:00", "18:30", 14000, 35),
        new("rania", "Dr. Rania Shawky", "Doctor", "Periodontics", "Gum disease, deep cleaning and gum surgery.", 5, "15:00", "21:00", "18:00", "18:30", 15000, 30),
        new("sara", "Sara Ahmed", "Reception", From: "08:45", To: "15:15", Salary: 9500),
        new("hana", "Hana Mostafa", "Reception", From: "14:45", To: "21:15", Salary: 9500),
        new("youssef", "Youssef Kamal", "Reception", From: "10:00", To: "18:00", Salary: 13000),
        new("nourhan", "Nourhan Adel", "Reception", From: "09:00", To: "15:00", Salary: 8000),
        new("mona", "Mona Farid", "Manager", From: "09:30", To: "17:30", Salary: 24000),
    ];

    public static Worker Of(string key) => Team.First(w => w.Key == key);
}

public static class Clock
{
    public static int Minutes(string hhmm) => int.Parse(hhmm[..2]) * 60 + int.Parse(hhmm[3..]);
    public static TimeOnly Time(int minutes) => new(minutes / 60, minutes % 60);
    public static string Text(int minutes) => $"{minutes / 60:00}:{minutes % 60:00}";
    public static string Iso(this DateOnly d) => d.ToString("yyyy-MM-dd");
}

/// <summary>An invented patient. Phones use blocks that are not given out, and every address ends in a name that can never receive mail.</summary>
public sealed class Person
{
    public string Name = "";
    public bool Female;
    public DateOnly Born;
    public string Phone = "";
    public string? Email;
    /// <summary>Who comes with a child or a dependent adult, and what they are to the patient.</summary>
    public string? Carer;
    public string CarerIs = "Parent";
    public int AgeOn(DateOnly day) => day.Year - Born.Year - (day < Born.AddYears(day.Year - Born.Year) ? 1 : 0);
    public string She => Female ? "She" : "He";
}

/// <summary>What the doctor writes into the medical history at the first visit.</summary>
public sealed record Medical(string Allergy, string[] Allergies, string[] Conditions, (string Name, string Dose, string How)[] Medicines, string Notes = "")
{
    public static readonly Medical Healthy = new("None", [], [], []);
    public static readonly Medical NotAsked = new("Unknown", [], [], [], "The patient is not sure and will ask at home.");
    public static readonly Medical Penicillin = new("Known", ["Penicillin"], [], [], "Rash and swollen lips after amoxicillin as a teenager.");
    public static readonly Medical Latex = new("Known", ["Latex"], [], [], "Itchy hands after rubber gloves. Use nitrile gloves and a latex-free dam.");
    public static readonly Medical Smoker = new("None", [], [], [], "Smokes about 15 cigarettes a day.");
    public static readonly Medical Asthma = new("Known", ["NSAIDs"], ["Asthma"], [("Salbutamol inhaler", "100 mcg", "When needed")], "Ibuprofen made the asthma worse. Brings the inhaler to every visit.");
    public static readonly Medical MildAsthma = new("None", [], ["Asthma"], [("Salbutamol inhaler", "100 mcg", "When needed")], "Last attack more than a year ago. Has taken ibuprofen without trouble.");
    public static readonly Medical Diabetes = new("None", [], ["Diabetes"], [("Metformin", "1000 mg", "Twice a day")], "HbA1c 7.1% in October. Morning visits after breakfast.");
    public static readonly Medical DiabetesPoor = new("None", [], ["Diabetes", "Hypertension"], [("Insulin", "20 units", "Every evening"), ("Metformin", "1000 mg", "Twice a day"), ("Ramipril", "5 mg", "Once a day")], "HbA1c 8.9% in September. The physician is adjusting the insulin.");
    public static readonly Medical Hypertension = new("None", [], ["Hypertension"], [("Amlodipine", "5 mg", "Once a day")], "Measures at home, usually around 135/85.");
    public static readonly Medical HeartStent = new("None", [], ["Heart condition", "Hypertension"], [("Aspirin (low dose)", "75 mg", "Once a day"), ("Clopidogrel", "75 mg", "Once a day"), ("Bisoprolol", "5 mg", "Once a day"), ("Atorvastatin", "40 mg", "At night")], "Coronary stent in March 2026. Do not stop either blood thinner without the cardiologist.");
    public static readonly Medical Warfarin = new("None", [], ["Heart condition", "Anticoagulant therapy"], [("Warfarin", "5 mg", "Once a day"), ("Bisoprolol", "2.5 mg", "Once a day")], "Atrial fibrillation. INR is checked every month at the heart centre.");
    public static readonly Medical Apixaban = new("None", [], ["Heart condition", "Anticoagulant therapy"], [("Apixaban", "5 mg", "Twice a day")], "Atrial fibrillation since 2024.");
    public static readonly Medical Bleeding = new("None", [], ["Bleeding disorder"], [], "Mild haemophilia A. Followed by a haematologist, who wants a call before any surgery.");
    public static readonly Medical Pregnant = new("None", [], ["Pregnancy"], [("Folic acid", "5 mg", "Once a day"), ("Iron", "1 tablet", "Once a day")], "24 weeks at the first visit. No problems so far.");
    public static readonly Medical Osteoporosis = new("None", [], ["Antiresorptive therapy (bisphosphonate / denosumab)"], [("Alendronic acid", "70 mg", "Once a week"), ("Calcium with vitamin D", "1 tablet", "Once a day")], "Alendronic acid since 2023 for osteoporosis.");
    public static readonly Medical Radiotherapy = new("None", [], ["Head and neck radiotherapy"], [("Levothyroxine", "75 mcg", "Once a day")], "Radiotherapy of the right tonsil region in 2024, 66 Gy. Dry mouth since then.");
    public static readonly Medical Transplant = new("Known", ["Penicillin"], ["Immunosuppression", "Hypertension"], [("Tacrolimus", "2 mg", "Twice a day"), ("Prednisolone", "5 mg", "Once a day")], "Kidney transplant in 2021. The transplant clinic wants to be told before surgery.");
    public static readonly Medical Epilepsy = new("None", [], ["Epilepsy"], [("Levetiracetam", "500 mg", "Twice a day")], "Last seizure in 2024.");
    public static readonly Medical Thyroid = new("None", [], ["Hypothyroidism"], [("Levothyroxine", "50 mcg", "Every morning")]);
    public static readonly Medical Anxious = new("None", [], ["Dental anxiety"], [("Sertraline", "50 mg", "Once a day")], "A bad experience as a child. Agreed on a stop signal and short visits.");
    public static readonly Medical Reflux = new("None", [], ["Acid reflux"], [("Omeprazole", "20 mg", "Before breakfast")]);
}

/// <summary>Names that sound like Cairo and belong to nobody in particular.</summary>
public sealed class Names(Random r)
{
    private static readonly string[] Men = ["Ahmed", "Mahmoud", "Karim", "Hassan", "Khaled", "Tamer", "Amr", "Walid", "Hossam", "Ibrahim", "Samir", "Ashraf", "Ramy", "Fady", "Mina", "Marwan", "Seif", "Ziad", "Adham", "Hamza", "Eslam", "Bassem", "Wael", "Sameh", "Essam", "Magdy", "Medhat", "Salah", "Yehia", "Nader", "Peter", "Hesham", "Sherif", "Moataz", "Haitham", "Emad", "Shady", "Tarek"];
    private static readonly string[] Women = ["Mariam", "Nour", "Salma", "Fatma", "Aya", "Yasmin", "Dina", "Heba", "Rania", "Nada", "Laila", "Amira", "Doaa", "Eman", "Ghada", "Hoda", "Lamia", "Nermin", "Noha", "Radwa", "Rasha", "Reem", "Sahar", "Samia", "Shaimaa", "Sherine", "Soha", "Wafaa", "Yara", "Mai", "Menna", "Basma", "Dalia", "Esraa", "Marina", "Christine", "Inas", "Riham"];
    private static readonly string[] Boys = ["Yassin", "Malek", "Hamza", "Adam", "Omar", "Ziad", "Younes", "Taym", "Seif", "Eyad", "Kareem", "Zein", "Mazen", "Fares"];
    private static readonly string[] Girls = ["Jana", "Malak", "Talia", "Lina", "Hana", "Farida", "Kenzy", "Karma", "Layan", "Judy", "Habiba", "Zeina", "Sila", "Celine"];
    private static readonly string[] OldMen = ["Fathy", "Hamdy", "Ezzat", "Shokry", "Saad", "Abdelaziz", "Mounir", "Naeem", "Kamal", "Lotfy", "Farouk", "Samy"];
    private static readonly string[] OldWomen = ["Fawzia", "Nefisa", "Karima", "Naima", "Zeinab", "Samiha", "Aziza", "Nagwa", "Ragaa", "Soad", "Awatef", "Magda"];
    private static readonly string[] Families = ["Mansour", "Soliman", "Fahmy", "Ramadan", "Gaber", "Saleh", "Younis", "Helmy", "Kamel", "Nassar", "Osman", "Rashad", "Selim", "Tawfik", "Badawy", "Darwish", "Ghanem", "Ismail", "Khalil", "Maher", "Naguib", "Radwan", "Sabry", "Shaheen", "Taher", "Ashour", "Barakat", "Hegazy", "Morsy", "Shehata", "Sobhy", "Tolba", "Guirguis", "Hanna", "Azzam", "Khattab", "Mekawy", "Nabih", "Qandil", "Eid"];
    private readonly HashSet<string> _taken = [];
    private int _phone = 100;

    private string Any(string[] list) => list[r.Next(list.Length)];

    /// <summary>A first name, the father's first name and the family name, as on an identity card.</summary>
    public (string Full, string Father, string Family) New(bool female, int age, string? father = null, string? family = null)
    {
        while (true)
        {
            var first = Any(age < 15 ? (female ? Girls : Boys) : age >= 62 ? (female ? OldWomen : OldMen) : female ? Women : Men);
            var (f, l) = (father ?? Any(age >= 50 ? OldMen : Men), family ?? Any(Families));
            if (first != f && _taken.Add($"{first} {f} {l}")) return ($"{first} {f} {l}", f, l);
        }
    }

    public string Parent(bool mother, string father, string family)
    {
        while (true)
        {
            var name = mother ? $"{Any(Women)} {Any(Men)} {Any(Families)}" : $"{father} {Any(OldMen)} {family}";
            if (_taken.Add(name)) return name;
        }
    }

    public string Phone() => $"{new[] { "010", "011", "012", "015" }[_phone % 4]}0000{++_phone:0000}";
    public static string Mail(string name) => $"{name.ToLowerInvariant().Replace(" ", ".")}@example.test";
}
