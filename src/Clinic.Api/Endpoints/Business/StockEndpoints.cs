using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

public sealed record StockItemRequest(string? Name, string? Category, string? Unit, int LowAt, bool Expires, bool TracePatient, bool Active, uint Version);
public sealed record SupplierRequest(string? Name, string? Phone, bool Active, uint Version);
public sealed record StockReceiveRequest(Guid ItemId, Guid? BranchId, int Quantity, string? Lot, string? ExpiresOn, Guid? SupplierId, decimal? UnitCost, string? ReceivedOn, Guid? RequestId);
public sealed record StockUseRequest(Guid ItemId, Guid? BranchId, int Quantity, Guid? BatchId, Guid? PatientId, string? Reason, Guid? RequestId);
public sealed record StockAdjustRequest(Guid BatchId, string? Kind, int Quantity, string? Reason, Guid? RequestId);
public sealed record StockTransferRequest(Guid BatchId, Guid ToBranchId, int Quantity, Guid? RequestId);

/// <summary>
/// Supplies by delivery (batch), so expiry dates and lot numbers stay known. What is left is always the sum of the
/// recorded movements; the database refuses to go below zero.
/// </summary>
public static class StockEndpoints
{
    public const int ExpiresSoonDays = 60;
    private const int Most = 100_000;

    private sealed record BatchLeft(Guid Id, Guid ItemId, Guid BranchId, string? Lot, DateOnly? ExpiresOn, DateOnly ReceivedOn, Guid? SupplierId, decimal? UnitCost, DateTimeOffset CreatedAt, int Left);

    /// <summary>Batches that still have something left.</summary>
    private static async Task<List<BatchLeft>> Left(ClinicDbContext db, Guid? branchId, Guid? itemId = null) =>
        [.. (await db.StockBatches.AsNoTracking().Where(b => (branchId == null || b.BranchId == branchId) && (itemId == null || b.ItemId == itemId))
                .Select(b => new { b, left = db.StockMovements.Where(m => m.BatchId == b.Id).Sum(m => m.Change) }).Where(x => x.left > 0).ToListAsync())
            .Select(x => new BatchLeft(x.b.Id, x.b.ItemId, x.b.BranchId, x.b.Lot, x.b.ExpiresOn, x.b.ReceivedOn, x.b.SupplierId, x.b.UnitCost, x.b.CreatedAt, x.left))];

    public sealed record StockAlerts(int Low, int ExpiringSoon, int Expired);

    /// <summary>Counts for the overview: items running low, and batches about to expire or expired.</summary>
    public static async Task<StockAlerts> AlertsAsync(ClinicDbContext db, ClinicTime time, Guid? branchId)
    {
        var items = await db.StockItems.AsNoTracking().Where(i => i.Active).ToListAsync();
        var left = await Left(db, branchId);
        var today = time.Today;
        var usable = left.Where(b => b.ExpiresOn is null || b.ExpiresOn >= today).GroupBy(b => b.ItemId).ToDictionary(x => x.Key, x => x.Sum(b => b.Left));
        return new(items.Count(i => i.LowAt > 0 && usable.GetValueOrDefault(i.Id) <= i.LowAt), left.Count(b => b.ExpiresOn >= today && b.ExpiresOn <= today.AddDays(ExpiresSoonDays)), left.Count(b => b.ExpiresOn < today));
    }

    public static IEndpointRouteBuilder MapStockEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/stock").RequirePermission(Permissions.StockUse, Permissions.StockManage);

        g.MapGet("/items", async (Guid? branchId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var branch = branchId ?? await Work.BranchAsync(db, null, http.User.SubjectId());
            var items = await db.StockItems.AsNoTracking().OrderByDescending(i => i.Active).ThenBy(i => i.Name).ToListAsync();
            var batches = (await Left(db, null)).ToLookup(b => b.ItemId);
            var today = time.Today;
            return Results.Ok(new
            {
                branchId = branch,
                items = items.Select(i =>
                {
                    var here = batches[i.Id].Where(b => b.BranchId == branch).ToList();
                    var usable = here.Where(b => b.ExpiresOn is null || b.ExpiresOn >= today).ToList();
                    var left = usable.Sum(b => b.Left);
                    return new
                    {
                        i.Id, i.Name, i.Category, i.Unit, i.LowAt, i.Expires, i.TracePatient, i.Active, i.Version, left, expired = here.Sum(b => b.Left) - left,
                        elsewhere = batches[i.Id].Where(b => b.BranchId != branch).Sum(b => b.Left),
                        nextExpiry = usable.Min(b => b.ExpiresOn)?.ToString("yyyy-MM-dd"), expiresSoon = usable.Any(b => b.ExpiresOn <= today.AddDays(ExpiresSoonDays)),
                        low = i.Active && i.LowAt > 0 && left <= i.LowAt,
                    };
                }),
            });
        });

