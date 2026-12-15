using System.Buffers.Binary;
using System.Globalization;
using System.Text;

namespace Clinic.Domain;

/// <summary>
/// An encrypted file in the vault (Phase 4). The plaintext never reaches the database: each file has its own data key,
/// wrapped by a master key that lives outside the database (<c>Storage:Keys</c>). Append-only.
/// </summary>
public sealed class StoredFile
{
    public Guid Id { get; set; } = Guid.NewGuid();
    /// <summary>Which master key wrapped <see cref="WrappedKey"/> (rotation keeps old ids readable).</summary>
    public string KeyId { get; set; } = "";
    /// <summary>The file's data key, AES-256-GCM encrypted with the master key: 32 bytes ciphertext + 16 bytes tag.</summary>
    public byte[] WrappedKey { get; set; } = [];
    public byte[] WrapNonce { get; set; } = [];
    public long Length { get; set; }
    public int ChunkCount { get; set; }
    /// <summary>SHA-256 of the plaintext (hex), for integrity checks and duplicate detection.</summary>
    public string Sha256 { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>One encrypted piece of a <see cref="StoredFile"/>: ciphertext of up to 1 MiB plus the 16-byte GCM tag. Append-only.</summary>
public sealed class StoredFileChunk
{
    public Guid FileId { get; set; }
    public int Index { get; set; }
    public byte[] Data { get; set; } = [];
}

/// <summary>
/// A radiograph, photo or document in the patient record. The file is in the vault; this row holds what the server
/// found when it checked the file and how the clinic classified it. Content never changes; the classification can be
/// corrected (each correction is kept in <see cref="ImageCorrection"/>); a wrong upload is removed from view with a reason.
/// </summary>
public sealed class PatientImage
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    public Guid? VisitId { get; set; }
    /// <summary>One of <see cref="Imaging.Kinds"/>.</summary>
    public string Kind { get; set; } = "";
    /// <summary>FDI teeth the image shows (may be empty).</summary>
    public int[] Teeth { get; set; } = [];
    public DateOnly TakenOn { get; set; }
    public string? Note { get; set; }

    public string FileName { get; set; } = "";
    /// <summary>jpeg, png, webp, pdf or dicom.</summary>
    public string Format { get; set; } = "";
    public string MediaType { get; set; } = "";
    public long SizeBytes { get; set; }
    public string Sha256 { get; set; } = "";
    public int? Width { get; set; }
    public int? Height { get; set; }
    /// <summary>EXIF orientation (1–8) of a photo, kept after the metadata was removed.</summary>
    public int Orientation { get; set; } = 1;
    /// <summary>True when location and other metadata segments were removed from the photo before storing.</summary>
    public bool MetadataRemoved { get; set; }

    // DICOM summary (null for other formats).
    public string? Modality { get; set; }
    public string? TransferSyntax { get; set; }
    public string? Photometric { get; set; }
    public int? BitsStored { get; set; }
    public int? Frames { get; set; }
    /// <summary>Millimetres per pixel (row spacing, column spacing) from Pixel Spacing or Imager Pixel Spacing.</summary>
    public double? PixelSpacingRow { get; set; }
    public double? PixelSpacingCol { get; set; }
    /// <summary>Whether the browser viewer can decode the pixels (native, RLE or baseline JPEG).</summary>
    public bool Viewable { get; set; }
    /// <summary>match, absent (no name in the file) or confirmed (a mismatch the doctor confirmed with a reason).</summary>
    public string? PatientCheck { get; set; }
    public string? MismatchReason { get; set; }

    public Guid FileId { get; set; }
    public Guid? ThumbFileId { get; set; }
    public Guid UploadedBy { get; set; }
    public DateTimeOffset UploadedAt { get; set; }
    public DateTimeOffset? RemovedAt { get; set; }
    public Guid? RemovedBy { get; set; }
    public string? RemovedReason { get; set; }
    public uint Version { get; set; }
}

/// <summary>A correction of an image's classification (kind, teeth, date, visit, note): before and after, who and when. Append-only.</summary>
public sealed class ImageCorrection
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ImageId { get; set; }
    public string Before { get; set; } = "{}";
    public string After { get; set; } = "{}";
    public Guid ChangedBy { get; set; }
    public DateTimeOffset ChangedAt { get; set; }
}

