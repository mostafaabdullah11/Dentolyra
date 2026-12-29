using Clinic.Ops;

// clinic-ops: encrypted backup / verified restore for the Dental Clinic database.
// Secrets come from the environment only (never the command line, which other users can see):
//   ConnectionStrings__Clinic     PostgreSQL connection string of the clinic database
//   DENTAL_BACKUP_PASSPHRASE      archive passphrase (>= 16 characters); store it apart from the backups
//   PG_BIN                        optional folder containing pg_dump / pg_restore

const string Usage = """
    Usage:
      clinic-ops backup  --out <file.dcbak>
      clinic-ops inspect --in <file.dcbak>
      clinic-ops restore --in <file.dcbak> --target-db <new_database_name>
      clinic-ops verify  --in <file.dcbak>      (restore into a scratch database, compare row counts, drop it)
      clinic-ops nightly --dir <folder> [--keep-daily 14] [--keep-monthly 12]
                                              (backup, verify, record it, then remove archives past their time)
      clinic-ops first-account --name "<name>" --email <address> --specialty "<text>"
                                              (only in an empty clinic: the doctor who adds everyone else)

    Environment: ConnectionStrings__Clinic, DENTAL_BACKUP_PASSPHRASE (not for first-account), optional PG_BIN.
    A restore always creates a new database and never overwrites an existing one.
    """;

if (args.Length == 0 || args[0] is "-h" or "--help" or "help")
{
    Console.WriteLine(Usage);
    return args.Length == 0 ? 2 : 0;
}

string? Option(string name)
{
    var i = Array.IndexOf(args, name);
    return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
}

int Fail(string message)
{
    Console.Error.WriteLine($"error: {message}");
    return 1;
}

var passphrase = Environment.GetEnvironmentVariable("DENTAL_BACKUP_PASSPHRASE");
if (args[0] != "first-account" && EncryptedArchive.PassphraseProblem(passphrase) is { } passProblem) return Fail(passProblem);
var connection = Environment.GetEnvironmentVariable("ConnectionStrings__Clinic");

try
{
    switch (args[0])
    {
        case "backup":
        {
            var output = Option("--out") ?? throw new ArgumentException("--out is required.");
            if (File.Exists(output)) return Fail($"{output} already exists; backups are never overwritten.");
            var service = new BackupService(connection ?? throw new ArgumentException("ConnectionStrings__Clinic is not set."), log: Console.WriteLine);
            var manifest = await service.BackupAsync(output, passphrase!);
            Console.WriteLine($"OK: {manifest.RowCounts.Count} tables, {manifest.RowCounts.Values.Sum()} rows, migration {manifest.LatestMigration ?? "(none)"}.");
            return 0;
        }
        case "inspect":
        {
            var input = Option("--in") ?? throw new ArgumentException("--in is required.");
            var m = BackupService.ReadManifest(input, passphrase!);
            Console.WriteLine($"Database {m.Database} · taken {m.CreatedAt:u} · PostgreSQL {m.ServerVersion} · migration {m.LatestMigration ?? "(none)"}");
            foreach (var (table, rows) in m.RowCounts) Console.WriteLine($"  {table,-50} {rows,10}");
            return 0;
        }
        case "restore":
        case "verify":
        {
            var input = Option("--in") ?? throw new ArgumentException("--in is required.");
            var service = new BackupService(connection ?? throw new ArgumentException("ConnectionStrings__Clinic is not set."), log: Console.WriteLine);
            var verifyOnly = args[0] == "verify";
            var target = verifyOnly ? $"dental_clinic_verify_{DateTime.UtcNow:yyyyMMddHHmmss}" : Option("--target-db") ?? throw new ArgumentException("--target-db is required.");
            var report = await service.RestoreAsync(input, target, passphrase!);
            foreach (var problem in report.Mismatches) Console.Error.WriteLine($"  MISMATCH {problem}");
            if (verifyOnly) await service.DropDatabaseAsync(target);
            Console.WriteLine(report.Verified
                ? $"OK: {report.Manifest.RowCounts.Count} tables restored{(verifyOnly ? " (scratch copy dropped)" : $" into '{target}'")}; every row count matches the backup."
                : $"FAILED: {report.Mismatches.Count} table(s) differ from the backup manifest.");
            return report.Verified ? 0 : 1;
        }
        case "nightly":
        {
            var directory = Option("--dir") ?? throw new ArgumentException("--dir is required.");
            int Days(string name, int standard) => Option(name) is not { } v ? standard : int.TryParse(v, out var n) ? n : throw new ArgumentException($"{name} must be a number.");
            var file = await Nightly.RunAsync(connection ?? throw new ArgumentException("ConnectionStrings__Clinic is not set."), passphrase!, directory, Days("--keep-daily", 14), Days("--keep-monthly", 12), Console.WriteLine);
            Console.WriteLine($"OK: {file} was restored and compared.");
            return 0;
        }
        case "first-account":
        {
            string Need(string name) => Option(name) ?? throw new ArgumentException($"{name} is required.");
            var password = await FirstAccount.CreateAsync(connection ?? throw new ArgumentException("ConnectionStrings__Clinic is not set."), Need("--name"), Need("--email"), Need("--specialty"));
            Console.WriteLine($"Account created. Temporary password (shown once; a new one must be chosen at the first sign-in): {password}");
            return 0;
        }
        default:
            Console.Error.WriteLine(Usage);
            return 2;
    }
}
catch (Exception ex) when (ex is ArchiveException or ArgumentException or InvalidOperationException or IOException or Npgsql.NpgsqlException)
{
    return Fail(ex.Message);
}
