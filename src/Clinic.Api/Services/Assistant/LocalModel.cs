using System.Text;
using LLama;
using LLama.Common;
using LLama.Sampling;

namespace Clinic.Api.Services.Assistant;

public sealed class AssistantOptions
{
    public const string Section = "Assistant";
    public bool Enabled { get; set; } = true;
    /// <summary>"Local" (default): the model below, inside this process. "OpenAiCompatible": the server in <see cref="Server"/>.</summary>
    public string Provider { get; set; } = "Local";
    public bool UsesServer => string.Equals(Provider, "OpenAiCompatible", StringComparison.OrdinalIgnoreCase);
    public AssistantServerOptions Server { get; set; } = new();
    /// <summary>GGUF model file. Relative paths resolve from the repository root (two levels above the API project).</summary>
    public string ModelPath { get; set; } = "models/qwen2.5-1.5b-instruct-q4_k_m.gguf";
    public string ModelName { get; set; } = "Qwen2.5-1.5B-Instruct (Q4_K_M, local)";
    public int ContextSize { get; set; } = 8192;
    public int MaxTokens { get; set; } = 900;
    public int Threads { get; set; } = 0;
    /// <summary>Generations allowed at the same time (each uses its own context; CPU-bound, so 1 is right for a laptop).</summary>
    public int MaxConcurrent { get; set; } = 1;
    /// <summary>How long a request waits for a free slot before answering "busy".</summary>
    public int QueueTimeoutSeconds { get; set; } = 180;
    /// <summary>
    /// "Auto" (default): offload to a GPU through llama.cpp's Vulkan backend when the driver offers one, otherwise CPU.
    /// "Off": CPU only. Read once per process, before the native library loads.
    /// </summary>
    public string Gpu { get; set; } = "Auto";
    /// <summary>Layers to offload when a GPU is used (99 = all; Qwen2.5-1.5B has 29).</summary>
    public int GpuLayers { get; set; } = 99;
    public bool GpuEnabled => !string.Equals(Gpu, "Off", StringComparison.OrdinalIgnoreCase);
}

/// <summary>
/// The JSON shape an answer must have: a GBNF grammar for the local model and the same shape as a JSON schema for a
/// configured server. <paramref name="MaxTokens"/> limits the answer (0 = the configured limit).
/// </summary>
public sealed record OutputFormat(string Name, string Grammar, string Schema, int MaxTokens = 0);

/// <summary>Whether the provider can be used right now, in words for the clinical lead.</summary>
public sealed record ProviderHealth(bool Ok, string Message);

/// <summary>
/// A text-generation model: <see cref="LocalLlamaModel"/> by default, or <see cref="OpenAiCompatibleModel"/> when configured.
/// Every caller checks the answer itself, so the safety rules do not depend on the provider.
/// </summary>
public interface IAssistantModel
{
    string Name { get; }
    /// <summary>True when the assistant is enabled and the model is installed or the server correctly configured.</summary>
    bool IsAvailable { get; }
    /// <summary>Why it is not available.</summary>
    string? Unavailable => IsAvailable ? null : "The local AI model is not installed on this server.";
    /// <summary>True when text is sent to another computer.</summary>
    bool External => false;
    Task<ProviderHealth> HealthAsync(CancellationToken ct) =>
        Task.FromResult(new ProviderHealth(IsAvailable, Unavailable ?? (Runtime is { } r ? $"Ready on {r}." : "Installed. It loads with the first request.")));
    /// <summary>Where generation actually runs, as reported by llama.cpp after loading ("GPU · …" or "CPU"); null before the first load.</summary>
    string? Runtime => null;
    /// <param name="format">Null: the visit note (<see cref="ClinicalAssistant"/>).</param>
    Task<string> CompleteAsync(string system, string user, CancellationToken ct, OutputFormat? format = null);
}

/// <summary>
/// Process-wide llama.cpp setup: which native backend may load (Vulkan GPU or CPU, with fallback to CPU when the GPU
/// library cannot load), and a log hook that records what llama.cpp reports about GPU offload. GPU use is claimed only
/// from that report, never assumed.
/// </summary>
public static partial class LlamaRuntime
{
    private static int _configured;
    private static ILogger? _log;
    public static string? Device { get; private set; }
    public static int OffloadedLayers { get; private set; }
    public static int TotalLayers { get; private set; }
    public static string? Library { get; private set; }
    /// <summary>llama.cpp's own lines about devices and offload from the last load (for the log and the evaluation report).</summary>
    public static System.Collections.Concurrent.ConcurrentQueue<string> LoadLog { get; } = new();

    [System.Text.RegularExpressions.GeneratedRegex(@"offloaded (\d+)/(\d+) layers to GPU")]
    private static partial System.Text.RegularExpressions.Regex Offloaded();

