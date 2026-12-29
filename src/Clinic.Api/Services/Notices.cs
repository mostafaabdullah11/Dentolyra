using System.Globalization;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services;

/// <summary>
/// Appointment emails through an outbox: booking confirmed, moved, cancelled, a reminder the day before, and a recall when the
/// next visit the doctor asked for is due. Only for people who booked online themselves or whose verified portal account
/// agreed to reminders. The text never contains the patient's name, the service or any clinical detail.
/// Delivery is "at least once": after a crash between sending and recording it, one email may be sent twice.
/// </summary>
public sealed class Notices(IServiceScopeFactory scopes, IConfiguration config, IEmailSender email, ILogger<Notices> log) : BackgroundService
{
    public const int MaxAttempts = 5;
    private static readonly TimeSpan ReminderLead = TimeSpan.FromHours(24);
    /// <summary>Too close to the visit for a reminder to help.</summary>
    private static readonly TimeSpan ReminderLatest = TimeSpan.FromHours(2);
    private const int RecallLeadDays = 7;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!config.GetValue("Notices:Enabled", true) || !email.IsConfigured) return;
        var interval = TimeSpan.FromSeconds(Math.Max(1, config.GetValue("Notices:IntervalSeconds", 30)));
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(interval, stoppingToken);
                using var scope = scopes.CreateScope();
                await RunOnceAsync(scope.ServiceProvider.GetRequiredService<ClinicDbContext>(), scope.ServiceProvider.GetRequiredService<ClinicTime>(), email, stoppingToken);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning("Appointment notices run failed: {Error}", ex.GetType().Name); }
        }
    }

    /// <summary>Adds a notice to the caller's transaction.</summary>
    public static void Queue(ClinicDbContext db, Appointment a, string kind, DateTimeOffset now) =>
        db.AppointmentNotices.Add(new AppointmentNotice { AppointmentId = a.Id, Kind = kind, StartsAt = a.StartsAt, DueAt = now });

    /// <summary>"Something is waiting for you in the portal", added to the caller's transaction.</summary>
    public static void QueuePortal(ClinicDbContext db, Guid patientId, string kind, Guid targetId, DateTimeOffset now) =>
        db.PortalNotices.Add(new PortalNotice { PatientId = patientId, Kind = kind, TargetId = targetId, DueAt = now });

    /// <summary>Queues what has become due and sends it. Returns how many emails were sent.</summary>
    public static async Task<int> RunOnceAsync(ClinicDbContext db, ClinicTime time, IEmailSender email, CancellationToken ct = default)
    {
        if (!email.IsConfigured) return 0;
        var now = time.UtcNow;
        await QueueDueAsync(db, now, ct);

        // Row locks: several API instances can run this at the same time without sending anything twice.
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var due = await db.AppointmentNotices.FromSqlInterpolated($"""
            SELECT * FROM clinic."AppointmentNotices"
            WHERE "SentAt" IS NULL AND "SkippedReason" IS NULL AND "Attempts" < {MaxAttempts} AND "DueAt" <= {now}
            ORDER BY "DueAt", "Id" LIMIT 50 FOR UPDATE SKIP LOCKED
            """).ToListAsync(ct);
        var sent = 0;
        foreach (var n in due)
        {
            var a = await db.Appointments.AsNoTracking().Include(x => x.Doctor).ThenInclude(d => d.User).FirstAsync(x => x.Id == n.AppointmentId, ct);
            if (!await StillTrue(db, n, a, now, ct)) { n.SkippedReason = "No longer relevant"; continue; }
            var to = await RecipientsAsync(db, n.Kind, a, ct);
            if (to.Count == 0) { n.SkippedReason = "No recipient who agreed"; continue; }
            try
            {
                var (subject, body) = Text(n.Kind, a, time);
                foreach (var address in to) await email.SendAsync(address, subject, body);
                n.SentAt = now;
                sent++;
            }
            catch (EmailDeliveryException)
            {
                n.Attempts++;
                n.DueAt = now.AddMinutes(Math.Pow(4, n.Attempts)); // 4, 16, 64 … minutes
            }
        }
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return sent + await SendPortalAsync(db, now, email, ct);
    }

    /// <summary>Only to accounts that switched clinic updates on. Nothing is sent when the person has already seen it.</summary>
    private static async Task<int> SendPortalAsync(ClinicDbContext db, DateTimeOffset now, IEmailSender email, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var due = await db.PortalNotices.FromSqlInterpolated($"""
            SELECT * FROM clinic."PortalNotices"
            WHERE "SentAt" IS NULL AND "SkippedReason" IS NULL AND "Attempts" < {MaxAttempts} AND "DueAt" <= {now}
            ORDER BY "DueAt", "Id" LIMIT 50 FOR UPDATE SKIP LOCKED
            """).ToListAsync(ct);
        var sent = 0;
        foreach (var n in due)
        {
            var open = n.Kind == PortalNoticeKind.Message
                ? await db.MessageThreads.AnyAsync(t => t.Id == n.TargetId && (t.PatientReadAt == null || t.PatientReadAt < t.LastMessageAt), ct)
                : await db.PatientForms.AnyAsync(f => f.PatientId == n.PatientId && f.SubmittedAt == null && f.CancelledAt == null, ct);
            if (!open) { n.SkippedReason = "Already seen"; continue; }
            var to = await db.PortalAccounts.Where(p => p.ClinicUpdates
                && db.PortalLinks.Any(l => l.PortalAccountId == p.Id && l.PatientId == n.PatientId && l.RevokedAt == null && (l.EndsAt == null || l.EndsAt > now))).Select(p => p.Email).ToListAsync(ct);
            if (to.Count == 0) { n.SkippedReason = "No recipient who agreed"; continue; }
            try
            {
                foreach (var address in to) await email.SendAsync(address, PortalSubject, PortalBody);
                n.SentAt = now;
                sent++;
            }
            catch (EmailDeliveryException)
            {
                n.Attempts++;
                n.DueAt = now.AddMinutes(Math.Pow(4, n.Attempts));
            }
        }
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return sent;
    }

    public const string PortalSubject = "Something is waiting for you in the Dental Clinic portal";
    public const string PortalBody = "There is a new message or a form for you.\n\nSign in to the patient portal with this email address to see it. For your privacy, this email does not say what it is about.\n\nYou receive this because clinic updates are on in your portal profile. You can switch them off there.";

    private static async Task QueueDueAsync(ClinicDbContext db, DateTimeOffset now, CancellationToken ct)
    {
        var (from, to) = (now + ReminderLatest, now + ReminderLead);
        // Not for a booking made or moved within the last day before it: its confirmation is the reminder.
        var reminders = await db.Appointments
            .Where(a => a.Status == AppointmentStatus.Confirmed && a.StartsAt > from && a.StartsAt <= to && a.CreatedAt < a.StartsAt.AddHours(-24)
                && !db.AppointmentNotices.Any(n => n.AppointmentId == a.Id && n.StartsAt == a.StartsAt
                    && (n.Kind == NoticeKind.Reminder || (n.Kind == NoticeKind.Moved && n.DueAt > a.StartsAt.AddHours(-24)))))
            .ToListAsync(ct);
        var recalls = await db.Appointments
            .Where(a => a.NextVisitDays != null && a.CompletedAt != null && a.PatientId != null
                && a.CompletedAt.Value.AddDays(1) <= now && a.CompletedAt.Value.AddDays(a.NextVisitDays.Value - RecallLeadDays) <= now
                && a.CompletedAt.Value.AddDays(a.NextVisitDays.Value + 60) > now
                && !db.Appointments.Any(o => o.PatientId == a.PatientId && o.StartsAt > a.StartsAt && (AppointmentRules.Active.Contains(o.Status) || o.Status == AppointmentStatus.Completed))
                && !db.AppointmentNotices.Any(n => n.AppointmentId == a.Id && n.Kind == NoticeKind.Recall))
            .ToListAsync(ct);
        foreach (var a in reminders) Queue(db, a, NoticeKind.Reminder, now);
        foreach (var a in recalls) Queue(db, a, NoticeKind.Recall, now);
        if (reminders.Count + recalls.Count == 0) return;
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException) { db.ChangeTracker.Clear(); } // another instance queued the same ones
    }

    private static async Task<bool> StillTrue(ClinicDbContext db, AppointmentNotice n, Appointment a, DateTimeOffset now, CancellationToken ct) => n.Kind switch
    {
        NoticeKind.Cancelled => a.Status == AppointmentStatus.Cancelled && a.StartsAt > now,
        NoticeKind.Recall => !await db.Appointments.AnyAsync(o => o.PatientId == a.PatientId && o.StartsAt > now && o.Status == AppointmentStatus.Confirmed, ct),
        _ => a.Status == AppointmentStatus.Confirmed && a.StartsAt == n.StartsAt && a.StartsAt > now,
    };

    /// <summary>
    /// Verified portal accounts linked to the patient that agreed to reminders, plus the email given with the booking
    /// (online: optional and not verified). An account that switched reminders off gets no reminder or recall at all.
    /// </summary>
    private static async Task<List<string>> RecipientsAsync(ClinicDbContext db, string kind, Appointment a, CancellationToken ct)
    {
        var to = a.PatientId is null ? [] : await db.PortalAccounts
            .Where(p => p.AppointmentReminders && db.PortalLinks.Any(l => l.PortalAccountId == p.Id && l.PatientId == a.PatientId && l.RevokedAt == null && (l.EndsAt == null || l.EndsAt > DateTimeOffset.UtcNow)))
            .Select(p => p.Email).ToListAsync(ct);
        if (kind != NoticeKind.Recall && a.ContactEmail is { Length: > 0 } contact && !to.Contains(contact))
        {
            var refused = kind == NoticeKind.Reminder && await db.PortalAccounts.AnyAsync(p => p.Email == contact && p.ConsentUpdatedAt != null && !p.AppointmentReminders, ct);
            if (!refused) to.Add(contact);
        }
        return to;
    }

    public static (string Subject, string Body) Text(string kind, Appointment a, ClinicTime time)
    {
        var (subject, lead) = kind switch
        {
            NoticeKind.Confirmed => ("Your Dental Clinic appointment is confirmed", "Your appointment is confirmed."),
            NoticeKind.Moved => ("Your Dental Clinic appointment has a new time", "Your appointment was moved. The new time is:"),
            NoticeKind.Cancelled => ("Your Dental Clinic appointment was cancelled", "This appointment was cancelled:"),
            NoticeKind.Reminder => ("Reminder: your Dental Clinic appointment", "This is a reminder of your appointment."),
            _ => ("Time to book your next Dental Clinic visit", "Your dentist suggested another visit around this time, and nothing is booked yet."),
        };
        if (kind == NoticeKind.Recall)
            return (subject, $"{lead}\n\nBook in the patient portal, or call the clinic.\n\nYou receive this because appointment reminders are on in your portal profile. You can switch them off there.");
        var local = time.ToLocal(a.StartsAt);
        var closing = kind == NoticeKind.Cancelled
            ? "To book another time, use the clinic's website or call the clinic."
            : "Please bring an ID. To change or cancel, sign in to the patient portal with this email address, or call the clinic.";
        return (subject, string.Create(CultureInfo.InvariantCulture,
            $"{lead}\n\nDate: {local:dddd, d MMMM yyyy}\nTime: {local:h:mm tt} (clinic time)\nDentist: {a.Doctor.User.FullName}\nReference: {a.Reference}\n\n{closing}"));
    }
}
