using System.Text.Json;

namespace DemoMonth;

/// <summary>What happens at the desk after a visit, and the money that follows: invoices, payments, instalments and claims.</summary>
public sealed partial class Player
{
    private static decimal Round(decimal amount, int to) => Math.Round(amount / to, MidpointRounding.AwayFromZero) * to;

    private (string Method, string? Reference) HowPaid(string key)
    {
        var d = Dice(key + "/how");
        return d.NextDouble() switch { < 0.44 => ("Cash", null), < 0.72 => ("Card", $"{d.Next(1000, 9999)} / {d.Next(100000, 999999)}"), < 0.9 => ("Mobile wallet", $"MW{d.Next(10000000, 99999999)}"), _ => ("Bank transfer", $"TRF{d.Next(100000, 999999)}") };
    }

    private async Task Pay(Actor by, Guid patient, Guid? invoice, decimal amount, string key, string? note = null)
    {
        if (amount <= 0) return;
        var (method, reference) = HowPaid(key);
        await by.Post("/api/billing/payments", new { patientId = patient, invoiceId = invoice, amount, method, reference, note, requestId = Fixed(key) });
    }

    private async Task CheckOut(Visit v)
    {
        var desk = await As(Desk(Here));
        await desk.Post($"/api/appointments/{Id(v.Key)}/check-out", new { version = await VersionOf(v.Key) });
        var c = v.Case;
        var patient = Id(c.Key);
        var account = await desk.Get($"/api/billing/patients/{patient}");
        var credit = account.GetProperty("balance").Num("credit");

        // What was left open last time comes first.
        foreach (var old in account.GetProperty("invoices").EnumerateArray().Where(i => i.Num("owed") > 0 && !state.Texts.ContainsKey("plan." + i.Id())))
            if (c.Pays != Pays.Late || Dice(v.Key + "/rest").NextDouble() < 0.45) await Pay(desk, patient, old.Id(), old.Num("owed"), $"{v.Key}/rest/{old.Id()}");

        var steps = account.GetProperty("unbilled").EnumerateArray().Select(u => u.Id("stepId")).ToArray();
        var fee = v.Number == 0 && v.NoCharge is null ? v.Service == "Emergency visit" ? "Emergency visit" : v.Service.EndsWith("consultation") ? "Dental consultation" : null : null;
        if (steps.Length > 0 || fee is not null)
        {
            var bill = await desk.Post("/api/billing/invoices", new { patientId = patient, stepIds = steps });
            var lines = bill.GetProperty("lines").EnumerateArray().Select(l => (object)new
            {
                id = (Guid?)l.Id(), description = l.Str("description"), tooth = l.Str("tooth") is { } t ? int.Parse(t) : (int?)null, quantity = l.GetProperty("quantity").GetInt32(), unitPrice = l.Num("unitPrice"), discount = l.Num("discount"), covered = l.GetProperty("covered").GetBoolean(),
                doctorId = l.Str("doctorId") is { } d ? Guid.Parse(d) : (Guid?)null, priceItemId = l.Str("priceItemId") is { } p ? Guid.Parse(p) : (Guid?)null, stepId = l.Str("stepId") is { } s ? Guid.Parse(s) : (Guid?)null,
            }).ToList();
            Guid? policy = bill.TryGetProperty("policy", out var pol) && pol.ValueKind == JsonValueKind.Object ? pol.Id() : null;
            if (fee is not null)
            {
                lines.Add(new { id = (Guid?)null, description = fee, tooth = (int?)null, quantity = 1, unitPrice = Shop.PriceOf(fee), discount = 0m, covered = true, doctorId = (Guid?)Id("doctor." + v.Doctor), priceItemId = (Guid?)Id("price." + fee), stepId = (Guid?)null });
                bill = await desk.Put($"/api/billing/invoices/{bill.Id()}", new { version = bill.Version(), note = (string?)null, policyId = policy, lines });
            }
            if (bill.Num("total") >= 1500 && Dice(v.Key + "/discount").NextDouble() < 0.09)
            {
                // A discount needs someone who may give one; the note says why.
                var youssef = await As("youssef");
                var cheaper = bill.GetProperty("lines").EnumerateArray().Select((l, n) => (object)new
                {
                    id = (Guid?)l.Id(), description = l.Str("description"), tooth = l.Str("tooth") is { } t ? int.Parse(t) : (int?)null, quantity = l.GetProperty("quantity").GetInt32(), unitPrice = l.Num("unitPrice"), discount = Round(l.Num("unitPrice") * 0.1m, 10), covered = l.GetProperty("covered").GetBoolean(),
                    doctorId = l.Str("doctorId") is { } d ? Guid.Parse(d) : (Guid?)null, priceItemId = l.Str("priceItemId") is { } p ? Guid.Parse(p) : (Guid?)null, stepId = l.Str("stepId") is { } s ? Guid.Parse(s) : (Guid?)null,
                }).ToList();
                bill = await youssef.Put($"/api/billing/invoices/{bill.Id()}", new { version = bill.Version(), note = c.Number % 2 == 0 ? "Family discount 10%" : "Opening offer 10%", policyId = policy, lines = cheaper });
            }
            bill = await Issue(desk, bill);
            if (v.Number == 0 && c.Number % 41 == 0) state.Texts["mistake." + c.Key] = bill.Id().ToString();
            var id = bill.Id();
            var owed = bill.GetProperty("balance").Num("owed");
            if (credit > 0 && owed > 0)
            {
                var use = Math.Min(credit, owed);
                await desk.Post($"/api/billing/invoices/{id}/use-credit", new { amount = use, requestId = Fixed($"{v.Key}/credit") });
                owed -= use;
            }
            if (owed > 0) switch (c.Pays)
            {
                case Pays.Half when owed >= 800: await Pay(desk, patient, id, Round(owed / 2, 50), $"{v.Key}/half"); break;
                case Pays.Late when owed >= 500: break;
                case Pays.Plan when owed >= 4000: await Agree(desk, v, patient, id, owed); break;
                default: await Pay(desk, patient, id, owed, $"{v.Key}/full"); break;
            }
        }
        if (c.Pays == Pays.Advance && v.Orders.FirstOrDefault(o => o.Work is "Crown" or "Bridge" or "Implant crown" or "Full denture" or "Partial denture" or "Inlay or onlay") is { } order)
        {
            var name = order.Work is "Full denture" or "Partial denture" ? "Denture fitted" : order.Work;
            await Pay(desk, patient, null, Round(Shop.PriceOf(name) * (c.Cover is { } cover ? 1 - cover.Percent / 100 : 1) / 2, 50), $"{v.Key}/advance", $"Advance for the {order.Work.ToLowerInvariant()}");
        }
    }

