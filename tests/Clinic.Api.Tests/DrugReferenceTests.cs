using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;

namespace Clinic.Api.Tests;

/// <summary>The drug reference and the medicine–medicine rules (pure data and rules, no database).</summary>
public sealed class DrugReferenceTests
{
    static readonly List<CatalogEntry> Catalog = CatalogDefaults.V1
        .Select(i => new CatalogEntry { Kind = i.Kind, Label = i.Label, RiskFlags = i.Flags ?? [], DrugClass = i.DrugClass, Invasive = i.Invasive }).ToList();

    static List<SafetyAlert> Run(string[] rx, string[]? meds = null, string[]? allergies = null) => ClinicalSafety.Evaluate(new MedicalHistoryEntry
    {
        AllergyStatus = allergies is null ? AllergyStatus.None : AllergyStatus.Known, Allergies = allergies ?? [], Conditions = [],
        Medications = (meds ?? []).Select(m => new MedicationEntry(m, null, null)).ToList(),
    }, Catalog, new SafetyContext([], rx));

    static SafetyAlert Interaction(string rx, string taken) => Assert.Single(Run([rx], [taken]), a => a.Code.StartsWith("interaction:"));

    [Fact]
    public void Every_medicine_has_an_official_label_or_a_known_group_and_every_pair_a_sentence()
    {
        Assert.True(DrugReference.All.Count >= 200);
        Assert.All(DrugReference.All, d =>
        {
            Assert.Equal(d, DrugReference.Match(d.Name));
            if (d.Label is { } label)
            {
                Assert.Matches("^[0-9a-fA-F-]{36}$", label.SetId);
                Assert.NotEmpty(d.Sections);
            }
            else // not on the US market, or a food supplement there
            {
                Assert.NotEmpty(d.Atc);
                Assert.NotEmpty(d.Tags);
                Assert.Empty(d.Sections);
            }
        });
        Assert.InRange(DrugReference.All.Count(d => d.Label is null), 1, 13);
        Assert.True(DrugReference.Interactions.Count > 2500);
        Assert.All(DrugReference.Interactions, i =>
        {
            Assert.NotNull(DrugReference.Find(i.A));
            Assert.NotNull(DrugReference.Find(i.B));
            Assert.All(i.Evidence, e =>
            {
                Assert.InRange(e.Quote.Length, 20, 720);
                Assert.Contains(e.Label, new[] { i.A, i.B });
                Assert.NotNull(DrugReference.Find(e.Label)!.Label);
            });
        });
    }

    /// <summary>One name has labels for many products: the reference must hold the one a dentist prescribes or injects.</summary>
    [Theory]
    [InlineData("metronidazole", "Metronidazole tablets are indicated")] // not the gel
    [InlineData("acyclovir", "Acyclovir capsules are indicated")] // not the cream
    [InlineData("midazolam", "Midazolam injection is indicated")] // not the nasal spray for seizures
    [InlineData("lidocaine-hydrochloride-and-epinephrine", "for dental procedures")]
    [InlineData("articaine-hydrochloride-and-epinephrine", "dental procedures")]
    [InlineData("mepivacaine", "for dental procedures")]
    [InlineData("miconazole", "oropharyngeal candidiasis")]
    [InlineData("nystatin", "oral cavity")]
    [InlineData("chlorhexidine", "gingivitis")]
    public void The_label_is_the_one_of_the_right_product(string id, string words) => Assert.Contains(words, DrugReference.Find(id)!.Sections["uses"]);

