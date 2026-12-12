using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record TemplatePlanInput(string? Procedure, bool OnVisitTooth, string? Status);
public sealed record TemplatePrescriptionInput(string? Medication, string? Instructions);
public sealed record TemplateContentInput(
    string[]? Complaints, string[]? Findings, string? Category, string? Severity, string? Notes,
    TemplatePlanInput[]? Plan, TemplatePrescriptionInput[]? Prescriptions, string[]? Referrals, bool SoftTissuesNormal, string? OralHygiene);
public sealed record TemplateCreateRequest(string? Name, string? Description, string? Scope, TemplateContentInput? Content);
public sealed record TemplateUpdateRequest(uint Version, string? Name, string? Description, bool Active, TemplateContentInput? Content);

/// <summary>
/// Visit templates. Every doctor uses clinic-wide templates and their own; personal templates belong to their author,
/// clinic-wide ones to the clinical lead. A template only pre-fills a draft: the doctor reviews and signs as usual.
/// </summary>
public static class TemplateEndpoints
{
    public const string Personal = "personal", Clinic = "clinic";

    static object Dto(VisitTemplate t, Guid me, bool lead, Dictionary<Guid, string> names) => new
    {
        t.Id, t.Name, t.Description,
        scope = t.OwnerUserId is null ? Clinic : Personal,
        owner = t.OwnerUserId is { } o ? names.GetValueOrDefault(o) : null,
        canEdit = CanEdit(t, me, lead),
        t.Active, t.UsageCount, t.LastUsedAt, t.UpdatedAt, updatedBy = names.GetValueOrDefault(t.UpdatedBy), t.Version, t.Content,
    };

    static bool CanEdit(VisitTemplate t, Guid me, bool lead) => t.OwnerUserId is null ? lead : t.OwnerUserId == me;

    /// <summary>Clinic-wide templates and the doctor's own (other doctors' personal templates stay private).</summary>
    static IQueryable<VisitTemplate> Visible(ClinicDbContext db, Guid me) => db.VisitTemplates.Where(t => t.OwnerUserId == null || t.OwnerUserId == me);

    public static IEndpointRouteBuilder MapTemplateEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/templates").RequireAuthorization(Policies.DoctorOnly);

        // Active templates for the visit picker, most used first.
        g.MapGet("", async (HttpContext http, ClinicDbContext db) =>
        {
            var me = http.User.SubjectId();
            var list = await Visible(db, me).AsNoTracking().Where(t => t.Active)
                .OrderByDescending(t => t.UsageCount).ThenBy(t => t.Name).ToListAsync();
            var names = await Clinical.StaffNames(db);
            return Results.Ok(list.Select(t => Dto(t, me, Clinical.IsClinicalLead(http.User), names)));
        });

        // Everything the doctor can see, including archived templates (management page).
        g.MapGet("/manage", async (HttpContext http, ClinicDbContext db) =>
        {
            var me = http.User.SubjectId();
            var list = await Visible(db, me).AsNoTracking().OrderBy(t => t.OwnerUserId == null ? 0 : 1).ThenBy(t => t.Name).ToListAsync();
            var names = await Clinical.StaffNames(db);
            return Results.Ok(list.Select(t => Dto(t, me, Clinical.IsClinicalLead(http.User), names)));
        });

