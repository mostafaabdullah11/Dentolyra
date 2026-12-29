using System.Globalization;
using System.Text.RegularExpressions;
using Clinic.Api.Services.Assistant;
using Clinic.Domain;

namespace Clinic.Api.Services.Records;

/// <summary>
/// Understands what a question is about (rules, not AI; English and Arabic) and selects the entries of one patient's record
/// that answer it. Selection never adds anything: the result is a list of documented facts plus what was not found.
/// </summary>
public static partial class RecordQuestion
{
    public const int MaxLength = 300;
    private const int MaxFacts = 24, MaxVisits = 8;

    /// <param name="Facts">In the order they are shown; the number shown to the reader is the position from 1.</param>
    /// <param name="Understood">False: no rule matched, so the language model is asked to look through the record.</param>
    /// <param name="Plain">The entries are the whole answer (nothing changed, something missing, a request for advice): no model wording.</param>
    public sealed record Selection(IReadOnlyList<Evidence> Facts, IReadOnlyList<string> Notes, bool Understood, int More, bool Plain)
    {
        /// <summary>May the model word this? Never a contradiction, missing information or advice.</summary>
        public bool Wordable => !Plain && Facts.All(f => f.Kind != EvidenceKind.Conflict) && (!Understood || Facts.Any(f => f.Kind != EvidenceKind.Missing));
    }

    private sealed record TopicRule(string[] Topics, Regex Pattern, Regex WholeWords);
    private static TopicRule Rule(string pattern, params string[] topics)
    {
        const RegexOptions o = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled;
        return new(topics, new Regex(pattern, o), new Regex($@"\p{{L}}*(?:{pattern})\p{{L}}*", o));
    }

    /// <summary>Arabic patterns are written in the unified spelling of <see cref="Fold"/> (ا، ه، ي).</summary>
    private static readonly TopicRule[] Rules =
    [
        Rule(@"allerg|hypersensitiv|حساسي", Topics.Allergy),
        Rule(@"\b(?:medicines?|medications?|drugs?|tablets?|pills?|takes?|taking)\b|blood thinner|ادويه|دواء|دوا(?!\p{L})|(?:بياخد|بتاخد|بياخذ|ياخذ|تاخذ|يتناول|تتناول)", Topics.Medicine),
        Rule(@"medical (?:history|condition|problem)|\b(?:conditions?|diseases?|illness(?:es)?|chronic|comorbid\w*|health problems?)\b|امراض|مرض|مزمن|تاريخ مرضي|التاريخ (?:الطبي|المرضي)", Topics.Condition, Topics.HistoryNote),
        Rule(@"\b(?:visits?|visited|came|seen|last time|previously|encounters?)\b|زيار|المره اللي فاتت|جه قبل", Topics.Visit),
        Rule(@"\b(?:treated|performed|completed|done|carried out|worked on|received)\b|treatments? (?:so far|has|have|did)|اتعالج|اتعمل|معمول|اتحش|العلاجات اللي|تم (?:علاج|عمل|تنفيذ|حشو|خلع)|عولج|اجري", Topics.Done),
        Rule(@"\b(?:planned|plans?|upcoming|outstanding|remaining|pending|still (?:to|need\w*)|to do|left to|next steps?|unfinished)\b|خطه|مخطط|هيتعمل|باقي|المتبقي|ناقص يتعمل", Topics.Planned, Topics.Consent),
        Rule(@"\bprescri\w+|روشته|وصف|اتكتب", Topics.Prescription),
        Rule(@"\brefer\w*|تحويل|محول|اتحول", Topics.Referral),
        Rule(@"\b(?:findings?|chart(?:ed)?|diagnos[ei]s|diagnosed|assess\w*|complain\w*|symptoms?|wrong with|problems?|cavit\w+|caries|decay\w*|(?:missing|extracted|fractured|broken) (?:tooth|teeth)|(?:tooth|teeth) (?:is|are) (?:missing|broken|fractured))\b|تشخيص|شكو|بيشتكي|تسوس|اسنان(?:ه|ها)? (?:ناقصه|مفقوده|مخلوعه)|حاله الاسنان", Topics.Finding),
        Rule(@"\b(?:exam\w*|blood pressure|pulse|vital\w*|tmj|jaw|hygiene|soft tissues?|lymph\w*|opening)\b|الضغط كام|ضغط الدم|كشف|فحص", Topics.Exam),
        Rule(@"\b(?:perio\w*|gums?|gingiv\w*|pockets?|bleeding|bpe|probing)\b|لثه|جيوب|نزيف", Topics.Perio, Topics.Exam),
        Rule(@"x-?rays?|radiograph\w*|\b(?:images?|imaging|photos?|pictures?|scans?|cbct|panoram\w*|opg|bitewings?|periapicals?)\b|اشعه|صور", Topics.Image),
        Rule(@"\b(?:appointments?|bookings?|booked|no-?shows?|cancell?ed|missed)\b|ميعاد|مواعيد|موعد|حجز", Topics.Appointment),
        Rule(@"\b(?:consent\w*|accept\w*|declin\w*|refus\w*|agree\w*|approv\w*)\b|وافق|رفض|موافق", Topics.Consent),
        Rule(@"\b(?:how old|age|date of birth|born)\b|عمره|عمرها|كام سنه|تاريخ الميلاد", Topics.Person),
        Rule(@"\bnotes?\b|ملاحظ", Topics.Note, Topics.HistoryNote),
    ];

