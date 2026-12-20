using System.Diagnostics;
using System.Text.Json;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Assistant;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record ApproveAssistantRequest(
    string? Summary, string? Subjective, string? Objective, string? Assessment, string? Plan,
    string[]? MissingInformation, string[]? SuggestedQuestions, string[]? PatientReported = null);

/// <summary>Optional conversation for the scribe: used for this one generation only and never stored.</summary>
public sealed record GenerateAssistantRequest(string? Transcript);

/// <summary>
/// AI clinical assistant for the visit's author. Generate → doctor edits → Approve & save (or Discard).
/// Drafts only; never for Reception or patients; nothing reaches the record without approval.
/// </summary>
public static class AssistantEndpoints
{
    public static IEndpointRouteBuilder MapAssistantEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/visits/{visitId:guid}/assistant").RequireAuthorization(Policies.DoctorOnly);

        g.MapGet("/", async (Guid visitId, HttpContext http, ClinicDbContext db, ClinicTime time, IAssistantModel model) =>
        {
            var visit = await db.Visits.AsNoTracking().Include(v => v.Doctor).FirstOrDefaultAsync(v => v.Id == visitId);
            if (visit is null) return Results.NotFound();
            if (!(visit.Doctor.UserId == http.User.SubjectId() || (visit.Status == VisitStatus.Signed && await Clinical.CanAccessPatient(db, http.User, visit.PatientId, time.UtcNow))))
                return Results.Forbid();
            var notes = await db.AssistantNotes.AsNoTracking().Where(n => n.VisitId == visitId && n.Status != AssistantNoteStatus.Discarded)
                .OrderByDescending(n => n.GeneratedAt).ToListAsync();
            var names = await Clinical.StaffNames(db);
            return Results.Ok(new { available = model.IsAvailable, unavailable = model.Unavailable, external = model.External, model = model.Name, runtime = model.Runtime, notes = notes.Select(n => Dto(n, names)) });
        });

        g.MapPost("/generate", async (Guid visitId, GenerateAssistantRequest? body, HttpContext http, ClinicDbContext db, ClinicTime time, IAssistantModel model, ILoggerFactory logs, CancellationToken ct) =>
        {
            var transcript = string.IsNullOrWhiteSpace(body?.Transcript) ? null : body.Transcript.Trim();
            if (transcript?.Length > ClinicalAssistant.MaxTranscriptLength)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["transcript"] = [$"The conversation is too long (at most {ClinicalAssistant.MaxTranscriptLength} characters). Paste the relevant part."] });
            var visit = await Clinical.FullVisits(db).Include(v => v.Appointment).FirstOrDefaultAsync(v => v.Id == visitId, ct);
            if (visit is null) return Results.NotFound();
            if (visit.Doctor.UserId != http.User.SubjectId()) return Results.Forbid();
            if (visit.Status == VisitStatus.Signed) return Results.Problem("This visit is signed.", statusCode: 409, title: "Visit is signed");
            if (!model.IsAvailable)
                return Results.Problem($"{model.Unavailable} Nothing was generated. See README → AI clinical assistant.", statusCode: 503, title: "AI assistant not available");

            var history = await db.MedicalHistory.AsNoTracking().Where(h => h.PatientId == visit.PatientId).OrderByDescending(h => h.RecordedAt).FirstOrDefaultAsync(ct);
            var previous = await Clinical.FullVisits(db).AsNoTracking()
                .Where(v => v.PatientId == visit.PatientId && v.Id != visit.Id && v.Status == VisitStatus.Signed).OrderByDescending(v => v.SignedAt).Take(5).ToListAsync(ct);
            var grounding = ClinicalAssistant.Ground(visit, visit.Appointment, visit.Patient, history, previous, time.Today, transcript);

            var timer = Stopwatch.StartNew();
            string raw;
            try { raw = await model.CompleteAsync(ClinicalAssistant.SystemPrompt, grounding.Facts, ct); }
            catch (AssistantUnavailableException ex) { return Results.Problem(ex.Message, statusCode: 503, title: "AI assistant not available"); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logs.CreateLogger("Assistant").LogError(ex, "The assistant model failed"); // no prompt or conversation in the log
                return Results.Problem("The AI model failed. Nothing was saved — try Generate again.", statusCode: 502, title: "No usable answer");
            }
            var parsed = ClinicalAssistant.Parse(raw);
            var draft = parsed is null ? null : ClinicalAssistant.Validate(parsed, grounding);
            if (draft is null)
                return Results.Problem("The model's answer could not be read. Nothing was saved — try Generate again.", statusCode: 502, title: "No usable answer");

