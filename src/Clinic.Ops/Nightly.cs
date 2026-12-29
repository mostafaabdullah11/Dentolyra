using System.Globalization;
using System.Security.Cryptography;
using Clinic.Domain;
using Npgsql;

namespace Clinic.Ops;

/// <summary>
/// One unattended night: back up, restore the backup into a scratch database, compare every table, drop the scratch copy, note
/// the success in the clinic's audit log (so the app and the monitoring see it), and only then remove old archives.
/// </summary>
public static class Nightly
{
    /// <summary>What a verified backup leaves in the audit log.</summary>
    public const string AuditAction = "BackupVerified";
    private const string Prefix = "clinic-", Suffix = ".dcbak", Stamp = "yyyyMMdd-HHmmss";

    public static async Task<string> RunAsync(string connection, string passphrase, string directory, int keepDaily, int keepMonthly, Action<string> log, int iterations = EncryptedArchive.DefaultIterations, CancellationToken ct = default)
    {
        if (keepDaily < 2 || keepMonthly < 0) throw new ArgumentException("Keep at least 2 daily backups.");
        Directory.CreateDirectory(directory);
        var now = DateTime.UtcNow;
        var file = Path.Combine(directory, Prefix + now.ToString(Stamp, CultureInfo.InvariantCulture) + Suffix);
        var service = new BackupService(connection, log: log);
        await service.BackupAsync(file, passphrase, iterations, ct);

        var scratch = BackupService.ScratchName();
        var report = await service.RestoreAsync(file, scratch, passphrase, ct);
        await service.DropDatabaseAsync(scratch, ct);
        if (!report.Verified) throw new InvalidOperationException($"The backup does not match the database ({report.Mismatches.Count} tables). Nothing was deleted. First difference: {report.Mismatches[0]}");

        await using (var db = new NpgsqlConnection(connection))
        {
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand("""INSERT INTO clinic."Audit" ("At", "ActorType", "Action", "Entity", "Detail") VALUES (now(), 'System', @a, 'Database', @d)""", db);
            cmd.Parameters.AddWithValue("a", AuditAction);
            cmd.Parameters.AddWithValue("d", $"{report.Manifest.RowCounts.Count} tables, {report.Manifest.RowCounts.Values.Sum()} rows");
            await cmd.ExecuteNonQueryAsync(ct);
        }
        foreach (var old in ToDelete(Directory.GetFiles(directory, Prefix + "*" + Suffix).Select(f => Path.GetFileName(f)!), now, keepDaily, keepMonthly))
        {
            File.Delete(Path.Combine(directory, old));
            log($"Removed old backup {old}.");
        }
        return file;
    }

    /// <summary>
    /// Archives no longer needed: everything except the newest one of each of the last <paramref name="keepDaily"/> days that have
    /// a backup, and the newest one of each of the last <paramref name="keepMonthly"/> months. Files with other names are never touched.
    /// </summary>
    public static List<string> ToDelete(IEnumerable<string> files, DateTime now, int keepDaily, int keepMonthly)
    {
        var dated = files.Select(f => (File: f, At: At(f))).Where(x => x.At is { } at && at <= now.AddDays(1)).Select(x => (x.File, At: x.At!.Value)).OrderByDescending(x => x.At).ToList();
        var keep = dated.GroupBy(x => x.At.Date).Take(keepDaily).Select(g => g.First().File)
            .Concat(dated.GroupBy(x => (x.At.Year, x.At.Month)).Take(keepMonthly).Select(g => g.First().File)).ToHashSet();
        return [.. dated.Where(x => !keep.Contains(x.File)).Select(x => x.File)];
    }

    private static DateTime? At(string file) =>
        file.StartsWith(Prefix, StringComparison.Ordinal) && file.EndsWith(Suffix, StringComparison.Ordinal)
        && DateTime.TryParseExact(file[Prefix.Length..^Suffix.Length], Stamp, CultureInfo.InvariantCulture, DateTimeStyles.None, out var at) ? at : null;
}

/// <summary>
/// The first person of a new clinic: a doctor who may manage staff accounts and creates everyone else in the app. Works only
/// while there is no staff account at all, so it can never be used to get into a running clinic.
/// </summary>
public static class FirstAccount
{
    public static async Task<string> CreateAsync(string connection, string name, string email, string specialty, CancellationToken ct = default)
    {
        (name, email, specialty) = (name.Trim(), email.Trim().ToLowerInvariant(), specialty.Trim());
        if (name.Length is < 3 or > 120) throw new ArgumentException("--name must be 3 to 120 characters.");
        if (email.Length > 200 || !System.Text.RegularExpressions.Regex.IsMatch(email, @"^[^@\s]+@[^@\s]+\.[^@\s]+$")) throw new ArgumentException("--email is not a valid address.");
        if (specialty.Length is < 2 or > 80) throw new ArgumentException("--specialty must be 2 to 80 characters.");
        var password = string.Join('-', Enumerable.Range(0, 4).Select(_ => new string(RandomNumberGenerator.GetItems<char>("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 4)))) + "-1a";

        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        await using var tx = await db.BeginTransactionAsync(ct);
        await using (var check = new NpgsqlCommand("""LOCK TABLE clinic."StaffUsers" IN EXCLUSIVE MODE; SELECT count(*) FROM clinic."StaffUsers";""", db, tx))
            if ((long)(await check.ExecuteScalarAsync(ct))! > 0) throw new InvalidOperationException("This clinic already has staff accounts. Add people in the app (Team), or use \"Forgot password\".");
        await using (var add = new NpgsqlCommand("""
            INSERT INTO clinic."StaffUsers" ("Id", "Email", "FullName", "Role", "PasswordHash", "Active", "CanProvisionStaff", "Permissions", "FailedLogins", "CreatedAt", "MustChangePassword")
            VALUES (@id, @email, @name, 'Doctor', @hash, true, true, @permissions, 0, now(), true);
            INSERT INTO clinic."Doctors" ("Id", "UserId", "Specialty", "Bio", "Active", "WorkDays", "WorkStart", "WorkEnd", "BreakStart", "BreakEnd")
            VALUES (@doctor, @id, @specialty, '', true, 95, '09:00', '17:00', '13:00', '13:30');
            INSERT INTO clinic."Audit" ("At", "ActorType", "Action", "Entity", "EntityId", "Detail") VALUES (now(), 'System', 'StaffProvisioned', 'StaffUser', @id::text, 'First account');
            UPDATE clinic."BusinessSettings" SET "Stage" = 'Live';
            """, db, tx))
        {
            add.Parameters.AddWithValue("id", Guid.NewGuid());
            add.Parameters.AddWithValue("doctor", Guid.NewGuid());
            add.Parameters.AddWithValue("email", email);
            add.Parameters.AddWithValue("name", name);
            add.Parameters.AddWithValue("specialty", specialty);
            add.Parameters.AddWithValue("hash", Hash(password));
            add.Parameters.AddWithValue("permissions", Permissions.Keys); // the owner of a small clinic is also its manager
            await add.ExecuteNonQueryAsync(ct);
        }
        await tx.CommitAsync(ct);
        return password;
    }

    /// <summary>The same format as the API's password hashes (PBKDF2-SHA256, 210,000 rounds); a test keeps the two in step.</summary>
    private static string Hash(string password)
    {
        const int rounds = 210_000;
        var salt = RandomNumberGenerator.GetBytes(16);
        return $"pbkdf2-sha256${rounds}${Convert.ToBase64String(salt)}${Convert.ToBase64String(Rfc2898DeriveBytes.Pbkdf2(password, salt, rounds, HashAlgorithmName.SHA256, 32))}";
    }
}