    private async Task<JsonElement> Issue(Actor desk, JsonElement bill)
    {
        try { return await desk.Post($"/api/billing/invoices/{bill.Id()}/issue", new { version = bill.Version() }); }
        catch (Refused r) when (r.Status == 409)
        {
            // The insurer's yearly limit changed the shares: look at the new amounts and issue again.
            var again = await desk.Get($"/api/billing/invoices/{bill.Id()}");
            return await desk.Post($"/api/billing/invoices/{bill.Id()}/issue", new { version = again.Version() });
        }
    }

    /// <summary>A first payment today and the rest in equal monthly parts.</summary>
    private async Task Agree(Actor desk, Visit v, Guid patient, Guid invoice, decimal owed)
    {
        var first = Round(owed * 0.25m, 100);
        await Pay(desk, patient, invoice, first, $"{v.Key}/first");
        var rest = owed - first;
        var months = rest >= 15000 ? 8 : rest >= 7000 ? 5 : 3;
        var part = Round(rest / months, 50);
        var parts = Enumerable.Range(1, months).Select(n => (Due: Planner.NextOpen(v.Day.AddMonths(n)), Amount: n == months ? rest - part * (months - 1) : part)).ToList();
        await desk.Post($"/api/billing/invoices/{invoice}/plan", new { installments = parts.Select(p => new { dueOn = p.Due.Iso(), amount = p.Amount }) });
        state.Texts["plan." + invoice] = v.Case.Key + "|" + string.Join(';', parts.Select(p => $"{p.Due.Iso()}={p.Amount}"));
    }

    /// <summary>Most people pay their part on the day, some a week late, a few have to be called.</summary>
    private async Task PartsDue()
    {
        foreach (var (key, plan) in state.Texts.Where(t => t.Key.StartsWith("plan.")).OrderBy(t => t.Key).ToList())
        {
            var invoice = Guid.Parse(key[5..]);
            var (patient, rest) = (plan[..plan.IndexOf('|')], plan[(plan.IndexOf('|') + 1)..]);
            foreach (var part in rest.Split(';'))
            {
                var due = DateOnly.Parse(part[..10]);
                var amount = decimal.Parse(part[11..]);
                var habit = Dice($"{patient}/{part}").NextDouble();
                var on = habit < 0.78 ? due : habit < 0.92 ? due.AddDays(8) : due.AddDays(40);
                if (Planner.NextOpen(on) == Today) await Pay(await As(Desk(Here)), Id(patient), invoice, amount, $"{patient}/part/{part}", "Monthly part");
            }
        }
    }

