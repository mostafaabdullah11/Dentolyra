using System.Text;
using LLama;
using LLama.Common;
using LLama.Sampling;

namespace Clinic.Api.Services.Assistant;

public sealed class AssistantOptions
{
    public const string Section = "Assistant";
    public bool Enabled { get; set; } = true;
    /// <summary>GGUF model file. Relative paths resolve from the repository root (two levels above the API project).</summary>
    public string ModelPath { get; set; } = "models/qwen2.5-1.5b-instruct-q4_k_m.gguf";
    public string ModelName { get; set; } = "Qwen2.5-1.5B-Instruct (Q4_K_M, local)";
    public int ContextSize { get; set; } = 4096;
    public int MaxTokens { get; set; } = 700;
    public int Threads { get; set; } = 0;
    /// <summary>Generations allowed at the same time (each uses its own context; CPU-bound, so 1 is right for a laptop).</summary>
    public int MaxConcurrent { get; set; } = 1;
    /// <summary>How long a request waits for a free slot before answering "busy".</summary>
    public int QueueTimeoutSeconds { get; set; } = 180;
}

/// <summary>A text-generation model. Production uses only <see cref="LocalLlamaModel"/>.</summary>
public interface IAssistantModel
{
    string Name { get; }
    /// <summary>True when the model file exists and the assistant is enabled.</summary>
    bool IsAvailable { get; }
    Task<string> CompleteAsync(string system, string user, CancellationToken ct);
}

public sealed class AssistantUnavailableException(string message) : Exception(message);

/// <summary>
/// Runs an open-weights model in-process with llama.cpp (LLamaSharp, CPU). No network calls, no paid service:
/// prompts and answers never leave this machine. Weights load lazily on first use and stay in memory.
/// Concurrency is limited by <see cref="AssistantOptions.MaxConcurrent"/> (default 1: CPU-bound).
/// </summary>
public sealed class LocalLlamaModel : IAssistantModel, IDisposable
{
    private readonly AssistantOptions _options;
    private readonly string _path;
    private readonly ILogger<LocalLlamaModel> _log;
    private readonly SemaphoreSlim _gate;
    private readonly SemaphoreSlim _load = new(1, 1);
    private LLamaWeights? _weights;
    private ModelParams? _params;

    public LocalLlamaModel(Microsoft.Extensions.Options.IOptions<AssistantOptions> options, IHostEnvironment env, ILogger<LocalLlamaModel> log)
    {
        _options = options.Value;
        _gate = new SemaphoreSlim(Math.Max(1, _options.MaxConcurrent));
        _log = log;
        _path = Path.IsPathRooted(_options.ModelPath)
            ? _options.ModelPath
            : Path.GetFullPath(Path.Combine(env.ContentRootPath, "..", "..", _options.ModelPath));
    }

    public string Name => _options.ModelName;

    public bool IsAvailable => _options.Enabled && File.Exists(_path);

    public async Task<string> CompleteAsync(string system, string user, CancellationToken ct)
    {
        if (!IsAvailable) throw new AssistantUnavailableException("The local AI model is not installed on this server.");
        if (!await _gate.WaitAsync(TimeSpan.FromSeconds(_options.QueueTimeoutSeconds), ct))
            throw new AssistantUnavailableException("The assistant is busy with another request. Try again in a moment.");
        try
        {
            await _load.WaitAsync(ct);
            try
            {
                if (_weights is null)
                {
                    _params = new ModelParams(_path)
                    {
                        ContextSize = (uint)_options.ContextSize,
                        GpuLayerCount = 0, // CPU only: works on any machine
                        Threads = _options.Threads > 0 ? _options.Threads : Math.Max(2, Environment.ProcessorCount / 2),
                    };
                    _log.LogInformation("Loading local assistant model {Model}", _options.ModelName);
                    _weights = await LLamaWeights.LoadFromFileAsync(_params, ct);
                }
            }
            finally { _load.Release(); }

            var executor = new StatelessExecutor(_weights, _params!);
            // Qwen2.5 chat format.
            var prompt = $"<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n";
            var inference = new InferenceParams
            {
                MaxTokens = _options.MaxTokens,
                AntiPrompts = ["<|im_end|>", "<|endoftext|>"],
                // Grammar-constrained decoding: the model can only emit the exact JSON shape we expect.
                SamplingPipeline = new DefaultSamplingPipeline { Temperature = 0.2f, TopP = 0.9f, Seed = 42, Grammar = new Grammar(JsonGrammar, "root") },
            };
            var sb = new StringBuilder();
            await foreach (var piece in executor.InferAsync(prompt, inference, ct)) sb.Append(piece);
            return sb.ToString().Replace("<|im_end|>", "").Trim();
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>GBNF grammar for the assistant's JSON answer (fixed keys; lists are lists of strings).</summary>
    private const string JsonGrammar = """
        root ::= "{" ws "\"summary\":" ws str "," ws "\"subjective\":" ws str "," ws "\"objective\":" ws str "," ws "\"assessment\":" ws str "," ws "\"plan\":" ws str "," ws "\"missingInformation\":" ws arr "," ws "\"suggestedQuestions\":" ws arr ws "}"
        arr ::= "[" ws ( str ( "," ws str )* )? ws "]"
        str ::= "\"" ( [^"\\\x7F\x00-\x1F] | "\\" ["\\/bfnrt] )* "\"" ws
        ws ::= ([ \t\n] ws)?
        """;
    public void Dispose() => _weights?.Dispose();
}
