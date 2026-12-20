using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using Clinic.Api.Services.Assistant;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Clinic.Api.Tests;

/// <summary>A fake server with the OpenAI chat API on this computer (real HTTP, scripted answers). Not an AI.</summary>
public sealed class FakeAiServer : IAsyncDisposable
{
    private readonly WebApplication _app;
    public ConcurrentQueue<(string Path, string? Authorization, string Body)> Requests { get; } = new();
    /// <summary>Status and body for the next requests.</summary>
    public Func<HttpContext, string, Task> Answer { get; set; } = (_, _) => Task.CompletedTask;
    public string BaseUrl { get; private set; } = "";

    private FakeAiServer(WebApplication app) => _app = app;

    public static async Task<FakeAiServer> Start()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        var fake = new FakeAiServer(builder.Build());
        fake._app.Run(async http =>
        {
            var body = await new StreamReader(http.Request.Body).ReadToEndAsync();
            fake.Requests.Enqueue((http.Request.Path, http.Request.Headers.Authorization.FirstOrDefault(), body));
            await fake.Answer(http, body);
        });
        await fake._app.StartAsync();
        fake.BaseUrl = fake._app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First() + "/v1";
        return fake;
    }

    public void Says(string content) => Answer = (http, _) => http.Request.Path.Value!.EndsWith("/models", StringComparison.Ordinal)
        ? http.Response.WriteAsJsonAsync(new { data = new[] { new { id = "fake-model" } } })
        : http.Response.WriteAsJsonAsync(new { choices = new[] { new { message = new { role = "assistant", content }, finish_reason = "stop" } } });
    public void Fails(int status, string body = "{}") => Answer = (http, _) => { http.Response.StatusCode = status; return http.Response.WriteAsync(body); };

    public async ValueTask DisposeAsync() => await _app.DisposeAsync();
}

/// <summary>The optional OpenAI-compatible provider (Phase 5g) against the fake server.</summary>
public sealed class AiProviderTests
{
    private const string Key = "sk-test-SECRET-123456";
    private const string Approval = "Clinical lead, 1 Dec 2026, agreement 42";

    private sealed class Logs : ILogger<OpenAiCompatibleModel>
    {
        public ConcurrentQueue<string> Lines { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? ex, Func<TState, Exception?, string> format) => Lines.Enqueue($"{format(state, ex)} {ex}");
    }

    private static AssistantOptions Options(string url, Action<AssistantServerOptions>? change = null)
    {
        var o = new AssistantOptions { Provider = "OpenAiCompatible", Server = new AssistantServerOptions { BaseUrl = url, Model = "fake-model", ApiKey = Key, TimeoutSeconds = 20 } };
        change?.Invoke(o.Server);
        return o;
    }
    private static OpenAiCompatibleModel Model(AssistantOptions o, Logs? logs = null) => new(Microsoft.Extensions.Options.Options.Create(o), logs ?? new Logs());

    [Fact]
    public void Local_is_the_default() => Assert.Equal(("Local", false, false), (new AssistantOptions().Provider, new AssistantOptions().UsesServer, new AssistantOptions().Server.AllowExternalPatientData));

    [Theory]
    [InlineData("http://localhost:8081/v1", false, "", null, false)]
    [InlineData("http://127.0.0.1:8081/v1/", false, "", null, false)]
    [InlineData("http://[::1]:8081/v1", false, "", null, false)]
    [InlineData("https://ai.example.test/v1", false, "", "has not been approved", true)]
    [InlineData("https://ai.example.test/v1", true, "", "has not been approved", true)] // the switch alone is not enough
    [InlineData("https://ai.example.test/v1", true, "   yes   ", "has not been approved", true)]
    [InlineData("https://ai.example.test/v1", false, Approval, "has not been approved", true)]
    [InlineData("http://ai.example.test/v1", true, Approval, "not encrypted", true)]
    [InlineData("http://192.168.1.20:8081/v1", true, Approval, "not encrypted", true)] // the clinic network is also another computer
    [InlineData("https://ai.example.test/v1", true, Approval, null, true)]
    [InlineData("https://localhost.example.test/v1", false, "", "has not been approved", true)]
    [InlineData("https://user:secret@ai.example.test/v1", true, Approval, "not valid", false)]
    [InlineData("ftp://localhost/v1", false, "", "not valid", false)]
    [InlineData("", false, "", "not valid", false)]
    public void Another_computer_needs_encryption_and_a_recorded_approval(string url, bool allow, string approval, string? problem, bool external)
    {
        using var model = Model(Options(url, s => (s.AllowExternalPatientData, s.PrivacyApproval) = (allow, approval)));
        Assert.Equal(problem is null, model.IsAvailable);
        Assert.Contains(problem ?? "", model.Unavailable ?? "");
        Assert.Equal(external, model.External);
        Assert.DoesNotContain("secret", model.Name + model.Unavailable);
    }

