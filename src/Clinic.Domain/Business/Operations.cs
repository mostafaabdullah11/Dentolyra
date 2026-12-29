namespace Clinic.Domain;

// ---------------- Stock ----------------

public sealed class Supplier
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string? Phone { get; set; }
    public bool Active { get; set; } = true;
    public uint Version { get; set; }
}

public sealed class StockItem
{
    public static readonly string[] Categories = ["Consumables", "Materials", "Medicines and anaesthetics", "Implants", "Instruments", "Office", "Other"];
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string Category { get; set; } = "Consumables";
    /// <summary>What one is: box, piece, cartridge.</summary>
    public string Unit { get; set; } = "piece";
    /// <summary>At or below this number at a branch the item is shown as running low.</summary>
    public int LowAt { get; set; }
    /// <summary>Deliveries need an expiry date.</summary>
    public bool Expires { get; set; } = true;
    /// <summary>Must be recorded with the patient it was used for (implants), so a recalled batch can be traced.</summary>
    public bool TracePatient { get; set; }
    public bool Active { get; set; } = true;
    public uint Version { get; set; }
}

/// <summary>One delivery of an item at one branch. How many are left is the sum of its movements.</summary>
public sealed class StockBatch
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ItemId { get; set; }
    public StockItem Item { get; set; } = null!;
    public Guid BranchId { get; set; }
    /// <summary>The maker's batch or lot number.</summary>
    public string? Lot { get; set; }
    public DateOnly? ExpiresOn { get; set; }
    public Guid? SupplierId { get; set; }
    public DateOnly ReceivedOn { get; set; }
    public decimal? UnitCost { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

public static class StockKind
{
    public const string Received = "Received", Used = "Used", Discarded = "Discarded", Returned = "Returned", Count = "Count", TransferOut = "TransferOut", TransferIn = "TransferIn";
    public static readonly string[] All = [Received, Used, Discarded, Returned, Count, TransferOut, TransferIn];
}

/// <summary>Append-only. The database refuses a movement that would leave fewer than zero.</summary>
public sealed class StockMovement
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public long Seq { get; set; }
    public Guid BatchId { get; set; }
    public StockBatch Batch { get; set; } = null!;
    public string Kind { get; set; } = "";
    public int Change { get; set; }
    public Guid? PatientId { get; set; }
    public string? Reason { get; set; }
    public Guid By { get; set; }
    public DateTimeOffset At { get; set; }
    /// <summary>The same for all movements of one action; the first one carries it in a unique index.</summary>
    public Guid? RequestId { get; set; }
}

// ---------------- Laboratory work ----------------

public sealed class DentalLab
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string? Phone { get; set; }
    public bool Active { get; set; } = true;
    public uint Version { get; set; }
}

/// <summary>Ordered → Sent → Received → Fitted. Received work can go back to the lab (Sent again). Cancelled before it is fitted.</summary>
public enum LabStatus { Ordered, Sent, Received, Fitted, Cancelled }

public sealed class LabOrder
{
    public static readonly string[] Works =
        ["Crown", "Bridge", "Veneer", "Inlay or onlay", "Full denture", "Partial denture", "Denture repair", "Implant crown", "Night guard", "Orthodontic appliance", "Study models", "Other"];

    public Guid Id { get; set; } = Guid.NewGuid();
    public string Number { get; set; } = "";
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    public Guid DoctorId { get; set; }
    public DoctorProfile Doctor { get; set; } = null!;
    public Guid LabId { get; set; }
    public DentalLab Lab { get; set; } = null!;
    public Guid BranchId { get; set; }
    public string Work { get; set; } = "";
    public int[] Teeth { get; set; } = [];
    public string? Material { get; set; }
    public string? Shade { get; set; }
    public string? Instructions { get; set; }
    public LabStatus Status { get; set; } = LabStatus.Ordered;
    public DateOnly DueOn { get; set; }
    public DateOnly? SentOn { get; set; }
    public DateOnly? ReceivedOn { get; set; }
    public DateOnly? FittedOn { get; set; }
    /// <summary>How often the work went back to the lab.</summary>
    public int Returns { get; set; }
    /// <summary>What the lab charges, for information; the payment itself is recorded as an expense.</summary>
    public decimal? Cost { get; set; }
    public Guid CreatedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public uint Version { get; set; }
}

/// <summary>Append-only history of a lab order.</summary>
public sealed class LabOrderEvent
{
    public long Id { get; set; }
    public Guid OrderId { get; set; }
    public DateTimeOffset At { get; set; }
    public Guid By { get; set; }
    public string Action { get; set; } = "";
    public string? Note { get; set; }
}

// ---------------- Equipment and sterilisation ----------------

public sealed class Equipment
{
    public const string Autoclave = "Autoclave";
    public static readonly string[] Kinds = [Autoclave, "Dental chair", "X-ray", "Compressor", "Curing light", "Other"];
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string Kind { get; set; } = "Other";
    public string? SerialNumber { get; set; }
    public Guid BranchId { get; set; }
    public string? Location { get; set; }
    /// <summary>How often it must be serviced; null = no fixed interval.</summary>
    public int? ServiceEveryDays { get; set; }
    public DateOnly? NextServiceOn { get; set; }
    /// <summary>Set by a fault that stops it; cleared by a repair or service.</summary>
    public bool OutOfService { get; set; }
    public bool Active { get; set; } = true;
    public uint Version { get; set; }
}

/// <summary>Append-only equipment log.</summary>
public sealed class EquipmentRecord
{
    public const string Service = "Service", Repair = "Repair", Fault = "Fault", Test = "Test";
    public static readonly string[] Kinds = [Service, Repair, Fault, Test];
    public long Id { get; set; }
    public Guid EquipmentId { get; set; }
    public string Kind { get; set; } = "";
    public DateOnly On { get; set; }
    /// <summary>The engineer or company.</summary>
    public string? DoneBy { get; set; }
    public string Note { get; set; } = "";
    /// <summary>The equipment may not be used after this record.</summary>
    public bool OutOfService { get; set; }
    public Guid RecordedBy { get; set; }
    public DateTimeOffset RecordedAt { get; set; }
}

/// <summary>
/// One autoclave run. Append-only, except that a spore test read days later fills in <see cref="SporeTest"/> once.
/// The load may be used only when the cycle and its indicator passed.
/// </summary>
public sealed class SterilizationCycle
{
    public const string Pass = "Pass", Fail = "Fail", Pending = "Pending", NotDone = "NotDone";
    /// <summary>A run without a load that shows the autoclave works.</summary>
    public const string TestRun = "Bowie-Dick or helix test";
    public static readonly string[] Programs = ["134 °C", "121 °C", TestRun, "Other"];
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Number { get; set; } = "";
    public Guid EquipmentId { get; set; }
    public Equipment Equipment { get; set; } = null!;
    public DateTimeOffset At { get; set; }
    public string Program { get; set; } = "";
    public string Load { get; set; } = "";
    /// <summary>The machine reached its time, temperature and pressure: Pass or Fail.</summary>
    public string Machine { get; set; } = "";
    /// <summary>Chemical indicator: Pass or Fail.</summary>
    public string Indicator { get; set; } = "";
    /// <summary>Biological (spore) test: NotDone, Pending, Pass or Fail.</summary>
    public string SporeTest { get; set; } = NotDone;
    public DateTimeOffset? SporeReadAt { get; set; }
    public Guid? SporeReadBy { get; set; }
    public string? Note { get; set; }
    public Guid By { get; set; }
    public DateTimeOffset RecordedAt { get; set; }

    public bool Passed => Machine == Pass && Indicator == Pass && SporeTest != Fail;
}