    /// <summary>"llama_prepare_model_devices: using device Vulkan1 (NVIDIA GeForce RTX 4050 Laptop GPU) …".</summary>
    [System.Text.RegularExpressions.GeneratedRegex(@"using device \S+ \((.+?)\)")]
    private static partial System.Text.RegularExpressions.Regex VulkanDevice();

    [System.Text.RegularExpressions.GeneratedRegex(@"ggml_vulkan: \d+ =|using device|offloaded|buffer size")]
    private static partial System.Text.RegularExpressions.Regex Notable();

    public static void Configure(AssistantOptions options, ILogger log)
    {
        if (Interlocked.Exchange(ref _configured, 1) == 1) return;
        _log = log;
        var all = LLama.Native.NativeLibraryConfig.All;
        all.WithAutoFallback(true);
        if (!options.GpuEnabled) all.WithSelectingPolicy(new CpuOnlyPolicy());
        all.WithLogCallback(Observe);
        try
        {
            LLama.Native.NativeLibraryConfig.LLama.DryRun(out var lib);
            Library = lib?.Metadata?.ToString();
        }
        catch (Exception ex) { log.LogWarning(ex, "Could not inspect the llama.cpp native library"); }
    }

    /// <summary>Clears the per-load offload report (one model per process).</summary>
    public static void ResetLoadReport() { OffloadedLayers = 0; TotalLayers = 0; Device = null; LoadLog.Clear(); }

    public static string Describe() => OffloadedLayers > 0
        ? $"GPU · Vulkan · {Device ?? "unknown device"} · {OffloadedLayers}/{TotalLayers} layers"
        : "CPU";

    /// <summary>Receives llama.cpp's log lines (public so the parsing can be tested without a GPU).</summary>
    public static void Observe(LLama.Native.LLamaLogLevel level, string message)
    {
        if (Notable().IsMatch(message) && LoadLog.Count < 40) LoadLog.Enqueue(message.TrimEnd());
        if (VulkanDevice().Match(message) is { Success: true } d) Device = d.Groups[1].Value.Trim();
        if (Offloaded().Match(message) is { Success: true } m)
        {
            OffloadedLayers = int.Parse(m.Groups[1].Value);
            TotalLayers = int.Parse(m.Groups[2].Value);
        }
        if (level == LLama.Native.LLamaLogLevel.Error) _log?.LogWarning("llama.cpp: {Message}", message.TrimEnd());
    }

    /// <summary>The default choice of native library without any GPU build.</summary>
    private sealed class CpuOnlyPolicy : LLama.Abstractions.INativeLibrarySelectingPolicy
    {
        public IEnumerable<LLama.Abstractions.INativeLibrary> Apply(LLama.Native.NativeLibraryConfig.Description description, LLama.Native.SystemInfo systemInfo, LLama.Native.NativeLogConfig.LLamaLogCallback? logCallback = null) =>
            new LLama.Native.DefaultNativeLibrarySelectingPolicy().Apply(description, systemInfo, logCallback)
                .Where(l => l.Metadata is not { UseVulkan: true } and not { UseCuda: true });
    }
}

public sealed class AssistantUnavailableException(string message) : Exception(message);

/// <summary>
/// Runs an open-weights model in-process with llama.cpp (LLamaSharp; Vulkan GPU when available, else CPU). No network calls, no paid service:
/// prompts and answers never leave this machine. Weights load lazily on first use and stay in memory.
/// Concurrency is limited by <see cref="AssistantOptions.MaxConcurrent"/> (default 1).
/// </summary>
public sealed class LocalLlamaModel : IAssistantModel, IDisposable
{
    private readonly AssistantOptions _options;
    private readonly string _path;
    private readonly ILogger<LocalLlamaModel> _log;
    private readonly SemaphoreSlim _gate;
    private readonly SemaphoreSlim _load = new(1, 1);
    private readonly InferenceGate? _shared;
    private LLamaWeights? _weights;
    private ModelParams? _params;

    public LocalLlamaModel(Microsoft.Extensions.Options.IOptions<AssistantOptions> options, IHostEnvironment env, ILogger<LocalLlamaModel> log, InferenceGate? shared = null)
    {
        _options = options.Value;
        _gate = new SemaphoreSlim(Math.Max(1, _options.MaxConcurrent));
        _log = log;
        _shared = shared;
        _path = Path.IsPathRooted(_options.ModelPath)
            ? _options.ModelPath
            : Path.GetFullPath(Path.Combine(env.ContentRootPath, "..", "..", _options.ModelPath));
    }

    public string Name => _options.ModelName;

    public bool IsAvailable => _options.Enabled && File.Exists(_path);

    public string? Runtime { get; private set; }

