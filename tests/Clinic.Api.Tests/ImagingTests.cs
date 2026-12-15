using System.Buffers.Binary;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Synthetic image files for the imaging tests: tiny but structurally valid, with the metadata a camera writes.</summary>
public static class TestImages
{
    static byte[] Seg(byte marker, byte[] body)
    {
        var b = new byte[4 + body.Length];
        b[0] = 0xFF;
        b[1] = marker;
        BinaryPrimitives.WriteUInt16BigEndian(b.AsSpan(2), (ushort)(body.Length + 2));
        body.CopyTo(b, 4);
        return b;
    }

    /// <summary>EXIF (TIFF little endian) with an orientation tag and a GPS IFD pointer, as a phone camera writes.</summary>
    public static byte[] Exif(int orientation)
    {
        var tiff = new List<byte>();
        tiff.AddRange("II"u8.ToArray());
        tiff.AddRange([42, 0, 8, 0, 0, 0]);
        tiff.AddRange([2, 0]); // two entries
        void Entry(ushort tag, ushort type, uint count, uint value)
        {
            var e = new byte[12];
            BinaryPrimitives.WriteUInt16LittleEndian(e, tag);
            BinaryPrimitives.WriteUInt16LittleEndian(e.AsSpan(2), type);
            BinaryPrimitives.WriteUInt32LittleEndian(e.AsSpan(4), count);
            BinaryPrimitives.WriteUInt32LittleEndian(e.AsSpan(8), value);
            tiff.AddRange(e);
        }
        Entry(0x0112, 3, 1, (uint)orientation);
        Entry(0x8825, 4, 1, 38); // GPS IFD
        tiff.AddRange([0, 0, 0, 0]);
        tiff.AddRange("GPS-LATITUDE-30.0444-LONGITUDE-31.2357"u8.ToArray());
        return [.. "Exif\0\0"u8.ToArray(), .. tiff];
    }

    public static readonly byte[] JpegScan = [0x12, 0x34, 0xFF, 0x00, 0x56, 0x78, 0x9A];
    /// <summary>The scan data and end marker that must come out of metadata removal byte for byte.</summary>
    public static readonly byte[] JpegTail = [.. JpegScan, 0xFF, 0xD9];

    static uint Crc32(ReadOnlySpan<byte> data)
    {
        var c = 0xFFFFFFFFu;
        foreach (var b in data)
        {
            c ^= b;
            for (var k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
        }
        return c ^ 0xFFFFFFFFu;
    }

    /// <summary>A JPEG with JFIF, EXIF (orientation and GPS), XMP, IPTC, an ICC profile and a comment around a fixed scan.</summary>
    public static byte[] Jpeg(int width = 640, int height = 480, int orientation = 6, bool metadata = true)
    {
        var ms = new MemoryStream();
        ms.Write([0xFF, 0xD8]);
        ms.Write(Seg(0xE0, [.. "JFIF\0"u8.ToArray(), 1, 1, 0, 0, 1, 0, 1, 0, 0]));
        if (metadata)
        {
            ms.Write(Seg(0xE1, Exif(orientation)));
            ms.Write(Seg(0xE1, [.. "http://ns.adobe.com/xap/1.0/\0"u8.ToArray(), .. "<x:xmpmeta>Clinic camera 7</x:xmpmeta>"u8.ToArray()]));
            ms.Write(Seg(0xED, [.. "Photoshop 3.0\0"u8.ToArray(), .. "IPTC-BYLINE"u8.ToArray()]));
            ms.Write(Seg(0xFE, "Taken at home by the patient"u8.ToArray()));
        }
        ms.Write(Seg(0xE2, [.. "ICC_PROFILE\0"u8.ToArray(), 1, 1, 9, 9, 9, 9]));
        var sof = new byte[15];
        sof[0] = 8;
        BinaryPrimitives.WriteUInt16BigEndian(sof.AsSpan(1), (ushort)height);
        BinaryPrimitives.WriteUInt16BigEndian(sof.AsSpan(3), (ushort)width);
        sof[5] = 3;
        ms.Write(Seg(0xC0, sof));
        ms.Write(Seg(0xDA, [1, 1, 0, 0, 63, 0]));
        ms.Write(JpegScan);
        ms.Write([0xFF, 0xD9]);
        return ms.ToArray();
    }

    static byte[] PngChunk(string type, byte[] data)
    {
        var b = new byte[12 + data.Length];
        BinaryPrimitives.WriteUInt32BigEndian(b, (uint)data.Length);
        Encoding.ASCII.GetBytes(type).CopyTo(b, 4);
        data.CopyTo(b, 8);
        BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(8 + data.Length), Crc32(b.AsSpan(4, 4 + data.Length)));
        return b;
    }

    public static readonly byte[] PngIdat = [0x78, 0x9C, 0x63, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01];

    public static byte[] Png(int width = 300, int height = 200, bool metadata = true)
    {
        var ihdr = new byte[13];
        BinaryPrimitives.WriteUInt32BigEndian(ihdr, (uint)width);
        BinaryPrimitives.WriteUInt32BigEndian(ihdr.AsSpan(4), (uint)height);
        ihdr[8] = 8;
        var ms = new MemoryStream();
        ms.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        ms.Write(PngChunk("IHDR", ihdr));
        if (metadata)
        {
            ms.Write(PngChunk("tEXt", "Author\0Clinic camera 7"u8.ToArray()));
            ms.Write(PngChunk("eXIf", Exif(1)[6..]));
            ms.Write(PngChunk("tIME", [7, 234, 12, 14, 9, 30, 0]));
        }
        ms.Write(PngChunk("IDAT", PngIdat));
        ms.Write(PngChunk("IEND", []));
        return ms.ToArray();
    }

