using System.Buffers.Binary;
using System.Data;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using Npgsql;

namespace Clinic.Ops;

public sealed record BackupManifest(
    int Format,
    DateTimeOffset CreatedAt,
    string Database,
    string ServerVersion,
    string? LatestMigration,
    SortedDictionary<string, long> RowCounts);

public sealed record RestoreReport(string TargetDatabase, BackupManifest Manifest, IReadOnlyList<string> Mismatches)
{
    public bool Verified => Mismatches.Count == 0;
}

/// <summary>Locates the PostgreSQL client tools (pg_dump / pg_restore).</summary>
public static class PgTools
{
    public static string Find(string tool, string? binDirectory = null)
    {
        var exe = OperatingSystem.IsWindows() ? tool + ".exe" : tool;
        var candidates = new List<string>();
        foreach (var dir in new[] { binDirectory, Environment.GetEnvironmentVariable("PG_BIN") })
            if (!string.IsNullOrWhiteSpace(dir)) candidates.Add(Path.Combine(dir, exe));
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
            candidates.Add(Path.Combine(dir, exe));
        if (OperatingSystem.IsWindows())
        {
            var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "PostgreSQL");
            if (Directory.Exists(root))
                candidates.AddRange(Directory.GetDirectories(root).OrderByDescending(d => d, StringComparer.Ordinal).Select(d => Path.Combine(d, "bin", exe)));
        }
        return candidates.FirstOrDefault(File.Exists)
            ?? throw new InvalidOperationException($"{tool} was not found. Install the PostgreSQL client tools or set PG_BIN.");
    }
}

/// <summary>
/// Encrypted, verifiable PostgreSQL backups. The dump is streamed straight from pg_dump into the
/// encrypted archive (no plaintext copy on disk). Row counts are taken inside the same exported
/// snapshot that pg_dump uses, so the manifest exactly matches the dump even while the clinic is busy.
/// A restore only ever creates a NEW database; it never overwrites an existing one.
/// </summary>
public sealed class BackupService(string connectionString, string? pgBin = null, Action<string>? log = null)
{
    readonly NpgsqlConnectionStringBuilder _conn = new(connectionString);
    readonly Action<string> _log = log ?? (_ => { });

