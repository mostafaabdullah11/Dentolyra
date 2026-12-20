using System.Diagnostics;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Assistant;
using Clinic.Api.Services.Records;
using Clinic.Domain;
using Clinic.Infrastructure;

namespace Clinic.Api.Endpoints;

/// <param name="Ai">False: only the record entries (instant). True: also let the local model word an answer from them.</param>
public sealed record RecordQuestionRequest(string? Question, bool Ai = false);

/// <summary>
/// Questions about one patient's record, answered only from that record with a source for every fact. Read-only: neither
/// the question nor the answer is stored or logged.
/// </summary>
public static class RecordQuestionEndpoints
{
    public static IEndpointRouteBuilder MapRecordQuestionEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/doctor/patients/{id:guid}/ask", async (Guid id, RecordQuestionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, IAssistantModel model, ILoggerFactory logs, CancellationToken ct) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var question = body.Question?.Trim() ?? "";
            if (question.Length is < 3 or > RecordQuestion.MaxLength)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["question"] = [$"Write a question of 3 to {RecordQuestion.MaxLength} characters."] });
            var set = await PatientEvidence.BuildAsync(db, id, http.User.SubjectId(), time, ct);
            if (set is null) return Results.NotFound();

            var selection = RecordQuestion.Select(question, set);
            var notes = selection.Notes.ToList();
            if (RecordQuestion.OtherPerson(question, set) is { } other)
                notes.Insert(0, $"These answers come only from the record of {set.PatientName}. “{other}” does not appear in it.");
            var facts = selection.Facts.ToList();
            List<AnswerSentence> answer = [];
            var suggested = false;
            string? problem = null;
            var timer = Stopwatch.StartNew();

            // A contradiction or a request for advice is shown as recorded; the model must not smooth it over.
            var askModel = body.Ai && selection.Wordable;
            if (askModel && !model.IsAvailable) problem = $"{model.Unavailable} Only the record entries are shown.";
            else if (askModel)
            {
                // Not understood by the rules: the model looks through the record and points at entries.
                var pool = selection.Understood ? facts : [.. set.Items.Where(e => e.Kind is not EvidenceKind.Missing && e.Topic != Topics.Visit).OrderBy(e => e.Kind == EvidenceKind.Past).ThenByDescending(e => e.At).Take(60)];
                try
                {
                    var draft = pool.Count == 0 ? null : RecordAnswer.Parse(await model.CompleteAsync(RecordAnswer.SystemPrompt, RecordAnswer.Prompt(question, pool, PromptPrivacy.NameTokens(set.PatientName)), ct, RecordAnswer.Format));
                    if (draft is not null && !selection.Understood)
                    {
                        // A model that points at everything found nothing.
                        facts = draft.Entries.Length > 5 ? [] : [.. draft.Entries.Where(n => n >= 1 && n <= pool.Count).Select(n => pool[n - 1])];
                        suggested = facts.Count > 0;
                    }
                    // A suggestion is only a list to look at; a worded answer needs entries the rules found themselves.
                    if (draft is not null && selection.Understood) answer = RecordAnswer.Check(draft.Sentences, facts);
                }
                catch (AssistantUnavailableException ex) { problem = ex.Message; }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logs.CreateLogger("Assistant").LogError("The model failed while answering a record question ({Error})", ex.GetType().Name); // no clinical content in the log
                    problem = "The AI model failed, so only the record entries are shown.";
                }
            }
            var nothing = facts.Count == 0 && (selection.Understood || body.Ai);
            AuditLog.Add(db, http.User, "RecordQuestionAsked", "Patient", id, $"{facts.Count} record entries{(answer.Count > 0 ? $" · worded by {model.Name}" : suggested ? $" · searched by {model.Name}" : "")}"); // never the question
            await db.SaveChangesAsync(ct);
            return Results.Ok(new
            {
                patient = set.PatientName,
                understood = selection.Understood,
                suggested,
                notes = nothing && notes.Count == 0 ? ["Not documented: nothing in this record answers that."] : notes,
                facts = facts.Select((f, i) => new { number = i + 1, text = f.Text, kind = f.Kind.ToString().ToLowerInvariant(), date = f.Date, source = f.Source, link = f.Link.Length > 0 ? f.Link : null }),
                more = selection.More,
                answer = answer.Select(a => new { text = a.Text, sources = a.Sources }),
                // Wording one entry adds nothing.
                canAskAi = model.IsAvailable && selection.Wordable && (!selection.Understood || facts.Count(f => f.Kind != EvidenceKind.Missing) > 1),
                external = model.External,
                model = answer.Count > 0 || suggested ? model.Name : null,
                generationMs = body.Ai && askModel ? (int?)timer.ElapsedMilliseconds : null,
                problem,
            });
        }).RequireAuthorization(Policies.DoctorOnly).RequireRateLimiting("search");
        return app;
    }
}
