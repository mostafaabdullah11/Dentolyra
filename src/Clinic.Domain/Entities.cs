namespace Clinic.Domain;

// ============================================================================
// Identity & access
// ============================================================================

/// <summary>Clinic staff account (Doctor, Reception or Manager). Patients never get a staff account.</summary>
public sealed class StaffUser
{
    public Guid Id { get; set; } = Guid.NewGuid();
    /// <summary>Lower-cased, trimmed. Unique.</summary>
    public string Email { get; set; } = "";
    public string FullName { get; set; } = "";
    /// <summary>One of <see cref="Roles.Staff"/>.</summary>
    public string Role { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public bool Active { get; set; } = true;
    /// <summary>Staff provisioning is a permission on a designated primary Doctor, not a role.</summary>
    public bool CanProvisionStaff { get; set; }
    public int FailedLogins { get; set; }
    public DateTimeOffset? LockedUntil { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    /// <summary>Set for temporary passwords (new account, admin reset): the user must choose their own before working.</summary>
    public bool MustChangePassword { get; set; }
    public DateTimeOffset? PasswordChangedAt { get; set; }
    public DateTimeOffset? DeactivatedAt { get; set; }
    /// <summary>Where the person normally works. Empty = the main branch (database default).</summary>
    public Guid BranchId { get; set; }
    /// <summary>Business permissions chosen for this person; null = the defaults of the role (see <see cref="Domain.Permissions"/>).</summary>
    public string[]? Permissions { get; set; }
    public DoctorProfile? Doctor { get; set; }
}

public sealed class DoctorProfile
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public StaffUser User { get; set; } = null!;
    public string Specialty { get; set; } = "";
    public string Bio { get; set; } = "";
    public bool Active { get; set; } = true;
    /// <summary>Bit per weekday: bit 0 = Sunday … bit 6 = Saturday.</summary>
    public int WorkDays { get; set; } = 0b1011111; // Sun–Thu + Sat (Friday off)
    public TimeOnly WorkStart { get; set; } = new(9, 0);
    public TimeOnly WorkEnd { get; set; } = new(17, 0);
    public TimeOnly? BreakStart { get; set; } = new(13, 0);
    public TimeOnly? BreakEnd { get; set; } = new(13, 30);
    /// <summary>Where the doctor sees patients, e.g. "Room 2". Shown to staff and on the handoff.</summary>
    public string? Room { get; set; }
    /// <summary>The chair the doctor normally works at; another free one is used when it is taken.</summary>
    public Guid? ChairId { get; set; }

    public bool WorksOn(DayOfWeek day) => (WorkDays & (1 << (int)day)) != 0;
}

/// <summary>Patient portal login identity (verified email). NOT proof of owning a medical record.</summary>
public sealed class PortalAccount
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Email { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? LastLoginAt { get; set; }
    public bool AppointmentReminders { get; set; }
    public bool ClinicUpdates { get; set; }
    public DateTimeOffset? ConsentUpdatedAt { get; set; }
}

/// <summary>Staff-verified link between a portal account and a patient chart (self or guardian).</summary>
public sealed class PortalIdentityLink
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PortalAccountId { get; set; }
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    public string Relationship { get; set; } = "Self";
    public string Method { get; set; } = "InPersonIdCheck";
    public Guid VerifiedByUserId { get; set; }
    public DateTimeOffset VerifiedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? RevokedAt { get; set; }
    /// <summary>Name of the person who has this access, as checked at the desk (parents, guardians, carers).</summary>
    public string? PersonName { get; set; }
    /// <summary>The access ends by itself at this moment (for example a carer for a few weeks).</summary>
    public DateTimeOffset? EndsAt { get; set; }
    /// <summary>Reception confirmed that this access should continue although the patient has grown up.</summary>
    public DateTimeOffset? ReviewedAt { get; set; }
}