    [Fact]
    public async Task Nothing_is_sent_when_the_configuration_is_refused()
    {
        using var model = Model(Options("https://ai.example.test/v1"));
        var ex = await Assert.ThrowsAsync<AssistantUnavailableException>(() => model.CompleteAsync("s", "u", default));
        Assert.Contains("has not been approved", ex.Message); // refused before any connection: the address does not exist
        Assert.False((await model.HealthAsync(default)).Ok);
    }

    [Fact]
    public async Task The_same_prompt_and_answer_shape_are_sent_to_the_server()
    {
        await using var server = await FakeAiServer.Start();
        server.Says(" {\"entries\":[1],\"answer\":[]} ");
        var logs = new Logs();
        using var model = Model(Options(server.BaseUrl), logs);
        Assert.Equal("{\"entries\":[1],\"answer\":[]}", await model.CompleteAsync("rules", "facts about tooth 36", default, Services.Records.RecordAnswer.Format));
        var (path, authorization, body) = Assert.Single(server.Requests);
        Assert.Equal(("/v1/chat/completions", $"Bearer {Key}"), (path, authorization));
        var json = JsonDocument.Parse(body).RootElement;
        Assert.Equal(["rules", "facts about tooth 36"], json.GetProperty("messages").EnumerateArray().Select(m => m.GetProperty("content").GetString()));
        Assert.Equal(350, json.GetProperty("max_tokens").GetInt32());
        var schema = json.GetProperty("response_format").GetProperty("json_schema");
        Assert.Equal("record_answer", schema.GetProperty("name").GetString());
        Assert.Equal("array", schema.GetProperty("schema").GetProperty("properties").GetProperty("entries").GetProperty("type").GetString());
        Assert.DoesNotContain(Key, body);

        // The visit note has a schema too; a simpler server can be asked for plain JSON.
        await model.CompleteAsync("rules", "facts", default);
        Assert.Contains("suggestedQuestions", server.Requests.Last().Body);
        using var simple = Model(Options(server.BaseUrl, s => s.ResponseFormat = "json_object"));
        await simple.CompleteAsync("rules", "facts", default);
        Assert.Contains("\"json_object\"", server.Requests.Last().Body);

        Assert.Equal("fake-model (server on this computer)", model.Name);
        Assert.Equal((true, "The AI server answers."), (await model.HealthAsync(default)) is var h ? (h.Ok, h.Message) : default);
        Assert.Equal("", server.Requests.Last().Body); // the check sends no text
        using var wrong = Model(Options(server.BaseUrl, s => s.Model = "other"));
        Assert.Contains("does not offer the configured model", (await wrong.HealthAsync(default)).Message);
        Assert.All(logs.Lines, l => Assert.DoesNotContain("tooth 36", l));
        Assert.All(logs.Lines, l => Assert.DoesNotContain(Key, l));
    }

    [Theory]
    [InlineData(401, "refused the configured access key")]
    [InlineData(403, "refused the configured access key")]
    [InlineData(404, "does not know this address or model")]
    [InlineData(429, "busy or its limit")]
    [InlineData(500, "has a problem")]
    [InlineData(503, "has a problem")]
    [InlineData(400, "did not accept the request")]
    [InlineData(302, "did not accept the request")] // never follows a redirect to another host
    [InlineData(200, "could not be read")]
    public async Task Server_errors_are_explained_without_repeating_its_text(int status, string message)
    {
        await using var server = await FakeAiServer.Start();
        server.Answer = (http, _) => { http.Response.StatusCode = status; if (status == 302) http.Response.Headers.Location = "http://192.0.2.1/v1"; return http.Response.WriteAsync($"<html>secret detail {Key} tooth 36</html>"); };
        var logs = new Logs();
        using var model = Model(Options(server.BaseUrl), logs);
        var ex = await Assert.ThrowsAsync<AssistantUnavailableException>(() => model.CompleteAsync("rules", "facts about tooth 36", default));
        Assert.Contains(message, ex.Message);
        Assert.Single(server.Requests);
        Assert.All(logs.Lines.Append(ex.Message), l => { Assert.DoesNotContain(Key, l); Assert.DoesNotContain("tooth 36", l); Assert.DoesNotContain("secret detail", l); });
        Assert.False((await model.HealthAsync(default)).Ok);
    }

    [Fact]
    public async Task Odd_answers_timeouts_cancellation_and_a_missing_server_are_handled()
    {
        await using var server = await FakeAiServer.Start();
        using var model = Model(Options(server.BaseUrl, s => s.TimeoutSeconds = 1));
        foreach (var body in new[] { "[]", "{\"choices\":[]}", "{\"choices\":[{\"message\":{\"content\":null}}]}", "{\"choices\":[{}]}", "" })
        {
            server.Fails(200, body);
            Assert.Contains("could not be read", (await Assert.ThrowsAsync<AssistantUnavailableException>(() => model.CompleteAsync("s", "u", default))).Message);
        }
        server.Answer = (http, _) => http.Response.WriteAsync(new string('x', 1_200_000));
        await Assert.ThrowsAsync<AssistantUnavailableException>(() => model.CompleteAsync("s", "u", default)); // an answer without end is cut off
        server.Answer = (http, _) => Task.Delay(TimeSpan.FromSeconds(20), http.RequestAborted);
        Assert.Contains("did not answer in time", (await Assert.ThrowsAsync<AssistantUnavailableException>(() => model.CompleteAsync("s", "u", default))).Message);
        using var stop = new CancellationTokenSource(200);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => model.CompleteAsync("s", "u", stop.Token));
        // A cancelled or failed request frees the slot.
        server.Says("ok");
        Assert.Equal("ok", await model.CompleteAsync("s", "u", default));
        var url = server.BaseUrl;
        await server.DisposeAsync();
        using var gone = Model(Options(url));
        Assert.Contains("cannot be reached", (await Assert.ThrowsAsync<AssistantUnavailableException>(() => gone.CompleteAsync("s", "u", default))).Message);
    }
}

