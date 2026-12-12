using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record PlanCreateRequest(string? Title);
public sealed record PlanItemInput(int Phase, string? Priority, string? Procedure, int? Tooth, int EstimatedVisits, string? Note);
public sealed record PlanOptionInput(string? Title, bool Recommended, string? Benefits, string? Considerations, PlanItemInput[]? Items);
public sealed record PlanUpdateRequest(uint Version, string? Title, string? Notes, PlanOptionInput[]? Options);
public sealed record PlanVersionRequest(uint Version);
public sealed record ConsentWithdrawalRequest(uint Version, string? SignerName, string? SignerRelationship, string? Method, string? Reason, bool ConsequencesExplained, string? Signature);
public sealed record PlanDecisionRequest(
    uint Version, string? Decision, Guid? OptionId, string? SignerName, string? SignerRelationship,
    bool DiscussedRisks, bool DiscussedAlternatives, bool QuestionsAnswered, string? Signature);

/// <summary>
/// Multi-visit treatment plans: alternatives with phased, prioritised items; presenting freezes the content; the patient's
/// decision is recorded once, with an on-screen signature and a hash over everything they agreed to. Progress is read
/// from signed visits (a visit's completed step carries out a plan item), so the plan and the record cannot disagree.
/// </summary>
public static class PlanEndpoints
{
    public const string Accept = "Accepted", Decline = "Declined";
    const int MaxOptions = 3, MaxItems = 30, MaxSignatureBytes = 150_000;

    /// <summary>Consent wording. {signer}, {relationship}, {patient}, {doctor} and {option} are filled in identically by the client (for display) and the server (for the record).</summary>
    public const string AcceptTemplate =
        "I, {signer} ({relationship}), confirm that {doctor} explained the proposed treatment for {patient}: what it involves, its expected benefits, " +
        "its risks and the alternatives, including having no treatment, and that my questions were answered. I accept \"{option}\" as set out in this plan. " +
        "I understand that the plan may need to change as treatment progresses and that I can withdraw my consent at any time.";
    public const string DeclineTemplate =
        "I, {signer} ({relationship}), confirm that {doctor} explained the proposed treatment for {patient}, its benefits and risks, the alternatives and the " +
        "possible consequences of not having treatment. I have decided not to accept the treatment options in this plan at this time.";

    public static string FillConsent(string template, string signer, string relationship, string patient, string doctor, string? option) =>
        template.Replace("{signer}", signer).Replace("{relationship}", relationship.ToLowerInvariant()).Replace("{patient}", patient)
            .Replace("{doctor}", doctor).Replace("{option}", option ?? "");

    static IQueryable<TreatmentPlan> Full(ClinicDbContext db) =>
        db.TreatmentPlans.Include(p => p.Options.OrderBy(o => o.SortOrder)).ThenInclude(o => o.Items.OrderBy(i => i.SortOrder)).AsSplitQuery();

    static bool CanEdit(TreatmentPlan p, HttpContext http) => p.CreatedBy == http.User.SubjectId() || Clinical.IsClinicalLead(http.User);

    public sealed record ItemProgress(string State, Guid? VisitId, string? Date, string? Doctor);

    /// <summary>How far each item of the given plans has been carried out: done (signed visit) or in an unsigned visit.</summary>
    public static async Task<Dictionary<Guid, ItemProgress>> Progress(ClinicDbContext db, ClinicTime time, IEnumerable<Guid> planIds)
    {
        var ids = planIds.ToList();
        var rows = await db.TreatmentSteps.AsNoTracking()
            .Where(s => s.PlanItemId != null && db.TreatmentPlanItems.Any(i => i.Id == s.PlanItemId && ids.Contains(i.PlanId)))
            .Join(db.Visits, s => s.VisitId, v => v.Id, (s, v) => new { ItemId = s.PlanItemId!.Value, v.Id, v.Status, v.SignedAt, v.OpenedAt, v.DoctorId })
            .Join(db.Doctors, x => x.DoctorId, d => d.Id, (x, d) => new { x.ItemId, x.Id, x.Status, x.SignedAt, x.OpenedAt, d.User.FullName })
            .ToListAsync();
        return rows.ToDictionary(r => r.ItemId, r => r.Status == VisitStatus.Signed
            ? new ItemProgress("done", r.Id, time.Date(r.SignedAt ?? r.OpenedAt), r.FullName)
            : new ItemProgress("inVisit", r.Id, time.Date(r.OpenedAt), r.FullName));
    }

