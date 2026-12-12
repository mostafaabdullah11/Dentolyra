using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

[Collection("db")]
public sealed class MonitoringTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    [Fact]
    public async Task Every_api_response_reports_server_time_and_the_lead_sees_latency_by_route_without_identifiers()
    {
        var layla = await f.Doctor();
        var patient = await flow.NewPatient("Timing");
        await flow.Book(patient, Flow.LaylaName, 1, 6);
        var record = await layla.Get($"/api/doctor/patients/{patient}/record");
        Assert.Equal(HttpStatusCode.OK, record.StatusCode);
        var timing = Assert.Single(record.Headers.GetValues("Server-Timing"));
        Assert.Matches(@"^app;dur=\d+(\.\d)?$", timing);

        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Get("/api/ops/performance")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get("/api/ops/performance")).StatusCode);

        var perf = await layla.Get("/api/ops/performance");
        Assert.Equal(HttpStatusCode.OK, perf.StatusCode);
        var raw = await perf.Content.ReadAsStringAsync();
        var routes = JsonDocument.Parse(raw).RootElement.GetProperty("routes").EnumerateArray().ToList();
        Assert.Contains(routes, r => r.GetProperty("route").GetString() == "GET /api/doctor/patients/{id:guid}/record" && r.GetProperty("count").GetInt64() >= 1);
        // Route templates only: no patient id, query string or names are kept.
        Assert.DoesNotContain(patient.ToString(), raw);
        Assert.All(routes, r => Assert.True(r.GetProperty("p95").GetDouble() >= r.GetProperty("p50").GetDouble()));
    }
}

[Collection("db")]
public sealed class QueryWarmupTests(ClinicApiFactory f)
{
    sealed class ListLogger : Microsoft.Extensions.Logging.ILogger<Clinic.Api.Services.QueryWarmup>
    {
        public readonly List<(Microsoft.Extensions.Logging.LogLevel Level, string Text)> Lines = [];
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(Microsoft.Extensions.Logging.LogLevel level) => true;
        public void Log<TState>(Microsoft.Extensions.Logging.LogLevel level, Microsoft.Extensions.Logging.EventId id, TState state, Exception? ex, Func<TState, Exception?, string> format) =>
            Lines.Add((level, format(state, ex)));
    }

    [Fact]
    public async Task Startup_warm_up_runs_every_hot_query_without_errors()
    {
        _ = f.Services; // the host (and its migrations) has started
        var log = new ListLogger();
        var config = new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build();
        var warmup = new Clinic.Api.Services.QueryWarmup(f.Services.GetRequiredService<Microsoft.Extensions.DependencyInjection.IServiceScopeFactory>(), log, config);
        await warmup.StartAsync(CancellationToken.None);
        var line = Assert.Single(log.Lines);
        Assert.Equal(Microsoft.Extensions.Logging.LogLevel.Information, line.Level);
        Assert.StartsWith("Query warm-up finished", line.Text);
    }
}
