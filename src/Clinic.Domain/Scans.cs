using System.Buffers.Binary;
using System.Globalization;
using System.Text;

namespace Clinic.Domain;

/// <summary>
/// A 3D scan of the patient's teeth or a model (intra-oral scan, scanned impression or cast) in STL, PLY or OBJ.
/// The file itself is stored in <see cref="ScanChunk"/> rows; this row holds what the server measured when it
/// checked the file. Content never changes; a scan uploaded by mistake is removed from view with a reason, not deleted.
/// </summary>
public sealed class PatientScan
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    /// <summary>Optional visit the scan belongs to (same patient).</summary>
    public Guid? VisitId { get; set; }
    /// <summary>One of <see cref="Scans.Kinds"/>.</summary>
    public string Kind { get; set; } = "";
    public DateOnly CapturedOn { get; set; }
    public string? Note { get; set; }
    public string FileName { get; set; } = "";
    public string Format { get; set; } = "";
    public string Encoding { get; set; } = "";
    public long SizeBytes { get; set; }
    public string Sha256 { get; set; } = "";
    public int Triangles { get; set; }
    public int Vertices { get; set; }
    public bool HasColor { get; set; }
    /// <summary>Bounding box size along x, y, z in file units (millimetres for dental scanners).</summary>
    public double SizeX { get; set; }
    public double SizeY { get; set; }
    public double SizeZ { get; set; }
    public int ChunkCount { get; set; }
    /// <summary>The encrypted copy in the file vault (Phase 4). Null for scans stored before the vault, whose content is in <see cref="ScanChunk"/> rows.</summary>
    public Guid? FileId { get; set; }
    public Guid UploadedBy { get; set; }
    public DateTimeOffset UploadedAt { get; set; }
    public DateTimeOffset? RemovedAt { get; set; }
    public Guid? RemovedBy { get; set; }
    public string? RemovedReason { get; set; }
}

/// <summary>One piece (up to <see cref="Scans.ChunkSize"/> bytes) of a scan file. Append-only in the database.</summary>
public sealed class ScanChunk
{
    public Guid ScanId { get; set; }
    public int Index { get; set; }
    public byte[] Data { get; set; } = [];
}

/// <summary>What the server found in a scan file.</summary>
public sealed record ScanInfo(string Format, string Encoding, int Triangles, int Vertices, bool HasColor, double[] Min, double[] Max)
{
    public double[] Size => [Max[0] - Min[0], Max[1] - Min[1], Max[2] - Min[2]];
}

public static class Scans
{
    public const int ChunkSize = 1 << 20;
    public const long MaxBytes = 100L * 1024 * 1024;
    public const int MaxTriangles = 5_000_000;
    public static readonly string[] Kinds = ["upper", "lower", "bite", "both", "other"];
    public static readonly string[] Extensions = [".stl", ".ply", ".obj"];

    public static string KindLabel(string kind) => kind switch
    {
        "upper" => "Upper jaw",
        "lower" => "Lower jaw",
        "bite" => "Bite",
        "both" => "Both jaws",
        _ => "Other",
    };

    /// <summary>A safe display name: the last path segment, control and path characters removed, at most 120 characters.</summary>
    public static string CleanFileName(string? name)
    {
        var last = (name ?? "").Replace('\\', '/').Split('/').LastOrDefault() ?? "";
        var sb = new StringBuilder();
        foreach (var c in last.Trim())
            if (!char.IsControl(c) && c is not ('"' or '<' or '>' or '|' or ':' or '*' or '?')) sb.Append(c);
        var s = sb.ToString();
        return s.Length > 120 ? s[..60] + "…" + s[^59..] : s;
    }

