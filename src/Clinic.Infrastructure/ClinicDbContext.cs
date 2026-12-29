using Clinic.Domain;
using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Infrastructure;

public sealed partial class ClinicDbContext(DbContextOptions<ClinicDbContext> options) : DbContext(options), IDataProtectionKeyContext
{
    /// <summary>ASP.NET Core data-protection keys (cookie encryption), shared by every API instance.</summary>
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();
    public const string PatientCodeSequence = "patient_code_seq";

    /// <summary>Next chart number from the database sequence (atomic under concurrency).</summary>
    public async Task<string> NextPatientCodeAsync(CancellationToken ct = default)
    {
        var n = await Database.SqlQueryRaw<long>($"SELECT nextval('clinic.{PatientCodeSequence}') AS \"Value\"").SingleAsync(ct);
        return $"P-{n}";
    }

    /// <summary>SQL that moves the chart-number sequence past every existing P-#### code (idempotent).</summary>
    public const string SyncPatientCodeSequenceSql = """
        SELECT setval('clinic.patient_code_seq',
            GREATEST(1000, COALESCE((SELECT MAX(substring("Code" from 3)::bigint) FROM clinic."Patients" WHERE "Code" ~ '^P-[0-9]+$'), 1000)));
        """;

    public Task SyncPatientCodeSequenceAsync(CancellationToken ct = default) => Database.ExecuteSqlRawAsync(SyncPatientCodeSequenceSql, ct);
    public DbSet<PatientIdentityChange> PatientIdentityChanges => Set<PatientIdentityChange>();
    public DbSet<EmergencyAccessGrant> EmergencyAccess => Set<EmergencyAccessGrant>();
    public DbSet<TreatmentStepCompletion> TreatmentCompletions => Set<TreatmentStepCompletion>();
    public DbSet<StaffUser> StaffUsers => Set<StaffUser>();
    public DbSet<DoctorProfile> Doctors => Set<DoctorProfile>();
    public DbSet<PortalAccount> PortalAccounts => Set<PortalAccount>();
    public DbSet<PortalIdentityLink> PortalLinks => Set<PortalIdentityLink>();
    public DbSet<AuthSession> Sessions => Set<AuthSession>();
    public DbSet<OtpChallenge> OtpChallenges => Set<OtpChallenge>();
    public DbSet<Service> Services => Set<Service>();
    public DbSet<Patient> Patients => Set<Patient>();
    public DbSet<BookingRequest> BookingRequests => Set<BookingRequest>();
    public DbSet<Appointment> Appointments => Set<Appointment>();
    public DbSet<AppointmentEvent> AppointmentEvents => Set<AppointmentEvent>();
    public DbSet<FollowUpContact> FollowUpContacts => Set<FollowUpContact>();
    public DbSet<TimeOff> TimeOff => Set<TimeOff>();
    public DbSet<WaitlistEntry> Waitlist => Set<WaitlistEntry>();
    public DbSet<AppointmentNotice> AppointmentNotices => Set<AppointmentNotice>();
    public DbSet<MedicalHistoryEntry> MedicalHistory => Set<MedicalHistoryEntry>();
    public DbSet<Visit> Visits => Set<Visit>();
    public DbSet<ToothFinding> ToothFindings => Set<ToothFinding>();
    public DbSet<TreatmentStep> TreatmentSteps => Set<TreatmentStep>();
    public DbSet<Prescription> Prescriptions => Set<Prescription>();
    public DbSet<Referral> Referrals => Set<Referral>();
    public DbSet<VisitAmendment> Amendments => Set<VisitAmendment>();
    public DbSet<AuditEntry> Audit => Set<AuditEntry>();
    public DbSet<AssistantNote> AssistantNotes => Set<AssistantNote>();
    public DbSet<PatientExplanation> Explanations => Set<PatientExplanation>();
    public DbSet<CatalogEntry> Catalog => Set<CatalogEntry>();
    public DbSet<VisitTemplate> VisitTemplates => Set<VisitTemplate>();
    public DbSet<TreatmentPlan> TreatmentPlans => Set<TreatmentPlan>();
    public DbSet<TreatmentPlanOption> TreatmentPlanOptions => Set<TreatmentPlanOption>();
    public DbSet<TreatmentPlanItem> TreatmentPlanItems => Set<TreatmentPlanItem>();
    public DbSet<TreatmentConsent> TreatmentConsents => Set<TreatmentConsent>();
    public DbSet<TreatmentConsentWithdrawal> TreatmentConsentWithdrawals => Set<TreatmentConsentWithdrawal>();
    public DbSet<IssuedDocument> IssuedDocuments => Set<IssuedDocument>();
    public DbSet<PatientScan> Scans => Set<PatientScan>();
    public DbSet<ScanChunk> ScanChunks => Set<ScanChunk>();
    public DbSet<StoredFile> StoredFiles => Set<StoredFile>();
    public DbSet<StoredFileChunk> StoredFileChunks => Set<StoredFileChunk>();
    public DbSet<PatientImage> Images => Set<PatientImage>();
    public DbSet<ImageCorrection> ImageCorrections => Set<ImageCorrection>();
    public DbSet<ImageAnnotationSet> ImageAnnotations => Set<ImageAnnotationSet>();
    public DbSet<ImageShare> ImageShares => Set<ImageShare>();
    public DbSet<SpecialtyCase> SpecialtyCases => Set<SpecialtyCase>();
    public DbSet<SpecialtyEntry> SpecialtyEntries => Set<SpecialtyEntry>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.HasDefaultSchema("clinic");
        // Chart numbers (P-1001…) come from a sequence: concurrent registrations can never collide.
        b.HasSequence<long>(PatientCodeSequence).StartsAt(1001);
        ConfigureBusiness(b);
        ConfigurePatientServices(b);

