using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;

namespace Clinic.Api.Services.Assistant;

/// <summary>
/// An optional server with the OpenAI chat API (a local llama.cpp, Ollama or vLLM server, or an outside service).
/// Configured only on the server (settings or environment variables), never in the app.
/// </summary>
public sealed class AssistantServerOptions
{
    /// <summary>Address up to and including the version, e.g. "http://localhost:8081/v1".</summary>
    public string BaseUrl { get; set; } = "";
    public string Model { get; set; } = "";
    /// <summary>Optional. Set it as an environment variable (Assistant__Server__ApiKey); it is never shown or logged.</summary>
    public string ApiKey { get; set; } = "";
    public int TimeoutSeconds { get; set; } = 120;
    /// <summary>"json_schema" (default) or "json_object" for servers that do not know schemas.</summary>
    public string ResponseFormat { get; set; } = "json_schema";
    /// <summary>Must be true before anything is sent to another computer.</summary>
    public bool AllowExternalPatientData { get; set; }
    /// <summary>Who approved sending clinical text to that service, when, and on what basis. Required with the switch above.</summary>
    public string PrivacyApproval { get; set; } = "";
}

/// <summary>
/// The same prompts, answer shapes and checks as the local model, sent to a configured server. Another computer is
/// refused unless the connection is encrypted and sending clinical text there was switched on with a recorded approval.
/// There is no silent change of provider: when this server fails, the dentist is told and nothing is sent elsewhere.
/// </summary>
public sealed class OpenAiCompatibleModel : IAssistantModel, IDisposable
{
    public const int MinApprovalLength = 10;
    private const int MaxAnswerBytes = 1_000_000;
    private readonly AssistantOptions _options;
    private readonly AssistantServerOptions _server;
    private readonly ILogger<OpenAiCompatibleModel> _log;
    private readonly SemaphoreSlim _gate;
    private readonly HttpClient? _http;