    static byte[] RiffChunk(string type, byte[] data)
    {
        var b = new byte[8 + data.Length + (data.Length & 1)];
        Encoding.ASCII.GetBytes(type).CopyTo(b, 0);
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(4), (uint)data.Length);
        data.CopyTo(b, 8);
        return b;
    }

    public static byte[] Webp(int width = 400, int height = 300, bool metadata = true)
    {
        var vp8x = new byte[10];
        vp8x[0] = metadata ? (byte)0x0C : (byte)0;
        void U24(int at, int v) { vp8x[at] = (byte)v; vp8x[at + 1] = (byte)(v >> 8); vp8x[at + 2] = (byte)(v >> 16); }
        U24(4, width - 1);
        U24(7, height - 1);
        var body = new List<byte>();
        body.AddRange(RiffChunk("VP8X", vp8x));
        body.AddRange(RiffChunk("VP8L", [0x2F, 0, 0, 0, 0, 1, 2, 3, 4]));
        if (metadata)
        {
            body.AddRange(RiffChunk("EXIF", Exif(1)[6..]));
            body.AddRange(RiffChunk("XMP ", "<x:xmpmeta>Clinic camera 7</x:xmpmeta>"u8.ToArray()));
        }
        var riff = new byte[12];
        "RIFF"u8.CopyTo(riff);
        BinaryPrimitives.WriteUInt32LittleEndian(riff.AsSpan(4), (uint)(4 + body.Count));
        "WEBP"u8.CopyTo(riff.AsSpan(8));
        return [.. riff, .. body];
    }

    public static byte[] Pdf(bool complete = true) =>
        Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n" + (complete ? "%%EOF\n" : ""));

    /// <summary>A DICOM Part 10 file with the given header fields and a small 16-bit image (pixel data last).</summary>
    public static byte[] Dicom(string? patientName = "Test^Patient", string? birthDate = "19920304", string syntax = "1.2.840.10008.1.2.1",
        int rows = 8, int cols = 10, string? spacing = "0.1\\0.1", bool imagerSpacing = false, bool sequence = false, bool pixels = true, string? photometric = "MONOCHROME2")
    {
        var explicitVr = syntax != "1.2.840.10008.1.2";
        var big = syntax == "1.2.840.10008.1.2.2";
        var ms = new MemoryStream();
        ms.Write(new byte[128]);
        ms.Write("DICM"u8);
        var meta = new MemoryStream();
        void MetaEl(ushort e, string vr, byte[] v) => WriteEl(meta, 0x0002, e, vr, v, explicitVr: true, big: false);
        MetaEl(0x0001, "OB", [0, 1]);
        MetaEl(0x0002, "UI", Ui("1.2.840.10008.5.1.4.1.1.1.3"));
        MetaEl(0x0003, "UI", Ui("2.25.123456789"));
        MetaEl(0x0010, "UI", Ui(syntax));
        var gl = new byte[4];
        BinaryPrimitives.WriteUInt32LittleEndian(gl, (uint)meta.Length);
        WriteEl(ms, 0x0002, 0x0000, "UL", gl, true, false);
        meta.Position = 0;
        meta.CopyTo(ms);

        void El(ushort g, ushort e, string vr, byte[] v) => WriteEl(ms, g, e, vr, v, explicitVr, big);
        byte[] S(string s) => Pad(Encoding.Latin1.GetBytes(s), (byte)' ');
        byte[] Us(int v) { var b = new byte[2]; if (big) BinaryPrimitives.WriteUInt16BigEndian(b, (ushort)v); else BinaryPrimitives.WriteUInt16LittleEndian(b, (ushort)v); return b; }
        El(0x0008, 0x0060, "CS", S("IO"));
        if (sequence)
        {
            // (0008,1032) sequence of undefined length with an item of undefined length that itself holds a nested sequence.
            WriteTag(ms, 0x0008, 0x1032, big);
            if (explicitVr) { ms.Write("SQ"u8); ms.Write([0, 0]); }
            ms.Write([0xFF, 0xFF, 0xFF, 0xFF]);
            WriteTag(ms, 0xFFFE, 0xE000, big); ms.Write([0xFF, 0xFF, 0xFF, 0xFF]);
            El(0x0008, 0x0100, "SH", S("DEMO"));
            WriteTag(ms, 0x0040, 0x0275, big);
            if (explicitVr) { ms.Write("SQ"u8); ms.Write([0, 0]); }
            ms.Write([0xFF, 0xFF, 0xFF, 0xFF]);
            WriteTag(ms, 0xFFFE, 0xE000, big); ms.Write(Len(4, big));
            ms.Write([1, 2, 3, 4]); // a defined-length item
            WriteTag(ms, 0xFFFE, 0xE0DD, big); ms.Write(Len(0, big));
            WriteTag(ms, 0xFFFE, 0xE00D, big); ms.Write(Len(0, big));
            WriteTag(ms, 0xFFFE, 0xE0DD, big); ms.Write(Len(0, big));
        }
        if (patientName is not null) El(0x0010, 0x0010, "PN", S(patientName));
        El(0x0010, 0x0020, "LO", S("TEST-1"));
        if (birthDate is not null) El(0x0010, 0x0030, "DA", S(birthDate));
        if (spacing is not null && imagerSpacing) El(0x0018, 0x1164, "DS", S(spacing));
        El(0x0028, 0x0002, "US", Us(1));
        if (photometric is not null) El(0x0028, 0x0004, "CS", S(photometric));
        El(0x0028, 0x0010, "US", Us(rows));
        El(0x0028, 0x0011, "US", Us(cols));
        if (spacing is not null && !imagerSpacing) El(0x0028, 0x0030, "DS", S(spacing));
        El(0x0028, 0x0100, "US", Us(16));
        El(0x0028, 0x0101, "US", Us(12));
        El(0x0028, 0x0103, "US", Us(0));
        El(0x0028, 0x1050, "DS", S("2048"));
        El(0x0028, 0x1051, "DS", S("4096"));
        if (pixels)
        {
            var data = new byte[rows * cols * 2];
            for (var i = 0; i < rows * cols; i++)
                if (big) BinaryPrimitives.WriteUInt16BigEndian(data.AsSpan(i * 2), (ushort)(i * 37 % 4096));
                else BinaryPrimitives.WriteUInt16LittleEndian(data.AsSpan(i * 2), (ushort)(i * 37 % 4096));
            El(0x7FE0, 0x0010, "OW", data);
        }
        return ms.ToArray();
    }

    static byte[] Ui(string s) => Pad(Encoding.ASCII.GetBytes(s), 0);
    static byte[] Pad(byte[] b, byte with) => b.Length % 2 == 0 ? b : [.. b, with];
    static byte[] Len(uint v, bool big) { var b = new byte[4]; if (big) BinaryPrimitives.WriteUInt32BigEndian(b, v); else BinaryPrimitives.WriteUInt32LittleEndian(b, v); return b; }

    static void WriteTag(Stream s, ushort g, ushort e, bool big)
    {
        var b = new byte[4];
        if (big) { BinaryPrimitives.WriteUInt16BigEndian(b, g); BinaryPrimitives.WriteUInt16BigEndian(b.AsSpan(2), e); }
        else { BinaryPrimitives.WriteUInt16LittleEndian(b, g); BinaryPrimitives.WriteUInt16LittleEndian(b.AsSpan(2), e); }
        s.Write(b);
    }

    static void WriteEl(Stream s, ushort g, ushort e, string vr, byte[] v, bool explicitVr, bool big)
    {
        WriteTag(s, g, e, big);
        if (!explicitVr) s.Write(Len((uint)v.Length, big));
        else
        {
            s.Write(Encoding.ASCII.GetBytes(vr));
            if (vr is "OB" or "OW" or "SQ" or "UN" or "UT")
            {
                s.Write([0, 0]);
                s.Write(Len((uint)v.Length, big));
            }
            else
            {
                var l = new byte[2];
                if (big) BinaryPrimitives.WriteUInt16BigEndian(l, (ushort)v.Length); else BinaryPrimitives.WriteUInt16LittleEndian(l, (ushort)v.Length);
                s.Write(l);
            }
        }
        s.Write(v);
    }

    public static bool Contains(byte[] haystack, string needle) => haystack.AsSpan().IndexOf(Encoding.ASCII.GetBytes(needle)) >= 0;
}

/// <summary>File recognition, metadata removal, DICOM header reading and the patient check (no database).</summary>
public sealed class ImagingFormatTests
{
    static ImageFileInfo? Inspect(byte[] bytes, out string? error) => Imaging.Inspect(new MemoryStream(bytes), out error);

