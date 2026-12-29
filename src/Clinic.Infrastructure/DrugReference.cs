using System.Collections.Frozen;
using System.Globalization;
using System.Text;
using System.Text.Json;

namespace Clinic.Infrastructure;

/// <summary>
/// The clinic's drug reference: official US product labels (openFDA, public domain) with RxNorm/ATC identifiers (NLM), kept
/// inside the application, so looking a medicine up never sends anything to another computer. Built by tools/drug-data;
/// the interactions are the label's own sentences, not judgements of this program. arabic-names.json adds how each name is
/// written in Arabic letters (spelling only), because patients write "وارفارين" and not "warfarin".
/// </summary>
public static class DrugReference
{
    public sealed record AtcClass(string Code, string Name);
    public sealed record LabelInfo(string SetId, string Effective, string Product, string Maker)
    {
        /// <summary>The complete label at the US National Library of Medicine.</summary>
        public string Url => $"https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid={SetId}";
    }
    /// <summary>Label is null for a medicine that is not on the US market (etoricoxib, flucloxacillin …): it is known by its group and by what the labels of other medicines say.</summary>
    public sealed record Drug(string Id, string Name, string UsName, string Group, string[] Aliases, string? Rxcui, AtcClass[] Atc, string[] Tags, LabelInfo? Label, Dictionary<string, string> Sections)
    {
        public bool Is(string idOrTag) => Id == idOrTag || Tags.Contains(idOrTag);
        /// <summary>The active ingredients without their salt, e.g. amoxicillin and clavulanate: two products with one in common double its dose.</summary>
        public string[] Ingredients { get; } = [.. Id.Split("-and-").Select(i => i.Replace("-hydrochloride", "").Replace("-sodium", ""))];
    }
    /// <summary>What a name stands for: one medicine, or a brand with several medicines of the reference in it (Rodogyl: spiramycin and metronidazole).</summary>
    public sealed record Product(string Name, Drug[] Drugs, string[] Aliases)
    {
        public string[] Ingredients { get; } = [.. Drugs.SelectMany(d => d.Ingredients).Distinct()];
        public bool Combined => Drugs.Length > 1;
    }
    /// <summary>One sentence of a label. Says: "contraindicated", "avoid" or "caution", read from the sentence's own words.</summary>
    public sealed record Evidence(string Label, string Place, string Says, bool Named, string Quote);
    public sealed record Interaction(string A, string B, Evidence[] Evidence)
    {
        public string Other(string id) => A == id ? B : A;
        public string Says => Evidence.Any(e => e.Says == "contraindicated") ? "contraindicated" : Evidence.Any(e => e.Says == "avoid") ? "avoid" : "caution";
    }
    sealed record Combination(string Name, string[] Drugs);
    sealed record File(string Source, string LabelsUpdated, string Built, Drug[] Drugs, Combination[] Combinations, Interaction[] Interactions);

    sealed class Index
    {
        public required File Data { get; init; }
        public required FrozenDictionary<string, Drug> ById { get; init; }
        public required FrozenDictionary<string, Interaction> Pairs { get; init; }
        public required Product[] Combinations { get; init; }
        public required (string Name, Product Product)[] Names { get; init; } // longest first
        public required Written[] Spellings { get; init; }
    }

    /// <summary>One name as it is written, with what is needed to compare it with a word that is written a little differently.</summary>
    sealed record Written(string Name, Product Product, bool Arabic, string Consonants, string Sound);