/// <summary>The whole application with the server provider instead of the local model.</summary>
public sealed class ServerProviderFactory : ClinicApiFactory
{
    public FakeAiServer Ai { get; } = FakeAiServer.Start().GetAwaiter().GetResult();
    protected override bool Reset => false;
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Assistant:Provider", "OpenAiCompatible");
        builder.UseSetting("Assistant:Server:BaseUrl", Ai.BaseUrl);
        builder.UseSetting("Assistant:Server:Model", "fake-model");
        builder.UseSetting("Assistant:Server:ApiKey", "sk-test-SECRET-app");
        builder.ConfigureTestServices(s =>
        {
            s.RemoveAll<IAssistantModel>();
            s.AddSingleton<IAssistantModel, OpenAiCompatibleModel>();
        });
    }
}

[Collection("db")]
public sealed class ServerProviderFlowTests(ClinicApiFactory main)
{
    [Fact]
    public async Task Configuration_to_generation_to_the_same_checks_to_the_dentists_review()
    {
        _ = main.Services; // the database exists
        await using var f = new ServerProviderFactory();
        var flow = new Flow(f);
        var doctor = await f.Doctor();
        var patient = await flow.NewPatient("Served");
        var appointment = await flow.Book(patient, Flow.LaylaName, 1);
        var visit = await flow.Visit(doctor, appointment, Flow.Draft(), sign: false);
        var url = $"/api/visits/{visit}/assistant";

        // Invented content from the server meets the same rules as the local model's.
        f.Ai.Says("""{"summary":"Likely has pulpitis.","subjective":"Tooth pain","objective":"Not recorded","assessment":"Diagnosis: pulpitis","plan":"Amoxicillin 500 mg three times daily","patientReported":[],"missingInformation":[],"suggestedQuestions":[]}""");
        var note = await Api.Body(await doctor.Post($"{url}/generate"));
        Assert.Equal("Generated", note.Str("status"));
        Assert.Equal("fake-model (server on this computer)", note.Str("model"));
        Assert.NotEmpty(note.GetProperty("safetyWarnings").Items());
        var sent = f.Ai.Requests.Last(r => r.Path.EndsWith("/completions")).Body;
        Assert.DoesNotContain("Served", sent); // no name
        Assert.Contains("Tooth pain", sent);

        // A failing server changes nothing and is not replaced by another provider.
        f.Ai.Fails(500);
        var failed = await doctor.Post($"{url}/generate");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, failed.StatusCode);
        Assert.Contains("The AI server has a problem", await failed.Content.ReadAsStringAsync());
        using (var scope = f.Services.CreateScope())
            Assert.Equal(1, await scope.ServiceProvider.GetRequiredService<ClinicDbContext>().AssistantNotes.CountAsync(n => n.VisitId == visit));
        f.Ai.Says("not json");
        Assert.Equal(HttpStatusCode.BadGateway, (await doctor.Post($"{url}/generate")).StatusCode);

        // The clinical lead sees the provider and its state; the key appears nowhere.
        f.Ai.Says("{}");
        var status = await doctor.Json("/api/ops/ai");
        Assert.Equal((true, false, true), (status.GetProperty("server").GetBoolean(), status.GetProperty("external").GetBoolean(), status.GetProperty("ok").GetBoolean()));
        Assert.DoesNotContain("SECRET", status.GetRawText() + await (await doctor.Get(url)).Content.ReadAsStringAsync());
        foreach (var api in new[] { await f.Staff(Demo.Omar), await f.Reception(), await f.Patient(Demo.MayaEmail) })
            Assert.Equal(HttpStatusCode.Forbidden, (await api.Get("/api/ops/ai")).StatusCode);
        await f.Ai.DisposeAsync();
        Assert.Contains("cannot be reached", (await doctor.Json("/api/ops/ai")).Str("message"));
    }

    [Fact]
    public async Task The_default_provider_is_local_and_says_so()
    {
        var status = await (await main.Doctor()).Json("/api/ops/ai");
        Assert.Equal((false, false), (status.GetProperty("server").GetBoolean(), status.GetProperty("external").GetBoolean()));
        Assert.Equal(JsonValueKind.Null, status.GetProperty("approval").ValueKind);
    }
}