            var note = new AssistantNote
            {
                VisitId = visit.Id, PatientId = visit.PatientId, RequestedBy = http.User.SubjectId(), Model = model.Name,
                GeneratedAt = time.UtcNow, GenerationMs = (int)timer.ElapsedMilliseconds, 
                // The model may repeat the conversation word for word, so for a scribe draft the checked note is kept instead.
                GeneratedJson = Clip(transcript is null ? raw : JsonSerializer.Serialize(draft, JsonSerializerOptions.Web), 8000),
                Summary = draft.Summary, Subjective = draft.Subjective, Objective = draft.Objective, Assessment = draft.Assessment, Plan = draft.Plan,
                MissingInformation = draft.MissingInformation, SuggestedQuestions = draft.SuggestedQuestions, SafetyWarnings = draft.SafetyWarnings,
                PatientReported = draft.PatientReported, LeftOut = draft.LeftOut, FromConversation = transcript is not null,
            };
            // Older unapproved suggestions are superseded.
            await db.AssistantNotes.Where(n => n.VisitId == visit.Id && n.Status == AssistantNoteStatus.Generated)
                .ExecuteUpdateAsync(s => s.SetProperty(n => n.Status, AssistantNoteStatus.Discarded).SetProperty(n => n.DiscardedAt, time.UtcNow), ct);
            db.AssistantNotes.Add(note);
            AuditLog.Add(db, http.User, "AssistantGenerated", "Visit", visit.Id, (model.Runtime is { } runtime ? $"{model.Name} · {runtime}" : model.Name) + (transcript is null ? "" : " · with conversation")); // no clinical content in the audit
            await db.SaveChangesAsync(ct);
            return Results.Ok(Dto(note, await Clinical.StaffNames(db)));
        }).RequireRateLimiting("search");

        g.MapPut("/{noteId:guid}/approve", async (Guid visitId, Guid noteId, ApproveAssistantRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var (note, error) = await Editable(db, http, visitId, noteId);
            if (error is not null) return error;
            var edited = new[]
            {
                (note!.Summary, body.Summary), (note.Subjective, body.Subjective), (note.Objective, body.Objective),
                (note.Assessment, body.Assessment), (note.Plan, body.Plan),
            }.Any(p => (p.Item2 ?? "").Trim() != p.Item1)
                || !(body.MissingInformation ?? []).SequenceEqual(note.MissingInformation)
                || !(body.SuggestedQuestions ?? []).SequenceEqual(note.SuggestedQuestions)
                || !(body.PatientReported ?? []).SequenceEqual(note.PatientReported);
            note.Summary = Trim(body.Summary, 800);
            note.Subjective = Trim(body.Subjective, 800);
            note.Objective = Trim(body.Objective, 800);
            note.Assessment = Trim(body.Assessment, 600);
            note.Plan = Trim(body.Plan, 600);
            note.MissingInformation = DoctorEndpoints.Clean(body.MissingInformation, 10, 200);
            note.SuggestedQuestions = DoctorEndpoints.Clean(body.SuggestedQuestions, 10, 200);
            note.PatientReported = DoctorEndpoints.Clean(body.PatientReported, 10, 200);
            if (note.Summary.Length == 0) return Results.ValidationProblem(new Dictionary<string, string[]> { ["summary"] = ["The summary cannot be empty."] });
            note.LeftOut = []; // never part of the approved note
            note.EditedByDoctor = edited;
            note.Status = AssistantNoteStatus.Approved;
            note.ApprovedAt = time.UtcNow;
            note.ApprovedBy = http.User.SubjectId();
            AuditLog.Add(db, http.User, edited ? "AssistantApprovedEdited" : "AssistantApproved", "Visit", visitId);
            await db.SaveChangesAsync();
            return Results.Ok(Dto(note, await Clinical.StaffNames(db)));
        });

        g.MapPost("/{noteId:guid}/discard", async (Guid visitId, Guid noteId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var (note, error) = await Editable(db, http, visitId, noteId);
            if (error is not null) return error;
            note!.Status = AssistantNoteStatus.Discarded;
            note.DiscardedAt = time.UtcNow;
            AuditLog.Add(db, http.User, "AssistantDiscarded", "Visit", visitId);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        return app;
    }

    private static async Task<(AssistantNote? Note, IResult? Error)> Editable(ClinicDbContext db, HttpContext http, Guid visitId, Guid noteId)
    {
        var visit = await db.Visits.AsNoTracking().Include(v => v.Doctor).FirstOrDefaultAsync(v => v.Id == visitId);
        if (visit is null) return (null, Results.NotFound());
        if (visit.Doctor.UserId != http.User.SubjectId()) return (null, Results.Forbid());
        if (visit.Status == VisitStatus.Signed) return (null, Results.Problem("This visit is signed.", statusCode: 409, title: "Visit is signed"));
        var note = await db.AssistantNotes.FirstOrDefaultAsync(n => n.Id == noteId && n.VisitId == visitId);
        if (note is null || note.Status == AssistantNoteStatus.Discarded) return (null, Results.NotFound());
        return (note, null);
    }

    private static string Clip(string s, int max) => s.Length > max ? s[..max] : s;
    private static string Trim(string? s, int max) => (s ?? "").Trim() is var t && t.Length > max ? t[..max] : (s ?? "").Trim();

    public static object Dto(AssistantNote n, Dictionary<Guid, string> names) => new
    {
        n.Id,
        status = n.Status.ToString(),
        n.Model,
        n.GeneratedAt,
        n.GenerationMs,
        n.Summary,
        n.Subjective,
        n.Objective,
        n.Assessment,
        n.Plan,
        n.MissingInformation,
        n.SuggestedQuestions,
        n.PatientReported,
        n.LeftOut,
        n.FromConversation,
        n.SafetyWarnings,
        n.EditedByDoctor,
        n.ApprovedAt,
        approvedBy = n.ApprovedBy is { } a ? names.GetValueOrDefault(a) : null,
    };
}
