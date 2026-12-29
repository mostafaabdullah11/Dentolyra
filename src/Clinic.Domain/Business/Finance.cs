namespace Clinic.Domain;

/// <summary>Money is always a decimal with two places, in one currency. Never a float.</summary>
public static class Money
{
    public const string Currency = "EGP";
    /// <summary>Largest single amount accepted (a guard against typing mistakes, well inside numeric(12,2)).</summary>
    public const decimal Max = 9_999_999.99m;

    public static decimal Round(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

    /// <summary>A valid amount to pay, refund or spend: above zero, at most two decimals.</summary>
    public static bool IsAmount(decimal v) => v > 0 && v <= Max && Round(v) == v;

    /// <summary>A valid price or discount: like an amount, but may be zero.</summary>
    public static bool IsPrice(decimal v) => v == 0 || IsAmount(v);

    public static string Text(decimal v) => $"{Currency} {v.ToString("N2", System.Globalization.CultureInfo.InvariantCulture)}";

    /// <summary>Splits an amount into equal parts that add up to it exactly: 100 in 3 is 33.34 + 33.33 + 33.33.</summary>
    public static decimal[] Split(decimal amount, int parts)
    {
        var cents = (long)(amount * 100);
        var (each, extra) = (cents / parts, cents % parts);
        return [.. Enumerable.Range(0, parts).Select(i => (each + (i < extra ? 1 : 0)) / 100m)];
    }
}

/// <summary>A place where the clinic sees patients. There is always at least one.</summary>
public sealed class Branch
{
    /// <summary>The branch every clinic starts with; also the branch of everything recorded before Phase 8.</summary>
    public static readonly Guid MainId = new("b0000000-0000-4000-8000-000000000001");
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string? Address { get; set; }
    public string? Phone { get; set; }
    public bool Active { get; set; } = true;
    public uint Version { get; set; }
}

/// <summary>One row of clinic-wide business settings.</summary>
public sealed class BusinessSettings
{
    public int Id { get; set; } = 1;
    /// <summary>Work finished before this day was billed outside this system and is never suggested for billing.</summary>
    public DateOnly BillingFrom { get; set; }
    /// <summary>How this database is used: see <see cref="ClinicStage"/>.</summary>
    public string Stage { get; set; } = ClinicStage.New;
}

/// <summary>
/// What a clinic database is: empty, filled with the invented demo clinic (accounts with a published password), or in real use.
/// Demo data is only ever written into a clinic without a single patient (Seeder, tools/demo-month), and one with real patients never goes back.
/// </summary>
public static class ClinicStage
{
    public const string New = "New", Demo = "Demo", Live = "Live";
}

/// <summary>Numbers on paper (INV-2026-00001) come from a locked counter row, so they have no gaps and never repeat.</summary>
public sealed class NumberSeries
{
    public string Key { get; set; } = "";
    public int Last { get; set; }
}

/// <summary>A price set by the Manager. A <see cref="Name"/> equal to a clinical procedure or a service links the two.</summary>
public sealed class PriceItem
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public decimal Price { get; set; }
    public bool Active { get; set; } = true;
    public uint Version { get; set; }
}

/// <summary>Append-only price history. Invoices keep the price they were made with.</summary>
public sealed class PriceChange
{
    public long Id { get; set; }
    public Guid PriceItemId { get; set; }
    /// <summary>Null for the first price.</summary>
    public decimal? OldPrice { get; set; }
    public decimal NewPrice { get; set; }
    public Guid ChangedBy { get; set; }
    public DateTimeOffset At { get; set; }
}

public enum InvoiceStatus { Draft, Issued, Void }