    /// <summary>
    /// Parses the whole file to check it is a usable triangle mesh. Returns null and a reason for anything that is not:
    /// unknown format, truncated or oversized binary data, indices out of range, non-finite coordinates, no triangles,
    /// or more than <see cref="MaxTriangles"/>. The stream must be seekable.
    /// </summary>
    public static ScanInfo? Inspect(Stream stream, string fileName, out string? error)
    {
        error = null;
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (!Extensions.Contains(ext))
        {
            error = "Choose an STL, PLY or OBJ file.";
            return null;
        }
        if (stream.Length == 0)
        {
            error = "The file is empty.";
            return null;
        }
        if (stream.Length > MaxBytes)
        {
            error = $"The file is larger than {MaxBytes / (1024 * 1024)} MB.";
            return null;
        }
        try
        {
            stream.Position = 0;
            var info = ext switch
            {
                ".stl" => Stl(stream),
                ".ply" => Ply(stream),
                _ => Obj(stream),
            };
            if (info.Triangles == 0) throw new ScanFormatException("The file contains no triangles.");
            if (info.Triangles > MaxTriangles) throw new ScanFormatException($"The scan has more than {MaxTriangles:N0} triangles; reduce it in the scanner software first.");
            return info;
        }
        catch (ScanFormatException ex)
        {
            error = ex.Message;
            return null;
        }
        catch (EndOfStreamException)
        {
            error = "The file ends too early (incomplete upload or damaged file).";
            return null;
        }
        catch (OverflowException)
        {
            error = "The file contains numbers that are out of range.";
            return null;
        }
    }

    private sealed class ScanFormatException(string message) : Exception(message);

    private sealed class Bounds
    {
        public readonly double[] Min = [double.MaxValue, double.MaxValue, double.MaxValue];
        public readonly double[] Max = [double.MinValue, double.MinValue, double.MinValue];
        public int Count;

        public void Add(double x, double y, double z)
        {
            if (!double.IsFinite(x) || !double.IsFinite(y) || !double.IsFinite(z)) throw new ScanFormatException("The file contains coordinates that are not numbers.");
            if (x < Min[0]) Min[0] = x;
            if (y < Min[1]) Min[1] = y;
            if (z < Min[2]) Min[2] = z;
            if (x > Max[0]) Max[0] = x;
            if (y > Max[1]) Max[1] = y;
            if (z > Max[2]) Max[2] = z;
            Count++;
        }

        public (double[] Min, double[] Max) Result => Count == 0 ? (new double[3], new double[3]) : (Min, Max);
    }

    /* ---------------- STL ---------------- */

    private static ScanInfo Stl(Stream s)
    {
        // Binary STL: 80-byte header, triangle count, 50 bytes per triangle. Some binary files start with "solid", so the
        // exact size decides.
        if (s.Length >= 84)
        {
            Span<byte> head = stackalloc byte[84];
            s.Position = 0;
            s.ReadExactly(head);
            var count = BinaryPrimitives.ReadUInt32LittleEndian(head[80..]);
            if (84 + 50L * count == s.Length) return StlBinary(s, count);
        }
        s.Position = 0;
        Span<byte> start = stackalloc byte[5];
        var n = s.Read(start);
        if (n == 5 && System.Text.Encoding.ASCII.GetString(start).Equals("solid", StringComparison.OrdinalIgnoreCase)) return StlAscii(s);
        throw new ScanFormatException("This is not a valid STL file (the size does not match the triangle count).");
    }

    private static ScanInfo StlBinary(Stream s, uint count)
    {
        if (count > MaxTriangles) throw new ScanFormatException($"The scan has more than {MaxTriangles:N0} triangles; reduce it in the scanner software first.");
        var b = new Bounds();
        var buf = new byte[50 * 4096];
        s.Position = 84;
        long left = count;
        while (left > 0)
        {
            var take = (int)Math.Min(left, 4096);
            s.ReadExactly(buf, 0, take * 50);
            for (var t = 0; t < take; t++)
            {
                var o = t * 50 + 12;
                for (var v = 0; v < 3; v++, o += 12)
                    b.Add(F(buf, o), F(buf, o + 4), F(buf, o + 8));
            }
            left -= take;
        }
        var (min, max) = b.Result;
        return new ScanInfo("stl", "binary", (int)count, (int)count * 3, false, min, max);
    }

    private static float F(byte[] buf, int o) => BinaryPrimitives.ReadSingleLittleEndian(buf.AsSpan(o));