    [GeneratedRegex(@"\b(?:what|anything|whats|what's)?\s*(?:has |have |is |was )?(?:changed?|changes|different|new|updated?|happened)\b.{0,40}\b(?:since|after|from)\b|\bsince (?:the |his |her |their )?(?:last|previous)\b|اتغير|تغير|جديد|من (?:اخر|وقت اخر)|بعد اخر", RegexOptions.IgnoreCase)]
    private static partial Regex Changes();
    [GeneratedRegex(@"\b(?:missing|lacking|gaps?|incomplete|not (?:been )?(?:documented|recorded)|undocumented|unrecorded|need(?:s)? to (?:ask|record|document)|should (?:i|we) (?:ask|record|document))\b|ناقص|مش (?:مسجل|متسجل|موجود)|غير مسجل|المفقوده من", RegexOptions.IgnoreCase)]
    private static partial Regex Gaps();
    [GeneratedRegex(@"\b(?:missing|lost|extracted)\b[^?]{0,15}\b(?:tooth|teeth)\b|\b(?:tooth|teeth)\b[^?]{0,20}\b(?:missing|lost|extracted)\b|(?:سن|اسنان|ضرس|ضروس)\p{L}*\s+(?:\p{L}+\s+)?(?:ناقص|مفقود|مخلوع)", RegexOptions.IgnoreCase)]
    private static partial Regex MissingTeeth();
    /// <summary>The whole situation at once.</summary>
    [GeneratedRegex(@"\b(?:summar\w+|overview|tell me about|everything|background)\b|ملخص|لخص|كل حاجه", RegexOptions.IgnoreCase)]
    private static partial Regex Overview();
    /// <summary>Asks for a decision instead of a documented fact.</summary>
    [GeneratedRegex(@"\b(?:should|shall|could|can|may|must) (?:i|we)\b(?! (?:ask|see|find|record|document))|\brecommend\w*|\b(?:best|right|suitable|appropriate) (?:treatment|option|medicine|antibiotic|drug|dose)\b|\bis it (?:safe|ok|okay)\b|\bwhat (?:would|do) you (?:suggest|think|advise)\b|\b(?:likely|probable|possible|differential) diagnos|\bwhat (?:dose|antibiotic|painkiller) (?:should|can|to)\b|اديله|اكتبله|ينفع (?:اديه|اكتب|اعمل)|انسب علاج|تنصح|اعمل ايه", RegexOptions.IgnoreCase)]
    private static partial Regex AsksAdvice();

    [GeneratedRegex(@"(?<![\d.,/:-])([1-8][1-8])(?![\d%]|[.,/:-]\d|\s*(?:years?|days?|weeks?|months?|mg|ml|mm|سنه|سنين|يوم))")]
    private static partial Regex ToothNumber();

