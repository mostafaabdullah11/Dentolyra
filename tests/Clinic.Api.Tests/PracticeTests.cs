using System.Net;
using System.Text;
using System.Text.Json;
using Clinic.Domain;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Clinic.Api.Tests;

/// <summary>Phase 8 beyond billing: permissions, pay, stock, laboratory work, equipment, branches and reports.</summary>
[Collection("db")]
public sealed class PracticeTests(ClinicApiFactory f)
{
    private readonly Business _b = new(f);
    private static string Unique(string name) => $"{name} {Guid.NewGuid().ToString()[..8]}";

    // ---------------- Who may do what ----------------

    [Theory]
    [InlineData("/api/billing/invoices", true, false)]
    [InlineData("/api/billing/day", true, false)]
    [InlineData("/api/insurance/claims", true, false)]
    [InlineData("/api/manage/prices", false, false)]
    [InlineData("/api/manage/expenses", false, false)]
    [InlineData("/api/manage/staff", false, false)]
    [InlineData("/api/manage/activity", false, false)]
    [InlineData("/api/team/attendance", false, false)]
    [InlineData("/api/team/pay", false, false)]
    [InlineData("/api/team/payroll", false, false)]
    [InlineData("/api/reports/overview", false, false)]
    [InlineData("/api/reports/finance", false, false)]
    [InlineData("/api/reports/operations", false, false)]
    [InlineData("/api/reports/receivables", false, false)]
    [InlineData("/api/reports/export/ledger", false, false)]
    [InlineData("/api/stock/items", true, true)]
    [InlineData("/api/lab/orders", true, true)]
    [InlineData("/api/equipment", true, true)]
    [InlineData("/api/team/me", true, true)]
    public async Task Business_pages_open_only_for_the_right_people(string url, bool reception, bool doctor)
    {
        static HttpStatusCode Expect(bool ok) => ok ? HttpStatusCode.OK : HttpStatusCode.Forbidden;
        Assert.Equal(HttpStatusCode.OK, (await (await _b.Manager()).Get(url)).StatusCode);
        Assert.Equal(Expect(reception), (await (await f.Reception()).Get(url)).StatusCode);
        Assert.Equal(Expect(doctor), (await (await f.Doctor()).Get(url)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Patient(Demo.MayaEmail)).Get(url)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.Client().Get(url)).StatusCode);
    }

    [Theory]
    [InlineData("/api/doctor/queue")]
    [InlineData("/api/patients")]
    [InlineData("/api/appointments")]
    [InlineData("/api/catalog")]
    [InlineData("/api/audit")]
    [InlineData("/api/staff")]
    public async Task The_manager_never_reaches_clinical_or_reception_records(string url) =>
        Assert.Equal(HttpStatusCode.Forbidden, (await (await _b.Manager()).Get(url)).StatusCode);

    [Fact]
    public async Task Permissions_given_or_taken_work_at_once_and_nobody_raises_their_own()
    {
        var manager = await _b.Manager();
        var lead = await f.Doctor();
        var (id, email) = await _b.Flow.Provision();
        var (person, _) = await _b.Flow.Login(email, "TempPassw0rd!");
        Assert.True((await person.Post("/api/auth/staff/change-password", new { currentPassword = "TempPassw0rd!", newPassword = "Another#Pass2026" })).IsSuccessStatusCode);
        var branch = Branch.MainId;
        Assert.Equal(HttpStatusCode.OK, (await person.Get("/api/billing/invoices")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await manager.Put($"/api/manage/staff/{id}", new { branchId = branch, permissions = new[] { "settings.manage", "reports.view" } })).StatusCode);
        // Same session, no new sign-in.
        Assert.Equal(HttpStatusCode.Forbidden, (await person.Get("/api/billing/invoices")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await person.Get("/api/reports/finance")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await person.Put($"/api/manage/staff/{id}", new { branchId = branch, permissions = new[] { "billing.refund" } })).StatusCode);
        var (other, _) = await _b.Flow.Provision();
        Assert.Equal(HttpStatusCode.Forbidden, (await person.Put($"/api/manage/staff/{other}", new { branchId = branch, permissions = new[] { "payroll.manage" } })).StatusCode);
        // "Back to the role defaults" would also give them billing again: refused for one's own account too.
        Assert.Equal(HttpStatusCode.Forbidden, (await person.Put($"/api/manage/staff/{id}", new { branchId = branch, permissions = (string[]?)null })).StatusCode);
        // Changing only their own branch, with the same rights, is fine.
        Assert.Equal(HttpStatusCode.NoContent, (await person.Put($"/api/manage/staff/{id}", new { branchId = branch, permissions = new[] { "reports.view", "settings.manage" } })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await person.Get("/api/billing/invoices")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Put($"/api/manage/staff/{id}", new { branchId = branch, permissions = new[] { "clinical.read" } })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await manager.Put($"/api/manage/staff/{id}", new { branchId = branch, permissions = (string[]?)null })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await person.Get("/api/billing/invoices")).StatusCode);
        // A manager's own rights cannot be cut (the clinic would be stuck), and the change is on record.
        var self = (await manager.Json("/api/manage/staff")).GetProperty("staff").Items().First(s => s.Str("role") == "Manager").Id();
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Put($"/api/manage/staff/{self}", new { branchId = branch, permissions = Array.Empty<string>() })).StatusCode);
        var name = (await manager.Json("/api/manage/staff")).GetProperty("staff").Items().First(s => s.Id() == id).Str("fullName");
        Assert.Contains((await manager.Json("/api/manage/activity")).GetProperty("items").Items(), a => a.Str("action") == "PermissionsChanged" && a.Str("about") == name && a.Str("detail").Contains("+reports.view"));
        _ = lead;
    }

    // ---------------- Prices and expenses ----------------

    [Fact]
    public async Task A_new_price_keeps_its_history_and_never_changes_an_old_invoice()
    {
        var manager = await _b.Manager();
        var (_, invoice) = await _b.Issued("Fissure sealant");
        var price = (await manager.Json("/api/manage/prices")).GetProperty("items").Items().First(p => p.Str("name") == "Fissure sealant");
        object Change(decimal to) => new { name = "Fissure sealant", price = to, active = true, version = price.Version() };
        try
        {
            Assert.Equal(HttpStatusCode.OK, (await manager.Put($"/api/manage/prices/{price.Id()}", Change(375.25m))).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await manager.Put($"/api/manage/prices/{price.Id()}", Change(390))).StatusCode); // an old copy
            var last = (await manager.Json($"/api/manage/prices/{price.Id()}/history"))[0];
            Assert.Equal((350m, 375.25m), (last.Num("oldPrice"), last.Num("newPrice")));
            Assert.Equal(350m, (await manager.Json($"/api/billing/invoices/{invoice.Id()}")).Num("total"));
            Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/manage/prices", new { name = "FISSURE sealant", price = 1 })).StatusCode); // same name
        }
        finally
        {
            var now = (await manager.Json("/api/manage/prices")).GetProperty("items").Items().First(p => p.Id() == price.Id());
            await manager.Put($"/api/manage/prices/{price.Id()}", new { name = "Fissure sealant", price = 350, active = true, version = now.Version() });
        }
    }

    [Fact]
    public async Task Expenses_are_recorded_once_and_corrected_by_cancelling()
    {
        var manager = await _b.Manager();
        async Task<decimal> Total() => (await manager.Json("/api/manage/expenses")).Num("total");
        var before = await Total();
        var request = Guid.NewGuid();
        object Expense(decimal amount, string on) => new { category = "Utilities", description = "Electricity", amount, paidOn = on, method = "Cash", requestId = request };
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/manage/expenses", Expense(10, _b.Day(1)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/manage/expenses", Expense(-10, _b.Day(0)))).StatusCode);
        var both = await Task.WhenAll(manager.Post("/api/manage/expenses", Expense(310.40m, _b.Day(0))), manager.Post("/api/manage/expenses", Expense(310.40m, _b.Day(0))));
        Assert.All(both, r => Assert.True(r.IsSuccessStatusCode));
        Assert.Equal(before + 310.40m, await Total());
        var id = (await Api.Body(both[0])).Id();
        await Assert.ThrowsAnyAsync<PostgresException>(() => _b.Db(db => db.Database.ExecuteSqlAsync($"UPDATE clinic.\"Expenses\" SET \"Amount\" = 1 WHERE \"Id\" = {id}")));
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post($"/api/manage/expenses/{id}/cancel", new { })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await manager.Post($"/api/manage/expenses/{id}/cancel", new { reason = "Entered twice" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Post($"/api/manage/expenses/{id}/cancel", new { reason = "Entered twice" })).StatusCode);
        Assert.Equal(before, await Total());
        Assert.Contains((await manager.Json("/api/manage/expenses")).GetProperty("items").Items(), e => e.Id() == id); // still listed, as cancelled
    }

    // ---------------- Working hours, pay ----------------

    [Fact]
    public async Task Everyone_clocks_their_own_hours_and_corrections_leave_a_trace()
    {
        var manager = await _b.Manager();
        var (id, email) = await _b.Flow.Provision();
        var (person, _) = await _b.Flow.Login(email, "TempPassw0rd!");
        await person.Post("/api/auth/staff/change-password", new { currentPassword = "TempPassw0rd!", newPassword = "Another#Pass2026" });
        Assert.Equal(HttpStatusCode.Conflict, (await person.Post("/api/team/clock-out")).StatusCode);
        var twice = await Task.WhenAll(person.Post("/api/team/clock-in"), person.Post("/api/team/clock-in"));
        Assert.Single(twice, r => r.StatusCode == HttpStatusCode.NoContent);
        Assert.Equal(HttpStatusCode.NoContent, (await person.Post("/api/team/clock-out")).StatusCode);

        object Entry(string from, string? to, string? reason = "Forgot to clock in") => new { staffId = id, date = _b.Day(-1), @in = from, @out = to, reason };
        Assert.Equal(HttpStatusCode.Forbidden, (await person.Post("/api/team/attendance", Entry("09:00", "17:00"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/team/attendance", Entry("09:00", "17:00", null))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await manager.Post("/api/team/attendance", Entry("09:00", "17:00"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/team/attendance", Entry("16:00", "18:00"))).StatusCode); // overlaps
        Assert.Equal(HttpStatusCode.OK, (await manager.Post("/api/team/attendance", Entry("17:00", "18:00"))).StatusCode);
        var month = _b.Day(-1)[..7];
        var entries = (await manager.Json($"/api/team/attendance?month={month}&staffId={id}")).GetProperty("entries").Items().ToList();
        Assert.Contains(entries, e => e.GetProperty("entry").Num("minutes") == 480m && e.GetProperty("changes")[0].Str("was") == "added");

        object Leave(int from, int to) => new { staffId = id, type = "Annual", from = _b.Day(from), to = _b.Day(to) };
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/team/leave", Leave(12, 10))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await manager.Post("/api/team/leave", Leave(10, 12))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/team/leave", Leave(12, 14))).StatusCode);
    }

    [Fact]
    public async Task Commission_is_a_share_of_money_received_for_the_doctors_own_work()
    {
        var manager = await _b.Manager();
        var lead = (await manager.Json("/api/team/pay")).Items().First(s => s.Str("fullName") == Flow.LaylaName).Id();
        var month = _b.Day(0)[..7];
        async Task<decimal> Base() => (await manager.Json($"/api/team/payroll/{month}/commission/{lead}")).Items().Sum(i => i.Num("amount"));
        var before = await Base();
        var (patient, invoice) = await _b.Issued("Simple extraction"); // 700
        Assert.Equal(before, await Base()); // an invoice alone pays nobody
        await _b.Pay(patient, null, 300); // an advance is not yet for any work
        Assert.Equal(before, await Base());
        await (await f.Reception()).Post($"/api/billing/invoices/{invoice.Id()}/use-credit", new { amount = 300 });
        var payment = (await _b.Pay(patient, invoice.Id(), 400)).Id("paymentId");
        Assert.Equal(before + 700, await Base());
        await manager.Post("/api/billing/refunds", new { patientId = patient, paymentId = payment, amount = 150.50m, method = "Cash", reason = "Price agreed later" });
        Assert.Equal(before + 549.50m, await Base());

        var run = await Api.Body(await manager.Post($"/api/team/payroll/{month}/calculate"));
        var slip = run.GetProperty("payslips").Items().First(p => p.Id("staffId") == lead);
        Assert.Equal(await Base(), slip.Num("commissionBase"));
        Assert.Equal(Money.Round(slip.Num("commissionBase") * 20 / 100), slip.Num("commission"));
        Assert.Equal(20000m + slip.Num("commission"), slip.Num("net"));
        // Money can still come in: this month cannot be approved before it ends.
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Post($"/api/team/payroll/{month}/approve", new { version = run.Version() })).StatusCode);
    }

    [Fact]
    public async Task An_approved_payroll_month_is_final_and_payslips_stay_private()
    {
        var manager = await _b.Manager();
        var month = DateOnly.FromDateTime(_b.Time.LocalNow).AddMonths(-1).ToString("yyyy-MM");
        var url = $"/api/team/payroll/{month}";
        var run = await Api.Body(await manager.Post(url + "/calculate"));
        var slips = run.GetProperty("payslips").Items().ToList();
        var sara = slips.First(p => p.Str("staffName") == "Sara Ahmed");
        Assert.Equal(9000m, sara.Num("net"));
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Put($"{url}/payslips/{sara.Id()}", new { extra = 500, deduction = 0 })).StatusCode); // no reason
        var changed = await Api.Body(await manager.Put($"{url}/payslips/{sara.Id()}", new { extra = 500.25m, extraReason = "Feast bonus", deduction = 100, deductionReason = "Advance" }));
        Assert.Equal(9400.25m, changed.GetProperty("payslips").Items().First(p => p.Id() == sara.Id()).Num("net"));
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Post(url + "/approve", new { version = run.Version() })).StatusCode); // approving what they no longer see
        var reception = await f.Reception();
        Assert.Equal(HttpStatusCode.NotFound, (await reception.Get($"/api/team/payslips/{sara.Id()}")).StatusCode); // a draft is nobody's payslip yet
        // Adjustments survive a new calculation.
        changed = await Api.Body(await manager.Post(url + "/calculate"));
        Assert.Equal(9400.25m, changed.GetProperty("payslips").Items().First(p => p.Id() == sara.Id()).Num("net"));

        var approved = await Api.Body(await manager.Post(url + "/approve", new { version = changed.Version() }));
        Assert.Equal("Approved", approved.Str("status"));
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Post(url + "/calculate")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Put($"{url}/payslips/{sara.Id()}", new { extra = 0, deduction = 0 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post($"/api/team/pay/{sara.Id("staffId")}", new { fromMonth = month, monthlySalary = 1, commissionPercent = 0 })).StatusCode);
        var slipId = sara.Id();
        await Assert.ThrowsAnyAsync<PostgresException>(() => _b.Db(db => db.Database.ExecuteSqlAsync($"UPDATE clinic.\"Payslips\" SET \"Extra\" = 0, \"Net\" = \"Net\" - \"Extra\" WHERE \"Id\" = {slipId}")));

        Assert.Equal(9400.25m, (await reception.Json($"/api/team/payslips/{slipId}")).GetProperty("slip").Num("net"));
        Assert.Equal(HttpStatusCode.NotFound, (await reception.Get($"/api/team/payslips/{slips.First(p => p.Id() != slipId).Id()}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await manager.Post(url + "/paid", new { on = _b.Day(0), method = "Bank transfer", version = approved.Version() })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await manager.Post(url + "/paid", new { on = _b.Day(0), method = "Cash", version = approved.Version() })).StatusCode);
        Assert.DoesNotContain("9400", await _b.Db(async db => string.Join(" ", await db.Audit.Where(a => a.Entity == "Payroll" || a.Entity == "PayTerms").Select(a => a.Detail).ToListAsync())));
    }

    // ---------------- Stock ----------------

    [Fact]
    public async Task Stock_is_used_in_expiry_order_never_below_zero_and_never_expired()
    {
        var manager = await _b.Manager();
        var reception = await f.Reception();
        var item = (await Api.Body(await manager.Post("/api/stock/items", new { name = Unique("Needles"), category = "Consumables", unit = "box", lowAt = 3, expires = true }))).Id();
        Task<HttpResponseMessage> Receive(int quantity, int days, string lot) => reception.Post("/api/stock/receive", new { itemId = item, quantity, lot, expiresOn = _b.Day(days), requestId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/stock/items", new { name = "x", category = "Consumables", unit = "box" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Receive(5, 0, "OLD")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Receive(5, 300, "LATE")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Receive(4, 30, "SOON")).StatusCode);
        var request = Guid.NewGuid();
        for (var i = 0; i < 2; i++) Assert.Equal(HttpStatusCode.NoContent, (await reception.Post("/api/stock/use", new { itemId = item, quantity = 6, requestId = request })).StatusCode); // sent twice
        async Task<Dictionary<string, int>> Left() => (await manager.Json($"/api/stock/items/{item}")).GetProperty("batches").Items().ToDictionary(b => b.Str("lot"), b => b.GetProperty("left").GetInt32());
        Assert.Equal(new() { ["LATE"] = 3 }, await Left());
        Assert.True((await manager.Json("/api/stock/items")).GetProperty("items").Items().First(i => i.Id() == item).GetProperty("low").GetBoolean());

        var race = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => reception.Post("/api/stock/use", new { itemId = item, quantity = 2, requestId = Guid.NewGuid() })));
        Assert.Single(race, r => r.StatusCode == HttpStatusCode.NoContent);
        var batch = (await manager.Json($"/api/stock/items/{item}")).GetProperty("batches")[0].Id();
        var ex = await Assert.ThrowsAnyAsync<PostgresException>(() => _b.Db(db => db.Database.ExecuteSqlAsync($"INSERT INTO clinic.\"StockMovements\" (\"Id\", \"BatchId\", \"Kind\", \"Change\", \"By\", \"At\") VALUES (gen_random_uuid(), {batch}, 'Used', -2, gen_random_uuid(), now())")));
        Assert.Contains("balance", ex.MessageText);

        // A count correction needs the permission and a reason; expired stock can only be discarded.
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/stock/adjust", new { batchId = batch, kind = "Count", quantity = 7, reason = "Counted again" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await manager.Post("/api/stock/adjust", new { batchId = batch, kind = "Count", quantity = 7, reason = "Counted again" })).StatusCode);
        var expired = await _b.Db(async db =>
        {
            var b = new StockBatch { ItemId = item, BranchId = Branch.MainId, Lot = "GONE", ExpiresOn = _b.Time.Today.AddDays(-1), ReceivedOn = _b.Time.Today.AddDays(-90), CreatedAt = _b.Time.UtcNow };
            db.AddRange(b, new StockMovement { BatchId = b.Id, Kind = "Received", Change = 9, At = _b.Time.UtcNow });
            await db.SaveChangesAsync();
            return b.Id;
        });
        Assert.Equal(HttpStatusCode.Conflict, (await reception.Post("/api/stock/use", new { itemId = item, batchId = expired, quantity = 1 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post("/api/stock/use", new { itemId = item, quantity = 8 })).StatusCode); // 7 usable + 9 expired
        Assert.Equal(HttpStatusCode.NoContent, (await reception.Post("/api/stock/adjust", new { batchId = expired, kind = "Discarded", quantity = 9, reason = "Expired" })).StatusCode);
    }

    [Fact]
    public async Task An_implant_lot_leads_back_to_its_patient()
    {
        var manager = await _b.Manager();
        var doctor = await f.Doctor();
        var item = (await Api.Body(await manager.Post("/api/stock/items", new { name = Unique("Implant"), category = "Implants", unit = "piece", expires = true, tracePatient = true }))).Id();
        var lot = Unique("LOT");
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/stock/receive", new { itemId = item, quantity = 2, expiresOn = _b.Day(900) })).StatusCode); // no lot
        await manager.Post("/api/stock/receive", new { itemId = item, quantity = 2, lot, expiresOn = _b.Day(900) });
        var batch = (await manager.Json($"/api/stock/items/{item}")).GetProperty("batches")[0].Id();
        var patient = await _b.Treated("Fluoride application");
        var stranger = await _b.Flow.NewPatient("Stranger");
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post("/api/stock/use", new { itemId = item, batchId = batch, quantity = 1 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post("/api/stock/use", new { itemId = item, batchId = batch, quantity = 1, patientId = stranger })).StatusCode); // not this doctor's patient
        Assert.Equal(HttpStatusCode.NoContent, (await doctor.Post("/api/stock/use", new { itemId = item, batchId = batch, quantity = 1, patientId = patient })).StatusCode);
        JsonElement Used(JsonElement found) => found[0].GetProperty("movements").Items().First(m => m.Str("kind") == "Used").GetProperty("patient");
        Assert.StartsWith("Billing", Used(await manager.Json($"/api/stock/lots?q={lot}")).Str("name"));
        // Another doctor sees that it was used, with the file number, but not the name.
        Assert.Equal(JsonValueKind.Null, Used(await (await f.Staff(Demo.Omar)).Json($"/api/stock/lots?q={lot}")).GetProperty("name").ValueKind);
    }

    [Fact]
    public async Task Branches_hold_their_own_stock_staff_and_bookings()
    {
        var manager = await _b.Manager();
        var branch = (await Api.Body(await manager.Post("/api/manage/branches", new { name = Unique("North") }))).Id();
        var (doctorId, _) = await _b.Flow.Provision("Doctor");
        async Task<JsonElement> Row() => (await manager.Json("/api/manage/branches")).Items().First(b => b.Id() == branch);
        async Task<HttpStatusCode> Close() { var b = await Row(); return (await manager.Put($"/api/manage/branches/{branch}", new { name = b.Str("name"), active = false, version = b.Version() })).StatusCode; }
        try
        {
            Assert.Equal(HttpStatusCode.NoContent, (await manager.Put($"/api/manage/staff/{doctorId}", new { branchId = branch })).StatusCode);
            Assert.Equal(1, (await Row()).GetProperty("staff").GetInt32());

            // Patients see where to come and whom to call, by the name of the branch because there is a choice. Nothing is shown for a branch without either.
            async Task<JsonElement[]> Contacts() => [.. (await f.Client().Json("/api/public/clinic")).GetProperty("contacts").Items()];
            var row = await Row();
            Assert.DoesNotContain(await Contacts(), c => c.Str("name") == row.Str("name"));
            Assert.Equal(HttpStatusCode.OK, (await manager.Put($"/api/manage/branches/{branch}", new { name = row.Str("name"), address = " 3 Synthetic Square ", phone = "0225550199", active = true, version = row.Version() })).StatusCode);
            var shown = (await Contacts()).Single(c => c.Str("name") == row.Str("name"));
            Assert.Equal(("3 Synthetic Square", "0225550199"), (shown.Str("address"), shown.Str("phone")));
            var name = await _b.Db(db => db.StaffUsers.Where(u => u.Id == doctorId).Select(u => u.FullName).FirstAsync());
            var booking = await _b.Flow.Book(await _b.Flow.NewPatient("Branch"), name, 2);
            Assert.Equal(branch, await _b.Db(db => db.Appointments.Where(a => a.Id == booking.Id()).Select(a => a.BranchId).FirstAsync()));
            Assert.Equal(HttpStatusCode.Conflict, await Close()); // someone works there

            var item = (await Api.Body(await manager.Post("/api/stock/items", new { name = Unique("Masks"), category = "Consumables", unit = "box" }))).Id();
            await manager.Post("/api/stock/receive", new { itemId = item, quantity = 10, lot = "M1" });
            var batch = (await manager.Json($"/api/stock/items/{item}")).GetProperty("batches")[0].Id();
            Assert.Equal(HttpStatusCode.BadRequest, (await manager.Post("/api/stock/transfer", new { batchId = batch, toBranchId = branch, quantity = 11 })).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await manager.Post("/api/stock/transfer", new { batchId = batch, toBranchId = branch, quantity = 4, requestId = Guid.NewGuid() })).StatusCode);
            var here = (await manager.Json($"/api/stock/items?branchId={branch}")).GetProperty("items").Items().First(i => i.Id() == item);
            Assert.Equal((4, 6), (here.GetProperty("left").GetInt32(), here.GetProperty("elsewhere").GetInt32()));

            // The coming booking follows the doctor to the main branch.
            Assert.Equal(HttpStatusCode.NoContent, (await manager.Put($"/api/manage/staff/{doctorId}", new { branchId = Branch.MainId })).StatusCode);
            Assert.Equal(Branch.MainId, await _b.Db(db => db.Appointments.Where(a => a.Id == booking.Id()).Select(a => a.BranchId).FirstAsync()));
            Assert.Equal(HttpStatusCode.Conflict, await Close()); // 4 boxes are still there
            var moved = (await manager.Json($"/api/stock/items/{item}")).GetProperty("batches").Items().First(b => b.Id("branchId") == branch).Id();
            await manager.Post("/api/stock/transfer", new { batchId = moved, toBranchId = Branch.MainId, quantity = 4 });
            Assert.Equal(HttpStatusCode.OK, await Close());
        }
        finally
        {
            await (await f.Doctor()).Post($"/api/staff/{doctorId}/deactivate");
            await _b.Db(db => db.Branches.Where(b => b.Id == branch).ExecuteUpdateAsync(s => s.SetProperty(b => b.Active, false)));
        }
    }

    // ---------------- Laboratory, equipment ----------------

    [Fact]
    public async Task A_lab_order_moves_step_by_step_and_belongs_to_its_doctor()
    {
        var doctor = await f.Doctor();
        var reception = await f.Reception();
        var lab = (await reception.Json("/api/lab/labs"))[0].Id();
        var patient = await _b.Treated("Crown planning");
        object Order(Guid who, string due, int[]? teeth = null) => new { patientId = who, labId = lab, work = "Crown", teeth = teeth ?? [36], shade = "A2", dueOn = due };
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post("/api/lab/orders", Order(await _b.Flow.NewPatient("Stranger"), _b.Day(5)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post("/api/lab/orders", Order(patient, _b.Day(-1)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post("/api/lab/orders", Order(patient, _b.Day(5), [99]))).StatusCode);
        var created = (await Api.Body(await doctor.Post("/api/lab/orders", Order(patient, _b.Day(5))))).GetProperty("order");
        var url = $"/api/lab/orders/{created.Id()}";
        Assert.Equal(HttpStatusCode.NotFound, (await (await f.Staff(Demo.Omar)).Get(url)).StatusCode);

        async Task<HttpResponseMessage> Step(string action, object? more = null)
        {
            var version = (await reception.Json(url)).GetProperty("order").Version();
            var body = JsonSerializer.SerializeToNode(more ?? new { })!.AsObject();
            (body["action"], body["version"]) = (action, version);
            return await reception.Post(url + "/step", body);
        }
        Assert.Equal(HttpStatusCode.Conflict, (await Step("received")).StatusCode); // not sent yet
        Assert.Equal(HttpStatusCode.OK, (await Step("sent")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Put(url, Order(patient, _b.Day(6)))).StatusCode); // the lab has it on paper
        Assert.Equal(HttpStatusCode.OK, (await Step("received", new { cost = 1800 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Step("returned", new { dueOn = _b.Day(9) })).StatusCode); // why?
        Assert.Equal(HttpStatusCode.OK, (await Step("returned", new { dueOn = _b.Day(9), note = "Shade too dark" })).StatusCode);
        await Step("received");
        Assert.Equal(HttpStatusCode.OK, (await Step("fitted")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Step("cancelled", new { note = "Too late" })).StatusCode);
        var done = await reception.Json(url);
        Assert.Equal(("Fitted", 1, 1800m), (done.GetProperty("order").Str("status"), done.GetProperty("order").GetProperty("returns").GetInt32(), done.GetProperty("order").Num("cost")));
        Assert.Equal(6, done.GetProperty("events").GetArrayLength());
    }

    [Fact]
    public async Task A_failed_spore_test_stops_the_autoclave_and_names_the_loads()
    {
        var manager = await _b.Manager();
        var reception = await f.Reception();
        var autoclave = (await Api.Body(await manager.Post("/api/equipment", new { name = Unique("Autoclave"), kind = "Autoclave", branchId = Branch.MainId, serviceEveryDays = 100 }))).Id();
        Task<HttpResponseMessage> Cycle(bool spore = false, string indicator = "Pass", string program = "134 °C") =>
            reception.Post("/api/equipment/cycles", new { equipmentId = autoclave, program, load = "Kits 1 to 4", machine = "Pass", indicator, sporeTest = spore });
        var first = await Api.Body(await Cycle(spore: true));
        Assert.Equal(HttpStatusCode.OK, (await reception.Post($"/api/equipment/cycles/{first.Id()}/spore-test", new { result = "Pass" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await reception.Post($"/api/equipment/cycles/{first.Id()}/spore-test", new { result = "Fail" })).StatusCode); // read once
        Assert.False((await Api.Body(await Cycle(indicator: "Fail"))).GetProperty("passed").GetBoolean());
        await Cycle();
        var bad = await Api.Body(await Cycle(spore: true));
        var read = await Api.Body(await reception.Post($"/api/equipment/cycles/{bad.Id()}/spore-test", new { result = "Fail" }));
        Assert.Equal(3, read.GetProperty("affected").GetArrayLength()); // everything since the last passed test
        Assert.Equal(HttpStatusCode.Conflict, (await Cycle()).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Cycle(program: "Bowie-Dick or helix test")).StatusCode);

        object Record(string kind) => new { kind, on = _b.Day(0), note = "Engineer visit" };
        async Task<JsonElement> Row() => (await reception.Json("/api/equipment")).Items().First(e => e.Id() == autoclave);
        await reception.Post($"/api/equipment/{autoclave}/records", Record("Test"));
        Assert.True((await Row()).GetProperty("outOfService").GetBoolean()); // a test alone does not repair it
        Assert.Equal(HttpStatusCode.NoContent, (await reception.Post($"/api/equipment/{autoclave}/records", Record("Service"))).StatusCode);
        Assert.Equal((false, _b.Day(100)), ((await Row()).GetProperty("outOfService").GetBoolean(), (await Row()).Str("nextServiceOn")));
        Assert.Equal(HttpStatusCode.OK, (await Cycle()).StatusCode);
        await Assert.ThrowsAnyAsync<PostgresException>(() => _b.Db(db => db.Database.ExecuteSqlAsync($"UPDATE clinic.\"SterilizationCycles\" SET \"Indicator\" = 'Pass' WHERE \"EquipmentId\" = {autoclave}")));
    }

    // ---------------- Reports ----------------

    [Fact]
    public async Task Reports_agree_with_the_ledger_and_exports_are_safe()
    {
        var manager = await _b.Manager();
        var (patient, invoice) = await _b.Issued("Root canal treatment");
        async Task<(decimal Charged, decimal Received, decimal Result)> Finance()
        {
            var r = await manager.Json($"/api/reports/finance?from={_b.Day(0)}&to={_b.Day(0)}");
            return (r.Num("charged"), r.Num("received"), r.Num("result"));
        }
        var before = await Finance();
        var overview = await manager.Json("/api/reports/overview");
        await _b.Pay(patient, invoice.Id(), 1000);
        await manager.Post($"/api/billing/invoices/{invoice.Id()}/credit-note", new { amount = 500, reason = "Agreed lower price" });
        await manager.Post("/api/manage/expenses", new { category = "Other", description = "=HYPERLINK(\"x\")", amount = 40, paidOn = _b.Day(0), method = "Cash" });
        Assert.Equal((before.Charged - 500, before.Received + 1000, before.Result + 960), await Finance());
        var after = await manager.Json("/api/reports/overview");
        Assert.Equal(overview.Num("received") + 1000, after.Num("received"));
        Assert.Equal(overview.Num("owed") - 1500, after.Num("owed"));
        Assert.Equal(await _b.Db(db => db.Ledger.SumAsync(l => l.Owed)), after.Num("owed"));
        var owes = (await manager.Json("/api/reports/receivables")).GetProperty("patients").Items();
        Assert.Equal(after.Num("owed"), owes.Sum(p => p.Num("total")));
        Assert.Equal(2000m, owes.First(p => p.Id() == patient).Num("days30"));

        var operations = await manager.Json($"/api/reports/operations?from={_b.Day(-30)}&to={_b.Day(0)}");
        Assert.True(operations.GetProperty("completed").GetInt32() > 0);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Get($"/api/reports/finance?from={_b.Day(0)}&to={_b.Day(-1)}")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await manager.Get($"/api/reports/finance?from={_b.Day(-400)}&to={_b.Day(0)}")).StatusCode);

        // A description that looks like a formula must not run when the accountant opens the file.
        var csv = Encoding.UTF8.GetString(await (await manager.Get($"/api/reports/export/expenses?from={_b.Day(0)}&to={_b.Day(0)}")).Content.ReadAsByteArrayAsync());
        Assert.Contains("\"'=HYPERLINK(\"\"x\"\")\"", csv);
        Assert.Contains(",40.00,", csv);
        Assert.True(await _b.Db(db => db.Audit.AnyAsync(a => a.Action == "ReportExported")));
    }
}
