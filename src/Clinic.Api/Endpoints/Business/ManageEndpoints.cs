using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

public sealed record PriceRequest(string? Name, decimal? Price, bool Active, uint Version);
public sealed record ExpenseRequest(string? Category, string? Description, string? PaidTo, decimal? Amount, string? PaidOn, string? Method, string? Reference, Guid? BranchId, Guid? RequestId);
public sealed record BranchRequest(string? Name, string? Address, string? Phone, bool Active, uint Version);
public sealed record StaffSettingsRequest(Guid BranchId, string[]? Permissions);

/// <summary>The Manager's own screens: price list, expenses, branches, who works where and who may do what.</summary>
public static class ManageEndpoints
{
    public static IEndpointRouteBuilder MapManageEndpoints(this IEndpointRouteBuilder app)
    {
        // ---------------- Price list ----------------

        var prices = app.MapGroup("/api/manage/prices").RequirePermission(Permissions.PricesManage);

        prices.MapGet("/", async (ClinicDbContext db) =>
        {
            var items = await db.Prices.AsNoTracking().OrderByDescending(p => p.Active).ThenBy(p => p.Name).ToListAsync();
            var known = items.Select(i => i.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
            // Procedures doctors can record but nobody has priced: without a price they cannot be put on an invoice.
            var procedures = await db.Catalog.AsNoTracking().Where(c => c.Kind == CatalogKind.Procedure && c.Active).OrderBy(c => c.Label).Select(c => c.Label).ToListAsync();
            return Results.Ok(new { items = items.Select(p => new { p.Id, p.Name, p.Price, p.Active, p.Version }), missing = procedures.Where(p => !known.Contains(p)) });
        });

        prices.MapGet("/{id:guid}/history", async (Guid id, ClinicDbContext db) =>
        {
            var names = await Clinical.StaffNames(db);
            var rows = await db.PriceChanges.AsNoTracking().Where(c => c.PriceItemId == id).OrderByDescending(c => c.Id).ToListAsync();
            return Results.Ok(rows.Select(c => new { c.Id, c.OldPrice, c.NewPrice, c.At, by = names.GetValueOrDefault(c.ChangedBy) }));
        });

        prices.MapPost("/", (PriceRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => SavePrice(null, body, http, db, time));
        prices.MapPut("/{id:guid}", (Guid id, PriceRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => SavePrice(id, body, http, db, time));

        // ---------------- Expenses ----------------

        var expenses = app.MapGroup("/api/manage/expenses").RequirePermission(Permissions.ExpensesManage);

        expenses.MapGet("/", async (string? month, string? category, Guid? branchId, ClinicDbContext db, ClinicTime time) =>
        {
            if (!TryMonth(month, time, out var from)) return Say.Field("month", "Use yyyy-MM.");
            var to = from.AddMonths(1);
            var rows = await db.Expenses.AsNoTracking().Where(e => e.PaidOn >= from && e.PaidOn < to && (category == null || e.Category == category) && (branchId == null || e.BranchId == branchId))
                .OrderByDescending(e => e.PaidOn).ThenByDescending(e => e.RecordedAt).ToListAsync();
            var names = await Clinical.StaffNames(db);
            var branches = await Work.BranchNamesAsync(db);
            var valid = rows.Where(e => e.CancelledAt is null).ToList();
            return Results.Ok(new
            {
                month = from.ToString("yyyy-MM"), total = valid.Sum(e => e.Amount),
                categories = valid.GroupBy(e => e.Category).Select(c => new { category = c.Key, total = c.Sum(e => e.Amount) }).OrderByDescending(c => c.total),
                items = rows.Select(e => new
                {
                    e.Id, e.Number, e.Category, e.Description, e.PaidTo, e.Amount, paidOn = e.PaidOn.ToString("yyyy-MM-dd"), e.Method, e.Reference, branch = branches[e.BranchId],
                    recordedBy = names.GetValueOrDefault(e.RecordedBy), cancelled = e.CancelledAt is null ? null : new { by = names.GetValueOrDefault(e.CancelledBy!.Value), on = time.Date(e.CancelledAt.Value), reason = e.CancelReason },
                }),
            });
        });

        expenses.MapPost("/", async (ExpenseRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var amount = check.Amount(body.Amount);
                var description = check.Text(body.Description, "description", "Say what it was for.", 200, 3);
                var paidTo = check.Optional(body.PaidTo, "paidTo", 120);
                var reference = check.Optional(body.Reference, "reference", 60);
                var on = check.Date(body.PaidOn, "paidOn", "When was it paid?");
                check.That(FinanceOptions.ExpenseCategories.Contains(body.Category), "category", "Choose a category.")
                    .That(FinanceOptions.Methods.Contains(body.Method), "method", "Choose how it was paid.")
                    .That(on <= time.Today, "paidOn", "This date is in the future.")
                    .That(on >= time.Today.AddYears(-1), "paidOn", "This date is more than a year ago.");
                var branch = await Work.BranchAsync(db, body.BranchId, http.User.SubjectId());
                check.That(branch is not null, "branchId", "Choose a branch.");
                if (check.Failed) return check.Result;
                if (body.RequestId is { } request)
                {
                    await Work.LockAsync(db, "request:" + request);
                    if (await db.Expenses.AsNoTracking().FirstOrDefaultAsync(x => x.RequestId == request) is { } already)
                        return already.Amount == amount && already.Description == description ? Results.Ok(new { already.Id, already.Number })
                            : Say.No("Already recorded", "This expense was already sent with other details. Check the list.");
                }
                var e = new Expense
                {
                    Category = body.Category!, Description = description, PaidTo = paidTo, Amount = amount, PaidOn = on, Method = body.Method!, Reference = reference,
                    BranchId = branch!.Value, RecordedBy = http.User.SubjectId(), RecordedAt = time.UtcNow, RequestId = body.RequestId, Number = await Work.NumberAsync(db, time, "EXP"),
                };
                db.Expenses.Add(e);
                AuditLog.Add(db, http.User, "ExpenseRecorded", "Expense", e.Id, e.Number);
                await db.SaveChangesAsync();
                return Results.Created($"/api/manage/expenses/{e.Id}", new { e.Id, e.Number });
            }));

        expenses.MapPost("/{id:guid}/cancel", async (Guid id, ReasonOnlyRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var check = new Check();
            var reason = check.Text(body.Reason, "reason", "Say why this is cancelled.", 300, 5);
            if (check.Failed) return check.Result;
            var e = await db.Expenses.FirstOrDefaultAsync(x => x.Id == id);
            if (e is null) return Results.NotFound();
            if (e.CancelledAt is not null) return Say.No("Already cancelled", "This expense was cancelled before.");
            (e.CancelledAt, e.CancelledBy, e.CancelReason) = (time.UtcNow, http.User.SubjectId(), reason);
            AuditLog.Add(db, http.User, "ExpenseCancelled", "Expense", id, e.Number);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // ---------------- Branches and people ----------------

        var settings = app.MapGroup("/api/manage").RequirePermission(Permissions.SettingsManage);

        settings.MapGet("/branches", async (ClinicDbContext db) =>
        {
            var staff = await db.StaffUsers.Where(u => u.Active).GroupBy(u => u.BranchId).Select(x => new { x.Key, N = x.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
            return Results.Ok((await db.Branches.AsNoTracking().OrderByDescending(b => b.Active).ThenBy(b => b.Name).ToListAsync())
                .Select(b => new { b.Id, b.Name, b.Address, b.Phone, b.Active, b.Version, staff = staff.GetValueOrDefault(b.Id) }));
        });
        settings.MapPost("/branches", (BranchRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => SaveBranch(null, body, http, db, time));
        settings.MapPut("/branches/{id:guid}", (Guid id, BranchRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => SaveBranch(id, body, http, db, time));

        settings.MapGet("/staff", async (ClinicDbContext db) =>
        {
            var branches = await Work.BranchNamesAsync(db);
            var staff = await db.StaffUsers.AsNoTracking().OrderByDescending(u => u.Active).ThenBy(u => u.FullName).ToListAsync();
            return Results.Ok(new
            {
                permissions = Permissions.All,
                staff = staff.Select(u => new
                {
                    u.Id, u.FullName, u.Role, u.Active, u.BranchId, branch = branches[u.BranchId], permissions = Permissions.Of(u.Role, u.Permissions), defaults = Permissions.Defaults(u.Role), custom = u.Permissions is not null,
                }),
            });
        });

        settings.MapPut("/staff/{id:guid}", async (Guid id, StaffSettingsRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Scheduling scheduling) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var u = await db.StaffUsers.FirstOrDefaultAsync(x => x.Id == id);
                if (u is null) return Results.NotFound();
                var check = new Check();
                check.That(u.BranchId == body.BranchId || await db.Branches.AnyAsync(b => b.Id == body.BranchId && b.Active), "branchId", "Choose an open branch.");
                var wanted = body.Permissions?.Distinct().Order().ToArray();
                check.That(wanted is null || wanted.All(Permissions.Keys.Contains), "permissions", "Unknown permission.");
                if (check.Failed) return check.Result;
                if (u.Role == Roles.Manager && wanted is not null) return Say.No("A manager has every permission", "Permissions are chosen for doctors and reception only.");
                // Only the Manager hands out permissions; someone who was given this screen cannot widen their own rights with it.
                if (wanted is not null && wanted.SequenceEqual(Permissions.Defaults(u.Role).Order())) wanted = null;
                var before = Permissions.Of(u.Role, u.Permissions);
                var after = Permissions.Of(u.Role, wanted);
                // Compared as sets, so "back to the role defaults" (null) cannot be used to change one's own rights either.
                if (id == http.User.SubjectId() && !http.User.IsManager() && !before.Order().SequenceEqual(after.Order())) return Say.NotAllowed("You cannot change your own permissions.");
                if (!http.User.IsManager() && after.Except(before).Any(k => k is Permissions.SettingsManage or Permissions.PayrollManage))
                    return Say.NotAllowed("Only the manager can give someone access to pay or settings.");
                if (!before.Order().SequenceEqual(after.Order()))
                    AuditLog.Add(db, http.User, "PermissionsChanged", "StaffUser", id, Change(before, after));
                u.Permissions = wanted;
                if (u.BranchId != body.BranchId)
                {
                    AuditLog.Add(db, http.User, "StaffBranchChanged", "StaffUser", id);
                    u.BranchId = body.BranchId;
                    await db.SaveChangesAsync();
                    // Bookings from tomorrow on follow the doctor; today's patients are already on their way.
                    var tomorrow = time.DayRange(time.Today).End;
                    await db.Appointments.Where(a => a.Doctor.UserId == id && a.Status == AppointmentStatus.Confirmed && a.StartsAt >= tomorrow)
                        .ExecuteUpdateAsync(s => s.SetProperty(a => a.BranchId, body.BranchId).SetProperty(a => a.ChairId, (Guid?)null));
                    await db.Doctors.Where(d => d.UserId == id).ExecuteUpdateAsync(s => s.SetProperty(d => d.ChairId, (Guid?)null));
                    await scheduling.SeatFutureAsync(body.BranchId); // chairs of the new branch
                }
                await db.SaveChangesAsync();
                return Results.NoContent();
            }));

        // Who did what with money, stock, pay and permissions. No clinical entries.
        settings.MapGet("/activity", async (long? before, ClinicDbContext db) =>
        {
            const int size = 50;
            var rows = await db.Audit.AsNoTracking().Where(a => (Entities.Contains(a.Entity) || StaffActions.Contains(a.Action)) && (before == null || a.Id < before)).OrderByDescending(a => a.Id).Take(size + 1).ToListAsync();
            var names = await Clinical.StaffNames(db);
            return Results.Ok(new
            {
                items = rows.Take(size).Select(a => new
                {
                    a.Id, a.At, by = a.ActorId is { } id ? names.GetValueOrDefault(id) : null, a.Action, a.Detail,
                    about = a.Entity == "StaffUser" && Guid.TryParse(a.EntityId, out var person) ? names.GetValueOrDefault(person) : null, // whose permissions or branch
                }),
                nextBefore = rows.Count > size ? rows[size - 1].Id : (long?)null,
            });
        });

        return app;
    }

    private static readonly string[] Entities =
        ["Invoice", "LedgerEntry", "TreatmentStep", "InsuranceClaim", "InsuranceCompany", "PriceItem", "Expense", "Branch", "Chair", "PayTerms", "Payroll", "Attendance", "Leave",
         "StockItem", "StockMovement", "Supplier", "LabOrder", "DentalLab", "Equipment", "Sterilization", "Report"];
    private static readonly string[] StaffActions = ["PermissionsChanged", "StaffBranchChanged", "PolicyAdded", "PolicyChanged"];

    /// <summary>"+billing.refund −stock.manage": permission names only, safe for the audit log.</summary>
    private static string Change(string[] before, string[] after) =>
        string.Join(" ", after.Except(before).Order().Select(p => "+" + p).Concat(before.Except(after).Order().Select(p => "-" + p)));

    public static bool TryMonth(string? month, ClinicTime time, out DateOnly first)
    {
        first = Work.FirstOfMonth(time.Today);
        return month is null || (month.Length == 7 && Validation.TryDate(month + "-01", out first));
    }

    private static async Task<IResult> SavePrice(Guid? id, PriceRequest body, HttpContext http, ClinicDbContext db, ClinicTime time)
    {
        var check = new Check();
        var name = check.Text(body.Name, "name", "Enter a name.", 200);
        check.That(body.Price is { } v && Money.IsPrice(v), "price", "Enter a price with at most two decimals.");
        if (check.Failed) return check.Result;
        var p = id is { } known ? await db.Prices.FirstOrDefaultAsync(x => x.Id == known) : new PriceItem();
        if (p is null) return Results.NotFound();
        if (id is null) db.Prices.Add(p); else db.Entry(p).Property(x => x.Version).OriginalValue = body.Version;
        if (id is null || p.Price != body.Price)
            db.PriceChanges.Add(new PriceChange { PriceItemId = p.Id, OldPrice = id is null ? null : p.Price, NewPrice = body.Price!.Value, ChangedBy = http.User.SubjectId(), At = time.UtcNow });
        (p.Name, p.Price, p.Active) = (name, body.Price!.Value, id is null || body.Active);
        AuditLog.Add(db, http.User, id is null ? "PriceAdded" : "PriceChanged", "PriceItem", p.Id, name);
        return await Work.SaveAsync(db, "This name is already on the price list.") ?? Results.Ok(new { p.Id });
    }

    private static async Task<IResult> SaveBranch(Guid? id, BranchRequest body, HttpContext http, ClinicDbContext db, ClinicTime time)
    {
        var check = new Check();
        var name = check.Text(body.Name, "name", "Enter a name.", 80);
        var address = check.Optional(body.Address, "address", 200);
        var phone = check.Optional(body.Phone, "phone", 20);
        if (check.Failed) return check.Result;
        var b = id is { } known ? await db.Branches.FirstOrDefaultAsync(x => x.Id == known) : new Branch();
        if (b is null) return Results.NotFound();
        if (id is null) db.Branches.Add(b); else db.Entry(b).Property(x => x.Version).OriginalValue = body.Version;
        if (id is not null && b.Active && !body.Active)
        {
            if (await db.StaffUsers.AnyAsync(u => u.BranchId == id && u.Active)) return Say.No("People work here", "Move everyone to another branch first.");
            var now = time.UtcNow;
            if (await db.Appointments.AnyAsync(a => a.BranchId == id && a.StartsAt >= now && a.Status == AppointmentStatus.Confirmed)) return Say.No("There are bookings here", "Move or cancel this branch's coming appointments first.");
            if (await db.StockMovements.Where(m => m.Batch.BranchId == id).SumAsync(m => m.Change) > 0) return Say.No("There is stock here", "Transfer or use up this branch's stock first.");
        }
        (b.Name, b.Address, b.Phone, b.Active) = (name, address, phone, id is null || body.Active);
        AuditLog.Add(db, http.User, id is null ? "BranchAdded" : "BranchChanged", "Branch", b.Id, name);
        return await Work.SaveAsync(db, "There is already a branch with this name.") ?? Results.Ok(new { b.Id });
    }
}
