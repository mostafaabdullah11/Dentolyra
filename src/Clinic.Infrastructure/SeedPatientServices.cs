using Clinic.Domain;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Infrastructure;

/// <summary>
/// Example consent forms for the demo clinic. Runs only on a database that was filled with demo data. The wording is an
/// illustration (marked "sample" everywhere it is shown): a real clinic publishes its own text after legal review.
/// </summary>
public static class SeedPatientServices
{
    public static async Task SeedAsync(ClinicDbContext db, ClinicTime time, CancellationToken ct = default)
    {
        if (!await db.Audit.AnyAsync(a => a.Action == "DemoSeeded", ct) || await db.ConsentForms.AnyAsync(ct)) return;
        ConsentForm Form(string title, string body, string titleAr, string bodyAr, bool first) => new()
        {
            FormKey = Guid.NewGuid(), Title = title, Body = body, TitleArabic = titleAr, BodyArabic = bodyAr, FirstVisit = first, Sample = true, PublishedAt = time.UtcNow,
        };
        db.ConsentForms.AddRange(
            Form("Use of my personal and health information", """
                The clinic keeps a record of my contact details, my health history, the examination and the treatment I receive.

                • The dentists who treat me and the front desk use this information to look after me.
                • The clinic does not give it to other people or companies unless I agree or the law requires it.
                • I can ask what is recorded about me and ask for mistakes to be corrected.

                I have read this and I agree that the clinic keeps and uses my information in this way.
                """, "استخدام بياناتي الشخصية والصحية", """
                تحتفظ العيادة بسجل يضم بيانات الاتصال الخاصة بي وتاريخي الصحي ونتائج الفحص والعلاج الذي أتلقاه.

                • يستخدم أطباء الأسنان المعالجون ومكتب الاستقبال هذه المعلومات لرعايتي.
                • لا تعطي العيادة هذه المعلومات لأشخاص أو جهات أخرى إلا بموافقتي أو إذا طلب القانون ذلك.
                • يحق لي أن أسأل عما هو مسجل عني وأن أطلب تصحيح الأخطاء.

                لقد قرأت ما سبق وأوافق على أن تحتفظ العيادة بمعلوماتي وتستخدمها بهذه الطريقة.
                """, first: true),
            Form("Dental examination and routine care", """
                I agree to a dental examination, including X-rays when my dentist finds them necessary, and to routine preventive care such as cleaning.

                • My dentist explains what is found and which treatments are possible before any other treatment starts.
                • I can ask questions and I can say no at any time.
                • For larger treatments the clinic asks for a separate agreement.
                """, "فحص الأسنان والرعاية الروتينية", """
                أوافق على إجراء فحص للأسنان، بما في ذلك الأشعة عندما يرى الطبيب أنها ضرورية، وعلى الرعاية الوقائية الروتينية مثل تنظيف الأسنان.

                • يشرح لي الطبيب نتائج الفحص والعلاجات الممكنة قبل بدء أي علاج آخر.
                • يمكنني طرح الأسئلة ويمكنني الرفض في أي وقت.
                • تطلب العيادة موافقة منفصلة للعلاجات الأكبر.
                """, first: true),
            Form("Removing a tooth", """
                My dentist has explained why this tooth should be removed, what else could be done, and what happens if nothing is done.

                • Pain, swelling and some bleeding are common for a few days.
                • Less often: infection, a dry socket, damage to a nearby tooth or filling, or numbness of the lip or tongue that can last for some time and very rarely stays.
                • I told the dentist about my illnesses, allergies and medicines, including blood thinners.

                My questions were answered and I agree to the removal of the tooth.
                """, "خلع سن", """
                شرح لي الطبيب سبب الحاجة إلى خلع هذه السن والبدائل الممكنة وما قد يحدث إذا لم يُجرَ أي علاج.

                • الألم والتورم والنزيف البسيط أمور شائعة لبضعة أيام.
                • أقل شيوعًا: العدوى، أو التهاب مكان الخلع، أو تضرر سن أو حشوة مجاورة، أو خدر في الشفة أو اللسان قد يستمر لفترة ونادرًا جدًا ما يكون دائمًا.
                • أخبرت الطبيب بأمراضي وحساسياتي وأدويتي، بما فيها مميعات الدم.

                تمت الإجابة عن أسئلتي وأوافق على خلع السن.
                """, first: false));
        await db.SaveChangesAsync(ct);
    }
}
