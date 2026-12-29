using Clinic.Domain;
using Microsoft.EntityFrameworkCore;

namespace DemoMonth;

/// <summary>What patients do at home: the forms before the first visit, messages, and "I am here".</summary>
public sealed partial class Player
{
    /// <summary>The mailbox of a portal account: an invented address, or a variant of a mailbox that whoever shows the demo can open.</summary>
    private string MailOf(Case c) => c.OwnMailbox is null ? c.Portal! : state.Mailbox is { } box ? box.Insert(box.IndexOf('@'), "+" + c.OwnMailbox) : $"{c.OwnMailbox}@example.test";

    private void AtHome(Case c)
    {
        if (c.Portal is null) return;
        var first = c.Visits[0];
        var link = c.Forms ? first.Booked.AddMinutes(3) : first.Leaves.AddMinutes(2);
        On(link, $"{c.Key}.home.0link", c, async () =>
        {
            var desk = await As(Desk(Here));
            await desk.Post($"/api/patients/{Id(c.Key)}/portal-links", new { email = MailOf(c), relationship = c.PortalAs, identityConfirmed = true, personName = c.PortalAs == "Self" ? null : c.Who.Carer, until = c.PortalAs == "Carer" ? "2027-10-31" : null, adultConfirmed = c.PortalAs != "Self" && c.PortalAs != "Carer" && c.Who.AgeOn(Today) >= 18 });
            state.Texts[c.Key + ".home"] = "linked";
            if (c.Forms) await desk.Post($"/api/patients/{Id(c.Key)}/forms", new { firstVisit = true, health = true, consentFormIds = Array.Empty<Guid>() });
        });
        if (!c.Forms) On(link.AddMinutes(4), $"{c.Key}.home.2share", c, async () => await Share(first, await As(first.Doctor)));
        var evening = DateTime.MinValue;
        if (c.Forms)
        {
            evening = DateOnly.FromDateTime(first.Booked).ToDateTime(new TimeOnly(20, 10 + c.Number % 40));
            if (evening <= link) evening = Awake(link.AddMinutes(20 + c.Number % 30), c); // booked late in the evening
            if (evening >= first.Arrives.AddMinutes(-30)) evening = first.Arrives.AddMinutes(-25);
            On(evening, $"{c.Key}.home.1forms", c, () => FillForms(c));
        }
        // Most people switch the emails on when they first look around, a few say no.
        var choice = Dice(c.Key + "/letters").NextDouble();
        if (c.OwnMailbox is not null || choice < 0.82)
            On(Awake(c.Forms ? (evening > link ? evening : link).AddMinutes(6) : first.Leaves.AddMinutes(48 + c.Number % 60), c), $"{c.Key}.home.3letters", c, async () =>
                await (await Patient(c)).Put("/api/portal/preferences", new { appointmentReminders = c.OwnMailbox is not null || choice < 0.74, clinicUpdates = c.OwnMailbox is not null || choice < 0.6 }));
        // In the evening after a visit they look at what the dentist has shared.
        foreach (var v in c.Visits.Where(v => v.Outcome == Outcome.Seen && Dice(v.Key + "/look").NextDouble() < 0.8))
            On(Awake(v.Leaves.AddMinutes(65 + v.Case.Number * 7 % 110), c), $"{v.Key}.look", c, () => Look(c));
        foreach (var v in c.Visits.Where(v => v.Outcome == Outcome.Seen && v.Number > 0 && Dice(v.Key + "/here").NextDouble() < 0.4))
            On(v.Arrives.AddMinutes(-1.5), $"{v.Key}.4here", c, async () => await (await Patient(c)).Post($"/api/portal/appointments/{Id(v.Key)}/arrived"));
        for (var n = 0; n < c.AtHome.Count; n++)
        {
            var (h, key) = (c.AtHome[n], $"{c.Key}.message.{n}");
            if (h.Visit >= c.Visits.Count) continue;
            var at = (h.On ?? c.Visits[h.Visit].Day.AddDays(h.Days)).ToDateTime(Clock.Time(h.At));
            if (at < c.Visits[0].Leaves) at = c.Visits[0].Leaves.AddMinutes(70 + c.Number % 50); // on the day of the visit: from home, after it
            On(at, key, c, async () => state.Ids[key] = (await (await Patient(c)).Post("/api/portal/messages", new { patientId = Id(c.Key), to = h.To, doctorId = h.To == "Doctor" ? Id("doctor." + c.Visits[h.Visit].Doctor) : (Guid?)null, subject = h.Subject, body = h.Body })).Id());
            var step = 0;
            foreach (var (who, later, text) in h.Answers ?? [])
            {
                at = at.AddMinutes(later);
                at = who == "patient" ? Awake(at, c) : AtWork(at, c.Number + step);
                On(at, $"{key}.{++step}", c, async () =>
                {
                    if (who == "patient") { var me = await Patient(c); await me.Get($"/api/portal/messages/{Id(key)}"); await me.Post($"/api/portal/messages/{Id(key)}/replies", new { body = text }); }
                    else if (!await host.Db(db => db.MessageThreads.Where(t => t.Id == Id(key)).Select(t => t.WaitingForClinic).FirstAsync())) return; // somebody has answered by hand
                    else { var staff = await As(who == "doctor" ? c.Visits[h.Visit].Doctor : Desk(Here)); await staff.Get($"/api/messages/{Id(key)}"); await staff.Post($"/api/messages/{Id(key)}/replies", new { body = text }); }
                });
            }
            if (h.Answers is not { Length: > 0 }) continue;
            On(Awake(at.AddMinutes(180), c), $"{key}.9read", c, async () => await (await Patient(c)).Get($"/api/portal/messages/{Id(key)}"));
            // After "thank you" there is nothing left to answer.
            if (h.Answers[^1].Who == "patient") On(AtWork(at.AddMinutes(25 + c.Number % 45), c.Number), $"{key}.8done", c, async () =>
            {
                var staff = await As(h.To == "Doctor" ? c.Visits[h.Visit].Doctor : Desk(Here));
                await staff.Get($"/api/messages/{Id(key)}");
                await staff.Post($"/api/messages/{Id(key)}/close");
            });
        }
    }