/// <summary>What the server found in an image or document file.</summary>
public sealed record ImageFileInfo(string Format, string MediaType, int? Width, int? Height, DicomSummary? Dicom);

/// <summary>The DICOM header fields the clinic uses. Names and dates stay as written in the file.</summary>
public sealed record DicomSummary(
    string TransferSyntax, string? PatientName, string? PatientId, string? PatientBirthDate, string? Modality, string? StudyDate,
    int Rows, int Columns, int BitsAllocated, int BitsStored, int PixelRepresentation, int SamplesPerPixel, string? Photometric,
    int Frames, double? SpacingRow, double? SpacingCol, double? WindowCenter, double? WindowWidth, string? BodyPart, string? Manufacturer)
{
    public bool Viewable =>
        Imaging.ViewableSyntaxes.Contains(TransferSyntax) && Frames >= 1 && BitsAllocated is 8 or 16 && SamplesPerPixel is 1 or 3
        && (Photometric ?? "MONOCHROME2") is "MONOCHROME1" or "MONOCHROME2" or "RGB" or "YBR_FULL" or "YBR_FULL_422";
}

public sealed class ImageFormatException(string message) : Exception(message);

public static class Imaging
{
    public const long MaxBytes = 60L * 1024 * 1024;
    public const int MaxThumbBytes = 256 * 1024;
    public const int MaxThumbSide = 640;

    public static readonly string[] Kinds =
        ["periapical", "bitewing", "panoramic", "cephalometric", "occlusal", "cbct", "intraoral-photo", "extraoral-photo", "document", "other"];

    public static readonly string[] Radiographs = ["periapical", "bitewing", "panoramic", "cephalometric", "occlusal", "cbct"];

    public static string KindLabel(string kind) => kind switch
    {
        "periapical" => "Periapical X-ray",
        "bitewing" => "Bitewing X-ray",
        "panoramic" => "Panoramic X-ray",
        "cephalometric" => "Cephalometric X-ray",
        "occlusal" => "Occlusal X-ray",
        "cbct" => "CBCT",
        "intraoral-photo" => "Intra-oral photo",
        "extraoral-photo" => "Face photo",
        "document" => "Document",
        _ => "Other",
    };

    /// <summary>Transfer syntaxes the browser viewer decodes: implicit / explicit little endian, explicit big endian, RLE, baseline JPEG.</summary>
    public static readonly HashSet<string> ViewableSyntaxes =
    [
        "1.2.840.10008.1.2", "1.2.840.10008.1.2.1", "1.2.840.10008.1.2.2", "1.2.840.10008.1.2.5", "1.2.840.10008.1.2.4.50",
    ];

    public static string SyntaxName(string uid) => uid switch
    {
        "1.2.840.10008.1.2" => "Implicit VR little endian",
        "1.2.840.10008.1.2.1" => "Explicit VR little endian",
        "1.2.840.10008.1.2.2" => "Explicit VR big endian",
        "1.2.840.10008.1.2.1.99" => "Deflated",
        "1.2.840.10008.1.2.5" => "RLE lossless",
        "1.2.840.10008.1.2.4.50" => "JPEG baseline",
        "1.2.840.10008.1.2.4.51" => "JPEG extended (12-bit)",
        "1.2.840.10008.1.2.4.57" or "1.2.840.10008.1.2.4.70" => "JPEG lossless",
        "1.2.840.10008.1.2.4.80" or "1.2.840.10008.1.2.4.81" => "JPEG-LS",
        "1.2.840.10008.1.2.4.90" or "1.2.840.10008.1.2.4.91" => "JPEG 2000",
        _ => uid,
    };