    private static readonly HashSet<string> Ignored = [.. """
        a an and any anything are as at be been before by can could did do does during ever for from get give given had has have he her hers him his how i in into is it its
        know last latest me mean medical more my now of on or other our out patient patients patient's please record recorded records say she should show so some tell than that the their them
        there these they this those to today tooth teeth up us was we were what when where which who whom why will with would yet you your about after again all also am asked because
        currently current documented documentation ago year years month months week weeks day days date dates time times happened history information many much next not only previous prior recent recently first list name names
        doctor dentist dental clinic number since still under used use using via kind type details detail mention mentioned exactly one two three no yes or if then file files data note notes have haven't hasn't isn't
        sent send sends taken made make makes put come comes coming go goes went gone bring brings brought start started stop stopped end ended keep kept left right still look looks feel feels felt want wants wanted
        work works worked help helps child adult old new good bad big small long short deep high low often usually always ever never maybe possible able first second third today's
        treat treating treatment treatments procedure procedures therapy work clinical visit appointment
        moment present reason reasons result results status serious known problem problems need needs needed needing call called every each most least say says said there's he's she's they're
        في من على عن هل ايه اي ما ماذا متى امتى فين اين كان كانت هو هي المريض المريضه مريض مريضه عنده عندها عند ال و او كل اللي الي ده دي دا كام كم قبل بعد كده له لها
        الذي التي الذين اللذان اللتان منذ هذا هذه هؤلاء لهذا لهذه ذلك تلك كيف لماذا عنه عنها لدي لديه لديها تم قد لم لن لا مع بين حتي ثم ام بعض اثناء خلال هناك حدث حدثت يوجد توجد سبق سابق سابقه سابقا حاليا حالي حاليه اسم اسماء تفاصيل بيانات
        فات فاتت فاتوا لسه كمان بس جدا حاجه حاجات جه جت عمل عملت عملنا خد خدت شاف شافت بيجي بتيجي معاه معاها طفل طفله كبير صغير
        علاج العلاج علاجات العلاجات اخر اول مره مرات سن سنه اسنان ضرس ضروس رقم الملف ملف مسجل مسجله معلومات تاريخ لو سمحت ليه ازاي حصل حصله الحاله حاله الدكتور دكتور
        """.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Select(Fold)];

    /// <summary>One spelling per word: lower case, unified Arabic letters and digits.</summary>
    public static string Fold(string text)
    {
        var s = Regex.Replace(Scribe.Normalize(text).ToLowerInvariant(), "[\u064B-\u0652\u0640]", "");
        return s.Replace('أ', 'ا').Replace('إ', 'ا').Replace('آ', 'ا').Replace('ى', 'ي').Replace('ة', 'ه').Replace('’', '\'');
    }

    [GeneratedRegex(@"[\p{L}][\p{L}\p{N}'’-]*")]
    private static partial Regex Word();

    public static HashSet<string> TopicsOf(string question)
    {
        var q = Fold(question);
        var topics = new HashSet<string>();
        foreach (var r in Rules.Where(r => r.Pattern.IsMatch(q))) topics.UnionWith(r.Topics);
        if (MissingTeeth().IsMatch(q)) topics.Add(Topics.Finding);
        else if (Gaps().IsMatch(q)) return [Topics.Missing];
        if (Changes().IsMatch(q)) return [Topics.Change];
        // "What treatments are planned?" / "What medicines were prescribed?": the more precise topic wins.
        if (topics.Contains(Topics.Planned)) topics.ExceptWith([Topics.Done, Topics.Visit, Topics.Medicine]);
        if (topics.Contains(Topics.Prescription)) topics.ExceptWith([Topics.Medicine, Topics.Visit]);
        if (topics.Contains(Topics.Done)) topics.Remove(Topics.Visit);
        if (topics.Overlaps([Topics.Image, Topics.Referral, Topics.Appointment, Topics.Finding, Topics.Allergy])) topics.ExceptWith([Topics.Visit, Topics.Done]);
        return topics;
    }

    public static int[] TeethOf(string question) => [.. ToothNumber().Matches(Scribe.Normalize(question)).Select(m => int.Parse(m.Groups[1].Value)).Where(Fdi.IsValid).Distinct()];

    /// <summary>The words that name something specific ("latex", "diabetes"), after the topic words are taken out.</summary>
    public static List<string> TermsOf(string question)
    {
        var q = Fold(question);
        foreach (var r in Rules) q = r.WholeWords.Replace(q, " ");
        q = Changes().Replace(Gaps().Replace(Overview().Replace(q, " "), " "), " ");
        return [.. Word().Matches(q).Select(m => m.Value.Trim('\'', '-')).Where(w => w.Length > 2 && !Ignored.Contains(w) && !(w.StartsWith("ال", StringComparison.Ordinal) && Ignored.Contains(w[2..])) && (w != "may" || InMay().IsMatch(q))).Distinct()];
    }

