using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record DrugCheckRequest(string[]? Medicines, Guid? PatientId = null);

/// <summary>
/// The drug reference and the interaction check for the doctor, and the doctor's alerts. Everything is answered from the
/// reference inside the application: no medicine name and no patient detail leaves the server.
/// </summary>
public static class DrugEndpoints
{
    public const int MaxMedicines = 15;

    public static IEndpointRouteBuilder MapDrugEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/doctor").RequireAuthorization(Policies.DoctorOnly);

        g.MapGet("/drugs", (string? q) =>
        {
            object Found(IEnumerable<object> drugs, bool close = false) => new { labelsUpdated = DrugReference.LabelsUpdated, total = DrugReference.All.Count, close, drugs };
            if (PublicEndpoints.Trim(q, 80) is not { } text) return Results.Ok(Found(DrugReference.All.Where(d => d.Group == "dental").OrderBy(d => d.Name).Select(d => Brief(d, null))));
            var hits = DrugReference.Search(text).Take(20).ToList();
            if (hits.Count > 0) return Results.Ok(Found(hits.Select(x => Brief(x.Product, x.Alias))));
            // Nothing has this name. Close: only names that are near it, for the page to ask with.
            var near = DrugReference.Similar(text, typing: true);
            return Results.Ok(Found(near.Select(x => Brief(x.Product, x.Alias)), close: near.Count > 0));
        }).RequireRateLimiting("search");

        g.MapGet("/drugs/{id}", (string id) =>
        {
            if (DrugReference.Find(id) is not { } d) return Results.NotFound();
            var others = DrugReference.All.Where(o => o.Id != id).Select(o => (Other: o, Finding: DrugInteractions.Between(d, d.Name, o, o.Name)!));
            return Results.Ok(new
            {
                d.Id, d.Name, d.UsName, d.Group, d.Aliases, d.Tags, d.Atc, d.Rxcui, d.Sections,
                label = d.Label is { } l ? new { l.Product, l.Maker, l.Effective, l.Url } : null, // null: not on the US market
                partOf = DrugReference.Combinations.Where(c => c.Drugs.Contains(d)).Select(c => new { c.Name, with = c.Drugs.Where(x => x != d).Select(x => x.Name) }),
                interactions = others.Where(x => x.Finding is not null).OrderBy(x => Rank(x.Finding.Level)).ThenBy(x => x.Other.Name)
                    .Select(x => new { with = Brief(x.Other, null), x.Finding.Level, x.Finding.Effect, x.Finding.Detail, x.Finding.Quotes }),
            });
        });

        // A free check of a list of medicines, with or without one of the doctor's patients.
        g.MapPost("/drugs/check", async (DrugCheckRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var typed = (body.Medicines ?? []).Select(m => PublicEndpoints.Trim(m, 160)).OfType<string>().Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (typed.Count > MaxMedicines) return Results.ValidationProblem(new Dictionary<string, string[]> { ["medicines"] = [$"Check at most {MaxMedicines} medicines at a time."] });
            MedicalHistoryEntry? history = null;
            object? patient = null;
            if (body.PatientId is { } pid)
            {
                if (!await Clinical.CanAccessPatient(db, http.User, pid, time.UtcNow)) return Results.Forbid();
                var p = await db.Patients.AsNoTracking().FirstAsync(x => x.Id == pid);
                history = await Clinical.CurrentHistory(db, pid);
                patient = new
                {
                    p.Id, p.FullName, p.Code, allergyStatus = (history?.AllergyStatus ?? AllergyStatus.Unknown).ToString(), allergies = history?.Allergies ?? [],
                    conditions = history?.Conditions ?? [], medicines = (history?.Medications ?? []).Select(m => new { m.Name, drug = Brief(DrugReference.Match(m.Name)), byGroup = DrugInteractions.ByGroupOnly(m.Name) }),
                };
                AuditLog.Add(db, http.User, "MedicineCheck", "Patient", pid);
                await db.SaveChangesAsync();
            }
            else if (typed.Count == 0) return Results.ValidationProblem(new Dictionary<string, string[]> { ["medicines"] = ["Add at least one medicine."] });
            // The typed medicines are judged as a prescription. What the patient already takes is compared with itself too, but told apart: it says nothing about the new medicine.
            var alerts = body.PatientId is null
                ? DrugInteractions.Among(DrugInteractions.Recognise(typed)).Select(ToAlert).ToList()
                : ClinicalSafety.Evaluate(history, await ClinicalSafety.LoadCatalog(db), new SafetyContext([], typed));
            var taken = DrugInteractions.Among(DrugInteractions.Recognise((history?.Medications ?? []).Select(m => m.Name))).Where(f => alerts.All(a => a.Code != f.Code)).Select(ToAlert);
            return Results.Ok(new
            {
                // Known: every medicine found in the line, so the doctor sees what was understood. ByGroup: no US label, so less could be compared.
                // Similar: what an unknown name may have meant. The doctor is asked; it is not checked until then.
                medicines = typed.Select(t => new { name = t, drug = Brief(DrugReference.Match(t)), known = DrugReference.MatchAll(t).Select(d => d.Name), byGroup = DrugInteractions.ByGroupOnly(t), similar = DrugReference.Match(t) is null ? DrugReference.Similar(t).Select(x => Brief(x.Product, x.Alias)) : [] }),
                patient,
                alerts = alerts.OrderBy(a => Rank(a.Level)),
                taken,
                labelsUpdated = DrugReference.LabelsUpdated,
            });
        }).RequireRateLimiting("search");