    public async Task<string> CompleteAsync(string system, string user, CancellationToken ct, OutputFormat? format = null)
    {
        if (!IsAvailable) throw new AssistantUnavailableException("The local AI model is not installed on this server.");
        if (!await _gate.WaitAsync(TimeSpan.FromSeconds(_options.QueueTimeoutSeconds), ct))
            throw new AssistantUnavailableException("The assistant is busy with another request. Try again in a moment.");
        IDisposable? lease = null;
        try
        {
            // The speech model shares this GPU and CPU: only one of them works at a time.
            if (_shared is not null)
                lease = await _shared.EnterAsync(TimeSpan.FromSeconds(_options.QueueTimeoutSeconds), ct)
                    ?? throw new AssistantUnavailableException("The local AI is busy with another request. Try again in a moment.");
            await _load.WaitAsync(ct);
            try
            {
                if (_weights is null)
                {
                    LlamaRuntime.Configure(_options, _log);
                    LlamaRuntime.ResetLoadReport();
                    _params = Params(_options.GpuEnabled ? _options.GpuLayers : 0);
                    _log.LogInformation("Loading local assistant model {Model} (GPU {Gpu}, native {Library})", _options.ModelName, _options.Gpu, LlamaRuntime.Library);
                    try { _weights = await LLamaWeights.LoadFromFileAsync(_params, ct); }
                    catch (Exception ex) when (_params.GpuLayerCount > 0 && ex is not OperationCanceledException)
                    {
                        // A GPU that cannot hold the model (or a broken driver) must not take the assistant down: retry on the CPU.
                        _log.LogWarning(ex, "Loading the model on the GPU failed; using the CPU");
                        LlamaRuntime.ResetLoadReport();
                        _params = Params(0);
                        _weights = await LLamaWeights.LoadFromFileAsync(_params, ct);
                    }
                    Runtime = LlamaRuntime.Describe();
                    _log.LogInformation("Local assistant model runs on {Runtime}", Runtime);
                }
            }
            finally { _load.Release(); }

            var executor = new StatelessExecutor(_weights, _params!);
            // Qwen2.5 chat format.
            var prompt = $"<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n";
            var inference = new InferenceParams
            {
                MaxTokens = format is { MaxTokens: > 0 } f ? Math.Min(f.MaxTokens, _options.MaxTokens) : _options.MaxTokens,
                AntiPrompts = ["<|im_end|>", "<|endoftext|>"],
                // Grammar-constrained decoding: the model can only emit the exact JSON shape we expect.
                SamplingPipeline = new DefaultSamplingPipeline { Temperature = 0.2f, TopP = 0.9f, Seed = 42, Grammar = new Grammar(format?.Grammar ?? JsonGrammar, "root") },
            };
            var sb = new StringBuilder();
            await foreach (var piece in executor.InferAsync(prompt, inference, ct)) sb.Append(piece);
            return sb.ToString().Replace("<|im_end|>", "").Trim();
        }
        finally
        {
            lease?.Dispose();
            _gate.Release();
        }
    }

    private ModelParams Params(int gpuLayers) => new(_path)
    {
        ContextSize = (uint)_options.ContextSize,
        GpuLayerCount = gpuLayers,
        Threads = _options.Threads > 0 ? _options.Threads : Math.Max(2, Environment.ProcessorCount / 2),
    };

    /// <summary>
    /// GBNF grammar for the assistant's JSON answer (fixed keys; lists are lists of strings). Lists are capped (10 missing
    /// items, one per tracked field; 4 questions): the evaluation caught the model repeating list items until the token
    /// limit cut the JSON off.
    /// </summary>
    private const string JsonGrammar = """
        root ::= "{" ws "\"summary\":" ws str "," ws "\"subjective\":" ws str "," ws "\"objective\":" ws str "," ws "\"assessment\":" ws str "," ws "\"plan\":" ws str "," ws "\"patientReported\":" ws arr8 "," ws "\"missingInformation\":" ws arr10 "," ws "\"suggestedQuestions\":" ws arr4 ws "}"
        arr10 ::= "[" ws ( str more9 )? ws "]"
        more9 ::= ( "," ws str more8 )?
        more8 ::= ( "," ws str more7 )?
        more7 ::= ( "," ws str more6 )?
        more6 ::= ( "," ws str more5 )?
        more5 ::= ( "," ws str more4 )?
        more4 ::= ( "," ws str more3 )?
        more3 ::= ( "," ws str more2 )?
        more2 ::= ( "," ws str more1 )?
        more1 ::= ( "," ws str )?
        arr8 ::= "[" ws ( str more7 )? ws "]"
        arr4 ::= "[" ws ( str more3 )? ws "]"
        str ::= "\"" ( [^"\\\x7F\x00-\x1F] | "\\" ["\\/bfnrt] )* "\"" ws
        ws ::= ([ \t\n] ws)?
        """;
    public void Dispose() => _weights?.Dispose();
}
