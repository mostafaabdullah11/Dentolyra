using System.Security.Cryptography;
using Clinic.Ops;
using Npgsql;

namespace Clinic.Api.Tests;

/// <summary>F12 — encrypted backups and verified restores (clinic-ops).</summary>
public sealed class ArchiveFormatTests
{
    const string Pass = "synthetic-test-passphrase-01";

    static byte[] Seal(byte[] plain, string pass = Pass, int chunk = 1024)
    {
        using var output = new MemoryStream();
        using (var enc = EncryptedArchive.Encrypt(output, pass, iterations: 100_000, chunkSize: chunk))
            enc.Write(plain);
        return output.ToArray();
    }

    static byte[] Open(byte[] sealedBytes, string pass = Pass)
    {
        using var input = new MemoryStream(sealedBytes);
        using var dec = EncryptedArchive.Decrypt(input, pass);
        using var plain = new MemoryStream();
        dec.CopyTo(plain);
        return plain.ToArray();
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(1024)]      // exactly one chunk
    [InlineData(4096)]      // exact multiple of the chunk size
    [InlineData(5000)]      // partial final chunk
    public void Round_trips_any_length(int length)
    {
        var plain = RandomNumberGenerator.GetBytes(length);
        var sealedBytes = Seal(plain);
        Assert.Equal(plain, Open(sealedBytes));
        if (length > 16) Assert.False(sealedBytes.AsSpan().IndexOf(plain.AsSpan(0, 16)) >= 0, "plaintext must not appear in the archive");
    }

    [Fact]
    public void Wrong_passphrase_is_rejected()
    {
        var sealedBytes = Seal(RandomNumberGenerator.GetBytes(3000));
        var ex = Assert.Throws<ArchiveException>(() => Open(sealedBytes, "another-passphrase-of-length"));
        Assert.Contains("wrong passphrase", ex.Message);
    }

    [Fact]
    public void Any_modified_byte_is_detected()
    {
        var sealedBytes = Seal(RandomNumberGenerator.GetBytes(3000));
        foreach (var position in new[] { 10, 30, 40, 200, 1100, sealedBytes.Length - 1 })
        {
            var copy = (byte[])sealedBytes.Clone();
            copy[position] ^= 0x01;
            Assert.ThrowsAny<ArchiveException>(() => Open(copy));
        }
    }

    [Fact]
    public void Truncation_and_trailing_data_are_detected()
    {
        var sealedBytes = Seal(RandomNumberGenerator.GetBytes(3000));
        // Drop the whole final block: the remaining blocks still authenticate, but the final marker is missing.
        var finalBlock = 4 + (3000 % 1024) + 16;
        Assert.Throws<ArchiveException>(() => Open(sealedBytes[..^finalBlock]));
        Assert.Throws<ArchiveException>(() => Open(sealedBytes[..^5]));
        Assert.Throws<ArchiveException>(() => Open([.. sealedBytes, 0x00]));
        Assert.Throws<ArchiveException>(() => Open([1, 2, 3]));
    }

    [Fact]
    public void Short_passphrases_are_refused()
    {
        Assert.NotNull(EncryptedArchive.PassphraseProblem("short"));
        Assert.NotNull(EncryptedArchive.PassphraseProblem(null));
        Assert.Throws<ArgumentException>(() => Seal([1], "too-short"));
    }
}

[Collection("db")]
public sealed class BackupRestoreTests(ClinicApiFactory f)
{
    [Fact]
    public async Task Backup_restores_into_a_new_database_with_identical_rows_and_working_safeguards()
    {
        f.CreateClient().Dispose(); // make sure the seeded test database exists
        var dir = Directory.CreateTempSubdirectory("dental-backup-test");
        var archive = Path.Combine(dir.FullName, "clinic.dcbak");
        var target = $"dental_clinic_restore_{Guid.NewGuid():N}"[..40];
        var service = new BackupService(ClinicApiFactory.TestConnection);
        try
        {
            // Other tests keep writing during the dump; the snapshot keeps manifest and dump consistent.
            var manifest = await service.BackupAsync(archive, "synthetic-test-passphrase-01", iterations: 100_000);
            Assert.True(manifest.RowCounts["clinic.Patients"] > 0);
            Assert.NotNull(manifest.LatestMigration);

            var report = await service.RestoreAsync(archive, target, "synthetic-test-passphrase-01");
            Assert.True(report.Verified, string.Join("; ", report.Mismatches));

            // The restored copy keeps the database-level protection of signed records.
            var restored = new NpgsqlConnectionStringBuilder(ClinicApiFactory.TestConnection) { Database = target, Pooling = false }.ConnectionString;
            await using (var db = new NpgsqlConnection(restored))
            {
                await db.OpenAsync();
                await using var cmd = new NpgsqlCommand("""UPDATE clinic."Visits" SET "Severity" = 'x' WHERE "Status" = 'Signed'""", db);
                var ex = await Assert.ThrowsAsync<PostgresException>(() => cmd.ExecuteNonQueryAsync());
                Assert.StartsWith("immutable:", ex.MessageText);
            }

            // A restore never overwrites an existing database.
            await Assert.ThrowsAsync<InvalidOperationException>(() => service.RestoreAsync(archive, target, "synthetic-test-passphrase-01"));
            // Wrong passphrase: nothing is created.
            var other = target + "_x";
            await Assert.ThrowsAsync<ArchiveException>(() => service.RestoreAsync(archive, other, "not-the-right-passphrase"));
            await using (var admin = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(ClinicApiFactory.TestConnection) { Database = "postgres", Pooling = false }.ConnectionString))
            {
                await admin.OpenAsync();
                await using var exists = new NpgsqlCommand($"SELECT count(*) FROM pg_database WHERE datname = '{other}'", admin);
                Assert.Equal(0L, await exists.ExecuteScalarAsync());
            }
            // The database it works for is never deleted, whichever one this part of the tests runs on.
            await Assert.ThrowsAsync<InvalidOperationException>(() => service.DropDatabaseAsync(new NpgsqlConnectionStringBuilder(ClinicApiFactory.TestConnection).Database!));
        }
        finally
        {
            await service.DropDatabaseAsync(target);
            dir.Delete(recursive: true);
        }
    }
}
