using Clinic.Domain;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Infrastructure;

/// <summary>
/// Turns the demo clinic into a real one, once and in the same database: every invented account, patient, record, price and
/// number goes. What a real clinic starts with stays, and so does the audit log.
/// </summary>
public static class GoLive
{
    /// <summary>
    /// Every table except the kept ones, so a table added later is emptied without anyone having to remember it. Kept: visit types,
    /// dental terms, the branch, settings, the connected mailbox, the keys that sign cookies and the audit log.
    /// Consent forms name the account that published them, so they are set aside and put back without it. The sample texts are no
    /// longer offered: a real patient only signs wording that the clinic published itself.
    /// (The protection of signed records works row by row; emptying whole tables is reserved for the owner of the database.)
    /// </summary>
    private const string EmptySql = """
        DO $$
        DECLARE emptied text;
        BEGIN
          SELECT string_agg(format('clinic.%I', tablename), ', ') INTO emptied FROM pg_tables
          WHERE schemaname = 'clinic' AND tablename <> ALL (ARRAY['Audit', 'Branches', 'BusinessSettings', 'Catalog', 'DataProtectionKeys', 'MailAccounts', 'Services', '__EFMigrationsHistory']);
          CREATE TEMP TABLE kept_forms ON COMMIT DROP AS SELECT * FROM clinic."ConsentForms";
          UPDATE kept_forms SET "PublishedBy" = NULL, "Active" = "Active" AND NOT "Sample";
          EXECUTE 'TRUNCATE TABLE ' || emptied || ' RESTART IDENTITY';
          INSERT INTO clinic."ConsentForms" SELECT * FROM kept_forms;
        END $$;
        """;

    public static Task<string> StageAsync(ClinicDbContext db, CancellationToken ct = default) => db.BusinessSettings.AsNoTracking().Select(s => s.Stage).SingleAsync(ct);

    /// <summary>The same, for a database that may not exist or may be older than this program: null when it cannot say.</summary>
    public static async Task<string?> StageBeforeMigrationAsync(ClinicDbContext db, CancellationToken ct = default)
    {
        if (!await db.Database.CanConnectAsync(ct)) return null;
        var known = await db.Database.SqlQuery<bool>($"SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'clinic' AND table_name = 'BusinessSettings' AND column_name = 'Stage') AS \"Value\"").ToListAsync(ct);
        return known[0] ? await StageAsync(db, ct) : null;
    }

    /// <summary>Runs inside the caller's transaction, after a backup. Everyone is signed out, because the accounts are gone.</summary>
    public static async Task RunAsync(ClinicDbContext db, DateOnly today, CancellationToken ct = default)
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Going live needs a transaction.");
        if (await StageAsync(db, ct) != ClinicStage.Demo) throw new InvalidOperationException("Only a demo clinic can be emptied.");
        await db.Database.ExecuteSqlRawAsync(EmptySql, ct);
        await db.SyncPatientCodeSequenceAsync(ct);
        await db.BusinessSettings.ExecuteUpdateAsync(s => s.SetProperty(x => x.Stage, ClinicStage.Live).SetProperty(x => x.BillingFrom, today), ct);
        db.ChangeTracker.Clear();
    }
}
