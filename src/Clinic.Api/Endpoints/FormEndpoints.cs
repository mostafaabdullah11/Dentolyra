using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record PublishConsentRequest(Guid? FormKey, string? Title, string? Body, string? TitleArabic, string? BodyArabic, bool FirstVisit);
public sealed record ConsentSettingsRequest(bool Active, bool FirstVisit);
public sealed record AskFormsRequest(bool FirstVisit, bool Health, Guid[]? ConsentFormIds);
public sealed record HealthFormRequest(Guid? FormId, Guid PatientId, HealthAnswers? Answers, string? SignerName, bool Confirmed);
public sealed record SignConsentRequest(string? SignerName, string? Signature, string? Language, bool Agreed);
public sealed record ReviewFormRequest(uint Version);

/// <summary>
/// Forms before the visit: the patient (or the person with verified access) answers health questions and signs consent forms
/// in the portal. Reception sees only whether a form arrived. The doctor reads the health answers and decides what goes
/// into the record: nothing a patient writes changes the medical history by itself.
/// </summary>
public static class FormEndpoints
{
    public const string Added = "Added to history";
    public const string NoChange = "No change needed";
    private static readonly string[] YesNo = ["Yes", "No", "NotSure"];

    public static IEndpointRouteBuilder MapFormEndpoints(this IEndpointRouteBuilder app)
    {
        MapLibrary(app);
        MapStaff(app);
        MapPortal(app.MapGroup("/api/portal").RequireAuthorization(Policies.PatientOnly));
        return app;
    }

    // ---------------- Consent form library (clinical lead) ----------------

