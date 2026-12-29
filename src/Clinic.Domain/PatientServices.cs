namespace Clinic.Domain;

// ============================================================================
// Chairs
// ============================================================================

/// <summary>
/// A dental chair that can be booked. A branch without chairs works as before (only the doctor limits a booking); once it has
/// chairs, every booking gets one and two bookings can never share it (exclusion constraint).
/// </summary>
public sealed class Chair
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid BranchId { get; set; }
    public string Name { get; set; } = "";
    public bool Active { get; set; } = true;
    public int SortOrder { get; set; }
    public uint Version { get; set; }
}

// ============================================================================
// Online forms and consent
// ============================================================================

/// <summary>
/// One published version of a consent form. The wording never changes after publishing: a correction is a new version, and
/// every signature keeps pointing at the text that was signed.
/// </summary>
public sealed class ConsentForm
{
    public Guid Id { get; set; } = Guid.NewGuid();
    /// <summary>The same for all versions of one form.</summary>
    public Guid FormKey { get; set; }
    public int Version { get; set; } = 1;
    public string Title { get; set; } = "";
    public string Body { get; set; } = "";
    public string? TitleArabic { get; set; }
    public string? BodyArabic { get; set; }
    /// <summary>Asked from every patient when Reception sends the first-visit forms.</summary>
    public bool FirstVisit { get; set; }
    /// <summary>Example wording that shipped with the software: not reviewed by the clinic or a lawyer.</summary>
    public bool Sample { get; set; }
    /// <summary>False = no longer offered. Signatures stay readable.</summary>
    public bool Active { get; set; } = true;
    public Guid? PublishedBy { get; set; }
    public DateTimeOffset PublishedAt { get; set; } = DateTimeOffset.UtcNow;
}

public static class FormKind
{
    public const string Health = "Health";
    public const string Consent = "Consent";
}

/// <summary>What the patient answered about their health. A statement by the patient, not the clinical record: a doctor reviews it first.</summary>
public sealed class HealthAnswers
{
    public string AllergyStatus { get; set; } = nameof(Domain.AllergyStatus.Unknown);
    public string[] Allergies { get; set; } = [];
    public string[] Conditions { get; set; } = [];
    public string[] Medicines { get; set; } = [];
    /// <summary>"Yes", "No" or "NotSure".</summary>
    public string BloodThinners { get; set; } = "NotSure";
    /// <summary>"Yes", "No", "NotSure" or "NotApplicable".</summary>
    public string Pregnant { get; set; } = "NotApplicable";
    /// <summary>"Never", "Former" or "Current".</summary>
    public string Smoking { get; set; } = "Never";
    public string? Notes { get; set; }
}

/// <summary>A form the patient is asked to fill in or sign online. What was sent is frozen by the database; only the doctor's review follows, once.</summary>
public sealed class PatientForm
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    public string Kind { get; set; } = FormKind.Health;
    public Guid? ConsentFormId { get; set; }
    public ConsentForm? ConsentForm { get; set; }
    /// <summary>Null = the patient started it.</summary>
    public Guid? RequestedBy { get; set; }
    public DateTimeOffset RequestedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? CancelledAt { get; set; }

    public DateTimeOffset? SubmittedAt { get; set; }
    public Guid? SubmittedByAccount { get; set; }
    /// <summary>"Self", or the relationship of the person with staff-verified access who signed for the patient.</summary>
    public string? SignerRelationship { get; set; }
    public string? SignerName { get; set; }
    /// <summary>PNG data URL of the signature drawn on screen (consent forms).</summary>
    public string? Signature { get; set; }
    /// <summary>"en" or "ar": the wording that was on the screen.</summary>
    public string? Language { get; set; }
    public HealthAnswers? Answers { get; set; }
    /// <summary>SHA-256 over the wording, the answers and the signature as they were sent.</summary>
    public string? ContentHash { get; set; }

    public Guid? ReviewedBy { get; set; }
    public DateTimeOffset? ReviewedAt { get; set; }
    /// <summary>"Added to history" or "No change needed".</summary>
    public string? ReviewOutcome { get; set; }
    /// <summary>The person took this consent back. The signed form stays in the record.</summary>
    public DateTimeOffset? WithdrawnAt { get; set; }
    public uint Version { get; set; }
}

