using System.Diagnostics;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Assistant;
using Clinic.Api.Services.Speech;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Clinic.Api.Endpoints;

public sealed record ChartCommandsRequest(string? Text);

/// <summary>
/// Voice input for the visit's author: a recording becomes text (local model), the dentist corrects it, and only then is
/// it used, either as the scribe's conversation or as charting commands to preview. The recording and the text are never
/// stored or logged; the audit keeps only that a recording of N seconds was transcribed and that consent was confirmed.
/// </summary>
public static class SpeechEndpoints
{
    public static IEndpointRouteBuilder MapSpeechEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/visits/{visitId:guid}/speech").RequireAuthorization(Policies.DoctorOnly);

        // Asked for when the dentist opens the recorder, so the model can get ready while they speak.
        g.MapGet("/", async (Guid visitId, HttpContext http, ClinicDbContext db, ISpeechModel model, IOptions<SpeechOptions> options) =>
        {
            if (await Denied(db, http, visitId, default) is { } denied) return denied;
            model.WarmUp();
            return Results.Ok(new
            {
                available = model.IsAvailable, model = model.Name, runtime = model.Runtime,
                maxConversationSeconds = options.Value.MaxConversationSeconds, maxChartSeconds = options.Value.MaxChartSeconds,
            });
        });

        g.MapPost("/transcribe", async (Guid visitId, string? purpose, string? language, bool? consent, HttpContext http, ClinicDbContext db,
            ISpeechModel model, IOptions<SpeechOptions> options, ILoggerFactory logs, CancellationToken ct) =>
        {
            if (await Denied(db, http, visitId, ct) is { } denied) return denied;
            if (purpose is not ("conversation" or "chart")) return Invalid("purpose", "Choose conversation or chart.");
            if (language is not ("auto" or "ar" or "en")) return Invalid("language", "Choose auto, ar or en.");
            // Charting is the dentist dictating alone; a conversation records the patient, who must have agreed.
            if (purpose == "conversation" && consent != true) return Invalid("consent", "Confirm that the patient agreed to be recorded.");
            if (!model.IsAvailable)
                return Results.Problem("The local speech model is not installed on this server, so nothing was transcribed. Type or paste the text instead.", statusCode: 503, title: "Voice input not available");

            if (http.Request.ContentType?.Split(';')[0].Trim() is not ("audio/wav" or "audio/x-wav" or "audio/wave"))
                return Results.Problem("Send the recording as audio/wav.", statusCode: 415, title: "Unsupported audio");
            var maxSeconds = purpose == "chart" ? options.Value.MaxChartSeconds : options.Value.MaxConversationSeconds;
            var tooLong = Results.Problem($"The recording is too long (at most {(maxSeconds >= 120 ? $"{maxSeconds / 60} minutes" : $"{maxSeconds} seconds")}). Record a shorter part.", statusCode: 413, title: "Recording too long");
            var file = await ReadBody(http, WavAudio.MaxBytes(maxSeconds), ct);
            if (file is null) return tooLong;
            var (samples, problem) = WavAudio.Read(file);
            Array.Clear(file);
            if (samples is null) return Invalid("audio", problem!);
            var seconds = WavAudio.Seconds(samples);
            if (seconds > maxSeconds) return tooLong;
            if (seconds < 0.3) return Invalid("audio", "The recording is too short.");
            var silent = Results.Problem("No speech was heard in the recording. Check the microphone and try again.", statusCode: 422, title: "No speech heard");
            if (!WavAudio.HasSound(samples)) return silent;

            var timer = Stopwatch.StartNew();
            SpeechResult result;
            try { result = await model.TranscribeAsync(samples, language, purpose == "chart" ? SpeechPurpose.Chart : SpeechPurpose.Conversation, ct); }
            catch (AssistantUnavailableException ex) { return Results.Problem(ex.Message, statusCode: 503, title: "Voice input not available"); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logs.CreateLogger("Speech").LogError("Speech recognition failed: {Error}", ex.GetType().Name); // never the content
                return Results.Problem("The local speech model failed. The recording is still in your browser: try again, or type the text.", statusCode: 502, title: "Not transcribed");
            }
            finally { Array.Clear(samples); }
            if (result.Lines.Count == 0) return silent;

            AuditLog.Add(db, http.User, "SpeechTranscribed", "Visit", visitId,
                $"{purpose} · {Math.Ceiling(seconds)} s{(purpose == "conversation" ? " · patient consent confirmed" : "")} · recording not stored · {model.Runtime ?? model.Name}");
            await db.SaveChangesAsync(ct);
            return Results.Ok(new
            {
                lines = result.Lines.Select(l => new { l.Text, l.Start, l.End, l.Unsure, speaker = purpose == "chart" ? "doctor" : SpeechText.GuessSpeaker(l.Text) }),
                result.Language, seconds = Math.Round(seconds, 1), ms = (int)timer.ElapsedMilliseconds, model = model.Name, model.Runtime,
            });
        }).RequireRateLimiting("speech");

        // Reads charting commands from text the dentist has seen. Proposes only; saving goes through the visit draft.
        g.MapPost("/chart-commands", async (Guid visitId, ChartCommandsRequest body, HttpContext http, ClinicDbContext db, CancellationToken ct) =>
        {
            if (await Denied(db, http, visitId, ct) is { } denied) return denied;
            var text = (body.Text ?? "").Trim();
            if (text.Length == 0) return Invalid("text", "Say or type a charting command first.");
            if (text.Length > ChartCommands.MaxLength) return Invalid("text", $"At most {ChartCommands.MaxLength} characters.");
            return Results.Ok(ChartCommands.Parse(text));
        });

        return app;
    }

    private static IResult Invalid(string field, string message) => Results.ValidationProblem(new Dictionary<string, string[]> { [field] = [message] });

    /// <summary>The request body, or null when it is larger than allowed (nothing beyond the limit is read).</summary>
    private static async Task<byte[]?> ReadBody(HttpContext http, long maxBytes, CancellationToken ct)
    {
        if (http.Request.ContentLength > maxBytes) return null;
        if (http.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit) limit.MaxRequestBodySize = maxBytes;
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        try
        {
            for (int n; (n = await http.Request.Body.ReadAsync(chunk, ct)) > 0;)
            {
                if (buffer.Length + n > maxBytes) return null;
                buffer.Write(chunk, 0, n);
            }
        }
        catch (BadHttpRequestException ex) when (ex.StatusCode == StatusCodes.Status413PayloadTooLarge) { return null; }
        return buffer.ToArray();
    }

    /// <summary>Voice input belongs to the visit's author while the visit is a draft.</summary>
    private static async Task<IResult?> Denied(ClinicDbContext db, HttpContext http, Guid visitId, CancellationToken ct)
    {
        var visit = await db.Visits.AsNoTracking().Where(v => v.Id == visitId).Select(v => new { v.Doctor.UserId, v.Status }).FirstOrDefaultAsync(ct);
        if (visit is null) return Results.NotFound();
        if (visit.UserId != http.User.SubjectId()) return Results.Forbid();
        return visit.Status == VisitStatus.Signed ? Results.Problem("This visit is signed.", statusCode: 409, title: "Visit is signed") : null;
    }
}