/// <summary>
/// Draft (editable) → Issued (frozen; gets its number and its ledger entry) → possibly Void. What is still owed is never
/// stored here: it is the sum of the invoice's ledger entries.
/// </summary>
public sealed class Invoice
{
    public Guid Id { get; set; } = Guid.NewGuid();
    /// <summary>Given when issued.</summary>
    public string? Number { get; set; }
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    public Guid BranchId { get; set; }
    public InvoiceStatus Status { get; set; } = InvoiceStatus.Draft;
    public string? Note { get; set; }
    /// <summary>The policy that pays a share; null = the patient pays everything.</summary>
    public Guid? PolicyId { get; set; }
    /// <summary>Sum of the line totals (after discounts).</summary>
    public decimal Total { get; set; }
    public decimal InsurerShare { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? IssuedAt { get; set; }
    public Guid? IssuedBy { get; set; }
    public DateTimeOffset? VoidedAt { get; set; }
    public Guid? VoidedBy { get; set; }
    public string? VoidReason { get; set; }
    public uint Version { get; set; }
    public List<InvoiceLine> Lines { get; set; } = [];

    public decimal PatientShare => Total - InsurerShare;
}

public sealed class InvoiceLine
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid InvoiceId { get; set; }
    public int SortOrder { get; set; }
    public string Description { get; set; } = "";
    public int? Tooth { get; set; }
    public int Quantity { get; set; } = 1;
    public decimal UnitPrice { get; set; }
    public decimal Discount { get; set; }
    /// <summary>Quantity × price − discount.</summary>
    public decimal Total { get; set; }
    /// <summary>False: the policy does not pay for this line.</summary>
    public bool Covered { get; set; } = true;
    public decimal InsurerShare { get; set; }
    /// <summary>Who did the work (for commission).</summary>
    public Guid? DoctorId { get; set; }
    public Guid? PriceItemId { get; set; }
    /// <summary>The completed treatment step being billed. A step is on at most one live invoice (unique index).</summary>
    public Guid? StepId { get; set; }
    /// <summary>The invoice was cancelled, so its work can be billed again.</summary>
    public bool Released { get; set; }
}

/// <summary>Finished work the clinic decided not to charge for, with the reason. Append-only.</summary>
public sealed class NoCharge
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid StepId { get; set; }
    public Guid PatientId { get; set; }
    public string Reason { get; set; } = "";
    public Guid By { get; set; }
    public DateTimeOffset At { get; set; }
}

public static class LedgerKind
{
    /// <summary>An invoice was issued.</summary>
    public const string Invoice = "Invoice";
    /// <summary>The patient paid: towards an invoice, or in advance (no invoice → credit).</summary>
    public const string Payment = "Payment";
    /// <summary>The patient's credit was used for an invoice. No money moved.</summary>
    public const string CreditUsed = "CreditUsed";
    /// <summary>Money went back to the patient or the insurer.</summary>
    public const string Refund = "Refund";
    /// <summary>Part of an issued invoice is no longer charged.</summary>
    public const string CreditNote = "CreditNote";
    /// <summary>The invoice was cancelled; what the patient had paid became credit.</summary>
    public const string Void = "Void";
    public const string InsurerPayment = "InsurerPayment";
    /// <summary>What the insurer will not pay is asked from the patient.</summary>
    public const string InsurerToPatient = "InsurerToPatient";
    /// <summary>What the insurer will not pay is given up by the clinic.</summary>
    public const string InsurerWriteOff = "InsurerWriteOff";
    public static readonly string[] All = [Invoice, Payment, CreditUsed, Refund, CreditNote, Void, InsurerPayment, InsurerToPatient, InsurerWriteOff];
}

/// <summary>
/// The single, append-only record of everything that happened to money a patient or insurer owes. Nothing here is ever
/// changed or deleted; a mistake is put right by another entry. Every balance in the system is a sum over these columns:
/// <list type="bullet">
/// <item><see cref="Charge"/>: what the clinic charged (income).</item>
/// <item><see cref="Owed"/>: what the patient still owes on the invoice.</item>
/// <item><see cref="InsurerOwed"/>: what the insurer still owes on the invoice.</item>
/// <item><see cref="Cash"/>: money in (+) or out (−).</item>
/// <item><see cref="Credit"/>: money the clinic holds for the patient.</item>
/// </list>
/// Each entry balances: Charge = Owed + InsurerOwed + Cash − Credit. The database checks that, and that no balance ever
/// drops below zero.
/// </summary>
public sealed class LedgerEntry
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public long Seq { get; set; }
    public string Kind { get; set; } = "";
    /// <summary>Printed number: receipts, refunds and credit notes have one.</summary>
    public string? Number { get; set; }
    public Guid PatientId { get; set; }
    public Guid? InvoiceId { get; set; }
    public Guid BranchId { get; set; }
    public DateTimeOffset At { get; set; }
    public Guid By { get; set; }
    public decimal Charge { get; set; }
    public decimal Owed { get; set; }
    public decimal InsurerOwed { get; set; }
    public decimal Cash { get; set; }
    public decimal Credit { get; set; }
    /// <summary>How money moved (<see cref="FinanceOptions.Methods"/>); only when <see cref="Cash"/> is not zero.</summary>
    public string? Method { get; set; }
    /// <summary>Card slip, transfer or cheque number.</summary>
    public string? Reference { get; set; }
    public string? Reason { get; set; }
    /// <summary>The payment this refund gives back.</summary>
    public Guid? RefundOfId { get; set; }
    /// <summary>Chosen by the client once per action: sending the same action twice records it once.</summary>
    public Guid? RequestId { get; set; }
}

