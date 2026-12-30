using Clinic.Domain;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Infrastructure;

/// <summary>Chairs, online forms and consent, messages, and two-step sign-in. See <see cref="PatientServiceTriggers"/> for what the database refuses.</summary>
public sealed partial class ClinicDbContext
{
    public DbSet<Chair> Chairs => Set<Chair>();
    public DbSet<ConsentForm> ConsentForms => Set<ConsentForm>();
    public DbSet<PatientForm> PatientForms => Set<PatientForm>();
    public DbSet<MessageThread> MessageThreads => Set<MessageThread>();
    public DbSet<ThreadMessage> ThreadMessages => Set<ThreadMessage>();
    public DbSet<PortalNotice> PortalNotices => Set<PortalNotice>();
    public DbSet<StaffTwoStep> StaffTwoStep => Set<StaffTwoStep>();
    public DbSet<MailAccount> MailAccounts => Set<MailAccount>();
    public DbSet<StaffRecoveryCode> StaffRecoveryCodes => Set<StaffRecoveryCode>();

    private static void ConfigurePatientServices(ModelBuilder b)
    {
        const DeleteBehavior keep = DeleteBehavior.Restrict;

        b.Entity<Chair>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(40);
            e.Property(x => x.Version).IsRowVersion();
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(keep);
        });
        b.Entity<DoctorProfile>(e => e.HasOne<Chair>().WithMany().HasForeignKey(x => x.ChairId).OnDelete(keep));
        b.Entity<Appointment>(e => e.HasOne(x => x.Chair).WithMany().HasForeignKey(x => x.ChairId).OnDelete(keep));

        b.Entity<PortalIdentityLink>(e =>
        {
            e.Property(x => x.PersonName).HasMaxLength(120);
            e.ToTable(t => t.HasCheckConstraint("ck_portal_link_relationship", "\"Relationship\" IN ('Self','Parent','Guardian','Carer')"));
        });

        b.Entity<ConsentForm>(e =>
        {
            e.HasIndex(x => new { x.FormKey, x.Version }).IsUnique();
            e.Property(x => x.Title).HasMaxLength(120);
            e.Property(x => x.TitleArabic).HasMaxLength(120);
            e.Property(x => x.Body).HasMaxLength(8000);
            e.Property(x => x.BodyArabic).HasMaxLength(8000);
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.PublishedBy).OnDelete(keep);
        });
        b.Entity<PatientForm>(e =>
        {
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId).OnDelete(keep);
            e.HasOne(x => x.ConsentForm).WithMany().HasForeignKey(x => x.ConsentFormId).OnDelete(keep);
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.RequestedBy).OnDelete(keep);
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.ReviewedBy).OnDelete(keep);
            e.HasOne<PortalAccount>().WithMany().HasForeignKey(x => x.SubmittedByAccount).OnDelete(keep);
            e.Property(x => x.Kind).HasMaxLength(10);
            e.Property(x => x.SignerName).HasMaxLength(120);
            e.Property(x => x.SignerRelationship).HasMaxLength(20);
            e.Property(x => x.Language).HasMaxLength(2);
            e.Property(x => x.ContentHash).HasMaxLength(64);
            e.Property(x => x.ReviewOutcome).HasMaxLength(40);
            e.Property(x => x.Answers).HasColumnType("jsonb").HasConversion(Json.NullableConverter<HealthAnswers>());
            e.Property(x => x.Version).IsRowVersion();
            // Asking twice for the same form does not make two of them.
            e.HasIndex(x => x.PatientId).IsUnique().HasDatabaseName("ux_patient_forms_open_health").HasFilter("\"Kind\" = 'Health' AND \"SubmittedAt\" IS NULL AND \"CancelledAt\" IS NULL");
            e.HasIndex(x => new { x.PatientId, x.ConsentFormId }).IsUnique().HasDatabaseName("ux_patient_forms_open_consent").HasFilter("\"Kind\" = 'Consent' AND \"SubmittedAt\" IS NULL AND \"CancelledAt\" IS NULL");
            e.HasIndex(x => new { x.PatientId, x.RequestedAt });
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_patient_form_kind", "(\"Kind\" = 'Health' AND \"ConsentFormId\" IS NULL) OR (\"Kind\" = 'Consent' AND \"ConsentFormId\" IS NOT NULL)");
                t.HasCheckConstraint("ck_patient_form_sent", "\"SubmittedAt\" IS NULL OR (\"SignerName\" IS NOT NULL AND \"ContentHash\" IS NOT NULL AND \"SubmittedByAccount\" IS NOT NULL AND (\"Kind\" <> 'Health' OR \"Answers\" IS NOT NULL) AND (\"Kind\" <> 'Consent' OR \"Signature\" IS NOT NULL))");
                t.HasCheckConstraint("ck_patient_form_review", "\"ReviewedAt\" IS NULL OR (\"SubmittedAt\" IS NOT NULL AND \"ReviewedBy\" IS NOT NULL)");
            });
        });

        b.Entity<MessageThread>(e =>
        {
            e.HasOne(x => x.Patient).WithMany().HasForeignKey(x => x.PatientId).OnDelete(keep);
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId).OnDelete(keep);
            e.HasMany(x => x.Messages).WithOne().HasForeignKey(x => x.ThreadId).OnDelete(keep);
            e.Property(x => x.Subject).HasMaxLength(120);
            e.Property(x => x.To).HasMaxLength(10);
            e.Property(x => x.Version).IsRowVersion();
            e.HasIndex(x => new { x.PatientId, x.LastMessageAt });
            e.HasIndex(x => new { x.To, x.DoctorId, x.LastMessageAt });
            e.ToTable(t => t.HasCheckConstraint("ck_thread_to", "(\"To\" = 'Desk' AND \"DoctorId\" IS NULL) OR (\"To\" = 'Doctor' AND \"DoctorId\" IS NOT NULL)"));
        });
        b.Entity<ThreadMessage>(e =>
        {
            e.Property(x => x.SenderRole).HasMaxLength(20);
            e.Property(x => x.SenderName).HasMaxLength(160);
            e.Property(x => x.Body).HasMaxLength(2000);
            e.HasIndex(x => x.ThreadId);
        });
        b.Entity<PortalNotice>(e =>
        {
            e.HasOne<Patient>().WithMany().HasForeignKey(x => x.PatientId).OnDelete(keep);
            e.Property(x => x.Kind).HasMaxLength(10);
            e.Property(x => x.SkippedReason).HasMaxLength(60);
            e.HasIndex(x => x.DueAt).HasFilter("\"SentAt\" IS NULL AND \"SkippedReason\" IS NULL");
        });

        b.Entity<StaffTwoStep>(e =>
        {
            e.HasKey(x => x.StaffId);
            e.HasOne<StaffUser>().WithOne().HasForeignKey<StaffTwoStep>(x => x.StaffId).OnDelete(keep);
            e.Property(x => x.SealedSecret).HasMaxLength(300);
            e.Property(x => x.Version).IsRowVersion();
        });
        b.Entity<StaffRecoveryCode>(e =>
        {
            e.HasOne<StaffUser>().WithMany().HasForeignKey(x => x.StaffId).OnDelete(keep);
            e.Property(x => x.CodeHash).HasMaxLength(64);
        });
        b.Entity<MailAccount>(e =>
        {
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.Address).HasMaxLength(200);
            e.Property(x => x.SealedPassword).HasMaxLength(300);
            e.ToTable("MailAccounts", t => t.HasCheckConstraint("ck_mail_accounts_one_row", $"\"Id\" = '{MailAccount.SingleId}'"));
        });
    }
}