    static readonly Lazy<Index> Loaded = new(() =>
    {
        var arabic = Read<Dictionary<string, string[]>>("arabic-names.json");
        var data = Read<File>("drugs.json");
        data = data with { Drugs = [.. data.Drugs.Select(d => d with { Aliases = [.. d.Aliases, .. arabic.GetValueOrDefault(d.Id) ?? []] })] };
        var byId = data.Drugs.ToFrozenDictionary(d => d.Id);
        // "Co-Diovan" is also written "Codiovan".
        Product[] combinations = [.. data.Combinations.Select(c => new Product(c.Name, [.. c.Drugs.Select(id => byId[id])], [c.Name.Replace("-", ""), .. arabic.GetValueOrDefault(c.Name) ?? []]))];
        var names = data.Drugs.Select(d => new Product(d.Name, [d], [.. d.Aliases, d.UsName])).Concat(combinations)
            .SelectMany(p => p.Aliases.Append(p.Name).Select(Words).Distinct().Select(name => (Name: name, Product: p))).OrderByDescending(x => x.Name.Length).ToArray();
        return new Index
        {
            Data = data,
            ById = byId,
            Pairs = data.Interactions.ToFrozenDictionary(i => Key(i.A, i.B)),
            Combinations = combinations,
            Names = names,
            Spellings = [.. names.Select(n => (Name: n.Name.Trim(), n.Product)).Where(n => n.Name.Length > 2)
                .Select(n => new Written(n.Name, n.Product, n.Name.Any(DrugSpelling.IsArabic), DrugSpelling.Consonants(n.Name), DrugSpelling.Sound(n.Name)))],
        };
    });

    static T Read<T>(string file)
    {
        var assembly = typeof(DrugReference).Assembly;
        using var stream = assembly.GetManifestResourceStream(assembly.GetManifestResourceNames().Single(n => n.EndsWith($"DrugData.{file}")))!;
        return JsonSerializer.Deserialize<T>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
    }

    static string Key(string a, string b) => string.CompareOrdinal(a, b) < 0 ? $"{a}|{b}" : $"{b}|{a}";

    /// <summary>One spelling for the many ways of writing a word: small letters; Arabic without vowel signs, hamza forms and doubled letters.</summary>
    public static string Plain(string s)
    {
        var b = new StringBuilder(s.Length);
        foreach (var c in s.ToLowerInvariant())
        {
            var x = c switch { 'أ' or 'إ' or 'آ' or 'ٱ' => 'ا', 'ى' or 'ئ' => 'ي', 'ؤ' => 'و', 'ة' => 'ه', _ => c };
            if (x == 'ـ' || char.GetUnicodeCategory(x) == UnicodeCategory.NonSpacingMark || (DrugSpelling.IsArabic(x) && b.Length > 0 && b[^1] == x)) continue;
            b.Append(x);
        }
        return b.ToString();
    }

    /// <summary>The words with a space on each side, without strengths: "Augmentin 1 g" → " augmentin ", "Lidocaine 2% with adrenaline 1:80,000" → " lidocaine with adrenaline ".</summary>
    static string Words(string s)
    {
        var letters = new string([.. Plain(s).Select(c => char.IsLetterOrDigit(c) ? c : ' ')]);
        var kept = letters.Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Where(w => !char.IsDigit(w[0]) && w is not ("mg" or "g" or "mcg" or "ml" or "iu" or "hcl" or "مجم" or "جم" or "ملجم" or "مل"));
        return $" {string.Join(' ', kept)} ";
    }

    /// <summary>The words of a sentence with a space on each side; Arabic also without the "and", "the", "to" and "by" that are written in one piece with the next word.</summary>
    public static string Sentence(string text)
    {
        var words = Words(text);
        if (!words.Any(DrugSpelling.IsArabic)) return words;
        static string Without(string words, params string[] starts) => string.Join(' ', words.Split(' ').Select(w => starts.FirstOrDefault(s => w.Length > s.Length + 2 && w.StartsWith(s, StringComparison.Ordinal)) is { } s ? w[s.Length..] : w));
        var noAnd = Without(words, "و");
        return $"{words}|{noAnd}|{Without(noAnd, "بال", "ال", "ل", "ب")}|{Without(noAnd, "با", "ا")}"; // the last: "الليثيوم" is "اليثيوم" after Plain
    }

    public static IReadOnlyList<Drug> All => Loaded.Value.Data.Drugs;
    /// <summary>The brands with more than one medicine in them.</summary>
    public static IReadOnlyList<Product> Combinations => Loaded.Value.Combinations;
    public static IReadOnlyList<Interaction> Interactions => Loaded.Value.Data.Interactions;
    public static string LabelsUpdated => Loaded.Value.Data.LabelsUpdated;
    public static Drug? Find(string? id) => id is null ? null : Loaded.Value.ById.GetValueOrDefault(id);
    public static Interaction? Between(string a, string b) => Loaded.Value.Pairs.GetValueOrDefault(Key(a, b));

