using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Clinic.Domain;

/// <summary>
/// One saved version of the measurements and notes drawn over an image (Phase 4b). Versions are numbered 1, 2, 3 per
/// image and never change; the newest is shown and earlier ones stay readable. Points are in image pixels of the stored
/// file (before any display rotation), so they stay on the anatomy whatever the view. Append-only.
/// </summary>
public sealed class ImageAnnotationSet
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ImageId { get; set; }
    /// <summary>1, 2, 3… per image (unique with <see cref="ImageId"/>).</summary>
    public int Number { get; set; }
    /// <summary>The normalised <see cref="AnnotationContent"/> as JSON.</summary>
    public string Content { get; set; } = "{}";
    public int ItemCount { get; set; }
    public Guid AuthorId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>What a dentist draws over an image: an optional calibration and a list of measurements and notes.</summary>
public sealed record AnnotationContent(AnnotationCalibration? Calibration, List<AnnotationItem>? Items);

/// <summary>A line drawn over an object of known size; the server derives millimetres per pixel from it.</summary>
public sealed record AnnotationCalibration(double[][]? Line, double? KnownMm)
{
    [JsonPropertyName("mmPerPixel")]
    public double? MmPerPixel { get; init; }
}

/// <summary>
/// length (2 points), angle (3: arm, vertex, arm), boneLevel (3: cemento-enamel junction, bone crest, apex),
/// arrow (2: tail, head, with text) or note (1 point, with text).
/// </summary>
public sealed record AnnotationItem(string? Id, string? Type, double[][]? Points, string? Text, int? Tooth);

public static class Annotations
{
    public const int MaxItems = 100;
    public const int MaxText = 120;
    public static readonly IReadOnlyDictionary<string, int> PointCounts = new Dictionary<string, int>
    {
        ["length"] = 2,
        ["angle"] = 3,
        ["boneLevel"] = 3,
        ["arrow"] = 2,
        ["note"] = 1,
    };

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };
    static readonly Regex IdPattern = new("^[A-Za-z0-9_-]{1,40}$", RegexOptions.Compiled);

    /// <summary>
    /// Checks a submitted set against the image size and returns a normalised copy (unknown fields dropped, points
    /// rounded to 0.01 px, text trimmed, millimetres per pixel computed here rather than trusted). Errors are keyed for
    /// a validation problem response.
    /// </summary>
    public static AnnotationContent Normalise(AnnotationContent? input, int? width, int? height, Dictionary<string, string[]> errors)
    {
        var items = new List<AnnotationItem>();
        if (input is null) { errors["content"] = ["Send the measurements to save."]; return new(null, items); }
        double maxX = width ?? 100_000, maxY = height ?? 100_000;

        double[]? Point(double[]? p, string key)
        {
            if (p is not { Length: 2 } || !double.IsFinite(p[0]) || !double.IsFinite(p[1])) { errors[key] = ["Each point needs two numbers."]; return null; }
            if (p[0] < 0 || p[1] < 0 || p[0] > maxX || p[1] > maxY) { errors[key] = ["A point lies outside the image."]; return null; }
            return [Math.Round(p[0], 2), Math.Round(p[1], 2)];
        }

        AnnotationCalibration? calibration = null;
        if (input.Calibration is { } c)
        {
            var a = c.Line is { Length: 2 } ? Point(c.Line[0], "calibration") : null;
            var b = c.Line is { Length: 2 } ? Point(c.Line[1], "calibration") : null;
            if (c.Line is not { Length: 2 }) errors["calibration"] = ["Calibration needs a line of two points."];
            var mm = c.KnownMm ?? 0;
            if (!double.IsFinite(mm) || mm < 0.1 || mm > 300) errors["calibration.knownMm"] = ["Give the true length in millimetres (0.1 to 300)."];
            if (a is not null && b is not null)
            {
                var px = Math.Sqrt(Math.Pow(b[0] - a[0], 2) + Math.Pow(b[1] - a[1], 2));
                if (px < 10) errors["calibration"] = ["Draw the calibration line along at least 10 pixels of the image."];
                else if (!errors.ContainsKey("calibration.knownMm"))
                    calibration = new([a, b], Math.Round(mm, 3)) { MmPerPixel = Math.Round(mm / px, 8) };
            }
        }

        var source = input.Items ?? [];
        if (source.Count > MaxItems) { errors["items"] = [$"Keep to at most {MaxItems} measurements and notes on one image."]; return new(calibration, items); }
        var ids = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < source.Count; i++)
        {
            var it = source[i];
            var key = $"items[{i}]";
            var type = it.Type ?? "";
            if (!PointCounts.TryGetValue(type, out var count)) { errors[key] = ["Unknown kind of measurement."]; continue; }
            var id = it.Id ?? "";
            if (!IdPattern.IsMatch(id) || !ids.Add(id)) { errors[key] = ["Each measurement needs its own short id."]; continue; }
            if (it.Points is null || it.Points.Length != count) { errors[key] = [$"A {Label(type)} needs {count} point{(count == 1 ? "" : "s")}."]; continue; }
            var pts = it.Points.Select(p => Point(p, key)).ToArray();
            if (pts.Any(p => p is null)) continue;
            var points = pts.Select(p => p!).ToArray();
            if (type is "length" or "arrow" && Distance(points[0], points[1]) < 1) { errors[key] = [$"The two ends of the {Label(type)} are the same point."]; continue; }
            if (type is "angle" && (Distance(points[0], points[1]) < 1 || Distance(points[2], points[1]) < 1)) { errors[key] = ["Both arms of the angle need a length."]; continue; }
            if (type is "boneLevel" && Distance(points[0], points[2]) < 1) { errors[key] = ["The junction and the apex are the same point."]; continue; }

            var text = it.Text?.Trim();
            if (string.IsNullOrEmpty(text)) text = null;
            if (text is { Length: > MaxText }) { errors[key] = [$"Keep text under {MaxText} characters."]; continue; }
            if (type is "arrow" or "note" && text is null) { errors[key] = ["Write the note."]; continue; }
            int? tooth = null;
            if (it.Tooth is { } t)
            {
                if (!Fdi.IsValid(t)) { errors[key] = [$"Not an FDI tooth number: {t}."]; continue; }
                tooth = t;
            }
            items.Add(new AnnotationItem(id, type, points, text, tooth));
        }
        return new(calibration, items);
    }

    public static string Serialise(AnnotationContent content) => JsonSerializer.Serialize(content, Json);
    public static AnnotationContent Parse(string json) => JsonSerializer.Deserialize<AnnotationContent>(json, Json) ?? new(null, []);

    static double Distance(double[] a, double[] b) => Math.Sqrt(Math.Pow(a[0] - b[0], 2) + Math.Pow(a[1] - b[1], 2));

    public static string Label(string type) => type switch
    {
        "length" => "length",
        "angle" => "angle",
        "boneLevel" => "bone level",
        "arrow" => "arrow",
        "note" => "note",
        _ => type,
    };

    /// <summary>"2 lengths, 1 bone level" for the timeline.</summary>
    public static string Describe(AnnotationContent content)
    {
        var items = content.Items ?? [];
        if (items.Count == 0) return "all measurements cleared";
        var parts = items.GroupBy(i => i.Type!).OrderBy(g => g.Key, StringComparer.Ordinal)
            .Select(g => $"{g.Count()} {Label(g.Key)}{(g.Count() == 1 ? "" : "s")}").ToList();
        if (content.Calibration is not null) parts.Add("calibrated");
        return string.Join(", ", parts);
    }
}