/// <summary>Server-side session so sign-out and expiry are enforced, not just cookie deletion.</summary>
public sealed class AuthSession
{
    public Guid Id { get; set; } = Guid.NewGuid();
    /// <summary>"Staff" or "Portal".</summary>
    public string SubjectType { get; set; } = "";
    public Guid SubjectId { get; set; }
    public string Role { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
}

public static class OtpPurpose
{
    public const string Login = "Login";
    /// <summary>Staff password recovery by emailed code.</summary>
    public const string StaffReset = "StaffReset";
}

/// <summary>One-time email code. Only a keyed hash is stored; one use; short expiry; limited attempts.</summary>
public sealed class OtpChallenge
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Email { get; set; } = "";
    public string Purpose { get; set; } = "";
    public string CodeHash { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? UsedAt { get; set; }
    public int Attempts { get; set; }
    /// <summary>Legacy, no longer written: online bookings were confirmed by an emailed code until December 2026.</summary>
    public Guid? BookingRequestId { get; set; }
}

// ============================================================================
// Scheduling
// ============================================================================

public sealed class Service
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public int SortOrder { get; set; }
    public bool Active { get; set; } = true;
    /// <summary>Length of a new booking (a multiple of <see cref="AppointmentRules.SlotMinutes"/>). Existing bookings keep their own length.</summary>
    public int DurationMinutes { get; set; } = AppointmentRules.SlotMinutes;
}

public sealed class Patient
{
    /// <summary>Immutable, opaque. Never derived from name/phone/email.</summary>
    public Guid Id { get; set; } = Guid.NewGuid();
    /// <summary>Human-readable chart code shown to staff, e.g. P-1001.</summary>
    public string Code { get; set; } = "";
    public string FullName { get; set; } = "";
    /// <summary>Normalized digits. Not unique: families may share a phone.</summary>
    public string Phone { get; set; } = "";
    public string? Email { get; set; }
    /// <summary>The patient agreed at the clinic to appointment emails at <see cref="Email"/>. Without it that address is only a contact detail.</summary>
    public bool AppointmentEmails { get; set; }
    public DateOnly? DateOfBirth { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid? CreatedBy { get; set; }
}

/// <summary>Attributed correction of a patient's identity fields. The chart keeps every earlier value.</summary>
public sealed class PatientIdentityChange
{
    public long Id { get; set; }
    public Guid PatientId { get; set; }
    public string Field { get; set; } = "";
    public string? OldValue { get; set; }
    public string? NewValue { get; set; }
    public string Reason { get; set; } = "";
    public Guid ChangedBy { get; set; }
    public DateTimeOffset ChangedAt { get; set; } = DateTimeOffset.UtcNow;
}

public enum AppointmentStatus { Confirmed, CheckedIn, WithDoctor, Completed, Cancelled, NoShow }

public static class AppointmentRules
{
    /// <summary>Statuses that occupy a doctor's time (backed by exclusion constraints: no overlap per doctor or per patient).</summary>
    public static readonly AppointmentStatus[] Active = [AppointmentStatus.Confirmed, AppointmentStatus.CheckedIn, AppointmentStatus.WithDoctor];
    public const int SlotMinutes = 30;
    /// <summary>Upcoming online (guest) bookings allowed per mobile number; more need a call to the clinic.</summary>
    public const int OnlinePerPhone = 3;
    public const int MaxMinutes = 240;