    // ------------------------------------------------------------------ format detection

    /// <summary>
    /// Recognises the file by its bytes (never by its name) and checks it: JPEG, PNG, WebP, PDF or DICOM (Part 10).
    /// Returns null with a reason a clinician can act on when the file is not acceptable. The stream must be seekable.
    /// </summary>
    public static ImageFileInfo? Inspect(Stream s, out string? error)
    {
        error = null;
        try
        {
            if (s.Length == 0) throw new ImageFormatException("The file is empty.");
            if (s.Length > MaxBytes) throw new ImageFormatException($"The file is larger than {MaxBytes / (1024 * 1024)} MB.");
            var head = new byte[Math.Min(132, s.Length)];
            s.Position = 0;
            s.ReadExactly(head);
            s.Position = 0;
            if (head.Length >= 3 && head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF)
            {
                var (w, h) = JpegSize(s);
                return new ImageFileInfo("jpeg", "image/jpeg", w, h, null);
            }
            if (head.Length >= 24 && head.AsSpan(0, 8).SequenceEqual(PngMagic))
            {
                if (Encoding.ASCII.GetString(head, 12, 4) != "IHDR") throw new ImageFormatException("This is not a valid PNG file.");
                int w = (int)BinaryPrimitives.ReadUInt32BigEndian(head.AsSpan(16)), h = (int)BinaryPrimitives.ReadUInt32BigEndian(head.AsSpan(20));
                CheckSize(w, h);
                return new ImageFileInfo("png", "image/png", w, h, null);
            }
            if (head.Length >= 30 && Encoding.ASCII.GetString(head, 0, 4) == "RIFF" && Encoding.ASCII.GetString(head, 8, 4) == "WEBP")
            {
                var (w, h) = WebpSize(head);
                return new ImageFileInfo("webp", "image/webp", w, h, null);
            }
            if (head.Length >= 5 && Encoding.ASCII.GetString(head, 0, 5) == "%PDF-")
            {
                CheckPdfEnd(s);
                return new ImageFileInfo("pdf", "application/pdf", null, null, null);
            }
            if (head.Length == 132 && Encoding.ASCII.GetString(head, 128, 4) == "DICM")
            {
                var d = DicomHeader.Read(s);
                return new ImageFileInfo("dicom", "application/dicom", d.Columns, d.Rows, d);
            }
            throw new ImageFormatException("Choose a JPEG, PNG, WebP, PDF or DICOM file. (TIFF and other formats: export as PNG or DICOM from the imaging software.)");
        }
        catch (ImageFormatException e)
        {
            error = e.Message;
            return null;
        }
        catch (EndOfStreamException)
        {
            error = "The file ends too early; it may be damaged or incompletely copied.";
            return null;
        }
        finally
        {
            s.Position = 0;
        }
    }

    static readonly byte[] PngMagic = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    static void CheckSize(int w, int h)
    {
        if (w <= 0 || h <= 0 || w > 30000 || h > 30000) throw new ImageFormatException("The image size in the file is not valid.");
    }

    static (int W, int H) JpegSize(Stream s)
    {
        s.Position = 2;
        Span<byte> b = stackalloc byte[9];
        while (true)
        {
            s.ReadExactly(b[..2]);
            if (b[0] != 0xFF) throw new ImageFormatException("This is not a valid JPEG file.");
            var marker = b[1];
            if (marker == 0xFF) { s.Position -= 1; continue; } // fill byte
            if (marker is 0xD8 or 0x01 || marker is >= 0xD0 and <= 0xD7) continue; // no length
            if (marker == 0xD9 || marker == 0xDA) throw new ImageFormatException("The JPEG file has no image size before its data.");
            s.ReadExactly(b[..2]);
            var len = BinaryPrimitives.ReadUInt16BigEndian(b);
            if (len < 2) throw new ImageFormatException("This is not a valid JPEG file.");
            // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
            if (marker is >= 0xC0 and <= 0xCF and not 0xC4 and not 0xC8 and not 0xCC)
            {
                s.ReadExactly(b[..5]);
                int h = BinaryPrimitives.ReadUInt16BigEndian(b[1..]), w = BinaryPrimitives.ReadUInt16BigEndian(b[3..]);
                CheckSize(w, h);
                return (w, h);
            }
            s.Position += len - 2;
        }
    }

