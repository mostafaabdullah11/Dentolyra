using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Assistant;
using Clinic.Api.Services.Explain;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record DraftExplanationRequest(string[]? Keys, string? Language, bool Ai = true);
/// <param name="Draft">The sealed draft this text started from.</param>
/// <param name="UsedAi">True when the dentist started from the model's wording, false for the standard wording.</param>
public sealed record ApproveExplanationRequest(string? Draft, string? Text, bool UsedAi);

/// <summary>
/// Explanations for the patient (Phase 5f): the dentist selects documented entries → language → draft → edits → approves.
/// Nothing is stored before approval: the draft travels with the dentist as a sealed text (encrypted, for this dentist and
/// patient, valid for a few hours), so the saved explanation knows its true sources and whether AI worded it. Showing it
/// in the patient portal is a second, separate decision.
/// </summary>
public static class ExplanationEndpoints
{
    private static readonly TimeSpan DraftLife = TimeSpan.FromHours(8);

    private sealed record SavedSource(string Kind, string Text, string? Date, string Source, string Link);
    private sealed record SealedDraft(Guid PatientId, Guid UserId, string Language, string[] Keys, SavedSource[] Sources, string Standard, string? Worded, string? Model);

    public static void MapExplanationEndpoints(this WebApplication app)
    {
        var g = app.MapGroup("/api/doctor").RequireAuthorization(Policies.DoctorOnly);

        g.MapGet("/patients/{id:guid}/explanations", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time, IAssistantModel model, CancellationToken ct) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            if (await Explanation.FactsAsync(db, id, http.User.SubjectId(), time, ct) is not { } facts) return Results.NotFound();
            var patient = await db.Patients.AsNoTracking().FirstAsync(p => p.Id == id, ct);
            var saved = await db.Explanations.AsNoTracking().Where(x => x.PatientId == id).OrderByDescending(x => x.ApprovedAt).ToListAsync(ct);
            var names = await Clinical.StaffNames(db);
            AuditLog.Add(db, http.User, "ExplanationsViewed", "Patient", id);
            await db.SaveChangesAsync(ct);
            return Results.Ok(new
            {
                patient = new { patient.Id, patient.FullName, patient.Code },
                aiAvailable = model.IsAvailable,
                aiExternal = model.External,
                maxItems = PatientExplanations.MaxItems,
                hasPortal = await db.PortalLinks.AnyAsync(l => l.PatientId == id && l.RevokedAt == null, ct),
                facts = facts.Select(f => new { f.Key, f.Kind, f.Text, date = f.Date is { } d ? PlainLanguage.DateEn(d) : null, f.Source, f.Link, f.Conflict, explained = f.Plain is not null }),
                saved = saved.Select(x => Dto(x, names)),
            });
        });

        g.MapPost("/patients/{id:guid}/explanations/draft", async (Guid id, DraftExplanationRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IAssistantModel model, IDataProtectionProvider protection, ILoggerFactory logs, CancellationToken ct) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            if (body.Language is not ("en" or "ar")) return Invalid("language", "Choose English or Arabic.");
            var keys = (body.Keys ?? []).Distinct().ToArray();
            if (keys.Length is < 1 or > PatientExplanations.MaxItems) return Invalid("keys", $"Choose 1 to {PatientExplanations.MaxItems} entries to explain.");
            if (await Explanation.FactsAsync(db, id, http.User.SubjectId(), time, ct) is not { } facts) return Results.NotFound();
            var chosen = facts.Where(f => keys.Contains(f.Key)).ToList();
            if (chosen.Count != keys.Length) return Changed();

            var standard = chosen.Select(f => Explanation.Standard(f, body.Language)).ToList();
            var standardText = Explanation.Compose(standard, body.Language);
            string? worded = null, problem = null;
            var timer = Stopwatch.StartNew();
            var askModel = body.Ai && body.Language == "en";
            if (askModel && !model.IsAvailable) problem = $"{model.Unavailable} This is the clinic’s standard wording.";
            else if (askModel)
            {
                try
                {
                    var name = await db.Patients.Where(p => p.Id == id).Select(p => p.FullName).FirstAsync(ct);
                    var raw = await model.CompleteAsync(Explanation.SystemPrompt, Explanation.Prompt(chosen, PromptPrivacy.NameTokens(name)), ct, Explanation.Format(standard.Count));
                    var (items, reworded) = Explanation.Merge(standard, Explanation.Parse(raw) ?? []);
                    if (reworded > 0) worded = Explanation.Compose(items, body.Language);
                    else problem = "The AI wording did not say exactly what the record says, so this is the clinic’s standard wording.";
                }
                catch (AssistantUnavailableException ex) { problem = $"{ex.Message} This is the clinic’s standard wording."; }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logs.CreateLogger("Assistant").LogError("The model failed while wording an explanation ({Error})", ex.GetType().Name); // no clinical content in the log
                    problem = "The AI model failed, so this is the clinic’s standard wording.";
                }
            }
            var draft = new SealedDraft(id, http.User.SubjectId(), body.Language, keys,
                [.. chosen.Select(f => new SavedSource(f.Kind, f.Text, f.Date is { } d ? PlainLanguage.DateEn(d) : null, f.Source, f.Link))], standardText, worded, worded is null ? null : model.Name);
            AuditLog.Add(db, http.User, "ExplanationDrafted", "Patient", id, $"{body.Language} · {chosen.Count} entries{(worded is null ? "" : $" · worded by {model.Name}")}"); // never the text
            await db.SaveChangesAsync(ct);
            return Results.Ok(new
            {
                draft = Protector(protection).Protect(JsonSerializer.Serialize(draft), DraftLife),
                language = body.Language,
                standard = standardText,
                worded,
                model = draft.Model,
                generationMs = askModel ? (int?)timer.ElapsedMilliseconds : null,
                gaps = Explanation.Gaps(chosen),
                sources = draft.Sources,
                problem,
            });
        }).RequireRateLimiting("search");

        g.MapPost("/patients/{id:guid}/explanations", async (Guid id, ApproveExplanationRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IDataProtectionProvider protection, CancellationToken ct) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            SealedDraft draft;
            try { draft = JsonSerializer.Deserialize<SealedDraft>(Protector(protection).Unprotect(body.Draft ?? ""))!; }
            catch (Exception ex) when (ex is CryptographicException or FormatException or JsonException) { return Results.Conflict(new { title = "This draft is no longer valid. Write it again; your text is still on the page." }); }
            if (draft.PatientId != id || draft.UserId != http.User.SubjectId()) return Results.Conflict(new { title = "This draft belongs to another patient or dentist. Write it again." });

            var text = (body.Text ?? "").Replace("\r\n", "\n").Trim();
            if (text.Length is < PatientExplanations.TextMin or > PatientExplanations.TextMax)
                return Invalid("text", $"The explanation must have {PatientExplanations.TextMin} to {PatientExplanations.TextMax} characters.");
            var facts = await Explanation.FactsAsync(db, id, http.User.SubjectId(), time, ct);
            if (facts is null || !draft.Keys.All(k => facts.Any(f => f.Key == k))) return Changed();

            var ai = body.UsedAi && draft.Worded is not null;
            var saved = new PatientExplanation
            {
                PatientId = id, Language = draft.Language, Text = text, SourcesJson = JsonSerializer.Serialize(draft.Sources, JsonSerializerOptions.Web),
                Model = ai ? draft.Model : null, EditedByDoctor = text != (ai ? draft.Worded : draft.Standard)!.Trim(),
                ApprovedBy = http.User.SubjectId(), ApprovedAt = time.UtcNow,
            };
            db.Explanations.Add(saved);
            AuditLog.Add(db, http.User, saved.EditedByDoctor ? "ExplanationApprovedEdited" : "ExplanationApproved", "Patient", id, draft.Language);
            await db.SaveChangesAsync(ct);
            return Results.Created($"/api/doctor/explanations/{saved.Id}", Dto(saved, await Clinical.StaffNames(db)));
        });

        g.MapGet("/explanations/{xid:guid}", async (Guid xid, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var x = await db.Explanations.AsNoTracking().FirstOrDefaultAsync(e => e.Id == xid);
            if (x is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, x.PatientId, time.UtcNow)) return Results.Forbid();
            var patient = await db.Patients.AsNoTracking().FirstAsync(p => p.Id == x.PatientId);
            AuditLog.Add(db, http.User, "ExplanationsViewed", "Patient", x.PatientId);
            await db.SaveChangesAsync();
            return Results.Ok(new { patient = new { patient.Id, patient.FullName, patient.Code }, explanation = Dto(x, await Clinical.StaffNames(db)) });
        });

        g.MapPost("/explanations/{xid:guid}/share", (Guid xid, HttpContext http, ClinicDbContext db, ClinicTime time) => Change(xid, share: true, http, db, time));
        g.MapPost("/explanations/{xid:guid}/withdraw", (Guid xid, HttpContext http, ClinicDbContext db, ClinicTime time) => Change(xid, share: false, http, db, time));

        app.MapGet("/api/portal/explanations", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await PortalEndpoints.IsLinked(db, http.User.SubjectId(), patientId)) return Results.Forbid();
            var shared = db.Explanations.Where(x => x.PatientId == patientId && x.SharedAt != null && x.WithdrawnAt == null);
            var list = await shared.AsNoTracking().OrderByDescending(x => x.SharedAt).ToListAsync();
            if (list.Count == 0) return Results.Ok(Array.Empty<object>());
            var now = time.UtcNow;
            var names = await Clinical.StaffNames(db);
            await shared.Where(x => x.FirstViewedAt == null).ExecuteUpdateAsync(u => u.SetProperty(x => x.FirstViewedAt, now));
            AuditLog.Add(db, http.User, "PortalExplanationsViewed", "Patient", patientId);
            await db.SaveChangesAsync();
            return Results.Ok(list.Select(x => new
            {
                x.Id, x.Language, x.Text, writtenOn = time.Date(x.ApprovedAt), sharedOn = time.Date(x.SharedAt!.Value),
                dentist = names.GetValueOrDefault(x.ApprovedBy) ?? "Your dentist", isNew = x.FirstViewedAt is null,
            }));
        }).RequireAuthorization(Policies.PatientOnly);
    }

    private static ITimeLimitedDataProtector Protector(IDataProtectionProvider p) => p.CreateProtector("Clinic.PatientExplanation.Draft.v1").ToTimeLimitedDataProtector();
    private static IResult Invalid(string field, string message) => Results.ValidationProblem(new Dictionary<string, string[]> { [field] = [message] });
    private static IResult Changed() => Results.Conflict(new { title = "The record has changed and an entry you chose is no longer current. Choose the entries again and write a new explanation." });

    /// <summary>One conditional update each: of two people sharing or withdrawing at once exactly one succeeds.</summary>
    private static async Task<IResult> Change(Guid xid, bool share, HttpContext http, ClinicDbContext db, ClinicTime time)
    {
        var x = await db.Explanations.AsNoTracking().FirstOrDefaultAsync(e => e.Id == xid);
        if (x is null) return Results.NotFound();
        if (!await Clinical.CanAccessPatient(db, http.User, x.PatientId, time.UtcNow)) return Results.Forbid();
        if (share && !await db.PortalLinks.AnyAsync(l => l.PatientId == x.PatientId && l.RevokedAt == null))
            return Results.Conflict(new { title = "This patient has no portal account. Print the explanation, or ask Reception to link an account." });
        var (now, by) = (time.UtcNow, http.User.SubjectId());
        await using var tx = await db.Database.BeginTransactionAsync();
        var changed = share
            ? await db.Explanations.Where(e => e.Id == xid && e.SharedAt == null).ExecuteUpdateAsync(u => u.SetProperty(e => e.SharedAt, now).SetProperty(e => e.SharedBy, by))
            : await db.Explanations.Where(e => e.Id == xid && e.SharedAt != null && e.WithdrawnAt == null).ExecuteUpdateAsync(u => u.SetProperty(e => e.WithdrawnAt, now).SetProperty(e => e.WithdrawnBy, by));
        if (changed == 0) return Results.Conflict(new { title = share ? "This explanation was already shared. Write a new one to share it again." : "This explanation is not shown in the portal." });
        AuditLog.Add(db, http.User, share ? "ExplanationShared" : "ExplanationWithdrawn", "Patient", x.PatientId);
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return Results.NoContent();
    }

    private static object Dto(PatientExplanation x, Dictionary<Guid, string> names) => new
    {
        x.Id, x.Language, x.Text, x.Model, x.EditedByDoctor, x.ApprovedAt, approvedBy = names.GetValueOrDefault(x.ApprovedBy) ?? "Unknown",
        sources = JsonSerializer.Deserialize<JsonElement>(x.SourcesJson), x.SharedAt, x.WithdrawnAt, x.FirstViewedAt,
    };
}
