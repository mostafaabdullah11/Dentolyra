using Clinic.Domain;

namespace Clinic.Infrastructure;

/// <summary>
/// Synthetic demo scans (Phase 3e): binary PLY files generated from the procedural 3D chart
/// (<c>apps/web/scripts/demo-scans.ts</c>), embedded in this assembly. Not a real person's anatomy.
/// They go through the same checks as an upload and are stored encrypted in the vault like one (legacy plain chunks when
/// no vault key is configured).
/// </summary>
public static class SeedScans
{
    public const string Note = "Synthetic demonstration scan generated from the procedural model (not a real person).";

    public static void Add(ClinicDbContext db, FileVault vault, Guid patientId, Guid? visitId, string resource, string kind, DateOnly capturedOn, Guid uploadedBy, DateTimeOffset uploadedAt, string? extraNote = null)
    {
        using var stream = typeof(SeedScans).Assembly.GetManifestResourceStream($"Clinic.Infrastructure.SeedData.scans.{resource}")
            ?? throw new InvalidOperationException($"Seed scan {resource} is not embedded.");
        var bytes = new byte[stream.Length];
        stream.ReadExactly(bytes);
        var info = Scans.Inspect(new MemoryStream(bytes), resource, out var error) ?? throw new InvalidOperationException($"Seed scan {resource}: {error}");
        var scan = new PatientScan
        {
            PatientId = patientId,
            VisitId = visitId,
            Kind = kind,
            CapturedOn = capturedOn,
            Note = extraNote is null ? Note : $"{extraNote} {Note}",
            FileName = $"{kind}-jaw-{capturedOn:yyyy-MM-dd}.ply",
            Format = info.Format,
            Encoding = info.Encoding,
            SizeBytes = bytes.Length,
            Sha256 = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(bytes)),
            Triangles = info.Triangles,
            Vertices = info.Vertices,
            HasColor = info.HasColor,
            SizeX = Math.Round(info.Size[0], 3),
            SizeY = Math.Round(info.Size[1], 3),
            SizeZ = Math.Round(info.Size[2], 3),
            ChunkCount = (bytes.Length + Scans.ChunkSize - 1) / Scans.ChunkSize,
            UploadedBy = uploadedBy,
            UploadedAt = uploadedAt,
        };
        db.Scans.Add(scan);
        if (vault.Configured)
        {
            var (file, chunks) = vault.Prepare(bytes, uploadedAt);
            db.StoredFiles.Add(file);
            db.StoredFileChunks.AddRange(chunks);
            scan.FileId = file.Id;
            return;
        }
        for (var i = 0; i < scan.ChunkCount; i++)
            db.ScanChunks.Add(new ScanChunk { ScanId = scan.Id, Index = i, Data = bytes.AsSpan(i * Scans.ChunkSize, Math.Min(Scans.ChunkSize, bytes.Length - i * Scans.ChunkSize)).ToArray() });
    }
}
