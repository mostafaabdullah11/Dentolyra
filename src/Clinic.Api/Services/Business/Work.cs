using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Clinic.Api.Services.Business;

/// <summary>Short, readable refusals for the business endpoints.</summary>
public static class Say
{
    public static IResult Field(string field, string message) => Results.ValidationProblem(new Dictionary<string, string[]> { [field] = [message] });

    /// <summary>Not possible now (409): the title says what, the detail says what to do.</summary>
    public static IResult No(string title, string detail) => Results.Problem(detail, statusCode: 409, title: title);

    public static IResult Stale() => No("Changed elsewhere", "Someone else changed this a moment ago. Reload to see the latest version.");

    public static IResult NotAllowed(string detail) => Results.Problem(detail, statusCode: 403, title: "Not allowed");
}

/// <summary>Field checks collected into one answer, so a form shows every problem at once.</summary>
public sealed class Check
{
    private readonly Dictionary<string, string[]> _errors = [];
    public bool Failed => _errors.Count > 0;
    public IResult Result => Results.ValidationProblem(_errors);

    public Check That(bool ok, string field, string message)
    {
        if (!ok) _errors.TryAdd(field, [message]);
        return this;
    }

    /// <summary>Required text, trimmed. Too long is refused, never cut off silently.</summary>
    public string Text(string? value, string field, string message, int max, int min = 2)
    {
        var v = value?.Trim() ?? "";
        That(v.Length >= min, field, message).That(v.Length <= max, field, $"At most {max} characters.");
        return v;
    }

    public string? Optional(string? value, string field, int max)
    {
        var v = string.IsNullOrWhiteSpace(value) ? null : value.Trim();
        That((v?.Length ?? 0) <= max, field, $"At most {max} characters.");
        return v;
    }

    public DateOnly Date(string? value, string field, string message = "Choose a date.")
    {
        var ok = Endpoints.Validation.TryDate(value, out var d);
        That(ok, field, message);
        return d;
    }

    public DateOnly? OptionalDate(string? value, string field) => string.IsNullOrWhiteSpace(value) ? null : Date(value, field, "Use yyyy-MM-dd.");

    public decimal Amount(decimal? value, string field = "amount")
    {
        That(value is { } v && Money.IsAmount(v), field, "Enter an amount above zero, with at most two decimals.");
        return value ?? 0;
    }
}

public static class Work
{
    /// <summary>
    /// One transaction around a whole action: everything is saved, or nothing when the answer is a refusal. A stale version
    /// and a name that exists already become clear answers.
    /// </summary>
    public static async Task<IResult> InTransactionAsync(ClinicDbContext db, Func<Task<IResult>> action)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        try
        {
            var result = await action();
            if (result is IStatusCodeHttpResult { StatusCode: >= 400 }) return result; // rolled back on dispose
            await tx.CommitAsync();
            return result;
        }
        catch (DbUpdateConcurrencyException) { return Say.Stale(); }
    }

    /// <summary>Saves one simple change; null = saved.</summary>
    public static async Task<IResult?> SaveAsync(ClinicDbContext db, string? nameTaken = null)
    {
        try
        {
            await db.SaveChangesAsync();
            return null;
        }
        catch (DbUpdateConcurrencyException) { return Say.Stale(); }
        catch (DbUpdateException ex) when (nameTaken is not null && IsUnique(ex)) { return Say.Field("name", nameTaken); }
    }

    public static bool IsUnique(Exception ex, string? constraint = null) =>
        ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg && (constraint is null || pg.ConstraintName == constraint);

    public static bool IsOverlap(Exception ex) => ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.ExclusionViolation };

    /// <summary>
    /// Next printed number, e.g. INV-2026-00007. The counter row stays locked until the transaction ends, and a rolled back
    /// action gives its number back: no gaps, no repeats. Must run inside a transaction.
    /// </summary>
    public static async Task<string> NumberAsync(ClinicDbContext db, ClinicTime time, string prefix)
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("A printed number needs a transaction.");
        var key = $"{prefix}-{time.Today.Year}";
        var n = (await db.Database.SqlQuery<int>($"""
            INSERT INTO clinic."NumberSeries" AS s ("Key", "Last") VALUES ({key}, 1)
            ON CONFLICT ("Key") DO UPDATE SET "Last" = s."Last" + 1 RETURNING "Last" AS "Value"
            """).ToListAsync()).Single();
        return $"{key}-{n:D5}";
    }

    /// <summary>Until the transaction ends, others who ask for the same key wait (used so the same click cannot be recorded twice).</summary>
    public static Task LockAsync(ClinicDbContext db, string key) => db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))");

    /// <summary>Branch to record something at: the chosen one (must be open), or the person's own.</summary>
    public static async Task<Guid?> BranchAsync(ClinicDbContext db, Guid? chosen, Guid staffId) => chosen is { } id
        ? await db.Branches.AnyAsync(b => b.Id == id && b.Active) ? id : null
        : await db.StaffUsers.Where(u => u.Id == staffId).Select(u => u.BranchId).FirstAsync();

    public static Task<Dictionary<Guid, string>> BranchNamesAsync(ClinicDbContext db) =>
        db.Branches.AsNoTracking().ToDictionaryAsync(b => b.Id, b => b.Name);

    public static DateOnly FirstOfMonth(DateOnly d) => new(d.Year, d.Month, 1);
}