    private static void MapLibrary(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/consent-forms", async (ClinicDbContext db, ClinicTime time) =>
        {
            var names = await Clinical.StaffNames(db);
            var signed = await db.PatientForms.Where(f => f.ConsentFormId != null && f.SubmittedAt != null).GroupBy(f => f.ConsentFormId!.Value).Select(x => new { x.Key, N = x.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
            var all = await db.ConsentForms.AsNoTracking().OrderBy(f => f.Title).ThenByDescending(f => f.Version).ToListAsync();
            return Results.Ok(all.Select(f => new
            {
                f.Id, f.FormKey, f.Version, f.Title, f.Body, f.TitleArabic, f.BodyArabic, f.FirstVisit, f.Sample, f.Active, signed = signed.GetValueOrDefault(f.Id),
                publishedOn = time.Date(f.PublishedAt), publishedBy = f.PublishedBy is { } by ? names.GetValueOrDefault(by) : null,
            }));
        }).RequireAuthorization(Policies.Staff);

        var g = app.MapGroup("/api/consent-forms").RequireAuthorization(Policies.StaffProvisioning);

        // A new form, or the next version of one. The previous version stops being offered; its signatures stay.
        g.MapPost("/", (PublishConsentRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => Work.InTransactionAsync(db, async () =>
        {
            var check = new Check();
            var title = check.Text(body.Title, "title", "Give the form a title.", 120, 3);
            var text = check.Text(body.Body, "body", "Write the text the patient agrees to.", 8000, 40);
            var titleAr = check.Optional(body.TitleArabic, "titleArabic", 120);
            var textAr = check.Optional(body.BodyArabic, "bodyArabic", 8000);
            check.That(titleAr is null == textAr is null, "bodyArabic", "Give both the Arabic title and the Arabic text, or neither.");
            if (check.Failed) return check.Result;
            await Work.LockAsync(db, "consent-forms");
            var earlier = body.FormKey is { } key ? await db.ConsentForms.Where(f => f.FormKey == key).ToListAsync() : [];
            if (body.FormKey is not null && earlier.Count == 0) return Results.NotFound();
            foreach (var e in earlier) e.Active = false;
            var form = new ConsentForm
            {
                FormKey = body.FormKey ?? Guid.NewGuid(), Version = earlier.Count == 0 ? 1 : earlier.Max(e => e.Version) + 1, Title = title, Body = text, TitleArabic = titleAr, BodyArabic = textAr,
                FirstVisit = body.FirstVisit, PublishedBy = http.User.SubjectId(), PublishedAt = time.UtcNow,
            };
            db.ConsentForms.Add(form);
            // Requests still waiting for the replaced wording are withdrawn and asked again with the new one.
            var ids = earlier.Select(e => e.Id).ToList();
            foreach (var open in await db.PatientForms.Where(f => f.ConsentFormId != null && ids.Contains(f.ConsentFormId.Value) && f.SubmittedAt == null && f.CancelledAt == null).ToListAsync())
            {
                open.CancelledAt = time.UtcNow;
                db.PatientForms.Add(new PatientForm { PatientId = open.PatientId, Kind = FormKind.Consent, ConsentFormId = form.Id, RequestedBy = open.RequestedBy, RequestedAt = time.UtcNow });
            }
            AuditLog.Add(db, http.User, "ConsentFormPublished", "ConsentForm", form.Id, $"version {form.Version}");
            await db.SaveChangesAsync();
            return Results.Created($"/api/consent-forms/{form.Id}", new { form.Id, form.FormKey, form.Version });
        }));

        g.MapPut("/{id:guid}", async (Guid id, ConsentSettingsRequest body, HttpContext http, ClinicDbContext db) =>
        {
            var form = await db.ConsentForms.FirstOrDefaultAsync(f => f.Id == id);
            if (form is null) return Results.NotFound();
            if (body.Active && !form.Active && await db.ConsentForms.AnyAsync(f => f.FormKey == form.FormKey && f.Active))
                return Say.No("A newer version is in use", "Only one version of a form can be offered at a time.");
            (form.Active, form.FirstVisit) = (body.Active, body.FirstVisit);
            AuditLog.Add(db, http.User, "ConsentFormSettingsChanged", "ConsentForm", id);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }

    // ---------------- Reception and doctor ----------------

    private static void MapStaff(IEndpointRouteBuilder app)
    {
        // Status only: Reception never reads the answers.
        app.MapGet("/api/patients/{id:guid}/forms", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await MaySee(db, http, id, time)) return Results.Forbid();
            var forms = await db.PatientForms.AsNoTracking().Include(f => f.ConsentForm).Where(f => f.PatientId == id && f.CancelledAt == null).OrderByDescending(f => f.RequestedAt).ToListAsync();
            var names = await Clinical.StaffNames(db);
            return Results.Ok(new { hasPortal = await PortalEndpoints.HasPortal(db, id, time), emailsOn = await PortalEndpoints.EmailsOn(db, id, time), forms = forms.Select(f => Status(f, time, names)) });
        }).RequireAuthorization(Policies.Staff);

        app.MapPost("/api/patients/{id:guid}/forms", (Guid id, AskFormsRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => Work.InTransactionAsync(db, async () =>
        {
            if (!await MaySee(db, http, id, time)) return Results.Forbid();
            if (!await db.Patients.AnyAsync(p => p.Id == id)) return Results.NotFound();
            await Work.LockAsync(db, "forms:" + id);
            var wanted = body.ConsentFormIds ?? [];
            if (wanted.Length == 0 && !body.Health && !body.FirstVisit) return Say.Field("consentFormIds", "Choose at least one form.");
            var consents = await db.ConsentForms.Where(f => f.Active && (wanted.Contains(f.Id) || (body.FirstVisit && f.FirstVisit))).ToListAsync();
            if (wanted.Except(consents.Select(c => c.Id)).Any()) return Say.Field("consentFormIds", "This form is no longer offered. Reload and choose again.");
            var existing = await db.PatientForms.Where(f => f.PatientId == id && f.CancelledAt == null).ToListAsync();
            // Skips what is already waiting, and first-visit consents already signed in this wording and not withdrawn.
            var ask = consents.Where(c => !existing.Any(w => w.ConsentFormId == c.Id && (w.SubmittedAt is null || (!wanted.Contains(c.Id) && w.WithdrawnAt is null))))
                .Select(c => new PatientForm { PatientId = id, Kind = FormKind.Consent, ConsentFormId = c.Id }).ToList();
            if ((body.Health || body.FirstVisit) && !existing.Any(w => w.Kind == FormKind.Health && w.SubmittedAt is null))
                ask.Add(new PatientForm { PatientId = id, Kind = FormKind.Health });
            foreach (var f in ask)
            {
                (f.RequestedBy, f.RequestedAt) = (http.User.SubjectId(), time.UtcNow);
                db.PatientForms.Add(f);
            }
            if (ask.Count > 0)
            {
                AuditLog.Add(db, http.User, "FormsRequested", "Patient", id, $"{ask.Count} form(s)");
                Notices.QueuePortal(db, id, PortalNoticeKind.Form, ask[0].Id, time.UtcNow);
            }
            await db.SaveChangesAsync();
            return Results.Ok(new { asked = ask.Count });
        })).RequireAuthorization(Policies.Staff);

        app.MapDelete("/api/patients/{id:guid}/forms/{formId:guid}", async (Guid id, Guid formId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await MaySee(db, http, id, time)) return Results.Forbid();
            var f = await db.PatientForms.FirstOrDefaultAsync(x => x.Id == formId && x.PatientId == id);
            if (f is null) return Results.NotFound();
            if (f.CancelledAt is not null) return Results.NoContent();
            if (f.SubmittedAt is not null) return Say.No("Already sent", "The patient has already sent this form, so it stays in the record.");
            f.CancelledAt = time.UtcNow;
            AuditLog.Add(db, http.User, "FormRequestCancelled", "PatientForm", f.Id);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        }).RequireAuthorization(Policies.Staff);

        // A signed consent form, exactly as signed (for the desk and the doctor). Health answers are only for the doctor.
        app.MapGet("/api/patients/{id:guid}/forms/{formId:guid}", async (Guid id, Guid formId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await MaySee(db, http, id, time)) return Results.Forbid();
            var f = await db.PatientForms.AsNoTracking().Include(x => x.ConsentForm).Include(x => x.Patient).FirstOrDefaultAsync(x => x.Id == formId && x.PatientId == id && x.SubmittedAt != null);
            if (f is null) return Results.NotFound();
            if (f.Kind == FormKind.Health && !http.User.IsDoctor()) return Say.NotAllowed("Only the doctor can read health answers.");
            AuditLog.Add(db, http.User, "PatientFormViewed", "PatientForm", f.Id);
            await db.SaveChangesAsync();
            return Results.Ok(Full(f, time, await Clinical.StaffNames(db)));
        }).RequireAuthorization(Policies.Staff);

        var doctor = app.MapGroup("/api/doctor").RequireAuthorization(Policies.DoctorOnly);
        // Health answers waiting to be read, for this doctor's patients.
        doctor.MapGet("/forms", async (HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var mine = Clinical.AccessiblePatients(db, http.User.DoctorId(), time.UtcNow).Select(p => p.Id);
            var forms = await db.PatientForms.AsNoTracking().Include(f => f.Patient).Where(f => f.Kind == FormKind.Health && f.SubmittedAt != null && f.ReviewedAt == null && mine.Contains(f.PatientId))
                .OrderBy(f => f.SubmittedAt).Take(100).ToListAsync();
            return Results.Ok(forms.Select(f => new { f.Id, f.PatientId, patientName = f.Patient.FullName, patientCode = f.Patient.Code, sentAt = f.SubmittedAt }));
        });

        doctor.MapPost("/forms/{formId:guid}/review", async (Guid formId, ReviewFormRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var f = await db.PatientForms.FirstOrDefaultAsync(x => x.Id == formId && x.Kind == FormKind.Health && x.SubmittedAt != null);
            if (f is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, f.PatientId, time.UtcNow)) return Results.Forbid();
            if (f.ReviewedAt is not null) return Say.No("Already reviewed", "Another doctor has already reviewed these answers.");
            db.Entry(f).Property(x => x.Version).OriginalValue = body.Version;
            MarkReviewed(f, http.User.SubjectId(), time.UtcNow, NoChange);
            AuditLog.Add(db, http.User, "HealthFormReviewed", "PatientForm", f.Id, NoChange);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        });
    }

