using System.Text.RegularExpressions;
using Clinic.Api.Services.Assistant;
using Whisper.net;
using Whisper.net.LibraryLoader;
using Whisper.net.Logger;

namespace Clinic.Api.Services.Speech;

public sealed class SpeechOptions
{
    public const string Section = "Speech";
    public bool Enabled { get; set; } = true;
    /// <summary>GGML model file. Relative paths resolve from the repository root (two levels above the API project).</summary>
    public string ModelPath { get; set; } = "models/ggml-large-v3-turbo-q5_0.bin";
    public string ModelName { get; set; } = "Whisper large-v3-turbo (Q5_0, local)";
    /// <summary>"Auto": a graphics card (Vulkan) when there is one with room, otherwise CPU. "Off": CPU only. Read once per process.</summary>
    public string Gpu { get; set; } = "Auto";
    /// <summary>GPU memory the model needs while working; with less free, the CPU is used.</summary>
    public int GpuMemoryMb { get; set; } = 1500;
    public int Threads { get; set; } = 0;
    /// <summary>Longest conversation recording.</summary>
    public int MaxConversationSeconds { get; set; } = 300;
    /// <summary>Longest charting recording.</summary>
    public int MaxChartSeconds { get; set; } = 60;
    /// <summary>The model leaves memory after this long without use, so the language model has the GPU to itself (0 = keep).</summary>
    public int UnloadAfterMinutes { get; set; } = 5;
    /// <summary>How long a request waits while another model is working before answering "busy".</summary>
    public int QueueTimeoutSeconds { get; set; } = 120;
    public bool GpuEnabled => !string.Equals(Gpu, "Off", StringComparison.OrdinalIgnoreCase);
}

public enum SpeechPurpose { Conversation, Chart }

/// <summary>One recognised piece of speech. <c>Unsure</c>: the model itself had low confidence, so it needs a closer look.</summary>
public sealed record SpeechLine(string Text, double Start, double End, bool Unsure);

public sealed record SpeechResult(IReadOnlyList<SpeechLine> Lines, string? Language);

/// <summary>Speech-to-text. Production uses only <see cref="LocalWhisperModel"/> (on this server, no network).</summary>
public interface ISpeechModel
{
    /// <summary>Gets the model ready in the background, so the first recording does not wait for it.</summary>
    void WarmUp() { }
    string Name { get; }
    bool IsAvailable { get; }
    /// <summary>Where recognition runs, as reported by whisper.cpp after loading; null before the first use.</summary>
    string? Runtime => null;
    /// <param name="language">"ar", "en" or "auto".</param>
    Task<SpeechResult> TranscribeAsync(float[] samples, string language, SpeechPurpose purpose, CancellationToken ct);
}

/// <summary>
/// OpenAI Whisper through whisper.cpp (Whisper.net), in-process: Vulkan GPU when usable, else CPU. Audio exists only in
/// memory for the length of one request. Neither audio nor recognised text is ever logged.
/// </summary>
public sealed partial class LocalWhisperModel : ISpeechModel, IDisposable
{
    /// <summary>Vocabulary hints for the recogniser. They bias spelling only; nothing here is a fact about a patient.</summary>
    private const string EnglishConversation = "What brings you in today? I have tooth pain. Any swelling, bleeding gums, allergy, root canal, crown, filling?";
    private const string ArabicConversation = "إيه اللي تاعبك؟ سناني بتوجعني. عندك حساسية؟ ضرس، لثة، حشو، خلع، عصب، تورم، root canal.";
    private const string EnglishChart = "Dental charting with FDI numbers. Tooth 36, occlusal caries. Tooth 46, mesial occlusal composite filling, existing. Tooth 11, distal fracture. Tooth 48, missing. Tooth 26, root canal treatment, planned. Buccal, lingual, palatal, cervical, amalgam, crown, extraction.";
    private const string ArabicChart = "تسجيل الأسنان. سن 36 تسوس إطباقي. سن 46 حشو كومبوزيت أنسي موجود. سن 11 كسر. سن 48 مفقود. سن 26 علاج عصب مخطط. وحشي، خدي، لساني، تاج، خلع.";

    private static int _runtimeConfigured;
    /// <summary>GPUs as whisper.cpp lists them, in its own order ("Discrete" = the card has its own memory).</summary>
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<int, (string Name, bool Discrete)> Devices = new();
    private static volatile int _usedDevice = -1;
    private static ILogger? _staticLog;
    /// <summary>whisper.cpp's own lines about devices and buffers from the last load (evaluation report).</summary>
    public static System.Collections.Concurrent.ConcurrentQueue<string> LoadLog { get; } = new();

    private readonly SpeechOptions _options;
    private readonly string _path;
    private readonly ILogger<LocalWhisperModel> _log;
    private readonly InferenceGate _gate;
    private readonly Timer _idle;
    private WhisperFactory? _factory;
    private DateTime _lastUse = DateTime.UtcNow;
    private int _warming;
    private bool _gpuFailed;
    /// <summary>The GPU the model was opened for; null = CPU.</summary>
    private int? _opened;

