using Clinic.Domain;

namespace Clinic.Infrastructure;

/// <summary>
/// Synthetic demo radiographs (Phase 4): DICOM files projected from the procedural tooth model
/// (<c>apps/web/scripts/demo-radiographs.ts</c>) with their previews, embedded in this assembly. Not a real person's
/// image; every file says so in its header. They go through the same checks as an upload and are stored encrypted in
/// the vault like one.
/// </summary>
public static class SeedImages
{
    public const string Note = "Synthetic demonstration image generated from the procedural tooth model (not a real person).";

    static byte[] Read(string name)
    {
        using var stream = typeof(SeedImages).Assembly.GetManifestResourceStream($"Clinic.Infrastructure.SeedData.images.{name}")
            ?? throw new InvalidOperationException($"Seed image {name} is not embedded.");
        var bytes = new byte[stream.Length];
        stream.ReadExactly(bytes);
        return bytes;
    }

    public static PatientImage Add(ClinicDbContext db, FileVault vault, Patient patient, Guid? visitId, string resource, string kind, int[] teeth,
        DateOnly takenOn, Guid uploadedBy, DateTimeOffset uploadedAt, string? extraNote = null)
    {
        var bytes = Read($"{resource}.dcm");
        var info = Imaging.Inspect(new MemoryStream(bytes), out var error) ?? throw new InvalidOperationException($"Seed image {resource}: {error}");
        var d = info.Dicom ?? throw new InvalidOperationException($"Seed image {resource} is not DICOM.");
        var thumb = Read($"{resource}.png");
        if (Imaging.CheckThumbnail(new MemoryStream(thumb)) is { } thumbError) throw new InvalidOperationException($"Seed preview {resource}: {thumbError}");

        var (file, chunks) = vault.Prepare(bytes, uploadedAt);
        var (thumbFile, thumbChunks) = vault.Prepare(thumb, uploadedAt);
        db.StoredFiles.AddRange(file, thumbFile);
        db.StoredFileChunks.AddRange(chunks);
        db.StoredFileChunks.AddRange(thumbChunks);
        var image = new PatientImage
        {
            PatientId = patient.Id,
            VisitId = visitId,
            Kind = kind,
            Teeth = teeth,
            TakenOn = takenOn,
            Note = extraNote is null ? Note : $"{extraNote} {Note}",
            FileName = $"{resource}-{takenOn:yyyy-MM-dd}.dcm",
            Format = info.Format,
            MediaType = info.MediaType,
            SizeBytes = bytes.Length,
            Sha256 = file.Sha256,
            Width = info.Width,
            Height = info.Height,
            Modality = d.Modality,
            TransferSyntax = d.TransferSyntax,
            Photometric = d.Photometric,
            BitsStored = d.BitsStored,
            Frames = d.Frames,
            PixelSpacingRow = d.SpacingRow,
            PixelSpacingCol = d.SpacingCol,
            Viewable = d.Viewable,
            PatientCheck = Imaging.CheckPatient(d, patient.FullName, patient.DateOfBirth),
            FileId = file.Id,
            ThumbFileId = thumbFile.Id,
            UploadedBy = uploadedBy,
            UploadedAt = uploadedAt,
        };
        db.Images.Add(image);
        return image;
    }
}
