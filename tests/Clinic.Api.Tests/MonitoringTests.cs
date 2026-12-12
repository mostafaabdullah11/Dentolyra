using System.Net;
using System.Text.Json;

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