    private static ScanInfo StlAscii(Stream s)
    {
        s.Position = 0;
        var b = new Bounds();
        using var reader = new StreamReader(s, System.Text.Encoding.ASCII, false, 1 << 16, leaveOpen: true);
        var vertices = 0;
        var facets = 0;
        string? line;
        while ((line = reader.ReadLine()) is not null)
        {
            var t = line.AsSpan().Trim();
            if (t.StartsWith("vertex", StringComparison.OrdinalIgnoreCase))
            {
                var p = Numbers(t[6..], 3);
                b.Add(p[0], p[1], p[2]);
                vertices++;
            }
            else if (t.StartsWith("facet", StringComparison.OrdinalIgnoreCase)) facets++;
            else if (t.StartsWith("endfacet", StringComparison.OrdinalIgnoreCase) && vertices != facets * 3)
                throw new ScanFormatException($"Facet {facets} does not have exactly three vertices.");
            if (facets > MaxTriangles) throw new ScanFormatException($"The scan has more than {MaxTriangles:N0} triangles; reduce it in the scanner software first.");
        }
        if (vertices != facets * 3) throw new ScanFormatException("The STL facets do not each have three vertices.");
        var (min, max) = b.Result;
        return new ScanInfo("stl", "ascii", facets, vertices, false, min, max);
    }

    private static double[] Numbers(ReadOnlySpan<char> text, int count)
    {
        var result = new double[count];
        var i = 0;
        foreach (var range in text.Split(' '))
        {
            var part = text[range].Trim();
            if (part.IsEmpty) continue;
            if (i == count) break;
            if (!double.TryParse(part, NumberStyles.Float, CultureInfo.InvariantCulture, out result[i])) throw new ScanFormatException($"\"{part.ToString()}\" is not a number.");
            i++;
        }
        if (i < count) throw new ScanFormatException("A coordinate is missing.");
        return result;
    }

    /* ---------------- PLY ---------------- */

    private sealed record PlyProperty(string Name, string Type, string? CountType);
    private sealed record PlyElement(string Name, long Count, List<PlyProperty> Properties);

    private static int TypeSize(string type) => type switch
    {
        "char" or "uchar" or "int8" or "uint8" => 1,
        "short" or "ushort" or "int16" or "uint16" => 2,
        "int" or "uint" or "int32" or "uint32" or "float" or "float32" => 4,
        "double" or "float64" => 8,
        _ => throw new ScanFormatException($"Unknown PLY property type \"{type}\"."),
    };

    private static ScanInfo Ply(Stream s)
    {
        s.Position = 0;
        // Header: ASCII lines up to "end_header".
        var header = new List<string>();
        var bytes = new List<byte>();
        long pos = 0;
        while (true)
        {
            var c = s.ReadByte();
            if (c < 0) throw new ScanFormatException("The PLY header has no end_header line.");
            pos++;
            if (pos > 64 * 1024) throw new ScanFormatException("The PLY header is too long.");
            if (c == '\n')
            {
                var line = System.Text.Encoding.ASCII.GetString(bytes.ToArray()).TrimEnd('\r').Trim();
                bytes.Clear();
                header.Add(line);
                if (line == "end_header") break;
            }
            else bytes.Add((byte)c);
        }
        if (header.Count == 0 || header[0] != "ply") throw new ScanFormatException("This is not a PLY file (it must start with \"ply\").");
        string? format = null;
        var elements = new List<PlyElement>();
        foreach (var line in header.Skip(1))
        {
            var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0 || parts[0] is "comment" or "obj_info" or "end_header") continue;
            switch (parts[0])
            {
                case "format" when parts.Length >= 2:
                    format = parts[1];
                    break;
                case "element" when parts.Length == 3 && long.TryParse(parts[2], out var count) && count >= 0:
                    elements.Add(new PlyElement(parts[1], count, []));
                    break;
                case "property" when elements.Count > 0 && parts.Length == 3:
                    TypeSize(parts[1]);
                    elements[^1].Properties.Add(new PlyProperty(parts[2], parts[1], null));
                    break;
                case "property" when elements.Count > 0 && parts.Length == 5 && parts[1] == "list":
                    TypeSize(parts[2]);
                    TypeSize(parts[3]);
                    elements[^1].Properties.Add(new PlyProperty(parts[4], parts[3], parts[2]));
                    break;
                default:
                    throw new ScanFormatException($"Unreadable PLY header line: \"{line}\".");
            }
        }
        if (format is not ("ascii" or "binary_little_endian" or "binary_big_endian")) throw new ScanFormatException("Unknown PLY format; expected ascii or binary.");
        var vertexEl = elements.FirstOrDefault(e => e.Name == "vertex") ?? throw new ScanFormatException("The PLY file has no vertices.");
        if (vertexEl.Count > int.MaxValue / 2) throw new ScanFormatException("The PLY file has too many vertices.");
        string[] xyz = ["x", "y", "z"];
        var xyzIndex = xyz.Select(n => vertexEl.Properties.FindIndex(p => p.Name == n && p.CountType is null)).ToArray();
        if (xyzIndex.Any(i => i < 0)) throw new ScanFormatException("The PLY vertices have no x, y, z coordinates.");
        var hasColor = new[] { "red", "green", "blue" }.All(n => vertexEl.Properties.Any(p => p.Name == n && p.CountType is null))
            || new[] { "r", "g", "b" }.All(n => vertexEl.Properties.Any(p => p.Name == n && p.CountType is null));