    static (int W, int H) WebpSize(byte[] head)
    {
        var chunk = Encoding.ASCII.GetString(head, 12, 4);
        int w, h;
        switch (chunk)
        {
            case "VP8X":
                w = 1 + (head[24] | head[25] << 8 | head[26] << 16);
                h = 1 + (head[27] | head[28] << 8 | head[29] << 16);
                break;
            case "VP8 ":
                w = BinaryPrimitives.ReadUInt16LittleEndian(head.AsSpan(26)) & 0x3FFF;
                h = BinaryPrimitives.ReadUInt16LittleEndian(head.AsSpan(28)) & 0x3FFF;
                break;
            case "VP8L":
                var bits = BinaryPrimitives.ReadUInt32LittleEndian(head.AsSpan(21));
                w = (int)(bits & 0x3FFF) + 1;
                h = (int)((bits >> 14) & 0x3FFF) + 1;
                break;
            default:
                throw new ImageFormatException("This is not a valid WebP file.");
        }
        CheckSize(w, h);
        return (w, h);
    }

    static void CheckPdfEnd(Stream s)
    {
        var tail = new byte[(int)Math.Min(2048, s.Length)];
        s.Position = s.Length - tail.Length;
        s.ReadExactly(tail);
        if (!Encoding.ASCII.GetString(tail).Contains("%%EOF")) throw new ImageFormatException("The PDF file is incomplete (no end marker); it may be damaged.");
    }

    /// <summary>Checks a browser-made thumbnail: a small JPEG, PNG or WebP. Returns null when it is acceptable.</summary>
    public static string? CheckThumbnail(Stream s)
    {
        if (s.Length > MaxThumbBytes) return "The preview image is too large.";
        var info = Inspect(s, out var error);
        if (info is null) return error;
        if (info.Format is not ("jpeg" or "png" or "webp")) return "The preview must be a JPEG, PNG or WebP image.";
        if (info.Width > MaxThumbSide || info.Height > MaxThumbSide) return "The preview image is too large.";
        return null;
    }

    // ------------------------------------------------------------------ metadata removal

    /// <summary>
    /// Copies a JPEG without its metadata: EXIF (with any GPS location), XMP, IPTC and comment segments are dropped;
    /// JFIF, Adobe colour and ICC profile segments are kept; the image data is copied byte for byte (no re-encoding).
    /// Returns whether anything was removed and the EXIF orientation (1 when absent).
    /// </summary>
    public static (bool Removed, int Orientation) StripJpegMetadata(Stream input, Stream output)
    {
        input.Position = 0;
        var removed = false;
        var orientation = 1;
        Span<byte> b = stackalloc byte[4];
        input.ReadExactly(b[..2]);
        output.Write(b[..2]); // SOI
        while (true)
        {
            input.ReadExactly(b[..2]);
            if (b[0] != 0xFF) throw new ImageFormatException("This is not a valid JPEG file.");
            var marker = b[1];
            if (marker == 0xDA)
            {
                // Start of scan: the rest of the file is image data.
                output.Write(b[..2]);
                input.CopyTo(output);
                return (removed, orientation);
            }
            if (marker is 0xD9) { output.Write(b[..2]); return (removed, orientation); }
            if (marker is >= 0xD0 and <= 0xD7 or 0x01) { output.Write(b[..2]); continue; }
            input.ReadExactly(b.Slice(2, 2));
            var len = BinaryPrimitives.ReadUInt16BigEndian(b.Slice(2, 2));
            var body = new byte[len - 2];
            input.ReadExactly(body);
            var drop = marker == 0xE1 || marker == 0xFE || (marker is >= 0xE3 and <= 0xED) || marker == 0xEF;
            if (marker == 0xE1 && body.Length > 6 && Encoding.ASCII.GetString(body, 0, 4) == "Exif")
                orientation = ExifOrientation(body.AsSpan(6));
            if (drop) { removed = true; continue; }
            output.Write(b[..4]);
            output.Write(body);
        }
    }