    static object Summary(TreatmentPlanOption o, IReadOnlyCollection<CatalogEntry> catalog) => new
    {
        items = o.Items.Count,
        visits = o.Items.Sum(i => i.EstimatedVisits),
        teeth = o.Items.Where(i => i.Tooth is not null).Select(i => i.Tooth!.Value).Distinct().Order().ToArray(),
        phases = o.Items.Select(i => i.Phase).Distinct().Order().ToArray(),
        invasive = o.Items.Where(i => catalog.Any(c => c.Kind == CatalogKind.Procedure && c.Invasive && string.Equals(c.Label, i.Procedure, StringComparison.OrdinalIgnoreCase)))
            .Select(i => i.Procedure).Distinct().ToArray(),
    };

    static async Task<object> Detail(ClinicDbContext db, ClinicTime time, HttpContext http, TreatmentPlan p)
    {
        var names = await Clinical.StaffNames(db);
        var catalog = await ClinicalSafety.LoadCatalog(db);
        var history = await db.MedicalHistory.AsNoTracking().Where(h => h.PatientId == p.PatientId).OrderByDescending(h => h.RecordedAt).ThenByDescending(h => h.Id).FirstOrDefaultAsync();
        var progress = await Progress(db, time, [p.Id]);
        var consent = await db.TreatmentConsents.AsNoTracking().FirstOrDefaultAsync(c => c.PlanId == p.Id);
        var withdrawal = await db.TreatmentConsentWithdrawals.AsNoTracking().FirstOrDefaultAsync(w => w.PlanId == p.Id);
        var revisedBy = await db.TreatmentPlans.AsNoTracking().Where(x => x.RevisesPlanId == p.Id).Select(x => (Guid?)x.Id).FirstOrDefaultAsync();
        var patient = await db.Patients.AsNoTracking().FirstAsync(x => x.Id == p.PatientId);
        var accepted = p.Options.FirstOrDefault(o => o.Id == p.AcceptedOptionId);
        return new
        {
            p.Id, p.PatientId, patient = new { patient.Id, patient.FullName, patient.Code },
            p.Title, p.Notes, status = p.Status.ToString(), p.Version,
            createdBy = names.GetValueOrDefault(p.CreatedBy), p.CreatedAt, p.UpdatedAt, updatedBy = names.GetValueOrDefault(p.UpdatedBy),
            p.PresentedAt, p.DecidedAt, p.AcceptedOptionId, p.RevisesPlanId, revisedBy,
            canEdit = CanEdit(p, http),
            options = p.Options.Select(o => new
            {
                o.Id, o.Title, o.Recommended, o.Benefits, o.Considerations,
                items = o.Items.Select(i => new
                {
                    i.Id, i.Phase, i.Priority, i.Procedure, i.Tooth, i.EstimatedVisits, i.Note,
                    progress = progress.GetValueOrDefault(i.Id) ?? new ItemProgress("open", null, null, null),
                }),
                summary = Summary(o, catalog),
                // Rule-based checks of this option's procedures against the current medical history.
                alerts = ClinicalSafety.Evaluate(history, catalog, new SafetyContext(o.Items.Select(i => i.Procedure).ToList(), [])).Where(a => a.Level != "info"),
            }),
            progress = accepted is null ? null : new { done = accepted.Items.Count(i => progress.GetValueOrDefault(i.Id)?.State == "done"), total = accepted.Items.Count },
            consent = consent is null ? null : new
            {
                consent.Decision, consent.OptionId, consent.SignerName, consent.SignerRelationship, consent.DiscussedRisks, consent.DiscussedAlternatives,
                consent.QuestionsAnswered, consent.ConsentText, consent.Signature, consent.RecordedAt, recordedBy = names.GetValueOrDefault(consent.RecordedBy),
                consent.ContentHash, integrity = Hash(consent) == consent.ContentHash ? "verified" : "mismatch",
            },
            withdrawal = withdrawal is null ? null : new
            {
                withdrawal.SignerName, withdrawal.SignerRelationship, withdrawal.Method, withdrawal.Reason, withdrawal.Signature, withdrawal.ItemsDone, withdrawal.ItemsNotDone,
                withdrawal.RecordedAt, recordedBy = names.GetValueOrDefault(withdrawal.RecordedBy), withdrawal.ContentHash,
                integrity = Hash(withdrawal) == withdrawal.ContentHash ? "verified" : "mismatch",
            },
            consentTemplates = new { accept = AcceptTemplate, decline = DeclineTemplate, doctor = names.GetValueOrDefault(p.CreatedBy) ?? "the doctor" },
        };
    }