    [Theory]
    [InlineData("Augmentin 1 g tablets", "amoxicillin-and-clavulanate")]
    [InlineData("Amoxicillin + clavulanic acid", "amoxicillin-and-clavulanate")]
    [InlineData("Amoxicillin 500 mg", "amoxicillin")]
    [InlineData("PANADOL", "acetaminophen")]
    [InlineData("Marevan 5mg", "warfarin")]
    [InlineData("Lidocaine with adrenaline", "lidocaine-hydrochloride-and-epinephrine")]
    [InlineData("Aspirin (low dose)", "aspirin")]
    [InlineData("Cataflam 50", "diclofenac")]
    [InlineData("Lidocaine 2% with adrenaline 1:80,000", "lidocaine-hydrochloride-and-epinephrine")] // the strength stands inside the name
    [InlineData("Amoxicillin 500 mg + clavulanic acid 125 mg", "amoxicillin-and-clavulanate")]
    [InlineData("وارفارين ٥ مجم", "warfarin")]
    [InlineData("باخد الأسبرين كل يوم", "aspirin")]
    [InlineData("أموكسيسيللين", "amoxicillin")]
    [InlineData("حُبوب مَنع الحَمل", "ethinyl-estradiol-and-levonorgestrel")]
    [InlineData("الليثيوم", "lithium")]
    [InlineData("Lidocaine 2% plain", "lidocaine")]
    [InlineData("Mepecaine-L 2%", "mepivacaine-and-levonordefrin")]
    [InlineData("Unasyn 375 mg", "ampicillin-and-sulbactam")]
    [InlineData("Arcoxia 90", "etoricoxib")]
    [InlineData("أركوكسيا ٩٠", "etoricoxib")]
    [InlineData("Insulin", "insulin-human")]
    [InlineData("Calcium", "calcium")]
    [InlineData("الحديد", "iron")]
    [InlineData("دواء مضاد للحموضة", "antacid")]
    public void A_medicine_is_recognised_by_generic_name_or_brand(string typed, string id) => Assert.Equal(id, DrugReference.Match(typed)?.Id);

    [Theory]
    [InlineData("Herbal tea extract")]
    [InlineData("Vitamin C")]
    [InlineData("")]
    [InlineData(null)]
    [InlineData("Ibuprofenol")] // part of a longer word is not the medicine
    [InlineData("500 mg")]
    [InlineData("شاي أعشاب")]
    [InlineData("بارافين")] // close to "بروفين" is not close enough
    public void An_unknown_name_is_never_guessed(string? typed) => Assert.Null(DrugReference.Match(typed));

    /// <summary>Foreign names have no fixed Arabic spelling: a long vowel more or less is the same name.</summary>
    [Theory]
    [InlineData("بنادول", "acetaminophen")]
    [InlineData("بنادول اكسترا 500", "acetaminophen")]
    [InlineData("عندي حساسية من البنادول", "acetaminophen")]
    [InlineData("بروفن", "ibuprofen")]
    [InlineData("اوجمنتن ١ جم", "amoxicillin-and-clavulanate")]
    [InlineData("كالسيميت", "calcium")]
    [InlineData("فولترين", "diclofenac-sodium")]
    [InlineData("كتافلم", "diclofenac")]
    [InlineData("فلاجل", "metronidazole")]
    [InlineData("كونكر ٥", "bisoprolol")]
    [InlineData("جلوكوفج", "metformin")]
    [InlineData("كلكسان", "enoxaparin")]
    [InlineData("پانادول", "acetaminophen")]
    public void Another_arabic_spelling_is_the_same_medicine(string typed, string id) => Assert.Equal(id, DrugReference.Match(typed)?.Id);

    [Theory]
    [InlineData("نيورل")] // Neuril (diazepam) or Neoral (cyclosporine)
    [InlineData("زيارتك")] // your visit, not Zyrtec
    [InlineData("الإجراء")] // the procedure, not Allegra
    [InlineData("كتفين")] // shoulders, not Ketofan
    [InlineData("سبيركس")] // Spirex, not Ceporex (سيبوركس)
    [InlineData("لاتكس")]
    [InlineData("بندول")]
    [InlineData("Augmantin")] // in Latin letters a name has one spelling
    public void What_is_not_certain_stays_unknown(string typed) => Assert.Null(DrugReference.Match(typed));

