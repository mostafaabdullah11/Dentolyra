using System.Text.RegularExpressions;
using Clinic.Domain;

namespace Clinic.Api.Services.Explain;

/// <summary>
/// Everyday words for what the record names, in English and Egyptian Arabic (fixed texts, not AI). A term is explained only
/// when it is exactly one of the names listed here: "Crown" is, "Crown lengthening" is not, so nothing is explained by
/// guessing. Texts say what something is; they never say what the patient needs, how well it works or what it costs.
/// Demonstration wording: a dentist, and a native speaker for the Arabic, must review it before use with real patients.
/// </summary>
public static partial class PlainLanguage
{
    /// <param name="En">Name in a sentence: "Your record shows {En} on your …".</param>
    /// <param name="OnEn">Joins the name to the tooth.</param>
    /// <param name="Tooth">Usually concerns one tooth, so a missing tooth number is worth mentioning.</param>
    public sealed record Term(string Key, string[] Names, string En, string AboutEn, string Ar, string AboutAr, string OnEn = " on ", string OnAr = " في ", bool Tooth = true);

    public static readonly Term[] Terms =
    [
        new("caries", ["Dental caries", "Caries (observed)", "Visible cavity", "Tooth decay"], "a cavity (tooth decay)", "A cavity is a part of the tooth that decay has made soft and damaged.",
            "تسوّس", "التسوّس معناه إن جزء من السنة بقى طري واتآكل."),
        new("fracture", ["Tooth fracture"], "a cracked or broken part", "It means that a piece of the tooth is cracked or has broken off.",
            "شرخ أو كسر", "معناه إن جزء من السنة فيه شرخ أو اتكسر."),
        new("possible-fracture", ["Fracture suspected"], "a possible crack", "It means that the tooth may be cracked. This still has to be confirmed.",
            "احتمال وجود شرخ", "معناه إن السنة ممكن يكون فيها شرخ، وده لسه محتاج تأكيد."),
        new("wear", ["Tooth wear", "Erosion"], "wear of the tooth surface", "The outer layer of the tooth has become thinner. Grinding, acidic food or drinks and hard brushing are common causes.",
            "تآكل في سطح السنة", "معناه إن الطبقة الخارجية للسنة بقت أرفع. من الأسباب المعروفة: الجز على الأسنان، والأكل والمشروبات الحمضية، وغسيل الأسنان بعنف."),
        new("periapical", ["Periapical lesion"], "an area of inflammation or infection at the tip of the root", "It is seen on an X-ray, around the end of the root inside the bone.",
            "التهاب أو عدوى عند طرف جذر السنة", "بيظهر في الأشعة حوالين آخر الجذر جوه العضم."),
        new("watch", ["Needs review"], "something to check again", "Your dentist wants to look at it again at a later visit.",
            "حاجة محتاجة متابعة", "معناه إن المكان ده هيتكشف عليه تاني في زيارة بعد كده."),
        new("filling", ["Filling", "Restoration"], "a filling", "A filling replaces the part of the tooth that was lost and closes it.",
            "حشو", "الحشو بيعوّض الجزء اللي ضاع من السنة وبيقفله."),
        new("composite", ["Composite restoration", "Composite filling", "Composite"], "a tooth-coloured filling (composite)", "A filling replaces the part of the tooth that was lost and closes it. Its colour is close to the colour of the tooth.",
            "حشو بلون السنة (كومبوزيت)", "الحشو بيعوّض الجزء اللي ضاع من السنة وبيقفله، ولونه قريب من لون السنة."),
        new("amalgam", ["Amalgam restoration", "Amalgam filling", "Amalgam"], "a silver-coloured metal filling (amalgam)", "A filling replaces the part of the tooth that was lost and closes it.",
            "حشو معدني فضي (أملجم)", "الحشو بيعوّض الجزء اللي ضاع من السنة وبيقفله."),
        new("temporary-filling", ["Temporary filling", "Temporary restoration"], "a temporary filling", "It closes the tooth for a while, until the final treatment.",
            "حشو مؤقت", "بيقفل السنة لفترة لحد العلاج النهائي."),
        new("sealant", ["Fissure sealant", "Sealant"], "a protective coating (fissure sealant)", "It is a thin coating in the grooves of a back tooth that helps protect the tooth from decay.",
            "طبقة حماية (فيشر سيلانت)", "طبقة رفيعة بتتحط في شقوق الضرس وبتساعد في حمايته من التسوّس.", OnAr: " على "),
        new("crown", ["Crown", "Zirconia crown", "Ceramic crown", "Metal-ceramic crown", "Crown placement"], "a crown", "A crown is a cap that covers the part of the tooth you can see and protects it.",
            "طربوش (كراون)", "الطربوش غطا بيغطي الجزء الظاهر من السنة وبيحميها.", OnAr: " على "),
        new("implant-crown", ["Implant crown", "Crown on implant"], "a crown on an implant", "It is the false tooth that is fixed on top of the implant.",
            "طربوش على زرعة", "دي السنة الصناعية اللي بتتركّب فوق الزرعة.", " in the place of ", " مكان "),
        new("crown-planning", ["Crown planning"], "planning for a crown", "Measurements are taken and choices are made before a crown is placed. A crown is a cap that covers the part of the tooth you can see.",
            "تجهيز لطربوش (كراون)", "بيتاخد فيه قياسات واختيارات قبل تركيب الطربوش. الطربوش غطا بيغطي الجزء الظاهر من السنة.", OnAr: " على "),
        new("post", ["Post and core"], "a post and core", "It rebuilds a badly broken tooth so that the tooth can hold a crown.",
            "وتد وحشو داعم", "بيتبني بيه الجزء المكسور من السنة علشان تقدر تشيل طربوش."),
        new("veneer", ["Veneer"], "a veneer", "A veneer is a thin cover that is fixed to the front of a tooth. It changes the shape or colour of the tooth.",
            "قشرة (فينير)", "القشرة غطا رفيع بيتلزق على وش السنة وبيغيّر شكلها أو لونها.", OnAr: " على "),
        new("rct", ["Root canal treatment", "RCT", "Endodontic treatment"], "root canal treatment", "The inflamed or infected soft part inside the tooth is taken out. The space inside the root is then cleaned and closed.",
            "علاج عصب", "بيتشال فيه الجزء الطري الملتهب أو المصاب من جوه السنة، وبعدين قنوات الجذر بتتنضف وتتقفل."),
        new("rct-check", ["Root canal evaluation"], "a check of the nerve inside the tooth", "The dentist examines the tooth to find out whether it needs root canal treatment.",
            "فحص لعصب السنة", "كشف بيوضّح إذا كانت السنة محتاجة علاج عصب ولا لأ."),
        new("implant", ["Implant placement", "Implant", "Dental implant"], "a dental implant", "An implant is a small post in the jaw. It takes the place of a missing root and can hold a false tooth.",
            "زرعة", "الزرعة قطعة صغيرة بتتثبّت في عضم الفك مكان الجذر، وممكن يتركّب عليها سنة صناعية.", " in the place of ", " مكان "),
        new("bridge", ["Bridge", "Dental bridge"], "a bridge", "A bridge fills the gap of a missing tooth. It is held by the teeth next to the gap.",
            "كوبري", "الكوبري بيملا مكان سنة ناقصة، وبيتثبّت على الأسنان اللي جنبها."),
        new("abutment", ["Bridge abutment"], "support for a bridge", "A bridge fills the gap of a missing tooth, and this tooth holds one end of it.",
            "دعامة كوبري", "الكوبري بيملا مكان سنة ناقصة، والسنة دي ماسكة طرف منه."),
        new("pontic", ["Bridge pontic"], "the false tooth of a bridge", "It fills the gap of a missing tooth.",
            "سنة صناعية في كوبري", "بتملا مكان السنة الناقصة.", " in the place of ", " مكان "),
        new("extraction", ["Extraction", "Simple extraction", "Tooth extraction"], "removal (extraction)", "It means that the tooth is taken out.",
            "خلع", "معناه إن السنة بتتشال من مكانها.", " of ", " "),
        new("surgical-extraction", ["Surgical extraction"], "surgical removal (extraction)", "The dentist makes a small opening in the gum to take the tooth out.",
            "خلع جراحي", "بيتعمل فيه فتحة صغيرة في اللثة علشان السنة تتشال.", " of ", " لـ "),
        new("extraction-check", ["Extraction assessment"], "a check about removing a tooth", "The dentist examines the tooth so that you can decide together whether to take it out.",
            "كشف بخصوص الخلع", "كشف علشان يتحدد إذا كانت السنة محتاجة تتخلع ولا لأ.", OnEn: ": "),
        new("missing", ["Missing tooth"], "a missing tooth", "It means that this tooth is not in your mouth.",
            "سنة ناقصة", "معناه إن السنة دي مش موجودة في الفم.", ": ", ": "),
        new("unerupted", ["Impacted tooth", "Unerupted tooth"], "a tooth that has not come through the gum", "It is still under the gum, or something blocks its way.",
            "سنة لسه ما طلعتش من اللثة", "لسه تحت اللثة، أو في حاجة سادّة طريقها.", ": ", ": "),
        new("tenderness", ["Tenderness"], "tenderness", "It means that the place feels sore when it is touched or pressed.",
            "ألم مع اللمس أو الضغط", "معناه إن المكان بيوجع لما يتلمس أو يتضغط عليه.", Tooth: false),
        new("cold", ["Sensitivity to cold"], "sensitivity to cold", "It means that cold food, drinks or air hurt or feel unpleasant.",
            "حساسية من الساقع", "معناه إن الأكل أو الشرب الساقع بيوجع أو بيضايق.", Tooth: false),
        new("gingivitis", ["Gingival inflammation", "Gingivitis"], "inflamed gums", "The gums are irritated. They may look red or swollen, or bleed easily.",
            "التهاب في اللثة", "معناه إن اللثة متهيّجة، وممكن تبقى حمرا أو وارمة أو تنزف بسهولة.", Tooth: false),
        new("broken-restoration", ["Fractured restoration"], "a broken filling or crown", "A filling or crown that was placed earlier is cracked or broken.",
            "كسر في حشو أو طربوش قديم", "معناه إن الحشو أو الطربوش اللي اتعمل قبل كده فيه شرخ أو كسر.", Tooth: false),
        new("no-problem", ["No visible abnormality"], "no visible problem", "Nothing unusual was seen during the examination.",
            "مفيش مشكلة ظاهرة", "معناه إن الكشف ما ظهرش فيه حاجة غير طبيعية.", Tooth: false),
        new("pulp", ["Pulpal condition"], "a problem of the nerve inside the tooth (the pulp)", "The pulp is the soft living part inside the tooth that feels pain.",
            "مشكلة في عصب السنة", "العصب هو الجزء الحي الطري جوه السنة، وهو اللي بيحس بالألم."),
        new("gum", ["Periodontal condition"], "a gum condition", "It concerns the gums and the bone that hold the teeth.",
            "مشكلة في اللثة", "ليها علاقة باللثة والعضم اللي ماسكين الأسنان.", Tooth: false),
        new("bite", ["Occlusion / orthodontic"], "a question of how the teeth are lined up or meet", "It concerns the position of the teeth and the way the upper and lower teeth meet.",
            "ملاحظة على ترتيب الأسنان أو طريقة قفلتها", "ليها علاقة بمكان الأسنان وطريقة ما الأسنان اللي فوق واللي تحت بيقفلوا على بعض.", Tooth: false),
        new("preventive", ["Preventive review", "Preventive follow-up"], "a preventive check", "It is a visit to check your teeth and gums and help keep them healthy.",
            "كشف وقائي", "زيارة للكشف على الأسنان واللثة والمساعدة في الحفاظ عليهم.", Tooth: false),
        new("scaling", ["Cleaning / scaling", "Scaling", "Scaling and polishing", "Cleaning"], "a professional cleaning (scaling)", "Plaque and hard tartar are removed from the teeth.",
            "تنضيف جير", "بيتشال فيه الجير والبلاك من على الأسنان.", Tooth: false),
        new("root-planing", ["Scaling and root planing", "Deep cleaning"], "a deep cleaning under the gums (scaling and root planing)", "Plaque and hard tartar are removed from the teeth and from the roots, under the edge of the gums.",
            "تنضيف عميق تحت اللثة", "بيتشال فيه الجير والبلاك من على الأسنان والجذور تحت حافة اللثة.", Tooth: false),
        new("fluoride", ["Fluoride application", "Fluoride varnish"], "a fluoride treatment", "Fluoride is put on the teeth to help protect them from decay.",
            "فلورايد", "مادة بتتحط على الأسنان وبتساعد في حمايتها من التسوّس.", Tooth: false),
        new("denture", ["Denture", "Partial denture", "Complete denture"], "a removable denture", "It is a set of false teeth that can be taken out and put back.",
            "طقم أسنان متحرك", "أسنان صناعية ممكن تتشال وتتركّب تاني.", Tooth: false),
        new("braces", ["Orthodontic treatment", "Braces"], "braces (orthodontic treatment)", "Braces move the teeth into a better position.",
            "تقويم أسنان", "التقويم بيحرّك الأسنان لمكان أنسب.", Tooth: false),
    ];