// ============================================================================
// Messages between a patient and the clinic
// ============================================================================

public static class ThreadTo
{
    /// <summary>Appointments, bills, documents. Read by Reception.</summary>
    public const string Desk = "Desk";
    /// <summary>About treatment. Read only by that doctor (and, when the doctor has left, the clinical lead).</summary>
    public const string Doctor = "Doctor";
}

public sealed class MessageThread
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    public string Subject { get; set; } = "";
    public string To { get; set; } = ThreadTo.Desk;
    public Guid? DoctorId { get; set; }
    public DoctorProfile? Doctor { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset LastMessageAt { get; set; } = DateTimeOffset.UtcNow;
    /// <summary>The last message came from the patient's side and nobody answered or closed it yet.</summary>
    public bool WaitingForClinic { get; set; }
    public DateTimeOffset? ClinicReadAt { get; set; }
    public DateTimeOffset? PatientReadAt { get; set; }
    public DateTimeOffset? ClosedAt { get; set; }
    public List<ThreadMessage> Messages { get; set; } = [];
    public uint Version { get; set; }
}

/// <summary>Append-only: a sent message is never edited or deleted.</summary>
public sealed class ThreadMessage
{
    public long Id { get; set; }
    public Guid ThreadId { get; set; }
    /// <summary>"Patient", "Reception" or "Doctor".</summary>
    public string SenderRole { get; set; } = "";
    public Guid SenderId { get; set; }
    /// <summary>As shown at the time ("Dr. Layla Ahmed", "Parent of Adam Ali").</summary>
    public string SenderName { get; set; } = "";
    public string Body { get; set; } = "";
    public DateTimeOffset SentAt { get; set; } = DateTimeOffset.UtcNow;
}

public static class PortalNoticeKind
{
    public const string Form = "Form";
    public const string Message = "Message";
}

/// <summary>
/// Outbox of "something is waiting for you in the portal" emails. Only for accounts that agreed to clinic updates. The email
/// never says what it is about.
/// </summary>
public sealed class PortalNotice
{
    public long Id { get; set; }
    public Guid PatientId { get; set; }
    /// <summary>"Form" or "Message".</summary>
    public string Kind { get; set; } = "";
    public Guid TargetId { get; set; }
    public DateTimeOffset DueAt { get; set; }
    public DateTimeOffset? SentAt { get; set; }
    public string? SkippedReason { get; set; }
    public int Attempts { get; set; }
}

// ============================================================================
// Access to a patient's record through the portal
// ============================================================================

public static class PortalRelationship
{
    public const string Self = "Self";
    /// <summary>Everyone else signs and reads for the patient. "Guardian" also covers links made before the finer choice existed.</summary>
    public static readonly string[] All = [Self, "Parent", "Guardian", "Carer"];
    /// <summary>From this age Reception is asked to check whether the parent's or guardian's access should continue. Not a legal rule.</summary>
    public const int ReviewAge = 18;

    public static int? Age(DateOnly? born, DateOnly today) =>
        born is not { } b ? null : today.Year - b.Year - (today < b.AddYears(today.Year - b.Year) ? 1 : 0);
}

// ============================================================================
// Two-step sign-in for staff
// ============================================================================

/// <summary>Authenticator app (TOTP) of one staff account. The secret is sealed with the vault's master key, which is not in the database.</summary>
public sealed class StaffTwoStep
{
    public Guid StaffId { get; set; }
    public string SealedSecret { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    /// <summary>Null until the first code proved that the app is set up.</summary>
    public DateTimeOffset? EnabledAt { get; set; }
    /// <summary>Time step of the last accepted code: a code works once.</summary>
    public long LastStep { get; set; }
    public uint Version { get; set; }
}

/// <summary>One-use code for when the phone is lost. Only a hash is stored.</summary>
public sealed class StaffRecoveryCode
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid StaffId { get; set; }
    public string CodeHash { get; set; } = "";
    public DateTimeOffset? UsedAt { get; set; }
}