    [Fact]
    public void Files_are_recognised_by_their_bytes_with_their_size()
    {
        Assert.Equal(("jpeg", "image/jpeg", 640, 480), Info(TestImages.Jpeg()));
        Assert.Equal(("png", "image/png", 300, 200), Info(TestImages.Png()));
        Assert.Equal(("webp", "image/webp", 400, 300), Info(TestImages.Webp()));
        var pdf = Inspect(TestImages.Pdf(), out _)!;
        Assert.Equal(("pdf", "application/pdf"), (pdf.Format, pdf.MediaType));
        var dcm = Inspect(TestImages.Dicom(), out _)!;
        Assert.Equal(("dicom", "application/dicom", 10, 8), (dcm.Format, dcm.MediaType, dcm.Width!.Value, dcm.Height!.Value));

        static (string, string, int, int) Info(byte[] b)
        {
            var i = Imaging.Inspect(new MemoryStream(b), out var e) ?? throw new Xunit.Sdk.XunitException(e);
            return (i.Format, i.MediaType, i.Width!.Value, i.Height!.Value);
        }
    }

    [Theory]
    [InlineData("tiff", "Choose a JPEG, PNG, WebP, PDF or DICOM file")]
    [InlineData("gif", "Choose a JPEG, PNG, WebP, PDF or DICOM file")]
    [InlineData("empty", "The file is empty")]
    [InlineData("pdf-cut", "The PDF file is incomplete")]
    [InlineData("jpeg-cut", "ends too early")]
    [InlineData("png-size", "image size in the file is not valid")]
    [InlineData("dicom-no-pixels", "no image data")]
    [InlineData("dicom-deflate", "deflate-compressed")]
    [InlineData("dicom-no-size", "does not give the image size")]
    public void Unacceptable_files_are_refused_with_a_reason(string kind, string message)
    {
        byte[] bytes = kind switch
        {
            "tiff" => [0x49, 0x49, 0x2A, 0x00, 8, 0, 0, 0, 0, 0],
            "gif" => "GIF89a\x01\x00\x01\x00"u8.ToArray(),
            "empty" => [],
            "pdf-cut" => TestImages.Pdf(complete: false),
            "jpeg-cut" => TestImages.Jpeg()[..30],
            "png-size" => TestImages.Png(width: 0),
            "dicom-no-pixels" => TestImages.Dicom(pixels: false),
            "dicom-deflate" => TestImages.Dicom(syntax: "1.2.840.10008.1.2.1.99"),
            "dicom-no-size" => TestImages.Dicom(rows: 0),
            _ => throw new ArgumentException(kind),
        };
        Assert.Null(Inspect(bytes, out var error));
        Assert.Contains(message, error);
    }

    [Fact]
    public void Jpeg_metadata_is_removed_without_touching_the_image_data()
    {
        var input = TestImages.Jpeg(orientation: 6);
        Assert.True(TestImages.Contains(input, "GPS-LATITUDE"));
        var output = new MemoryStream();
        var (removed, orientation) = Imaging.StripJpegMetadata(new MemoryStream(input), output);
        var clean = output.ToArray();
        Assert.True(removed);
        Assert.Equal(6, orientation); // kept so the photo still shows upright
        foreach (var gone in new[] { "Exif", "GPS-LATITUDE", "xmpmeta", "IPTC-BYLINE", "Taken at home" })
            Assert.False(TestImages.Contains(clean, gone), gone);
        foreach (var kept in new[] { "JFIF", "ICC_PROFILE" })
            Assert.True(TestImages.Contains(clean, kept), kept);
        // The compressed image data and the end marker are copied byte for byte.
        Assert.True(clean.AsSpan().EndsWith(TestImages.JpegTail));
        Assert.Equal(("jpeg", 640, 480), (Inspect(clean, out _)!.Format, Inspect(clean, out _)!.Width!.Value, Inspect(clean, out _)!.Height!.Value));

        // A file without metadata comes out identical.
        var plain = TestImages.Jpeg(metadata: false);
        var copy = new MemoryStream();
        Assert.Equal((false, 1), Imaging.StripJpegMetadata(new MemoryStream(plain), copy));
        Assert.Equal(plain, copy.ToArray());
    }

    [Fact]
    public void Png_and_webp_metadata_is_removed_and_the_files_stay_valid()
    {
        var png = new MemoryStream();
        Assert.True(Imaging.StripPngMetadata(new MemoryStream(TestImages.Png()), png));
        Assert.Equal(TestImages.Png(metadata: false), png.ToArray());

        var webp = new MemoryStream();
        Assert.True(Imaging.StripWebpMetadata(new MemoryStream(TestImages.Webp()), webp));
        var clean = webp.ToArray();
        Assert.False(TestImages.Contains(clean, "EXIF"));
        Assert.False(TestImages.Contains(clean, "xmpmeta"));
        Assert.Equal((uint)(clean.Length - 8), BinaryPrimitives.ReadUInt32LittleEndian(clean.AsSpan(4))); // RIFF size fixed
        Assert.Equal(0, clean[20] & 0x0C); // VP8X no longer announces EXIF / XMP
        var info = Inspect(clean, out _)!;
        Assert.Equal(("webp", 400, 300), (info.Format, info.Width!.Value, info.Height!.Value));
    }

    [Theory]
    [InlineData("1.2.840.10008.1.2.1", "Explicit VR little endian")]
    [InlineData("1.2.840.10008.1.2", "Implicit VR little endian")]
    [InlineData("1.2.840.10008.1.2.2", "Explicit VR big endian")]
    public void Dicom_headers_are_read_in_each_encoding_past_nested_sequences(string syntax, string name)
    {
        var d = DicomHeader.Read(new MemoryStream(TestImages.Dicom("Hassan^Maya", "19970614", syntax, rows: 12, cols: 20, spacing: "0.04\\0.05", sequence: true)));
        Assert.Equal(name, Imaging.SyntaxName(d.TransferSyntax));
        Assert.Equal(("Hassan^Maya", "19970614", "IO", 12, 20), (d.PatientName, d.PatientBirthDate, d.Modality, d.Rows, d.Columns));
        Assert.Equal((16, 12, 1, "MONOCHROME2"), (d.BitsAllocated, d.BitsStored, d.SamplesPerPixel, d.Photometric));
        Assert.Equal((0.04, 0.05), (d.SpacingRow, d.SpacingCol));
        Assert.Equal((2048d, 4096d), (d.WindowCenter, d.WindowWidth));
        Assert.True(d.Viewable);
    }

    [Fact]
    public void Dicom_spacing_falls_back_to_the_imager_and_compressed_syntaxes_are_kept_but_not_viewable()
    {
        var d = DicomHeader.Read(new MemoryStream(TestImages.Dicom(spacing: "0.02", imagerSpacing: true)));
        Assert.Equal((0.02, 0.02), (d.SpacingRow, d.SpacingCol));
        var j2k = DicomHeader.Read(new MemoryStream(TestImages.Dicom(syntax: "1.2.840.10008.1.2.4.90")));
        Assert.False(j2k.Viewable);
        Assert.Equal("JPEG 2000", Imaging.SyntaxName(j2k.TransferSyntax));
        Assert.Null(DicomHeader.Read(new MemoryStream(TestImages.Dicom(spacing: "abc"))).SpacingRow);
        Assert.False(DicomHeader.Read(new MemoryStream(TestImages.Dicom(photometric: "PALETTE COLOR"))).Viewable);
    }