        b.Entity<StaffUser>(e =>
        {
            e.HasIndex(x => x.Email).IsUnique();
            e.Property(x => x.Email).HasMaxLength(200);
            e.Property(x => x.FullName).HasMaxLength(120);
            e.Property(x => x.Role).HasMaxLength(20);
            e.ToTable(t => t.HasCheckConstraint("ck_staff_role", "\"Role\" IN ('Doctor','Reception','Manager')"));
        });

        b.Entity<DoctorProfile>(e =>
        {
            e.HasOne(x => x.User).WithOne(u => u.Doctor).HasForeignKey<DoctorProfile>(x => x.UserId);
            e.HasIndex(x => x.UserId).IsUnique();
            e.Property(x => x.Specialty).HasMaxLength(80);
            e.Property(x => x.Bio).HasMaxLength(300);
        });

        b.Entity<PortalAccount>(e =>
        {
            e.HasIndex(x => x.Email).IsUnique();
            e.Property(x => x.Email).HasMaxLength(200);
        });

        b.Entity<PortalIdentityLink>(e =>
        {
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId);
            e.HasOne<PortalAccount>().WithMany().HasForeignKey(x => x.PortalAccountId);
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.VerifiedByUserId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => new { x.PortalAccountId, x.PatientId }).IsUnique().HasFilter("\"RevokedAt\" IS NULL");
        });

        b.Entity<AuthSession>(e => e.HasIndex(x => x.SubjectId));

        b.Entity<OtpChallenge>(e =>
        {
            e.HasIndex(x => new { x.Email, x.Purpose, x.CreatedAt });
            e.Property(x => x.Email).HasMaxLength(200);
        });

        b.Entity<Service>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.DurationMinutes).HasDefaultValue(AppointmentRules.SlotMinutes);
            e.ToTable(t => t.HasCheckConstraint("ck_service_duration", "\"DurationMinutes\" BETWEEN 30 AND 240 AND \"DurationMinutes\" % 30 = 0"));
        });
        b.Entity<DoctorProfile>(e => e.Property(x => x.Room).HasMaxLength(40));
        b.Entity<TimeOff>(e =>
        {
            e.HasIndex(x => x.EndsAt);
            e.Property(x => x.Reason).HasMaxLength(120);
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId);
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.CreatedBy).OnDelete(DeleteBehavior.Restrict);
            e.ToTable(t => t.HasCheckConstraint("ck_time_off_range", "\"EndsAt\" > \"StartsAt\""));
        });
        b.Entity<WaitlistEntry>(e =>
        {
            // One open request per patient and service: pressing the button twice does not add them twice.
            e.HasIndex(x => new { x.PatientId, x.ServiceId }).IsUnique().HasDatabaseName("ux_waitlist_open").HasFilter("\"ClosedAt\" IS NULL");
            e.Property(x => x.Note).HasMaxLength(200);
            e.Property(x => x.ClosedReason).HasMaxLength(20);
            e.Property(x => x.Version).IsRowVersion();
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Service).WithMany().HasForeignKey(x => x.ServiceId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Appointment).WithMany().HasForeignKey(x => x.AppointmentId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<DoctorProfile>().WithMany().HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.CreatedBy).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<AppointmentNotice>(e =>
        {
            e.HasIndex(x => new { x.AppointmentId, x.Kind, x.StartsAt }).IsUnique().HasDatabaseName("ux_notice_once")
                .HasFilter("\"Kind\" IN ('Reminder','Recall')"); // a patient can be moved to the same time twice, but is reminded once
            e.HasIndex(x => x.DueAt).HasFilter("\"SentAt\" IS NULL AND \"SkippedReason\" IS NULL");
            e.Property(x => x.Kind).HasMaxLength(20);
            e.Property(x => x.SkippedReason).HasMaxLength(60);
            e.HasOne<Appointment>().WithMany().HasForeignKey(x => x.AppointmentId);
        });

        b.Entity<Patient>(e =>
        {
            e.HasIndex(x => x.Code).IsUnique();
            e.HasIndex(x => x.Phone);
            e.HasIndex(x => x.Email);
            e.Property(x => x.FullName).HasMaxLength(120);
            e.Property(x => x.Phone).HasMaxLength(20);
            e.Property(x => x.Email).HasMaxLength(200);
        });

        b.Entity<BookingRequest>(e =>
        {
            e.Property(x => x.Email).HasMaxLength(200);
            e.Property(x => x.AppointmentId).IsConcurrencyToken(); // one request becomes one appointment
        });

        b.Entity<Appointment>(e =>
        {
            e.HasIndex(x => x.Reference).IsUnique();
            e.HasIndex(x => x.PatientId);
            e.HasIndex(x => x.ContactEmail);
            // The double-booking guards. Equal start times: this index. Any overlap (visits have different lengths), per doctor
            // and per patient: exclusion constraints ex_appointments_doctor_overlap / ex_appointments_patient_overlap, created
            // with raw SQL in the Scheduling migration.
            e.HasIndex(x => new { x.DoctorId, x.StartsAt })
                .IsUnique()
                .HasDatabaseName("ux_appointments_active_slot")
                .HasFilter("\"Status\" IN ('Confirmed','CheckedIn','WithDoctor')");
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(20);
            e.Property(x => x.Version).IsRowVersion();
            e.Ignore(x => x.Minutes);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_appointment_range", "\"EndsAt\" > \"StartsAt\"");
                t.HasCheckConstraint("ck_appointment_next_visit", "\"NextVisitDays\" IS NULL OR \"NextVisitDays\" BETWEEN 1 AND 365");
            });
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId);
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId);
            e.HasOne(x => x.Service).WithMany().HasForeignKey(x => x.ServiceId);
        });

        b.Entity<AppointmentEvent>(e =>
        {
            e.HasIndex(x => x.AppointmentId);
            e.HasOne<Appointment>().WithMany().HasForeignKey(x => x.AppointmentId);
        });

        b.Entity<FollowUpContact>(e => e.HasIndex(x => new { x.Kind, x.TargetId }));

        b.Entity<CatalogEntry>(e =>
        {
            e.Property(x => x.Kind).HasConversion<string>().HasMaxLength(20);
            e.Property(x => x.Label).HasMaxLength(80);
            e.Property(x => x.DrugClass).HasMaxLength(40);
            e.Property(x => x.Version).IsRowVersion();
            e.HasIndex(x => new { x.Kind, x.Active, x.SortOrder });
            // Case-insensitive uniqueness of (Kind, lower(Label)) is a raw index created in the migration.
        });

        b.Entity<VisitTemplate>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(60);
            e.Property(x => x.Description).HasMaxLength(200);
            e.Property(x => x.Content).HasColumnType("jsonb").HasConversion(Json.Converter<TemplateContent>(), Json.Comparer<TemplateContent>());
            e.Property(x => x.Version).IsRowVersion();
            e.HasIndex(x => new { x.OwnerUserId, x.Active });
            // Name uniqueness per scope (case-insensitive) is a raw index created in the migration.
        });

        b.Entity<TreatmentPlan>(e =>
        {
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.Title).HasMaxLength(100);
            e.Property(x => x.Notes).HasMaxLength(1000);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(20);
            e.Property(x => x.Version).IsRowVersion();
            e.HasMany(x => x.Options).WithOne().HasForeignKey(o => o.PlanId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<TreatmentPlanOption>(e =>
        {
            e.Property(x => x.Title).HasMaxLength(100);
            e.Property(x => x.Benefits).HasMaxLength(600);
            e.Property(x => x.Considerations).HasMaxLength(600);
            e.HasMany(x => x.Items).WithOne().HasForeignKey(i => i.OptionId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<TreatmentPlanItem>(e =>
        {
            e.HasIndex(x => x.PlanId);
            e.Property(x => x.Priority).HasMaxLength(10);
            e.Property(x => x.Procedure).HasMaxLength(200);
            e.Property(x => x.Note).HasMaxLength(300);
        });
        b.Entity<PatientScan>(e =>
        {
            e.HasIndex(x => new { x.PatientId, x.CapturedOn });
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Visit>().WithMany().HasForeignKey(x => x.VisitId).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.Kind).HasMaxLength(10);
            e.Property(x => x.Note).HasMaxLength(500);
            e.Property(x => x.FileName).HasMaxLength(130);
            e.Property(x => x.Format).HasMaxLength(4);
            e.Property(x => x.Encoding).HasMaxLength(6);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.Property(x => x.RemovedReason).HasMaxLength(300);
            e.ToTable(t => t.HasCheckConstraint("ck_scan_kind", "\"Kind\" IN ('upper','lower','bite','both','other')"));
        });
        b.Entity<ScanChunk>(e =>
        {
            e.HasKey(x => new { x.ScanId, x.Index });
            e.HasOne<PatientScan>().WithMany().HasForeignKey(x => x.ScanId).OnDelete(DeleteBehavior.Restrict);
        });
        // Phase 4: encrypted vault and the imaging record.
        b.Entity<StoredFile>(e =>
        {
            e.Property(x => x.KeyId).HasMaxLength(40);
            e.Property(x => x.Sha256).HasMaxLength(64);
        });
        b.Entity<StoredFileChunk>(e =>
        {
            e.HasKey(x => new { x.FileId, x.Index });
            e.HasOne<StoredFile>().WithMany().HasForeignKey(x => x.FileId).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<PatientScan>().HasOne<StoredFile>().WithMany().HasForeignKey(x => x.FileId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<PatientImage>(e =>
        {
            e.HasIndex(x => new { x.PatientId, x.TakenOn });
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Visit>().WithMany().HasForeignKey(x => x.VisitId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<StoredFile>().WithMany().HasForeignKey(x => x.FileId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<StoredFile>().WithMany().HasForeignKey(x => x.ThumbFileId).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.Kind).HasMaxLength(20);
            e.Property(x => x.Note).HasMaxLength(500);
            e.Property(x => x.FileName).HasMaxLength(130);
            e.Property(x => x.Format).HasMaxLength(8);
            e.Property(x => x.MediaType).HasMaxLength(40);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.Property(x => x.Modality).HasMaxLength(16);
            e.Property(x => x.TransferSyntax).HasMaxLength(64);
            e.Property(x => x.Photometric).HasMaxLength(16);
            e.Property(x => x.PatientCheck).HasMaxLength(10);
            e.Property(x => x.MismatchReason).HasMaxLength(300);
            e.Property(x => x.RemovedReason).HasMaxLength(300);
            e.Property(x => x.Version).IsRowVersion();
            e.ToTable(t => t.HasCheckConstraint("ck_image_kind", "\"Kind\" IN ('periapical','bitewing','panoramic','cephalometric','occlusal','cbct','intraoral-photo','extraoral-photo','document','other')"));
        });
        b.Entity<ImageCorrection>(e =>
        {
            e.HasIndex(x => x.ImageId);
            e.HasOne<PatientImage>().WithMany().HasForeignKey(x => x.ImageId).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.Before).HasColumnType("jsonb");
            e.Property(x => x.After).HasColumnType("jsonb");
        });
        b.Entity<ImageAnnotationSet>(e =>
        {
            e.ToTable("ImageAnnotations");
            e.HasIndex(x => new { x.ImageId, x.Number }).IsUnique();
            e.HasOne<PatientImage>().WithMany().HasForeignKey(x => x.ImageId).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.Content).HasColumnType("jsonb");
            e.ToTable(t => t.HasCheckConstraint("ck_annotation_number", "\"Number\" >= 1"));
        });
        b.Entity<ImageShare>(e =>
        {
            e.HasIndex(x => x.PatientId);
            e.HasIndex(x => x.ImageId);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<PatientImage>().WithMany().HasForeignKey(x => x.ImageId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<PatientImage>().WithMany().HasForeignKey(x => x.CompareImageId).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.Note).HasMaxLength(Clinic.Domain.ImageShares.NoteMax);
            e.Property(x => x.WithdrawnReason).HasMaxLength(Clinic.Domain.ImageShares.ReasonMax);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_share_withdrawal", "(\"WithdrawnAt\" IS NULL) = (\"WithdrawnBy\" IS NULL) AND (\"WithdrawnAt\" IS NULL) = (\"WithdrawnReason\" IS NULL)");
                t.HasCheckConstraint("ck_share_pair", "\"CompareImageId\" IS NULL OR \"CompareImageId\" <> \"ImageId\"");
            });
        });
        b.Entity<IssuedDocument>(e =>
        {
            e.Property(x => x.Kind).HasMaxLength(20);
            e.Property(x => x.Code).HasMaxLength(16);
            e.Property(x => x.ContentHash).HasMaxLength(64);
            e.HasIndex(x => x.Code).IsUnique();
            // Printing the same content again reuses its code; changed content gets a new one.
            e.HasIndex(x => new { x.Kind, x.EntityId, x.ContentHash }).IsUnique();
        });
        b.Entity<TreatmentConsent>(e =>
        {
            e.HasIndex(x => x.PlanId).IsUnique(); // one decision per presented plan
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.Decision).HasMaxLength(10);
            e.Property(x => x.SignerName).HasMaxLength(120);
            e.Property(x => x.SignerRelationship).HasMaxLength(20);
            e.Property(x => x.ContentHash).HasMaxLength(64);
            e.HasOne<TreatmentPlan>().WithMany().HasForeignKey(x => x.PlanId).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<TreatmentConsentWithdrawal>(e =>
        {
            e.HasIndex(x => x.PlanId).IsUnique(); // consent can be withdrawn once
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.SignerName).HasMaxLength(120);
            e.Property(x => x.SignerRelationship).HasMaxLength(20);
            e.Property(x => x.Method).HasMaxLength(20);
            e.Property(x => x.Reason).HasMaxLength(500);
            e.Property(x => x.ContentHash).HasMaxLength(64);
            e.HasOne<TreatmentPlan>().WithMany().HasForeignKey(x => x.PlanId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<MedicalHistoryEntry>(e =>
        {
            e.HasIndex(x => new { x.PatientId, x.RecordedAt });
            e.Property(x => x.AllergyStatus).HasConversion<string>().HasMaxLength(10);
            e.Property(x => x.Medications).HasColumnType("jsonb").HasConversion(Json.Converter<List<MedicationEntry>>(), Json.Comparer<List<MedicationEntry>>());
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId);
        });

        b.Entity<Visit>(e =>
        {
            e.HasIndex(x => x.AppointmentId).IsUnique();
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(10);
            e.Property(x => x.Version).IsRowVersion();
            e.Property(x => x.SafetyAcknowledgements).HasColumnType("jsonb").HasConversion(Json.Converter<List<SafetyAcknowledgement>>(), Json.Comparer<List<SafetyAcknowledgement>>());
            e.Property(x => x.Examination).HasColumnType("jsonb").HasConversion(Json.Converter<VisitExamination>(), Json.Comparer<VisitExamination>());
            e.Property(x => x.Perio).HasColumnType("jsonb").HasConversion(Json.NullableConverter<PerioChart>(), Json.Comparer<PerioChart>());
            e.HasOne(x => x.Appointment).WithMany().HasForeignKey(x => x.AppointmentId);
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId);
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId);
            e.HasMany(x => x.ToothFindings).WithOne().HasForeignKey(x => x.VisitId);
            e.HasMany(x => x.TreatmentSteps).WithOne().HasForeignKey(x => x.VisitId);
            e.HasMany(x => x.Prescriptions).WithOne().HasForeignKey(x => x.VisitId);
            e.HasMany(x => x.Referrals).WithOne().HasForeignKey(x => x.VisitId);
            e.HasMany(x => x.Amendments).WithOne().HasForeignKey(x => x.VisitId);
            e.HasMany(x => x.Completions).WithOne().HasForeignKey(x => x.VisitId);
            e.HasMany(x => x.SpecialtyEntries).WithOne().HasForeignKey(x => x.VisitId).OnDelete(DeleteBehavior.Restrict);
        });

        // Phase 7: specialist care over several visits. Triggers (migration SpecialtyRecords) freeze both tables with their visit.
        b.Entity<SpecialtyCase>(e =>
        {
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.Id).ValueGeneratedNever(); // chosen by the client, so a draft can be saved again safely
            e.Property(x => x.Specialty).HasMaxLength(30);
            e.Property(x => x.Kind).HasMaxLength(60);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Visit>().WithMany().HasForeignKey(x => x.VisitId).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<SpecialtyEntry>(e =>
        {
            e.HasIndex(x => new { x.CaseId, x.VisitId }).IsUnique(); // one entry per record and visit
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.Stage).HasMaxLength(60);
            e.Property(x => x.Status).HasMaxLength(10);
            e.Property(x => x.StatusReason).HasMaxLength(Specialties.MaxReason);
            e.Property(x => x.Note).HasMaxLength(Specialties.MaxNote);
            e.Property(x => x.Values).HasColumnType("jsonb").HasConversion(Json.Converter<Dictionary<string, System.Text.Json.JsonElement>>(), Json.Comparer<Dictionary<string, System.Text.Json.JsonElement>>());
            e.HasOne(x => x.Case).WithMany().HasForeignKey(x => x.CaseId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId).OnDelete(DeleteBehavior.Restrict);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_specialty_status", "\"Status\" IN ('Active','Completed','Stopped')");
                t.HasCheckConstraint("ck_specialty_review", "\"ReviewDays\" IS NULL OR \"ReviewDays\" BETWEEN 1 AND 365");
            });
        });

        b.Entity<TreatmentStepCompletion>(e =>
        {
            // A planned step is completed at most once.
            e.HasIndex(x => x.StepId).IsUnique();
            e.HasIndex(x => x.PatientId);
            e.HasOne<TreatmentStep>().WithMany().HasForeignKey(x => x.StepId);
        });

        b.Entity<PatientIdentityChange>(e =>
        {
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.Field).HasMaxLength(30);
            e.Property(x => x.OldValue).HasMaxLength(200);
            e.Property(x => x.NewValue).HasMaxLength(200);
            e.Property(x => x.Reason).HasMaxLength(300);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId);
        });

        b.Entity<EmergencyAccessGrant>(e =>
        {
            e.HasIndex(x => new { x.DoctorId, x.PatientId, x.ExpiresAt });
            e.Property(x => x.Reason).HasMaxLength(300);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId);
        });

        b.Entity<DataProtectionKey>(e => e.ToTable("DataProtectionKeys"));

        b.Entity<ToothFinding>(e =>
        {
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.Condition).HasMaxLength(20).HasDefaultValue("other");
            e.Property(x => x.Surfaces).HasMaxLength(6).HasDefaultValue("");
            e.Property(x => x.Status).HasMaxLength(10).HasDefaultValue(DentalChart.Existing);
            e.Property(x => x.Material).HasMaxLength(30);
            e.Property(x => x.Detail).HasMaxLength(80);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_tooth_fdi", "(\"Tooth\" / 10 BETWEEN 1 AND 4 AND \"Tooth\" % 10 BETWEEN 1 AND 8) OR (\"Tooth\" / 10 BETWEEN 5 AND 8 AND \"Tooth\" % 10 BETWEEN 1 AND 5)");
                t.HasCheckConstraint("ck_chart_status", "\"Status\" IN ('existing', 'planned', 'completed')");
                t.HasCheckConstraint("ck_chart_surfaces", "\"Surfaces\" ~ '^M?O?D?B?L?C?$'");
            });
        });
        b.Entity<TreatmentStep>(e =>
        {
            e.HasIndex(x => x.PatientId);
            e.HasIndex(x => x.PlanItemId).IsUnique().HasFilter("\"PlanItemId\" IS NOT NULL"); // a plan item is carried out by one visit
            e.HasOne<TreatmentPlanItem>().WithMany().HasForeignKey(x => x.PlanItemId).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(10);
        });
        b.Entity<Prescription>(e => e.HasIndex(x => x.PatientId));
        b.Entity<Referral>(e =>
        {
            e.HasIndex(x => x.PatientId);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(10);
        });

        b.Entity<AuditEntry>(e =>
        {
            e.HasIndex(x => x.At);
            e.HasIndex(x => new { x.Action, x.At }); // "when was the last verified backup" is asked often
        });

        b.Entity<AssistantNote>(e =>
        {
            e.HasIndex(x => x.VisitId);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(12);
            e.Property(x => x.Model).HasMaxLength(120);
            e.HasOne<Visit>().WithMany().HasForeignKey(x => x.VisitId);
        });
        b.Entity<PatientExplanation>(e =>
        {
            e.HasIndex(x => x.PatientId);
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.Language).HasMaxLength(2);
            e.Property(x => x.Text).HasMaxLength(PatientExplanations.TextMax);
            e.Property(x => x.SourcesJson).HasColumnType("jsonb");
            e.Property(x => x.Model).HasMaxLength(120);
            e.ToTable("PatientExplanations", t =>
            {
                t.HasCheckConstraint("ck_explanation_language", "\"Language\" IN ('en', 'ar')");
                t.HasCheckConstraint("ck_explanation_share", "(\"SharedAt\" IS NULL) = (\"SharedBy\" IS NULL) AND (\"WithdrawnAt\" IS NULL) = (\"WithdrawnBy\" IS NULL) AND (\"WithdrawnAt\" IS NULL OR \"SharedAt\" IS NOT NULL) AND (\"FirstViewedAt\" IS NULL OR \"SharedAt\" IS NOT NULL)");
            });
        });
    }
}

public static class InfrastructureServiceCollectionExtensions
{
    public static IServiceCollection AddClinicDatabase(this IServiceCollection services, string connectionString)
    {
        services.AddDbContext<ClinicDbContext>(o => o.UseNpgsql(connectionString));
        return services;
    }
}