    /// <summary>SHA-256 over every field of the decision, so any later change to the stored record is detectable.</summary>
    public static string Hash(TreatmentConsent c)
    {
        var canonical = JsonSerializer.Serialize(new object?[]
        {
            c.PlanId, c.PatientId, c.Decision, c.OptionId, c.SignerName, c.SignerRelationship, c.DiscussedRisks, c.DiscussedAlternatives,
            c.QuestionsAnswered, c.ConsentText, c.PlanSnapshot, c.Signature, c.RecordedBy, c.RecordedAt.ToUniversalTime().ToString("O"),
        });
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
    }

    public static string Hash(TreatmentConsentWithdrawal w)
    {
        var canonical = JsonSerializer.Serialize(new object?[]
        {
            w.PlanId, w.PatientId, w.SignerName, w.SignerRelationship, w.Method, w.Reason, w.ConsequencesExplained, w.Signature, w.ItemsDone, w.ItemsNotDone,
            w.RecordedBy, w.RecordedAt.ToUniversalTime().ToString("O"),
        });
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
    }

    public static string Snapshot(TreatmentPlan p) => JsonSerializer.Serialize(new
    {
        p.Id, p.Title, p.Notes, p.PresentedAt,
        options = p.Options.OrderBy(o => o.SortOrder).Select(o => new
        {
            o.Id, o.Title, o.Recommended, o.Benefits, o.Considerations,
            items = o.Items.OrderBy(i => i.SortOrder).Select(i => new { i.Id, phase = PlanOptions.Phases[i.Phase - 1], i.Priority, i.Procedure, i.Tooth, i.EstimatedVisits, i.Note }),
        }),
    });

    static IResult Conflict() => Results.Problem("This treatment plan was changed in another window. Reload to see the latest version.", statusCode: 409, title: "Changed elsewhere");
    static IResult WrongState(string message) => Results.Problem(message, statusCode: 409, title: "Not possible in this state");