    [Theory]
    [InlineData("Hassan^Maya", "19970614", "match")]
    [InlineData("HASSAN^MAYA^^^", "19970614", "match")]
    [InlineData("hassan^maya", null, "match")]
    [InlineData("Hassan^Máya", "19970614", "match")] // accents ignored
    [InlineData("Maya", "19970614", "mismatch")] // one name part is not enough
    [InlineData("Hassan^Mona", "19970614", "mismatch")]
    [InlineData("Hassan^Maya", "19970615", "mismatch")] // same name, different birth date
    [InlineData("", "19970614", "absent")]
    [InlineData(null, null, "absent")]
    public void Dicom_patient_is_checked_against_the_record(string? name, string? birth, string expected)
    {
        var d = DicomHeader.Read(new MemoryStream(TestImages.Dicom(name, birth)));
        Assert.Equal(expected, Imaging.CheckPatient(d, "Maya Hassan", new DateOnly(1997, 6, 14)));
    }

    [Fact]
    public void Dicom_names_are_shown_readably()
    {
        Assert.Equal("Maya Hassan", Imaging.ReadableDicomName("Hassan^Maya"));
        Assert.Equal("Maya Noor Hassan", Imaging.ReadableDicomName("Hassan^Maya^Noor^Dr^=Ideographic"));
        Assert.Equal("", Imaging.ReadableDicomName(null));
    }

    [Fact]
    public void Thumbnails_must_be_small_images()
    {
        Assert.Null(Imaging.CheckThumbnail(new MemoryStream(TestImages.Png(320, 240, metadata: false))));
        Assert.Contains("too large", Imaging.CheckThumbnail(new MemoryStream(TestImages.Png(1200, 900, metadata: false))));
        Assert.Contains("JPEG, PNG or WebP", Imaging.CheckThumbnail(new MemoryStream(TestImages.Pdf())));
    }
}

/// <summary>The encrypted file vault: round trip, and every way stored content could be altered is detected.</summary>
[Collection("db")]
public sealed class FileVaultTests(ClinicApiFactory f)
{
    static byte[] Random(int n) => RandomNumberGenerator.GetBytes(n);

    [Fact]
    public async Task Files_round_trip_encrypted_in_one_mebibyte_chunks()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var vault = scope.ServiceProvider.GetRequiredService<FileVault>();
        var content = Random(FileVault.ChunkSize * 2 + 12345);
        var stored = await vault.StoreAsync(db, new MemoryStream(content), DateTimeOffset.UtcNow);
        Assert.Equal((3, content.LongLength, "test-1"), (stored.ChunkCount, stored.Length, stored.KeyId));
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(content)), stored.Sha256);
        Assert.Equal(content, await vault.ReadAllAsync(db, stored.Id));

        // What the database holds is ciphertext: no plaintext run survives, and each chunk carries a 16-byte tag.
        var chunks = await db.StoredFileChunks.AsNoTracking().Where(c => c.FileId == stored.Id).OrderBy(c => c.Index).ToListAsync();
        Assert.Equal([FileVault.ChunkSize + 16, FileVault.ChunkSize + 16, 12345 + 16], chunks.Select(c => c.Data.Length));
        Assert.True(chunks[0].Data.AsSpan().IndexOf(content.AsSpan(1000, 32)) < 0);

        // An empty file is one empty chunk.
        var empty = await vault.StoreAsync(db, new MemoryStream(), DateTimeOffset.UtcNow);
        Assert.Empty(await vault.ReadAllAsync(db, empty.Id));
    }

    [Fact]
    public async Task Altered_swapped_or_truncated_content_and_a_wrong_key_are_detected()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var vault = scope.ServiceProvider.GetRequiredService<FileVault>();
        var now = DateTimeOffset.UtcNow;

        // The rows are append-only, so each attack is staged as a new file built from prepared rows.
        async Task<Guid> Insert(StoredFile file, IEnumerable<StoredFileChunk> chunks)
        {
            db.StoredFiles.Add(file);
            db.StoredFileChunks.AddRange(chunks);
            await db.SaveChangesAsync();
            db.ChangeTracker.Clear();
            return file.Id;
        }

        var (a, aChunks) = vault.Prepare(Random(FileVault.ChunkSize + 500), now);
        var (b, bChunks) = vault.Prepare(Random(FileVault.ChunkSize + 500), now);

        // One flipped bit.
        aChunks[1].Data[3] ^= 0x01;
        var flipped = await Insert(a, aChunks);
        var e1 = await Assert.ThrowsAsync<VaultIntegrityException>(() => vault.ReadAllAsync(db, flipped));
        Assert.Contains("part 2 failed its integrity check", e1.Message);

        // A chunk taken from another file (same index, same key).
        var (c, cChunks) = vault.Prepare(Random(FileVault.ChunkSize + 500), now);
        cChunks[0].Data = bChunks[0].Data;
        await Assert.ThrowsAsync<VaultIntegrityException>(async () => await vault.ReadAllAsync(db, await Insert(c, cChunks)));

        // Chunks reordered.
        var (d, dChunks) = vault.Prepare(Random(FileVault.ChunkSize * 2 + 1), now);
        (dChunks[0].Data, dChunks[1].Data) = (dChunks[1].Data, dChunks[0].Data);
        await Assert.ThrowsAsync<VaultIntegrityException>(async () => await vault.ReadAllAsync(db, await Insert(d, dChunks)));

        // Cut off after the first chunk: the row claims one chunk, but chunk 0 was sealed as "not last".
        var (t, tChunks) = vault.Prepare(Random(FileVault.ChunkSize + 500), now);
        t.ChunkCount = 1;
        t.Length = FileVault.ChunkSize;
        await Assert.ThrowsAsync<VaultIntegrityException>(async () => await vault.ReadAllAsync(db, await Insert(t, tChunks.Take(1))));

        // A missing chunk.
        var (m, mChunks) = vault.Prepare(Random(FileVault.ChunkSize + 500), now);
        var e2 = await Assert.ThrowsAsync<VaultIntegrityException>(async () => await vault.ReadAllAsync(db, await Insert(m, mChunks.Take(1))));
        Assert.Contains("missing part 2 of 2", e2.Message);

        // Another master key (a database copy without the right key reveals nothing), and an unknown key id.
        var good = await Insert(b, bChunks);
        var other = new FileVault(new FileVaultOptions { CurrentKey = "test-1", Keys = { ["test-1"] = Convert.ToBase64String(Random(32)) } });
        var e3 = await Assert.ThrowsAsync<VaultIntegrityException>(() => other.ReadAllAsync(db, good));
        Assert.Contains("does not open", e3.Message);
        var rotated = new FileVault(new FileVaultOptions { CurrentKey = "k2", Keys = { ["k2"] = Convert.ToBase64String(Random(32)) } });
        Assert.Contains("not configured", (await Assert.ThrowsAsync<VaultIntegrityException>(() => rotated.ReadAllAsync(db, good))).Message);

        // Rotation: a vault that knows both keys writes with the new one and still reads the old.
        var both = new FileVault(new FileVaultOptions { CurrentKey = "k2", Keys = { ["test-1"] = ClinicApiFactory.TestVaultKey, ["k2"] = Convert.ToBase64String(Random(32)) } });
        Assert.Equal(await vault.ReadAllAsync(db, good), await both.ReadAllAsync(db, good));
        var fresh = await both.StoreAsync(db, new MemoryStream([1, 2, 3]), now);
        Assert.Equal("k2", fresh.KeyId);
    }

    [Fact]
    public async Task Stored_rows_can_never_be_changed_or_deleted()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var vault = scope.ServiceProvider.GetRequiredService<FileVault>();
        var stored = await vault.StoreAsync(db, new MemoryStream(Random(100)), DateTimeOffset.UtcNow);
        foreach (var sql in new[]
        {
            """UPDATE clinic."StoredFileChunks" SET "Data" = '\x00' WHERE "FileId" = {0}""",
            """DELETE FROM clinic."StoredFileChunks" WHERE "FileId" = {0}""",
            """UPDATE clinic."StoredFiles" SET "KeyId" = 'x' WHERE "Id" = {0}""",
            """DELETE FROM clinic."StoredFiles" WHERE "Id" = {0}""",
        })
        {
            var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(sql, stored.Id));
            Assert.Contains("immutable", ex.Message);
        }
    }

    [Fact]
    public void Keys_must_be_well_formed()
    {
        Assert.Contains("32 bytes", Assert.Throws<InvalidOperationException>(() => new FileVault(new FileVaultOptions { CurrentKey = "a", Keys = { ["a"] = Convert.ToBase64String(new byte[16]) } })).Message);
        Assert.Contains("not valid base64", Assert.Throws<InvalidOperationException>(() => new FileVault(new FileVaultOptions { CurrentKey = "a", Keys = { ["a"] = "%%%" } })).Message);
        Assert.Contains("not one of the configured", Assert.Throws<InvalidOperationException>(() => new FileVault(new FileVaultOptions { CurrentKey = "b", Keys = { ["a"] = ClinicApiFactory.TestVaultKey } })).Message);
        Assert.False(new FileVault(new FileVaultOptions()).Configured);

        // A blank slot (the unused half of a rotation pair) is ignored, but the current key must still be real.
        var withSpare = new FileVault(new FileVaultOptions { CurrentKey = "k1", Keys = { ["k1"] = ClinicApiFactory.TestVaultKey, ["k2"] = "" } });
        Assert.True(withSpare.Configured);
        Assert.Equal("k1", withSpare.CurrentKeyId);
        Assert.Contains("not one of the configured", Assert.Throws<InvalidOperationException>(() => new FileVault(new FileVaultOptions { CurrentKey = "k2", Keys = { ["k1"] = ClinicApiFactory.TestVaultKey, ["k2"] = " " } })).Message);
        Assert.False(new FileVault(new FileVaultOptions { CurrentKey = "k1", Keys = { ["k1"] = "" } }).Configured);
    }
}