    /// <summary>Once a week somebody calls the people who still owe something for a while.</summary>
    private async Task CallAboutDebts()
    {
        var youssef = await As("youssef");
        var open = await youssef.Get("/api/billing/invoices?show=open");
        foreach (var i in open.GetProperty("items").EnumerateArray())
        {
            var id = i.Id();
            if (state.Texts.ContainsKey("plan." + id) || DateOnly.Parse(i.Str("date")!) > Today.AddDays(-11)) continue;
            if (Dice($"{i.Str("number")}/{Today.Iso()}").NextDouble() < 0.42) await Pay(youssef, i.GetProperty("patient").Id(), id, i.Num("owed"), $"debt/{id}", "Paid after a reminder call");
        }
    }

    /// <summary>Claims go out twice a week; insurers answer after a week or two and pay some days later.</summary>
    private async Task Claims()
    {
        var youssef = await As("youssef");
        foreach (var claim in (await youssef.Get("/api/insurance/claims?show=toSend")).GetProperty("items").EnumerateArray())
        {
            if (DateOnly.Parse(claim.Str("createdOn")!) >= Today && Today.DayNumber % 2 == 0) continue; // today's papers wait for the next round
            await youssef.Post($"/api/insurance/claims/{claim.Id()}/sent", new { on = Today.Iso(), reference = $"{string.Concat(claim.Str("company")!.Split(' ').Select(x => x[0]))}-{Dice(claim.Str("number")!).Next(100000, 999999)}", version = claim.Version() });
        }
        foreach (var claim in (await youssef.Get("/api/insurance/claims?show=waiting")).GetProperty("items").EnumerateArray())
        {
            var d = Dice(claim.Str("number")!);
            var (wait, luck, pays) = (d.Next(7, 16), d.NextDouble(), d.Next(4, 11));
            var (id, amount) = (claim.Id(), claim.Num("amount"));
            if (claim.Str("status") == "Sent")
            {
                if (DateOnly.Parse(claim.Str("sentOn")!).AddDays(wait) > Today || luck > 0.94) continue; // a few are never answered: they turn up as late
                var approved = luck < 0.05 ? 0 : luck < 0.17 ? Round(amount * 0.8m, 10) : amount;
                await youssef.Post($"/api/insurance/claims/{id}/answer", new { on = Today.Iso(), approved, reference = (string?)null, note = approved == 0 ? "The policy does not cover this treatment." : approved < amount ? "Their price list is lower than ours." : null, version = claim.Version() });
                if (approved < amount) await youssef.Post($"/api/insurance/claims/{id}/shortfall", new { amount = amount - approved, to = luck < 0.05 ? "patient" : "clinic", reason = luck < 0.05 ? "Turned down by the insurer, the patient agreed to pay" : "Difference to the insurer's price list", requestId = Fixed($"short/{id}") });
            }
            else if (claim.Str("answeredOn") is { } answered && DateOnly.Parse(answered).AddDays(pays) <= Today && claim.Num("owed") > 0)
                await youssef.Post($"/api/insurance/claims/{id}/payment", new { amount = claim.Num("owed"), method = "Bank transfer", reference = $"INS{d.Next(100000, 999999)}", requestId = Fixed($"insurer/{id}") });
        }
    }

    /// <summary>One line was charged by mistake: corrected with a credit note, and the money given back.</summary>
    private async Task CorrectMistakes()
    {
        foreach (var (key, text) in state.Texts.Where(t => t.Key.StartsWith("mistake.")).ToList())
        {
            state.Texts.Remove(key);
            var youssef = await As("youssef");
            var invoice = await youssef.Get($"/api/billing/invoices/{text}");
            if (invoice.Str("status") != "Paid" || invoice.Num("total") < 600) continue;
            var patient = invoice.GetProperty("patient").Id();
            await youssef.Post($"/api/billing/invoices/{text}/credit-note", new { amount = 200m, reason = "Price of last month was used by mistake", requestId = Fixed(text + "/note") });
            var credit = (await youssef.Get($"/api/billing/patients/{patient}")).GetProperty("balance").Num("credit");
            if (credit > 0) await youssef.Post("/api/billing/refunds", new { patientId = patient, paymentId = (Guid?)null, amount = credit, method = "Cash", reference = (string?)null, reason = "Difference paid back at the desk", requestId = Fixed(text + "/back") });
        }
    }
}