    /// <summary>The medicine a free text names, by its generic name or a brand as whole words ("Augmentin 1 g tablets"). Null when not in the reference: never a guess, for that there is Similar.</summary>
    public static Drug? Match(string? text) => MatchAll(text).FirstOrDefault();

    /// <summary>Every medicine a free text names: "aspirin and clopidogrel" are two, "Augmentin (amoxicillin)" is one, "Rodogyl" the two in it.</summary>
    public static IReadOnlyList<Drug> MatchAll(string? text) => [.. Products(text).SelectMany(p => p.Drugs).Distinct()];

    /// <summary>Every product a free text names.</summary>
    public static IReadOnlyList<Product> Products(string? text) => [.. Named(text).Select(n => n.Product)];

    /// <summary>Every product a free text names, each with the name that was found.</summary>
    static List<(string Name, Product Product)> Named(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return [];
        var words = Sentence(text);
        var found = new List<(string Name, Product Product)>();
        foreach (var (name, product) in Loaded.Value.Names)
        {
            if (name.Length <= 4 || !words.Contains(name, StringComparison.Ordinal)) continue;
            words = words.Replace(name, " | "); // used up: "amoxicillin" inside "amoxicillin clavulanate" is not a second medicine
            found.Add((name.Trim(), product));
        }
        var used = found.SelectMany(f => f.Name.Split(' ')).ToHashSet(); // "سبيركس بلس" is found: its first word alone is not another medicine
        foreach (var word in Words(text).Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(12))
            if (Respelled(word, used) is { } same) found.Add((same.Name, same.Product));
        // The product with more in it first, and a brand before the bare name of its ingredient; what is already covered is left out.
        var named = new List<(string Name, Product Product)>();
        foreach (var f in found.OrderByDescending(f => f.Product.Ingredients.Length).ThenBy(f => f.Product.Ingredients.Contains(f.Name) ? 1 : 0))
            if (!named.Any(x => f.Product.Ingredients.All(x.Product.Ingredients.Contains))) named.Add(f);
        return named;
    }

    /// <summary>Names that are one long vowel away from an everyday word: "زيارتك", your visit, is not Zyrtec.</summary>
    static readonly FrozenSet<string> NearEverydayWords = FrozenSet.ToFrozenSet(["زيرتك", "زيرتيك"]);

    /// <summary>
    /// An Arabic word that is one of the names in another spelling: the same consonants, one long vowel different, and no other
    /// medicine as near. "بنادول" is "بانادول"; "نيورل" could be Neuril or Neoral and stays unknown. Two letters are too many:
    /// "سبيركس" (Spirex) would be "سيبوركس" (Ceporex).
    /// </summary>
    static Written? Respelled(string word, HashSet<string> used)
    {
        if (!word.Any(DrugSpelling.IsArabic)) return null;
        string[] readings = [word, .. new[] { "وال", "بال", "ال", "لل", "و" }.Where(p => word.StartsWith(p, StringComparison.Ordinal)).Select(p => word[p.Length..])];
        readings = [.. readings.Where(r => r.Length >= 4)];
        var arabic = Loaded.Value.Spellings.Where(s => s.Arabic).ToList();
        if (readings.Any(used.Contains) || arabic.Any(s => readings.Contains(s.Name))) return null; // written as in the reference: found already
        foreach (var reading in readings)
        {
            var consonants = DrugSpelling.Consonants(reading);
            if (consonants.Length < 3) continue;
            var near = arabic.Where(s => DrugSpelling.Distance(reading, s.Name, 1) <= 1).ToList();
            if (near.Select(s => s.Product).Distinct().Count() == 1 && near.Find(s => s.Consonants == consonants && !NearEverydayWords.Contains(s.Name)) is { } same) return same;
        }
        return null;
    }