        // What needs the doctor's eye: safety prompts of today's patients who are still to be seen, visits left unsigned, health answers to read.
        // For the clinical lead also what does not work in the clinic itself (email, backups).
        g.MapGet("/alerts", async (HttpContext http, ClinicDbContext db, ClinicTime time, IEmailSender email, ClinicBackups backups, CancellationToken ct) =>
        {
            var doctorId = http.User.DoctorId();
            var (start, end) = time.DayRange(time.Today);
            var today = (await Clinical.QueueAppointments(db, doctorId, start, end)).Where(a => AppointmentRules.Active.Contains(a.Status)).ToList();
            var histories = await Clinical.CurrentHistories(db, today.Select(a => a.PatientId!.Value).Distinct().ToList());
            var catalog = await ClinicalSafety.LoadCatalog(db);
            var ids = today.Select(a => a.Id).ToList();
            var drafts = (await Clinical.FullVisits(db).AsNoTracking().Where(v => ids.Contains(v.AppointmentId) && v.Status == VisitStatus.Draft).ToListAsync()).ToDictionary(v => v.AppointmentId);
            var patients = new List<object>();
            foreach (var a in today)
            {
                var visit = drafts.GetValueOrDefault(a.Id);
                var alerts = ClinicalSafety.Evaluate(histories.GetValueOrDefault(a.PatientId!.Value), catalog, visit is null ? SafetyContext.None : await ClinicalSafety.ContextFor(db, visit))
                    .Where(x => x.Level != ClinicalSafety.Info).ToList();
                // A recorded allergy is worth knowing before the patient sits down, also when nothing is prescribed yet.
                if (histories.GetValueOrDefault(a.PatientId!.Value) is { AllergyStatus: AllergyStatus.Known, Allergies: { Length: > 0 } list })
                    alerts.Insert(alerts.TakeWhile(x => x.Level == ClinicalSafety.High).Count(), new("allergy_known", ClinicalSafety.Caution, $"Allergy: {string.Join(", ", list)}", "", list));
                if (alerts.Count > 0)
                    patients.Add(new { patientId = a.PatientId, name = a.Patient!.FullName, code = a.Patient.Code, startsAt = a.StartsAt, visitId = visit?.Id, alerts = alerts.Select(x => new { x.Code, x.Level, x.Title }) });
            }
            var unsigned = await db.Visits.AsNoTracking().Include(v => v.Patient).Where(v => v.DoctorId == doctorId && v.Status == VisitStatus.Draft && v.OpenedAt < start)
                .OrderBy(v => v.OpenedAt).Take(20).Select(v => new { visitId = v.Id, name = v.Patient.FullName, v.OpenedAt }).ToListAsync();
            var mine = Clinical.AccessiblePatients(db, doctorId, time.UtcNow).Select(p => p.Id);
            var forms = await db.PatientForms.AsNoTracking().Where(f => f.Kind == FormKind.Health && f.SubmittedAt != null && f.ReviewedAt == null && mine.Contains(f.PatientId))
                .OrderBy(f => f.SubmittedAt).Take(20).Select(f => new { f.Id, f.PatientId, name = f.Patient.FullName, sentAt = f.SubmittedAt }).ToListAsync();
            var clinic = http.User.HasClaim(ClinicClaims.CanProvision, "true") ? await OperationsEndpoints.ProblemsAsync(db, time, email, backups, ct) : [];
            return Results.Ok(new { patients, unsigned, forms, clinic });
        });

        return app;
    }

    static int Rank(string level) => level switch { ClinicalSafety.High => 0, ClinicalSafety.Caution => 1, _ => 2 };
    static SafetyAlert ToAlert(DrugInteractions.Finding f) => new(f.Code, f.Level, f.Title, f.Detail, f.Names) { Quotes = f.Quotes };
    static object? Brief(DrugReference.Drug? d) => d is null ? null : Brief(d, null);
    static object Brief(DrugReference.Drug d, string? alias) => new { d.Id, d.Name, d.Group, alias, d.Tags };
    /// <summary>A brand with several medicines in it has no page of its own: its parts lead to theirs.</summary>
    static object Brief(DrugReference.Product p, string? alias) => !p.Combined ? Brief(p.Drugs[0], alias)
        : new { id = p.Name, p.Name, p.Drugs[0].Group, alias, tags = Array.Empty<string>(), parts = p.Drugs.Select(d => Brief(d, null)) };
}