    private static readonly string[] EnglishMonths = [.. Enumerable.Range(1, 12).Select(m => CultureInfo.InvariantCulture.DateTimeFormat.GetMonthName(m).ToLowerInvariant())];
    private static readonly string[] ArabicMonths = [.. "يناير فبراير مارس ابريل مايو يونيو يوليو اغسطس سبتمبر اكتوبر نوفمبر ديسمبر".Split(' ').Select(Fold)];
    [GeneratedRegex(@"\b(?:in|of|during|since|the|last|\d{1,2}) may\b")]
    private static partial Regex InMay();

    /// <summary>The same thing named in the question (English or Arabic) and in the entry.</summary>
    private static bool Mentions(Evidence e, string term, HashSet<string> facts)
    {
        // "The July visit": a month is found in the date of an entry, not in its text.
        if (Math.Max(Array.IndexOf(EnglishMonths, term), Array.IndexOf(ArabicMonths, term)) is >= 0 and var month)
            return e.Date?.Contains(CultureInfo.InvariantCulture.DateTimeFormat.GetAbbreviatedMonthName(month + 1), StringComparison.Ordinal) == true;
        var text = Fold(e.Text);
        if (Stem(term) is { Length: >= 3 } stem && Word().Matches(text).Any(m => m.Value.StartsWith(stem, StringComparison.Ordinal))) return true;
        return facts.Count > 0 && FactsIn(text).Overlaps(facts);
    }

    private static HashSet<string> FactsIn(string text) => [.. SpokenFacts.FactsOf(text).Select(f => f.StartsWith("no:", StringComparison.Ordinal) ? f[3..] : f).Where(f => !f.StartsWith("time:", StringComparison.Ordinal) && !f.StartsWith("side:", StringComparison.Ordinal))];

    /// <summary>"extracted", "extraction" and "extractions" compare equal; short words stay whole.</summary>
    public static string Stem(string w)
    {
        if (w.StartsWith("ال", StringComparison.Ordinal) && w.Length > 4) w = w[2..];
        foreach (var end in new[] { "ations", "ation", "ings", "ions", "ing", "ion", "ies", "ers", "ed", "es", "er", "ic", "ly", "ات", "ين", "s", "e", "y" })
            if (w.Length - end.Length >= 4 && w.EndsWith(end, StringComparison.Ordinal)) return w[..^end.Length];
        return w;
    }

