using System.Text.RegularExpressions;

namespace Clinic.Api.Services.Speech;

/// <summary>Turns recognised segments into clean lines: one sentence per line, without the recogniser's known inventions.</summary>
public static partial class SpeechText
{
    public sealed record Segment(string Text, double Start, double End, float Probability);

    /// <summary>Below this average word probability a line is marked for a closer look.</summary>
    public const float UnsureBelow = 0.6f;

    /// <summary>Sentences Whisper is known to invent from subtitles it was trained on; never part of a dental visit.</summary>
    [GeneratedRegex(@"اشترك\w* في القناة|ترجمة نانسي|نانسي قنقر|شكرا? للمشاهدة|thanks? (?:you )?for watching|subtitles? by|please subscribe|amara\.org", RegexOptions.IgnoreCase)]
    private static partial Regex Invented();

    /// <summary>Non-speech marks such as "[Music]" or "(silence)".</summary>
    [GeneratedRegex(@"^\W*[\[\(♪].*[\]\)♪]\W*$")]
    private static partial Regex NonSpeech();

    /// <summary>A speaker label the recogniser wrote itself; nobody says "Patient:" aloud, and the dentist assigns speakers.</summary>
    [GeneratedRegex(@"^\W*(?:doctor|dentist|patient|الدكتور|الدكتورة|الطبيب|المريض|المريضة)\s*:\s*", RegexOptions.IgnoreCase)]
    private static partial Regex SpeakerLabel();

    /// <summary>After a sentence end; a full stop inside a number ("1.5") does not count.</summary>
    [GeneratedRegex(@"(?<=[.!?؟])\s+")]
    private static partial Regex SentenceEnd();

    public static IReadOnlyList<SpeechLine> Lines(IEnumerable<Segment> segments)
    {
        var lines = new List<SpeechLine>();
        // A sentence can run over several segments, so join them before splitting; a pause of over a second also ends a line.
        var text = ""; double start = 0, end = 0; float worst = 1;
        void Flush()
        {
            if (text.Trim().Length > 0)
                foreach (var part in SentenceEnd().Split(text.Trim()).Select(p => SpeakerLabel().Replace(p, "").Trim()).Where(p => p.Any(char.IsLetterOrDigit)))
                    // The same sentence over and over is the recogniser looping, not a person talking.
                    if (lines.Count < 2 || lines[^1].Text != part || lines[^2].Text != part)
                        lines.Add(new SpeechLine(part, Math.Round(start, 1), Math.Round(end, 1), worst < UnsureBelow));
            (text, worst) = ("", 1);
        }
        foreach (var s in segments)
        {
            var t = Regex.Replace(s.Text, @"\s+", " ");
            if (t.Trim().Length == 0 || NonSpeech().IsMatch(t) || Invented().IsMatch(t)) continue;
            if (text.Length > 0 && s.Start - end > 1) Flush();
            if (text.Length == 0) start = s.Start;
            text += (text.Length > 0 && !text.EndsWith(' ') && !t.StartsWith(' ') ? " " : "") + t;
            end = s.End;
            worst = Math.Min(worst, s.Probability);
            if (Regex.IsMatch(t.TrimEnd(), @"[.!?؟]$")) Flush();
        }
        Flush();
        return lines;
    }

    [GeneratedRegex(@"[?؟]\s*$|^\W*(?:what|when|where|how|do|does|did|is|are|have|has|any|can|could|which|since when|tell me|open|هل|إيه|ايه|إمتى|امتى|فين|منين|بقاله|عندك|عندكم|حاسس|حاسة|بتاخد|بتاخدي|في أي|فيه أي|من إمتى|من امتى|ما هي|ما هو|متى|أين|افتح|افتحي)\b", RegexOptions.IgnoreCase)]
    private static partial Regex LooksLikeDentist();

    /// <summary>
    /// A first guess at who speaks (one microphone cannot tell): questions are the dentist's, the rest the patient's.
    /// The dentist checks and corrects every line before it is used.
    /// </summary>
    public static string GuessSpeaker(string line) => LooksLikeDentist().IsMatch(line) ? "doctor" : "patient";
}
