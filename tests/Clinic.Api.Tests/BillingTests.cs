using System.Net;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Clinic.Api.Tests;

/// <summary>Shared steps for the business tests: finished work, invoices and the Manager, always through the real API.</summary>
public sealed class Business(ClinicApiFactory f)
{
    public Flow Flow { get; } = new(f);
    public Task<Api> Manager() => f.Staff(SeedBusiness.ManagerEmail);

    /// <summary>A new patient with a signed visit in which Dr. Layla finished these procedures.</summary>
    public async Task<Guid> Treated(params string[] procedures)
    {
        var patient = await Flow.NewPatient("Billing");
        await Treat(patient, procedures);
        return patient;
    }

    public async Task Treat(Guid patient, params string[] procedures) =>
        await Flow.Visit(await f.Doctor(), await Flow.Book(patient, Flow.LaylaName, 1), Flow.Draft([.. procedures.Select(p => new { procedure = p, tooth = (int?)null, status = "Completed", shared = false })]));

    public async Task<JsonElement> Account(Guid patient) => await (await f.Reception()).Json($"/api/billing/patients/{patient}");

    public async Task<JsonElement> Draft(Guid patient)
    {
        var steps = (await Account(patient)).GetProperty("unbilled").Items().Select(w => w.Id("stepId")).ToArray();
        var res = await (await f.Reception()).Post("/api/billing/invoices", new { patientId = patient, stepIds = steps });
        Assert.True(res.StatusCode == HttpStatusCode.Created, await res.Content.ReadAsStringAsync());
        return await Api.Body(res);
    }

    public async Task<JsonElement> Issue(JsonElement draft)
    {
        var res = await (await f.Reception()).Post($"/api/billing/invoices/{draft.Id()}/issue", new { version = draft.Version() });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        return await Api.Body(res);
    }

    public async Task<(Guid Patient, JsonElement Invoice)> Issued(params string[] procedures)
    {
        var patient = await Treated(procedures);
        return (patient, await Issue(await Draft(patient)));
    }

    public async Task<JsonElement> Pay(Guid patient, Guid? invoice, decimal amount, Api? by = null)
    {
        var res = await (by ?? await f.Reception()).Post("/api/billing/payments", new { patientId = patient, invoiceId = invoice, amount, method = "Cash", requestId = Guid.NewGuid() });
        Assert.True(res.StatusCode == HttpStatusCode.Created, await res.Content.ReadAsStringAsync());
        return await Api.Body(res);
    }

    public async Task<T> Db<T>(Func<ClinicDbContext, Task<T>> read)
    {
        using var scope = f.Services.CreateScope();
        return await read(scope.ServiceProvider.GetRequiredService<ClinicDbContext>());
    }

    public ClinicTime Time => f.Services.GetRequiredService<ClinicTime>();
    public string Day(int days) => Time.Today.AddDays(days).ToString("yyyy-MM-dd");
}

public static class BusinessJson
{
    public static decimal Num(this JsonElement e, string name) => e.GetProperty(name).GetDecimal();
    public static uint Version(this JsonElement e) => e.GetProperty("version").GetUInt32();
    public static async Task<string> Problem(this HttpResponseMessage res) => await res.Content.ReadAsStringAsync();
}

[Collection("db")]
public sealed class BillingTests(ClinicApiFactory f)
{
    private readonly Business _b = new(f);