    static int ExifOrientation(ReadOnlySpan<byte> tiff)
    {
        try
        {
            if (tiff.Length < 8) return 1;
            var le = tiff[0] == (byte)'I';
            ushort U16(ReadOnlySpan<byte> x) => le ? BinaryPrimitives.ReadUInt16LittleEndian(x) : BinaryPrimitives.ReadUInt16BigEndian(x);
            uint U32(ReadOnlySpan<byte> x) => le ? BinaryPrimitives.ReadUInt32LittleEndian(x) : BinaryPrimitives.ReadUInt32BigEndian(x);
            var ifd = (int)U32(tiff[4..]);
            if (ifd < 8 || ifd + 2 > tiff.Length) return 1;
            int n = U16(tiff[ifd..]);
            for (var i = 0; i < n; i++)
            {
                var e = ifd + 2 + i * 12;
                if (e + 12 > tiff.Length) break;
                if (U16(tiff[e..]) == 0x0112)
                {
                    int v = U16(tiff[(e + 8)..]);
                    return v is >= 1 and <= 8 ? v : 1;
                }
            }
        }
        catch (ArgumentOutOfRangeException) { }
        return 1;
    }

    /// <summary>Copies a PNG without text, EXIF and time chunks (tEXt, zTXt, iTXt, eXIf, tIME). Pixel chunks are copied unchanged.</summary>
    public static bool StripPngMetadata(Stream input, Stream output)
    {
        input.Position = 0;
        var removed = false;
        var sig = new byte[8];
        input.ReadExactly(sig);
        output.Write(sig);
        var head = new byte[8];
        while (input.Position < input.Length)
        {
            input.ReadExactly(head);
            var len = (int)BinaryPrimitives.ReadUInt32BigEndian(head);
            var type = Encoding.ASCII.GetString(head, 4, 4);
            if (len < 0 || input.Position + len + 4 > input.Length) throw new ImageFormatException("This is not a valid PNG file.");
            if (type is "tEXt" or "zTXt" or "iTXt" or "eXIf" or "tIME")
            {
                input.Position += len + 4;
                removed = true;
                continue;
            }
            output.Write(head);
            var rest = new byte[len + 4];
            input.ReadExactly(rest);
            output.Write(rest);
            if (type == "IEND") break;
        }
        return removed;
    }

    /// <summary>Copies a WebP without EXIF and XMP chunks, fixing the RIFF size and the extended-header flags.</summary>
    public static bool StripWebpMetadata(Stream input, Stream output)
    {
        input.Position = 0;
        var all = new byte[input.Length];
        input.ReadExactly(all);
        var kept = new MemoryStream();
        var removed = false;
        var pos = 12;
        var vp8xAt = -1;
        while (pos + 8 <= all.Length)
        {
            var type = Encoding.ASCII.GetString(all, pos, 4);
            var size = (int)BinaryPrimitives.ReadUInt32LittleEndian(all.AsSpan(pos + 4));
            var total = 8 + size + (size & 1);
            if (size < 0 || pos + 8 + size > all.Length) throw new ImageFormatException("This is not a valid WebP file.");
            if (type is "EXIF" or "XMP ") removed = true;
            else
            {
                if (type == "VP8X") vp8xAt = (int)kept.Length;
                kept.Write(all, pos, Math.Min(total, all.Length - pos));
            }
            pos += total;
        }
        var body = kept.ToArray();
        if (vp8xAt >= 0) body[vp8xAt + 8] &= unchecked((byte)~0x0C); // clear the EXIF (0x08) and XMP (0x04) flags
        Span<byte> header = stackalloc byte[12];
        Encoding.ASCII.GetBytes("RIFF").CopyTo(header);
        BinaryPrimitives.WriteUInt32LittleEndian(header[4..], (uint)(4 + body.Length));
        Encoding.ASCII.GetBytes("WEBP").CopyTo(header[8..]);
        output.Write(header);
        output.Write(body);
        return removed;
    }