    public async Task<BackupManifest> BackupAsync(string outputPath, string passphrase, int iterations = EncryptedArchive.DefaultIterations, CancellationToken ct = default)
    {
        if (EncryptedArchive.PassphraseProblem(passphrase) is { } problem) throw new ArgumentException(problem);
        var partial = outputPath + ".partial";
        await using var db = new NpgsqlConnection(_conn.ConnectionString);
        await db.OpenAsync(ct);
        await using var tx = await db.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        await Exec(db, tx, "SET TRANSACTION READ ONLY", ct);
        var snapshot = (string)(await Scalar(db, tx, "SELECT pg_export_snapshot()", ct))!;
        var manifest = new BackupManifest(1, DateTimeOffset.UtcNow, _conn.Database ?? "", db.PostgreSqlVersion.ToString(),
            await LatestMigration(db, tx, ct), await CountRows(db, tx, ct));
        _log($"Snapshot {snapshot}: {manifest.RowCounts.Count} tables, {manifest.RowCounts.Values.Sum()} rows.");

        try
        {
            await using (var file = new FileStream(partial, FileMode.Create, FileAccess.Write, FileShare.None))
            await using (var archive = EncryptedArchive.Encrypt(file, passphrase, iterations))
            {
                var json = JsonSerializer.SerializeToUtf8Bytes(manifest);
                var len = new byte[4];
                BinaryPrimitives.WriteInt32LittleEndian(len, json.Length);
                await archive.WriteAsync(len, ct);
                await archive.WriteAsync(json, ct);
                await RunTool("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", $"--snapshot={snapshot}", .. ConnectionArgs(_conn.Database!)],
                    stdout: archive, stdin: null, ct);
            }
            await tx.CommitAsync(ct);
            File.Move(partial, outputPath, overwrite: false);
        }
        finally
        {
            if (File.Exists(partial)) File.Delete(partial);
        }
        _log($"Backup written to {outputPath} ({new FileInfo(outputPath).Length:N0} bytes, AES-256-GCM).");
        return manifest;
    }

    public static BackupManifest ReadManifest(string archivePath, string passphrase)
    {
        using var file = File.OpenRead(archivePath);
        using var plain = EncryptedArchive.Decrypt(file, passphrase);
        return ReadManifest(plain);
    }

    /// <summary>For a copy that is only restored to be compared. The time alone is not enough: two clinics on one server can do this in the same second.</summary>
    public static string ScratchName() => $"dental_clinic_verify_{DateTime.UtcNow:yyyyMMddHHmmss}_{RandomNumberGenerator.GetHexString(6, lowercase: true)}";

    static BackupManifest ReadManifest(Stream plain)
    {
        var len = new byte[4];
        plain.ReadExactly(len);
        var size = BinaryPrimitives.ReadInt32LittleEndian(len);
        if (size is <= 0 or > 16 << 20) throw new ArchiveException("The backup manifest is damaged.");
        var json = new byte[size];
        plain.ReadExactly(json);
        return JsonSerializer.Deserialize<BackupManifest>(json) ?? throw new ArchiveException("The backup manifest is damaged.");
    }

    /// <summary>Restores into a new database <paramref name="targetDatabase"/> and verifies every table's row count.</summary>
    public async Task<RestoreReport> RestoreAsync(string archivePath, string targetDatabase, string passphrase, CancellationToken ct = default)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(targetDatabase, "^[a-z_][a-z0-9_]{0,62}$"))
            throw new ArgumentException("Target database name must be lower-case letters, digits and underscores.");
        if (await DatabaseExists(targetDatabase, ct))
            throw new InvalidOperationException($"Database '{targetDatabase}' already exists. A restore never overwrites a database; choose a new name.");

        await using var file = File.OpenRead(archivePath);
        await using var plain = EncryptedArchive.Decrypt(file, passphrase);
        var manifest = ReadManifest(plain);
        _log($"Backup of '{manifest.Database}' taken {manifest.CreatedAt:u}; restoring into new database '{targetDatabase}'.");

        await using (var admin = new NpgsqlConnection(WithDatabase("postgres")))
        {
            await admin.OpenAsync(ct);
            await Exec(admin, null, $"CREATE DATABASE \"{targetDatabase}\" TEMPLATE template0 ENCODING 'UTF8'", ct);
        }
        try
        {
            await RunTool("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction", .. ConnectionArgs(targetDatabase)],
                stdout: null, stdin: plain, ct);
        }
        catch
        {
            // The database was created by this call a moment ago; never leave a half-restored copy behind.
            await DropDatabaseAsync(targetDatabase, CancellationToken.None);
            throw;
        }

        await using var restored = new NpgsqlConnection(WithDatabase(targetDatabase));
        await restored.OpenAsync(ct);
        var counts = await CountRows(restored, null, ct);
        var mismatches = new List<string>();
        foreach (var (table, expected) in manifest.RowCounts)
            if (!counts.TryGetValue(table, out var actual)) mismatches.Add($"{table}: missing after restore");
            else if (actual != expected) mismatches.Add($"{table}: expected {expected} rows, restored {actual}");
        foreach (var table in counts.Keys.Except(manifest.RowCounts.Keys)) mismatches.Add($"{table}: not in the backup manifest");
        return new RestoreReport(targetDatabase, manifest, mismatches);
    }

    public async Task DropDatabaseAsync(string database, CancellationToken ct = default)
    {
        if (string.Equals(database, _conn.Database, StringComparison.Ordinal))
            throw new InvalidOperationException("Refusing to drop the source database.");
        NpgsqlConnection.ClearAllPools();
        await using var admin = new NpgsqlConnection(WithDatabase("postgres"));
        await admin.OpenAsync(ct);
        for (var attempt = 1; ; attempt++)
            try
            {
                await Exec(admin, null, $"DROP DATABASE IF EXISTS \"{database}\" WITH (FORCE)", ct);
                return;
            }
            // PostgreSQL's own maintenance is often busy in a database that was just filled, and an ordinary role may not stop it.
            catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.InsufficientPrivilege && attempt < 20)
            {
                await Task.Delay(500, ct);
            }
    }

    async Task<bool> DatabaseExists(string name, CancellationToken ct)
    {
        await using var admin = new NpgsqlConnection(WithDatabase("postgres"));
        await admin.OpenAsync(ct);
        await using var cmd = new NpgsqlCommand("SELECT 1 FROM pg_database WHERE datname = @n", admin);
        cmd.Parameters.AddWithValue("n", name);
        return await cmd.ExecuteScalarAsync(ct) is not null;
    }

    string WithDatabase(string database) => new NpgsqlConnectionStringBuilder(_conn.ConnectionString) { Database = database, Pooling = false }.ConnectionString;

    string[] ConnectionArgs(string database) =>
        ["--host", _conn.Host ?? "localhost", "--port", _conn.Port.ToString(), "--username", _conn.Username ?? "postgres", "--dbname", database, "--no-password"];

    async Task RunTool(string tool, string[] args, Stream? stdout, Stream? stdin, CancellationToken ct)
    {
        var psi = new ProcessStartInfo(PgTools.Find(tool, pgBin))
        {
            RedirectStandardOutput = stdout is not null,
            RedirectStandardInput = stdin is not null,
            RedirectStandardError = true,
            UseShellExecute = false,
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        // The password goes through the environment of the child process only, never the command line.
        if (!string.IsNullOrEmpty(_conn.Password)) psi.Environment["PGPASSWORD"] = _conn.Password;
        psi.Environment["PGSSLMODE"] = _conn.SslMode switch
        {
            SslMode.Disable => "disable", SslMode.Require => "require", SslMode.VerifyCA => "verify-ca", SslMode.VerifyFull => "verify-full", _ => "prefer",
        };

        using var process = Process.Start(psi) ?? throw new InvalidOperationException($"Could not start {tool}.");
        var stderr = process.StandardError.ReadToEndAsync(ct);
        var pump = Task.CompletedTask;
        if (stdout is not null) pump = process.StandardOutput.BaseStream.CopyToAsync(stdout, ct);
        if (stdin is not null)
        {
            try
            {
                await stdin.CopyToAsync(process.StandardInput.BaseStream, ct);
            }
            catch (IOException) when (process.HasExited) { /* the tool stopped early; its exit code and stderr explain why */ }
            finally
            {
                try { process.StandardInput.Close(); } catch (IOException) { }
            }
        }
        await pump;
        await process.WaitForExitAsync(ct);
        var errors = (await stderr).Trim();
        if (process.ExitCode != 0)
            throw new InvalidOperationException($"{tool} failed (exit {process.ExitCode}): {errors}");
        if (errors.Length > 0) _log($"{tool}: {errors}");
    }

    static async Task<SortedDictionary<string, long>> CountRows(NpgsqlConnection db, NpgsqlTransaction? tx, CancellationToken ct)
    {
        var tables = new List<(string Schema, string Name)>();
        await using (var cmd = new NpgsqlCommand(
            "SELECT schemaname, tablename FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1, 2", db, tx))
        await using (var reader = await cmd.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) tables.Add((reader.GetString(0), reader.GetString(1)));

        var counts = new SortedDictionary<string, long>(StringComparer.Ordinal);
        foreach (var (schema, name) in tables)
            counts[$"{schema}.{name}"] = (long)(await Scalar(db, tx, $"SELECT count(*) FROM \"{schema.Replace("\"", "\"\"")}\".\"{name.Replace("\"", "\"\"")}\"", ct))!;
        return counts;
    }

    static async Task<string?> LatestMigration(NpgsqlConnection db, NpgsqlTransaction tx, CancellationToken ct)
    {
        var table = await Scalar(db, tx,
            "SELECT quote_ident(schemaname) || '.' || quote_ident(tablename) FROM pg_tables WHERE tablename = '__EFMigrationsHistory' LIMIT 1", ct) as string;
        return table is null ? null : await Scalar(db, tx, $"SELECT max(\"MigrationId\") FROM {table}", ct) as string;
    }

    static async Task<object?> Scalar(NpgsqlConnection db, NpgsqlTransaction? tx, string sql, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand(sql, db, tx);
        return await cmd.ExecuteScalarAsync(ct);
    }

    static async Task Exec(NpgsqlConnection db, NpgsqlTransaction? tx, string sql, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand(sql, db, tx);
        await cmd.ExecuteNonQueryAsync(ct);
    }
}