        var b = new Bounds();
        long triangles = 0;
        var faceEl = elements.FirstOrDefault(e => e.Name == "face");
        if (faceEl is not null && faceEl.Properties.FindIndex(p => p.CountType is not null && p.Name is "vertex_indices" or "vertex_index") < 0)
            throw new ScanFormatException("The PLY faces have no vertex_indices list.");

        if (format == "ascii")
        {
            using var reader = new StreamReader(s, System.Text.Encoding.ASCII, false, 1 << 16, leaveOpen: true);
            foreach (var el in elements)
            {
                for (long r = 0; r < el.Count; r++)
                {
                    var line = reader.ReadLine() ?? throw new EndOfStreamException();
                    var tokens = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
                    var k = 0;
                    var values = new double[el.Properties.Count];
                    for (var pi = 0; pi < el.Properties.Count; pi++)
                    {
                        var p = el.Properties[pi];
                        if (p.CountType is null)
                        {
                            if (k >= tokens.Length) throw new ScanFormatException($"A {el.Name} line in the PLY file is too short.");
                            values[pi] = double.Parse(tokens[k++], NumberStyles.Float, CultureInfo.InvariantCulture);
                        }
                        else
                        {
                            if (k >= tokens.Length) throw new ScanFormatException($"A {el.Name} line in the PLY file is too short.");
                            var n = int.Parse(tokens[k++], CultureInfo.InvariantCulture);
                            if (n < 0 || k + n > tokens.Length) throw new ScanFormatException($"A {el.Name} list in the PLY file is too short.");
                            if (el == faceEl && p.Name is "vertex_indices" or "vertex_index")
                            {
                                if (n < 3) throw new ScanFormatException("A PLY face has fewer than three vertices.");
                                for (var q = 0; q < n; q++)
                                {
                                    var idx = long.Parse(tokens[k + q], CultureInfo.InvariantCulture);
                                    if (idx < 0 || idx >= vertexEl.Count) throw new ScanFormatException("A PLY face refers to a vertex that does not exist.");
                                }
                                triangles += n - 2;
                                if (triangles > MaxTriangles) throw new ScanFormatException($"The scan has more than {MaxTriangles:N0} triangles; reduce it in the scanner software first.");
                            }
                            k += n;
                        }
                    }
                    if (el == vertexEl) b.Add(values[xyzIndex[0]], values[xyzIndex[1]], values[xyzIndex[2]]);
                }
            }
        }
        else
        {
            var big = format == "binary_big_endian";
            var start = pos;
            s.Position = start;
            // Not disposed: disposing a BufferedStream closes the caller's stream, which is stored afterwards.
            var br = new BufferedStream(s, 1 << 16);
            var scratch = new byte[8];
            double Read(string type)
            {
                var size = TypeSize(type);
                br.ReadExactly(scratch, 0, size);
                var span = scratch.AsSpan(0, size);
                return type switch
                {
                    "char" or "int8" => (sbyte)span[0],
                    "uchar" or "uint8" => span[0],
                    "short" or "int16" => big ? BinaryPrimitives.ReadInt16BigEndian(span) : BinaryPrimitives.ReadInt16LittleEndian(span),
                    "ushort" or "uint16" => big ? BinaryPrimitives.ReadUInt16BigEndian(span) : BinaryPrimitives.ReadUInt16LittleEndian(span),
                    "int" or "int32" => big ? BinaryPrimitives.ReadInt32BigEndian(span) : BinaryPrimitives.ReadInt32LittleEndian(span),
                    "uint" or "uint32" => big ? BinaryPrimitives.ReadUInt32BigEndian(span) : BinaryPrimitives.ReadUInt32LittleEndian(span),
                    "float" or "float32" => big ? BinaryPrimitives.ReadSingleBigEndian(span) : BinaryPrimitives.ReadSingleLittleEndian(span),
                    _ => big ? BinaryPrimitives.ReadDoubleBigEndian(span) : BinaryPrimitives.ReadDoubleLittleEndian(span),
                };
            }
            var values = new double[16];
            foreach (var el in elements)
            {
                if (values.Length < el.Properties.Count) values = new double[el.Properties.Count];
                for (long r = 0; r < el.Count; r++)
                {
                    for (var pi = 0; pi < el.Properties.Count; pi++)
                    {
                        var p = el.Properties[pi];
                        if (p.CountType is null)
                        {
                            values[pi] = Read(p.Type);
                            continue;
                        }
                        var n = (long)Read(p.CountType);
                        if (n < 0) throw new ScanFormatException($"A {el.Name} list in the PLY file has a negative length.");
                        var isFace = el == faceEl && p.Name is "vertex_indices" or "vertex_index";
                        if (isFace && n < 3) throw new ScanFormatException("A PLY face has fewer than three vertices.");
                        for (long q = 0; q < n; q++)
                        {
                            var idx = Read(p.Type);
                            if (isFace && (idx < 0 || idx >= vertexEl.Count)) throw new ScanFormatException("A PLY face refers to a vertex that does not exist.");
                        }
                        if (isFace)
                        {
                            triangles += n - 2;
                            if (triangles > MaxTriangles) throw new ScanFormatException($"The scan has more than {MaxTriangles:N0} triangles; reduce it in the scanner software first.");
                        }
                    }
                    if (el == vertexEl) b.Add(values[xyzIndex[0]], values[xyzIndex[1]], values[xyzIndex[2]]);
                }
            }
        }
        if (faceEl is null || faceEl.Count == 0) throw new ScanFormatException("The PLY file is a point cloud without faces; export it as a mesh.");
        var (min, max) = b.Result;
        return new ScanInfo("ply", format == "ascii" ? "ascii" : "binary", (int)triangles, (int)vertexEl.Count, hasColor, min, max);
    }

    /* ---------------- OBJ ---------------- */

    private static ScanInfo Obj(Stream s)
    {
        s.Position = 0;
        var b = new Bounds();
        using var reader = new StreamReader(s, System.Text.Encoding.UTF8, true, 1 << 16, leaveOpen: true);
        var vertices = 0;
        var colored = 0;
        long triangles = 0;
        string? line;
        var lineNo = 0;
        while ((line = reader.ReadLine()) is not null)
        {
            lineNo++;
            var t = line.AsSpan().Trim();
            if (t.Length < 2) continue;
            if (t[0] == 'v' && t[1] == ' ')
            {
                var parts = t[2..].ToString().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length < 3) throw new ScanFormatException($"Line {lineNo}: a vertex needs three coordinates.");
                var p = parts.Take(3).Select(x => double.TryParse(x, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : throw new ScanFormatException($"Line {lineNo}: \"{x}\" is not a number.")).ToArray();
                b.Add(p[0], p[1], p[2]);
                vertices++;
                if (parts.Length >= 6) colored++;
            }
            else if (t[0] == 'f' && t[1] == ' ')
            {
                var parts = t[2..].ToString().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length < 3) throw new ScanFormatException($"Line {lineNo}: a face needs at least three vertices.");
                foreach (var part in parts)
                {
                    var first = part.Split('/')[0];
                    if (!int.TryParse(first, NumberStyles.Integer, CultureInfo.InvariantCulture, out var idx) || idx == 0) throw new ScanFormatException($"Line {lineNo}: \"{part}\" is not a vertex index.");
                    var resolved = idx > 0 ? idx : vertices + idx + 1;
                    if (resolved < 1 || resolved > vertices) throw new ScanFormatException($"Line {lineNo}: the face refers to vertex {idx}, which is not defined before it.");
                }
                triangles += parts.Length - 2;
                if (triangles > MaxTriangles) throw new ScanFormatException($"The scan has more than {MaxTriangles:N0} triangles; reduce it in the scanner software first.");
            }
        }
        var (min, max) = b.Result;
        return new ScanInfo("obj", "ascii", (int)triangles, vertices, vertices > 0 && colored == vertices, min, max);
    }
}