    public static IEndpointRouteBuilder MapPlanEndpoints(this IEndpointRouteBuilder app)
    {
        var patients = app.MapGroup("/api/doctor/patients/{patientId:guid}/plans").RequireAuthorization(Policies.DoctorOnly);
        var plans = app.MapGroup("/api/doctor/plans").RequireAuthorization(Policies.DoctorOnly);

        patients.MapGet("", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, patientId, time.UtcNow)) return Results.Forbid();
            var list = await Full(db).AsNoTracking().Where(p => p.PatientId == patientId).OrderByDescending(p => p.UpdatedAt).ToListAsync();
            var names = await Clinical.StaffNames(db);
            var progress = await Progress(db, time, list.Select(p => p.Id));
            return Results.Ok(list.Select(p =>
            {
                var accepted = p.Options.FirstOrDefault(o => o.Id == p.AcceptedOptionId);
                return new
                {
                    p.Id, p.Title, status = p.Status.ToString(), p.UpdatedAt, createdBy = names.GetValueOrDefault(p.CreatedBy), p.PresentedAt, p.DecidedAt,
                    options = p.Options.Count, acceptedOption = accepted?.Title,
                    progress = accepted is null ? null : new { done = accepted.Items.Count(i => progress.GetValueOrDefault(i.Id)?.State == "done"), total = accepted.Items.Count },
                };
            }));
        });

        patients.MapPost("", async (Guid patientId, PlanCreateRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, patientId, time.UtcNow)) return Results.Forbid();
            var title = PublicEndpoints.Trim(body.Title, 100);
            if (title is not { Length: >= 3 }) return Results.ValidationProblem(new Dictionary<string, string[]> { ["title"] = ["Give the plan a title of 3–100 characters."] });
            var me = http.User.SubjectId();
            var now = time.UtcNow;
            var p = new TreatmentPlan { PatientId = patientId, Title = title, CreatedBy = me, CreatedAt = now, UpdatedBy = me, UpdatedAt = now };
            p.Options.Add(new TreatmentPlanOption { PlanId = p.Id, Title = "Option A", Recommended = true });
            db.TreatmentPlans.Add(p);
            AuditLog.Add(db, http.User, "TreatmentPlanCreated", "TreatmentPlan", p.Id, title);
            await db.SaveChangesAsync();
            return Results.Created($"/api/doctor/plans/{p.Id}", await Detail(db, time, http, p));
        });

        plans.MapGet("/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await Full(db).AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, p.PatientId, time.UtcNow)) return Results.Forbid();
            AuditLog.Add(db, http.User, "TreatmentPlanViewed", "TreatmentPlan", p.Id);
            await db.SaveChangesAsync();
            return Results.Ok(await Detail(db, time, http, p));
        });

        plans.MapPut("/{id:guid}", async (Guid id, PlanUpdateRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await Full(db).FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, p.PatientId, time.UtcNow)) return Results.Forbid();
            if (!CanEdit(p, http)) return Results.Problem("Only the doctor who created this plan, or the clinical lead, can edit it.", statusCode: 403, title: "Not allowed");
            if (p.Status != PlanStatus.Draft) return WrongState("A presented plan cannot be edited. Return it to draft (before a decision) or revise it.");
            var errors = new Dictionary<string, string[]>();
            var title = PublicEndpoints.Trim(body.Title, 100);
            if (title is not { Length: >= 3 }) errors["title"] = ["Give the plan a title of 3–100 characters."];
            if ((body.Notes?.Length ?? 0) > 1000) errors["notes"] = ["The explanation is limited to 1,000 characters."];
            var options = body.Options ?? [];
            if (options.Length is < 1 or > MaxOptions) errors["options"] = [$"A plan has 1–{MaxOptions} options."];
            if (options.Count(o => o.Recommended) > 1) errors["options"] = ["Mark at most one option as recommended."];
            foreach (var o in options)
            {
                if (PublicEndpoints.Trim(o.Title, 100) is not { Length: >= 2 }) errors["options.title"] = ["Give each option a title."];
                if ((o.Benefits?.Length ?? 0) > 600 || (o.Considerations?.Length ?? 0) > 600) errors["options.text"] = ["Benefits and considerations are limited to 600 characters each."];
                if ((o.Items?.Length ?? 0) > MaxItems) errors["options.items"] = [$"An option has at most {MaxItems} items."];
                foreach (var i in o.Items ?? [])
                    if (i.Phase is < 1 or > 4 || !PlanOptions.Priorities.Contains(i.Priority) || string.IsNullOrWhiteSpace(i.Procedure) || i.Procedure.Length > 200
                        || (i.Tooth is { } t && !Fdi.IsValid(t)) || i.EstimatedVisits is < 1 or > 20 || (i.Note?.Length ?? 0) > 300)
                    { errors["options.items"] = ["Each item needs a phase, a priority, a procedure, a valid FDI tooth (or none), 1–20 visits and a note of at most 300 characters."]; break; }
            }
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            db.Entry(p).Property(x => x.Version).OriginalValue = body.Version;
            p.Title = title!;
            p.Notes = PublicEndpoints.Trim(body.Notes, 1000);
            p.UpdatedAt = time.UtcNow;
            p.UpdatedBy = http.User.SubjectId();
            db.TreatmentPlanOptions.RemoveRange(p.Options);
            p.Options = options.Select((o, oi) =>
            {
                var opt = new TreatmentPlanOption
                {
                    PlanId = p.Id, Title = PublicEndpoints.Trim(o.Title, 100)!, Recommended = o.Recommended, SortOrder = oi,
                    Benefits = PublicEndpoints.Trim(o.Benefits, 600), Considerations = PublicEndpoints.Trim(o.Considerations, 600),
                };
                opt.Items = (o.Items ?? []).Select((i, ii) => new TreatmentPlanItem
                {
                    OptionId = opt.Id, PlanId = p.Id, Phase = i.Phase, Priority = i.Priority!, Procedure = i.Procedure!.Trim(), Tooth = i.Tooth,
                    EstimatedVisits = i.EstimatedVisits, Note = PublicEndpoints.Trim(i.Note, 300), SortOrder = ii,
                }).ToList();
                return opt;
            }).ToList();
            db.TreatmentPlanOptions.AddRange(p.Options);
            AuditLog.Add(db, http.User, "TreatmentPlanChanged", "TreatmentPlan", p.Id, "draft updated");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            return Results.Ok(await Detail(db, time, http, p));
        });

        // Draft → Presented: the content is frozen (also by the database) and offered to the patient.
        plans.MapPost("/{id:guid}/present", async (Guid id, PlanVersionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await Full(db).FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, p.PatientId, time.UtcNow)) return Results.Forbid();
            if (!CanEdit(p, http)) return Results.Problem("Only the doctor who created this plan, or the clinical lead, can present it.", statusCode: 403, title: "Not allowed");
            if (p.Status != PlanStatus.Draft) return WrongState("Only a draft plan can be presented.");
            if (p.Options.Count == 0 || p.Options.Any(o => o.Items.Count == 0))
                return Results.Json(new { title = "Cannot present yet", blockers = new[] { "Every option needs at least one treatment item." } }, statusCode: 422);
            db.Entry(p).Property(x => x.Version).OriginalValue = body.Version;
            p.Status = PlanStatus.Presented;
            p.PresentedAt = p.UpdatedAt = time.UtcNow;
            p.UpdatedBy = http.User.SubjectId();
            AuditLog.Add(db, http.User, "TreatmentPlanPresented", "TreatmentPlan", p.Id, $"{p.Options.Count} option(s)");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            return Results.Ok(await Detail(db, time, http, p));
        });

        // Presented → Draft, e.g. to change something the patient asked about. Only before a decision.
        plans.MapPost("/{id:guid}/return-to-draft", async (Guid id, PlanVersionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await Full(db).FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, p.PatientId, time.UtcNow)) return Results.Forbid();
            if (!CanEdit(p, http)) return Results.Problem("Only the doctor who created this plan, or the clinical lead, can change it.", statusCode: 403, title: "Not allowed");
            if (p.Status != PlanStatus.Presented) return WrongState("Only a presented plan without a decision can return to draft.");
            db.Entry(p).Property(x => x.Version).OriginalValue = body.Version;
            p.Status = PlanStatus.Draft;
            p.PresentedAt = null;
            p.UpdatedAt = time.UtcNow;
            p.UpdatedBy = http.User.SubjectId();
            AuditLog.Add(db, http.User, "TreatmentPlanChanged", "TreatmentPlan", p.Id, "returned to draft");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            return Results.Ok(await Detail(db, time, http, p));
        });

        // The patient's decision: acceptance of one option, or informed refusal. Recorded once, signed, hashed, append-only.
        plans.MapPost("/{id:guid}/decision", async (Guid id, PlanDecisionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await Full(db).FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, p.PatientId, time.UtcNow)) return Results.Forbid();
            if (p.Status != PlanStatus.Presented) return WrongState("A decision can only be recorded for a presented plan.");
            var errors = new Dictionary<string, string[]>();
            if (body.Decision is not (Accept or Decline)) errors["decision"] = ["Record whether the plan was accepted or declined."];
            var option = body.Decision == Accept ? p.Options.FirstOrDefault(o => o.Id == body.OptionId) : null;
            if (body.Decision == Accept && option is null) errors["optionId"] = ["Choose the option the patient accepts."];
            var signer = PublicEndpoints.Trim(body.SignerName, 120);
            if (signer is not { Length: >= 2 }) errors["signerName"] = ["Enter the name of the person signing."];
            if (!PlanOptions.SignerRelationships.Contains(body.SignerRelationship)) errors["signerRelationship"] = ["Choose who is signing."];
            if (!body.DiscussedRisks || !body.DiscussedAlternatives || !body.QuestionsAnswered)
                errors["discussion"] = ["Confirm that benefits and risks, the alternatives (including no treatment) and the patient's questions were discussed."];
            if (!ValidSignature(body.Signature)) errors["signature"] = ["The person deciding must sign on the screen."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var now = time.UtcNow;
            var me = http.User.SubjectId();
            var patient = await db.Patients.AsNoTracking().FirstAsync(x => x.Id == p.PatientId);
            var doctor = (await Clinical.StaffNames(db)).GetValueOrDefault(p.CreatedBy) ?? "the doctor";
            var consent = new TreatmentConsent
            {
                PlanId = p.Id, PatientId = p.PatientId, Decision = body.Decision!, OptionId = option?.Id, SignerName = signer!, SignerRelationship = body.SignerRelationship!,
                DiscussedRisks = true, DiscussedAlternatives = true, QuestionsAnswered = true,
                ConsentText = FillConsent(body.Decision == Accept ? AcceptTemplate : DeclineTemplate, signer!, body.SignerRelationship!, patient.FullName, doctor, option?.Title),
                PlanSnapshot = Snapshot(p), Signature = body.Signature!, RecordedBy = me,
                // PostgreSQL keeps microseconds: truncate first so the hash still verifies when the record is read back.
                RecordedAt = new DateTimeOffset(now.UtcTicks - now.UtcTicks % 10, TimeSpan.Zero),
            };
            consent.ContentHash = Hash(consent);
            db.TreatmentConsents.Add(consent);
            db.Entry(p).Property(x => x.Version).OriginalValue = body.Version;
            p.Status = body.Decision == Accept ? PlanStatus.Accepted : PlanStatus.Declined;
            p.AcceptedOptionId = option?.Id;
            p.DecidedAt = p.UpdatedAt = now;
            p.UpdatedBy = me;
            AuditLog.Add(db, http.User, body.Decision == Accept ? "TreatmentPlanAccepted" : "TreatmentPlanDeclined", "TreatmentPlan", p.Id,
                $"{option?.Title ?? "declined"}; signed by {signer} ({body.SignerRelationship})");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23505" })
            {
                return WrongState("A decision was already recorded for this plan.");
            }
            return Results.Ok(await Detail(db, time, http, p));
        });

        // Revise: a new draft replaces this plan (which becomes Superseded). An accepted plan carries over its unfinished items.
        plans.MapPost("/{id:guid}/revise", async (Guid id, PlanVersionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await Full(db).FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, p.PatientId, time.UtcNow)) return Results.Forbid();
            if (p.Status is not (PlanStatus.Presented or PlanStatus.Accepted or PlanStatus.Declined or PlanStatus.ConsentWithdrawn)) return WrongState("Only a presented or decided plan can be revised. Edit a draft directly.");
            var me = http.User.SubjectId();
            var now = time.UtcNow;
            var progress = await Progress(db, time, [p.Id]);
            var source = p.Status is PlanStatus.Accepted or PlanStatus.ConsentWithdrawn ? p.Options.Where(o => o.Id == p.AcceptedOptionId).ToList() : p.Options;
            var next = new TreatmentPlan { PatientId = p.PatientId, Title = p.Title, Notes = p.Notes, CreatedBy = me, CreatedAt = now, UpdatedBy = me, UpdatedAt = now, RevisesPlanId = p.Id };
            next.Options = source.Select((o, oi) =>
            {
                var opt = new TreatmentPlanOption { PlanId = next.Id, Title = o.Title, Recommended = o.Recommended, Benefits = o.Benefits, Considerations = o.Considerations, SortOrder = oi };
                opt.Items = o.Items.Where(i => progress.GetValueOrDefault(i.Id)?.State != "done").Select((i, ii) => new TreatmentPlanItem
                {
                    OptionId = opt.Id, PlanId = next.Id, Phase = i.Phase, Priority = i.Priority, Procedure = i.Procedure, Tooth = i.Tooth, EstimatedVisits = i.EstimatedVisits, Note = i.Note, SortOrder = ii,
                }).ToList();
                return opt;
            }).ToList();
            db.Entry(p).Property(x => x.Version).OriginalValue = body.Version;
            p.Status = PlanStatus.Superseded;
            p.UpdatedAt = now;
            p.UpdatedBy = me;
            db.TreatmentPlans.Add(next);
            AuditLog.Add(db, http.User, "TreatmentPlanRevised", "TreatmentPlan", p.Id, $"superseded by {next.Id}");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            return Results.Created($"/api/doctor/plans/{next.Id}", await Detail(db, time, http, next));
        });

        // The patient withdraws consent to an accepted plan. Any doctor caring for the patient can record it (patients may tell
        // whoever they see). Work already done stays recorded; open items stop being offered, and draft visits that still link
        // them cannot be signed until the links are removed. Append-only, hashed, once per plan.
        plans.MapPost("/{id:guid}/withdraw-consent", async (Guid id, ConsentWithdrawalRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await Full(db).FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, p.PatientId, time.UtcNow)) return Results.Forbid();
            if (p.Status != PlanStatus.Accepted) return WrongState("Consent can only be withdrawn from an accepted plan.");
            var errors = new Dictionary<string, string[]>();
            var signer = PublicEndpoints.Trim(body.SignerName, 120);
            if (signer is not { Length: >= 2 }) errors["signerName"] = ["Enter the name of the person withdrawing consent."];
            if (!PlanOptions.SignerRelationships.Contains(body.SignerRelationship)) errors["signerRelationship"] = ["Choose who is withdrawing consent."];
            if (!PlanOptions.WithdrawalMethods.Contains(body.Method)) errors["method"] = ["Choose how the withdrawal was received."];
            var reason = PublicEndpoints.Trim(body.Reason, 500);
            if (reason is not { Length: >= 5 }) errors["reason"] = ["Record the patient's reason or words (at least 5 characters)."];
            if (!body.ConsequencesExplained) errors["consequencesExplained"] = ["Confirm that the consequences of stopping treatment were explained."];
            if (body.Method == "In person" && !ValidSignature(body.Signature)) errors["signature"] = ["When withdrawn in person, the person withdrawing signs on the screen."];
            if (body.Method != "In person" && body.Signature is not null) errors["signature"] = ["A signature is only captured in person."];
            if (errors.Count > 0) return Results.ValidationProblem(errors);

            var progress = await Progress(db, time, [p.Id]);
            var items = p.Options.First(o => o.Id == p.AcceptedOptionId).Items;
            var done = items.Count(i => progress.GetValueOrDefault(i.Id)?.State == "done");
            var now = time.UtcNow;
            var w = new TreatmentConsentWithdrawal
            {
                PlanId = p.Id, PatientId = p.PatientId, SignerName = signer!, SignerRelationship = body.SignerRelationship!, Method = body.Method!, Reason = reason!,
                ConsequencesExplained = true, Signature = body.Method == "In person" ? body.Signature : null, ItemsDone = done, ItemsNotDone = items.Count - done,
                RecordedBy = http.User.SubjectId(), RecordedAt = new DateTimeOffset(now.UtcTicks - now.UtcTicks % 10, TimeSpan.Zero),
            };
            w.ContentHash = Hash(w);
            db.TreatmentConsentWithdrawals.Add(w);
            db.Entry(p).Property(x => x.Version).OriginalValue = body.Version;
            p.Status = PlanStatus.ConsentWithdrawn;
            p.UpdatedAt = now;
            p.UpdatedBy = http.User.SubjectId();
            AuditLog.Add(db, http.User, "TreatmentConsentWithdrawn", "TreatmentPlan", p.Id, $"{body.Method}; {done} done, {items.Count - done} not done");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23505" })
            {
                return WrongState("Consent was already withdrawn for this plan.");
            }
            return Results.Ok(await Detail(db, time, http, p));
        });

        // Withdraw: a draft is deleted (never shown to the patient); a presented plan is kept as Withdrawn.
        plans.MapPost("/{id:guid}/withdraw", async (Guid id, PlanVersionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var p = await Full(db).FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, p.PatientId, time.UtcNow)) return Results.Forbid();
            if (!CanEdit(p, http)) return Results.Problem("Only the doctor who created this plan, or the clinical lead, can withdraw it.", statusCode: 403, title: "Not allowed");
            if (p.Status is not (PlanStatus.Draft or PlanStatus.Presented)) return WrongState("A decided plan is kept as it is; revise it instead.");
            db.Entry(p).Property(x => x.Version).OriginalValue = body.Version;
            if (p.Status == PlanStatus.Draft) db.TreatmentPlans.Remove(p);
            else
            {
                p.Status = PlanStatus.Withdrawn;
                p.UpdatedAt = time.UtcNow;
                p.UpdatedBy = http.User.SubjectId();
            }
            AuditLog.Add(db, http.User, "TreatmentPlanWithdrawn", "TreatmentPlan", p.Id, p.Title);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            return Results.NoContent();
        });

        return app;
    }

    /// <summary>A PNG data URL of reasonable size whose bytes really are a PNG.</summary>
    public static bool ValidSignature(string? s)
    {
        const string prefix = "data:image/png;base64,";
        if (s is null || !s.StartsWith(prefix, StringComparison.Ordinal) || s.Length > MaxSignatureBytes * 4 / 3 + prefix.Length + 4) return false;
        try
        {
            var bytes = Convert.FromBase64String(s[prefix.Length..]);
            return bytes.Length is > 200 and <= MaxSignatureBytes && bytes.AsSpan(0, 8).SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A });
        }
        catch (FormatException) { return false; }
    }

    public sealed record OpenPlanItem(Guid Id, Guid PlanId, string PlanTitle, string Procedure, int? Tooth, int Phase, string Priority);

    /// <summary>Items of the patient's accepted plans (chosen option) not yet carried out by another visit.</summary>
    public static async Task<List<OpenPlanItem>> OpenItems(ClinicDbContext db, Guid patientId, Guid currentVisitId) =>
        await db.TreatmentPlanItems.AsNoTracking()
            .Join(db.TreatmentPlans.Where(p => p.PatientId == patientId && p.Status == PlanStatus.Accepted), i => i.PlanId, p => p.Id, (i, p) => new { i, p })
            .Where(x => x.i.OptionId == x.p.AcceptedOptionId && !db.TreatmentSteps.Any(s => s.PlanItemId == x.i.Id && s.VisitId != currentVisitId))
            .OrderBy(x => x.i.Phase).ThenBy(x => x.i.SortOrder)
            .Select(x => new OpenPlanItem(x.i.Id, x.p.Id, x.p.Title, x.i.Procedure, x.i.Tooth, x.i.Phase, x.i.Priority))
            .ToListAsync();
}
