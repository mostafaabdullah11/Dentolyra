using System.Globalization;
using System.Net;
using System.Text.RegularExpressions;
using Clinic.Domain;

namespace Clinic.Api.Services;

/// <summary>
/// The emails of the clinic, each in Arabic and in English: which of them the reader prefers is not known when it is sent.
/// Never the patient's name, the service or anything clinical, because other people may see the mailbox.
/// </summary>
public static class Letters
{
    /// <summary>Where the patient comes, calls or signs in. <paramref name="Portal"/> is null when the portal cannot be opened from home.</summary>
    public sealed record Place(string? Address, string? Phone, string? Portal)
    {
        /// <summary>The branch is named only when the clinic has several.</summary>
        public static Place Of(Branch b, bool several, string? portal) =>
            new(!several ? b.Address : b.Address is null ? b.Name : $"{b.Name}, {b.Address}", b.Phone, portal);
    }

    /// <summary>Between the two languages.</summary>
    private const string Line = "———";
    private static readonly CultureInfo Arabic = CultureInfo.GetCultureInfo("ar-EG"), English = CultureInfo.InvariantCulture;

    private static (string Subject, string Body) Both((string Subject, string Body) arabic, (string Subject, string Body) english) =>
        ($"{arabic.Subject} · {english.Subject}", $"{arabic.Body}\n\n{Line}\n\n{english.Body}");

    /// <summary>A one-time code. <c>OtpPurpose</c> says what it opens.</summary>
    public static (string Subject, string Body) Code(string purpose, string code, int minutes)
    {
        var reset = purpose == OtpPurpose.StaffReset;
        return Both(
            (reset ? "كلمة مرور جديدة" : "رمز الدخول",
                $"رمزك هو {code}\n\nينتهي خلال {minutes} {(minutes is >= 3 and <= 10 ? "دقائق" : "دقيقة")} ويُستخدم مرة واحدة. إذا لم تطلبه، فتجاهل هذه الرسالة."),
            (reset ? "Reset your Dentolyra staff password" : "Your Dentolyra sign-in code",
                $"Your one-time code is {code}.\n\nIt expires in {minutes} minutes and can be used once. If you did not request it, ignore this email."));
    }

    /// <summary>About one appointment (<see cref="NoticeKind"/>).</summary>
    public static (string Subject, string Body) Visit(string kind, Appointment a, ClinicTime time, Place place)
    {
        var at = time.ToLocal(a.StartsAt);
        var (recall, cancelled) = (kind == NoticeKind.Recall, kind == NoticeKind.Cancelled);

        string Body(CultureInfo culture, string lead, string closing, string date, string clock, string dentist, string reference, string address, string phone)
        {
            string?[] facts =
            [
                recall ? null : $"{date}: {at.ToString(culture == Arabic ? "dddd، d MMMM yyyy" : "dddd, d MMMM yyyy", culture)}",
                recall ? null : $"{clock}: {at.ToString("h:mm tt", culture)}",
                recall ? null : $"{dentist}: {a.Doctor.User.FullName}",
                recall ? null : $"{reference}: {a.Reference}",
                recall || cancelled || place.Address is null ? null : $"{address}: {place.Address}",
                // The mark keeps a number that starts with + in one piece inside Arabic text.
                place.Phone is null ? null : $"{phone}: \u200E{place.Phone}",
            ];
            return string.Join("\n\n", new[] { lead, string.Join("\n", facts.Where(f => f is not null)), closing }.Where(p => p.Length > 0));
        }

        var (subjectAr, leadAr, subject, lead) = kind switch
        {
            NoticeKind.Confirmed => ("تم تأكيد موعدك", "تم تأكيد موعدك.", "Your Dentolyra appointment is confirmed", "Your appointment is confirmed."),
            NoticeKind.Moved => ("موعدك في وقت جديد", "تم نقل موعدك. الوقت الجديد:", "Your Dentolyra appointment has a new time", "Your appointment was moved. The new time is:"),
            NoticeKind.Cancelled => ("تم إلغاء موعدك", "تم إلغاء هذا الموعد:", "Your Dentolyra appointment was cancelled", "This appointment was cancelled:"),
            NoticeKind.Reminder => ("تذكير بموعدك", "نذكّرك بموعدك.", "Reminder: your Dentolyra appointment", "This is a reminder of your appointment."),
            _ => ("حان وقت زيارتك القادمة", "اقترح طبيبك زيارة أخرى في هذه الفترة، ولم يُحجز موعد بعد.", "Time to book your next Dentolyra visit", "Your dentist suggested another visit around this time, and nothing is booked yet."),
        };
        var (callAr, call) = place.Portal is null
            ? ("اتصل بالعيادة.", "call the clinic.")
            : ($"اتصل بالعيادة أو سجّل الدخول إلى بوابة المريض: {place.Portal}", $"call the clinic or sign in to the patient portal: {place.Portal}");
        var (closingAr, closing) = recall
            ? ($"للحجز، {callAr}\n\nتصلك هذه الرسالة لأنك وافقت على تذكيرات المواعيد. لإيقافها، أخبر العيادة.", $"To book, {call}\n\nYou receive this because you agreed to appointment reminders. To stop them, tell the clinic.")
            : cancelled ? ($"لحجز موعد آخر، {callAr}", $"To book another time, {call}")
            : ($"أحضر بطاقة هويتك من فضلك. للتغيير أو الإلغاء، {callAr}", $"Please bring an ID. To change or cancel, {call}");
        return Both(
            (subjectAr, Body(Arabic, leadAr, closingAr, "التاريخ", "الوقت", "الطبيب", "رقم الحجز", "العنوان", "الهاتف")),
            (subject, Body(English, lead, closing, "Date", "Time", "Dentist", "Reference", "Address", "Phone")));
    }