    // ------------------------------------------------------------------ patient check

    /// <summary>
    /// Compares the patient in a DICOM header with the record: "match" when every name part in the file is one of the
    /// record's name parts (order, case and accents ignored, at least two parts or the whole record name) and the birth
    /// date, if present, is the same; "absent" when the file has no name (for example anonymised); otherwise "mismatch".
    /// </summary>
    public static string CheckPatient(DicomSummary d, string recordName, DateOnly? recordBirth)
    {
        var fileParts = NameParts((d.PatientName ?? "").Split('=')[0].Replace('^', ' '));
        if (fileParts.Count == 0) return "absent";
        var recordParts = NameParts(recordName);
        var nameOk = fileParts.All(recordParts.Contains) && (fileParts.Count >= 2 || recordParts.Count == 1);
        var birthOk = true;
        if (recordBirth is { } rb && DateOnly.TryParseExact(d.PatientBirthDate ?? "", "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var fb))
            birthOk = fb == rb;
        return nameOk && birthOk ? "match" : "mismatch";
    }

    static HashSet<string> NameParts(string name)
    {
        var norm = name.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (var c in norm)
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) sb.Append(char.IsLetterOrDigit(c) ? char.ToLowerInvariant(c) : ' ');
        return [.. sb.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries)];
    }

    /// <summary>The name as written in a DICOM header, readable ("Hassan^Maya" → "Maya Hassan").</summary>
    public static string ReadableDicomName(string? pn)
    {
        var parts = (pn ?? "").Split('=')[0].Split('^');
        var family = parts.ElementAtOrDefault(0)?.Trim() ?? "";
        var given = string.Join(' ', parts.Skip(1).Take(2).Select(p => p.Trim()).Where(p => p.Length > 0));
        return string.Join(' ', new[] { given, family }.Where(p => p.Length > 0));
    }
}

/// <summary>
/// Reads the header of a DICOM Part 10 file (preamble, "DICM", file meta group, then the data set up to the pixel data)
/// in explicit or implicit VR little endian or explicit VR big endian, skipping sequences of defined or undefined length.
/// Only the fields in <see cref="DicomSummary"/> are kept. Pixel data is not decoded here.
/// </summary>
public static class DicomHeader
{
    static readonly HashSet<string> LongVrs = ["OB", "OD", "OF", "OL", "OV", "OW", "SQ", "SV", "UC", "UN", "UR", "UT", "UV"];

    /// <summary>VRs of the tags we read, for implicit-VR files (where the file does not say).</summary>
    static readonly Dictionary<uint, string> Dictionary = new()
    {
        [0x00100010] = "PN", [0x00100020] = "LO", [0x00100030] = "DA", [0x00080060] = "CS", [0x00080020] = "DA",
        [0x00280010] = "US", [0x00280011] = "US", [0x00280100] = "US", [0x00280101] = "US", [0x00280103] = "US", [0x00280002] = "US",
        [0x00280004] = "CS", [0x00280008] = "IS", [0x00280030] = "DS", [0x00181164] = "DS", [0x00281050] = "DS", [0x00281051] = "DS",
        [0x00180015] = "CS", [0x00080070] = "LO",
    };

    const uint PixelData = 0x7FE00010;
    const uint Item = 0xFFFEE000, ItemEnd = 0xFFFEE00D, SequenceEnd = 0xFFFEE0DD;