    /// <summary>The Arabic texts of the whole interface are thousands of everyday and clinical words: only those that name a medicine may be taken for one.</summary>
    [Fact]
    public void Everyday_arabic_words_are_never_taken_for_a_medicine()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "DentalClinic.slnx"))) dir = dir.Parent;
        var texts = File.ReadAllText(Path.Combine(dir!.FullName, "apps", "web", "src", "i18n", "ar.ts"));
        var words = System.Text.RegularExpressions.Regex.Matches(texts, @"[\u0621-\u0652]{4,}").Select(m => m.Value).Distinct().ToList();
        Assert.True(words.Count > 4000);
        var names = DrugReference.All.SelectMany(d => d.Aliases).Concat(DrugReference.Combinations.SelectMany(c => c.Aliases)).Select(a => $" {DrugReference.Plain(a)} ").ToHashSet();
        Assert.DoesNotContain(words, w => DrugReference.Match(w) is not null && !names.Any(DrugReference.Sentence(w).Contains));
    }

    /// <summary>An unknown name is not checked, but the doctor is asked what it may have meant.</summary>
    [Theory]
    [InlineData("Augmantin 1 g", "amoxicillin-and-clavulanate", "augmentin")]
    [InlineData("Brufin", "ibuprofen", "brufen")]
    [InlineData("Paracetmol", "acetaminophen", null)]
    [InlineData("Glucofage", "metformin", "glucophage")]
    [InlineData("Zithromx", "azithromycin", "zithromax")]
    [InlineData("Marivan 5", "warfarin", "marevan")]
    [InlineData("بندول", "acetaminophen", "بانادول")]
    [InlineData("زيرتاك", "cetirizine", "زيرتيك")]
    public void A_misspelled_name_is_a_question(string typed, string id, string? asWritten)
    {
        Assert.Null(DrugReference.Match(typed));
        var (product, alias) = DrugReference.Similar(typed)[0];
        Assert.Equal((id, asWritten), (product.Drugs[0].Id, alias?.ToLowerInvariant()));
    }

    [Fact]
    public void Two_medicines_that_are_equally_near_are_both_offered()
    {
        Assert.Equal(["cyclosporine", "diazepam"], DrugReference.Similar("نيورل").Select(s => s.Product.Drugs[0].Id).Order(StringComparer.Ordinal));
        Assert.Equal("amoxicillin-and-clavulanate", DrugReference.Similar("augma", typing: true)[0].Product.Drugs[0].Id); // on the way to "augmantin"
        Assert.Empty(DrugReference.Similar("augma"));
    }

    [Theory]
    [InlineData("Herbal tea")]
    [InlineData("Vitamin D")]
    [InlineData("Omega 3")]
    [InlineData("Biotin")]
    [InlineData("Antinal")] // nifuroxazide, not in the reference: near nothing
    [InlineData("أنتينال")]
    [InlineData("Betacor")] // sotalol, not metoprolol
    [InlineData("شاي أعشاب")]
    [InlineData("حبوب الضغط")]
    [InlineData("لا أعرف")]
    [InlineData("500 mg")]
    [InlineData(null)]
    public void A_name_that_is_near_nothing_brings_no_question(string? typed) => Assert.Empty(DrugReference.Similar(typed));

    [Theory]
    [InlineData("brufen", "brufen", 0)]
    [InlineData("brufin", "brufen", 1)]
    [InlineData("bruefn", "brufen", 1)] // two neighbours swapped
    [InlineData("brfen", "brufen", 1)]
    [InlineData("panadol", "brufen", 3)] // more than the limit is limit + 1
    public void The_distance_counts_letters(string a, string b, int letters) => Assert.Equal(letters, DrugSpelling.Distance(a, b, 2));

    [Theory]
    [InlineData("Aspirin and clopidogrel 75 mg", "aspirin,clopidogrel")]
    [InlineData("أسبرين ووارفارين والألبرازولام", "alprazolam,aspirin,warfarin")]
    [InlineData("Augmentin (amoxicillin)", "amoxicillin-and-clavulanate")] // a brand and what is in it: one product
    [InlineData("Voltaren (diclofenac)", "diclofenac-sodium")]
    [InlineData("Paracetamol + codeine", "acetaminophen-and-codeine")]
    [InlineData("بروفين (Ibuprofen)", "ibuprofen")]
    public void Every_medicine_of_a_line_is_recognised_once(string typed, string ids) =>
        Assert.Equal(ids.Split(','), DrugReference.MatchAll(typed).Select(d => d.Id).Order(StringComparer.Ordinal));

    [Fact]
    public void Every_name_leads_to_its_own_medicine()
    {
        Assert.All(DrugReference.All, d => Assert.Contains(d.Aliases, a => a.Any(c => c is >= 'ا' and <= 'ي'))); // also in Arabic letters
        Assert.All(DrugReference.All.SelectMany(d => d.Aliases.Append(d.Name).Append(d.UsName).Select(a => (Name: a, d.Id))), x =>
            Assert.True(DrugReference.Match(x.Name)?.Id == x.Id, $"{x.Name} should be {x.Id}, not {DrugReference.Match(x.Name)?.Id}"));
    }

    static string[] Ids(string text) => [.. DrugReference.MatchAll(text).Select(d => d.Id).Order(StringComparer.Ordinal)];

    [Fact]
    public void A_brand_with_several_medicines_in_it_stands_for_each_of_them()
    {
        Assert.All(DrugReference.Combinations, c =>
        {
            Assert.True(c.Drugs.Length > 1);
            Assert.Contains(c.Aliases, a => a.Any(x => x is >= 'ا' and <= 'ي'));
            Assert.All(c.Aliases.Append(c.Name), name => Assert.Equal(c.Drugs, DrugReference.MatchAll(name)));
        });
        Assert.Equal(["metronidazole", "spiramycin"], Ids("Rodogyl"));
        Assert.Equal(["metronidazole", "spiramycin"], Ids("Rodogyl (Spiramycin + Metronidazole)")); // what the field writes after a choice
        Assert.Equal(["hydrochlorothiazide", "valsartan"], Ids("Codiovan 160/12.5"));
        Assert.Equal(["bisoprolol"], Ids("Concor 5"));
        Assert.Equal(["bisoprolol", "hydrochlorothiazide"], Ids("كونكور بلس"));

        Assert.Contains(Run(["Rodogyl"], ["Marevan 5 mg"]), a => a.Level == "high" && a.Title == "Rodogyl + Marevan 5 mg: INR rises: serious bleeding");
        Assert.Contains(Run(["Flumox 500"], allergies: ["Penicillin"]), a => a.Code.StartsWith("allergy_conflict:") && a.Level == "high");
        Assert.Contains(Run(["Myofen"], ["Brufen 400"]), a => a.Code.StartsWith("duplicate:") && a.Title == "Myofen + Brufen 400: the same medicine twice");
        Assert.Contains(Run(["Myofen"], ["Warfarin and Concor Plus"]), a => a.Level == "high" && a.Title == "Myofen + Warfarin sodium: serious bleeding");
    }

    [Fact]
    public void What_one_tablet_combines_is_not_reported_and_the_same_effect_is_said_once()
    {
        Assert.Empty(DrugInteractions.Among(DrugInteractions.Recognise(["Exforge HCT"])));
        Assert.DoesNotContain(Run(["Tritace Comp"]), a => a.Code.StartsWith("interaction:"));
        // Two parts of the tablet strain the kidney with an NSAID: one prompt, with the sentences of both labels.
        var once = Assert.Single(Run(["Ibuprofen 400 mg"], ["Co-Diovan"]), a => a.Code.StartsWith("interaction:"));
        Assert.Equal(("caution", "Ibuprofen 400 mg + Co-Diovan: kidney strain and higher blood pressure"), (once.Level, once.Title));
        Assert.Contains(once.Quotes!, q => q.Label == "Valsartan");
        Assert.Contains(once.Quotes!, q => q.Label == "Hydrochlorothiazide");
        // The same product on two lines is still the same medicine twice.
        Assert.Single(DrugInteractions.Among(DrugInteractions.Recognise(["Concor Plus", "كونكور بلس"])), x => x.Code.StartsWith("duplicate:"));
    }

    [Fact]
    public void A_medicine_without_a_us_label_is_checked_by_its_group_and_that_is_said()
    {
        var alerts = Run(["Arcoxia 90 mg"], ["Warfarin 5 mg"]);
        Assert.Contains(alerts, a => a.Code.StartsWith("interaction:") && a.Level == "high");
        Assert.Equal(["Arcoxia 90 mg"], Assert.Single(alerts, a => a.Code == "checked_by_group").Sources);
        Assert.DoesNotContain(alerts, a => a.Code == "prescription_unchecked");
        Assert.Contains(Run(["Metronidazole 500 mg"], ["Sintrom 4 mg"]), a => a.Code.StartsWith("interaction:") && a.Level == "high");
        Assert.Contains(Run(["Arcoxia 90 mg"], ["Sintrom 4 mg"]), a => a.Code.StartsWith("interaction:") && a.Level == "high"); // neither has a label
        Assert.Contains(Run(["Xefo 8 mg", "Cataflam 50"]), a => a.Code.StartsWith("duplicate:") && a.Level == "high");
        Assert.DoesNotContain(Run([], ["Diamicron MR 60"]), a => a.Code == "checked_by_group"); // nothing prescribed, nothing compared
    }

    [Fact]
    public void Two_local_anaesthetics_count_together()
    {
        var two = Assert.Single(Run(["Septanest", "Lidocaine with adrenaline"]), a => a.Code.StartsWith("interaction:") || a.Code.StartsWith("duplicate:"));
        Assert.Equal(("caution", "Septanest + Lidocaine with adrenaline: toxic effects add up"), (two.Level, two.Title));
        Assert.NotEmpty(two.Quotes!);
        Assert.Empty(DrugInteractions.Among(DrugInteractions.Recognise(["Septanest", "Articaine with adrenaline"]))); // a second cartridge
        Assert.Contains("vasoconstrictor", Interaction("Mepecaine-L", "Inderal 40").Detail);
        Assert.DoesNotContain(Run(["Scandonest 3%"], ["Inderal 40"]), a => a.Title.Contains("blood pressure")); // the plain one
    }

    [Fact]
    public void Two_medicines_written_in_one_line_are_both_checked()
    {
        var alerts = Run(["Ibuprofen 400 mg"], ["Metformin and warfarin"]);
        Assert.Contains(alerts, a => a.Level == "high" && a.Title == "Ibuprofen 400 mg + Warfarin sodium: serious bleeding");
        Assert.Contains(alerts, a => a.Code == "bleeding_risk");
        Assert.Contains(Run(["Ibuprofen and diclofenac"]), a => a.Code.StartsWith("duplicate:") && a.Level == "high");
        Assert.Contains(Run(["Brufen 400 and Augmentin 1 g"], allergies: ["Penicillin"]), a => a.Code.StartsWith("allergy_conflict:"));
    }

    [Theory]
    [InlineData("Augmentin 1 g", "حساسية من البنسلين")]
    [InlineData("Augmentin 1 g", "Pencillin")]
    [InlineData("Cataflam 50", "الأسبرين")]
    [InlineData("Lidocaine 2% with adrenaline 1:80,000", "البنج")]
    [InlineData("Emox 500", "أوجمنتين")]
    [InlineData("Unasyn 375 mg", "Cloxacillin")] // not in the reference, known by its ending
    [InlineData("Keflex 500", "Rocephin")]
    [InlineData("Keflex 500", "سيفاكلور")]
    [InlineData("Lidocaine 2% with adrenaline 1:80,000", "Sulphites")] // the cartridge contains one
    [InlineData("Mepecaine-L", "الأدرينالين")]
    [InlineData("Septanest", "Lidocaine")]
    [InlineData("Septrin DS", "Sulfa")]
    [InlineData("Septrin DS", "حساسية من السلفا")]
    [InlineData("Celebrex 200", "Sulfa drugs")] // its label says so, although it is a painkiller
    public void An_allergy_in_the_patients_own_words_counts(string rx, string allergy) =>
        Assert.Contains(Run([rx], allergies: [allergy]), a => a.Code.StartsWith("allergy_conflict:") && a.Level == "high" && a.Sources.Contains(allergy));

    [Fact]
    public void An_allergy_that_could_not_be_compared_is_named()
    {
        Assert.Equal(["Peanuts"], Assert.Single(Run(["Ibuprofen"], allergies: ["Peanuts", "Latex", "Penicillin"]), a => a.Code == "allergies_unchecked").Sources);
        Assert.DoesNotContain(Run(["Mepivacaine"], allergies: ["البنجر"]), a => a.Code.StartsWith("allergy_conflict:")); // beetroot, not "بنج"
        Assert.DoesNotContain(Run([], allergies: ["Peanuts"]), a => a.Code == "allergies_unchecked"); // nothing prescribed, nothing to compare
        Assert.Equal(["السيفود"], Assert.Single(Run(["Keflex 500"], allergies: ["السيفود"]), a => a.Code.StartsWith("allerg")).Sources); // seafood, not a "سيف…" antibiotic
    }

    [Theory]
    [InlineData("Septrin DS", "Sulphites")]
    [InlineData("Septrin DS", "Ferrous sulfate")]
    [InlineData("Scandonest 3%", "Sulphites")] // nothing to preserve in the plain one
    [InlineData("Brufen 400", "Sulfa")]
    [InlineData("Tramal 50", "Morphine sulphate and sulfa")]
    public void A_similar_word_is_not_the_same_allergy(string rx, string allergy) =>
        Assert.Equal(rx.StartsWith("Tramal"), Run([rx], allergies: [allergy]).Any(a => a.Code.StartsWith("allergy_conflict:")));

    [Fact]
    public void The_clinics_own_medicine_list_is_covered() =>
        Assert.All(Catalog.Where(c => c.Kind == CatalogKind.Medication), c => Assert.True(DrugReference.Match(c.Label) is not null, c.Label));

    [Fact]
    public void Search_finds_by_beginning_first_and_says_which_brand_matched()
    {
        var hits = DrugReference.Search("aug").ToList();
        Assert.Equal(("amoxicillin-and-clavulanate", "augmentin"), (hits[0].Product.Drugs[0].Id, hits[0].Alias));
        Assert.Equal("ibuprofen", DrugReference.Search("ibu").First().Product.Drugs[0].Id);
        Assert.Equal("ibuprofen", DrugReference.Search("Brufen 400").First().Product.Drugs[0].Id);
        Assert.Equal(("ibuprofen", "بروفين"), DrugReference.Search("بروف").Select(h => (h.Product.Drugs[0].Id, h.Alias)).First());
        Assert.Equal(("Rodogyl", (string?)null), DrugReference.Search("rodo").Select(h => (h.Product.Name, h.Alias)).First());
        Assert.Equal(("Rodogyl", "رودوجيل"), DrugReference.Search("رودو").Select(h => (h.Product.Name, h.Alias)).First());
        Assert.Empty(DrugReference.Search("zzzz"));
        // What a check understands is found by the search too, not asked about.
        Assert.Equal([("acetaminophen", "بانادول")], DrugReference.Search("بنادول").Select(h => (h.Product.Drugs[0].Id, h.Alias)));
        Assert.Equal([("ibuprofen", "brufen")], DrugReference.Search("Brufen 400 tablets").Select(h => (h.Product.Drugs[0].Id, h.Alias)));
        Assert.Equal([("aspirin", null), ("warfarin", null)], DrugReference.Search("aspirin and warfarin").Select(h => (h.Product.Drugs[0].Id, h.Alias)).Order());
        Assert.Empty(DrugReference.Search("  "));
    }

    [Fact]
    public void Every_dental_rule_is_supported_by_a_label_or_by_the_french_guide()
    {
        Assert.All(DrugInteractions.Rules.Where(r => r.Guide is not null), r =>
        {
            Assert.InRange(r.Guide!.Page, 1, 264); // the pages of its PDF
            Assert.InRange(r.Guide.Says.Length, 40, 320);
        });
        foreach (var r in DrugInteractions.Rules)
        {
            var a = DrugReference.All.Where(d => r.A.Any(d.Is)).ToList();
            var b = DrugReference.All.Where(d => r.B.Any(d.Is)).ToList();
            Assert.NotEmpty(a);
            Assert.NotEmpty(b);
            Assert.True(r.Guide is not null || a.SelectMany(x => b.Select(y => DrugReference.Between(x.Id, y.Id))).Any(i => i is not null), $"{string.Join('/', r.A)} × {string.Join('/', r.B)} has no source");
        }
    }

    /// <summary>A second official source, read independently of the labels: what it rules out or advises against must be said here too.</summary>
    [Fact]
    public void Nothing_that_the_french_guide_advises_against_goes_unsaid()
    {
        var pairs = FrenchGuide.AdvisedAgainst.ToList();
        Assert.Equal(186, pairs.Count);
        var quieter = pairs.Where(p =>
        {
            var (a, b) = (DrugReference.Find(p.A)!, DrugReference.Find(p.B)!);
            return DrugInteractions.Between(a, a.Name, b, b.Name)?.Level is not ("high" or "caution");
        }).ToList();
        // The guide speaks of long treatment here; a short course is only mentioned.
        Assert.All(quieter, p => Assert.True(DrugReference.Find(p.B)!.Is("corticosteroid") || DrugReference.Find(p.A)!.Is("corticosteroid"), $"{p.A} + {p.B}"));
        Assert.Equal(8, quieter.Count);
        Assert.All(quieter, p => Assert.Equal("More cortisone effect when both are taken for long", DrugInteractions.Between(DrugReference.Find(p.A)!, "A", DrugReference.Find(p.B)!, "B")!.Effect));
    }

    /// <summary>What dentists write every day must not raise prompts, or nobody reads the ones that matter.</summary>
    [Theory]
    [InlineData("Augmentin 1 g", "Flagyl 500")]
    [InlineData("Augmentin 1 g", "Brufen 400")]
    [InlineData("Augmentin 1 g", "Panadol 500 mg")]
    [InlineData("Amoxicillin 500 mg", "Cataflam 50")]
    [InlineData("Flagyl 500", "Brufen 400")]
    [InlineData("Dalacin C 300", "Brufen 400")]
    [InlineData("Dalacin C 300", "Panadol")]
    [InlineData("Zithromax 500", "Brufen 400")]
    [InlineData("Rodogyl", "Cataflam 50")]
    [InlineData("Brufen 400", "Panadol 500 mg")]
    [InlineData("Septanest", "Augmentin 1 g")]
    [InlineData("Mycostatin", "Marevan 5 mg")]
    [InlineData("Augmentin 1 g", "Concor 5 mg")]
    [InlineData("Panadol 500 mg", "Zestril 10 mg")]
    public void Everyday_prescriptions_raise_no_warning(string one, string other) =>
        Assert.DoesNotContain(Run([one, other]).Concat(Run([one], [other])), a => a.Level is "high" or "caution" && (a.Code.StartsWith("interaction:") || a.Code.StartsWith("duplicate:")));

    [Theory]
    [InlineData("Ibuprofen 400 mg", "Warfarin 3 mg", "high")]
    [InlineData("Brufen 400", "Eliquis 5 mg", "high")]
    [InlineData("Metronidazole 500 mg", "Marevan", "high")]
    [InlineData("Daktarin oral gel", "Warfarin", "high")]
    [InlineData("Klacid 500", "Zocor 20 mg", "high")]
    [InlineData("Ibuprofen 400 mg", "Plavix 75", "caution")]
    [InlineData("Ibuprofen 400 mg", "Zestril 10 mg", "caution")]
    [InlineData("Lidocaine with adrenaline", "Inderal 40", "caution")]
    [InlineData("Paracetamol 500 mg", "Warfarin", "info")]
    [InlineData("Amoxicillin 500 mg", "Methotrexate 2.5 mg", "caution")]
    [InlineData("Klacid 500", "Viagra", "caution")]
    [InlineData("Klacid 500", "Cafergot", "high")]
    [InlineData("Viagra", "Angised", "high")]
    [InlineData("Ciprofloxacin 500 mg", "Sirdalud", "high")]
    [InlineData("Flagyl 500", "Sintrom", "high")]
    [InlineData("Septrin DS", "Marevan", "high")]
    [InlineData("Dalacin C 300", "Marevan", "caution")]
    [InlineData("Flumox 500", "Panadol", "caution")] // flucloxacillin with paracetamol
    [InlineData("Daktarin oral gel", "Diamicron MR 60", "high")]
    [InlineData("Diflucan 150", "Amaryl 2 mg", "caution")]
    [InlineData("Klacid 500", "Colmediten", "high")] // familial Mediterranean fever
    [InlineData("Zithromax 500", "Colchicine", "caution")]
    [InlineData("Klacid 500", "Prograf", "high")]
    [InlineData("Dalacin C 300", "Prograf", "caution")]
    [InlineData("Brufen 400", "Neoral", "caution")]
    [InlineData("Klacid 500", "Seroquel 200", "high")]
    [InlineData("Klacid 500", "Eliquis 5 mg", "caution")]
    [InlineData("Klacid 500", "Norvasc 5", "caution")]
    [InlineData("Zithromax 500", "Lanoxin", "caution")]
    [InlineData("Zithromax 500", "Cipralex 10", "caution")]
    [InlineData("Rodogyl", "Cipralex 10", "high")]
    [InlineData("Rodogyl", "Sinemet", "caution")]
    [InlineData("Vibramycin 100", "Calcimate 500", "caution")]
    [InlineData("Vibramycin 100", "Feroglobin", "caution")]
    [InlineData("Vibramycin 100", "أوكتوزنك", "caution")]
    [InlineData("Ciprofar 500", "Epicogel", "caution")]
    [InlineData("Dormicum", "Xanax 0.5", "caution")]
    [InlineData("Dormicum", "Rimactane", "caution")]
    [InlineData("Dexamethasone 8 mg", "Amaryl 2 mg", "caution")]
    [InlineData("Dexamethasone 8 mg", "Tavanic 500", "caution")]
    [InlineData("Septanest", "Efexor 75", "caution")]
    [InlineData("Klacid 500", "Hostacortin", "info")]
    public void Dental_combinations_have_their_level_and_show_their_source(string rx, string taken, string level)
    {
        var a = Interaction(rx, taken);
        Assert.Equal(level, a.Level);
        Assert.Equal([rx, taken], a.Sources);
        Assert.NotEmpty(a.Quotes!);
        Assert.All(a.Quotes!, q => Assert.StartsWith(q.Label is null ? "https://ansm.sante.fr/" : "https://dailymed.nlm.nih.gov/", q.Url));
    }

    [Fact]
    public void Two_medicines_of_one_group_are_reported_but_two_that_belong_together_are_not()
    {
        var twice = Assert.Single(Run(["Zithromax 500", "Rodogyl"]), a => a.Code.StartsWith("duplicate:"));
        Assert.Equal(("caution", "Zithromax 500 + Rodogyl: two medicines of the same group"), (twice.Level, twice.Title));
        Assert.Contains(Run(["Keflex 500"], ["Velosef"]), a => a.Code.StartsWith("duplicate:"));
        Assert.Contains(Run(["Tramal 50"], ["Solpadeine"]), a => a.Code.StartsWith("duplicate:") && a.Level == "caution");
        Assert.DoesNotContain(Run(["Flumox 500"]), a => a.Code.StartsWith("duplicate:")); // two penicillins in one capsule
        // Neither the calming medicine of the patient nor the new one has a label in common: still not silent.
        Assert.Equal("caution", Interaction("Dormicum", "Calmepam 3").Level);
    }

    [Fact]
    public void The_order_of_the_two_medicines_does_not_matter()
    {
        var (nsaid, warfarin) = (DrugReference.Find("ibuprofen")!, DrugReference.Find("warfarin")!);
        var (x, y) = (DrugInteractions.Between(nsaid, "A", warfarin, "B")!, DrugInteractions.Between(warfarin, "B", nsaid, "A")!);
        Assert.Equal((x.Code, x.Level), (y.Code, y.Level));
    }

    [Fact]
    public void The_same_medicine_or_two_nsaids_are_reported()
    {
        Assert.Contains(Run(["Panadol 500 mg"], ["Solpadeine"]), a => a.Code.StartsWith("duplicate:") && a.Level == "caution");
        Assert.Contains(Run(["Brufen 400", "Cataflam 50"]), a => a.Code.StartsWith("duplicate:") && a.Level == "high");
        Assert.Contains(Run(["Augmentin 1 g", "Amoxicillin 500 mg"]), a => a.Code.StartsWith("duplicate:"));
        // Low-dose aspirin protects the heart: it is judged as an antiplatelet, not as a second painkiller.
        Assert.Contains(Run(["Brufen 400"], ["Aspirin (low dose)"]), a => a.Code == "interaction:aspirin+ibuprofen" && a.Level == "caution");
    }

    [Fact]
    public void The_advice_never_reads_as_stopping_the_aspirin_of_a_heart_patient()
    {
        Assert.EndsWith("Aspirin taken for the heart is never stopped without the patient's doctor.", Interaction("Ibuprofen 400 mg", "Aspirin (low dose)").Detail);
        var both = DrugInteractions.Among(DrugInteractions.Recognise(["Warfarin and aspirin"]));
        Assert.Equal(("high", true), (Assert.Single(both).Level, both[0].Detail.Contains("never stopped")));
        Assert.DoesNotContain("spirin", Interaction("Ibuprofen 400 mg", "Warfarin").Detail);
    }

    [Fact]
    public void Medicines_the_patient_already_takes_together_do_not_disturb_the_visit() =>
        Assert.DoesNotContain(Run(["Nystatin"], ["Warfarin", "Amiodarone", "Simvastatin"]), a => a.Code.StartsWith("interaction:"));

    [Fact]
    public void A_brand_is_checked_against_the_allergy_and_a_cephalosporin_against_penicillin()
    {
        Assert.Contains(Run(["Augmentin 1 g"], allergies: ["Penicillin"]), a => a.Code.StartsWith("allergy_conflict:") && a.Level == "high");
        Assert.Contains(Run(["Emox 500"], allergies: ["Augmentin"]), a => a.Code.StartsWith("allergy_conflict:"));
        Assert.Contains(Run(["Cataflam"], allergies: ["Aspirin"]), a => a.Code.StartsWith("allergy_conflict:"));
        var cross = Assert.Single(Run(["Keflex 500"], allergies: ["Penicillin"]), a => a.Code.StartsWith("allergy_cross:"));
        Assert.Equal("caution", cross.Level);
        Assert.Contains(Run(["Cefotrix 1 g"], allergies: ["Emox"]), a => a.Code.StartsWith("allergy_cross:"));
        Assert.Equal("caution", Assert.Single(Run(["Augmentin 1 g"], allergies: ["Velosef"]), a => a.Code.StartsWith("allergy")).Level); // the other way round
        Assert.DoesNotContain(Run(["Dalacin C 300"], allergies: ["Penicillin"]), a => a.Code.StartsWith("allergy"));
    }

    [Fact]
    public void A_medicine_outside_the_clinics_list_still_carries_its_risk()
    {
        Assert.Contains(Run([], ["Pradaxa 150"]), a => a.Code == "bleeding_risk");
        Assert.Contains(Run([], ["Aclasta"]), a => a.Code == "mronj_risk");
        Assert.DoesNotContain(Run([], ["Pradaxa 150"]), a => a.Code == "medications_unchecked");
    }
}
