using System.Diagnostics;
using Clinic.Api.Endpoints;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services;

/// <summary>
/// Compiles the queries of the busiest clinical screens once at startup, before the server accepts requests.
/// <para>
/// Why: EF Core translates and compiles each query shape on first use. The visit screen runs about twenty of them, so
/// the first visit opened after a restart took 7.5 s on the server in the E2E run (later opens ≈ 0.5 s) — the cause of
/// the intermittent "Opening visit…" delay. Running the same query methods with an id that matches nothing moves that
/// one-time cost to startup. Read-only; failures are logged and never stop the API.
/// </para>
/// </summary>
public sealed class QueryWarmup(IServiceScopeFactory scopes, ILogger<QueryWarmup> log, IConfiguration config) : IHostedService
{
    public async Task StartAsync(CancellationToken ct)
    {
        if (!config.GetValue("Performance:WarmUpQueries", true)) return;
        var watch = Stopwatch.StartNew();
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
            var time = scope.ServiceProvider.GetRequiredService<ClinicTime>();
            var none = Guid.Empty;
            var (start, end) = time.DayRange(time.Today);

            // Doctor's queue.
            var appointments = await Clinical.QueueAppointments(db, none, start, end);
            await AppointmentEndpoints.VisitsFor(db, appointments);
            await Clinical.CurrentHistories(db, [none]);

            // Visit screen (GET /api/visits/{id}) and draft save (PUT …/draft).
            await Clinical.VisitForView(db, none);
            await Clinical.FullVisits(db).FirstOrDefaultAsync(x => x.Id == none, ct);
            var draft = new Visit { Id = none, PatientId = none, Status = VisitStatus.Draft };
            var signed = new Visit { Id = none, PatientId = none, Status = VisitStatus.Signed, SignedAt = time.UtcNow };
            await Clinical.HistoryForVisit(db, draft);
            await Clinical.HistoryForVisit(db, signed);
            await Clinical.CurrentHistory(db, none);
            await Clinical.StaffNames(db);
            await Clinical.EarlierEncounters(db, none, none);
            await Clinical.OpenPlannedSteps(db, none, none);
            await Clinical.StepDetails(db, [draft]);
            await Clinical.ApprovedNotes(db, [draft]);
            await PlanEndpoints.OpenItems(db, none, none);
            await Clinical.ChartEvents(db, time, none, none, null);
            await Clinical.ChartEvents(db, time, none, none, time.UtcNow);
            await SpecialtyRecords.LoadAsync(db, none, none, ct: ct);
            await ClinicalSafety.LoadCatalog(db);
            await ClinicalSafety.ContextFor(db, draft, ct);
            log.LogInformation("Query warm-up finished in {Ms} ms", watch.ElapsedMilliseconds);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "Query warm-up failed after {Ms} ms; the first requests will compile their queries instead", watch.ElapsedMilliseconds);
        }
    }

    public Task StopAsync(CancellationToken ct) => Task.CompletedTask;
}
