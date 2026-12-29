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
public sealed record ConfirmDetailRequest(string? Field, string? Value);

/// <summary>
/// Printed documents. Issuing records who printed what and gives the paper a verification code (QR). The public check
/// recomputes the hash from the live record, so a printout of a record that was amended or revised afterwards is reported
/// as changed. The check reveals only what is needed to compare with the paper (no full name, no clinical notes).
/// </summary>
public static class DocumentEndpoints
{
    public const string Prescription = "prescription", VisitSummary = "visit-summary", Plan = "plan", PerioChart = "perio-chart", Invoice = "invoice", Receipt = "receipt";
    const string Alphabet = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no 0/O, 1/I/L, U

    /// <summary>Facts: non-identifying counts shown publicly. Medicines: never shown, only used to confirm a detail typed from the paper.</summary>
    sealed record Content(Guid PatientId, string Canonical, string Date, string? Doctor, string Title, string[] Facts, string[] Medicines);

    static string Hash(string canonical) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));

    static string NewCode() => string.Concat(Enumerable.Range(0, 12).Select(_ => Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)]));

    /// <summary>The canonical content of a printable document, or null when that document does not exist (yet).</summary>
    static async Task<Content?> Load(ClinicDbContext db, ClinicTime time, string kind, Guid id)
    {
        var names = await Clinical.StaffNames(db);
        if (kind is Prescription or VisitSummary or PerioChart)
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
                return new Content(v.PatientId, canonical, date, doctor, "Prescription", [$"{rx.Count} medicine(s)"], rx.Select(p => p.Medication).ToArray());
            }
            if (kind == PerioChart)
            {
                if (v.Perio is null) return null;
                // Public facts say how much was charted, never what was found.
                return new Content(v.PatientId, JsonSerializer.Serialize(new { v.Id, v.SignedAt, v.SignedBy, v.Perio }), date, doctor, "Periodontal chart", [v.Perio.Teeth.Count == 1 ? "1 tooth charted" : $"{v.Perio.Teeth.Count} teeth charted"], []);
            }
            var summary = JsonSerializer.Serialize(new
            {
                v.Id, v.SignedAt, v.SignedBy, draft = Clinical.DraftDto(v), v.SafetyAcknowledgements,
                amendments = v.Amendments.OrderBy(a => a.CreatedAt).Select(a => new { a.Id, a.Reason, a.Text, a.CreatedAt }),
            });
            // Added only when there are specialty entries, so summaries printed before Phase 7 still verify.
            if (v.SpecialtyEntries.Count > 0)
                summary += JsonSerializer.Serialize(v.SpecialtyEntries.OrderBy(e => e.CreatedAt).Select(e => new
                {
                    e.CaseId, e.Case.Specialty, e.Case.Kind, e.Case.Teeth, e.Stage, e.Status, e.StatusReason, e.Note, e.ReviewDays,
                    values = new SortedDictionary<string, JsonElement>(e.Values, StringComparer.Ordinal),
                }));
            // Public facts never include the diagnosis, notes or medicine names.
            return new Content(v.PatientId, summary, date, doctor, "Visit summary", [$"{v.Prescriptions.Count} medicine(s)", v.Amendments.Count == 0 ? "No amendments" : $"{v.Amendments.Count} amendment(s)"], v.Prescriptions.Select(p => p.Medication).ToArray());
        }
        if (kind == Plan)
        {
            var p = await db.TreatmentPlans.AsNoTracking().Include(x => x.Options).ThenInclude(o => o.Items).AsSplitQuery().FirstOrDefaultAsync(x => x.Id == id);
            if (p is null || p.Status == PlanStatus.Draft) return null;
            var consent = await db.TreatmentConsents.AsNoTracking().FirstOrDefaultAsync(c => c.PlanId == id);
            var canonical = JsonSerializer.Serialize(new { snapshot = PlanEndpoints.Snapshot(p), status = p.Status.ToString(), consent = consent?.ContentHash });
            var lines = new List<string> { $"{p.Options.Count} option(s)" };
            if (consent is not null) lines.Add(consent.Decision == PlanEndpoints.Accept ? "Accepted with signed consent" : "Declined (informed refusal signed)");
            return new Content(p.PatientId, canonical, time.Date(p.PresentedAt ?? p.UpdatedAt)!, names.GetValueOrDefault(p.CreatedBy), "Treatment plan" /* the title is free text and may name a diagnosis */, lines.ToArray(), []);
        }
        // Money documents count as changed once they were corrected, cancelled or refunded: the paper no longer tells the
        // whole story. Payments do not change an invoice. The facts name amounts, never what was done.
        if (kind == Invoice)
        {
            var i = await db.Invoices.AsNoTracking().Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id);
            if (i is null || i.Status == InvoiceStatus.Draft) return null;
            var corrections = await db.Ledger.AsNoTracking().Where(l => l.InvoiceId == id && l.Kind != LedgerKind.Invoice && l.Charge != 0).OrderBy(l => l.Seq).Select(l => new { l.Id, l.Charge }).ToListAsync();
            var canonical = JsonSerializer.Serialize(new
            {
                i.Id, i.Number, i.IssuedAt, i.Total, i.InsurerShare, status = i.Status.ToString(), corrections,
                lines = i.Lines.OrderBy(l => l.SortOrder).Select(l => new { l.Description, l.Tooth, l.Quantity, l.UnitPrice, l.Discount, l.Total }),
            });
            return new Content(i.PatientId, canonical, time.Date(i.IssuedAt!.Value), null, $"Invoice {i.Number}", [$"Total {Money.Text(i.Total)}", i.Status == InvoiceStatus.Void ? "Cancelled" : corrections.Count > 0 ? $"Corrected to {Money.Text(i.Total + corrections.Sum(c => c.Charge))}" : "No corrections"], []);
        }
        if (kind == Receipt)
        {
            var e = await db.Ledger.AsNoTracking().FirstOrDefaultAsync(l => l.Id == id && l.Number != null);
            if (e is null) return null;
            var back = -await db.Ledger.Where(l => l.RefundOfId == id).SumAsync(l => l.Cash);
            var title = e.Kind switch { LedgerKind.Refund => "Refund", LedgerKind.CreditNote => "Credit note", _ => "Receipt" };
            return new Content(e.PatientId, JsonSerializer.Serialize(new { e.Id, e.Number, e.At, e.Kind, e.Cash, e.Charge, e.Method, refunded = back }), time.Date(e.At), null, $"{title} {e.Number}",
                [Money.Text(Math.Abs(e.Cash != 0 ? e.Cash : e.Charge)), .. back > 0 ? new[] { $"{Money.Text(back)} given back later" } : []], []);
        }
        return null;
    }

    /// <summary>Lower case, letters and digits only, single spaces: "Paracetamol  500mg" and "paracetamol 500 mg" compare equal.</summary>
    static string Norm(string s) =>
        string.Join(" ", new string(s.ToLowerInvariant().Select(c => char.IsLetterOrDigit(c) ? c : ' ').ToArray()).Split(' ', StringSplitOptions.RemoveEmptyEntries));

    /// <summary>At most this many detail checks per document per hour (counted from the audit log), so names cannot be guessed at scale.</summary>
    public const int DetailChecksPerHour = 10;

    public static IEndpointRouteBuilder MapDocumentEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/documents/issue", async (IssueDocumentRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, StaffPermissions can) =>
        {
            if (body.Kind is not (Prescription or VisitSummary or Plan or PerioChart or Invoice or Receipt))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["kind"] = ["Choose prescription, visit-summary, plan, perio-chart, invoice or receipt."] });
            // Clinical papers: the patient's doctor. Money papers: whoever may see bills.
            var money = body.Kind is Invoice or Receipt;
            if (money ? !await can.HasAsync(http.User, Permissions.BillingView) : !http.User.IsDoctor()) return Results.Forbid();
            var content = await Load(db, time, body.Kind, body.EntityId);
            if (content is null && money) return Results.Problem("Only an issued invoice or a recorded payment can be printed.", statusCode: 409, title: "Nothing to print yet");
            if (content is null) return Results.Problem("Only signed visits (with a prescription, for a prescription; with a periodontal chart, for a chart) and presented plans can be printed.", statusCode: 409, title: "Nothing to print yet");
            if (!money && !await Clinical.CanAccessPatient(db, http.User, content.PatientId, time.UtcNow)) return Results.Forbid();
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
        }).RequireAuthorization(Policies.AnyStaff);

        app.MapGet("/api/public/verify/{code}", async (string code, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var normalized = new string(code.ToUpperInvariant().Where(char.IsLetterOrDigit).ToArray());
            var doc = normalized.Length == 12 ? await db.IssuedDocuments.AsNoTracking().FirstOrDefaultAsync(d => d.Code == normalized) : null;
            AuditLog.Add(db, http.User, "DocumentVerified", "IssuedDocument", doc?.Id, doc is null ? "unknown code" : doc.Kind);
            await db.SaveChangesAsync();
            if (doc is null) return Results.Problem("No document with this code was issued by the clinic. Check the code on the paper.", statusCode: 404, title: "Not found");
            var content = await Load(db, time, doc.Kind, doc.EntityId);
            var names = await Clinical.StaffNames(db);
            return Results.Ok(new
            {
                kind = doc.Kind,
                status = content is not null && Hash(content.Canonical) == doc.ContentHash ? "valid" : "changed",
                issuedOn = time.Date(doc.IssuedAt),
                issuedBy = names.GetValueOrDefault(doc.IssuedBy),
                clinic = "Dental Clinic",
                title = content?.Title,
                documentDate = content?.Date,
                doctor = content?.Doctor,
                facts = content?.Facts ?? [],
                canConfirm = content is null ? Array.Empty<string>() : content.Medicines.Length > 0 && doc.Kind == Prescription ? ["patient", "birthDate", "medicine"] : ["patient", "birthDate"],
            });
        }).AllowAnonymous().RequireRateLimiting("public");

        // Confirms one detail read from the paper (patient name, date of birth, or a medicine) without revealing it:
        // the answer is only "matches" or "does not match". This checks the physical document's contents,
        // which the code alone cannot: someone could alter the paper and keep the code.
        app.MapPost("/api/public/verify/{code}/confirm", async (string code, ConfirmDetailRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var normalized = new string(code.ToUpperInvariant().Where(char.IsLetterOrDigit).ToArray());
            var doc = normalized.Length == 12 ? await db.IssuedDocuments.AsNoTracking().FirstOrDefaultAsync(d => d.Code == normalized) : null;
            if (doc is null) return Results.Problem("No document with this code was issued by the clinic.", statusCode: 404, title: "Not found");
            var value = Norm(body.Value ?? "");
            if (body.Field is not ("patient" or "birthDate" or "medicine") || value.Length < 3 || value.Length > 120)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["value"] = ["Type the detail exactly as printed (at least 3 characters)."] });

            var since = time.UtcNow.AddHours(-1);
            var recent = await db.Audit.CountAsync(a => a.Action == "DocumentDetailChecked" && a.EntityId == doc.Id.ToString() && a.At >= since);
            if (recent >= DetailChecksPerHour)
                return Results.Problem("Too many checks for this document. Try again later or contact the clinic.", statusCode: 429, title: "Too many checks");

            var content = await Load(db, time, doc.Kind, doc.EntityId);
            var patient = await db.Patients.AsNoTracking().FirstAsync(p => p.Id == doc.PatientId);
            bool match = body.Field switch
            {
                "patient" => Norm(patient.FullName) == value,
                "birthDate" => patient.DateOfBirth is { } dob && DateOnly.TryParse(body.Value, System.Globalization.CultureInfo.InvariantCulture, out var typed) && typed == dob,
                _ => doc.Kind == Prescription && content is not null && content.Medicines.Any(m => Norm(m).Replace(" ", "") == value.Replace(" ", "") || (value.Length >= 4 && Norm(m).StartsWith(value + " "))),
            };
            // The audit row holds only the field and the result, never the typed value.
            db.Audit.Add(new AuditEntry { At = time.UtcNow, ActorType = "Anonymous", Action = "DocumentDetailChecked", Entity = "IssuedDocument", EntityId = doc.Id.ToString(), Detail = $"{body.Field}:{(match ? "match" : "no match")}" });
            await db.SaveChangesAsync();
            return Results.Ok(new { match, againstCurrentRecord = content is null || Hash(content.Canonical) != doc.ContentHash });
        }).AllowAnonymous().RequireRateLimiting("public");

        return app;
    }
}