    /// <summary>People sleep: what falls into the night is done over breakfast.</summary>
    private static DateTime Awake(DateTime at, Case c) =>
        at.Hour is >= 8 and < 23 ? at : (at.Hour < 8 ? at.Date : at.Date.AddDays(1)).AddHours(8).AddMinutes(4 + c.Number % 50);

    /// <summary>The clinic answers when it is open: what arrives late waits until the next morning.</summary>
    private static DateTime AtWork(DateTime at, int n)
    {
        var day = DateOnly.FromDateTime(at);
        if (Planner.Open(day) && at.Hour is >= 9 and < 20) return at;
        return Planner.NextOpen(at.Hour < 9 ? day : day.AddDays(1)).ToDateTime(new TimeOnly(9, 8 + n % 50));
    }

    private readonly Dictionary<string, (Actor Actor, DateTime Until)> _homes = [];

    /// <summary>Signs in at home with the code from the letter, as everybody does.</summary>
    private async Task<Actor> Patient(Case c)
    {
        var mail = MailOf(c);
        if (_homes.TryGetValue(mail, out var known) && known.Until > Here) return known.Actor;
        var me = host.Person(c.Who.Name);
        await me.Post("/api/auth/patient/request-code", new { email = mail });
        clock.Tick(35_000);
        await me.Post("/api/auth/patient/verify", new { email = mail, code = host.Mail.CodeFor(mail) });
        _homes[mail] = (me, Here.AddMinutes(45));
        return me;
    }

    private async Task Look(Case c)
    {
        var (me, patient) = (await Patient(c), Id(c.Key));
        foreach (var shared in (await me.Get($"/api/portal/images?patientId={patient}")).EnumerateArray().Where(s => !s.GetProperty("opened").GetBoolean()).ToList())
            await me.Get($"/api/portal/images/{shared.Id()}/file");
        await me.Get($"/api/portal/explanations?patientId={patient}");
    }

    private async Task FillForms(Case c)
    {
        var me = await Patient(c);
        var h = c.Health;
        var asked = await me.Get($"/api/portal/forms?patientId={Id(c.Key)}");
        var signer = c.Who.Carer ?? c.Who.Name;
        var arabic = c.Number % 2 == 0;
        foreach (var form in asked.GetProperty("toDo").EnumerateArray().ToList())
        {
            var id = form.Id();
            clock.Tick(70_000);
            if (form.Str("kind") is "Health")
            {
                await me.Post("/api/portal/forms/health", new
                {
                    formId = id, patientId = Id(c.Key), signerName = signer, confirmed = true,
                    answers = new
                    {
                        allergyStatus = h.Allergy, allergies = h.Allergies, conditions = h.Conditions, medicines = h.Medicines.Select(m => $"{m.Name} {m.Dose}, {m.How}"),
                        bloodThinners = h.Conditions.Contains("Anticoagulant therapy") ? "Yes" : "No", pregnant = c.Who.Female && c.Who.AgeOn(Today) is > 15 and < 50 ? "No" : "NotApplicable", smoking = h == Medical.Smoker ? "Current" : "Never", notes = h.Notes,
                    },
                });
                state.Ids[c.Key + ".health"] = id;
            }
            else await me.Post($"/api/portal/forms/{id}/sign", new { signerName = signer, signature = Paper.Signature(signer), language = arabic ? "ar" : "en", agreed = true });
            state.Ids[c.Key + ".consent"] = id;
        }
    }

    private async Task ReviewForms(Visit v, Actor doctor)
    {
        var open = await host.Db(db => db.PatientForms.AsNoTracking().Where(f => f.PatientId == Id(v.Case.Key) && f.Kind == FormKind.Health && f.ReviewedAt == null && f.SubmittedAt != null).Select(f => new { f.Id, f.Version }).ToListAsync());
        foreach (var f in open) await doctor.Post($"/api/doctor/forms/{f.Id}/review", new { version = f.Version });
    }
}