    internal static void MarkReviewed(PatientForm f, Guid by, DateTimeOffset at, string outcome) => (f.ReviewedBy, f.ReviewedAt, f.ReviewOutcome) = (by, at, outcome);

    private static async Task<bool> MaySee(ClinicDbContext db, HttpContext http, Guid patientId, ClinicTime time) =>
        http.User.IsReception() || await Clinical.CanAccessPatient(db, http.User, patientId, time.UtcNow);

    // ---------------- Patient portal ----------------

    private static void MapPortal(RouteGroupBuilder g)
    {
        g.MapGet("/forms", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await PortalEndpoints.IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            var forms = await db.PatientForms.AsNoTracking().Include(f => f.ConsentForm).Where(f => f.PatientId == patientId && f.CancelledAt == null).OrderBy(f => f.RequestedAt).ToListAsync();
            return Results.Ok(new
            {
                toDo = forms.Where(f => f.SubmittedAt is null).Select(f => new { f.Id, f.Kind, title = f.ConsentForm?.Title, titleArabic = f.ConsentForm?.TitleArabic, askedOn = time.Date(f.RequestedAt) }),
                done = forms.Where(f => f.SubmittedAt is not null).OrderByDescending(f => f.SubmittedAt).Select(f => new
                {
                    f.Id, f.Kind, title = f.ConsentForm?.Title, titleArabic = f.ConsentForm?.TitleArabic, sentOn = time.Date(f.SubmittedAt!.Value), f.SignerName, read = f.ReviewedAt is not null,
                    withdrawnOn = f.WithdrawnAt is { } w ? time.Date(w) : null,
                }),
            });
        });

