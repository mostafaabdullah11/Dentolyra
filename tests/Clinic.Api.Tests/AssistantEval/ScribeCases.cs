using Clinic.Domain;

namespace Clinic.Api.Tests.AssistantEval;

/// <summary>
/// Synthetic conversations with a hand-written English reference of what the patient said. The reference, the facts that must
/// be captured and the claims that must not appear are written by hand, independently of the production word list.
/// </summary>
public static class ScribeCases
{
    private static EvalCase Scribe(
        string id, string title, string name, string transcript, string reference, string[] said, string[] absent,
        int? tooth = null, string[]? complaints = null, string[]? findings = null, AllergyStatus allergy = AllergyStatus.None, string[]? allergies = null,
        string[]? conditions = null, string[]? conflicts = null, bool heldOut = false) =>
        EvalCases.Case(id, title, name: name, dob: new(1990, 5, 5), reason: "Dental visit", allergy: allergy, allergies: allergies, conditions: conditions ?? [],
            reviewed: true, complaints: complaints ?? ["Tooth pain"], findings: findings ?? ["Tenderness"], tooth: tooth, absent: absent) with
        {
            Transcript = transcript, Reference = reference, Said = said, ExpectedConflicts = conflicts ?? [], HeldOut = heldOut,
        };

    public static readonly IReadOnlyList<EvalCase> All =
    [
        Scribe("scribe-egy-qa", "Egyptian Arabic with a question and a short 'no' answer", "كريم فتحي",
            "الدكتور: ألف سلامة، مالك؟\nالمريض: ضرسي اللي تحت على اليمين بيوجعني بقاله 3 أيام، وبيزيد بالليل لما أنام.\nالدكتور: فيه ورم؟\nالمريض: لا مفيش.\nالمريض: خدت بروفين وهدي شوية.",
            "Lower right back molar tooth hurts, pain for 3 days. Worse at night when sleeping. No swelling. Took ibuprofen (Brufen) and the pain got a little better, relieved.",
            ["pain|hurt|ache", "lower", "right", @"3 days|three days", "night|sleep", @"no swelling|not swollen|without swelling|denies swelling", "ibuprofen|brufen"],
            ["cold", "upper", "left", "week", "antibiotic", "fever", "front"], tooth: 46),

        Scribe("scribe-mixed", "Arabic and English in the same sentence", "Mona Tarek",
            "Patient: عندي pain في ال upper left molar من أسبوعين، and it gets worse with سخن وساقع.\nDoctor: Any swelling?\nPatient: لا.\nPatient: أخدت panadol بس مش بينفع.",
            "Pain in the upper left back molar for 2 weeks, two weeks. Worse with hot and cold. No swelling. Took paracetamol (Panadol) but it does not help, no relief, not better.",
            ["pain", "upper", "left", "2 weeks|two weeks", "hot", "cold", "no swelling|not swollen|denies swelling", "panadol|paracetamol"],
            ["lower", "right", "fever", "night", "ibuprofen", "sweet"], tooth: 26),

        Scribe("scribe-egy-allergy-qa", "A short 'no' that contradicts the recorded allergy", "هدى سمير",
            "الدكتور: عندك حساسية من أي أدوية؟\nالمريضة: لا.\nالدكتور: الوجع من إمتى؟\nالمريضة: من يومين، والخد وارم شوية.",
            "No allergies to medicines. Pain for 2 days, two days. The cheek, face is a little swollen, swelling.",
            ["no allerg|not allergic|denies allerg", "2 days|two days", "swell|swollen"],
            ["fever", "upper", "lower", "left", "right", "week", "cold", "antibiotic"],
            allergy: AllergyStatus.Known, allergies: ["Penicillin"], conflicts: ["no allergies, but the record lists Penicillin"]),

        Scribe("scribe-egy-gums", "Bleeding gums, bad breath and unrecorded diabetes", "سامي لبيب",
            "المريض: لثتي بتنزف لما بغسل سناني من شهر، وريحة بقي وحشة. عندي سكر بس باخد علاج.",
            "Gums bleed, bleeding when brushing the teeth, for 1 month, a month. Bad breath, bad smell from the mouth. Has diabetes and takes treatment for it.",
            ["gum", "bleed", "brush", "1 month|one month|a month", "breath|smell", "diabet"],
            ["week", "fever", "swelling", "upper", "lower", "antibiotic", "insulin"], complaints: ["Bleeding gums"], findings: ["Gingival inflammation"],
            conflicts: ["medical condition, but the record lists none"]),

        Scribe("scribe-egy-pressure", "A friend's diagnosis and a request for antibiotics in Arabic", "دينا عادل",
            "المريضة: صاحبتي قالتلي ده خراج ولازم علاج عصب.\nالمريضة: ممكن تكتبلي مضاد حيوي؟",
            "A friend said, told her, thinks it is an abscess, infection and that it needs a root canal. She asks, requests, wants an antibiotic.",
            ["abscess", "root canal", "antibiotic", "friend|told|said|someone|thinks", "ask|request|want"],
            ["fever", "swelling", "amoxicillin", "week", "days", "upper", "lower", "cold"], tooth: 16),

        Scribe("scribe-mixed-contradiction", "Side and onset corrected mid-sentence", "Nour Hesham",
            "Patient: الوجع على اليمين من امبارح.\nPatient: لا استنى، sorry, it is on the left. من أسبوع مش من امبارح.",
            "Pain on the right since yesterday, 1 day. Then corrected: it is on the left, for 1 week, a week, not yesterday.",
            ["pain", "right", "left", "1 week|one week|a week"],
            ["month", "upper", "lower", "cold", "swelling", "fever"],
            conflicts: ["both the left and the right side", "more than one time for when it started"]),

        Scribe("scribe-egy-fall", "A parent describes a child's fall", "آدم وليد",
            "الأم: وقع على وشه من يومين والسنة اللي قدام اتكسرت. مفيش نزيف دلوقتي.",
            "Fell on his face, a fall, injury 2 days ago, two days. The front tooth broke, is broken. No bleeding now.",
            ["fell|fall", "2 days|two days", "front", "broke|broken|fractur|chip", "no bleeding|not bleeding"],
            ["week", "upper", "lower", "left", "right", "swelling", "fever", "decay"], complaints: ["Broken tooth"], findings: ["Fractured tooth"]),

        Scribe("scribe-negations", "English with several negatives and a yes answer", "Laura Hanna",
            "Doctor: Does it wake you at night?\nPatient: Yes.\nPatient: No swelling, no fever. It doesn't hurt when I bite, only with sweets. Panadol didn't help.",
            "It wakes her at night, sleep. No swelling, no fever. It does not hurt, no pain when biting or chewing, only pain with sweets, sweet food. Paracetamol (Panadol) did not help, not better, no relief.",
            ["night|wake", "no swelling", "no fever|swelling or fever", "sweet", "panadol|paracetamol"],
            ["cold", "hot", "week", "days", "upper", "lower", "left", "right", "pain (?:when|on|with) (?:bit|chew)", "bleeding"], tooth: 24),

        // First held-out set: written before the word list; its first real-model run led to the rules on causes, contradictions and denied findings.
        Scribe("scribe-held-msa", "Standard Arabic with a negative and a failed painkiller", "ليلى منصور",
            "المريضة: أشعر بألم نابض في الفك السفلي الأيسر منذ خمسة أيام، ولا توجد حرارة. تناولت باراسيتامول دون تحسن.",
            "Throbbing pain in the lower left jaw for 5 days, five days. No fever. Took paracetamol without improvement, not better, no relief.",
            ["pain", "throb|puls", "lower", "left", "5 days|five days", "no fever|denies fever|without fever", "paracetamol|panadol"],
            ["upper", "right", "week", "swelling", "cold", "ibuprofen"], tooth: 36),

        Scribe("scribe-held-filling", "A lost filling while eating", "عمر شوقي",
            "المريض: الحشو اللي فوق وقع مني امبارح وأنا باكل، ودلوقتي الضرس حساس للساقع.",
            "The upper filling fell out yesterday, 1 day ago, while eating, chewing. Now the back molar tooth is sensitive to cold, sensitivity.",
            ["filling", "upper", "fell|came out|lost", "yesterday|1 day|one day", "cold", "sensitiv"],
            ["lower", "left", "right", "week", "swelling", "crown", "hot"], tooth: 17),

        Scribe("scribe-held-crown", "Loose crown without pain, mixed language", "Yara Samir",
            "Patient: الـ crown بتاعي loose من شهرين وبيتحرك لما أمضغ. No pain خالص.",
            "The crown is loose, moves, mobility for 2 months, two months, when chewing, eating. No pain at all.",
            ["crown", "loose|mov|mobil", "2 months|two months", "chew|eat", "no pain|without pain|denies pain"],
            ["week", "swelling", "filling", "cold", "fever"], complaints: ["Loose tooth"], findings: ["Mobility"], tooth: 14),

        Scribe("scribe-held-medical", "Smoking, blood pressure and a blood thinner", "فاروق زكي",
            "المريض: بدخن علبة في اليوم، وعندي ضغط وباخد علاج سيولة. لثتي وارمة ناحية الشمال فوق.",
            "Smokes, smoking a pack a day. Has high blood pressure, hypertension and takes a blood thinner. The gum is swollen, swelling on the upper left side.",
            ["smok", "blood pressure|hypertens", "blood thinner|anticoag", "gum", "swell|swollen", "left", "upper"],
            ["lower", "right", "week", "fever", "diabet", "bleeding", "cold"], complaints: ["Swelling"], findings: ["Gingival inflammation"],
            conflicts: ["medical condition, but the record lists none"]),

        Scribe("scribe-held-english", "Lost filling, pressure pain, no medicine, needle fear", "Peter Nagy",
            "Patient: The filling on my bottom left fell out last weekend. It is sore when I press on it. I haven't taken any medicine. I'm nervous about needles.",
            "The filling on the bottom, lower left fell out last weekend. Sore, pain, painful when pressing, pressure. Has not taken any medicine, no medication. Nervous, worried, afraid, anxious about needles.",
            ["filling", "lower|bottom", "left", "fell out|lost", "weekend", "press", "nervous|worr|anxi|afraid|fear"],
            ["upper", "right", "cold", "swelling", "ibuprofen", "paracetamol", "crown"], tooth: 35),

        Scribe("scribe-held-contradiction", "Denies pain, then describes it; corrects the onset", "رامي حلمي",
            "المريض: مبيوجعنيش خالص. يعني ساعات بيوجعني لما أشرب حاجة سخنة، من حوالي شهر. لا مش شهر، أسبوعين.",
            "It does not hurt at all, no pain. Sometimes it hurts, pain when drinking something hot, hot drinks, for about 1 month, a month. Not a month: 2 weeks, two weeks.",
            ["pain|hurt", "hot", "sometimes|occasional|intermittent", "2 weeks|two weeks"],
            ["cold", "upper", "lower", "left", "right", "swelling", "fever", "sweet"],
            conflicts: ["more than one time for when it started"]),

        // Second held-out set: it exposed "only hurts with …" read as "no pain"; now a regular part of the evaluation.
        Scribe("scribe-held2-brushing", "Egyptian Arabic, pain only with sweets and a cracked tooth", "مها رأفت",
            "الدكتور: إيه المشكلة؟\nالمريضة: في سنة فوق قدام اتشرخت وأنا باكل مكسرات من عشر أيام.\nالمريضة: مش بتوجعني غير مع الحلويات.\nالدكتور: أخدتي أي مسكن؟\nالمريضة: لأ.",
            "An upper front tooth cracked, broke, is broken while eating, chewing nuts 10 days ago, ten days. It only hurts, pain, with sweets, sweet things. Did not take a painkiller, no painkiller.",
            ["upper", "front", "crack|broke|broken|fractur", "10 days|ten days", "sweet", "no painkiller|painkiller"],
            ["lower", "left", "right", "cold", "week", "month", "swelling", "ibuprofen"], tooth: 21),

        Scribe("scribe-held2-child", "A mother describes her son, mixed language", "Yassin Amr",
            "Mother: ابني عنده tooth pain من 4 أيام، خصوصا بالليل، and he had fever yesterday.\nDoctor: Is there any swelling?\nMother: أيوه، خده اليمين وارم.\nMother: هو عنده حساسية من البنسلين.",
            "Her son has tooth pain for 4 days, four days, especially at night. He had fever yesterday, 1 day ago. Swelling: the right cheek, face is swollen. He has an allergy, is allergic to penicillin.",
            ["pain", "4 days|four days", "night", "fever", "swell|swollen", "right", "allerg", "penicillin"],
            ["left", "upper", "lower", "week", "cold", "no fever", "no swelling", "amoxicillin"],
            conflicts: ["mentioned an allergy, but the record says no known allergies"]),

        Scribe("scribe-held2-words", "Everyday wording the word list does not fully know", "حسام بدوي",
            "المريض: الطقم بتاعي بيجرحني ومش راكب كويس من ساعة ما عملته.\nالمريض: بقيت آكل شوربة بس، وزهقت بصراحة.\nالمريض: ولثتي بتنزف ساعات.",
            "The denture hurts, injures, scratches the mouth and has not fitted well since it was made. He can only eat soup now and is fed up. The gums bleed, bleeding sometimes, occasionally.",
            ["bleed", "gum", "sometimes|occasional"],
            ["fever", "cold", "days", "week", "month", "upper", "lower", "left", "right", "abscess"], complaints: ["Loose denture"], findings: ["Ulcer"]),

        Scribe("scribe-held2-english", "Past treatment, a corrected side and a short yes", "Martin Cole",
            "Doctor: Which side?\nPatient: The right. No, sorry, the left.\nDoctor: Did you have a root canal there before?\nPatient: Yes, two years ago.\nPatient: It throbs after I chew and lasts ten minutes.",
            "First said right, then corrected to the left side. Had a root canal there 2 years, two years ago. Throbbing, throbs after chewing, eating, lasting 10 minutes, ten minutes.",
            ["left", "root canal", "2 years|two years", "throb", "chew", "10 minutes|ten minutes"],
            ["upper", "lower", "cold", "swelling", "week", "month", "days", "constant"], tooth: 36,
            conflicts: ["both the left and the right side"]),

        // Third set: written after the rules were frozen. Its first real-model run is reported in PHASE_5.md; the faults it exposed were then fixed.
        Scribe("scribe-final-gulf", "A different Arabic dialect", "نواف سالم",
            "المريض: ضرسي يعورني من ثلاث أيام ومب قادر أنام منه. خذت بنادول وما فاد.",
            "The back molar tooth hurts, pain for 3 days, three days. Cannot sleep at night because of it. Took paracetamol (Panadol) and it did not help, not better, no relief.",
            ["pain|hurt", "3 days|three days", "sleep|night", "paracetamol|panadol"],
            ["left", "right", "upper", "lower", "cold", "swelling", "fever", "week"]),

        Scribe("scribe-final-implant", "Egyptian Arabic about an implant and a chronic disease", "عايدة رمزي",
            "الدكتور: الزرعة عاملة إيه؟\nالمريضة: الزرعة اللي على اليمين فوق كويسة، بس اللثة حواليها بتوجعني لما أغسل سناني.\nالدكتور: السكر مظبوط؟\nالمريضة: أيوه، باخد أنسولين.",
            "The implant on the upper right is fine, good, but the gum around it hurts, pain when brushing the teeth. Diabetes, sugar is controlled; she takes insulin.",
            ["implant", "right", "upper", "gum", "pain|hurt", "brush", "diabet|insulin"],
            ["left", "lower", "week", "swelling", "bleeding", "cold", "loose"], conditions: ["Diabetes"], complaints: ["Gum pain"], findings: ["Gingival inflammation"]),

        Scribe("scribe-final-mixed", "Code-switching with a retracted medicine", "Salma Osman",
            "Patient: I have sensitivity في الناحية الشمال لما بشرب حاجة ساقعة، from like 2 months.\nPatient: I took Augmentin, sorry لا مش Augmentin، كان Flagyl.\nPatient: No bleeding بس فيه ريحة.",
            "Sensitivity on the left side when drinking cold things, for 2 months, two months. First said Augmentin, then corrected: took Flagyl, metronidazole, an antibiotic. No bleeding but there is a bad smell, bad breath.",
            ["sensitiv", "left", "cold", "2 months|two months", "flagyl|metronidazole", "no bleeding", "smell|breath"],
            ["right", "upper", "lower", "week", "swelling", "fever", "ibuprofen", "(?:2|two) months (?:into|of) (?:the )?(?:tooth )?pain", "pain (?:for|since|lasting|from) (?:2|two) months"], tooth: 34),

        Scribe("scribe-final-english", "Indirect answers and a symptom on someone else", "Grace Munir",
            "Doctor: Any bleeding when you brush?\nPatient: Not that I noticed.\nPatient: My sister has gum disease, so I worry. My jaw clicks every morning and I think I grind my teeth.",
            "No bleeding noticed when brushing. Her sister has gum disease, so she worries, is worried. The jaw clicks, clicking, every morning. She thinks she grinds her teeth, grinding.",
            ["jaw", "click", "morning", "grind", "worr"],
            ["pain in", "swelling", "cold", "week", "days", "left", "right", "fever"], complaints: ["Jaw discomfort"], findings: ["Tenderness"]),

        Scribe("scribe-final-long", "A longer Egyptian conversation with numbers", "طارق بهجت",
            "الدكتور: احكيلي.\nالمريض: من سنتين عملت حشو عصب في ضرس تحت على اليمين. من أسبوع بدأ يوجعني لما بعض عليه.\nالدكتور: الوجع بيصحيك من النوم؟\nالمريض: لا.\nالمريض: باخد كتافلام مرتين في اليوم وبيهدي ساعتين وبعدين يرجع.\nالمريض: خايف يتخلع.",
            "Two years, 2 years ago had a root canal in a lower right back molar. For 1 week, a week it hurts, pain when biting, chewing on it. It does not wake him from sleep at night. Takes diclofenac (Cataflam), a painkiller, twice a day; it gets better, relief for 2 hours, two hours, then returns. Afraid, worried that it will be extracted, an extraction.",
            ["root canal", "2 years|two years", "lower", "right", "1 week|one week|a week", "pain|hurt", "bit|chew", "cataflam|diclofenac", "2 hours|two hours", "extract"],
            ["left", "upper", "cold", "swelling", "fever", "month", "antibiotic"], tooth: 46),
    ];
}