    private static readonly Dictionary<string, Term> ByName = Terms.SelectMany(t => t.Names.Select(n => (Name: Norm(n), t))).ToDictionary(x => x.Name, x => x.t);

    /// <summary>The explained term with exactly this name or chart condition code, or null.</summary>
    public static Term? Find(string name) => ByName.GetValueOrDefault(Norm(name));
    /// <summary>The term of a chart condition code (caries, rct, …). "Other" has no explanation.</summary>
    public static Term? ForCondition(string code) => Terms.FirstOrDefault(t => t.Key == code);

    private static string Norm(string s) => Spaces().Replace(s.Trim().TrimEnd('.').ToLowerInvariant(), " ");
    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    /// <summary>"lower left back tooth (tooth 36)".</summary>
    public static string ToothEn(int tooth)
    {
        var (q, n) = (tooth / 10, tooth % 10);
        var side = (q % 4) switch { 1 => "upper right", 2 => "upper left", 3 => "lower left", _ => "lower right" };
        var name = Fdi.IsValidPrimary(tooth)
            ? n switch { <= 2 => "front baby tooth", 3 => "pointed baby tooth", _ => "back baby tooth" }
            : n switch { <= 2 => "front tooth", 3 => "pointed tooth", <= 5 => "small back tooth", <= 7 => "back tooth", _ => "wisdom tooth" };
        return $"{side} {name} (tooth {tooth})";
    }

    /// <summary>"الضرس الكبير اللي تحت على الشمال (رقم 36)".</summary>
    public static string ToothAr(int tooth)
    {
        var (q, n) = (tooth / 10, tooth % 10);
        var side = (q % 4) switch { 1 => "فوق على اليمين", 2 => "فوق على الشمال", 3 => "تحت على الشمال", _ => "تحت على اليمين" };
        var name = Fdi.IsValidPrimary(tooth)
            ? n switch { <= 2 => "السنة اللبنية الأمامية", 3 => "الناب اللبني", _ => "الضرس اللبني" }
            : n switch { <= 2 => "السنة الأمامية", 3 => "الناب", <= 5 => "الضرس الصغير", <= 7 => "الضرس الكبير", _ => "ضرس العقل" };
        return $"{name} اللي {side} (رقم {tooth})";
    }

    private static readonly string[] MonthsAr = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
    public static string DateEn(DateOnly d) => d.ToString("d MMMM yyyy", System.Globalization.CultureInfo.InvariantCulture);
    public static string DateAr(DateOnly d) => $"{d.Day} {MonthsAr[d.Month - 1]} {d.Year}";
}