    /// <summary>A new message or form. It does not say which, for the patient's privacy.</summary>
    public static (string Subject, string Body) Portal(string? portal)
    {
        var (whereAr, where) = portal is null ? ("", "") : ($" {portal}", $" {portal}");
        return Both(
            ("شيء جديد في انتظارك في البوابة", $"توجد رسالة جديدة أو نموذج لك.\n\nسجّل الدخول إلى بوابة المريض بهذا البريد لتراه.{whereAr} حفاظًا على خصوصيتك، لا تذكر هذه الرسالة موضوعه.\n\nتصلك هذه الرسالة لأن أخبار العيادة مفعّلة في ملفك في البوابة، ويمكنك إيقافها من هناك."),
            ("Something is waiting for you in the Dentolyra portal", $"There is a new message or a form for you.\n\nSign in to the patient portal with this email address to see it.{where} For your privacy, this email does not say what it is about.\n\nYou receive this because clinic updates are on in your portal profile. You can switch them off there."));
    }

    /// <summary>From the clinic's address to itself, when it is connected.</summary>
    public static (string Subject, string Body) Test() => Both(
        ("بريد العيادة يعمل", "هذه رسالة تجربة من Dentolyra.\n\nمن الآن تُرسل من هذا العنوان رموز الدخول ورسائل المواعيد والتذكيرات إلى المرضى."),
        ("Your Dentolyra email works", "This is a test message from Dentolyra.\n\nSign-in codes, appointment emails and reminders for patients are now sent from this address."));

    /// <summary>The same words for mail programs that show HTML, where every paragraph runs in the direction of its own language.</summary>
    public static string Html(string body) =>
        "<div style=\"font:16px/1.6 'Segoe UI',Tahoma,Arial,sans-serif;max-width:560px\">"
        + string.Concat(body.Split("\n\n").Select(p => p == Line
            ? "<hr style=\"border:0;border-top:1px solid #d9d6ea;margin:24px 0\">"
            : $"<p dir=\"{(p.FirstOrDefault() is >= '\u0600' and <= '\u06FF' ? "rtl" : "ltr")}\" style=\"margin:0 0 16px\">{Linked(WebUtility.HtmlEncode(p)).Replace("\n", "<br>")}</p>"))
        + "</div>";

    private static string Linked(string html) => Regex.Replace(html, @"https?://[^\s<]+", "<a href=\"$0\">$0</a>");
}
