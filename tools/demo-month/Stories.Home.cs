namespace DemoMonth;

/// <summary>What people ask from home, in English and in Arabic, and what the clinic answers.</summary>
public static partial class Stories
{
    private sealed record Ask(string To, string Subject, string Body, string Answer, string? Thanks = null);

    private static readonly Ask[] ToTheDesk =
    [
        new("Desk", "Invoice for my employer", "Hello, my employer needs the invoice of my last visit. How do I get it?", "Good morning. Open Bills, choose the invoice and press Print. It has the clinic's name and your file number on it.", "Found it, thank you."),
        new("Desk", "Parking", "Is there parking near the clinic? I am coming by car this time.", "Yes, the public car park behind the building is five minutes on foot. Please plan a little extra time in the evening."),
        new("Desk", "New insurance card", "My insurance card was renewed this month. What do you need from me?", "Thank you for telling us. Please bring the new card to your next visit. We copy the number at the desk, it takes a minute."),
        new("Desk", "Paying by card", "Can I pay by card, or only in cash?", "Both, and also by transfer or mobile wallet. You see every receipt under Bills."),
        new("Desk", "A few minutes late", "I leave work at the last minute that day and may be ten minutes late. Is that a problem?", "Thank you for letting us know. We have written it down, please drive carefully.", "Thank you!"),
        new("Desk", "My sister wants to come too", "My sister would like to come to your clinic as well. Can I book for her?", "With pleasure. She can book online on our page, or call us so that we open a file with her own details."),
        new("Desk", "رقم التليفون الجديد", "السلام عليكم، غيّرت رقم الموبايل. أقدر أبعتهولكم هنا؟", "وعليكم السلام. من فضلك قول لنا الرقم الجديد في الزيارة الجاية ومعاك البطاقة، علشان نتأكد ونعدّله قدامك.", "تمام، شكرًا."),
        new("Desk", "إيصال الدفع", "لو سمحت محتاج إيصال بالمبلغ اللي دفعته المرة اللي فاتت.", "أهلًا بحضرتك. الإيصال موجود في صفحة الفواتير، افتح الفاتورة واضغط طباعة. ولو حابب نسخة ورق، هتلاقيها جاهزة في الاستقبال."),
        new("Desk", "التقسيط", "هل ينفع أقسّط باقي المبلغ؟", "أيوه ينفع. نتفق على عدد الأقساط في الزيارة الجاية، وهتشوف مواعيدها هنا في صفحة الفواتير.", "ممتاز، شكرًا ليكم."),
        new("Desk", "مرافق", "أمي هتيجي معايا الزيارة الجاية، فيه مكان انتظار؟", "أكيد، فيه صالة انتظار مكيفة ومصعد للدور بتاعنا. أهلًا بيكم."),
    ];

    private static readonly Ask[] AfterFilling =
    [
        new("Doctor", "Sensitive to cold", "Hello doctor, the tooth is sensitive to cold water since the filling. Is that normal?", "Hello, yes, this is common in the first two weeks and becomes less every day. Please call us at once if it hurts by itself, at night, or when you bite.", "It is already better, thank you."),
        new("Doctor", "الحشو", "دكتور، حاسس إن الحشو عالي شوية لما بقفل على سناني.", "أهلًا بحضرتك. ده بيحصل أحيانًا بعد ما البنج يروح. مر علينا في أي وقت من غير حجز، التظبيط بياخد خمس دقايق ومن غير بنج.", "تمام، هاجي بكرة إن شاء الله."),
    ];

    private static readonly Ask[] AfterRoots =
    [
        new("Doctor", "Sore when I chew", "The tooth is sore when I chew on it. It does not hurt otherwise.", "This is expected for three or four days after a root canal treatment. Please chew on the other side and take the pain relief we agreed on. If a swelling or fever starts, call us the same day.", "Understood, thank you doctor."),
        new("Doctor", "ألم بعد حشو العصب", "دكتور السن بيوجعني لما أمضغ عليه، ده طبيعي؟", "أيوه، ده متوقع أول تلات أو أربع أيام. امضغ على الناحية التانية وخد المسكن اللي اتفقنا عليه. لو حصل ورم أو سخونية كلمنا في نفس اليوم."),
    ];

    private static readonly Ask[] AfterSurgery =
    [
        new("Doctor", "Food after the extraction", "Good evening doctor, when can I eat normally again?", "Soft and lukewarm food today, on the other side. From tomorrow slowly back to normal. No straw and no smoking for three days, so that the wound stays closed.", "Thank you, I will be careful."),
        new("Doctor", "بعد الخلع", "دكتور، فيه طعم دم بسيط في بقي لحد دلوقتي، أقلق؟", "طعم خفيف في أول يوم عادي. لو فيه نزيف، عض على شاش نضيف نص ساعة من غير ما تشيله. لو النزيف كمل بعدها كلمنا فورًا.", "وقف الحمد لله، شكرًا يا دكتور."),
    ];

