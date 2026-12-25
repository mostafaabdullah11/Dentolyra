using Clinic.Domain;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Infrastructure;

/// <summary>
/// SYNTHETIC business data for the demo clinic (Phase 8): invented prices, one insurer, one invoice, some stock. Runs only
/// on a database that was filled with demo data, once; never on a real clinic, which starts with an empty price list and
/// no balances.
/// </summary>
public static class SeedBusiness
{
    public const string ManagerEmail = "mona.farid@dentalclinic.test";

    public static async Task SeedAsync(ClinicDbContext db, ClinicTime time, CancellationToken ct = default)
    {
        if (!await db.Audit.AnyAsync(a => a.Action == "DemoSeeded", ct) || await db.Prices.AnyAsync(ct) || await db.StaffUsers.AnyAsync(u => u.Role == Roles.Manager, ct)) return;
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var (now, today) = (time.UtcNow, time.Today);
        DateTimeOffset At(int days, int hour, int minute = 0) => time.ToUtc(today.AddDays(days), new TimeOnly(hour, minute));

        var mona = new StaffUser { FullName = "Mona Farid", Email = ManagerEmail, Role = Roles.Manager, PasswordHash = Passwords.Hash(Seeder.DemoPassword), BranchId = Branch.MainId };
        db.StaffUsers.Add(mona);
        (await db.BusinessSettings.SingleAsync(ct)).BillingFrom = today.AddDays(-30);

        // ---- Price list (invented amounts) ----
        (string Name, decimal Price)[] prices =
        [
            ("Dental consultation", 300), ("Cleaning / scaling", 800), ("Composite restoration", 1200), ("Root canal evaluation", 500), ("Root canal treatment", 3500), ("Crown planning", 600),
            ("Extraction assessment", 300), ("Simple extraction", 700), ("Surgical extraction", 2500), ("Scaling and root planing", 1500), ("Implant placement", 15000), ("Fissure sealant", 350),
            ("Fluoride application", 400), ("Preventive follow-up", 250),
        ];
        var items = prices.Select(p => new PriceItem { Name = p.Name, Price = p.Price }).ToList();
        db.Prices.AddRange(items);
        db.PriceChanges.AddRange(items.Select(p => new PriceChange { PriceItemId = p.Id, NewPrice = p.Price, ChangedBy = mona.Id, At = now }));

        // ---- Pay: agreed from the start of last month ----
        var staff = await db.StaffUsers.Include(u => u.Doctor).Where(u => u.Email.EndsWith("@dentalclinic.test")).ToListAsync(ct);
        StaffUser? Staff(string email) => staff.FirstOrDefault(u => u.Email == email);
        var lastMonth = new DateOnly(today.Year, today.Month, 1).AddMonths(-1);
        foreach (var (email, salary, percent) in new[] { ("layla.ahmed", 20000m, 20m), ("omar.ali", 12000m, 30m), ("nada.karim", 12000m, 30m), ("sara.ahmed", 9000m, 0m) })
            if (Staff(email + "@dentalclinic.test") is { } u)
                db.PayTerms.Add(new PayTerms { StaffId = u.Id, From = lastMonth, MonthlySalary = salary, CommissionPercent = percent, SetBy = mona.Id, SetAt = now });
        db.PayTerms.Add(new PayTerms { StaffId = mona.Id, From = lastMonth, MonthlySalary = 15000, SetBy = mona.Id, SetAt = now });

        var sara = Staff("sara.ahmed@dentalclinic.test") ?? mona;
        for (var d = 5; d >= 1; d--)
            if (today.AddDays(-d).DayOfWeek != DayOfWeek.Friday)
                db.Attendance.Add(new AttendanceEntry { StaffId = sara.Id, BranchId = Branch.MainId, In = At(-d, 8, 50 + d), Out = At(-d, 17, 3 * d) });

        // ---- Expenses ----
        db.Expenses.AddRange(
            new Expense { Number = $"EXP-{today.Year}-00001", Category = "Rent", Description = "Clinic rent", PaidTo = "Building owner (demo)", Amount = 25000, PaidOn = today.AddDays(-today.Day + 1), Method = "Bank transfer", BranchId = Branch.MainId, RecordedBy = mona.Id, RecordedAt = now },
            new Expense { Number = $"EXP-{today.Year}-00002", Category = "Supplies and materials", Description = "Gloves, masks and composite", PaidTo = "Delta Dental Supplies (demo)", Amount = 4350.50m, PaidOn = today, Method = "Card", BranchId = Branch.MainId, RecordedBy = mona.Id, RecordedAt = now });
        db.NumberSeries.Add(new NumberSeries { Key = $"EXP-{today.Year}", Last = 2 });

        // ---- Stock ----
        var supplier = new Supplier { Name = "Delta Dental Supplies (demo)", Phone = "0220000100" };
        db.Suppliers.Add(supplier);
        StockItem Item(string name, string category, string unit, int low, bool expires = true, bool trace = false) => new() { Name = name, Category = category, Unit = unit, LowAt = low, Expires = expires, TracePatient = trace };
        var gloves = Item("Nitrile gloves, medium", "Consumables", "box", 5);
        var anaesthetic = Item("Articaine 4% cartridge", "Medicines and anaesthetics", "cartridge", 20);
        var composite = Item("Composite A2 syringe", "Materials", "syringe", 2);
        var implant = Item("Implant fixture 4.0 × 10 mm", "Implants", "piece", 1, trace: true);
        db.StockItems.AddRange(gloves, anaesthetic, composite, implant);
        var usedUp = new List<StockMovement>(); // saved after the deliveries: the database refuses to use what has not arrived
        void Receive(StockItem item, int quantity, string lot, int expiresIn, decimal cost, int used = 0)
        {
            var b = new StockBatch { ItemId = item.Id, BranchId = Branch.MainId, Lot = lot, ExpiresOn = today.AddDays(expiresIn), SupplierId = supplier.Id, ReceivedOn = today.AddDays(-25), UnitCost = cost, CreatedAt = At(-25, 10) };
            db.StockBatches.Add(b);
            db.StockMovements.Add(new StockMovement { BatchId = b.Id, Kind = StockKind.Received, Change = quantity, By = sara.Id, At = At(-25, 10) });
            if (used > 0) usedUp.Add(new StockMovement { BatchId = b.Id, Kind = StockKind.Used, Change = -used, By = sara.Id, At = At(-2, 12) });
        }
        Receive(gloves, 12, "GLV-2207", 700, 180, used: 8);
        Receive(anaesthetic, 50, "ART-1180", 40, 22, used: 12);
        Receive(anaesthetic, 100, "ART-1304", 400, 23);
        Receive(composite, 6, "CMP-A2-77", 500, 650);
        Receive(implant, 3, "IMP-40-9912", 1500, 4200);
        await db.SaveChangesAsync(ct);
        db.StockMovements.AddRange(usedUp);

        // ---- Equipment and sterilisation ----
        var autoclave = new Equipment { Name = "Autoclave 1", Kind = Equipment.Autoclave, SerialNumber = "DEMO-AC-1", BranchId = Branch.MainId, Location = "Sterilisation room", ServiceEveryDays = 180, NextServiceOn = today.AddDays(10) };
        db.Equipment.AddRange(autoclave, new Equipment { Name = "Dental chair, Room 1", Kind = "Dental chair", SerialNumber = "DEMO-CH-1", BranchId = Branch.MainId, Location = "Room 1", ServiceEveryDays = 365, NextServiceOn = today.AddDays(200) });
        db.EquipmentRecords.Add(new EquipmentRecord { EquipmentId = autoclave.Id, Kind = EquipmentRecord.Service, On = today.AddDays(-170), DoneBy = "Service engineer (demo)", Note = "Door seal replaced; test cycle passed.", RecordedBy = sara.Id, RecordedAt = At(-170, 12) });
        for (var n = 1; n <= 3; n++)
        {
            var at = At(n - 4, 16);
            db.SterilizationCycles.Add(new SterilizationCycle
            {
                Number = $"STE-{today.Year}-{n:D5}", EquipmentId = autoclave.Id, At = at, Program = "134 °C", Load = "Examination kits, handpieces", Machine = SterilizationCycle.Pass, Indicator = SterilizationCycle.Pass,
                SporeTest = n == 3 ? SterilizationCycle.Pending : SterilizationCycle.NotDone, By = sara.Id, RecordedAt = at,
            });
        }
        db.NumberSeries.Add(new NumberSeries { Key = $"STE-{today.Year}", Last = 3 });

        var lab = new DentalLab { Name = "Cairo Ceramics (demo)", Phone = "0220000200" };
        db.Labs.Add(lab);
        var company = new InsuranceCompany { Name = "Nile Care (demo)", Phone = "0220000300", Email = "claims@nilecare.example.test", PaymentDays = 30 };
        db.InsuranceCompanies.Add(company);

        // ---- One patient with cover: cleaning three weeks ago, own share paid, claim waiting; a crown at the lab ----
        var visit = await db.Visits.Include(v => v.TreatmentSteps).Include(v => v.Patient).Where(v => v.Patient.Code == "P-1001" && v.Status == VisitStatus.Signed && v.TreatmentSteps.Any(s => s.Procedure == "Cleaning / scaling" && s.Status == TreatmentStatus.Completed))
            .OrderBy(v => v.SignedAt).FirstOrDefaultAsync(ct);
        if (visit is not null)
        {
            var step = visit.TreatmentSteps.First(s => s.Procedure == "Cleaning / scaling");
            var price = items.First(p => p.Name == step.Procedure);
            var at = visit.SignedAt!.Value.AddMinutes(10);
            var year = time.LocalDate(at).Year;
            var policy = new InsurancePolicy { PatientId = visit.PatientId, Company = company, MemberNumber = "NC-000-1001", CoverPercent = 70, YearlyLimit = 5000, ValidTo = new DateOnly(today.Year + 1, 12, 31) };
            db.InsurancePolicies.Add(policy);
            var invoice = new Invoice
            {
                PatientId = visit.PatientId, BranchId = Branch.MainId, PolicyId = policy.Id, Total = 800, InsurerShare = 560, CreatedAt = at, CreatedBy = sara.Id,
                Lines = [new InvoiceLine { Description = step.Procedure, UnitPrice = price.Price, Total = 800, InsurerShare = 560, DoctorId = visit.DoctorId, PriceItemId = price.Id, StepId = step.Id }],
            };
            db.Invoices.Add(invoice);
            await db.SaveChangesAsync(ct);
            (invoice.Status, invoice.Number, invoice.IssuedAt, invoice.IssuedBy) = (InvoiceStatus.Issued, $"INV-{year}-00001", at, sara.Id);
            db.Ledger.Add(new LedgerEntry { Kind = LedgerKind.Invoice, PatientId = visit.PatientId, InvoiceId = invoice.Id, BranchId = Branch.MainId, At = at, By = sara.Id, Charge = 800, Owed = 240, InsurerOwed = 560 });
            await db.SaveChangesAsync(ct);
            db.Ledger.Add(new LedgerEntry { Kind = LedgerKind.Payment, Number = $"RCP-{year}-00001", PatientId = visit.PatientId, InvoiceId = invoice.Id, BranchId = Branch.MainId, At = at.AddMinutes(2), By = sara.Id, Owed = -240, Cash = 240, Method = "Cash" });
            var claim = new InsuranceClaim { Number = $"CLM-{year}-00001", InvoiceId = invoice.Id, PatientId = visit.PatientId, PolicyId = policy.Id, Amount = 560, Status = ClaimStatus.Sent, CreatedAt = at, SentOn = time.LocalDate(at).AddDays(1), Reference = "NC-77120" };
            db.InsuranceClaims.Add(claim);
            db.ClaimEvents.AddRange(new ClaimEvent { ClaimId = claim.Id, At = at, By = sara.Id, Action = "Created", Amount = 560 }, new ClaimEvent { ClaimId = claim.Id, At = at.AddDays(1), By = sara.Id, Action = "Sent", Note = "NC-77120" });
            foreach (var key in new[] { "INV", "RCP", "CLM" }) db.NumberSeries.Add(new NumberSeries { Key = $"{key}-{year}", Last = 1 });

            if (Staff("omar.ali@dentalclinic.test")?.Doctor is { } omar)
            {
                var order = new LabOrder
                {
                    Number = $"LAB-{today.Year}-00001", PatientId = visit.PatientId, DoctorId = omar.Id, Lab = lab, BranchId = Branch.MainId, Work = "Crown", Teeth = [36], Material = "Zirconia", Shade = "A2", Status = LabStatus.Sent,
                    DueOn = today.AddDays(5), SentOn = today.AddDays(-2), Cost = 1800, CreatedBy = omar.UserId, CreatedAt = At(-3, 12),
                };
                db.LabOrders.Add(order);
                db.LabOrderEvents.AddRange(new LabOrderEvent { OrderId = order.Id, At = At(-3, 12), By = omar.UserId, Action = "Ordered" }, new LabOrderEvent { OrderId = order.Id, At = At(-2, 10), By = sara.Id, Action = "Sent to the lab" });
                db.NumberSeries.Add(new NumberSeries { Key = $"LAB-{today.Year}", Last = 1 });
            }
        }

        db.Audit.Add(new AuditEntry { ActorType = "System", Action = "DemoBusinessSeeded", Entity = "Database", Detail = "Synthetic demo data" });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }
}
