using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services;

/// <summary>
/// Appointment emails through an outbox: booking confirmed, moved, cancelled, a reminder the day before, and a recall when the
/// next visit the doctor asked for is due. Only for people who booked online themselves, who agreed at the clinic, or whose
/// verified portal account agreed to reminders. The texts are in <see cref="Letters"/>.
/// Delivery is "at least once": after a crash between sending and recording it, one email may be sent twice.
/// </summary>
public sealed class Notices(IServiceScopeFactory scopes, IConfiguration config, IEmailSender email, ILogger<Notices> log) : BackgroundService
{
    public const int MaxAttempts = 5;
    private static readonly TimeSpan ReminderLead = TimeSpan.FromHours(24);
    /// <summary>Too close to the visit for a reminder to help.</summary>
    private static readonly TimeSpan ReminderLatest = TimeSpan.FromHours(2);
    private const int RecallLeadDays = 7;
    /// <summary>How long to leave a mailbox alone that cannot be reached or refuses the sign-in.</summary>
    private static readonly TimeSpan MailboxRest = TimeSpan.FromMinutes(5);
    /// <summary>Where patients sign in from home (<c>Clinic:PublicUrl</c>). A clinic that runs on its own computer has none; its emails do not mention the portal.</summary>
    private readonly string? _portal = config["Clinic:PublicUrl"] is { Length: > 0 } url ? $"{url.TrimEnd('/')}/sign-in?as=patient" : null;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!config.GetValue("Notices:Enabled", true)) return;
        var interval = TimeSpan.FromSeconds(Math.Max(1, config.GetValue("Notices:IntervalSeconds", 30)));
        var restUntil = DateTimeOffset.MinValue;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(interval, stoppingToken);
                using var scope = scopes.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
                // The mailbox can be connected, changed or disconnected in the app at any time.
                if (email is ClinicMail mail) await mail.LoadAsync(db, stoppingToken);
                if (DateTimeOffset.UtcNow >= restUntil) await RunOnceAsync(db, scope.ServiceProvider.GetRequiredService<ClinicTime>(), email, _portal, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (EmailDeliveryException) { restUntil = DateTimeOffset.UtcNow + MailboxRest; }
            catch (Exception ex) { log.LogWarning("Appointment notices run failed: {Error}", ex.GetType().Name); }
        }
    }

    /// <summary>Adds a notice to the caller's transaction.</summary>
    public static void Queue(ClinicDbContext db, Appointment a, string kind, DateTimeOffset now) =>
        db.AppointmentNotices.Add(new AppointmentNotice { AppointmentId = a.Id, Kind = kind, StartsAt = a.StartsAt, DueAt = now });

    /// <summary>"Something is waiting for you in the portal", added to the caller's transaction.</summary>
    public static void QueuePortal(ClinicDbContext db, Guid patientId, string kind, Guid targetId, DateTimeOffset now) =>
        db.PortalNotices.Add(new PortalNotice { PatientId = patientId, Kind = kind, TargetId = targetId, DueAt = now });

    /// <summary>
    /// Queues what has become due and sends it. Returns how many emails were sent. When the mailbox itself does not work, everything
    /// not sent yet simply waits (it does not count as an attempt) and the reason is thrown.
    /// </summary>
    public static async Task<int> RunOnceAsync(ClinicDbContext db, ClinicTime time, IEmailSender email, string? portal = null, CancellationToken ct = default)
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
        var several = due.Count > 0 && await db.Branches.CountAsync(b => b.Active, ct) > 1;
        var sent = 0;
        EmailDeliveryException? mailboxDown = null;
        foreach (var n in due)
        {
            var a = await db.Appointments.AsNoTracking().Include(x => x.Branch).Include(x => x.Doctor).ThenInclude(d => d.User).FirstAsync(x => x.Id == n.AppointmentId, ct);
            if (!await StillTrue(db, n, a, now, ct)) { n.SkippedReason = "No longer relevant"; continue; }
            var to = (await RecipientsAsync(db, n.Kind, a, ct)).Where(email.CanReach).ToList();
            if (to.Count == 0) { n.SkippedReason = "No recipient who agreed"; continue; }
            try
            {
                var (subject, body) = Letters.Visit(n.Kind, a, time, Letters.Place.Of(a.Branch!, several, portal));
                foreach (var address in to) await email.SendAsync(address, subject, body);
                n.SentAt = now;
                sent++;
            }
            catch (EmailDeliveryException ex) when (ex.Failure != EmailFailure.Message) { mailboxDown = ex; break; }
            catch (EmailDeliveryException)
            {
                n.Attempts++;
                n.DueAt = now.AddMinutes(Math.Pow(4, n.Attempts)); // 4, 16, 64 … minutes
            }
        }
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if (mailboxDown is not null) throw mailboxDown;
        return sent + await SendPortalAsync(db, now, email, portal, ct);
    }

    /// <summary>Only to accounts that switched clinic updates on. Nothing is sent when the person has already seen it.</summary>
    private static async Task<int> SendPortalAsync(ClinicDbContext db, DateTimeOffset now, IEmailSender email, string? portal, CancellationToken ct)
    {
        var (subject, body) = Letters.Portal(portal);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var due = await db.PortalNotices.FromSqlInterpolated($"""
            SELECT * FROM clinic."PortalNotices"
            WHERE "SentAt" IS NULL AND "SkippedReason" IS NULL AND "Attempts" < {MaxAttempts} AND "DueAt" <= {now}
            ORDER BY "DueAt", "Id" LIMIT 50 FOR UPDATE SKIP LOCKED
            """).ToListAsync(ct);
        var sent = 0;
        EmailDeliveryException? mailboxDown = null;
        foreach (var n in due)
        {
            var open = n.Kind == PortalNoticeKind.Message
                ? await db.MessageThreads.AnyAsync(t => t.Id == n.TargetId && (t.PatientReadAt == null || t.PatientReadAt < t.LastMessageAt), ct)
                : await db.PatientForms.AnyAsync(f => f.PatientId == n.PatientId && f.SubmittedAt == null && f.CancelledAt == null, ct);
            if (!open) { n.SkippedReason = "Already seen"; continue; }
            var to = (await db.PortalAccounts.Where(p => p.ClinicUpdates
                && db.PortalLinks.Any(l => l.PortalAccountId == p.Id && l.PatientId == n.PatientId && l.RevokedAt == null && (l.EndsAt == null || l.EndsAt > now))).Select(p => p.Email).ToListAsync(ct)).Where(email.CanReach).ToList();
            if (to.Count == 0) { n.SkippedReason = "No recipient who agreed"; continue; }
            try
            {
                foreach (var address in to) await email.SendAsync(address, subject, body);
                n.SentAt = now;
                sent++;
            }
            catch (EmailDeliveryException ex) when (ex.Failure != EmailFailure.Message) { mailboxDown = ex; break; }
            catch (EmailDeliveryException)
            {
                n.Attempts++;
                n.DueAt = now.AddMinutes(Math.Pow(4, n.Attempts));
            }
        }
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return mailboxDown is null ? sent : throw mailboxDown;
    }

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
    /// Verified portal accounts linked to the patient that agreed to reminders, the address on the chart when the patient agreed to
    /// that at the clinic, and the email given with an online booking (optional and not verified, only about that booking).
    /// Whoever switched reminders off in the portal gets no reminder or recall at all.
    /// </summary>
    private static async Task<List<string>> RecipientsAsync(ClinicDbContext db, string kind, Appointment a, CancellationToken ct)
    {
        var to = a.PatientId is null ? [] : await db.PortalAccounts
            .Where(p => p.AppointmentReminders && db.PortalLinks.Any(l => l.PortalAccountId == p.Id && l.PatientId == a.PatientId && l.RevokedAt == null && (l.EndsAt == null || l.EndsAt > DateTimeOffset.UtcNow)))
            .Select(p => p.Email).ToListAsync(ct);
        var agreed = a.PatientId is null ? null : await db.Patients.Where(p => p.Id == a.PatientId && p.AppointmentEmails).Select(p => p.Email).FirstOrDefaultAsync(ct);
        foreach (var address in new[] { agreed, kind == NoticeKind.Recall ? null : a.ContactEmail })
        {
            if (string.IsNullOrEmpty(address) || to.Contains(address)) continue;
            var refused = kind is NoticeKind.Reminder or NoticeKind.Recall && await db.PortalAccounts.AnyAsync(p => p.Email == address && p.ConsentUpdatedAt != null && !p.AppointmentReminders, ct);
            if (!refused) to.Add(address);
        }
        return to;
    }
}