    public static DicomSummary Read(Stream s)
    {
        s.Position = 132;
        string? syntax = null;
        var values = new Dictionary<uint, byte[]>();
        // File meta information: always explicit VR little endian, group 0002.
        while (true)
        {
            var start = s.Position;
            if (s.Length - start < 8) throw new ImageFormatException("The DICOM file has no data after its header.");
            var tag = ReadTag(s, little: true);
            if (tag >> 16 != 0x0002) { s.Position = start; break; }
            var (vr, len) = ReadVrLength(s, explicitVr: true, little: true, tag);
            if (len == uint.MaxValue || len > s.Length - s.Position) throw new ImageFormatException("The DICOM file header is damaged.");
            var v = new byte[len];
            s.ReadExactly(v);
            if (tag == 0x00020010) syntax = Text(v);
        }
        if (string.IsNullOrEmpty(syntax)) throw new ImageFormatException("The DICOM file does not say how its data is encoded (transfer syntax missing).");
        if (syntax == "1.2.840.10008.1.2.1.99") throw new ImageFormatException("This DICOM file is deflate-compressed, which is not supported. Export it uncompressed or as JPEG from the imaging software.");
        var explicitVr = syntax != "1.2.840.10008.1.2";
        var little = syntax != "1.2.840.10008.1.2.2";

        var found = false;
        var count = 0;
        while (s.Position < s.Length)
        {
            if (++count > 100_000) throw new ImageFormatException("The DICOM file has too many elements.");
            if (s.Length - s.Position < 8) break;
            var tag = ReadTag(s, little);
            if (tag == PixelData) { found = true; break; }
            var (vr, len) = ReadVrLength(s, explicitVr, little, tag);
            if (len == uint.MaxValue)
            {
                SkipUndefined(s, explicitVr, little, depth: 0);
                continue;
            }
            if (len > s.Length - s.Position) throw new ImageFormatException("The DICOM file ends too early; it may be damaged.");
            if (Dictionary.ContainsKey(tag) && len <= 1024)
            {
                var v = new byte[len];
                s.ReadExactly(v);
                values[tag] = v;
            }
            else s.Position += len;
        }
        if (!found) throw new ImageFormatException("The DICOM file has no image data (it may be a report or a structured document).");

        string? Str(uint t) => values.TryGetValue(t, out var v) ? Text(v) : null;
        int Us(uint t, int fallback) => values.TryGetValue(t, out var v) && v.Length >= 2 ? (little ? BinaryPrimitives.ReadUInt16LittleEndian(v) : BinaryPrimitives.ReadUInt16BigEndian(v)) : fallback;
        double? Ds(uint t, int i = 0)
        {
            var parts = Str(t)?.Split('\\');
            return parts is not null && parts.Length > i && double.TryParse(parts[i].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && double.IsFinite(d) ? d : null;
        }

        var rows = Us(0x00280010, 0);
        var cols = Us(0x00280011, 0);
        if (rows <= 0 || cols <= 0) throw new ImageFormatException("The DICOM file does not give the image size.");
        var frames = int.TryParse(Str(0x00280008), NumberStyles.Integer, CultureInfo.InvariantCulture, out var f) && f > 0 ? f : 1;
        var spacing = values.ContainsKey(0x00280030) ? 0x00280030u : 0x00181164u;
        var sr = Ds(spacing, 0);
        var sc = Ds(spacing, 1) ?? sr;
        if (sr is <= 0 or > 10) sr = null;
        if (sc is <= 0 or > 10) sc = null;
        return new DicomSummary(
            syntax, Str(0x00100010), Str(0x00100020), Str(0x00100030), Str(0x00080060), Str(0x00080020),
            rows, cols, Us(0x00280100, 16), Us(0x00280101, Us(0x00280100, 16)), Us(0x00280103, 0), Us(0x00280002, 1), Str(0x00280004),
            frames, sr, sc, Ds(0x00281050), Ds(0x00281051), Str(0x00180015), Str(0x00080070));
    }

    static string Text(byte[] v) => Encoding.Latin1.GetString(v).TrimEnd('\0', ' ').Trim();

    static uint ReadTag(Stream s, bool little)
    {
        Span<byte> b = stackalloc byte[4];
        s.ReadExactly(b);
        ushort g = little ? BinaryPrimitives.ReadUInt16LittleEndian(b) : BinaryPrimitives.ReadUInt16BigEndian(b);
        ushort e = little ? BinaryPrimitives.ReadUInt16LittleEndian(b[2..]) : BinaryPrimitives.ReadUInt16BigEndian(b[2..]);
        return (uint)g << 16 | e;
    }

    static (string Vr, uint Length) ReadVrLength(Stream s, bool explicitVr, bool little, uint tag)
    {
        Span<byte> b = stackalloc byte[4];
        // Items and delimiters never carry a VR, even in explicit-VR data sets.
        if (!explicitVr || tag >> 16 == 0xFFFE)
        {
            s.ReadExactly(b);
            return (Dictionary.GetValueOrDefault(tag, "UN"), little ? BinaryPrimitives.ReadUInt32LittleEndian(b) : BinaryPrimitives.ReadUInt32BigEndian(b));
        }
        s.ReadExactly(b[..2]);
        var vr = Encoding.ASCII.GetString(b[..2]);
        if (!(char.IsAsciiLetterUpper(vr[0]) && char.IsAsciiLetterUpper(vr[1]))) throw new ImageFormatException("The DICOM file is damaged (unreadable value type).");
        if (LongVrs.Contains(vr))
        {
            s.ReadExactly(b[..2]); // reserved
            s.ReadExactly(b);
            return (vr, little ? BinaryPrimitives.ReadUInt32LittleEndian(b) : BinaryPrimitives.ReadUInt32BigEndian(b));
        }
        s.ReadExactly(b[..2]);
        return (vr, little ? BinaryPrimitives.ReadUInt16LittleEndian(b) : BinaryPrimitives.ReadUInt16BigEndian(b));
    }

    /// <summary>Skips a sequence (or an undefined-length UN value encoded as one) up to its delimiter.</summary>
    static void SkipUndefined(Stream s, bool explicitVr, bool little, int depth)
    {
        if (depth > 32) throw new ImageFormatException("The DICOM file nests sequences too deeply.");
        while (true)
        {
            if (s.Length - s.Position < 8) throw new ImageFormatException("The DICOM file ends inside a sequence; it may be damaged.");
            var tag = ReadTag(s, little);
            var len = ReadLength(s, little);
            if (tag == SequenceEnd) return;
            if (tag != Item) throw new ImageFormatException("The DICOM file is damaged (unexpected element inside a sequence).");
            if (len != uint.MaxValue)
            {
                if (len > s.Length - s.Position) throw new ImageFormatException("The DICOM file ends inside a sequence; it may be damaged.");
                s.Position += len;
                continue;
            }
            // Item of undefined length: elements until the item delimiter.
            while (true)
            {
                if (s.Length - s.Position < 8) throw new ImageFormatException("The DICOM file ends inside a sequence; it may be damaged.");
                var t = ReadTag(s, little);
                if (t == ItemEnd) { ReadLength(s, little); break; }
                var (_, l) = ReadVrLength(s, explicitVr, little, t);
                if (l == uint.MaxValue) SkipUndefined(s, explicitVr, little, depth + 1);
                else
                {
                    if (l > s.Length - s.Position) throw new ImageFormatException("The DICOM file ends inside a sequence; it may be damaged.");
                    s.Position += l;
                }
            }
        }
    }

    static uint ReadLength(Stream s, bool little)
    {
        Span<byte> b = stackalloc byte[4];
        s.ReadExactly(b);
        return little ? BinaryPrimitives.ReadUInt32LittleEndian(b) : BinaryPrimitives.ReadUInt32BigEndian(b);
    }
}
