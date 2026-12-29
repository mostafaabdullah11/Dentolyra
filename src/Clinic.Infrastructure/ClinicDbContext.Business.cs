using Clinic.Domain;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Infrastructure;

/// <summary>
/// Phase 8: money, team, stock, laboratory work and equipment. The rules that protect these tables whatever the
/// application does (balanced and append-only entries, no negative balances, frozen invoices) are the check constraints
/// here and the triggers in <see cref="BusinessTriggers"/>.
/// </summary>
public sealed partial class ClinicDbContext
{
    public DbSet<Branch> Branches => Set<Branch>();
    public DbSet<BusinessSettings> BusinessSettings => Set<BusinessSettings>();
    public DbSet<NumberSeries> NumberSeries => Set<NumberSeries>();
    public DbSet<PriceItem> Prices => Set<PriceItem>();
    public DbSet<PriceChange> PriceChanges => Set<PriceChange>();
    public DbSet<Invoice> Invoices => Set<Invoice>();
    public DbSet<InvoiceLine> InvoiceLines => Set<InvoiceLine>();
    public DbSet<NoCharge> NoCharges => Set<NoCharge>();
    public DbSet<LedgerEntry> Ledger => Set<LedgerEntry>();
    public DbSet<PaymentPlan> PaymentPlans => Set<PaymentPlan>();
    public DbSet<Installment> Installments => Set<Installment>();
    public DbSet<InsuranceCompany> InsuranceCompanies => Set<InsuranceCompany>();
    public DbSet<InsurancePolicy> InsurancePolicies => Set<InsurancePolicy>();
    public DbSet<InsuranceClaim> InsuranceClaims => Set<InsuranceClaim>();
    public DbSet<ClaimEvent> ClaimEvents => Set<ClaimEvent>();
    public DbSet<Expense> Expenses => Set<Expense>();
    public DbSet<PayTerms> PayTerms => Set<PayTerms>();
    public DbSet<AttendanceEntry> Attendance => Set<AttendanceEntry>();
    public DbSet<AttendanceChange> AttendanceChanges => Set<AttendanceChange>();
    public DbSet<StaffLeave> StaffLeave => Set<StaffLeave>();
    public DbSet<PayrollRun> PayrollRuns => Set<PayrollRun>();
    public DbSet<Payslip> Payslips => Set<Payslip>();
    public DbSet<Supplier> Suppliers => Set<Supplier>();
    public DbSet<StockItem> StockItems => Set<StockItem>();
    public DbSet<StockBatch> StockBatches => Set<StockBatch>();
    public DbSet<StockMovement> StockMovements => Set<StockMovement>();
    public DbSet<DentalLab> Labs => Set<DentalLab>();
    public DbSet<LabOrder> LabOrders => Set<LabOrder>();
    public DbSet<LabOrderEvent> LabOrderEvents => Set<LabOrderEvent>();
    public DbSet<Equipment> Equipment => Set<Equipment>();
    public DbSet<EquipmentRecord> EquipmentRecords => Set<EquipmentRecord>();
    public DbSet<SterilizationCycle> SterilizationCycles => Set<SterilizationCycle>();

    protected override void ConfigureConventions(ModelConfigurationBuilder c) => c.Properties<decimal>().HavePrecision(12, 2);