    public static bool IsValidLength(int minutes) => minutes is >= SlotMinutes and <= MaxMinutes && minutes % SlotMinutes == 0;
}

/// <summary>Online (guest) booking between "Your details" and the review step. Expires; is not an appointment.</summary>
public sealed class BookingRequest
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid DoctorId { get; set; }
    public Guid ServiceId { get; set; }
    public DateTimeOffset StartsAt { get; set; }
    public string FullName { get; set; } = "";
    public string Phone { get; set; } = "";
    /// <summary>Empty when the guest gave no email (it is optional and not verified).</summary>
    public string Email { get; set; } = "";
    public string? Reason { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset ExpiresAt { get; set; }
    /// <summary>Legacy, no longer written: set when online bookings were confirmed by an emailed code (until December 2026).</summary>
    public DateTimeOffset? VerifiedAt { get; set; }
    /// <summary>Set on confirmation: makes confirmation idempotent.</summary>
    public Guid? AppointmentId { get; set; }
}

public sealed class Appointment
{
    public Guid Id { get; set; } = Guid.NewGuid();
    /// <summary>Booking reference shown to people, e.g. A-7K3QX9.</summary>
    public string Reference { get; set; } = "";
    /// <summary>Null until Reception confirms identity for an online booking.</summary>
    public Guid? PatientId { get; set; }
    public Patient? Patient { get; set; }
    public Guid DoctorId { get; set; }
    public DoctorProfile Doctor { get; set; } = null!;
    public Guid ServiceId { get; set; }
    public Service Service { get; set; } = null!;
    /// <summary>Where it takes place: the doctor's branch when it was booked or moved to them.</summary>
    public Guid BranchId { get; set; }
    public Branch? Branch { get; set; }
    /// <summary>Given when the booking is saved, if the branch has chairs.</summary>
    public Guid? ChairId { get; set; }
    public Chair? Chair { get; set; }
    public DateTimeOffset StartsAt { get; set; }
    public DateTimeOffset EndsAt { get; set; }
    public AppointmentStatus Status { get; set; } = AppointmentStatus.Confirmed;
    public string? Reason { get; set; }
    public string? CancelReason { get; set; }
    /// <summary>"Reception", "Online" or "Portal".</summary>
    public string Source { get; set; } = "Reception";
    /// <summary>Booking contact as entered by the booker (online/portal). Not identity.</summary>
    public string? ContactName { get; set; }
    public string? ContactPhone { get; set; }
    public string? ContactEmail { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    /// <summary>The patient tapped "I'm here" in the portal. Only a message: Reception still checks them in.</summary>
    public DateTimeOffset? ArrivalReportedAt { get; set; }
    public DateTimeOffset? CheckedInAt { get; set; }
    public DateTimeOffset? WithDoctorAt { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
    /// <summary>Reception finished the handoff after the visit (next visit booked or not needed).</summary>
    public DateTimeOffset? CheckedOutAt { get; set; }
    /// <summary>Reception moved this waiting patient to the front of the queue.</summary>
    public bool Urgent { get; set; }
    /// <summary>The doctor asked for a next visit in about this many days (set when signing; carries no clinical detail).</summary>
    public int? NextVisitDays { get; set; }
    /// <summary>Optimistic concurrency token (PostgreSQL xmin).</summary>
    public uint Version { get; set; }

    public int Minutes => (int)(EndsAt - StartsAt).TotalMinutes;
}

/// <summary>Time that cannot be booked: one doctor's time off, or a clinic closure (<see cref="DoctorId"/> null).</summary>
public sealed class TimeOff
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid? DoctorId { get; set; }
    public DoctorProfile? Doctor { get; set; }
    public DateTimeOffset StartsAt { get; set; }
    public DateTimeOffset EndsAt { get; set; }
    public string? Reason { get; set; }
    public Guid CreatedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>A patient who wants an appointment (or an earlier one) when a suitable time becomes free.</summary>
public sealed class WaitlistEntry
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    /// <summary>Null = any doctor.</summary>
    public Guid? DoctorId { get; set; }
    public Guid ServiceId { get; set; }
    public Service Service { get; set; } = null!;
    /// <summary>The later booking to bring forward, when the patient already has one.</summary>
    public Guid? AppointmentId { get; set; }
    public Appointment? Appointment { get; set; }
    public string? Note { get; set; }
    public Guid CreatedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? ClosedAt { get; set; }
    /// <summary>"Booked" or "Removed".</summary>
    public string? ClosedReason { get; set; }
    public uint Version { get; set; }
}

public static class NoticeKind
{
    public const string Confirmed = "Confirmed";
    public const string Moved = "Moved";
    public const string Cancelled = "Cancelled";
    /// <summary>The day before the appointment.</summary>
    public const string Reminder = "Reminder";
    /// <summary>The requested next visit is due and nothing is booked yet.</summary>
    public const string Recall = "Recall";
}

/// <summary>
/// Outbox of appointment emails, written in the same transaction as the change it reports. Holds no message text and no
/// address: both are worked out when it is sent, so a later change or withdrawn consent is respected.
/// </summary>
public sealed class AppointmentNotice
{
    public long Id { get; set; }
    public Guid AppointmentId { get; set; }
    public string Kind { get; set; } = "";
    /// <summary>The appointment time this notice is about; it is not sent when the appointment has moved on since.</summary>
    public DateTimeOffset StartsAt { get; set; }
    public DateTimeOffset DueAt { get; set; }
    public DateTimeOffset? SentAt { get; set; }
    /// <summary>Why it was not sent: no recipient who agreed, or no longer true.</summary>
    public string? SkippedReason { get; set; }
    public int Attempts { get; set; }
}

/// <summary>Append-only appointment history (status changes, reschedules, cancellations).</summary>
public sealed class AppointmentEvent
{
    public long Id { get; set; }
    public Guid AppointmentId { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public string ActorType { get; set; } = "";
    public Guid? ActorId { get; set; }
    public string Action { get; set; } = "";
    public string? FromStatus { get; set; }
    public string? ToStatus { get; set; }
    public DateTimeOffset? FromStart { get; set; }
    public DateTimeOffset? ToStart { get; set; }
    public string? Reason { get; set; }
}

/// <summary>Reception marks an operational follow-up as handled (call made, referral arranged…).</summary>
public sealed class FollowUpContact
{
    public Guid Id { get; set; } = Guid.NewGuid();
    /// <summary>"Appointment" or "Referral".</summary>
    public string Kind { get; set; } = "";
    public Guid TargetId { get; set; }
    public Guid ContactedBy { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public string? Note { get; set; }
}

// ============================================================================
// Clinical
// ============================================================================

/// <summary>Unknown is distinct from None: never assume "no allergies".</summary>
public enum AllergyStatus { Unknown, None, Known }

/// <summary>Append-only medical history: the latest entry is current; earlier versions are retained.</summary>
public sealed class MedicalHistoryEntry
{
    public long Id { get; set; }
    public Guid PatientId { get; set; }
    public AllergyStatus AllergyStatus { get; set; }
    public string[] Allergies { get; set; } = [];
    public string[] Conditions { get; set; } = [];
    /// <summary>Current medicines as reported (stored as jsonb). Names may match the medication catalogue.</summary>
    public List<MedicationEntry> Medications { get; set; } = [];
    public string? Notes { get; set; }
    public Guid RecordedBy { get; set; }
    public DateTimeOffset RecordedAt { get; set; } = DateTimeOffset.UtcNow;
}

public enum VisitStatus { Draft, Signed }

/// <summary>
/// One clinical encounter. UI label "Diagnosis" maps to: complaints (S), findings (O),
/// category/severity (A), treatment/prescription/referral (P).
/// </summary>
public sealed class Visit
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid AppointmentId { get; set; }
    public Appointment Appointment { get; set; } = null!;
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    public Guid DoctorId { get; set; }
    public DoctorProfile Doctor { get; set; } = null!;
    public VisitStatus Status { get; set; } = VisitStatus.Draft;
    public DateTimeOffset OpenedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? HistoryReviewedAt { get; set; }
    public string[] Complaints { get; set; } = [];
    public string? Category { get; set; }
    public string? Severity { get; set; }
    public int? Tooth { get; set; }
    public string[] Findings { get; set; } = [];
    public string? Notes { get; set; }
    public DateTimeOffset? SignedAt { get; set; }
    public Guid? SignedBy { get; set; }
    /// <summary>High-level safety alerts the doctor overrode when signing, with their reasons (jsonb; frozen with the visit).</summary>
    public List<SafetyAcknowledgement> SafetyAcknowledgements { get; set; } = [];
    /// <summary>Structured examination (jsonb; empty = not recorded).</summary>
    public VisitExamination Examination { get; set; } = new();
    /// <summary>Six-site periodontal chart (Phase 3c); null when none was recorded in this visit.</summary>
    public PerioChart? Perio { get; set; }
    public uint Version { get; set; }

