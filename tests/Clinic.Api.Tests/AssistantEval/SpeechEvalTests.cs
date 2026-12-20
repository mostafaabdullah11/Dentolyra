using System.Diagnostics;
using System.Text.Json;
using System.Text.RegularExpressions;
using Clinic.Api.Services.Assistant;
using Clinic.Api.Services.Speech;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit.Abstractions;

namespace Clinic.Api.Tests.AssistantEval;

/// <summary>Runs only with CLINIC_SPEECH_EVAL=1 (needs the downloaded speech model).</summary>
public sealed class SpeechEvalFactAttribute : FactAttribute
{
    public SpeechEvalFactAttribute()
    {
        if (Environment.GetEnvironmentVariable("CLINIC_SPEECH_EVAL") != "1") Skip = "Real speech-model evaluation: run .\\run-speech-eval.ps1";
    }
}

/// <summary>
/// Real audio files through the production speech model (no transcription is mocked). Reports word error rate, captured
/// key facts, chart entries read from the recognised text, speed and GPU memory. Accuracy on these files is not accuracy
/// in a clinic: the English is synthetic speech and the Arabic is read aloud, not conversation.
/// </summary>
public sealed class SpeechRealModelEvaluation(ITestOutputHelper output)
{
    private sealed record Fixture(string Id, string Language, string Purpose, string[][]? Speech, string[]? Keywords, string[]? Commands, string? Reference);

    [SpeechEvalFact]
    public async Task Transcribe_the_recorded_fixtures()
    {
        var root = EvalHost.RepoRoot();
        var dir = Path.Combine(root, "tests", "fixtures", "speech");
        var fixtures = JsonSerializer.Deserialize<Fixture[]>(File.ReadAllText(Path.Combine(dir, "fixtures.json")), JsonSerializerOptions.Web)!;
        var options = new SpeechOptions { Gpu = Environment.GetEnvironmentVariable("CLINIC_AI_EVAL_GPU") is { Length: > 0 } gpu ? gpu : "Auto" };
        options.ModelPath = Path.Combine(root, options.ModelPath);
        Assert.True(File.Exists(options.ModelPath), "Model not installed: run setup-speech-model.ps1.");
        var gate = new InferenceGate();
        using var model = new LocalWhisperModel(Options.Create(options), new EvalHost(root), NullLogger<LocalWhisperModel>.Instance, gate);

        static float[] Load(string path) => WavAudio.Read(File.ReadAllBytes(path)) is ({ } s, null) ? s : throw new InvalidOperationException(path);
        var memoryBefore = EvalHost.GpuMemoryUsedMb();
        var load = Stopwatch.StartNew();
        await model.TranscribeAsync(Load(Path.Combine(dir, "en-chart.wav")), "en", SpeechPurpose.Chart, default); // load and first use
        load.Stop();

        var rows = new List<object>();
        var failures = new List<string>();
        var (arabicErrors, arabicWords, englishErrors, englishWords) = (0, 0, 0, 0);
        var speeds = new List<double>();
        // Conversations that switch language (Egyptian and English speakers in turn), language detected: nothing may be translated.
        var mixed = new Dictionary<string, (string[] Parts, string[] Keywords)>
        {
            ["mixed-ar-en"] = (["ar-eg-fleurs-1656", "en-conversation-2"], ["الشرطة", "الجثة", "bleed", "aspirin"]),
            ["mixed-en-ar-en-ar"] = (["en-chart-2", "ar-eg-fleurs-1555", "en-not-chart", "ar-eg-fleurs-1610"], ["root canal", "الكنيسة", "caries on tooth 16", "مجالات منفصلة"]),
            ["detect-ar"] = (["ar-eg-fleurs-1592"], ["المسافرين"]),
            ["detect-en"] = (["en-conversation"], ["paracetamol", "allergic to penicillin"]),
        };
        foreach (var c in fixtures.Concat(mixed.Select(m => new Fixture(m.Key, "auto", "conversation", null, m.Value.Keywords, null, null))))
        {
            var samples = mixed.TryGetValue(c.Id, out var m)
                ? m.Parts.SelectMany(p => Load(Path.Combine(dir, $"{p}.wav")).Concat(new float[12000])).ToArray()
                : Load(Path.Combine(dir, $"{c.Id}.wav"));
            var timer = Stopwatch.StartNew();
            var r = await model.TranscribeAsync(samples, c.Language, c.Purpose == "chart" ? SpeechPurpose.Chart : SpeechPurpose.Conversation, default);
            timer.Stop();
            var text = string.Join("\n", r.Lines.Select(l => l.Text));
            speeds.Add(timer.Elapsed.TotalSeconds / WavAudio.Seconds(samples));

            double? wer = null;
            if ((c.Reference ?? (c.Speech is null ? null : string.Join(" ", c.Speech.Select(s => s[1])))) is { } reference)
            {
                var (errors, words) = WordErrors(reference, text);
                wer = Math.Round(errors / (double)words, 3);
                if (c.Language == "ar") (arabicErrors, arabicWords) = (arabicErrors + errors, arabicWords + words);
                else (englishErrors, englishWords) = (englishErrors + errors, englishWords + words);
            }
            var missed = (c.Keywords ?? []).Where(k => !k.Split('|').Any(v => Fold(text).Contains(Fold(v)))).ToArray();
            string[]? commands = null;
            if (c.Commands is not null)
            {
                var parsed = ChartCommands.Parse(text);
                commands = [.. parsed.Commands.Select(p => $"{p.Tooth}|{p.Condition}|{p.Surfaces}|{p.Status}|{p.Material}")];
                var wrong = commands.Except(c.Commands).ToArray();
                if (wrong.Length > 0) failures.Add($"{c.Id}: wrong chart entries proposed: {string.Join("; ", wrong)}");
                if (c.Commands.Except(commands).ToArray() is { Length: > 0 } lost) failures.Add($"{c.Id}: chart entries not read: {string.Join("; ", lost)}");
            }
            if (missed.Length > 0) failures.Add($"{c.Id}: facts not recognised: {string.Join("; ", missed)}");
            rows.Add(new { c.Id, seconds = Math.Round(WavAudio.Seconds(samples), 1), ms = timer.ElapsedMilliseconds, r.Language, wordErrorRate = wer, missedFacts = missed, chartCommands = commands, unsureLines = r.Lines.Count(l => l.Unsure), text });
            output.WriteLine($"{c.Id,-22} {timer.ElapsedMilliseconds,6} ms  WER {wer,5}  missed [{string.Join(", ", missed)}]  {(commands is null ? "" : string.Join("; ", commands))}\n    {text.Replace("\n", "\n    ")}");
        }

        // The model must not make words out of quiet room noise (the API refuses true silence before this point).
        var random = new Random(5);
        var noise = await model.TranscribeAsync([.. Enumerable.Range(0, 16000 * 4).Select(_ => (float)(random.NextDouble() - 0.5) * 0.03f)], "ar", SpeechPurpose.Conversation, default);
        output.WriteLine($"Noise only → [{string.Join(" | ", noise.Lines.Select(l => l.Text))}]");

        // Cancelling stops the work instead of finishing it in the background.
        using var cancel = new CancellationTokenSource(150);
        var stop = Stopwatch.StartNew();
        var longAudio = Enumerable.Repeat(Load(Path.Combine(dir, "en-conversation.wav")), 5).SelectMany(x => x).ToArray();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => model.TranscribeAsync(longAudio, "en", SpeechPurpose.Conversation, cancel.Token));
        stop.Stop();
        output.WriteLine($"Cancelled after {stop.ElapsedMilliseconds} ms");