    public OpenAiCompatibleModel(Microsoft.Extensions.Options.IOptions<AssistantOptions> options, ILogger<OpenAiCompatibleModel> log)
    {
        _options = options.Value;
        _server = _options.Server;
        _log = log;
        _gate = new SemaphoreSlim(Math.Max(1, _options.MaxConcurrent));
        (Unavailable, var address) = Check(_options);
        External = address is { IsLoopback: false };
        // The name goes into audits and onto saved texts, so it says where the text was written.
        Name = address is null ? "AI server" : $"{_server.Model} ({(External ? address.Host : "server on this computer")})";
        if (Unavailable is not null) { _log.LogWarning("The AI server is not used: {Reason}", Unavailable); return; }
        if (External) _log.LogWarning("The AI assistant sends clinical text without names to {Host}. Approval: {Approval}", address!.Host, _server.PrivacyApproval.Trim());
        // No redirects (they could lead to another host) and no system proxy for a server on this computer.
        _http = new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = External, UseCookies = false, ConnectTimeout = TimeSpan.FromSeconds(10) })
        {
            BaseAddress = address, Timeout = Timeout.InfiniteTimeSpan, MaxResponseContentBufferSize = MaxAnswerBytes,
        };
        if (_server.ApiKey.Trim() is { Length: > 0 } key) _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", key);
    }

    public string Name { get; }
    public bool External { get; }
    public string? Unavailable { get; }
    public bool IsAvailable => Unavailable is null;
    public string? Runtime => null;

    /// <summary>Why the configuration may not be used, or null and the address.</summary>
    public static (string? Problem, Uri? Address) Check(AssistantOptions options)
    {
        var s = options.Server;
        if (!options.Enabled) return ("The AI assistant is switched off.", null);
        if (!Uri.TryCreate(s.BaseUrl.Trim().TrimEnd('/') + "/", UriKind.Absolute, out var url) || url.Scheme is not ("http" or "https") || url.UserInfo.Length > 0 || url.Query.Length > 0)
            return ("The address of the AI server is missing or not valid.", null);
        if (string.IsNullOrWhiteSpace(s.Model)) return ("The model of the AI server is not configured.", url);
        if (s.ApiKey.Any(c => char.IsControl(c) || c > 126)) return ("The access key of the AI server is not valid.", url);
        if (s.ResponseFormat is not ("json_schema" or "json_object")) return ("The response format of the AI server must be json_schema or json_object.", url);
        if (url.IsLoopback) return (null, url);
        if (url.Scheme != "https") return ("The AI server is on another computer and the connection is not encrypted (https).", url);
        if (!s.AllowExternalPatientData || s.PrivacyApproval.Trim().Length < MinApprovalLength)
            return ("The AI server is on another computer. Sending clinical text there has not been approved.", url);
        return (null, url);
    }

    public async Task<string> CompleteAsync(string system, string user, CancellationToken ct, OutputFormat? format = null)
    {
        if (Unavailable is { } reason) throw new AssistantUnavailableException(reason);
        if (!await _gate.WaitAsync(TimeSpan.FromSeconds(_options.QueueTimeoutSeconds), ct))
            throw new AssistantUnavailableException("The assistant is busy with another request. Try again in a moment.");
        try
        {
            object responseFormat = _server.ResponseFormat == "json_object" ? new { type = "json_object" }
                : new { type = "json_schema", json_schema = new { name = format?.Name ?? "visit_note", strict = true, schema = JsonSerializer.Deserialize<JsonElement>(format?.Schema ?? NoteSchema) } };
            var maxTokens = format is { MaxTokens: > 0 } f ? Math.Min(f.MaxTokens, _options.MaxTokens) : _options.MaxTokens;
            using var request = new HttpRequestMessage(HttpMethod.Post, "chat/completions")
            {
                Content = JsonContent.Create(new
                {
                    model = _server.Model, stream = false, temperature = 0.2, seed = 42, max_tokens = maxTokens, response_format = responseFormat,
                    messages = new[] { new { role = "system", content = system }, new { role = "user", content = user } },
                }),
            };
            using var answer = await SendAsync(request, TimeSpan.FromSeconds(Math.Clamp(_server.TimeoutSeconds, 1, 600)), ct);
            if (answer.RootElement.ValueKind == JsonValueKind.Object && answer.RootElement.TryGetProperty("choices", out var c) && c.ValueKind == JsonValueKind.Array && c.GetArrayLength() > 0
                && c[0].TryGetProperty("message", out var m) && m.TryGetProperty("content", out var text) && text.ValueKind == JsonValueKind.String)
                return text.GetString()!.Trim();
            throw new AssistantUnavailableException("The AI server sent an answer that could not be read.");
        }
        finally { _gate.Release(); }
    }

    /// <summary>Asks the server for its models. No clinical text is sent.</summary>
    public async Task<ProviderHealth> HealthAsync(CancellationToken ct)
    {
        if (Unavailable is { } reason) return new(false, reason);
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, "models");
            using var answer = await SendAsync(request, TimeSpan.FromSeconds(Math.Clamp(_server.TimeoutSeconds, 1, 10)), ct);
            var models = answer.RootElement.ValueKind == JsonValueKind.Object && answer.RootElement.TryGetProperty("data", out var d) && d.ValueKind == JsonValueKind.Array
                ? d.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.Object && x.TryGetProperty("id", out var id) ? id.ToString() : "").ToList() : [];
            return models.Count == 0 || models.Contains(_server.Model) ? new(true, "The AI server answers.") : new(false, "The AI server answers but does not offer the configured model.");
        }
        catch (AssistantUnavailableException ex) { return new(false, ex.Message); }
    }

    /// <summary>One request. Errors name the problem, never the server's text (it may repeat the prompt) or the key.</summary>
    private async Task<JsonDocument> SendAsync(HttpRequestMessage request, TimeSpan timeout, CancellationToken ct)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(timeout);
        try
        {
            using var response = await _http!.SendAsync(request, limit.Token);
            if (response.IsSuccessStatusCode) return JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(limit.Token));
            _log.LogWarning("The AI server answered with status {Status}", (int)response.StatusCode);
            throw new AssistantUnavailableException(response.StatusCode switch
            {
                HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => "The AI server refused the configured access key.",
                HttpStatusCode.NotFound => "The AI server does not know this address or model.",
                HttpStatusCode.TooManyRequests => "The AI server is busy or its limit is reached. Try again later.",
                >= HttpStatusCode.InternalServerError => "The AI server has a problem. Try again later.",
                _ => "The AI server did not accept the request. Check its configuration.",
            });
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { _log.LogWarning("The AI server did not answer within {Seconds} s", timeout.TotalSeconds); throw new AssistantUnavailableException("The AI server did not answer in time."); }
        catch (HttpRequestException ex) { _log.LogWarning("The AI server cannot be reached ({Error})", ex.HttpRequestError); throw new AssistantUnavailableException("The AI server cannot be reached."); }
        catch (JsonException) { throw new AssistantUnavailableException("The AI server sent an answer that could not be read."); }
    }

    /// <summary>The visit note's shape (the same keys and limits as the local model's grammar).</summary>
    private const string NoteSchema = """
        {"type":"object","additionalProperties":false,
         "required":["summary","subjective","objective","assessment","plan","patientReported","missingInformation","suggestedQuestions"],
         "properties":{"summary":{"type":"string"},"subjective":{"type":"string"},"objective":{"type":"string"},"assessment":{"type":"string"},"plan":{"type":"string"},
          "patientReported":{"type":"array","maxItems":8,"items":{"type":"string"}},"missingInformation":{"type":"array","maxItems":10,"items":{"type":"string"}},"suggestedQuestions":{"type":"array","maxItems":4,"items":{"type":"string"}}}}
        """;

    public void Dispose() => _http?.Dispose();
}