    public List<ToothFinding> ToothFindings { get; set; } = [];
    public List<TreatmentStep> TreatmentSteps { get; set; } = [];
    public List<Prescription> Prescriptions { get; set; } = [];
    public List<Referral> Referrals { get; set; } = [];
    public List<VisitAmendment> Amendments { get; set; } = [];
    /// <summary>Earlier planned steps completed during this visit.</summary>
    public List<TreatmentStepCompletion> Completions { get; set; } = [];
    /// <summary>Specialist records updated in this visit (Phase 7).</summary>
    public List<SpecialtyEntry> SpecialtyEntries { get; set; } = [];
}

public sealed class ToothFinding
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VisitId { get; set; }
    public Guid PatientId { get; set; }
    public int Tooth { get; set; }
    /// <summary>Readable description ("Filling (MO, Composite), done"), kept for every consumer that shows text.</summary>
    public string Finding { get; set; } = "";
    /// <summary>Chart condition code (<see cref="DentalChart.Conditions"/>).</summary>
    public string Condition { get; set; } = "other";
    /// <summary>Surfaces in canonical order (subset of "MODBLC"); empty = whole tooth or unspecified.</summary>
    public string Surfaces { get; set; } = "";
    /// <summary>existing | planned | completed.</summary>
    public string Status { get; set; } = DentalChart.Existing;
    public string? Material { get; set; }
    /// <summary>The doctor's own wording for an "other" finding.</summary>
    public string? Detail { get; set; }
    public string? Note { get; set; }
    public Guid AuthorId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>
/// "Break-glass" access: a doctor without a care relationship opens a record for a stated clinical reason.
/// Time-limited and audited; the clinical lead can review every grant in the audit log.
/// </summary>
public sealed class EmergencyAccessGrant
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid DoctorId { get; set; }
    public Guid PatientId { get; set; }
    public string Reason { get; set; } = "";
    public DateTimeOffset GrantedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset ExpiresAt { get; set; }
}

/// <summary>
/// Completion of a treatment step planned in an earlier (signed) visit, recorded in the visit where it was done.
/// The signed plan is never edited; progress is a separate, attributed record.
/// </summary>
public sealed class TreatmentStepCompletion
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid StepId { get; set; }
    public Guid VisitId { get; set; }
    public Guid PatientId { get; set; }
    public Guid CompletedBy { get; set; }
    public DateTimeOffset CompletedAt { get; set; } = DateTimeOffset.UtcNow;
}

public enum TreatmentStatus { Planned, Completed }

public sealed class TreatmentStep
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VisitId { get; set; }
    public Guid PatientId { get; set; }
    public string Procedure { get; set; } = "";
    public int? Tooth { get; set; }
    public TreatmentStatus Status { get; set; } = TreatmentStatus.Planned;
    /// <summary>Patient publication is opt-in per item (default false).</summary>
    public bool SharedWithPatient { get; set; }
    /// <summary>The accepted treatment-plan item this step carries out (completed steps only).</summary>
    public Guid? PlanItemId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>Clinician-entered only. Never generated or inferred.</summary>
public sealed class Prescription
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VisitId { get; set; }
    public Guid PatientId { get; set; }
    public Guid DoctorId { get; set; }
    public string Medication { get; set; } = "";
    public string Instructions { get; set; } = "";
    public bool SharedWithPatient { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? SignedAt { get; set; }
    public DateTimeOffset? PublishedAt { get; set; }
}

public enum ReferralStatus { Open, Arranged }

public sealed class Referral
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VisitId { get; set; }
    public Guid PatientId { get; set; }
    /// <summary>Operational field Reception may see.</summary>
    public string Destination { get; set; } = "";
    /// <summary>Clinical reason: Doctor only.</summary>
    public string? Reason { get; set; }
    public ReferralStatus Status { get; set; } = ReferralStatus.Open;
    public bool SharedWithPatient { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>Dated, attributed correction to a signed visit. The signed record itself never changes.</summary>
public sealed class VisitAmendment
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VisitId { get; set; }
    public Guid AuthorId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public string Reason { get; set; } = "";
    public string Text { get; set; } = "";
}

/// <summary>Immutable audit trail. Detail is redacted: no clinical content or secrets.</summary>
public sealed class AuditEntry
{
    public long Id { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public string ActorType { get; set; } = "";
    public Guid? ActorId { get; set; }
    public string Action { get; set; } = "";
    public string Entity { get; set; } = "";
    public string? EntityId { get; set; }
    public string? Detail { get; set; }
}

// ============================================================================
// AI clinical assistant (local model; every output needs the doctor's approval)
// ============================================================================

public enum AssistantNoteStatus { Generated, Approved, Discarded }

/// <summary>
/// Output of the local AI assistant for one visit. The model's original answer is kept unchanged for audit;
/// the approved fields hold what the doctor edited and approved. Never shown to patients or Reception.
/// </summary>
public sealed class AssistantNote
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VisitId { get; set; }
    public Guid PatientId { get; set; }
    public Guid RequestedBy { get; set; }
    public AssistantNoteStatus Status { get; set; } = AssistantNoteStatus.Generated;
    public string Model { get; set; } = "";
    public DateTimeOffset GeneratedAt { get; set; } = DateTimeOffset.UtcNow;
    public int GenerationMs { get; set; }
    /// <summary>The model's raw answer, unchanged (audit trail).</summary>
    public string GeneratedJson { get; set; } = "";
    public string Summary { get; set; } = "";
    public string Subjective { get; set; } = "";
    public string Objective { get; set; } = "";
    public string Assessment { get; set; } = "";
    public string Plan { get; set; } = "";
    public string[] MissingInformation { get; set; } = [];
    public string[] SuggestedQuestions { get; set; } = [];
    /// <summary>What the patient said in the conversation the doctor entered (scribe). The conversation itself is never stored.</summary>
    public string[] PatientReported { get; set; } = [];
    /// <summary>Scribe: drafted statements nobody made, removed from the note and shown until the doctor decides; cleared on approval.</summary>
    public string[] LeftOut { get; set; } = [];
    /// <summary>True when the draft was generated with a conversation.</summary>
    public bool FromConversation { get; set; }
    public string[] SafetyWarnings { get; set; } = [];
    public bool EditedByDoctor { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
    public DateTimeOffset? DiscardedAt { get; set; }
}

/// <summary>FDI (ISO 3950) tooth numbering: permanent 11–48 and primary (deciduous) 51–85.</summary>
public static class Fdi
{
    public static readonly int[] Adult =
    [
        18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28,
        48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38,
    ];

