using System.Globalization;
using System.IO.Compression;
using System.Text;

namespace DemoMonth;

/// <summary>Things that people would bring or draw: a signature on the screen and a one-page laboratory report.</summary>
public static class Paper
{
    /// <summary>A handwriting-like line, different for every name, as the PNG that the signature field makes.</summary>
    public static string Signature(string name)
    {
        const int w = 420, h = 130;
        var ink = new byte[w * h];
        var r = new Random(name.Aggregate(17, (a, b) => a * 31 + b));
        void Dot(double x, double y, double size)
        {
            for (var py = (int)(y - size - 1); py <= y + size + 1; py++)
                for (var px = (int)(x - size - 1); px <= x + size + 1; px++)
                {
                    if (px < 0 || py < 0 || px >= w || py >= h) continue;
                    var cover = Math.Clamp(size + 0.5 - Math.Sqrt((px - x) * (px - x) + (py - y) * (py - y)), 0, 1);
                    ink[py * w + px] = (byte)Math.Max(ink[py * w + px], cover * 255);
                }
        }
        double at = 40, phase = r.NextDouble() * 6, tall = 26 + r.NextDouble() * 12, wave = 0.16 + r.NextDouble() * 0.07;
        var length = 210 + r.Next(110);
        for (var t = 0.0; t < length; t += 0.25)
        {
            var fade = 1 - t / length * 0.65;
            var y = 68 - Math.Sin(t * wave + phase) * tall * fade * (0.6 + 0.4 * Math.Sin(t * 0.041 + phase * 2)) - t * 0.03;
            var x = at + t + Math.Cos(t * wave * 1.02 + phase) * 9 * fade;
            Dot(x, y, 1.1 + 0.7 * Math.Abs(Math.Sin(t * wave * 0.5 + phase)));
        }
        for (var t = 0.0; t < 190; t += 0.25) Dot(at + 40 + t, 102 - Math.Sin(t / 190 * Math.PI) * 7 - t * 0.06, 1.0);
        var raw = new byte[(w * 4 + 1) * h];
        for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
            {
                var o = y * (w * 4 + 1) + 1 + x * 4;
                (raw[o], raw[o + 1], raw[o + 2], raw[o + 3]) = (17, 34, 72, ink[y * w + x]);
            }
        return "data:image/png;base64," + Convert.ToBase64String(Png(w, h, 6, raw));
    }

    private static byte[] Png(int w, int h, byte color, byte[] raw)
    {
        using var data = new MemoryStream();
        using (var z = new ZLibStream(data, CompressionLevel.SmallestSize, true)) z.Write(raw);
        using var png = new MemoryStream();
        png.Write([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        void Chunk(string type, byte[] body)
        {
            var all = Encoding.ASCII.GetBytes(type).Concat(body).ToArray();
            png.Write(Big((uint)body.Length));
            png.Write(all);
            png.Write(Big(Crc(all)));
        }
        Chunk("IHDR", [.. Big((uint)w), .. Big((uint)h), 8, color, 0, 0, 0]);
        Chunk("IDAT", data.ToArray());
        Chunk("IEND", []);
        return png.ToArray();
    }

    private static byte[] Big(uint n) => [(byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n];
    private static uint Crc(byte[] data)
    {
        var c = 0xffffffffu;
        foreach (var b in data)
        {
            c ^= b;
            for (var k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xedb88320u ^ (c >> 1) : c >> 1;
        }
        return c ^ 0xffffffffu;
    }

    /// <summary>A plain one-page PDF, clearly marked as an invented report.</summary>
    public static byte[] Report(string title, string patient, DateOnly day, string result)
    {
        static string Safe(string s) => new([.. s.Select(ch => ch is '(' or ')' or '\\' ? ' ' : ch > 126 ? '-' : ch)]);
        string[] lines =
        [
            $"Patient: {Safe(patient)}", $"Reported: {day.ToString("d MMMM yyyy", CultureInfo.InvariantCulture)}", "", "Specimen: soft tissue, fixed in formalin, one piece.", "Description: received in one container with the patient's name, cut and examined in three levels.", "",
            "Result:", Safe(result), "", "Please compare with the clinical picture.", "", "This is an invented report for a demonstration. It does not belong to a real person.",
        ];
        var text = new StringBuilder($"BT /F1 18 Tf 60 780 Td ({Safe(title)}) Tj /F1 11 Tf 0 -34 Td 16 TL ");
        foreach (var line in lines) text.Append($"({line}) Tj T* ");
        text.Append("ET");
        string[] objects =
        [
            "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
            $"<< /Length {text.Length} >>\nstream\n{text}\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ];
        var pdf = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var n = 0; n < objects.Length; n++) { offsets.Add(pdf.Length); pdf.Append($"{n + 1} 0 obj\n{objects[n]}\nendobj\n"); }
        var xref = pdf.Length;
        pdf.Append($"xref\n0 {objects.Length + 1}\n0000000000 65535 f \n");
        foreach (var o in offsets) pdf.Append($"{o:0000000000} 00000 n \n");
        pdf.Append($"trailer << /Size {objects.Length + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n");
        return Encoding.ASCII.GetBytes(pdf.ToString());
    }
}