        g.MapPost("", async (TemplateCreateRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var me = http.User.SubjectId();
            var lead = Clinical.IsClinicalLead(http.User);
            if (body.Scope is not (Personal or Clinic))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["scope"] = ["Choose personal or clinic-wide."] });
            if (body.Scope == Clinic && !lead) return Results.Forbid();
            var errors = new Dictionary<string, string[]>();
            var name = CleanName(body.Name, errors);
            var content = CleanContent(body.Content, errors);
            if (content is not null) await TemplatePrivacy.Check(db, PrivacyFields(name, body.Description, content), errors);
            if (errors.Count > 0) return Results.ValidationProblem(errors);
            var owner = body.Scope == Clinic ? (Guid?)null : me;
            if (await NameTaken(db, owner, name!, null)) return Taken(name!);
            var now = time.UtcNow;
            var t = new VisitTemplate
            {
                Name = name!, Description = PublicEndpoints.Trim(body.Description, 200), OwnerUserId = owner, Content = content!,
                CreatedAt = now, CreatedBy = me, UpdatedAt = now, UpdatedBy = me,
            };
            db.VisitTemplates.Add(t);
            AuditLog.Add(db, http.User, "VisitTemplateCreated", "VisitTemplate", t.Id, $"{body.Scope}:{t.Name}");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23505" }) { return Taken(t.Name); }
            return Results.Created($"/api/templates/{t.Id}", Dto(t, me, lead, await Clinical.StaffNames(db)));
        });

        g.MapPut("/{id:guid}", async (Guid id, TemplateUpdateRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var me = http.User.SubjectId();
            var lead = Clinical.IsClinicalLead(http.User);
            var t = await Visible(db, me).FirstOrDefaultAsync(x => x.Id == id);
            if (t is null) return Results.NotFound();
            if (!CanEdit(t, me, lead)) return Results.Forbid();
            var errors = new Dictionary<string, string[]>();
            var name = CleanName(body.Name, errors);
            var content = body.Content is null ? t.Content : CleanContent(body.Content, errors);
            if (content is not null) await TemplatePrivacy.Check(db, PrivacyFields(name, body.Description, content), errors);
            if (errors.Count > 0) return Results.ValidationProblem(errors);
            if (await NameTaken(db, t.OwnerUserId, name!, t.Id)) return Taken(name!);
            var what = t.Active != body.Active ? (body.Active ? "restored" : "archived") : t.Name != name ? $"renamed from {t.Name}" : "updated";
            t.Name = name!;
            t.Description = PublicEndpoints.Trim(body.Description, 200);
            t.Active = body.Active;
            t.Content = content!;
            t.UpdatedAt = time.UtcNow;
            t.UpdatedBy = me;
            db.Entry(t).Property(x => x.Version).OriginalValue = body.Version;
            AuditLog.Add(db, http.User, "VisitTemplateChanged", "VisitTemplate", t.Id, $"{t.Name} {what}");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException)
            {
                return Results.Problem("Someone else changed this template. Reload and try again.", statusCode: 409, title: "Changed elsewhere");
            }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23505" }) { return Taken(t.Name); }
            return Results.Ok(Dto(t, me, lead, await Clinical.StaffNames(db)));
        });

        // Usage is recorded when a template is applied to the doctor's own draft (atomic counter; audited).
        app.MapPost("/api/visits/{visitId:guid}/templates/{templateId:guid}/applied", async (Guid visitId, Guid templateId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var me = http.User.SubjectId();
            var visit = await db.Visits.AsNoTracking().Include(v => v.Doctor).FirstOrDefaultAsync(v => v.Id == visitId);
            if (visit is null) return Results.NotFound();
            if (visit.Doctor.UserId != me) return Results.Forbid();
            if (visit.Status != VisitStatus.Draft) return Results.Problem("This visit is signed.", statusCode: 409, title: "Visit is signed");
            var now = time.UtcNow;
            var updated = await Visible(db, me).Where(t => t.Id == templateId && t.Active)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.UsageCount, t => t.UsageCount + 1).SetProperty(t => t.LastUsedAt, now));
            if (updated == 0) return Results.NotFound();
            AuditLog.Add(db, http.User, "VisitTemplateApplied", "Visit", visitId, $"template:{templateId}");
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.DoctorOnly);

        return app;
    }

    /// <summary>Every free-text part of a template, keyed by the field the error is reported on.</summary>
    static List<(string, IEnumerable<string?>)> PrivacyFields(string? name, string? description, TemplateContent c) =>
    [
        ("name", [name]), ("description", [description]), ("notes", [c.Notes]), ("complaints", c.Complaints), ("findings", c.Findings),
        ("category", [c.Category]), ("plan", c.Plan.Select(p => p.Procedure)), ("prescriptions", c.Prescriptions.SelectMany(p => new[] { p.Medication, p.Instructions })),
        ("referrals", c.Referrals),
    ];

    static IResult Taken(string name) =>
        Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [$"A template named \"{name}\" already exists here (it may be archived — restore it instead)."] });

    static Task<bool> NameTaken(ClinicDbContext db, Guid? owner, string name, Guid? except)
    {
        var lower = name.ToLower();
        return db.VisitTemplates.AnyAsync(t => t.OwnerUserId == owner && t.Name.ToLower() == lower && t.Id != except);
    }

    static string? CleanName(string? name, Dictionary<string, string[]> errors)
    {
        var clean = PublicEndpoints.Trim(name, 60);
        if (clean is null || clean.Length < 3) errors["name"] = ["Give the template a name of 3–60 characters."];
        return clean;
    }

    static readonly string[] Severities = ["Mild", "Moderate", "Severe", "Uncertain"];

    /// <summary>Validates template content with the same limits as a visit draft; it must fill in at least one thing.</summary>
    public static TemplateContent? CleanContent(TemplateContentInput? c, Dictionary<string, string[]> errors)
    {
        if (c is null) { errors["content"] = ["The template is empty."]; return null; }
        if ((c.Complaints?.Length ?? 0) > 20 || (c.Findings?.Length ?? 0) > 20 || (c.Referrals?.Length ?? 0) > 10) errors["content"] = ["Too many selections."];
        if (c.Severity is { Length: > 0 } s && !Severities.Contains(s)) errors["severity"] = ["Choose Mild, Moderate, Severe or Uncertain."];
        if ((c.Notes?.Length ?? 0) > 800) errors["notes"] = ["Notes are limited to 800 characters."];
        if ((c.Plan?.Length ?? 0) > 20 || (c.Plan ?? []).Any(p => string.IsNullOrWhiteSpace(p.Procedure) || p.Procedure.Length > 200 || p.Status is not (null or "Planned" or "Completed")))
            errors["plan"] = ["Each step needs a procedure (Planned or Completed); at most 20 steps."];
        if ((c.Prescriptions?.Length ?? 0) > 10 || (c.Prescriptions ?? []).Any(p => string.IsNullOrWhiteSpace(p.Medication) || string.IsNullOrWhiteSpace(p.Instructions) || p.Medication.Length > 200 || p.Instructions.Length > 400))
            errors["prescriptions"] = ["Each prescription needs a medication and instructions; at most 10."];
        if ((c.Referrals ?? []).Any(r => string.IsNullOrWhiteSpace(r) || r.Length > 100)) errors["referrals"] = ["Each referral needs a destination."];
        if (c.OralHygiene is { Length: > 0 } oh && !ExamOptions.OralHygiene.Contains(oh)) errors["oralHygiene"] = ["Choose Good, Fair or Poor."];
        if (errors.Count > 0) return null;

        var content = new TemplateContent
        {
            Complaints = DoctorEndpoints.Clean(c.Complaints, 20, 60),
            Findings = DoctorEndpoints.Clean(c.Findings, 20, 80),
            Category = PublicEndpoints.Trim(c.Category, 80),
            Severity = string.IsNullOrWhiteSpace(c.Severity) ? null : c.Severity,
            Notes = PublicEndpoints.Trim(c.Notes, 800),
            Plan = (c.Plan ?? []).Select(p => new TemplatePlanItem(p.Procedure!.Trim(), p.OnVisitTooth, p.Status ?? "Planned")).ToList(),
            Prescriptions = (c.Prescriptions ?? []).Select(p => new TemplatePrescription(p.Medication!.Trim(), p.Instructions!.Trim())).ToList(),
            Referrals = DoctorEndpoints.Clean(c.Referrals, 10, 100),
            SoftTissuesNormal = c.SoftTissuesNormal,
            OralHygiene = string.IsNullOrWhiteSpace(c.OralHygiene) ? null : c.OralHygiene,
        };
        var empty = content.Complaints.Length == 0 && content.Findings.Length == 0 && content.Category is null && content.Severity is null && content.Notes is null
            && content.Plan.Count == 0 && content.Prescriptions.Count == 0 && content.Referrals.Length == 0 && !content.SoftTissuesNormal && content.OralHygiene is null;
        if (empty) { errors["content"] = ["The template is empty: add at least one entry."]; return null; }
        return content;
    }
}
