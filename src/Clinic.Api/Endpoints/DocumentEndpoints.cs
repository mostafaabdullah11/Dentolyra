using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record IssueDocumentRequest(string? Kind, Guid EntityId);

/// <summary>
/// Printed documents. Issuing records who printed what and gives the paper a verification code (QR). The public check
/// recomputes the hash from the live record, so a printout of a record that was amended or revised afterwards is reported
/// as changed. The check reveals only what is needed to compare with the paper (no full name, no clinical notes).
/// </summary>
public static class DocumentEndpoints
{
    public const string Prescription = "prescription", VisitSummary = "visit-summary", Plan = "plan";
    const string Alphabet = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no 0/O, 1/I/L, U

    sealed record Content(Guid PatientId, string Canonical, string Date, string? Doctor, string Title, string[] Lines);

    static string Hash(string canonical) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));

    static string NewCode() => string.Concat(Enumerable.Range(0, 12).Select(_ => Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)]));

    /// <summary>The canonical content of a printable document, or null when that document does not exist (yet).</summary>
    static async Task<Content?> Load(ClinicDbContext db, ClinicTime time, string kind, Guid id)
    {
        var names = await Clinical.StaffNames(db);
        if (kind is Prescription or VisitSummary)
        {
            var v = await Clinical.FullVisits(db).AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (v is null || v.Status != VisitStatus.Signed) return null;
            var date = time.Date(v.SignedAt!.Value)!;
            var doctor = v.SignedBy is { } s ? names.GetValueOrDefault(s) : null;
            if (kind == Prescription)
            {
                var rx = v.Prescriptions.OrderBy(p => p.CreatedAt).ToList();
                if (rx.Count == 0) return null;
                var canonical = JsonSerializer.Serialize(new { v.Id, v.SignedAt, v.SignedBy, rx = rx.Select(p => new { p.Medication, p.Instructions }) });
                return new Content(v.PatientId, canonical, date, doctor, "Prescription", rx.Select(p => p.Medication).ToArray());
            }
            var summary = JsonSerializer.Serialize(new
            {
                v.Id, v.SignedAt, v.SignedBy, draft = Clinical.DraftDto(v), v.SafetyAcknowledgements,
                amendments = v.Amendments.OrderBy(a => a.CreatedAt).Select(a => new { a.Id, a.Reason, a.Text, a.CreatedAt }),
            });
            // Public lines never include the diagnosis or notes: only what lets a reader match the paper.
            return new Content(v.PatientId, summary, date, doctor, "Visit summary", [$"{v.Prescriptions.Count} prescribed medicine(s)", v.Amendments.Count == 0 ? "No amendments" : $"{v.Amendments.Count} amendment(s)"]);
        }
        if (kind == Plan)
        {
            var p = await db.TreatmentPlans.AsNoTracking().Include(x => x.Options).ThenInclude(o => o.Items).AsSplitQuery().FirstOrDefaultAsync(x => x.Id == id);
            if (p is null || p.Status == PlanStatus.Draft) return null;
            var consent = await db.TreatmentConsents.AsNoTracking().FirstOrDefaultAsync(c => c.PlanId == id);
            var canonical = JsonSerializer.Serialize(new { snapshot = PlanEndpoints.Snapshot(p), status = p.Status.ToString(), consent = consent?.ContentHash });
            var lines = new List<string> { $"{p.Options.Count} option(s)" };
            if (consent is not null) lines.Add(consent.Decision == PlanEndpoints.Accept ? "Accepted with signed consent" : "Declined (informed refusal signed)");
            return new Content(p.PatientId, canonical, time.Date(p.PresentedAt ?? p.UpdatedAt)!, names.GetValueOrDefault(p.CreatedBy), "Treatment plan" /* the title is free text and may name a diagnosis */, lines.ToArray());
        }
        return null;
    }

    static string Initials(string fullName) =>
        string.Join(" ", fullName.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(3).Select(w => $"{char.ToUpperInvariant(w[0])}."));

    public static IEndpointRouteBuilder MapDocumentEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/documents/issue", async (IssueDocumentRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (body.Kind is not (Prescription or VisitSummary or Plan))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["kind"] = ["Choose prescription, visit-summary or plan."] });
            var content = await Load(db, time, body.Kind, body.EntityId);
            if (content is null) return Results.Problem("Only signed visits (with a prescription, for a prescription) and presented plans can be printed.", statusCode: 409, title: "Nothing to print yet");
            if (!await Clinical.CanAccessPatient(db, http.User, content.PatientId, time.UtcNow)) return Results.Forbid();
            var hash = Hash(content.Canonical);
            var doc = await db.IssuedDocuments.AsNoTracking().FirstOrDefaultAsync(d => d.Kind == body.Kind && d.EntityId == body.EntityId && d.ContentHash == hash);
            if (doc is null)
            {
                doc = new IssuedDocument { Kind = body.Kind, EntityId = body.EntityId, PatientId = content.PatientId, Code = NewCode(), ContentHash = hash, IssuedBy = http.User.SubjectId(), IssuedAt = time.UtcNow };
                db.IssuedDocuments.Add(doc);
            }
            AuditLog.Add(db, http.User, "DocumentPrinted", body.Kind, body.EntityId, doc.Code);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23505" })
            {
                // Printed at the same moment elsewhere: use that code.
                db.ChangeTracker.Clear();
                doc = await db.IssuedDocuments.AsNoTracking().FirstAsync(d => d.Kind == body.Kind && d.EntityId == body.EntityId && d.ContentHash == hash);
                AuditLog.Add(db, http.User, "DocumentPrinted", body.Kind, body.EntityId, doc.Code);
                await db.SaveChangesAsync();
            }
            var names = await Clinical.StaffNames(db);
            return Results.Ok(new { doc.Code, doc.IssuedAt, issuedBy = names.GetValueOrDefault(doc.IssuedBy), verifyPath = $"/verify/{doc.Code}" });
        }).RequireAuthorization(Policies.DoctorOnly);

        app.MapGet("/api/public/verify/{code}", async (string code, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var normalized = new string(code.ToUpperInvariant().Where(char.IsLetterOrDigit).ToArray());
            var doc = normalized.Length == 12 ? await db.IssuedDocuments.AsNoTracking().FirstOrDefaultAsync(d => d.Code == normalized) : null;
            AuditLog.Add(db, http.User, "DocumentVerified", "IssuedDocument", doc?.Id, doc is null ? "unknown code" : doc.Kind);
            await db.SaveChangesAsync();
            if (doc is null) return Results.Problem("No document with this code was issued by the clinic. Check the code on the paper.", statusCode: 404, title: "Not found");
            var content = await Load(db, time, doc.Kind, doc.EntityId);
            var patient = await db.Patients.AsNoTracking().FirstAsync(p => p.Id == doc.PatientId);
            var names = await Clinical.StaffNames(db);
            return Results.Ok(new
            {
                kind = doc.Kind,
                status = content is not null && Hash(content.Canonical) == doc.ContentHash ? "valid" : "changed",
                issuedOn = time.Date(doc.IssuedAt),
                issuedBy = names.GetValueOrDefault(doc.IssuedBy),
                clinic = "Dental Clinic",
                patient = Initials(patient.FullName),
                birthYear = patient.DateOfBirth?.Year,
                title = content?.Title,
                documentDate = content?.Date,
                doctor = content?.Doctor,
                lines = content?.Lines ?? [],
            });
        }).AllowAnonymous().RequireRateLimiting("public");

        return app;
    }
}