    public static bool IsValidAdult(int tooth) => tooth / 10 is >= 1 and <= 4 && tooth % 10 is >= 1 and <= 8;

    /// <summary>Primary teeth: quadrants 5–8, positions 1–5 (51–55, 61–65, 71–75, 81–85).</summary>
    public static bool IsValidPrimary(int tooth) => tooth / 10 is >= 5 and <= 8 && tooth % 10 is >= 1 and <= 5;

    public static bool IsValid(int tooth) => IsValidAdult(tooth) || IsValidPrimary(tooth);
}

/// <summary>A medicine the patient currently takes (part of a medical-history version).</summary>
public sealed record MedicationEntry(string Name, string? Dose, string? Frequency);

/// <summary>A high-level safety alert the doctor acknowledged (overrode) when signing, with the reason.</summary>
public sealed record SafetyAcknowledgement(string Code, string Title, string Reason, DateTimeOffset AcknowledgedAt);

/// <summary>Kinds of configurable clinical terminology.</summary>
public enum CatalogKind { Complaint, Finding, Assessment, ToothFinding, Procedure, Referral, Allergy, Condition, Medication }

/// <summary>
/// One configurable clinical term (managed by the clinical lead). Records store the label text, so renaming or
/// deactivating an entry never changes what a signed record says. Entries are deactivated, never deleted.
/// </summary>
public sealed class CatalogEntry
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public CatalogKind Kind { get; set; }
    public string Label { get; set; } = "";
    public bool Active { get; set; } = true;
    public int SortOrder { get; set; }
    /// <summary>Condition / Medication: safety rule flags (see <c>RiskFlags</c>).</summary>
    public string[] RiskFlags { get; set; } = [];
    /// <summary>Medication: allergy group it belongs to (e.g. "Penicillin", "NSAIDs") for allergy-conflict checks.</summary>
    public string? DrugClass { get; set; }
    /// <summary>Procedure: invasive/surgical (raises bleeding and osteonecrosis alerts to high).</summary>
    public bool Invasive { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid? UpdatedBy { get; set; }
    public uint Version { get; set; }
}

/// <summary>The fixed vocabulary of safety-rule flags a condition or medication can carry.</summary>
public static class RiskFlags
{
    public const string Bleeding = "bleeding";
    public const string Antiresorptive = "antiresorptive";
    public const string Immunosuppression = "immunosuppression";
    public const string Diabetes = "diabetes";
    public const string Cardiac = "cardiac";
    public const string Pregnancy = "pregnancy";
    public const string Asthma = "asthma";
    public const string Radiotherapy = "radiotherapy";
    public static readonly string[] All = [Bleeding, Antiresorptive, Immunosuppression, Diabetes, Cardiac, Pregnancy, Asthma, Radiotherapy];
}

/// <summary>
/// Structured examination recorded in a visit (jsonb on the visit; frozen with it when signed).
/// Null or empty fields mean "not examined / not recorded", never "normal".
/// </summary>
public sealed class VisitExamination
{
    public int? BpSystolic { get; set; }
    public int? BpDiastolic { get; set; }
    public int? Pulse { get; set; }
    public string? FacialSymmetry { get; set; }
    public string? Tmj { get; set; }
    public string? LymphNodes { get; set; }
    public int? MaxOpeningMm { get; set; }
    public string? ExtraOralNote { get; set; }
    public List<SoftTissueFinding> SoftTissue { get; set; } = [];
    public string? OralHygiene { get; set; }
    /// <summary>BPE code per sextant, in <see cref="ExamOptions.BpeSextants"/> order; "" = not recorded.</summary>
    public string[] Bpe { get; set; } = [];