    private static void ConfigureBusiness(ModelBuilder b)
    {
        const DeleteBehavior keep = DeleteBehavior.Restrict;

        b.Entity<Branch>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Address).HasMaxLength(200);
            e.Property(x => x.Phone).HasMaxLength(20);
            e.Property(x => x.Version).IsRowVersion();
        });
        // Everyone and everything recorded before branches existed belongs to the main branch.
        b.Entity<StaffUser>(e =>
        {
            e.Property(x => x.BranchId).HasDefaultValue(Branch.MainId);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
        });
        b.Entity<Appointment>(e =>
        {
            e.Property(x => x.BranchId).HasDefaultValue(Branch.MainId);
            e.HasOne(x => x.Branch).WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
        });
        b.Entity<BusinessSettings>(e =>
        {
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.Stage).HasMaxLength(10).HasDefaultValue(ClinicStage.New);
            e.ToTable("BusinessSettings", t =>
            {
                t.HasCheckConstraint("ck_business_settings_one_row", "\"Id\" = 1");
                t.HasCheckConstraint("ck_business_settings_stage", "\"Stage\" IN ('New','Demo','Live')");
            });
        });
        b.Entity<NumberSeries>(e =>
        {
            e.HasKey(x => x.Key);
            e.Property(x => x.Key).HasMaxLength(20);
        });

        // ---- Prices and invoices ----
        b.Entity<PriceItem>(e =>
        {
            // Unique name (case-insensitive) is a raw index created in the migration.
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.Version).IsRowVersion();
            e.ToTable(t => t.HasCheckConstraint("ck_price_positive", "\"Price\" >= 0"));
        });
        b.Entity<PriceChange>(e =>
        {
            e.HasIndex(x => x.PriceItemId);
            e.HasOne<PriceItem>().WithMany().HasForeignKey(x => x.PriceItemId).OnDelete(keep);
        });
        b.Entity<Invoice>(e =>
        {
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => x.PatientId);
            e.HasIndex(x => x.IssuedAt);
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(10);
            e.Property(x => x.Note).HasMaxLength(300);
            e.Property(x => x.VoidReason).HasMaxLength(300);
            e.Property(x => x.Version).IsRowVersion();
            e.Ignore(x => x.PatientShare);
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId).OnDelete(keep);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
            e.HasOne<InsurancePolicy>().WithMany().HasForeignKey(x => x.PolicyId).OnDelete(keep);
            e.HasMany(x => x.Lines).WithOne().HasForeignKey(x => x.InvoiceId).OnDelete(DeleteBehavior.Cascade);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_invoice_amounts", "\"Total\" >= 0 AND \"InsurerShare\" BETWEEN 0 AND \"Total\"");
                t.HasCheckConstraint("ck_invoice_issued", "(\"Status\" = 'Draft') = (\"Number\" IS NULL) AND (\"Number\" IS NULL) = (\"IssuedAt\" IS NULL) AND (\"Status\" = 'Void') = (\"VoidedAt\" IS NOT NULL)");
            });
        });
        b.Entity<InvoiceLine>(e =>
        {
            e.HasIndex(x => x.InvoiceId);
            e.HasIndex(x => x.StepId).IsUnique().HasDatabaseName("ux_invoice_step_once").HasFilter("\"StepId\" IS NOT NULL AND NOT \"Released\"");
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.Description).HasMaxLength(200);
            e.HasOne<TreatmentStep>().WithMany().HasForeignKey(x => x.StepId).OnDelete(keep);
            e.HasOne<DoctorProfile>().WithMany().HasForeignKey(x => x.DoctorId).OnDelete(keep);
            e.HasOne<PriceItem>().WithMany().HasForeignKey(x => x.PriceItemId).OnDelete(keep);
            e.ToTable(t => t.HasCheckConstraint("ck_invoice_line",
                "\"Quantity\" BETWEEN 1 AND 100 AND \"UnitPrice\" >= 0 AND \"Discount\" >= 0 AND \"Total\" >= 0 AND \"Total\" = \"Quantity\" * \"UnitPrice\" - \"Discount\" AND \"InsurerShare\" BETWEEN 0 AND \"Total\""));
        });
        b.Entity<NoCharge>(e =>
        {
            e.HasIndex(x => x.StepId).IsUnique();
            e.Property(x => x.Reason).HasMaxLength(300);
            e.HasOne<TreatmentStep>().WithMany().HasForeignKey(x => x.StepId).OnDelete(keep);
        });

        // ---- The ledger ----
        b.Entity<LedgerEntry>(e =>
        {
            e.ToTable("LedgerEntries", t =>
            {
                t.HasCheckConstraint("ck_ledger_balanced", "\"Charge\" = \"Owed\" + \"InsurerOwed\" + \"Cash\" - \"Credit\"");
                t.HasCheckConstraint("ck_ledger_method", "(\"Cash\" = 0) = (\"Method\" IS NULL)");
                t.HasCheckConstraint("ck_ledger_kind", $"\"Kind\" IN ({string.Join(",", LedgerKind.All.Select(k => $"'{k}'"))})");
                t.HasCheckConstraint("ck_ledger_reason", "\"Kind\" NOT IN ('Refund','CreditNote','Void','InsurerToPatient','InsurerWriteOff') OR \"Reason\" IS NOT NULL");
            });
            e.Property(x => x.Seq).UseIdentityByDefaultColumn();
            e.HasIndex(x => x.Seq).IsUnique();
            e.HasIndex(x => new { x.PatientId, x.Seq });
            e.HasIndex(x => x.InvoiceId);
            e.HasIndex(x => x.InvoiceId, "ux_ledger_invoice_once").IsUnique().HasFilter("\"Kind\" = 'Invoice'");
            e.HasIndex(x => x.At);
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => x.RequestId).IsUnique();
            e.HasIndex(x => x.RefundOfId);
            e.Property(x => x.Kind).HasMaxLength(20);
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.Method).HasMaxLength(20);
            e.Property(x => x.Reference).HasMaxLength(60);
            e.Property(x => x.Reason).HasMaxLength(300);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId).OnDelete(keep);
            e.HasOne<Invoice>().WithMany().HasForeignKey(x => x.InvoiceId).OnDelete(keep);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
            e.HasOne<LedgerEntry>().WithMany().HasForeignKey(x => x.RefundOfId).OnDelete(keep);
        });
        b.Entity<PaymentPlan>(e =>
        {
            e.HasIndex(x => x.InvoiceId).IsUnique().HasDatabaseName("ux_payment_plan_active").HasFilter("\"EndedAt\" IS NULL");
            e.Property(x => x.EndedReason).HasMaxLength(300);
            e.HasOne<Invoice>().WithMany().HasForeignKey(x => x.InvoiceId).OnDelete(keep);
            e.HasMany(x => x.Installments).WithOne().HasForeignKey(x => x.PlanId).OnDelete(keep);
        });
        b.Entity<Installment>(e =>
        {
            e.HasIndex(x => new { x.PlanId, x.Number }).IsUnique();
            e.ToTable(t => t.HasCheckConstraint("ck_installment_amount", "\"Amount\" > 0"));
        });

        // ---- Insurance ----
        b.Entity<InsuranceCompany>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(120);
            e.Property(x => x.Phone).HasMaxLength(20);
            e.Property(x => x.Email).HasMaxLength(200);
            e.Property(x => x.Version).IsRowVersion();
        });
        b.Entity<InsurancePolicy>(e =>
        {
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.MemberNumber).HasMaxLength(60);
            e.Property(x => x.Version).IsRowVersion();
            e.HasOne(x => x.Company).WithMany().HasForeignKey(x => x.CompanyId).OnDelete(keep);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId).OnDelete(keep);
            e.ToTable(t => t.HasCheckConstraint("ck_policy_cover", "\"CoverPercent\" > 0 AND \"CoverPercent\" <= 100 AND (\"YearlyLimit\" IS NULL OR \"YearlyLimit\" > 0)"));
        });
        b.Entity<InsuranceClaim>(e =>
        {
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => x.InvoiceId).IsUnique();
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(10);
            e.Property(x => x.Reference).HasMaxLength(60);
            e.Property(x => x.Version).IsRowVersion();
            e.HasOne(x => x.Invoice).WithMany().HasForeignKey(x => x.InvoiceId).OnDelete(keep);
            e.HasOne(x => x.Policy).WithMany().HasForeignKey(x => x.PolicyId).OnDelete(keep);
        });
        b.Entity<ClaimEvent>(e =>
        {
            e.HasIndex(x => x.ClaimId);
            e.Property(x => x.Action).HasMaxLength(40);
            e.Property(x => x.Note).HasMaxLength(300);
            e.HasOne<InsuranceClaim>().WithMany().HasForeignKey(x => x.ClaimId).OnDelete(keep);
        });

        // ---- Expenses, team and payroll ----
        b.Entity<Expense>(e =>
        {
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => x.PaidOn);
            e.HasIndex(x => x.RequestId).IsUnique();
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.Category).HasMaxLength(40);
            e.Property(x => x.Description).HasMaxLength(200);
            e.Property(x => x.PaidTo).HasMaxLength(120);
            e.Property(x => x.Method).HasMaxLength(20);
            e.Property(x => x.Reference).HasMaxLength(60);
            e.Property(x => x.CancelReason).HasMaxLength(300);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_expense_amount", "\"Amount\" > 0");
                t.HasCheckConstraint("ck_expense_cancel", "(\"CancelledAt\" IS NULL) = (\"CancelledBy\" IS NULL) AND (\"CancelledAt\" IS NULL) = (\"CancelReason\" IS NULL)");
            });
        });
        b.Entity<PayTerms>(e =>
        {
            e.HasIndex(x => new { x.StaffId, x.From });
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.StaffId).OnDelete(keep);
            e.ToTable("PayTerms", t => t.HasCheckConstraint("ck_pay_terms", "\"MonthlySalary\" >= 0 AND \"CommissionPercent\" BETWEEN 0 AND 100 AND EXTRACT(DAY FROM \"From\") = 1"));
        });
        b.Entity<AttendanceEntry>(e =>
        {
            e.HasIndex(x => new { x.StaffId, x.In });
            e.HasIndex(x => x.StaffId).IsUnique().HasDatabaseName("ux_attendance_open").HasFilter("\"Out\" IS NULL AND NOT \"Removed\"");
            e.Property(x => x.Version).IsRowVersion();
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.StaffId).OnDelete(keep);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
            // No overlap per person: exclusion constraint created in the migration.
            e.ToTable("Attendance", t => t.HasCheckConstraint("ck_attendance_range", "\"Out\" IS NULL OR \"Out\" > \"In\""));
        });
        b.Entity<AttendanceChange>(e =>
        {
            e.HasIndex(x => x.EntryId);
            e.Property(x => x.Reason).HasMaxLength(300);
            e.HasOne<AttendanceEntry>().WithMany().HasForeignKey(x => x.EntryId).OnDelete(keep);
        });
        b.Entity<StaffLeave>(e =>
        {
            e.HasIndex(x => new { x.StaffId, x.From });
            e.Property(x => x.Type).HasMaxLength(10);
            e.Property(x => x.Note).HasMaxLength(200);
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.StaffId).OnDelete(keep);
            e.ToTable("StaffLeave", t => t.HasCheckConstraint("ck_leave_range", "\"To\" >= \"From\""));
        });
        b.Entity<PayrollRun>(e =>
        {
            e.HasIndex(x => x.Month).IsUnique();
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(10);
            e.Property(x => x.Method).HasMaxLength(20);
            e.Property(x => x.Version).IsRowVersion();
            e.HasMany(x => x.Payslips).WithOne().HasForeignKey(x => x.RunId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<Payslip>(e =>
        {
            e.HasIndex(x => new { x.RunId, x.StaffId }).IsUnique();
            e.HasIndex(x => x.StaffId);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.StaffName).HasMaxLength(120);
            e.Property(x => x.Role).HasMaxLength(20);
            e.Property(x => x.ExtraReason).HasMaxLength(200);
            e.Property(x => x.DeductionReason).HasMaxLength(200);
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.StaffId).OnDelete(keep);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_payslip_net", "\"Net\" = \"Salary\" + \"Commission\" + \"Extra\" - \"Deduction\"");
                t.HasCheckConstraint("ck_payslip_reasons", "(\"Extra\" = 0 OR \"ExtraReason\" IS NOT NULL) AND (\"Deduction\" = 0 OR \"DeductionReason\" IS NOT NULL) AND \"Extra\" >= 0 AND \"Deduction\" >= 0");
            });
        });

        // ---- Stock ----
        b.Entity<Supplier>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(120);
            e.Property(x => x.Phone).HasMaxLength(20);
            e.Property(x => x.Version).IsRowVersion();
        });
        b.Entity<StockItem>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(120);
            e.Property(x => x.Category).HasMaxLength(40);
            e.Property(x => x.Unit).HasMaxLength(20);
            e.Property(x => x.Version).IsRowVersion();
        });
        b.Entity<StockBatch>(e =>
        {
            e.HasIndex(x => new { x.ItemId, x.BranchId });
            e.HasIndex(x => x.Lot);
            e.Property(x => x.Lot).HasMaxLength(60);
            e.HasOne(x => x.Item).WithMany().HasForeignKey(x => x.ItemId).OnDelete(keep);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
            e.HasOne<Supplier>().WithMany().HasForeignKey(x => x.SupplierId).OnDelete(keep);
        });
        b.Entity<StockMovement>(e =>
        {
            e.Property(x => x.Seq).UseIdentityByDefaultColumn();
            e.HasIndex(x => x.Seq).IsUnique();
            e.HasIndex(x => x.BatchId);
            e.HasIndex(x => x.PatientId);
            e.HasIndex(x => new { x.RequestId, x.BatchId, x.Kind }).IsUnique();
            e.Property(x => x.Kind).HasMaxLength(12);
            e.Property(x => x.Reason).HasMaxLength(200);
            e.HasOne(x => x.Batch).WithMany().HasForeignKey(x => x.BatchId).OnDelete(keep);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId).OnDelete(keep);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_stock_change", "\"Change\" <> 0 AND (\"Kind\" NOT IN ('Received','TransferIn') OR \"Change\" > 0) AND (\"Kind\" NOT IN ('Used','Discarded','Returned','TransferOut') OR \"Change\" < 0)");
                t.HasCheckConstraint("ck_stock_kind", $"\"Kind\" IN ({string.Join(",", StockKind.All.Select(k => $"'{k}'"))})");
            });
        });

        // ---- Laboratory work ----
        b.Entity<DentalLab>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(120);
            e.Property(x => x.Phone).HasMaxLength(20);
            e.Property(x => x.Version).IsRowVersion();
        });
        b.Entity<LabOrder>(e =>
        {
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => x.PatientId);
            e.HasIndex(x => new { x.Status, x.DueOn });
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.Work).HasMaxLength(40);
            e.Property(x => x.Material).HasMaxLength(60);
            e.Property(x => x.Shade).HasMaxLength(20);
            e.Property(x => x.Instructions).HasMaxLength(600);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(10);
            e.Property(x => x.Version).IsRowVersion();
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId).OnDelete(keep);
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId).OnDelete(keep);
            e.HasOne(x => x.Lab).WithMany().HasForeignKey(x => x.LabId).OnDelete(keep);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
        });
        b.Entity<LabOrderEvent>(e =>
        {
            e.HasIndex(x => x.OrderId);
            e.Property(x => x.Action).HasMaxLength(40);
            e.Property(x => x.Note).HasMaxLength(300);
            e.HasOne<LabOrder>().WithMany().HasForeignKey(x => x.OrderId).OnDelete(keep);
        });

        // ---- Equipment and sterilisation ----
        b.Entity<Equipment>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Kind).HasMaxLength(30);
            e.Property(x => x.SerialNumber).HasMaxLength(60);
            e.Property(x => x.Location).HasMaxLength(60);
            e.Property(x => x.Version).IsRowVersion();
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
        });
        b.Entity<EquipmentRecord>(e =>
        {
            e.HasIndex(x => x.EquipmentId);
            e.Property(x => x.Kind).HasMaxLength(10);
            e.Property(x => x.DoneBy).HasMaxLength(120);
            e.Property(x => x.Note).HasMaxLength(300);
            e.HasOne<Equipment>().WithMany().HasForeignKey(x => x.EquipmentId).OnDelete(keep);
        });
        b.Entity<SterilizationCycle>(e =>
        {
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => x.At);
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.Program).HasMaxLength(30);
            e.Property(x => x.Load).HasMaxLength(200);
            e.Property(x => x.Machine).HasMaxLength(10);
            e.Property(x => x.Indicator).HasMaxLength(10);
            e.Property(x => x.SporeTest).HasMaxLength(10);
            e.Property(x => x.Note).HasMaxLength(300);
            e.Ignore(x => x.Passed);
            e.HasOne(x => x.Equipment).WithMany().HasForeignKey(x => x.EquipmentId).OnDelete(keep);
            e.ToTable(t => t.HasCheckConstraint("ck_cycle_results", "\"Machine\" IN ('Pass','Fail') AND \"Indicator\" IN ('Pass','Fail') AND \"SporeTest\" IN ('NotDone','Pending','Pass','Fail')"));
        });
    }
}
