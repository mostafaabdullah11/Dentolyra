namespace Clinic.Domain;

/// <summary>
/// What a person is paid from a given month. Append-only: a raise is a new row, so an earlier month can always be explained.
/// Commission is a percentage of the money the clinic actually received for the doctor's own work.
/// </summary>
public sealed class PayTerms
{
    public long Id { get; set; }
    public Guid StaffId { get; set; }
    /// <summary>First day of the month from which this applies. The newest row for a month wins.</summary>
    public DateOnly From { get; set; }
    public decimal MonthlySalary { get; set; }
    public decimal CommissionPercent { get; set; }
    public Guid SetBy { get; set; }
    public DateTimeOffset SetAt { get; set; }
}

/// <summary>One stretch of work. At most one open entry per person (unique index).</summary>
public sealed class AttendanceEntry
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid StaffId { get; set; }
    public Guid BranchId { get; set; }
    public DateTimeOffset In { get; set; }
    public DateTimeOffset? Out { get; set; }
    /// <summary>Added or corrected by someone with the permission, not clocked by the person.</summary>
    public bool Corrected { get; set; }
    public bool Removed { get; set; }
    public uint Version { get; set; }
}

/// <summary>Append-only: what a correction changed, who did it and why.</summary>
public sealed class AttendanceChange
{
    public long Id { get; set; }
    public Guid EntryId { get; set; }
    public DateTimeOffset? OldIn { get; set; }
    public DateTimeOffset? OldOut { get; set; }
    /// <summary>Null: the entry was removed.</summary>
    public DateTimeOffset? NewIn { get; set; }
    public DateTimeOffset? NewOut { get; set; }
    public string Reason { get; set; } = "";
    public Guid By { get; set; }
    public DateTimeOffset At { get; set; }
}

public sealed class StaffLeave
{
    public const string Unpaid = "Unpaid";
    public static readonly string[] Types = ["Annual", "Sick", Unpaid, "Other"];
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid StaffId { get; set; }
    public string Type { get; set; } = "Annual";
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public string? Note { get; set; }
    public Guid RecordedBy { get; set; }
    public DateTimeOffset RecordedAt { get; set; }
    public DateTimeOffset? CancelledAt { get; set; }
    public Guid? CancelledBy { get; set; }
}

/// <summary>Draft (recalculated and adjusted freely) → Approved (frozen) → Paid.</summary>
public enum PayrollStatus { Draft, Approved, Paid }

public sealed class PayrollRun
{
    public Guid Id { get; set; } = Guid.NewGuid();
    /// <summary>First day of the month. One run per month (unique index).</summary>
    public DateOnly Month { get; set; }
    public PayrollStatus Status { get; set; } = PayrollStatus.Draft;
    public DateTimeOffset CalculatedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public Guid? PaidBy { get; set; }
    public DateOnly? PaidOn { get; set; }
    public string? Method { get; set; }
    public uint Version { get; set; }
    public List<Payslip> Payslips { get; set; } = [];
}

/// <summary>Amounts are copied here when calculated, so an approved payslip never changes with later rates or refunds.</summary>
public sealed class Payslip
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid RunId { get; set; }
    public Guid StaffId { get; set; }
    public string StaffName { get; set; } = "";
    public string Role { get; set; } = "";
    public Guid BranchId { get; set; }
    public decimal Salary { get; set; }
    /// <summary>Money received this month for this doctor's work (after refunds; can be negative).</summary>
    public decimal CommissionBase { get; set; }
    public decimal CommissionPercent { get; set; }
    public decimal Commission { get; set; }
    public decimal Extra { get; set; }
    public string? ExtraReason { get; set; }
    public decimal Deduction { get; set; }
    public string? DeductionReason { get; set; }
    public decimal Net { get; set; }
    /// <summary>For information: hours and leave are shown, never turned into money automatically.</summary>
    public int DaysWorked { get; set; }
    public int MinutesWorked { get; set; }
    public int LeaveDays { get; set; }
    public int UnpaidLeaveDays { get; set; }
}
