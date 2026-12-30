using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Records;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

/// <summary>Record export (FHIR), metrics for a monitoring system, and the state of the installation for the clinical lead.</summary>
public static class OperationsEndpoints
{
    public static IEndpointRouteBuilder MapOperationsEndpoints(this IEndpointRouteBuilder app)
    {
        // The treating dentist exports the whole record (for a transfer, for example). Audited.
        app.MapGet("/api/doctor/patients/{id:guid}/fhir", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time, CancellationToken ct) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var bundle = await FhirExport.BundleAsync(db, time, id, shared: false, ct);
            AuditLog.Add(db, http.User, "RecordExported", "Patient", id, "FHIR R4");
            await db.SaveChangesAsync(ct);
            return Results.Text(bundle.ToJsonString(), FhirExport.ContentType);
        }).RequireAuthorization(Policies.DoctorOnly).RequireRateLimiting("search");

        // The patient downloads what the portal shows them, in the same standard format.
        app.MapGet("/api/portal/fhir", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time, CancellationToken ct) =>
        {
            if (!await PortalEndpoints.IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            var bundle = await FhirExport.BundleAsync(db, time, patientId, shared: true, ct);
            AuditLog.Add(db, http.User, "PortalRecordDownloaded", "Patient", patientId, "FHIR R4");
            await db.SaveChangesAsync(ct);
            return Results.Text(bundle.ToJsonString(), FhirExport.ContentType);
        }).RequireAuthorization(Policies.PatientOnly).RequireRateLimiting("search");

        // Prometheus text format. Off (404) until Ops:MetricsToken is set; then only with that token. Counts only, no patient data.
        app.MapGet("/metrics", async (HttpContext http, IConfiguration config, ClinicDbContext db, ClinicTime time, RequestTimings timings, CancellationToken ct) =>
        {
            var token = config["Ops:MetricsToken"];
            if (string.IsNullOrWhiteSpace(token)) return Results.NotFound();
            var given = http.Request.Headers.Authorization.ToString();
            if (!CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(given)), SHA256.HashData(Encoding.UTF8.GetBytes("Bearer " + token)))) return Results.Unauthorized();
            return Results.Text(await MetricsAsync(db, time, timings, ct), "text/plain; version=0.0.4; charset=utf-8");
        }).AllowAnonymous().RequireRateLimiting("public");

        app.MapGet("/api/ops/status", async (HttpContext http, IConfiguration config, ClinicDbContext db, ClinicTime time, IEmailSender email, FileVault vault, ClinicBackups backups, IHostEnvironment env, CancellationToken ct) =>
        {
            var facts = await FactsAsync(db, time, ct);
            var stage = await GoLive.StageAsync(db, ct);
            var demo = stage == ClinicStage.Demo;
            var publishedKey = vault.CurrentKeyId == "dev-only-1"; // in appsettings.Development.json, which everyone can read
            return Results.Ok(new
            {
                version = typeof(OperationsEndpoints).Assembly.GetName().Version?.ToString(3), environment = env.EnvironmentName, databaseMegabytes = facts.Bytes / 1024 / 1024,
                lastBackup = facts.LastBackup, backupFolder = backups.Configured ? backups.Folder : null,
                // null: this server's keys are looked after by whoever runs it, not here.
                recoveryKeysSaved = backups.Configured && SystemEndpoints.SetupHere(http, config) ? await KeysSavedAsync(db, ct) : (bool?)null, emailsWaiting = facts.Waiting, emailsFailed = facts.Failed,
                // What only the clinic itself can decide, shown until its first patient is registered.
                firstSteps = stage != ClinicStage.Live || await db.Patients.AnyAsync(ct) ? null
                    : new { contact = !await db.Branches.AnyAsync(b => b.Active && (b.Address == null || b.Phone == null), ct), prices = await db.Prices.AnyAsync(p => p.Active, ct), forms = await db.ConsentForms.AnyAsync(c => c.Active, ct), team = await db.StaffUsers.CountAsync(u => u.Active, ct) > 1 },
                checks = new[]
                {
                    new { name = "Email", ok = EmailProblem(email) is null, detail = EmailProblem(email) ?? "Codes, reminders and notices can be sent." },
                    new { name = "Encryption key", ok = vault.Configured && !publishedKey, detail = !vault.Configured ? "Not set up: images and two-step sign-in are switched off." : publishedKey ? "This is the published development key. Real use needs its own: start the clinic with start-clinic." : $"Files are encrypted (key {vault.CurrentKeyId})." },
                    new { name = "Backup", ok = facts.LastBackup is { } b && time.UtcNow - b < ClinicBackups.TooOld && !backups.Failing, detail = backups.Failing ? BackupFailed : facts.LastBackup is null ? "No verified backup was recorded yet." : "The last backup was restored and compared." },
                    new { name = "Two-step sign-in", ok = facts.WithoutTwoStep == 0, detail = facts.WithoutTwoStep == 0 ? "Every staff account uses it." : $"{facts.WithoutTwoStep} staff account(s) sign in with a password only." },
                    new { name = "Demo data", ok = !demo, detail = demo ? "The invented demo clinic is still in this database, with accounts whose password is published. Not for real patients yet." : "None." },
                },
            });
        }).RequireAuthorization(Policies.StaffProvisioning);

        return app;
    }

    private const string BackupFailed = "The last backup did not work. Earlier ones are still there; the reason is in the server's log.";

    private static string? EmailProblem(IEmailSender email) => (email as ClinicMail)?.Problem ?? (email.IsConfigured ? null : "Not connected: patients cannot sign in and nobody gets reminders.");

    private static Task<bool> KeysSavedAsync(ClinicDbContext db, CancellationToken ct) => db.Audit.AnyAsync(a => a.Action == SystemEndpoints.KeysSavedAction, ct);

    public sealed record ClinicProblem(string Title, string Detail);

    /// <summary>
    /// What would stop a clinic in real use without anyone noticing, for the alerts of the clinical lead: email that does not go
    /// out, and backups that are not made. Nothing while the clinic is still a demo.
    /// </summary>
    public static async Task<List<ClinicProblem>> ProblemsAsync(ClinicDbContext db, ClinicTime time, IEmailSender email, ClinicBackups backups, CancellationToken ct)
    {
        var problems = new List<ClinicProblem>();
        if (await GoLive.StageAsync(db, ct) != ClinicStage.Live) return problems;
        if (EmailProblem(email) is { } reason) problems.Add(new("Clinic email", reason));
        // The API's own daily backup catches up by itself after the computer was off; a job outside it can only be judged by its last result.
        if (backups.Configured)
        {
            if (backups.Failing) problems.Add(new("Backup", BackupFailed));
            if (!await KeysSavedAsync(db, ct)) problems.Add(new("Recovery keys", "Not saved yet: if this computer is lost, nobody can open the backups."));
        }
        else if (await ClinicBackups.LastVerifiedAsync(db, ct) is not { } last || time.UtcNow - last > ClinicBackups.TooOld) problems.Add(new("Backup", "No verified backup was made in the last day and a half."));
        return problems;
    }

    private sealed record Facts(long Bytes, DateTimeOffset? LastBackup, int Waiting, int Failed, int Sessions, int WithoutTwoStep, DateTimeOffset? Oldest);

    private static async Task<Facts> FactsAsync(ClinicDbContext db, ClinicTime time, CancellationToken ct)
    {
        var now = time.UtcNow;
        var bytes = (await db.Database.SqlQuery<long>($"SELECT pg_database_size(current_database()) AS \"Value\"").ToListAsync(ct)).Single();
        var backup = await ClinicBackups.LastVerifiedAsync(db, ct);
        var waiting = await db.AppointmentNotices.CountAsync(n => n.SentAt == null && n.SkippedReason == null && n.Attempts < Notices.MaxAttempts, ct)
            + await db.PortalNotices.CountAsync(n => n.SentAt == null && n.SkippedReason == null && n.Attempts < Notices.MaxAttempts, ct);
        var failed = await db.AppointmentNotices.CountAsync(n => n.SentAt == null && n.Attempts >= Notices.MaxAttempts, ct) + await db.PortalNotices.CountAsync(n => n.SentAt == null && n.Attempts >= Notices.MaxAttempts, ct);
        var sessions = await db.Sessions.CountAsync(s => s.RevokedAt == null && s.ExpiresAt > now, ct);
        var without = await db.StaffUsers.CountAsync(u => u.Active && !db.StaffTwoStep.Any(t => t.StaffId == u.Id && t.EnabledAt != null), ct);
        var oldest = await db.AppointmentNotices.Where(n => n.SentAt == null && n.SkippedReason == null && n.Attempts < Notices.MaxAttempts).MinAsync(n => (DateTimeOffset?)n.DueAt, ct);
        return new(bytes, backup, waiting, failed, sessions, without, oldest);
    }

    private static async Task<string> MetricsAsync(ClinicDbContext db, ClinicTime time, RequestTimings timings, CancellationToken ct)
    {
        var sb = new StringBuilder();
        void Metric(string name, string type, string help, params (string Labels, double Value)[] values)
        {
            sb.Append("# HELP ").Append(name).Append(' ').Append(help).Append('\n').Append("# TYPE ").Append(name).Append(' ').Append(type).Append('\n');
            foreach (var (labels, value) in values) sb.Append(name).Append(labels).Append(' ').Append(value.ToString("0.######", CultureInfo.InvariantCulture)).Append('\n');
        }
        timings.WriteTo(sb);
        try
        {
            var f = await FactsAsync(db, time, ct);
            Metric("clinic_database_up", "gauge", "1 when the database answers.", ("", 1));
            Metric("clinic_database_bytes", "gauge", "Size of the database.", ("", f.Bytes));
            Metric("clinic_sessions_active", "gauge", "People signed in now.", ("", f.Sessions));
            Metric("clinic_emails_waiting", "gauge", "Emails that still have to be sent.", ("", f.Waiting));
            Metric("clinic_emails_failed", "gauge", "Emails given up after all attempts.", ("", f.Failed));
            Metric("clinic_oldest_email_age_seconds", "gauge", "How long the oldest unsent email has been due.", ("", f.Oldest is { } o ? Math.Max(0, (time.UtcNow - o).TotalSeconds) : 0));
            Metric("clinic_last_verified_backup_timestamp_seconds", "gauge", "When the last verified backup finished (0 = never).", ("", f.LastBackup?.ToUnixTimeSeconds() ?? 0));
            Metric("clinic_staff_without_two_step", "gauge", "Active staff accounts without two-step sign-in.", ("", f.WithoutTwoStep));
        }
        catch (Exception ex) when (ex is Npgsql.NpgsqlException or InvalidOperationException or TimeoutException)
        {
            Metric("clinic_database_up", "gauge", "1 when the database answers.", ("", 0));
        }
        using var me = System.Diagnostics.Process.GetCurrentProcess();
        Metric("process_resident_memory_bytes", "gauge", "Memory used by the API.", ("", me.WorkingSet64));
        Metric("process_start_time_seconds", "gauge", "When the API started.", ("", new DateTimeOffset(me.StartTime).ToUnixTimeSeconds()));
        return sb.ToString();
    }
}