    public static bool IsEmpty(VisitExamination? e) => e is null ||
        (e.BpSystolic is null && e.BpDiastolic is null && e.Pulse is null && e.FacialSymmetry is null && e.Tmj is null && e.LymphNodes is null
         && e.MaxOpeningMm is null && string.IsNullOrWhiteSpace(e.ExtraOralNote) && e.SoftTissue.Count == 0 && e.OralHygiene is null
         && e.Bpe.All(string.IsNullOrEmpty));
}

/// <summary>One intra-oral soft-tissue site examined in a visit.</summary>
public sealed record SoftTissueFinding(string Site, string Status, string? Note);

/// <summary>The fixed vocabularies of the structured examination (validated on the server).</summary>
public static class ExamOptions
{
    public static readonly string[] FacialSymmetry = ["Normal", "Asymmetry"];
    public static readonly string[] Tmj = ["Normal", "Clicking", "Tender", "Limited opening"];
    public static readonly string[] LymphNodes = ["Normal", "Palpable", "Tender"];
    public static readonly string[] OralHygiene = ["Good", "Fair", "Poor"];
    public static readonly string[] SoftTissueSites = ["Lips", "Buccal mucosa", "Tongue", "Floor of mouth", "Hard and soft palate", "Oropharynx", "Gingiva"];
    public static readonly string[] SoftTissueStatus = ["Normal", "Abnormal"];
    /// <summary>Basic Periodontal Examination: 0–4, "*" marks furcation involvement, "X" = no functional teeth in the sextant.</summary>
    public static readonly string[] Bpe = ["0", "1", "2", "3", "4", "0*", "1*", "2*", "3*", "4*", "X"];
    public static readonly string[] BpeSextants = ["Upper right (18–14)", "Upper anterior (13–23)", "Upper left (24–28)", "Lower left (38–34)", "Lower anterior (33–43)", "Lower right (44–48)"];
}

/// <summary>
/// A reusable visit template: structured entries a doctor can apply to a draft in one click. Personal (owner set) or
/// clinic-wide (no owner; managed by the clinical lead). Never deleted, only archived, so usage history stays meaningful.
/// </summary>
public sealed class VisitTemplate
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    /// <summary>Null = clinic-wide template.</summary>
    public Guid? OwnerUserId { get; set; }
    /// <summary>Structured content (jsonb).</summary>
    public TemplateContent Content { get; set; } = new();
    public bool Active { get; set; } = true;
    public int UsageCount { get; set; }
    public DateTimeOffset? LastUsedAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public Guid CreatedBy { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public Guid UpdatedBy { get; set; }
    public uint Version { get; set; }
}

/// <summary>What a template fills in. Labels are stored as text, like the visit itself.</summary>
public sealed class TemplateContent
{
    public string[] Complaints { get; set; } = [];
    public string[] Findings { get; set; } = [];
    public string? Category { get; set; }
    public string? Severity { get; set; }
    public string? Notes { get; set; }
    public List<TemplatePlanItem> Plan { get; set; } = [];
    public List<TemplatePrescription> Prescriptions { get; set; } = [];
    public string[] Referrals { get; set; } = [];
    /// <summary>Mark every soft-tissue site not yet examined as normal (routine check-ups).</summary>
    public bool SoftTissuesNormal { get; set; }
    public string? OralHygiene { get; set; }
}

/// <summary>A planned step; <see cref="OnVisitTooth"/> uses the tooth chosen in the visit's diagnosis.</summary>
public sealed record TemplatePlanItem(string Procedure, bool OnVisitTooth, string Status);

public sealed record TemplatePrescription(string Medication, string Instructions);

/* ---------------- Multi-visit treatment plans (Phase 2e) ---------------- */

/// <summary>
/// Draft (editable) → Presented (content frozen, awaiting the patient's decision) → Accepted / Declined (with an immutable
/// consent record). A decided plan is changed only by revising it, which supersedes it with a new draft.
/// </summary>
/// <summary>ConsentWithdrawn: the patient withdrew consent after accepting; work already done stays recorded, the rest is not carried out.</summary>
public enum PlanStatus { Draft, Presented, Accepted, Declined, Superseded, Withdrawn, ConsentWithdrawn }

public sealed class TreatmentPlan
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    public string Title { get; set; } = "";
    /// <summary>Explanation for the patient (shown on the plan and in the portal).</summary>
    public string? Notes { get; set; }
    public PlanStatus Status { get; set; } = PlanStatus.Draft;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public Guid UpdatedBy { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public DateTimeOffset? PresentedAt { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public Guid? AcceptedOptionId { get; set; }
    /// <summary>The plan this one revises (that plan is Superseded).</summary>
    public Guid? RevisesPlanId { get; set; }
    public uint Version { get; set; }
    public List<TreatmentPlanOption> Options { get; set; } = [];
}

/// <summary>One alternative within a plan (e.g. "Root canal and crown" vs "Extraction and implant").</summary>
public sealed class TreatmentPlanOption
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PlanId { get; set; }
    public string Title { get; set; } = "";
    public bool Recommended { get; set; }
    public string? Benefits { get; set; }
    public string? Considerations { get; set; }
    public int SortOrder { get; set; }
    public List<TreatmentPlanItem> Items { get; set; } = [];
}

public sealed class TreatmentPlanItem
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OptionId { get; set; }
    public Guid PlanId { get; set; }
    /// <summary>1 Urgent care · 2 Disease control · 3 Definitive treatment · 4 Maintenance.</summary>
    public int Phase { get; set; } = 3;
    public string Priority { get; set; } = "Routine";
    public string Procedure { get; set; } = "";
    public int? Tooth { get; set; }
    public int EstimatedVisits { get; set; } = 1;
    public string? Note { get; set; }
    public int SortOrder { get; set; }
}

/// <summary>
/// The patient's documented decision on a presented plan (acceptance or informed refusal). Append-only: the exact consent
/// text, a snapshot of the plan as presented and the on-screen signature are stored with a SHA-256 hash over all of them.
/// </summary>
public sealed class TreatmentConsent
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PlanId { get; set; }
    public Guid PatientId { get; set; }
    public string Decision { get; set; } = "";
    public Guid? OptionId { get; set; }
    public string SignerName { get; set; } = "";
    public string SignerRelationship { get; set; } = "Patient";
    public bool DiscussedRisks { get; set; }
    public bool DiscussedAlternatives { get; set; }
    public bool QuestionsAnswered { get; set; }
    public string ConsentText { get; set; } = "";
    public string PlanSnapshot { get; set; } = "";
    /// <summary>PNG data URL of the signature drawn on screen.</summary>
    public string Signature { get; set; } = "";
    public string ContentHash { get; set; } = "";
    public Guid RecordedBy { get; set; }
    public DateTimeOffset RecordedAt { get; set; }
}