    public static Selection Select(string question, PatientEvidence.Set set)
    {
        var notes = new List<string>();
        var topics = TopicsOf(question);
        var teeth = TeethOf(question);
        var terms = TermsOf(question);
        var all = set.Items;
        var advice = AsksAdvice().IsMatch(Fold(question));
        if (advice)
        {
            notes.Add("This only looks up what is documented. It does not recommend treatment, medicines or a diagnosis. These entries may matter for your decision.");
            topics.UnionWith([Topics.Allergy, Topics.Medicine, Topics.Condition]);
            topics.ExceptWith([Topics.Done, Topics.Prescription]);
            terms = [];
        }

        // ---- What changed since the last visit ----
        if (topics.Contains(Topics.Change))
        {
            if (set.LastVisitAt is not { } since)
                return new([new(Topics.Visit, EvidenceKind.Missing, "No signed visit yet, so there is nothing to compare with", null, "Visits", "")], notes, true, 0, advice);
            var last = all.First(e => e.Topic == Topics.Visit && e.At == since);
            var after = all.Where(e => e.At > since && e.Kind is not EvidenceKind.Missing && e.Topic is not Topics.Appointment and not Topics.Person && !e.Text.StartsWith("Chart now", StringComparison.Ordinal))
                // The current history repeats what its own change lines say.
                .Where(e => !(e.Kind == EvidenceKind.Current && e.Topic is Topics.Allergy or Topics.Medicine or Topics.Condition or Topics.HistoryNote))
                .OrderBy(e => e.At).ToList();
            if (after.Count == 0)
            {
                notes.Add($"Nothing has been recorded since the visit of {last.Date}. That visit is shown below.");
                return Cut([last], notes, true, plain: true);
            }
            notes.Add($"Recorded since the visit of {last.Date}. That visit comes first, for comparison.");
            return Cut([last, .. after], notes, true, advice);
        }

        // ---- What is missing ----
        if (topics.Contains(Topics.Missing))
        {
            var gaps = all.Where(e => e.Kind == EvidenceKind.Missing).Concat(all.Where(e => e.Kind == EvidenceKind.Conflict)).ToList();
            if (gaps.Count == 0) notes.Add("None of the items this system checks for is missing. It cannot know about other gaps.");
            return Cut(gaps, notes, true, plain: true);
        }

        if (Overview().IsMatch(Fold(question)) && topics.Count <= 1 && teeth.Length == 0)
        {
            topics = [Topics.Allergy, Topics.Condition, Topics.Medicine, Topics.Planned];
            var last = all.Where(e => e.Topic == Topics.Visit).Take(1);
            return Cut([.. all.Where(e => topics.Contains(e.Topic) && e.Kind != EvidenceKind.Past), .. last], notes, true, advice);
        }

        var facts = FactsIn(Fold(question));
        IEnumerable<Evidence> pool = topics.Count == 0 ? all.Where(e => e.Kind != EvidenceKind.Missing && e.Topic is not Topics.Visit) : all.Where(e => topics.Contains(e.Topic));

        // ---- A particular tooth ----
        if (teeth.Length > 0)
        {
            string[] dental = [Topics.Finding, Topics.Done, Topics.Planned, Topics.Image, Topics.Note];
            var wanted = topics.Overlaps(dental) ? topics.Concat([Topics.Finding]).ToHashSet() : null;
            var own = all.Where(e => e.Topic != Topics.Visit && e.Teeth.Intersect(teeth).Any() && (topics.Count == 0 || wanted is null || wanted.Contains(e.Topic) || e.Kind == EvidenceKind.Conflict)).ToList();
            if (own.Count == 0 && topics.Count > 0) own = [.. all.Where(e => e.Topic != Topics.Visit && e.Teeth.Intersect(teeth).Any())];
            foreach (var t in teeth.Where(t => !own.Any(e => e.Teeth.Contains(t)))) own.Add(new(Topics.Finding, EvidenceKind.Missing, $"Nothing is recorded about tooth {t}", null, "Whole record", ""));
            return Cut([.. own.OrderBy(Rank).ThenByDescending(e => e.At)], notes, true, advice);
        }

        // ---- Something named in the question ----
        List<Evidence> elsewhere = [];
        if (terms.Count > 0)
        {
            var missing = terms.Where(t => !all.Any(e => Mentions(e, t, FactsIn(t)))).ToList();
            var hits = pool.Where(e => e.Kind != EvidenceKind.Missing && terms.Except(missing).Any(t => Mentions(e, t, FactsIn(t)))).ToList();
            if (hits.Count == 0 && facts.Count > 0) hits = [.. all.Where(e => e.Kind != EvidenceKind.Missing && e.Topic != Topics.Visit && FactsIn(Fold(e.Text)).Overlaps(facts))];
            // Named elsewhere in the record ("Does he take warfarin?" answered by a note).
            if (hits.Count == 0 && missing.Count < terms.Count) hits = [.. all.Where(e => e.Kind != EvidenceKind.Missing && e.Topic != Topics.Visit && terms.Except(missing).Any(t => Mentions(e, t, FactsIn(t))))];
            if (missing.Count > 0) notes.Add($"Not documented: the record does not mention {string.Join(" or ", missing.Select(m => $"“{m}”"))}.");
            if (hits.Count > 0 && (topics.Count == 0 || hits.Any(e => topics.Contains(e.Topic)))) return Cut(Order(hits), notes, true, advice);
            // "What was prescribed after the extraction?": the extraction alone would hide what the question is about.
            elsewhere = hits;
            if (topics.Count == 0) return new([], notes, false, 0, advice);
        }
        else if (topics.Count == 0 && facts.Count > 0)
        {
            var hits = all.Where(e => e.Kind != EvidenceKind.Missing && e.Topic != Topics.Visit && FactsIn(Fold(e.Text)).Overlaps(facts)).ToList();
            return hits.Count > 0 ? Cut(Order(hits), notes, true, advice) : new([], notes, false, 0, advice);
        }
        if (topics.Count == 0) return new([], notes, false, 0, advice);

        // "Medicine started: aspirin" repeats the current "Takes aspirin"; what was stopped or changed stays.
        var current = all.Where(e => e.Kind == EvidenceKind.Current).Select(e => Fold(e.Text)).ToList();
        var found = pool.Where(e => !(e.Kind == EvidenceKind.Past && Began().Match(e.Text) is { Success: true } m && current.Any(c => c.Contains(Fold(m.Groups[1].Value.Trim()), StringComparison.Ordinal)))).ToList();
        if (topics.Contains(Topics.Visit) && elsewhere.Count == 0 && !topics.Overlaps([Topics.Finding, Topics.Note]))
        {
            var visits = found.Where(e => e.Topic == Topics.Visit).ToList();
            return new(visits.Count > 0 ? [.. visits.Take(MaxVisits)] : [new(Topics.Visit, EvidenceKind.Missing, "No visits are recorded", null, "Visits", "")], notes, true, Math.Max(0, visits.Count - MaxVisits), advice);
        }
        if (!found.Any(e => e.Kind != EvidenceKind.Missing) && !found.Any(e => e.Kind == EvidenceKind.Missing)) found.Add(new(topics.First(), EvidenceKind.Missing, $"Not documented: the record has no entry about {Name(topics)}", null, "Whole record", ""));
        return Cut(Order(found.Concat(elsewhere)), notes, true, advice);
    }