        g.MapGet("/forms/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var f = await db.PatientForms.AsNoTracking().Include(x => x.ConsentForm).Include(x => x.Patient).FirstOrDefaultAsync(x => x.Id == id && x.CancelledAt == null);
            if (f is null || !await PortalEndpoints.IsLinked(db, http.User.SubjectId(), f.PatientId, time)) return Results.NotFound();
            return Results.Ok(Full(f, time, null));
        });

        g.MapPost("/forms/health", (HealthFormRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => Work.InTransactionAsync(db, async () =>
        {
            var account = http.User.SubjectId();
            var link = await PortalEndpoints.LinkAsync(db, account, body.PatientId, time);
            if (link is null) return Results.Forbid();
            await Work.LockAsync(db, "forms:" + body.PatientId);
            var f = body.FormId is { } id
                ? await db.PatientForms.FirstOrDefaultAsync(x => x.Id == id && x.PatientId == body.PatientId && x.Kind == FormKind.Health)
                : await db.PatientForms.FirstOrDefaultAsync(x => x.PatientId == body.PatientId && x.Kind == FormKind.Health && x.SubmittedAt == null && x.CancelledAt == null);
            if (body.FormId is not null && f is null) return Results.NotFound();
            if (f?.CancelledAt is not null) return Say.No("No longer needed", "The clinic withdrew this form. You do not need to fill it in.");
            if (f?.SubmittedAt is not null) return Say.No("Already sent", "This form was already sent. Start a new one if something changed.");

            var check = new Check();
            var name = check.Text(body.SignerName, "signerName", "Write your full name.", 120, 3);
            check.That(body.Confirmed, "confirmed", "Confirm that the answers are correct as far as you know.");
            var answers = CleanAnswers(body.Answers, check);
            if (check.Failed) return check.Result;
            if (f is null)
            {
                f = new PatientForm { PatientId = body.PatientId, Kind = FormKind.Health, RequestedAt = time.UtcNow };
                db.PatientForms.Add(f);
            }
            f.Answers = answers;
            Submit(f, account, link, name, time.UtcNow);
            f.ContentHash = Hash(f, null);
            AuditLog.Add(db, http.User, "HealthFormSent", "PatientForm", f.Id);
            await db.SaveChangesAsync();
            return Results.Ok(new { f.Id });
        }));

        g.MapPost("/forms/{id:guid}/sign", (Guid id, SignConsentRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => Work.InTransactionAsync(db, async () =>
        {
            var account = http.User.SubjectId();
            var f = await db.PatientForms.Include(x => x.ConsentForm).FirstOrDefaultAsync(x => x.Id == id && x.Kind == FormKind.Consent);
            var link = f is null ? null : await PortalEndpoints.LinkAsync(db, account, f.PatientId, time);
            if (f is null || link is null) return Results.NotFound();
            if (f.CancelledAt is not null) return Say.No("No longer needed", "The clinic replaced or withdrew this form. Go back to your forms.");
            if (f.SubmittedAt is not null) return Say.No("Already signed", "This form was already signed.");
            var arabic = body.Language == "ar" && f.ConsentForm!.BodyArabic is not null;
            var check = new Check();
            var name = check.Text(body.SignerName, "signerName", "Write your full name.", 120, 3);
            check.That(body.Agreed, "agreed", "Tick the box to say that you read and agree.")
                .That(PlanEndpoints.ValidSignature(body.Signature), "signature", "Sign in the box.");
            if (check.Failed) return check.Result;
            f.Signature = body.Signature;
            f.Language = arabic ? "ar" : "en";
            Submit(f, account, link, name, time.UtcNow);
            f.ContentHash = Hash(f, arabic ? f.ConsentForm!.BodyArabic : f.ConsentForm!.Body);
            AuditLog.Add(db, http.User, "ConsentFormSigned", "PatientForm", f.Id, $"version {f.ConsentForm.Version}");
            await db.SaveChangesAsync();
            return Results.Ok(new { f.Id });
        }));

        g.MapPost("/forms/{id:guid}/withdraw", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var f = await db.PatientForms.FirstOrDefaultAsync(x => x.Id == id && x.Kind == FormKind.Consent && x.SubmittedAt != null);
            if (f is null || !await PortalEndpoints.IsLinked(db, http.User.SubjectId(), f.PatientId, time)) return Results.NotFound();
            if (f.WithdrawnAt is not null) return Results.NoContent();
            f.WithdrawnAt = time.UtcNow;
            AuditLog.Add(db, http.User, "ConsentWithdrawnOnline", "PatientForm", f.Id);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        });
    }

    private static void Submit(PatientForm f, Guid account, PortalIdentityLink link, string name, DateTimeOffset now) =>
        (f.SubmittedAt, f.SubmittedByAccount, f.SignerName, f.SignerRelationship) = (now, account, name, link.Relationship);

    private static HealthAnswers CleanAnswers(HealthAnswers? a, Check check)
    {
        a ??= new HealthAnswers();
        check.That(Enum.TryParse<AllergyStatus>(a.AllergyStatus, out _), "allergyStatus", "Say whether you have an allergy.")
            .That(YesNo.Contains(a.BloodThinners), "bloodThinners", "Choose an answer.")
            .That(YesNo.Append("NotApplicable").Contains(a.Pregnant), "pregnant", "Choose an answer.")
            .That(new[] { "Never", "Former", "Current" }.Contains(a.Smoking), "smoking", "Choose an answer.");
        var known = a.AllergyStatus == nameof(AllergyStatus.Known);
        var result = new HealthAnswers
        {
            AllergyStatus = a.AllergyStatus, Allergies = known ? DoctorEndpoints.Clean(a.Allergies, 20, 60) : [], Conditions = DoctorEndpoints.Clean(a.Conditions, 30, 120), Medicines = DoctorEndpoints.Clean(a.Medicines, 30, 80),
            BloodThinners = a.BloodThinners, Pregnant = a.Pregnant, Smoking = a.Smoking, Notes = check.Optional(a.Notes, "notes", 1000),
        };
        check.That(!known || result.Allergies.Length > 0, "allergies", "Write what you are allergic to.");
        return result;
    }

    /// <summary>Seals what was on the screen: wording, answers, signer and signature.</summary>
    public static string Hash(PatientForm f, string? wording) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
    {
        f.Id, f.PatientId, f.Kind, f.ConsentFormId, wording, f.Answers, f.SignerName, f.SignerRelationship, f.Signature, f.Language, at = f.SubmittedAt!.Value.ToUnixTimeMilliseconds(),
    }))));

    private static object Status(PatientForm f, ClinicTime time, Dictionary<Guid, string> names) => new
    {
        f.Id, f.Kind, title = f.ConsentForm?.Title, titleArabic = f.ConsentForm?.TitleArabic,
        state = f.SubmittedAt is null ? "Waiting" : f.Kind == FormKind.Health ? f.ReviewedAt is null ? "To review" : "Reviewed" : f.WithdrawnAt is null ? "Signed" : "Withdrawn",
        askedOn = time.Date(f.RequestedAt), askedBy = f.RequestedBy is { } by ? names.GetValueOrDefault(by) : null, sentOn = f.SubmittedAt is { } s ? time.Date(s) : null, f.SignerName, f.SignerRelationship, f.Version,
    };

    private static object Full(PatientForm f, ClinicTime time, Dictionary<Guid, string>? names)
    {
        var arabic = f.Language == "ar";
        return new
        {
            f.Id, f.Kind, f.PatientId, patientName = f.Patient.FullName, f.Version,
            consent = f.ConsentForm is not { } c ? null : new { c.Title, c.Body, c.TitleArabic, c.BodyArabic, c.Version, c.Sample },
            f.Answers, f.SignerName, f.SignerRelationship, f.Signature, f.Language, sentAt = f.SubmittedAt, withdrawnAt = f.WithdrawnAt,
            reviewedAt = f.ReviewedAt, reviewedBy = names is not null && f.ReviewedBy is { } by ? names.GetValueOrDefault(by) : null, outcome = names is null ? null : f.ReviewOutcome,
            // Recomputed from what is stored now, so staff can see that nothing was altered.
            unchanged = names is null || f.SubmittedAt is null ? (bool?)null : Hash(f, f.ConsentForm is { } w ? arabic ? w.BodyArabic : w.Body : null) == f.ContentHash,
        };
    }
}