public static class FinanceOptions
{
    public static readonly string[] Methods = ["Cash", "Card", "Bank transfer", "Mobile wallet", "Cheque"];
    public static readonly string[] ExpenseCategories =
        ["Rent", "Utilities", "Supplies and materials", "Laboratory", "Equipment", "Maintenance", "Marketing", "Taxes and licences", "Other"];
    public const int MaxLines = 40;
    public const int MaxInstallments = 24;
}

/// <summary>An agreement to pay an invoice in parts. A changed agreement is a new plan; the old one is kept as ended.</summary>
public sealed class PaymentPlan
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid InvoiceId { get; set; }
    public Guid PatientId { get; set; }
    /// <summary>What was owed when it was agreed = the sum of the installments.</summary>
    public decimal Amount { get; set; }
    public Guid CreatedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? EndedAt { get; set; }
    public Guid? EndedBy { get; set; }
    public string? EndedReason { get; set; }
    public List<Installment> Installments { get; set; } = [];
}

public sealed class Installment
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PlanId { get; set; }
    public int Number { get; set; }
    public DateOnly DueOn { get; set; }
    public decimal Amount { get; set; }
}

public sealed class InsuranceCompany
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string? Phone { get; set; }
    public string? Email { get; set; }
    /// <summary>Days the company normally takes to pay; claims waiting longer are shown as late.</summary>
    public int PaymentDays { get; set; } = 30;
    public bool Active { get; set; } = true;
    public uint Version { get; set; }
}

/// <summary>A patient's cover with a company: percent and yearly limit as printed on the policy. The insurer decides.</summary>
public sealed class InsurancePolicy
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    public Guid CompanyId { get; set; }
    public InsuranceCompany Company { get; set; } = null!;
    public string MemberNumber { get; set; } = "";
    public decimal CoverPercent { get; set; }
    public decimal? YearlyLimit { get; set; }
    public DateOnly? ValidTo { get; set; }
    public bool Active { get; set; } = true;
    public uint Version { get; set; }

    public bool ValidOn(DateOnly d) => Active && (ValidTo is null || ValidTo >= d);
}

/// <summary>ToSend → Sent → Answered → Closed. Cancelled with its invoice. The clinic sends it by its own means; nothing is sent electronically.</summary>
public enum ClaimStatus { ToSend, Sent, Answered, Closed, Cancelled }

public sealed class InsuranceClaim
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Number { get; set; } = "";
    public Guid InvoiceId { get; set; }
    public Invoice Invoice { get; set; } = null!;
    public Guid PatientId { get; set; }
    public Guid PolicyId { get; set; }
    public InsurancePolicy Policy { get; set; } = null!;
    public decimal Amount { get; set; }
    public ClaimStatus Status { get; set; } = ClaimStatus.ToSend;
    public DateTimeOffset CreatedAt { get; set; }
    public DateOnly? SentOn { get; set; }
    /// <summary>The company's own number for the claim.</summary>
    public string? Reference { get; set; }
    public decimal? ApprovedAmount { get; set; }
    public DateOnly? AnsweredOn { get; set; }
    public uint Version { get; set; }
}

/// <summary>Append-only claim history.</summary>
public sealed class ClaimEvent
{
    public long Id { get; set; }
    public Guid ClaimId { get; set; }
    public DateTimeOffset At { get; set; }
    public Guid By { get; set; }
    public string Action { get; set; } = "";
    public decimal? Amount { get; set; }
    public string? Note { get; set; }
}

/// <summary>Money the clinic spent. Never edited: a wrong one is cancelled with a reason and recorded again.</summary>
public sealed class Expense
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Number { get; set; } = "";
    public string Category { get; set; } = "";
    public string Description { get; set; } = "";
    public string? PaidTo { get; set; }
    public decimal Amount { get; set; }
    public DateOnly PaidOn { get; set; }
    public string Method { get; set; } = "";
    public string? Reference { get; set; }
    public Guid BranchId { get; set; }
    public Guid RecordedBy { get; set; }
    public DateTimeOffset RecordedAt { get; set; }
    public Guid? RequestId { get; set; }
    public DateTimeOffset? CancelledAt { get; set; }
    public Guid? CancelledBy { get; set; }
    public string? CancelReason { get; set; }
}