    private static readonly Ask[] AboutGums =
    [
        new("Doctor", "Bleeding with the small brushes", "My gums bleed a little when I use the small brushes. Should I stop?", "Please do not stop. A little blood in the first week is normal and shows where the gum is still inflamed. It becomes less every day.", "OK, I will continue."),
        new("Doctor", "الفرشاة بين السنان", "أستخدم الفرشاة الصغيرة كام مرة في اليوم؟", "مرة واحدة كل يوم كفاية، يفضّل بالليل قبل النوم. المهم إنها تبقى كل يوم."),
    ];

    private static readonly Ask[] AboutBraces =
    [
        new("Doctor", "A wire is poking my cheek", "The wire at the back is poking my cheek since yesterday.", "Please dry the wire and cover it with a small piece of the wax from your box. Come by today or tomorrow without a booking and we shorten it, it takes two minutes.", "The wax helps. I will come tomorrow."),
        new("Doctor", "Rubber bands", "I lost my rubber bands. Can I get new ones?", "Of course, a new bag is waiting for you at the desk. Please wear them again from tonight."),
    ];

    private static readonly Ask[] FromParents =
    [
        new("Doctor", "Still numb", "The lip is still numb after the visit. How long does this take?", "Two to three hours in children. Please only give soft food until then and watch that the lip is not bitten.", "All good now, thank you doctor."),
        new("Doctor", "معجون الأسنان", "دكتورة، أي معجون أحسن لسنه؟", "أي معجون فيه فلورايد، بكمية قد حبة البسلة، مرتين في اليوم. وحضرتك ساعديه في الغسيل بالليل.", "شكرًا جدًا يا دكتورة."),
    ];

    /// <summary>Some people use the clinic's page at home: they fill in the forms before the first visit and write when something is on their mind.</summary>
    public static void Home(Case c)
    {
        if (c.Portal is not null || c.Visits.Count < 2 || c.Visits[0].Outcome != Outcome.Seen) return;
        var child = c.Who.AgeOn(c.Start) < 16;
        if (!child && c.Who.Email is null) return;
        if (!c.Chance(child ? 0.16 : 0.3)) return;
        c.Portal = child ? Names.Mail(c.Who.Carer!) : c.Who.Email;
        if (child) (c.PortalAs, c.Who.Email) = ("Parent", c.Portal);
        c.Forms = c.Came == "phone" && c.Chance(0.7);
        for (var n = c.Chance(0.35) ? 2 : c.Chance(0.75) ? 1 : 0; n > 0; n--)
        {
            var visit = c.Between(0, Math.Min(2, c.Visits.Count - 1));
            var v = c.Visits[visit];
            if (v.Outcome != Outcome.Seen) continue;
            var done = v.Works.Where(w => w.Done).Select(w => w.Procedure).ToList();
            var about = child ? FromParents
                : v.Doctor == "omar" ? AboutBraces
                : done.Any(p => p.Contains("extraction", StringComparison.OrdinalIgnoreCase)) ? AfterSurgery
                : done.Any(p => p.StartsWith("Root canal treatment")) ? AfterRoots
                : done.Any(p => p.StartsWith("Composite")) ? AfterFilling
                : done.Any(p => p.StartsWith("Scaling")) ? AboutGums : ToTheDesk;
            var ask = c.One(c.Chance(0.55) ? about : ToTheDesk);
            if (c.AtHome.Any(h => h.Subject == ask.Subject)) continue;
            var at = Clock.Text(c.Between(10 * 4, 22 * 4) * 15 + c.Between(0, 14));
            var answers = new List<(string, int, string)> { (ask.To == "Desk" ? "desk" : "doctor", ask.To == "Desk" ? c.Between(9, 170) : c.Between(45, 1100), ask.Answer) };
            if (ask.Thanks is { } thanks && c.Chance(0.7)) answers.Add(("patient", c.Between(12, 400), thanks));
            c.Writes(visit, ask.To == "Desk" ? c.Between(1, 6) : c.Between(0, 3), at, ask.To, ask.Subject, ask.Body, [.. answers]);
        }
    }

    /// <summary>
    /// Life gets in the way: some people forget a visit or call it off, and come a few days later. The visit itself stays as it was told.
    /// </summary>
    public static void LifeGetsInTheWay(Case c)
    {
        if (c.AtHome.Count > 0) return; // messages refer to visits by their place
        for (var n = c.Visits.Count - 1; n >= 1; n--)
        {
            var v = c.Visits[n];
            if (v.Outcome != Outcome.Seen || c.Visits[n - 1].Outcome != Outcome.Seen || v.Urgent) continue;
            var roll = c.R.NextDouble();
            if (roll > 0.115) continue;
            var lost = new Visit(c, v.Doctor, v.Service, v.Minutes, v.Later, v.Reason);
            if (roll < 0.06) lost.Missed(); else lost.CalledOff(c.One("Ill", "Has to work", "Travelling", "The child is ill", "Asked for a later day", "No transport today"));
            c.Visits.Insert(n, lost);
            v.Later = c.Between(2, 9);
        }
    }
}