    /// <summary>
    /// Names that look or sound like what was typed, the nearest first: "Augmantin", "بندول". Only for asking "did you mean";
    /// a check never uses them. While somebody is still typing, the beginning of a name is enough.
    /// </summary>
    public static IReadOnlyList<(Product Product, string? Alias)> Similar(string? text, int count = 3, bool typing = false)
    {
        var whole = Words(text ?? "").Trim();
        var best = new Dictionary<Product, (double Off, string Name)>();
        foreach (var word in whole.Split(' ').Where(w => w.Length >= 4).Take(4).Append(whole).Where(w => w.Length is >= 4 and <= 40).Distinct())
        {
            var arabic = word.Any(DrugSpelling.IsArabic);
            var sound = DrugSpelling.Sound(word);
            var limit = word.Length < 6 ? 1 : word.Length < 9 ? 2 : 3;
            foreach (var s in Loaded.Value.Spellings)
            {
                var off = 9.0;
                if (s.Arabic == arabic && DrugSpelling.Distance(word, s.Name, limit) is var d && d <= limit && (d == 1 || DrugSpelling.Distance(sound, s.Sound, 1) <= 1)) off = d;
                if (off > 1.5 && sound.Length >= 4 && sound == s.Sound) off = s.Arabic == arabic ? 1.5 : 1.6;
                if (off > 2 && typing && s.Arabic == arabic && s.Name.Length > word.Length && s.Name[0] == word[0]
                    && Enumerable.Range(word.Length - 1, 3).Any(n => n <= s.Name.Length && DrugSpelling.Distance(word, s.Name.AsSpan(0, n), 1) <= 1)) off = 2;
                if (off > 3) continue;
                if (s.Arabic == arabic && s.Name[0] != word[0]) off += 0.7; // the first letter is seldom wrong
                if (!best.TryGetValue(s.Product, out var b) || off < b.Off) best[s.Product] = (off, s.Name);
            }
        }
        if (best.Count == 0) return [];
        var least = best.Values.Min(b => b.Off);
        return [.. best.Where(b => b.Value.Off <= 2.2 && b.Value.Off < least + 0.6).OrderBy(b => b.Value.Off).ThenBy(b => b.Key.Drugs.Any(d => d.Group == "dental") ? 0 : 1).ThenBy(b => b.Value.Name.Length).Take(count)
            .Select(b => (b.Key, Shown(b.Key, b.Value.Name)))];
    }

    /// <summary>The name as it is written in the reference, or null when the product's own name says it already ("warfarin" in "Warfarin sodium").</summary>
    static string? Shown(Product p, string name) => Words(p.Name).Contains($" {name} ") ? null : p.Aliases.FirstOrDefault(a => Words(a).Trim() == name);

    /// <summary>
    /// Products whose name or brand starts with (then contains) what was typed; the name that was found goes with them. When
    /// there is none, the products that a check understands in the same words: "Brufen 400 tablets", "بنادول".
    /// </summary>
    public static IEnumerable<(Product Product, string? Alias)> Search(string text)
    {
        var q = Words(text).TrimEnd();
        if (q.Trim().Length == 0) return [];
        var hits = Loaded.Value.Names.Select(n => (n.Product, n.Name, At: n.Name.IndexOf(q, StringComparison.Ordinal))).Where(h => h.At >= 0)
            .Concat(q.Trim().Length < 3 ? [] : Loaded.Value.Names.Select(n => (n.Product, n.Name, At: n.Name.IndexOf(q.Trim(), StringComparison.Ordinal) is >= 0 and var i ? 1000 + i : -1)).Where(h => h.At >= 0));
        var found = hits.OrderBy(h => h.At).ThenBy(h => h.Product.Drugs.Any(d => d.Group == "dental") ? 0 : 1).ThenBy(h => h.Name.Length).DistinctBy(h => h.Product)
            .Select(h => (h.Product, Words(h.Product.Name).Contains(q.Trim()) ? null : h.Product.Aliases.FirstOrDefault(a => Words(a) == h.Name))).ToList();
        return found.Count > 0 ? found : Named(text).Select(n => (n.Product, Shown(n.Product, n.Name)));
    }
}