        g.MapGet("/items/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var i = await db.StockItems.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (i is null) return Results.NotFound();
            var branches = await Work.BranchNamesAsync(db);
            var suppliers = await db.Suppliers.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Name);
            var batches = await Left(db, null, id);
            var moves = await db.StockMovements.AsNoTracking().Include(m => m.Batch).Where(m => m.Batch.ItemId == id).OrderByDescending(m => m.Seq).Take(100).ToListAsync();
            return Results.Ok(new
            {
                i.Id, i.Name, i.Category, i.Unit, i.LowAt, i.Expires, i.TracePatient, i.Active, i.Version,
                batches = batches.OrderBy(b => b.ExpiresOn ?? DateOnly.MaxValue).ThenBy(b => b.CreatedAt).Select(b => new
                {
                    b.Id, b.BranchId, branch = branches[b.BranchId], b.Lot, expiresOn = b.ExpiresOn?.ToString("yyyy-MM-dd"), expired = b.ExpiresOn < time.Today, receivedOn = b.ReceivedOn.ToString("yyyy-MM-dd"),
                    supplier = b.SupplierId is { } s ? suppliers.GetValueOrDefault(s) : null, b.UnitCost, b.Left,
                }),
                movements = await MovementDtos(db, time, http, moves, branches),
            });
        });

        // A recalled lot: where it came from, where it is, and which patients it was used for.
        g.MapGet("/lots", async (string? q, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var term = (q ?? "").Trim().ToLowerInvariant();
            if (term.Length < 2) return Say.Field("q", "Enter at least two characters of the lot number.");
            var batches = await db.StockBatches.AsNoTracking().Include(b => b.Item).Where(b => b.Lot != null && b.Lot.ToLower().Contains(term)).OrderByDescending(b => b.CreatedAt).Take(50).ToListAsync();
            var ids = batches.Select(b => b.Id).ToList();
            var moves = await db.StockMovements.AsNoTracking().Include(m => m.Batch).Where(m => ids.Contains(m.BatchId)).OrderByDescending(m => m.Seq).ToListAsync();
            var branches = await Work.BranchNamesAsync(db);
            AuditLog.Add(db, http.User, "LotTraced", "StockMovement", null, term);
            await db.SaveChangesAsync();
            var result = new List<object>();
            foreach (var b in batches)
                result.Add(new
                {
                    b.Id, item = b.Item.Name, b.Item.Unit, b.Lot, branch = branches[b.BranchId], expiresOn = b.ExpiresOn?.ToString("yyyy-MM-dd"), receivedOn = b.ReceivedOn.ToString("yyyy-MM-dd"),
                    left = moves.Where(m => m.BatchId == b.Id).Sum(m => m.Change), movements = await MovementDtos(db, time, http, moves.Where(m => m.BatchId == b.Id), branches),
                });
            return Results.Ok(result);
        });

        g.MapGet("/suppliers", async (ClinicDbContext db) =>
            Results.Ok(await db.Suppliers.AsNoTracking().OrderByDescending(s => s.Active).ThenBy(s => s.Name).Select(s => new { s.Id, s.Name, s.Phone, s.Active, s.Version }).ToListAsync()));

        g.MapPost("/receive", async (StockReceiveRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var item = await db.StockItems.AsNoTracking().FirstOrDefaultAsync(i => i.Id == body.ItemId && i.Active);
                if (item is null) return Say.Field("itemId", "Choose an item.");
                if (await LockAndFind(db, item.Id, body.RequestId)) return Results.NoContent();
                var check = new Check();
                var lot = check.Optional(body.Lot, "lot", 60);
                var expires = check.OptionalDate(body.ExpiresOn, "expiresOn");
                var received = check.OptionalDate(body.ReceivedOn, "receivedOn") ?? time.Today;
                var branch = await Work.BranchAsync(db, body.BranchId, http.User.SubjectId());
                check.That(body.Quantity is > 0 and <= Most, "quantity", "How many came?")
                    .That(!item.Expires || expires is not null, "expiresOn", "Enter the expiry date on the pack.")
                    .That(expires is null || expires > time.Today, "expiresOn", "This is already expired. Do not take it into stock.")
                    .That(!item.TracePatient || lot is not null, "lot", "This item needs its lot number, so it can be traced.")
                    .That(received <= time.Today, "receivedOn", "This date is in the future.")
                    .That(body.UnitCost is null || Money.IsPrice(body.UnitCost.Value), "unitCost", "Enter a price with at most two decimals.")
                    .That(body.SupplierId is null || await db.Suppliers.AnyAsync(s => s.Id == body.SupplierId && s.Active), "supplierId", "Choose a supplier from the list.")
                    .That(branch is not null, "branchId", "Choose a branch.");
                if (check.Failed) return check.Result;
                var b = new StockBatch { ItemId = item.Id, BranchId = branch!.Value, Lot = lot, ExpiresOn = expires, SupplierId = body.SupplierId, ReceivedOn = received, UnitCost = body.UnitCost, CreatedAt = time.UtcNow };
                db.StockBatches.Add(b);
                Move(db, time, http, b.Id, StockKind.Received, body.Quantity, null, null, body.RequestId);
                AuditLog.Add(db, http.User, "StockReceived", "StockItem", item.Id, item.Name);
                await db.SaveChangesAsync();
                return Results.NoContent();
            }));

        // Takes the batch that expires first unless one is chosen. Expired stock can only be discarded.
        g.MapPost("/use", async (StockUseRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var item = await db.StockItems.AsNoTracking().FirstOrDefaultAsync(i => i.Id == body.ItemId);
                if (item is null) return Say.Field("itemId", "Choose an item.");
                if (await LockAndFind(db, item.Id, body.RequestId)) return Results.NoContent();
                var check = new Check();
                var reason = check.Optional(body.Reason, "reason", 200);
                var branch = await Work.BranchAsync(db, body.BranchId, http.User.SubjectId());
                check.That(body.Quantity is > 0 and <= Most, "quantity", "How many were used?").That(branch is not null, "branchId", "Choose a branch.")
                    .That(!item.TracePatient || body.PatientId is not null, "patientId", "Choose the patient: this item must be traceable.")
                    .That(!item.TracePatient || body.BatchId is not null, "batchId", "Choose the lot that was used.");
                if (body.PatientId is { } pid)
                    check.That(http.User.IsDoctor() ? await Clinical.CanAccessPatient(db, http.User, pid, time.UtcNow) : await db.Patients.AnyAsync(p => p.Id == pid), "patientId", "Choose one of your patients.");
                if (check.Failed) return check.Result;
                var batches = (await Left(db, branch, item.Id)).Where(b => body.BatchId is null || b.Id == body.BatchId).OrderBy(b => b.ExpiresOn ?? DateOnly.MaxValue).ThenBy(b => b.CreatedAt).ToList();
                if (body.BatchId is not null && batches.Count == 1 && batches[0].ExpiresOn < time.Today) return Say.No("Expired", "This batch is past its expiry date and must not be used. Discard it.");
                var usable = batches.Where(b => b.ExpiresOn is null || b.ExpiresOn >= time.Today).ToList();
                var left = usable.Sum(b => b.Left);
                if (left < body.Quantity)
                    return Say.Field("quantity", left > 0 ? $"Only {left} left." : batches.Count > 0 ? "Everything left here has expired." : "Nothing left here.");
                var open = body.Quantity;
                foreach (var b in usable)
                {
                    var take = Math.Min(open, b.Left);
                    Move(db, time, http, b.Id, StockKind.Used, -take, body.PatientId, reason, body.RequestId);
                    if ((open -= take) == 0) break;
                }
                AuditLog.Add(db, http.User, "StockUsed", "StockItem", item.Id, item.Name);
                await db.SaveChangesAsync();
                return Results.NoContent();
            }));

        // Discard (broken, expired): anyone who uses stock. Return to the supplier and count corrections: with the permission.
        g.MapPost("/adjust", async (StockAdjustRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, StaffPermissions can) =>
            await Work.InTransactionAsync(db, async () =>
            {
                if (body.Kind is not (StockKind.Discarded or StockKind.Returned or StockKind.Count)) return Say.Field("kind", "Choose what happened.");
                if (body.Kind != StockKind.Discarded && !await can.HasAsync(http.User, Permissions.StockManage)) return Say.NotAllowed("Only someone who manages the stock can correct a count or return goods.");
                var batch = await db.StockBatches.AsNoTracking().Include(b => b.Item).FirstOrDefaultAsync(b => b.Id == body.BatchId);
                if (batch is null) return Say.Field("batchId", "Choose a batch.");
                if (await LockAndFind(db, batch.ItemId, body.RequestId)) return Results.NoContent();
                var check = new Check();
                var reason = check.Text(body.Reason, "reason", "Say why.", 200, 3);
                var left = await db.StockMovements.Where(m => m.BatchId == batch.Id).SumAsync(m => m.Change);
                if (body.Kind == StockKind.Count) check.That(body.Quantity is >= 0 and <= Most, "quantity", "How many did you count?").That(body.Quantity != left, "quantity", $"That is what the system has: {left}.");
                else check.That(body.Quantity > 0 && body.Quantity <= left, "quantity", $"Enter 1 to {left}.");
                if (check.Failed) return check.Result;
                Move(db, time, http, batch.Id, body.Kind, body.Kind == StockKind.Count ? body.Quantity - left : -body.Quantity, null, reason, body.RequestId);
                AuditLog.Add(db, http.User, "StockAdjusted", "StockItem", batch.ItemId, $"{batch.Item.Name}: {body.Kind}");
                await db.SaveChangesAsync();
                return Results.NoContent();
            }));

        var manage = app.MapGroup("/api/stock").RequirePermission(Permissions.StockManage);

        // The goods arrive at the other branch as their own batch with the same lot and expiry date.
        manage.MapPost("/transfer", async (StockTransferRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var batch = await db.StockBatches.AsNoTracking().Include(b => b.Item).FirstOrDefaultAsync(b => b.Id == body.BatchId);
                if (batch is null) return Say.Field("batchId", "Choose a batch.");
                if (await LockAndFind(db, batch.ItemId, body.RequestId)) return Results.NoContent();
                var left = await db.StockMovements.Where(m => m.BatchId == batch.Id).SumAsync(m => m.Change);
                var check = new Check().That(body.Quantity > 0 && body.Quantity <= left, "quantity", $"Enter 1 to {left}.")
                    .That(body.ToBranchId != batch.BranchId && await db.Branches.AnyAsync(b => b.Id == body.ToBranchId && b.Active), "toBranchId", "Choose another open branch.");
                if (check.Failed) return check.Result;
                var names = await Work.BranchNamesAsync(db);
                var arrived = new StockBatch { ItemId = batch.ItemId, BranchId = body.ToBranchId, Lot = batch.Lot, ExpiresOn = batch.ExpiresOn, SupplierId = batch.SupplierId, ReceivedOn = time.Today, UnitCost = batch.UnitCost, CreatedAt = time.UtcNow };
                db.StockBatches.Add(arrived);
                Move(db, time, http, batch.Id, StockKind.TransferOut, -body.Quantity, null, $"To {names[body.ToBranchId]}", body.RequestId);
                Move(db, time, http, arrived.Id, StockKind.TransferIn, body.Quantity, null, $"From {names[batch.BranchId]}", body.RequestId);
                AuditLog.Add(db, http.User, "StockTransferred", "StockItem", batch.ItemId, batch.Item.Name);
                await db.SaveChangesAsync();
                return Results.NoContent();
            }));

        manage.MapPost("/items", (StockItemRequest body, HttpContext http, ClinicDbContext db) => SaveItem(null, body, http, db));
        manage.MapPut("/items/{id:guid}", (Guid id, StockItemRequest body, HttpContext http, ClinicDbContext db) => SaveItem(id, body, http, db));
        manage.MapPost("/suppliers", (SupplierRequest body, HttpContext http, ClinicDbContext db) => SaveSupplier(null, body, http, db));
        manage.MapPut("/suppliers/{id:guid}", (Guid id, SupplierRequest body, HttpContext http, ClinicDbContext db) => SaveSupplier(id, body, http, db));

        return app;
    }

    /// <summary>Movements of one item wait for each other; true = this exact action was already recorded.</summary>
    private static async Task<bool> LockAndFind(ClinicDbContext db, Guid itemId, Guid? requestId)
    {
        await Work.LockAsync(db, "stock:" + itemId);
        return requestId is not null && await db.StockMovements.AnyAsync(m => m.RequestId == requestId);
    }

    private static void Move(ClinicDbContext db, ClinicTime time, HttpContext http, Guid batchId, string kind, int change, Guid? patientId, string? reason, Guid? requestId) =>
        db.StockMovements.Add(new StockMovement { BatchId = batchId, Kind = kind, Change = change, PatientId = patientId, Reason = reason, By = http.User.SubjectId(), At = time.UtcNow, RequestId = requestId });

    /// <summary>Patient names only for those who may see that patient; others see the file number.</summary>
    private static async Task<IEnumerable<object>> MovementDtos(ClinicDbContext db, ClinicTime time, HttpContext http, IEnumerable<StockMovement> moves, Dictionary<Guid, string> branches)
    {
        var list = moves.ToList();
        var names = await Clinical.StaffNames(db);
        var ids = list.Select(m => m.PatientId).OfType<Guid>().Distinct().ToList();
        var patients = await db.Patients.AsNoTracking().Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id);
        var visible = http.User.IsDoctor() ? (await Clinical.AccessiblePatients(db, http.User.DoctorId(), time.UtcNow).Where(p => ids.Contains(p.Id)).Select(p => p.Id).ToListAsync()).ToHashSet() : [.. ids];
        return list.Select(m => new
        {
            m.Id, m.Kind, m.Change, m.At, by = names.GetValueOrDefault(m.By), m.Reason, m.Batch.Lot, branch = branches[m.Batch.BranchId],
            patient = m.PatientId is { } p ? new { code = patients[p].Code, name = visible.Contains(p) ? patients[p].FullName : null } : null,
        }).ToList();
    }

    private static async Task<IResult> SaveItem(Guid? id, StockItemRequest body, HttpContext http, ClinicDbContext db)
    {
        var check = new Check();
        var name = check.Text(body.Name, "name", "Enter a name.", 120);
        var unit = check.Text(body.Unit, "unit", "Say what one is: box, piece, cartridge.", 20);
        check.That(StockItem.Categories.Contains(body.Category), "category", "Choose a category.").That(body.LowAt is >= 0 and <= Most, "lowAt", "Enter 0 or more.");
        if (check.Failed) return check.Result;
        var i = id is { } known ? await db.StockItems.FirstOrDefaultAsync(x => x.Id == known) : new StockItem();
        if (i is null) return Results.NotFound();
        if (id is null) db.StockItems.Add(i); else db.Entry(i).Property(x => x.Version).OriginalValue = body.Version;
        if (id is not null && i.Active && !body.Active && await db.StockMovements.Where(m => m.Batch.ItemId == id).SumAsync(m => m.Change) > 0)
            return Say.No("Still in stock", "Use up, return or discard what is left before removing this item from the list.");
        (i.Name, i.Category, i.Unit, i.LowAt, i.Expires, i.TracePatient, i.Active) = (name, body.Category!, unit, body.LowAt, body.Expires, body.TracePatient, id is null || body.Active);
        AuditLog.Add(db, http.User, id is null ? "StockItemAdded" : "StockItemChanged", "StockItem", i.Id, name);
        return await Work.SaveAsync(db, "This item is already on the list.") ?? Results.Ok(new { i.Id });
    }

    private static async Task<IResult> SaveSupplier(Guid? id, SupplierRequest body, HttpContext http, ClinicDbContext db)
    {
        var check = new Check();
        var name = check.Text(body.Name, "name", "Enter a name.", 120);
        var phone = check.Optional(body.Phone, "phone", 20);
        if (check.Failed) return check.Result;
        var s = id is { } known ? await db.Suppliers.FirstOrDefaultAsync(x => x.Id == known) : new Supplier();
        if (s is null) return Results.NotFound();
        if (id is null) db.Suppliers.Add(s); else db.Entry(s).Property(x => x.Version).OriginalValue = body.Version;
        (s.Name, s.Phone, s.Active) = (name, phone, id is null || body.Active);
        AuditLog.Add(db, http.User, id is null ? "SupplierAdded" : "SupplierChanged", "Supplier", s.Id, name);
        return await Work.SaveAsync(db, "This supplier is already on the list.") ?? Results.Ok(new { s.Id });
    }
}