    public LocalWhisperModel(Microsoft.Extensions.Options.IOptions<SpeechOptions> options, IHostEnvironment env, ILogger<LocalWhisperModel> log, InferenceGate gate)
    {
        (_options, _log, _gate) = (options.Value, log, gate);
        _path = Path.IsPathRooted(_options.ModelPath) ? _options.ModelPath : Path.GetFullPath(Path.Combine(env.ContentRootPath, "..", "..", _options.ModelPath));
        _idle = new Timer(_ => _ = UnloadIdleAsync(), null, TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(1));
    }

    public string Name => _options.ModelName;
    public bool IsAvailable => _options.Enabled && File.Exists(_path);
    public string? Runtime { get; private set; }

    /// <summary>
    /// Loads the model and runs it once on silence. The graphics driver prepares itself the first time a program uses it:
    /// about a minute once per computer, after that a few seconds.
    /// </summary>
    public void WarmUp()
    {
        if (!IsAvailable || _factory is not null || Interlocked.Exchange(ref _warming, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try { await TranscribeAsync(new float[WavAudio.SampleRate], "en", SpeechPurpose.Chart, CancellationToken.None); }
            catch (Exception ex) { _log.LogWarning("Preparing the speech model failed ({Error}); it is tried again with the next recording", ex.GetType().Name); }
            finally { Volatile.Write(ref _warming, 0); }
        });
    }

    public async Task<SpeechResult> TranscribeAsync(float[] samples, string language, SpeechPurpose purpose, CancellationToken ct)
    {
        if (!IsAvailable) throw new AssistantUnavailableException("The local speech model is not installed on this server.");
        using var lease = await _gate.EnterAsync(TimeSpan.FromSeconds(_options.QueueTimeoutSeconds), ct)
            ?? throw new AssistantUnavailableException("The local AI is busy with another request. Try again in a moment.");
        Load();
        try { return await RunAsync(samples, language, purpose, ct); }
        catch (Exception ex) when (_opened is not null && ex is not OperationCanceledException)
        {
            // Out of GPU memory or a driver problem: the recording is still here, so do it once more on the CPU.
            _log.LogWarning("Speech recognition failed on the GPU ({Error}); using the CPU", ex.GetType().Name);
            _gpuFailed = true;
            Unload();
            Load();
            return await RunAsync(samples, language, purpose, ct);
        }
        finally { _lastUse = DateTime.UtcNow; }
    }

    private async Task<SpeechResult> RunAsync(float[] samples, string language, SpeechPurpose purpose, CancellationToken ct)
    {
        // "auto": the language is recognised per utterance, because the model would translate whichever language it did not pick.
        var parts = language is "ar" or "en" ? [(0, samples.Length, language)] : await LanguagesAsync(samples, ct);
        var segments = new List<SpeechText.Segment>();
        foreach (var (start, length, lang) in parts)
        {
            var hint = (purpose, lang) switch
            {
                (SpeechPurpose.Chart, "ar") => ArabicChart,
                (SpeechPurpose.Chart, _) => EnglishChart,
                (_, "ar") => ArabicConversation,
                _ => EnglishConversation,
            };
            await using var processor = Builder().WithLanguage(lang).WithPrompt(hint).Build();
            var offset = start / (double)WavAudio.SampleRate;
            await foreach (var s in processor.ProcessAsync(length == samples.Length ? samples : samples[start..(start + length)], ct))
                segments.Add(new(s.Text, offset + s.Start.TotalSeconds, offset + s.End.TotalSeconds, s.Probability));
            ct.ThrowIfCancellationRequested();
        }
        // Claimed only from whisper.cpp's own report, which it makes when recognition starts.
        Runtime = _usedDevice >= 0 ? $"GPU · Vulkan · {(Devices.TryGetValue(_usedDevice, out var d) ? d.Name : "unknown device")}" : "CPU";
        return new SpeechResult(SpeechText.Lines(segments), string.Join("+", parts.Select(p => p.Item3).Distinct().Order()));
    }

    private WhisperProcessorBuilder Builder() => _factory!.CreateBuilder()
        .WithThreads(_options.Threads > 0 ? _options.Threads : Math.Max(2, Environment.ProcessorCount / 2))
        .WithProbabilities().WithTemperature(0f).WithNoSpeechThreshold(0.6f);

    /// <summary>Arabic or English for each utterance; neighbours in the same language are recognised together.</summary>
    private async Task<List<(int Start, int Length, string Language)>> LanguagesAsync(float[] samples, CancellationToken ct)
    {
        // At most MaxUtterances language checks, so a long recording stays affordable on the CPU.
        var pieces = Utterances.Split(samples, Math.Max(1.5, WavAudio.Seconds(samples) / (_opened is null ? MaxUtterancesOnCpu : MaxUtterances)));
        var parts = new List<(int Start, int Length, string Language)>();
        await using var detector = Builder().WithLanguage("auto").Build();
        foreach (var (start, length) in pieces)
        {
            ct.ThrowIfCancellationRequested();
            var piece = samples[start..(start + length)];
            var (language, _) = await Task.Run(() => detector.DetectLanguageWithProbability(piece, Candidates), ct);
            language = language == "ar" ? "ar" : "en";
            if (parts.Count > 0 && parts[^1].Language == language && parts[^1].Length + length <= Utterances.MaxSeconds * WavAudio.SampleRate)
                parts[^1] = (parts[^1].Start, parts[^1].Length + length, language);
            else parts.Add((start, length, language));
        }
        return parts;
    }