    [GeneratedRegex(@"^(?:Allergy added|Condition added|Medicine started): ([^·]+)")]
    private static partial Regex Began();

    private static string Name(HashSet<string> topics) => string.Join(" or ", topics.Select(t => t switch
    {
        Topics.Done => "treatment that was done", Topics.Planned => "planned treatment", Topics.Consent => "a decision on a treatment plan", Topics.Perio => "the gums", Topics.Exam => "an examination",
        Topics.Image => "images", Topics.HistoryNote => "history notes", Topics.Note => "notes", Topics.Finding => "findings", Topics.Prescription => "prescriptions", Topics.Referral => "referrals", Topics.Appointment => "appointments",
        Topics.Condition => "medical conditions", Topics.Medicine => "medicines", _ => t,
    }).Distinct());

    private static int Rank(Evidence e) => e.Kind switch { EvidenceKind.Conflict => 0, EvidenceKind.Current => 1, EvidenceKind.Planned => 2, EvidenceKind.Missing => 3, _ => 4 };
    private static List<Evidence> Order(IEnumerable<Evidence> facts) => [.. facts.OrderBy(Rank).ThenByDescending(e => e.At)];

    private static Selection Cut(List<Evidence> facts, List<string> notes, bool understood, bool plain)
    {
        // The same fact repeated visit after visit is shown once, with its latest source.
        var unique = facts.DistinctBy(e => (e.Kind, e.Text, e.Kind == EvidenceKind.Past ? e.VisitId : null)).ToList();
        return new([.. unique.Take(MaxFacts)], notes, understood, Math.Max(0, unique.Count - MaxFacts), plain);
    }

    /// <summary>
    /// A name in the question that belongs neither to this patient nor to anything in the record. Answers always come from
    /// the open record, so the reader must notice when they asked about someone else.
    /// </summary>
    public static string? OtherPerson(string question, PatientEvidence.Set set)
    {
        if (TemplatePrivacy.ChartCode().Matches(question).Any(m => !string.Equals(m.Value, set.PatientCode, StringComparison.OrdinalIgnoreCase)))
            return "another chart code";
        var known = Fold(set.PatientName + " " + string.Join(" ", set.Items.Select(i => i.Text + " " + i.Source)));
        var words = Regex.Matches(question, @"(?<=\p{L}['’]?\p{L}*[^.?!\p{L}]{1,3})\p{Lu}\p{Ll}{2,}").Select(m => m.Value).ToList();
        return words.FirstOrDefault(w => !Ignored.Contains(Fold(w)) && !known.Contains(Fold(w)) && !Rules.Any(r => r.Pattern.IsMatch(Fold(w))) && FactsIn(Fold(w)).Count == 0 && !Months().IsMatch(w));
    }

    [GeneratedRegex(@"^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Mon|Tue|Wed|Thu|Fri|Sat|Sun|Ray)")]
    private static partial Regex Months();
}