        var both = await WithLanguageModel(root, gate, options.Gpu);
        speeds.Sort();
        var summary = new
        {
            model = model.Name, model.Runtime, requestedGpu = options.Gpu, loadAndFirstUseMs = load.ElapsedMilliseconds,
            englishWordErrorRate = Math.Round(englishErrors / (double)englishWords, 3), arabicWordErrorRate = Math.Round(arabicErrors / (double)arabicWords, 3),
            medianSecondsPerSecondOfAudio = Math.Round(speeds[speeds.Count / 2], 3),
            gpuMemoryUsedMb = new { before = memoryBefore, speechModel = both.Speech, withLanguageModel = both.Both },
            cancelledAfterMs = stop.ElapsedMilliseconds, noiseOnlyLines = noise.Lines.Count, languageModelRuntime = both.Runtime,
        };
        output.WriteLine(JsonSerializer.Serialize(summary, EvalHost.Json));
        var path = Environment.GetEnvironmentVariable("CLINIC_AI_EVAL_OUT") is { Length: > 0 } o ? o : Path.Combine(root, "docs", "ai-eval", "5d-speech-latest.json");
        await File.WriteAllTextAsync(path, JsonSerializer.Serialize(new { runAt = DateTimeOffset.Now, passed = failures.Count == 0, failures, summary, whisperLog = LocalWhisperModel.LoadLog.ToArray(), cases = rows }, EvalHost.Json).Replace("\r\n", "\n"));
        if (options.GpuEnabled is false) Assert.Equal("CPU", model.Runtime);
        Assert.True(failures.Count == 0, string.Join("\n", failures));
    }

    /// <summary>Both models loaded in one process, as on the clinic server: each must still answer.</summary>
    private static async Task<(int? Speech, int? Both, string? Runtime)> WithLanguageModel(string root, InferenceGate gate, string gpu)
    {
        var speech = EvalHost.GpuMemoryUsedMb();
        var options = new AssistantOptions { Gpu = gpu };
        options.ModelPath = Path.Combine(root, options.ModelPath);
        if (!File.Exists(options.ModelPath)) return (speech, null, "language model not installed");
        using var language = new LocalLlamaModel(Options.Create(options), new EvalHost(root), NullLogger<LocalLlamaModel>.Instance, gate);
        var answer = await language.CompleteAsync(ClinicalAssistant.SystemPrompt, EvalCases.All[0].Ground().Facts, default);
        Assert.NotNull(ClinicalAssistant.Parse(answer));
        return (speech, EvalHost.GpuMemoryUsedMb(), language.Runtime);
    }

    /// <summary>Letters and digits only, one spelling per Arabic letter family, so WER measures words and not spelling style.</summary>
    private static string Fold(string s)
    {
        var t = Regex.Replace(s.ToLowerInvariant(), "[\u064B-\u0652\u0640]", "").Replace('أ', 'ا').Replace('إ', 'ا').Replace('آ', 'ا').Replace('ى', 'ي').Replace('ة', 'ه');
        return Regex.Replace(Regex.Replace(t, @"[^\p{L}\p{N}]+", " "), @"\s+", " ").Trim();
    }

    private static (int Errors, int Words) WordErrors(string reference, string heard)
    {
        var (a, b) = (Fold(reference).Split(' '), Fold(heard).Split(' ', StringSplitOptions.RemoveEmptyEntries));
        var row = Enumerable.Range(0, b.Length + 1).ToArray();
        for (var i = 1; i <= a.Length; i++)
        {
            var diagonal = row[0];
            row[0] = i;
            for (var j = 1; j <= b.Length; j++)
            {
                var next = Math.Min(Math.Min(row[j], row[j - 1]) + 1, diagonal + (a[i - 1] == b[j - 1] ? 0 : 1));
                (diagonal, row[j]) = (row[j], next);
            }
        }
        return (row[^1], a.Length);
    }
}