    private const int MaxUtterances = 24, MaxUtterancesOnCpu = 10;
    private static readonly string[] Candidates = ["ar", "en"];

    /// <summary>Loads the model if needed (called while holding the gate).</summary>
    private void Load()
    {
        if (_factory is not null) return;
        if (Interlocked.Exchange(ref _runtimeConfigured, 1) == 0)
        {
            RuntimeOptions.RuntimeLibraryOrder = _options.GpuEnabled ? [RuntimeLibrary.Vulkan, RuntimeLibrary.Cpu] : [RuntimeLibrary.Cpu];
            LogProvider.AddLogger((level, message) => Observe(level, message));
        }
        _staticLog = _log;
        var gpu = _options.GpuEnabled && !_gpuFailed;
        if (gpu && InferenceGate.FreeGpuMemoryMb() is { } free && free < _options.GpuMemoryMb)
        {
            _log.LogInformation("Only {Free} MB of GPU memory is free; speech recognition uses the CPU this time", free);
            gpu = false;
        }
        try
        {
            _factory = Open(gpu ? GraphicsCard() ?? 0 : null);
            // whisper.cpp lists the GPUs only while loading, so the first load in a process may have picked the wrong one.
            if (gpu && GraphicsCard() is var card && card != _opened)
            {
                _factory.Dispose();
                _factory = Open(card);
            }
        }
        catch (Exception ex) when (gpu)
        {
            _log.LogWarning("Loading the speech model on the GPU failed ({Error}); using the CPU", ex.GetType().Name);
            _gpuFailed = true;
            _factory = Open(null);
        }
        _log.LogInformation("Speech model {Model} loaded ({Device})", _options.ModelName, _opened is { } o && Devices.TryGetValue(o, out var d) ? d.Name : "CPU");
    }

    private WhisperFactory Open(int? device)
    {
        LoadLog.Clear();
        (_opened, _usedDevice) = (device, -1);
        return WhisperFactory.FromPath(_path, new WhisperFactoryOptions { UseGpu = device is not null, GpuDevice = device ?? 0, UseFlashAttention = device is not null });
    }

    /// <summary>
    /// The first GPU with its own memory, or null. A chip built into the processor is not used: on the development laptop
    /// it needed twice as long as the CPU.
    /// </summary>
    private static int? GraphicsCard() => Devices.Where(d => d.Value.Discrete).Select(d => (int?)d.Key).Min();

    private void Unload() { _factory?.Dispose(); _factory = null; }

    private async Task UnloadIdleAsync()
    {
        if (_options.UnloadAfterMinutes <= 0 || _factory is null || DateTime.UtcNow - _lastUse < TimeSpan.FromMinutes(_options.UnloadAfterMinutes)) return;
        using var lease = await _gate.EnterAsync(TimeSpan.Zero, CancellationToken.None);
        if (lease is null || _factory is null) return;
        Unload();
        _log.LogInformation("Speech model unloaded after {Minutes} idle minutes", _options.UnloadAfterMinutes);
    }

    [GeneratedRegex(@"whisper_backend_init_gpu: using Vulkan(\d+)", RegexOptions.IgnoreCase)]
    private static partial Regex GpuBackend();
    /// <summary>"ggml_vulkan: 1 = NVIDIA GeForce RTX 4050 Laptop GPU (NVIDIA) | uma: 0 | …" (uma 0 = own memory).</summary>
    [GeneratedRegex(@"ggml_vulkan: (\d+) = (.+?) \([^|]*\) \| uma: (\d)", RegexOptions.IgnoreCase)]
    private static partial Regex VulkanDevice();
    [GeneratedRegex(@"ggml_vulkan|backend|buffer size|use gpu|gpu_device|device \d", RegexOptions.IgnoreCase)]
    private static partial Regex Notable();

    /// <summary>GPU use is claimed only from whisper.cpp's own log (device and backend lines carry no clinical content).</summary>
    public static void Observe(WhisperLogLevel level, string? message)
    {
        if (string.IsNullOrEmpty(message)) return;
        if (Notable().IsMatch(message) && LoadLog.Count < 60) LoadLog.Enqueue(message.TrimEnd());
        if (VulkanDevice().Match(message) is { Success: true } d) Devices[int.Parse(d.Groups[1].Value)] = (d.Groups[2].Value.Trim(), d.Groups[3].Value == "0");
        if (GpuBackend().Match(message) is { Success: true } g) _usedDevice = int.Parse(g.Groups[1].Value);
        if (level == WhisperLogLevel.Error) _staticLog?.LogWarning("whisper.cpp reported an error while loading or running");
    }

    public void Dispose() { _idle.Dispose(); Unload(); }
}
