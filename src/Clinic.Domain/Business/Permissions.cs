namespace Clinic.Domain;

/// <summary>
/// Business permissions (Phase 8). Every business endpoint names one of these. A role has sensible defaults; the Manager can
/// give or take single permissions per person. Permissions are read from the database on every request, so a change works
/// at once. None of them opens a clinical record.
/// </summary>
public static class Permissions
{
    public const string BillingView = "billing.view";
    public const string BillingInvoice = "billing.invoice";
    public const string BillingCollect = "billing.collect";
    public const string BillingPrice = "billing.price";
    public const string BillingRefund = "billing.refund";
    public const string BillingAdjust = "billing.adjust";
    public const string InsuranceClaims = "insurance.claims";
    public const string InsuranceManage = "insurance.manage";
    public const string PricesManage = "prices.manage";
    public const string ExpensesManage = "expenses.manage";
    public const string PayrollManage = "payroll.manage";
    public const string AttendanceManage = "attendance.manage";
    public const string ReportsView = "reports.view";
    public const string StockUse = "stock.use";
    public const string StockManage = "stock.manage";
    public const string LabManage = "lab.manage";
    public const string EquipmentLog = "equipment.log";
    public const string EquipmentManage = "equipment.manage";
    public const string SettingsManage = "settings.manage";

    public sealed record Info(string Key, string Group, string Label, string Description);

    public static readonly Info[] All =
    [
        new(BillingView, "Billing", "See bills and balances", "Invoices, payments and what each patient owes."),
        new(BillingInvoice, "Billing", "Make invoices", "Write and issue invoices at the list price."),
        new(BillingCollect, "Billing", "Take payments", "Record payments, print receipts and agree payment plans."),
        new(BillingPrice, "Billing", "Change prices and give discounts", "Charge something other than the list price, or nothing."),
        new(BillingRefund, "Billing", "Give money back", "Refund a payment or a patient's credit."),
        new(BillingAdjust, "Billing", "Correct issued invoices", "Credit notes and cancelling an invoice."),
        new(InsuranceClaims, "Insurance", "Handle claims", "Patients' policies, sending claims, and recording the answers and payments."),
        new(InsuranceManage, "Insurance", "Manage insurance companies", "Add and change the companies the clinic works with."),
        new(PricesManage, "Money", "Set the price list", "Prices used on new invoices and estimates."),
        new(ExpensesManage, "Money", "Record expenses", "What the clinic spends."),
        new(ReportsView, "Money", "See reports", "Income, expenses, what is owed and how the clinic is running."),
        new(PayrollManage, "Team", "Pay and commissions", "Salaries, commission rates and monthly payroll."),
        new(AttendanceManage, "Team", "Correct attendance", "Everyone's working hours and leave."),
        new(StockUse, "Lab and supplies", "Receive and use stock", "Record deliveries and what was used."),
        new(StockManage, "Lab and supplies", "Manage stock", "Items, suppliers, count corrections and transfers."),
        new(LabManage, "Lab and supplies", "Track lab work", "Orders to dental laboratories."),
        new(EquipmentLog, "Lab and supplies", "Keep the sterilisation and equipment log", "Autoclave cycles, faults and services."),
        new(EquipmentManage, "Lab and supplies", "Manage the equipment list", "Add equipment and service intervals."),
        new(SettingsManage, "Settings", "Branches and permissions", "Branches, where people work, and who may do what."),
    ];

    public static readonly string[] Keys = [.. All.Select(p => p.Key)];

    private static readonly string[] DoctorDefaults = [StockUse, LabManage, EquipmentLog];
    private static readonly string[] ReceptionDefaults = [BillingView, BillingInvoice, BillingCollect, InsuranceClaims, StockUse, LabManage, EquipmentLog];

    public static string[] Defaults(string role) => role switch
    {
        Roles.Manager => Keys,
        Roles.Reception => ReceptionDefaults,
        Roles.Doctor => DoctorDefaults,
        _ => [],
    };

    /// <summary>
    /// What this person may do now (<paramref name="custom"/> null = the role's defaults). A Manager always has everything:
    /// a clinic where nobody can correct a permission is stuck.
    /// </summary>
    public static string[] Of(string role, string[]? custom) =>
        role == Roles.Manager ? Keys : role is Roles.Doctor or Roles.Reception ? custom ?? Defaults(role) : [];
}