[Collection("db")]
public sealed class ImageTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    static MultipartFormDataContent Form(byte[] file, string name, string kind = "intraoral-photo", string? takenOn = "2026-11-21", string? teeth = null,
        string? note = null, Guid? visitId = null, byte[]? thumbnail = null, string? mismatchReason = null)
    {
        var form = new MultipartFormDataContent();
        var content = new ByteArrayContent(file);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(content, "file", name);
        form.Add(new StringContent(kind), "kind");
        if (takenOn is not null) form.Add(new StringContent(takenOn), "takenOn");
        if (teeth is not null) form.Add(new StringContent(teeth), "teeth");
        if (note is not null) form.Add(new StringContent(note), "note");
        if (visitId is not null) form.Add(new StringContent(visitId.ToString()!), "visitId");
        if (mismatchReason is not null) form.Add(new StringContent(mismatchReason), "mismatchReason");
        if (thumbnail is not null)
        {
            var t = new ByteArrayContent(thumbnail);
            t.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            form.Add(t, "thumbnail", "thumb.png");
        }
        return form;
    }

    async Task<(Guid Id, string Name)> PatientWithLayla()
    {
        var patient = await flow.NewPatient("Image");
        await flow.Book(patient, Flow.LaylaName, 1);
        var doctor = await f.Doctor();
        var name = (await doctor.Json($"/api/doctor/patients/{patient}/images")).GetProperty("patient").Str("fullName");
        return (patient, name);
    }

    static string DicomName(string recordName)
    {
        var parts = recordName.Split(' ');
        return $"{parts[1]}^{parts[0]}"; // family^given, as an X-ray unit writes it
    }

    [Fact]
    public async Task A_photo_is_stored_without_its_location_and_streamed_back_with_its_preview()
    {
        var (patient, _) = await PatientWithLayla();
        var doctor = await f.Doctor();
        var photo = TestImages.Jpeg(orientation: 6);
        var thumb = TestImages.Png(320, 240, metadata: true);
        var res = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images",
            Form(photo, @"C:\Users\camera\IMG_2041.JPG", teeth: "21, 11", note: "Shade before whitening.", thumbnail: thumb));
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var image = await Api.Body(res);
        Assert.Equal(("intraoral-photo", "Intra-oral photo", "IMG_2041.JPG", "jpeg", "image/jpeg"),
            (image.Str("kind"), image.Str("kindLabel"), image.Str("fileName"), image.Str("format"), image.Str("mediaType")));
        Assert.Equal([11, 21], image.GetProperty("teeth").Items().Select(t => t.GetInt32()));
        Assert.Equal((640, 480, 6), (image.GetProperty("width").GetInt32(), image.GetProperty("height").GetInt32(), image.GetProperty("orientation").GetInt32()));
        Assert.True(image.GetProperty("metadataRemoved").GetBoolean());
        Assert.True(image.GetProperty("viewable").GetBoolean());
        Assert.True(image.GetProperty("hasThumb").GetBoolean());
        Assert.False(image.GetProperty("radiograph").GetBoolean());
        Assert.Equal(JsonValueKind.Null, image.GetProperty("dicom").ValueKind);

        var file = await doctor.Get($"/api/doctor/images/{image.Id()}/file");
        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        var served = await file.Content.ReadAsByteArrayAsync();
        Assert.False(TestImages.Contains(served, "GPS-LATITUDE"));
        Assert.False(TestImages.Contains(served, "Taken at home"));
        Assert.True(served.AsSpan().EndsWith(TestImages.JpegTail));
        Assert.Equal(served.LongLength, image.GetProperty("sizeBytes").GetInt64());
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(served)), image.Str("sha256"));
        Assert.Equal(("no-store", "image/jpeg", "nosniff"), (file.Headers.CacheControl?.ToString(), file.Content.Headers.ContentType?.MediaType, string.Join("", file.Headers.GetValues("X-Content-Type-Options"))));
        var download = await doctor.Get($"/api/doctor/images/{image.Id()}/file?download=1");
        Assert.Equal(("attachment", "IMG_2041.JPG"), (download.Content.Headers.ContentDisposition?.DispositionType, download.Content.Headers.ContentDisposition?.FileNameStar));

        var preview = await doctor.Get($"/api/doctor/images/{image.Id()}/thumb");
        Assert.Equal("image/png", preview.Content.Headers.ContentType?.MediaType);
        Assert.Equal(TestImages.Png(320, 240, metadata: false), await preview.Content.ReadAsByteArrayAsync()); // its metadata removed too

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var row = await db.Images.AsNoTracking().SingleAsync(x => x.Id == image.Id());
        var cipher = await db.StoredFileChunks.AsNoTracking().Where(c => c.FileId == row.FileId).Select(c => c.Data).SingleAsync();
        Assert.True(cipher.AsSpan().IndexOf(TestImages.JpegScan) < 0, "stored encrypted");
        foreach (var action in new[] { "ImageUploaded", "PatientImagesViewed", "ImageViewed", "ImageDownloaded" })
            Assert.True(await db.Audit.AnyAsync(a => a.Action == action && (a.EntityId == image.Id().ToString() || a.EntityId == patient.ToString())), action);
        Assert.DoesNotContain(await db.Audit.Where(a => a.Action == "ImageUploaded").Select(a => a.Detail).ToListAsync(), d => d != null && d.Contains("whitening"));
    }

    [Fact]
    public async Task A_dicom_radiograph_is_checked_against_the_patient_on_screen()
    {
        var (patient, name) = await PatientWithLayla();
        var doctor = await f.Doctor();
        var matching = TestImages.Dicom(DicomName(name), "19920304", spacing: "0.04\\0.04");
        var res = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(matching, "pa.dcm", kind: "periapical", teeth: "36"));
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var image = await Api.Body(res);
        Assert.Equal(("dicom", "application/dicom", "match"), (image.Str("format"), image.Str("mediaType"), image.Str("patientCheck")));
        Assert.True(image.GetProperty("radiograph").GetBoolean());
        var dicom = image.GetProperty("dicom");
        Assert.Equal(("IO", "Explicit VR little endian", "MONOCHROME2"), (dicom.Str("modality"), dicom.Str("syntaxName"), dicom.Str("photometric")));
        Assert.Equal([0.04, 0.04], dicom.GetProperty("pixelSpacing").Items().Select(v => v.GetDouble()));
        Assert.False(image.GetProperty("metadataRemoved").GetBoolean()); // a DICOM file is kept exactly as the unit wrote it
        Assert.Equal(matching, await (await doctor.Get($"/api/doctor/images/{image.Id()}/file")).Content.ReadAsByteArrayAsync());

        // An anonymised file (no name) is accepted and marked.
        var anon = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Dicom(null, null, rows: 9), "anon.dcm", kind: "bitewing")));
        Assert.Equal("absent", anon.Str("patientCheck"));

        // Another patient's file is stopped, with both identities shown so the doctor can see the mix-up.
        var wrong = TestImages.Dicom("Someone^Else", "19800101", rows: 10);
        var stop = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(wrong, "other.dcm", kind: "panoramic"));
        Assert.Equal(HttpStatusCode.Conflict, stop.StatusCode);
        var problem = await Api.Body(stop);
        Assert.Equal(("patient-mismatch", "Else Someone", "1980-01-01", name, "1992-03-04"),
            (problem.Str("code"), problem.Str("fileName"), problem.Str("fileBirthDate"), problem.Str("recordName"), problem.Str("recordBirthDate")));
        var tooShort = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(wrong, "other.dcm", kind: "panoramic", mismatchReason: "typo"));
        Assert.Equal(HttpStatusCode.BadRequest, tooShort.StatusCode);
        Assert.Contains("Explain why", (await Api.Body(tooShort)).GetProperty("errors").GetProperty("mismatchReason")[0].GetString());
        var confirmed = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images",
            Form(wrong, "other.dcm", kind: "panoramic", mismatchReason: "Name was typed wrongly on the X-ray unit")));
        Assert.Equal(("confirmed", "Name was typed wrongly on the X-ray unit"), (confirmed.Str("patientCheck"), confirmed.Str("mismatchReason")));

        var timeline = await doctor.Json($"/api/doctor/patients/{patient}/timeline");
        var entry = timeline.GetProperty("events").Items().Single(e => e.Str("id") == $"image-{confirmed.Id()}");
        Assert.Equal(("Image added: Panoramic X-ray", "warning"), (entry.Str("title"), entry.Str("tone")));
        Assert.Contains("different patient", entry.GetProperty("items")[0].GetString());
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        Assert.Equal("dicom panoramic patient-mismatch-confirmed", await db.Audit.Where(a => a.EntityId == confirmed.Id().ToString() && a.Action == "ImageUploaded").Select(a => a.Detail).SingleAsync());
    }

    [Fact]
    public async Task Upload_validation_explains_each_problem()
    {
        var (patient, _) = await PatientWithLayla();
        var (other, _) = await PatientWithLayla();
        var doctor = await f.Doctor();
        var otherVisit = await flow.Visit(doctor, await flow.Book(other, Flow.LaylaName, 2), Flow.Draft(), sign: false);
        var cases = new (MultipartFormDataContent Form, string Field, string Message)[]
        {
            (Form(TestImages.Jpeg(), "a.jpg", kind: "selfie"), "kind", "Choose what the image is"),
            (Form(TestImages.Jpeg(), "a.jpg", takenOn: "2099-01-01"), "takenOn", "cannot be in the future"),
            (Form(TestImages.Jpeg(), "a.jpg", takenOn: "1980-01-01"), "takenOn", "before the patient's date of birth"),
            (Form(TestImages.Jpeg(), "a.jpg", takenOn: null), "takenOn", "Enter the date"),
            (Form(TestImages.Jpeg(), "a.jpg", teeth: "16, 19"), "teeth", "Not an FDI tooth number: 19"),
            (Form(TestImages.Jpeg(), "a.jpg", teeth: "16;17"), "teeth", "FDI numbers"),
            (Form(TestImages.Jpeg(), "a.jpg", note: new string('n', 501)), "note", "under 500"),
            (Form(TestImages.Jpeg(), "a.jpg", visitId: otherVisit), "visitId", "does not belong to this patient"),
            (Form([0x49, 0x49, 0x2A, 0x00, 8, 0, 0, 0], "scan.tif"), "file", "TIFF and other formats"),
            (Form(TestImages.Pdf(), "referral.pdf", kind: "periapical"), "kind", "A PDF is filed as a document"),
            (Form(TestImages.Jpeg(), "a.jpg", thumbnail: TestImages.Png(1000, 800)), "thumbnail", "too large"),
        };
        foreach (var (form, field, message) in cases)
        {
            var res = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", form);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Contains(message, (await Api.Body(res)).GetProperty("errors").GetProperty(field)[0].GetString());
        }
        Assert.Equal(0, (await doctor.Json($"/api/doctor/patients/{patient}/images")).GetProperty("images").GetArrayLength());

        // PNG, WebP and PDF are accepted too; the same file twice is caught.
        Assert.Equal(HttpStatusCode.Created, (await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Png(), "smile.png", kind: "extraoral-photo"))).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Webp(), "shade.webp"))).StatusCode);
        var pdf = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Pdf(), "referral.pdf", kind: "document")));
        Assert.False(pdf.GetProperty("viewable").GetBoolean());
        var again = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Pdf(), "referral-copy.pdf", kind: "document"));
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        var dup = await Api.Body(again);
        Assert.Equal(("duplicate", pdf.Id()), (dup.Str("code"), dup.Id("existingId")));
        Assert.Contains("already in the record", dup.Str("detail"));
        // Photos are compared after their metadata is removed: the same picture from another export is the same file.
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Png(metadata: false), "smile-2.png", kind: "extraoral-photo"))).StatusCode);
        Assert.Equal(3, (await doctor.Json($"/api/doctor/patients/{patient}/images")).GetProperty("images").GetArrayLength());
    }

    [Fact]
    public async Task Images_need_clinical_access_and_the_doctor_role()
    {
        var (patient, _) = await PatientWithLayla();
        var doctor = await f.Doctor();
        var created = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Jpeg(), "a.jpg", thumbnail: TestImages.Png(100, 80, false))));
        var omar = await f.Staff(Demo.Omar); // no care relationship with this patient
        foreach (var url in new[] { $"/api/doctor/patients/{patient}/images", $"/api/doctor/images/{created.Id()}", $"/api/doctor/images/{created.Id()}/file", $"/api/doctor/images/{created.Id()}/thumb" })
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get(url)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get(url)).StatusCode);
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Png(), "a.png"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Put($"/api/doctor/images/{created.Id()}", new { kind = "other", teeth = Array.Empty<int>(), takenOn = "2026-11-21", version = created.GetProperty("version").GetUInt32() })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Post($"/api/doctor/images/{created.Id()}/remove", new { reason = "Not mine to remove" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await doctor.Get($"/api/doctor/patients/{Guid.NewGuid()}/images")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await doctor.Get($"/api/doctor/images/{Guid.NewGuid()}/file")).StatusCode);
        // Without the CSRF header an upload is refused before anything is read.
        Assert.Equal(HttpStatusCode.Forbidden, (await f.CreateClient().PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Png(), "a.png"))).StatusCode);
    }

    [Fact]
    public async Task The_classification_is_corrected_with_history_while_the_file_never_changes()
    {
        var (patient, _) = await PatientWithLayla();
        var doctor = await f.Doctor();
        var visit = await flow.Visit(doctor, await flow.Book(patient, Flow.LaylaName, 2), Flow.Draft(), sign: false);
        var image = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images",
            Form(TestImages.Dicom(null, null), "x.dcm", kind: "bitewing", teeth: "16", note: "First note")));
        var id = image.Id();
        var version = image.GetProperty("version").GetUInt32();

        var ok = await doctor.Put($"/api/doctor/images/{id}", new { kind = "periapical", teeth = new[] { 17, 16, 15 }, takenOn = "2026-11-20", visitId = visit, note = "Corrected note", version });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var newVersion = (await Api.Body(ok)).GetProperty("version").GetUInt32();
        Assert.NotEqual(version, newVersion);
        // The same request again changes nothing and records nothing.
        Assert.False((await Api.Body(await doctor.Put($"/api/doctor/images/{id}", new { kind = "periapical", teeth = new[] { 15, 16, 17 }, takenOn = "2026-11-20", visitId = visit, note = "Corrected note", version = newVersion }))).GetProperty("changed").GetBoolean());
        // A stale version is refused.
        var stale = await doctor.Put($"/api/doctor/images/{id}", new { kind = "occlusal", teeth = Array.Empty<int>(), takenOn = "2026-11-20", version });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Put($"/api/doctor/images/{id}", new { kind = "periapical", teeth = new[] { 99 }, takenOn = "2026-11-20", version = newVersion })).StatusCode);

        var detail = await doctor.Json($"/api/doctor/images/{id}");
        Assert.Equal(("periapical", "2026-11-20", visit), (detail.GetProperty("image").Str("kind"), detail.GetProperty("image").Str("takenOn"), detail.GetProperty("image").Id("visitId")));
        Assert.Equal(1, detail.GetProperty("image").GetProperty("corrections").GetInt32());
        var correction = Assert.Single(detail.GetProperty("corrections").Items());
        Assert.Equal(Flow.LaylaName, correction.Str("changedBy"));
        Assert.Equal(["Kind: Bitewing X-ray → Periapical X-ray", "Teeth: 16 → 15, 16, 17", "Date taken: 2026-11-21 → 2026-11-20", "Linked to a different visit", "Note changed"],
            correction.GetProperty("changes").Items().Select(c => c.GetString()));

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        foreach (var sql in new[]
        {
            """UPDATE clinic."Images" SET "FileName" = 'other.dcm' WHERE "Id" = {0}""",
            """UPDATE clinic."Images" SET "PatientCheck" = 'match' WHERE "Id" = {0}""",
            """UPDATE clinic."Images" SET "RemovedAt" = now() WHERE "Id" = {0}""",
            """DELETE FROM clinic."Images" WHERE "Id" = {0}""",
            """UPDATE clinic."ImageCorrections" SET "After" = '{{}}' WHERE "ImageId" = {0}""",
        })
        {
            var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(sql, id));
            Assert.Contains("immutable", ex.Message);
        }
        Assert.True(await db.Audit.AnyAsync(a => a.Action == "ImageCorrected" && a.EntityId == id.ToString()));
    }

    [Fact]
    public async Task An_image_is_removed_from_view_with_a_reason_and_stays_in_the_timeline()
    {
        var (patient, _) = await PatientWithLayla();
        var doctor = await f.Doctor();
        var image = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Jpeg(), "wrong.jpg", teeth: "11")));
        var id = image.Id();
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post($"/api/doctor/images/{id}/remove", new { reason = "no" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await doctor.Post($"/api/doctor/images/{id}/remove", new { reason = "Photo of another patient" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post($"/api/doctor/images/{id}/remove", new { reason = "Photo of another patient" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Put($"/api/doctor/images/{id}", new { kind = "other", teeth = Array.Empty<int>(), takenOn = "2026-11-21", version = image.GetProperty("version").GetUInt32() })).StatusCode);
        var list = await doctor.Json($"/api/doctor/patients/{patient}/images");
        Assert.Equal((0, 1), (list.GetProperty("images").GetArrayLength(), list.GetProperty("removed").GetInt32()));
        Assert.Equal(HttpStatusCode.NotFound, (await doctor.Get($"/api/doctor/images/{id}/file")).StatusCode);

        var imaging = (await doctor.Json($"/api/doctor/patients/{patient}/timeline")).GetProperty("events").Items().Where(e => e.Str("type") == "imaging").ToList();
        Assert.Equal("Taken Nov 21, 2026 · teeth 11", imaging.Single(e => e.Str("id") == $"imagex-{id}").Str("detail"));
        var removal = imaging.Single(e => e.Str("id") == $"imager-{id}");
        Assert.Equal(("Image removed: Intra-oral photo", "Reason: Photo of another patient", "warning"), (removal.Str("title"), removal.Str("detail"), removal.Str("tone")));

        // The removal cannot be undone and the file is kept for the record.
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var undo = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync("""UPDATE clinic."Images" SET "RemovedAt" = NULL WHERE "Id" = {0}""", id));
        Assert.Contains("already removed", undo.Message);
        var fileId = await db.Images.Where(x => x.Id == id).Select(x => x.FileId).SingleAsync();
        Assert.True(await db.StoredFileChunks.AnyAsync(c => c.FileId == fileId));
    }

    [Fact]
    public async Task A_damaged_stored_file_is_never_served()
    {
        var (patient, _) = await PatientWithLayla();
        var doctor = await f.Doctor();
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var vault = scope.ServiceProvider.GetRequiredService<FileVault>();
        // Stage an image whose stored chunk was altered (built from prepared rows: stored rows are append-only).
        var bytes = TestImages.Png(metadata: false);
        var (file, chunks) = vault.Prepare(bytes, DateTimeOffset.UtcNow);
        chunks[0].Data[0] ^= 0xFF;
        db.StoredFiles.Add(file);
        db.StoredFileChunks.AddRange(chunks);
        var me = await db.StaffUsers.Where(u => u.Email == Demo.Layla).Select(u => u.Id).SingleAsync();
        var image = new PatientImage
        {
            PatientId = patient, Kind = "other", TakenOn = new DateOnly(2026, 11, 1), FileName = "x.png", Format = "png", MediaType = "image/png",
            SizeBytes = bytes.Length, Sha256 = file.Sha256, FileId = file.Id, UploadedBy = me, UploadedAt = DateTimeOffset.UtcNow, Viewable = true,
        };
        db.Images.Add(image);
        await db.SaveChangesAsync();
        var res = await doctor.Get($"/api/doctor/images/{image.Id}/file");
        Assert.Equal(HttpStatusCode.InternalServerError, res.StatusCode);
        var body = await res.Content.ReadAsStringAsync();
        Assert.Contains("failed its integrity check", body);
        Assert.DoesNotContain("IHDR", body);
    }

    [Fact]
    public async Task New_scans_are_stored_in_the_vault_and_older_plain_scans_still_open()
    {
        var (patient, _) = await PatientWithLayla();
        var doctor = await f.Doctor();
        var form = new MultipartFormDataContent();
        var stl = TestMeshes.BinaryStl(3, 3);
        form.Add(new ByteArrayContent(stl), "file", "a.stl");
        form.Add(new StringContent("lower"), "kind");
        form.Add(new StringContent("2026-11-21"), "capturedOn");
        var scan = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/scans", form));
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var row = await db.Scans.AsNoTracking().SingleAsync(s => s.Id == scan.Id());
        Assert.NotNull(row.FileId);
        Assert.False(await db.ScanChunks.AnyAsync(c => c.ScanId == row.Id));
        Assert.Equal(stl, await (await doctor.Get($"/api/doctor/scans/{scan.Id()}/file")).Content.ReadAsByteArrayAsync());

        // A Phase 3e scan (plain chunks, no vault file) still streams.
        var me = await db.StaffUsers.Where(u => u.Email == Demo.Layla).Select(u => u.Id).SingleAsync();
        var legacy = new PatientScan
        {
            PatientId = patient, Kind = "upper", CapturedOn = new DateOnly(2026, 10, 1), FileName = "old.stl", Format = "stl", Encoding = "binary",
            SizeBytes = stl.Length, Sha256 = Convert.ToHexStringLower(SHA256.HashData(stl)), Triangles = 18, Vertices = 54, ChunkCount = 1, UploadedBy = me, UploadedAt = DateTimeOffset.UtcNow,
        };
        db.Scans.Add(legacy);
        db.ScanChunks.Add(new ScanChunk { ScanId = legacy.Id, Index = 0, Data = stl });
        await db.SaveChangesAsync();
        Assert.Equal(stl, await (await doctor.Get($"/api/doctor/scans/{legacy.Id}/file")).Content.ReadAsByteArrayAsync());
    }
}

[Collection("db")]
public sealed class SeedImageTests(ClinicApiFactory f)
{
    [Fact]
    public async Task Seeded_patient_has_five_synthetic_radiographs_matching_her_chart()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var maya = await db.Patients.AsNoTracking().FirstAsync(p => p.Code == "P-1001");
        var doctor = await f.Doctor();
        var images = (await doctor.Json($"/api/doctor/patients/{maya.Id}/images")).GetProperty("images").Items().ToList();
        Assert.Equal(5, images.Count);
        // Newest first: the two November bitewings (left added last), the two September periapicals, then the right
        // bitewing from a year before November, which has no visit here (brought from the previous dentist).
        Assert.Equal(["bitewing", "bitewing", "periapical", "periapical", "bitewing"], images.Select(i => i.Str("kind")));
        Assert.Equal([27, 26, 25, 24, 37, 36, 35, 34], Teeth(images[0]));
        Assert.Equal([17, 16, 15, 14, 47, 46, 45, 44], Teeth(images[1]));
        Assert.Equal(Teeth(images[1]), Teeth(images[4]));
        Assert.Equal(DateOnly.Parse(images[1].Str("takenOn")).AddYears(-1), DateOnly.Parse(images[4].Str("takenOn")));
        Assert.Equal(JsonValueKind.Null, images[4].GetProperty("visitId").ValueKind);
        Assert.Contains("previous dentist", images[4].Str("note"));
        var syntaxes = new List<string>();
        foreach (var image in images)
        {
            Assert.Equal(("dicom", "match"), (image.Str("format"), image.Str("patientCheck")));
            Assert.True(image.GetProperty("viewable").GetBoolean());
            Assert.True(image.GetProperty("hasThumb").GetBoolean());
            Assert.Contains("Synthetic demonstration image", image.Str("note"));
            Assert.Equal([0.04, 0.04], image.GetProperty("dicom").GetProperty("pixelSpacing").Items().Select(v => v.GetDouble()));
            var bytes = await (await doctor.Get($"/api/doctor/images/{image.Id()}/file")).Content.ReadAsByteArrayAsync();
            Assert.Equal(image.Str("sha256"), Convert.ToHexStringLower(SHA256.HashData(bytes)));
            var header = DicomHeader.Read(new MemoryStream(bytes));
            Assert.Equal(("IO", 775, 1025, 12), (header.Modality, header.Rows, header.Columns, header.BitsStored));
            syntaxes.Add(image.GetProperty("dicom").Str("syntaxName"));
            Assert.Equal(HttpStatusCode.OK, (await doctor.Get($"/api/doctor/images/{image.Id()}/thumb")).StatusCode);
        }
        // The seed covers three encodings, so the viewer's decoders meet each one.
        Assert.Equal(["Explicit VR little endian", "Explicit VR little endian", "Explicit VR little endian", "Implicit VR little endian", "RLE lossless"], syntaxes.Order());
    }

    /// <summary>Teeth as written on a bitewing label: upper row then lower row, each from the back forwards.</summary>
    static int[] Teeth(JsonElement image) =>
        [.. image.GetProperty("teeth").Items().Select(t => t.GetInt32()).OrderByDescending(t => t / 10 is 1 or 2 ? 100 + t : t)];
}