    [Fact]
    public async Task Finished_work_becomes_an_invoice_once_and_is_paid_refunded_corrected_and_cancelled()
    {
        var reception = await f.Reception();
        var manager = await _b.Manager();
        var patient = await _b.Treated("Simple extraction", "Composite restoration");
        var unbilled = (await _b.Account(patient)).GetProperty("unbilled").Items().ToList();
        Assert.Equal([700m, 1200m], unbilled.Select(w => w.Num("price")).Order());

        var draft = await _b.Draft(patient);
        Assert.Equal(1900m, draft.Num("total"));
        Assert.Equal(JsonValueKind.Null, draft.GetProperty("number").ValueKind);
        // The same work cannot go on a second invoice, not even as a draft.
        Assert.Equal(HttpStatusCode.Conflict, (await reception.Post("/api/billing/invoices", new { patientId = patient, stepIds = unbilled.Select(w => w.Id("stepId")) })).StatusCode);
        Assert.Equal(0m, (await _b.Account(patient)).GetProperty("balance").Num("owed")); // a draft is not a debt

        var invoice = await _b.Issue(draft);
        var id = invoice.Id();
        Assert.StartsWith("INV-", invoice.Str("number"));
        Assert.Equal(invoice.Str("number"), (await _b.Issue(draft)).Str("number")); // pressed twice
        Assert.Equal(1900m, (await _b.Account(patient)).GetProperty("balance").Num("owed"));

        // More than owed is refused; the same click twice is recorded once; the same click with another amount is refused.
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post("/api/billing/payments", new { patientId = patient, invoiceId = id, amount = 2000, method = "Cash" })).StatusCode);
        var request = Guid.NewGuid();
        var first = await reception.Post("/api/billing/payments", new { patientId = patient, invoiceId = id, amount = 500.50m, method = "Card", reference = "slip 12", requestId = request });
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        var again = await reception.Post("/api/billing/payments", new { patientId = patient, invoiceId = id, amount = 500.50m, method = "Card", reference = "slip 12", requestId = request });
        var payment = (await Api.Body(first)).Id("paymentId");
        Assert.Equal(payment, (await Api.Body(again)).Id("paymentId"));
        Assert.Equal(HttpStatusCode.Conflict, (await reception.Post("/api/billing/payments", new { patientId = patient, invoiceId = id, amount = 600, method = "Card", requestId = request })).StatusCode);
        Assert.Equal(1399.50m, (await reception.Json($"/api/billing/invoices/{id}")).GetProperty("balance").Num("owed"));

        // Refunds and corrections need their own permission and a reason, and cannot exceed what was paid.
        object Refund(decimal amount, Guid? of) => new { patientId = patient, paymentId = of, amount, method = "Cash", reason = "Paid twice by mistake", requestId = Guid.NewGuid() };
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/billing/refunds", Refund(100, payment))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/billing/refunds", Refund(500.51m, payment))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/billing/refunds", new { patientId = patient, paymentId = payment, amount = 10, method = "Cash" })).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await manager.Post("/api/billing/refunds", Refund(200.50m, payment))).StatusCode);
        Assert.Equal(1600m, (await reception.Json($"/api/billing/invoices/{id}")).GetProperty("balance").Num("owed"));

        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post($"/api/billing/invoices/{id}/credit-note", new { amount = 100, reason = "Agreed price" })).StatusCode);
        // 1600 owed + 300 paid: a credit note of 1700 clears the debt and turns 100 of the money into credit.
        var noted = await Api.Body(await manager.Post($"/api/billing/invoices/{id}/credit-note", new { amount = 1700, reason = "Agreed lower price", requestId = Guid.NewGuid() }));
        Assert.Equal((0m, 200m, 100m), (noted.GetProperty("balance").Num("owed"), noted.GetProperty("balance").Num("charged"), noted.Num("credit")));
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post($"/api/billing/invoices/{id}/credit-note", new { amount = 200.01m, reason = "Too much now" })).StatusCode);

        var cancelled = await Api.Body(await manager.Post($"/api/billing/invoices/{id}/cancel", new { reason = "Wrong patient file" }));
        Assert.Equal(("Void", 0m, 300m), (cancelled.Str("status"), cancelled.GetProperty("balance").Num("charged"), cancelled.Num("credit")));
        Assert.Equal(2, (await _b.Account(patient)).GetProperty("unbilled").GetArrayLength()); // the work can be billed again
        // The money is credit now: the old payment cannot be refunded again, the credit can, and only once.
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Post("/api/billing/refunds", Refund(300, payment))).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await manager.Post("/api/billing/refunds", Refund(300, null))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/billing/refunds", Refund(0.01m, null))).StatusCode);

        // Nothing disappeared: the account still tells the whole story, and everything adds up to zero.
        var account = await _b.Account(patient);
        Assert.Equal(["Refund", "Void", "CreditNote", "Refund", "Payment", "Invoice"], account.GetProperty("entries").Items().Select(e => e.GetProperty("entry").Str("kind")));
        Assert.Equal(0m, account.GetProperty("entries").Items().Sum(e => e.GetProperty("entry").Num("cash")));
        Assert.Equal((0m, 0m), (account.GetProperty("balance").Num("owed"), account.GetProperty("balance").Num("credit")));
    }

    [Fact]
    public async Task Two_desks_cannot_take_or_give_back_the_same_money_twice()
    {
        var (patient, invoice) = await _b.Issued("Simple extraction");
        var desks = new[] { await f.Reception(), await f.Reception(), await _b.Manager(), await _b.Manager() };
        var paid = await Task.WhenAll(desks.Select(d => d.Post("/api/billing/payments", new { patientId = patient, invoiceId = invoice.Id(), amount = 700, method = "Cash", requestId = Guid.NewGuid() })));
        Assert.Single(paid, r => r.StatusCode == HttpStatusCode.Created);
        var payment = (await Api.Body(paid.First(r => r.StatusCode == HttpStatusCode.Created))).Id("paymentId");

        var manager = await _b.Manager();
        var back = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => manager.Post("/api/billing/refunds", new { patientId = patient, paymentId = payment, amount = 400, method = "Cash", reason = "Returned to patient", requestId = Guid.NewGuid() })));
        Assert.Single(back, r => r.StatusCode == HttpStatusCode.Created); // 4 × 400 of 700
        Assert.Equal(400m, (await _b.Account(patient)).GetProperty("balance").Num("owed"));
    }

    [Fact]
    public async Task Printed_numbers_have_no_gaps_even_when_issued_together()
    {
        var drafts = new List<JsonElement>();
        var reception = await f.Reception();
        var price = (await reception.Json("/api/business/prices")).Items().First(p => p.Str("name") == "Dental consultation").Id();
        for (var i = 0; i < 6; i++)
        {
            var draft = await Api.Body(await reception.Post("/api/billing/invoices", new { patientId = await _b.Flow.NewPatient("Number") }));
            drafts.Add(await Api.Body(await reception.Put($"/api/billing/invoices/{draft.Id()}", new { version = draft.Version(), lines = new[] { new { description = "Dental consultation", quantity = 1, unitPrice = 300, discount = 0, covered = true, priceItemId = price } } })));
        }
        // An empty invoice is refused and must not use up a number.
        var empty = await Api.Body(await reception.Post("/api/billing/invoices", new { patientId = await _b.Flow.NewPatient("Number") }));
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post($"/api/billing/invoices/{empty.Id()}/issue", new { version = empty.Version() })).StatusCode);
        var numbers = (await Task.WhenAll(drafts.Select(_b.Issue))).Select(i => int.Parse(i.Str("number")[9..])).Order().ToList();
        Assert.Equal(Enumerable.Range(numbers[0], 6), numbers);
    }

    [Fact]
    public async Task The_database_itself_refuses_changed_or_unbalanced_money_records()
    {
        var (patient, invoice) = await _b.Issued("Simple extraction");
        await _b.Pay(patient, invoice.Id(), 100);
        async Task<string> Sql(FormattableString sql)
        {
            var ex = await Assert.ThrowsAnyAsync<PostgresException>(() => _b.Db(db => db.Database.ExecuteSqlAsync(sql)));
            return ex.SqlState + " " + ex.MessageText;
        }
        var id = invoice.Id();
        Assert.Contains("immutable", await Sql($"UPDATE clinic.\"LedgerEntries\" SET \"Cash\" = 1 WHERE \"PatientId\" = {patient}"));
        Assert.Contains("immutable", await Sql($"DELETE FROM clinic.\"LedgerEntries\" WHERE \"PatientId\" = {patient}"));
        Assert.Contains("immutable", await Sql($"UPDATE clinic.\"Invoices\" SET \"Total\" = 1 WHERE \"Id\" = {id}"));
        Assert.Contains("immutable", await Sql($"DELETE FROM clinic.\"Invoices\" WHERE \"Id\" = {id}"));
        Assert.Contains("immutable", await Sql($"UPDATE clinic.\"InvoiceLines\" SET \"UnitPrice\" = 1, \"Total\" = 1 WHERE \"InvoiceId\" = {id}"));
        var staff = await _b.Db(db => db.StaffUsers.Select(u => u.Id).FirstAsync());
        Task<string> Insert(string kind, decimal charge, decimal owed, decimal cash, decimal credit) => Sql($"""
            INSERT INTO clinic."LedgerEntries" ("Id", "Kind", "PatientId", "InvoiceId", "BranchId", "At", "By", "Charge", "Owed", "InsurerOwed", "Cash", "Credit", "Method")
            VALUES (gen_random_uuid(), {kind}, {patient}, {id}, {Branch.MainId}, now(), {staff}, {charge}, {owed}, 0, {cash}, {credit}, {(cash == 0 ? null : "Cash")})
            """);
        Assert.Contains("ck_ledger_balanced", await Insert("Payment", 0, 0, 50, 0));
        Assert.Contains("balance", await Insert("Payment", 0, -601, 601, 0)); // 600 is owed
        Assert.Contains("balance", await Insert("CreditUsed", 0, -10, 0, -10)); // no credit
    }

    [Fact]
    public async Task Only_list_prices_without_the_price_permission()
    {
        var reception = await f.Reception();
        var manager = await _b.Manager();
        var draft = await _b.Draft(await _b.Treated("Simple extraction"));
        var line = draft.GetProperty("lines")[0];
        object Save(JsonElement i, decimal price, decimal discount) => new
        {
            version = i.Version(),
            lines = new[] { new { id = line.Id(), description = line.Str("description"), quantity = 1, unitPrice = price, discount, covered = true, doctorId = line.Id("doctorId"), priceItemId = line.Id("priceItemId"), stepId = line.Id("stepId") } },
        };
        var url = $"/api/billing/invoices/{draft.Id()}";
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Put(url, Save(draft, 650, 0))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Put(url, Save(draft, 700, 50))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Put(url, Save(draft, 700, 700.01m))).StatusCode); // more than the line
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Put(url, Save(draft, 700, 0.001m))).StatusCode); // not money
        var discounted = await Api.Body(await manager.Put(url, Save(draft, 700, 50)));
        Assert.Equal(650m, discounted.Num("total"));
        // Reception may keep the manager's discount when saving something else, and someone with an old copy is told so.
        Assert.Equal(HttpStatusCode.OK, (await reception.Put(url, Save(discounted, 700, 50))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Put(url, Save(discounted, 700, 0))).StatusCode);

        // Work nobody priced is named, never billed at an invented price; only the manager may say "no charge".
        var other = await _b.Treated("Other");
        var step = (await _b.Account(other)).GetProperty("unbilled")[0].Id("stepId");
        var res = await reception.Post("/api/billing/invoices", new { patientId = other, stepIds = new[] { step } });
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        Assert.Contains("No price yet", await res.Problem());
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/billing/no-charge", new { stepId = step, reason = "Part of the check-up" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await manager.Post("/api/billing/no-charge", new { stepId = step, reason = "Part of the check-up" })).StatusCode);
        Assert.Equal(0, (await _b.Account(other)).GetProperty("unbilled").GetArrayLength());
    }

    [Fact]
    public async Task Advance_payments_are_credit_that_pays_a_later_invoice()
    {
        var reception = await f.Reception();
        var (patient, invoice) = await _b.Issued("Simple extraction");
        await _b.Pay(patient, null, 1000);
        Assert.Equal((700m, 1000m), ((await _b.Account(patient)).GetProperty("balance").Num("owed"), (await _b.Account(patient)).GetProperty("balance").Num("credit")));
        var url = $"/api/billing/invoices/{invoice.Id()}/use-credit";
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(url, new { amount = 701 })).StatusCode);
        var request = Guid.NewGuid();
        await reception.Post(url, new { amount = 700, requestId = request });
        var after = await Api.Body(await reception.Post(url, new { amount = 700, requestId = request }));
        Assert.Equal(("Paid", 300m), (after.Str("status"), after.Num("credit")));
    }

    [Fact]
    public async Task Payment_plans_add_up_and_follow_the_payments()
    {
        var reception = await f.Reception();
        var (patient, invoice) = await _b.Issued("Composite restoration");
        var url = $"/api/billing/invoices/{invoice.Id()}/plan";
        object Plan(params (int Days, decimal Amount)[] parts) => new { installments = parts.Select(p => new { dueOn = _b.Day(p.Days), amount = p.Amount }) };
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(url, Plan((0, 400), (30, 400)))).StatusCode); // 1200 is owed
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(url, Plan((30, 600), (30, 600)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(url, Plan((-1, 600), (30, 600)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(url, Plan((0, 1200)))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await reception.Post(url, Plan((0, 400), (30, 400), (60, 400)))).StatusCode);
        Assert.Contains((await reception.Json("/api/billing/installments")).Items(), i => i.Id("invoiceId") == invoice.Id() && i.Num("left") == 400m);

        await _b.Pay(patient, invoice.Id(), 500);
        string States(JsonElement i) => string.Join(",", i.GetProperty("plan").GetProperty("installments").Items().Select(p => $"{p.Str("state")}:{p.Num("left"):0}"));
        Assert.Equal("Paid:0,PartlyPaid:300,Due:400", States(await reception.Json($"/api/billing/invoices/{invoice.Id()}")));
        // A new agreement replaces the old one (both are kept); cancelling the invoice ends it.
        Assert.Equal("Due:350,Due:350", States(await Api.Body(await reception.Post(url, Plan((10, 350), (40, 350))))));
        await (await _b.Manager()).Post($"/api/billing/invoices/{invoice.Id()}/cancel", new { reason = "Treatment stopped" });
        Assert.Equal(2, await _b.Db(db => db.PaymentPlans.CountAsync(p => p.InvoiceId == invoice.Id() && p.EndedAt != null)));
    }

    [Fact]
    public async Task Insurance_share_claim_and_shortfall_are_tracked_to_the_last_pound()
    {
        var reception = await f.Reception();
        var manager = await _b.Manager();
        var company = (await Api.Body(await manager.Post("/api/insurance/companies", new { name = $"Insurer {Guid.NewGuid():N}"[..20], paymentDays = 1 }))).Id();
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/insurance/companies", new { name = "Not allowed", paymentDays = 30 })).StatusCode);

        var patient = await _b.Treated("Composite restoration");
        object Policy(decimal percent, decimal? limit, string? validTo = null) => new { patientId = patient, companyId = company, memberNumber = "M-1", coverPercent = percent, yearlyLimit = limit, validTo };
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post("/api/insurance/policies", Policy(101, null))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post("/api/insurance/policies", Policy(50, null, _b.Day(-1)))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await reception.Post("/api/insurance/policies", Policy(70, 1000))).StatusCode);

        // 70% of 1200 = 840 of the yearly 1000. A second draft made at the same time still shows 490, but only 160 is left.
        var first = await _b.Draft(patient);
        Assert.Equal(840m, first.Num("insurerShare"));
        await _b.Treat(patient, "Simple extraction");
        var second = await _b.Draft(patient);
        Assert.Equal(490m, second.Num("insurerShare"));
        var invoice = await _b.Issue(first);
        var surprise = await reception.Post($"/api/billing/invoices/{second.Id()}/issue", new { version = second.Version() });
        Assert.Equal(HttpStatusCode.Conflict, surprise.StatusCode);
        Assert.Contains("160.00", await surprise.Problem());
        var checkedAgain = await reception.Json($"/api/billing/invoices/{second.Id()}");
        Assert.Equal(("Draft", 160m), (checkedAgain.Str("status"), checkedAgain.Num("insurerShare")));

        Assert.Equal((360m, 840m), (invoice.GetProperty("balance").Num("owed"), invoice.GetProperty("balance").Num("insurerOwed")));
        var claim = invoice.GetProperty("claim").Id();
        var url = $"/api/insurance/claims/{claim}";
        async Task<uint> Version() => (await reception.Json(url)).GetProperty("claim").Version();
        Assert.Equal(HttpStatusCode.Conflict, (await reception.Post(url + "/payment", new { amount = 10, method = "Bank transfer" })).StatusCode); // not sent yet
        Assert.Equal(HttpStatusCode.OK, (await reception.Post(url + "/sent", new { on = _b.Day(0), reference = "X-1", version = await Version() })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(url + "/answer", new { on = _b.Day(0), approved = 841, version = await Version() })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await reception.Post(url + "/answer", new { on = _b.Day(0), approved = 600, version = await Version() })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post(url + "/payment", new { amount = 840.01m, method = "Bank transfer" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await reception.Post(url + "/payment", new { amount = 600, method = "Bank transfer", requestId = Guid.NewGuid() })).StatusCode);
        // An invoice the insurer paid for cannot simply be cancelled.
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Post($"/api/billing/invoices/{invoice.Id()}/cancel", new { reason = "Wrong patient" })).StatusCode);

        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post(url + "/shortfall", new { amount = 40, to = "clinic", reason = "Agreed with insurer" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await reception.Post(url + "/shortfall", new { amount = 200, to = "patient", reason = "Not covered by policy", requestId = Guid.NewGuid() })).StatusCode);
        var done = await Api.Body(await manager.Post(url + "/shortfall", new { amount = 40, to = "clinic", reason = "Agreed with insurer", requestId = Guid.NewGuid() }));
        Assert.Equal(("Closed", 0m, 600m), (done.GetProperty("claim").Str("status"), done.GetProperty("claim").Num("owed"), done.GetProperty("claim").Num("paid")));
        var balance = (await reception.Json($"/api/billing/invoices/{invoice.Id()}")).GetProperty("balance");
        Assert.Equal((1160m, 560m, 0m), (balance.Num("charged"), balance.Num("owed"), balance.Num("insurerOwed")));
    }

    [Fact]
    public async Task Receipts_and_invoices_can_be_verified_and_show_later_corrections()
    {
        var reception = await f.Reception();
        var (patient, invoice) = await _b.Issued("Simple extraction");
        var payment = (await _b.Pay(patient, invoice.Id(), 700)).Id("paymentId");
        async Task<string> Print(string kind, Guid id) => (await Api.Body(await reception.Post("/api/documents/issue", new { kind, entityId = id }))).Str("code");
        async Task<JsonElement> Verify(string code) => await f.Client().Json($"/api/public/verify/{code}");
        var (paper, receipt) = (await Print("invoice", invoice.Id()), await Print("receipt", payment));
        Assert.Equal("valid", (await Verify(paper)).Str("status"));
        var shown = (await Verify(receipt)).ToString();
        Assert.Contains("700.00", shown);
        Assert.DoesNotContain("extraction", shown); // never says what was done
        Assert.DoesNotContain("Billing", shown); // nor who
        await (await _b.Manager()).Post("/api/billing/refunds", new { patientId = patient, paymentId = payment, amount = 100, method = "Cash", reason = "Returned to patient" });
        Assert.Equal("valid", (await Verify(paper)).Str("status")); // a payment or refund does not change the invoice
        Assert.Equal("changed", (await Verify(receipt)).Str("status"));
        // Clinical papers stay with the doctor, money papers with those who may see bills.
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/documents/issue", new { kind = "visit-summary", entityId = invoice.Id() })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Doctor()).Post("/api/documents/issue", new { kind = "invoice", entityId = invoice.Id() })).StatusCode);
    }

    [Fact]
    public async Task Patients_see_their_own_issued_bills_only()
    {
        var maya = await f.Patient(Demo.MayaEmail);
        var me = await _b.Db(db => db.Patients.Where(p => p.Code == "P-1001" || p.Code == "P-1008").ToDictionaryAsync(p => p.Code, p => p.Id));
        var bills = await maya.Json($"/api/portal/bills?patientId={me["P-1001"]}");
        var invoice = bills.GetProperty("invoices").Items().Last();
        Assert.Equal((800m, 240m), (invoice.Num("total"), invoice.Num("paid")));
        Assert.DoesNotContain("Draft", bills.ToString());
        Assert.Equal(HttpStatusCode.Forbidden, (await maya.Get($"/api/portal/bills?patientId={me["P-1008"]}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await maya.Get($"/api/billing/patients/{me["P-1001"]}")).StatusCode);
    }

    [Fact]
    public async Task A_plan_estimate_adds_up_names_what_has_no_price_and_stays_private()
    {
        var doctor = await f.Doctor();
        var patient = await _b.Treated("Fluoride application");
        var created = await Api.Body(await doctor.Post($"/api/doctor/patients/{patient}/plans", new { title = "Estimate" }));
        object Item(string procedure) => new { phase = 3, priority = "Routine", procedure, tooth = 11, estimatedVisits = 1 };
        var saved = await doctor.Put($"/api/doctor/plans/{created.Id()}", new
        {
            version = created.Version(), title = "Estimate",
            options = new[] { new { title = "Option A", recommended = false, items = new[] { Item("Composite restoration"), Item("Other") } }, new { title = "Option B", recommended = true, items = new[] { Item("Implant placement") } } },
        });
        Assert.True(saved.IsSuccessStatusCode, await saved.Problem());
        var options = (await doctor.Json($"/api/doctor/plans/{created.Id()}/estimate")).GetProperty("options").Items().ToList();
        Assert.Equal([1200m, 15000m], options.Select(o => o.Num("patient")));
        Assert.Equal("Other", options[0].GetProperty("unpriced")[0].GetString());
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Get($"/api/doctor/plans/{created.Id()}/estimate")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await _b.Manager()).Get($"/api/doctor/plans/{created.Id()}/estimate")).StatusCode);
    }

    [Theory]
    [InlineData(100, 3, "33.34,33.33,33.33")]
    [InlineData(0.05, 2, "0.03,0.02")]
    [InlineData(1200, 4, "300,300,300,300")]
    public void Splitting_an_amount_never_loses_a_piastre(double amount, int parts, string expected)
    {
        var split = Money.Split((decimal)amount, parts);
        Assert.Equal((decimal)amount, split.Sum());
        Assert.Equal(expected, string.Join(",", split.Select(s => s.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture))));
    }

    [Fact]
    public void Money_accepts_only_real_amounts()
    {
        Assert.True(Money.IsAmount(0.01m));
        foreach (var wrong in new[] { 0m, -1m, 1.001m, 10_000_000m }) Assert.False(Money.IsAmount(wrong));
        Assert.Equal(0.13m, Money.Round(0.125m)); // away from zero, not to even
    }
}