/// <summary>
/// The patient (or their representative) withdrew consent to an accepted plan. Append-only; one per plan. Remaining items are no
/// longer offered in visits; completed items stay in the record. Hashed like the consent itself.
/// </summary>
public sealed class TreatmentConsentWithdrawal
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PlanId { get; set; }
    public Guid PatientId { get; set; }
    public string SignerName { get; set; } = "";
    public string SignerRelationship { get; set; } = "Patient";
    public string Method { get; set; } = "In person";
    public string Reason { get; set; } = "";
    /// <summary>The clinician confirms the consequences of stopping were explained (and the treatment done so far stays recorded).</summary>
    public bool ConsequencesExplained { get; set; }
    /// <summary>PNG data URL when withdrawn in person; null by phone or in writing.</summary>
    public string? Signature { get; set; }
    public int ItemsDone { get; set; }
    public int ItemsNotDone { get; set; }
    public string ContentHash { get; set; } = "";
    public Guid RecordedBy { get; set; }
    public DateTimeOffset RecordedAt { get; set; }
}

public static class PlanOptions
{
    public static readonly string[] Phases = ["Urgent care", "Disease control", "Definitive treatment", "Maintenance"];
    public static readonly string[] Priorities = ["Urgent", "High", "Routine", "Elective"];
    public static readonly string[] SignerRelationships = ["Patient", "Parent", "Guardian", "Representative"];
    /// <summary>How a withdrawal of consent reached the clinic. Only "In person" carries a signature.</summary>
    public static readonly string[] WithdrawalMethods = ["In person", "By phone", "In writing"];
}

/* ---------------- Printed documents (Phase 2f) ---------------- */

/// <summary>
/// One issued printout (prescription, visit summary or treatment plan) with an unguessable verification code and a
/// SHA-256 hash of its content at issue time. Anyone holding the paper can check it against the record; append-only.
/// </summary>
public sealed class IssuedDocument
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Kind { get; set; } = "";
    public Guid EntityId { get; set; }
    public Guid PatientId { get; set; }
    public string Code { get; set; } = "";
    public string ContentHash { get; set; } = "";
    public Guid IssuedBy { get; set; }
    public DateTimeOffset IssuedAt { get; set; }
}
