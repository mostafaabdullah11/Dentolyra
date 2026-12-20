namespace Clinic.Api.Services.Speech;

/// <summary>
/// Cuts a recording at its pauses. Whisper uses one language for everything it hears at once and silently translates the
/// other one, so a conversation that moves between Arabic and English has to be recognised one utterance at a time.
/// </summary>
public static class Utterances
{
    private const int Frame = WavAudio.SampleRate / 50; // 20 ms
    private const int PauseFrames = 20;                 // 0.4 s
    /// <summary>Whisper's own window; longer stretches are cut at their quietest point.</summary>
    public const double MaxSeconds = 28;

    /// <param name="minSeconds">Shorter pieces join the next one: a language cannot be told from a single word.</param>
    public static List<(int Start, int Length)> Split(float[] samples, double minSeconds)
    {
        var frames = samples.Length / Frame;
        if (frames == 0) return samples.Length == 0 ? [] : [(0, samples.Length)];
        var energy = new float[frames];
        for (var i = 0; i < frames; i++)
        {
            var sum = 0f;
            for (var j = i * Frame; j < (i + 1) * Frame; j++) sum += samples[j] * samples[j];
            energy[i] = MathF.Sqrt(sum / Frame);
        }
        // Quiet = well below the speech level of this recording, whatever the microphone's volume.
        var sorted = energy.Order().ToArray();
        var threshold = Math.Max(0.002f, sorted[(int)(frames * 0.9)] * 0.12f);

        var cuts = new List<int>();
        for (var i = 0; i < frames;)
        {
            if (energy[i] >= threshold) { i++; continue; }
            var from = i;
            while (i < frames && energy[i] < threshold) i++;
            if (i - from >= PauseFrames && from > 0 && i < frames) cuts.Add((from + i) / 2);
        }
        var (min, max) = ((int)(minSeconds * 50), (int)(MaxSeconds * 50));
        var pieces = new List<(int From, int To)>();
        var start = 0;
        foreach (var cut in cuts.Append(frames))
        {
            while (cut - start > max)
            {
                var quietest = Enumerable.Range(start + max / 2, max / 2).MinBy(i => energy[i]);
                pieces.Add((start, quietest));
                start = quietest;
            }
            if (cut - start < min && cut != frames) continue;
            pieces.Add((start, cut));
            start = cut;
        }
        // A short remainder belongs to the utterance before it.
        if (pieces.Count > 1 && pieces[^1].To - pieces[^1].From < min && pieces[^1].To - pieces[^2].From <= max)
        {
            pieces[^2] = (pieces[^2].From, pieces[^1].To);
            pieces.RemoveAt(pieces.Count - 1);
        }
        return [.. pieces.Select(p => (p.From * Frame, (p.To == frames ? samples.Length : p.To * Frame) - p.From * Frame))];
    }
}
