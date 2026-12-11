using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record CatalogEntryRequest(string? Kind, string? Label, string[]? RiskFlags, string? DrugClass, bool Invasive);
public sealed record CatalogUpdateRequest(uint Version, string? Label, bool Active, int? SortOrder, string[]? RiskFlags, string? DrugClass, bool Invasive);

/// <summary>
/// Configurable clinical terminology. Every staff member reads the active terms; only the clinical lead edits.
/// Terms are deactivated, never deleted, and records keep the text they were written with.
/// </summary>
public static class CatalogEndpoints
{
    static object Dto(CatalogEntry e) => new
    {
        e.Id, kind = e.Kind.ToString(), e.Label, e.Active, e.SortOrder, e.RiskFlags, e.DrugClass, e.Invasive, e.UpdatedAt, e.Version,
    };

    public static IEndpointRouteBuilder MapCatalogEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/catalog", async (ClinicDbContext db) =>
        {
            var active = await db.Catalog.AsNoTracking().Where(e => e.Active).OrderBy(e => e.Kind).ThenBy(e => e.SortOrder).ThenBy(e => e.Label).ToListAsync();
            return Results.Ok(Enum.GetValues<CatalogKind>().ToDictionary(
                k => char.ToLowerInvariant(k.ToString()[0]) + k.ToString()[1..],
                k => active.Where(e => e.Kind == k).Select(e => new { e.Label, e.RiskFlags, e.DrugClass, e.Invasive })));
        }).RequireAuthorization(Policies.Staff);

        var g = app.MapGroup("/api/catalog/manage").RequireAuthorization(Policies.StaffProvisioning);

        g.MapGet("", async (ClinicDbContext db) =>
            Results.Ok(new
            {
                kinds = Enum.GetNames<CatalogKind>(),
                riskFlags = RiskFlags.All,
                entries = (await db.Catalog.AsNoTracking().OrderBy(e => e.Kind).ThenBy(e => e.SortOrder).ThenBy(e => e.Label).ToListAsync()).Select(Dto),
            }));

        g.MapPost("", async (CatalogEntryRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!Enum.TryParse<CatalogKind>(body.Kind, out var kind))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["kind"] = ["Choose a terminology list."] });
            var entry = new CatalogEntry { Kind = kind, UpdatedAt = time.UtcNow, UpdatedBy = http.User.SubjectId() };
            if (Apply(entry, body.Label, body.RiskFlags, body.DrugClass, body.Invasive) is { } errors) return Results.ValidationProblem(errors);
            if (await LabelTaken(db, kind, entry.Label, null)) return Taken(entry.Label);
            entry.SortOrder = (await db.Catalog.Where(e => e.Kind == kind).MaxAsync(e => (int?)e.SortOrder) ?? 0) + 10;
            db.Catalog.Add(entry);
            AuditLog.Add(db, http.User, "CatalogEntryAdded", "Catalog", entry.Id, $"{kind}:{entry.Label}");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23505" }) { return Taken(entry.Label); }
            return Results.Created($"/api/catalog/manage/{entry.Id}", Dto(entry));
        });

        g.MapPut("/{id:guid}", async (Guid id, CatalogUpdateRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var entry = await db.Catalog.FirstOrDefaultAsync(e => e.Id == id);
            if (entry is null) return Results.NotFound();
            var before = (entry.Label, entry.Active);
            if (Apply(entry, body.Label, body.RiskFlags, body.DrugClass, body.Invasive) is { } errors) return Results.ValidationProblem(errors);
            if (await LabelTaken(db, entry.Kind, entry.Label, entry.Id)) return Taken(entry.Label);
            entry.Active = body.Active;
            if (body.SortOrder is { } order) entry.SortOrder = Math.Clamp(order, 0, 100_000);
            entry.UpdatedAt = time.UtcNow;
            entry.UpdatedBy = http.User.SubjectId();
            db.Entry(entry).Property(e => e.Version).OriginalValue = body.Version;
            var what = before.Active != entry.Active ? (entry.Active ? "reactivated" : "deactivated") : before.Label != entry.Label ? $"renamed from {before.Label}" : "updated";
            AuditLog.Add(db, http.User, "CatalogEntryChanged", "Catalog", entry.Id, $"{entry.Kind}:{entry.Label} {what}");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException)
            {
                return Results.Problem("Someone else changed this term. Reload and try again.", statusCode: 409, title: "Changed elsewhere");
            }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23505" }) { return Taken(entry.Label); }
            return Results.Ok(Dto(entry));
        });

        return app;
    }

    static IResult Taken(string label) =>
        Results.ValidationProblem(new Dictionary<string, string[]> { ["label"] = [$"\"{label}\" is already in this list (it may be inactive — reactivate it instead)."] });

    static Task<bool> LabelTaken(ClinicDbContext db, CatalogKind kind, string label, Guid? except)
    {
        var lower = label.ToLower();
        return db.Catalog.AnyAsync(e => e.Kind == kind && e.Label.ToLower() == lower && e.Id != except);
    }

    /// <summary>Validates and applies the editable fields. Flags, drug class and "invasive" only apply to their own lists.</summary>
    static Dictionary<string, string[]>? Apply(CatalogEntry entry, string? label, string[]? flags, string? drugClass, bool invasive)
    {
        var errors = new Dictionary<string, string[]>();
        var clean = PublicEndpoints.Trim(label, 80);
        if (clean is null || clean.Length < 2) errors["label"] = ["Enter a term of 2–80 characters."];
        var cleanFlags = (flags ?? []).Select(f => f.Trim().ToLowerInvariant()).Where(f => f.Length > 0).Distinct().ToArray();
        if (cleanFlags.Length > 0 && entry.Kind is not (CatalogKind.Condition or CatalogKind.Medication))
            errors["riskFlags"] = ["Safety flags apply only to conditions and medications."];
        else if (cleanFlags.Except(RiskFlags.All).FirstOrDefault() is { } unknown)
            errors["riskFlags"] = [$"Unknown safety flag \"{unknown}\"."];
        var cls = PublicEndpoints.Trim(drugClass, 40);
        if (cls is not null && entry.Kind != CatalogKind.Medication) errors["drugClass"] = ["An allergy group applies only to medications."];
        if (invasive && entry.Kind != CatalogKind.Procedure) errors["invasive"] = ["Only procedures can be marked invasive."];
        if (errors.Count > 0) return errors;
        entry.Label = clean!;
        entry.RiskFlags = cleanFlags;
        entry.DrugClass = cls;
        entry.Invasive = invasive;
        return null;
    }
}
