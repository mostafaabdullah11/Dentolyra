using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

public sealed record InvoiceCreateRequest(Guid PatientId, Guid[]? StepIds);
public sealed record InvoiceLineInput(Guid? Id, string? Description, int? Tooth, int Quantity, decimal UnitPrice, decimal Discount, bool Covered, Guid? DoctorId, Guid? PriceItemId, Guid? StepId);
public sealed record InvoiceSaveRequest(uint Version, string? Note, Guid? PolicyId, InvoiceLineInput[]? Lines);
public sealed record InvoiceVersionRequest(uint Version);
public sealed record ReasonOnlyRequest(string? Reason);
public sealed record CreditNoteRequest(decimal? Amount, string? Reason, Guid? RequestId);
public sealed record PaymentRequest(Guid PatientId, Guid? InvoiceId, decimal? Amount, string? Method, string? Reference, string? Note, Guid? RequestId);
public sealed record UseCreditRequest(decimal? Amount, Guid? RequestId);
public sealed record RefundRequest(Guid PatientId, Guid? PaymentId, decimal? Amount, string? Method, string? Reference, string? Reason, Guid? RequestId);
public sealed record InstallmentInput(string? DueOn, decimal? Amount);
public sealed record PaymentPlanRequest(InstallmentInput[]? Installments);
public sealed record NoChargeRequest(Guid StepId, string? Reason);

/// <summary>
/// Invoices, payments, credit, refunds, corrections and payment plans. Staff with the billing permissions only; shows the
/// names of the work being billed, never a diagnosis, note, image or prescription.
/// </summary>
public static class BillingEndpoints
{
    public static IEndpointRouteBuilder MapBillingEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/billing").RequirePermission(Permissions.BillingView);

        // Everything about one patient's account on one screen.
        g.MapGet("/patients/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing, StaffPermissions can) =>
        {
            var p = await db.Patients.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            var names = await Clinical.StaffNames(db);
            var invoices = await db.Invoices.AsNoTracking().Include(i => i.Lines).Where(i => i.PatientId == id).OrderByDescending(i => i.IssuedAt ?? i.CreatedAt).ToListAsync();
            var balances = await billing.BalancesAsync([.. invoices.Select(i => i.Id)]);
            var entries = await db.Ledger.AsNoTracking().Where(l => l.PatientId == id).OrderByDescending(l => l.Seq).ToListAsync();
            var policies = await db.InsurancePolicies.AsNoTracking().Include(x => x.Company).Where(x => x.PatientId == id).OrderByDescending(x => x.Active).ThenBy(x => x.Company.Name).ToListAsync();
            var policyDtos = new List<object>();
            foreach (var x in policies) policyDtos.Add(PolicyDto(x, time.Today, x.YearlyLimit is null ? 0 : await billing.ClaimedThisYearAsync(x.Id)));
            return Results.Ok(new
            {
                patient = new { p.Id, p.Code, p.FullName, p.Phone },
                balance = new { owed = entries.Sum(l => l.Owed), insurerOwed = entries.Sum(l => l.InsurerOwed), credit = entries.Sum(l => l.Credit) },
                invoices = invoices.Select(i => Row(i, balances.GetValueOrDefault(i.Id), time, p)),
                entries = Entries(entries, names, invoices.ToDictionary(i => i.Id, i => i.Number), time),
                unbilled = await billing.UnbilledAsync(id),
                policies = policyDtos,
            });
        });

        // Finished work waiting for an invoice, by patient: Reception's list after the visits.
        g.MapGet("/unbilled", async (ClinicDbContext db, Billing billing) =>
        {
            var work = await billing.UnbilledAsync();
            var ids = work.Select(w => w.PatientId).Distinct().ToList();
            var patients = await db.Patients.AsNoTracking().Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id);
            return Results.Ok(work.GroupBy(w => w.PatientId).Select(x => new
            {
                patient = new { id = x.Key, patients[x.Key].Code, patients[x.Key].FullName, patients[x.Key].Phone },
                lastDoneOn = x.Max(w => w.DoneOn), total = x.Sum(w => w.Price ?? 0), work = x,
            }).OrderByDescending(x => x.lastDoneOn));
        });

        g.MapPost("/no-charge", async (NoChargeRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            var check = new Check();
            var reason = check.Text(body.Reason, "reason", "Say why this is not charged.", 300, 5);
            if (check.Failed) return check.Result;
            var work = (await billing.UnbilledAsync(steps: [body.StepId])).FirstOrDefault();
            if (work is null) return Say.No("Nothing to mark", "This work is already on an invoice, or was already marked as free of charge.");
            db.NoCharges.Add(new NoCharge { StepId = work.StepId, PatientId = work.PatientId, Reason = reason, By = http.User.SubjectId(), At = time.UtcNow });
            AuditLog.Add(db, http.User, "WorkNotCharged", "TreatmentStep", work.StepId);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (Work.IsUnique(ex)) { /* marked at the same moment elsewhere: the answer is the same */ }
            return Results.NoContent();
        }).RequirePermission(Permissions.BillingPrice);

        // ---------------- Invoices ----------------

        // show = open (something is still owed), draft, all. Search by number, patient name or code.
        g.MapGet("/invoices", async (string? show, string? q, int? skip, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            var list = db.Invoices.AsNoTracking().Include(i => i.Patient).Include(i => i.Lines).AsQueryable();
            if (show == "draft") list = list.Where(i => i.Status == InvoiceStatus.Draft);
            else if (show == "open") list = list.Where(i => i.Status == InvoiceStatus.Issued && db.Ledger.Where(l => l.InvoiceId == i.Id).Sum(l => l.Owed) > 0);
            var term = (q ?? "").Trim().ToLowerInvariant();
            if (term.Length > 0)
                list = list.Where(i => (i.Number != null && i.Number.ToLower().Contains(term)) || i.Patient.FullName.ToLower().Contains(term) || i.Patient.Code.ToLower().Contains(term));
            const int size = 50;
            var rows = await list.OrderByDescending(i => i.IssuedAt ?? i.CreatedAt).ThenBy(i => i.Id).Skip(Math.Max(0, skip ?? 0)).Take(size + 1).ToListAsync();
            var balances = await billing.BalancesAsync([.. rows.Select(i => i.Id)]);
            return Results.Ok(new { items = rows.Take(size).Select(i => Row(i, balances.GetValueOrDefault(i.Id), time, i.Patient)), more = rows.Count > size });
        });

        g.MapGet("/invoices/{id:guid}", async (Guid id, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Detail(db, time, billing, id) is { } d ? Results.Ok(d) : Results.NotFound());

        var edit = app.MapGroup("/api/billing").RequirePermission(Permissions.BillingInvoice);

        // A draft from the chosen finished work, at today's list price. Work without a price is left out and named.
        edit.MapPost("/invoices", async (InvoiceCreateRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                if (!await db.Patients.AnyAsync(p => p.Id == body.PatientId)) return Say.Field("patientId", "Choose a patient.");
                await billing.LockAccountAsync(body.PatientId);
                var wanted = (body.StepIds ?? []).Distinct().ToArray();
                if (wanted.Length > FinanceOptions.MaxLines) return Say.Field("stepIds", $"An invoice has at most {FinanceOptions.MaxLines} lines.");
                var work = wanted.Length == 0 ? [] : (await billing.UnbilledAsync(body.PatientId, wanted)).OrderBy(w => w.DoneOn).ToList();
                if (work.Count < wanted.Length) return Say.No("Already on an invoice", "Some of this work was put on an invoice a moment ago. Reload the patient's account.");
                if (work.Where(w => w.Price is null).Select(w => w.Procedure).Distinct().ToList() is { Count: > 0 } unpriced)
                    return Say.No("No price yet", $"The price list has no price for: {string.Join(", ", unpriced)}. Ask the manager to add it, or leave this work out.");
                var invoice = new Invoice
                {
                    PatientId = body.PatientId, CreatedAt = time.UtcNow, CreatedBy = http.User.SubjectId(),
                    BranchId = work.FirstOrDefault()?.BranchId ?? (await Work.BranchAsync(db, null, http.User.SubjectId()))!.Value,
                };
                invoice.Lines = [.. work.Select((w, n) => new InvoiceLine
                {
                    InvoiceId = invoice.Id, SortOrder = n, Description = w.Procedure.Length > 200 ? w.Procedure[..200] : w.Procedure, Tooth = w.Tooth, UnitPrice = w.Price!.Value, DoctorId = w.DoctorId,
                    PriceItemId = w.PriceItemId, StepId = w.StepId,
                })];
                // A patient with one valid policy almost always uses it; the draft can still be changed.
                var policies = (await db.InsurancePolicies.Where(p => p.PatientId == body.PatientId && p.Active).ToListAsync()).Where(p => p.ValidOn(time.Today)).ToList();
                var policy = policies.Count == 1 ? policies[0] : null;
                invoice.PolicyId = policy?.Id;
                await billing.CalculateAsync(invoice, policy);
                db.Invoices.Add(invoice);
                AuditLog.Add(db, http.User, "InvoiceDrafted", "Invoice", invoice.Id);
                await db.SaveChangesAsync();
                return Results.Created($"/api/billing/invoices/{invoice.Id}", await Detail(db, time, billing, invoice.Id));
            }));

        edit.MapPut("/invoices/{id:guid}", async (Guid id, InvoiceSaveRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing, StaffPermissions can) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var invoice = await db.Invoices.Include(i => i.Lines).FirstOrDefaultAsync(i => i.Id == id);
                if (invoice is null) return Results.NotFound();
                if (invoice.Status != InvoiceStatus.Draft) return Say.No("Already issued", "An issued invoice cannot be edited. Correct it with a credit note, or cancel it and make a new one.");
                await billing.LockAccountAsync(invoice.PatientId);
                var lines = body.Lines ?? [];
                var check = new Check();
                check.That(lines.Length <= FinanceOptions.MaxLines, "lines", $"An invoice has at most {FinanceOptions.MaxLines} lines.");
                var note = check.Optional(body.Note, "note", 300);
                var freePrice = await can.HasAsync(http.User, Permissions.BillingPrice);
                var prices = await db.Prices.AsNoTracking().ToDictionaryAsync(p => p.Id);
                var old = invoice.Lines.ToDictionary(l => l.Id);
                var doctors = (await db.Doctors.Select(d => d.Id).ToListAsync()).ToHashSet();
                for (var n = 0; n < lines.Length; n++)
                {
                    var l = lines[n];
                    var field = $"lines[{n}]";
                    check.That(!string.IsNullOrWhiteSpace(l.Description) && l.Description.Trim().Length <= 200, field, "Say what this line is for (at most 200 characters).")
                        .That(l.Quantity is >= 1 and <= 100, field, "The number must be 1 to 100.")
                        .That(Money.IsPrice(l.UnitPrice), field, "Enter a price with at most two decimals.")
                        .That(Money.IsPrice(l.Discount) && l.Discount <= l.Quantity * l.UnitPrice, field, "The discount cannot be more than the line itself.")
                        .That(l.Quantity * l.UnitPrice <= Money.Max, field, "This amount is too large.")
                        .That(l.Tooth is null || Fdi.IsValid(l.Tooth.Value), field, "Use an FDI tooth number.")
                        .That(l.DoctorId is null || doctors.Contains(l.DoctorId.Value), field, "Choose a doctor from the list.")
                        .That(l.PriceItemId is null || prices.ContainsKey(l.PriceItemId.Value), field, "Choose an item from the price list.");
                    // Finished work stays linked to the line that was made from it; a new link cannot be invented here.
                    var before = l.Id is { } lid ? old.GetValueOrDefault(lid) : null;
                    check.That(l.StepId is null || before?.StepId == l.StepId, field, "Add finished work from the patient's account.");
                    if (!freePrice)
                    {
                        // Without the permission: the list price, or exactly what someone with the permission already entered.
                        var listed = l.PriceItemId is { } pid && prices.TryGetValue(pid, out var item) && item.Active && item.Price == l.UnitPrice && l.Discount == 0;
                        var same = before is not null && before.UnitPrice == l.UnitPrice && before.Quantity == l.Quantity && before.Discount == l.Discount && before.PriceItemId == l.PriceItemId;
                        check.That(listed || same, field, "Only list prices: ask the manager for another price or a discount.");
                    }
                }
                InsurancePolicy? policy = null;
                if (body.PolicyId is { } policyId)
                {
                    policy = await db.InsurancePolicies.FirstOrDefaultAsync(p => p.Id == policyId && p.PatientId == invoice.PatientId);
                    check.That(policy?.ValidOn(time.Today) == true, "policyId", "This policy is not valid today.");
                }
                if (check.Failed) return check.Result;

                db.Entry(invoice).Property(i => i.Version).OriginalValue = body.Version;
                (invoice.Note, invoice.PolicyId) = (note, policy?.Id);
                var kept = new HashSet<Guid>();
                for (var n = 0; n < lines.Length; n++)
                {
                    var l = lines[n];
                    if (l.Id is not { } lid || !old.TryGetValue(lid, out var line) || !kept.Add(lid))
                    {
                        line = new InvoiceLine { InvoiceId = invoice.Id };
                        db.InvoiceLines.Add(line);
                        kept.Add(line.Id);
                    }
                    (line.SortOrder, line.Description, line.Tooth, line.Quantity, line.UnitPrice, line.Discount) = (n, l.Description!.Trim(), l.Tooth, l.Quantity, l.UnitPrice, l.Discount);
                    (line.Covered, line.DoctorId, line.PriceItemId) = (l.Covered, l.DoctorId, l.PriceItemId);
                }
                foreach (var gone in old.Values.Where(l => !kept.Contains(l.Id))) { invoice.Lines.Remove(gone); db.InvoiceLines.Remove(gone); }
                await billing.CalculateAsync(invoice, policy);
                db.Entry(invoice).Property(i => i.Total).IsModified = true; // the version moves on even when only lines changed
                await db.SaveChangesAsync();
                return Results.Ok(await Detail(db, time, billing, id));
            }));

        edit.MapDelete("/invoices/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db) =>
        {
            var invoice = await db.Invoices.FirstOrDefaultAsync(i => i.Id == id);
            if (invoice is null) return Results.NotFound();
            if (invoice.Status != InvoiceStatus.Draft) return Say.No("Already issued", "An issued invoice is never deleted. Cancel it instead.");
            db.Invoices.Remove(invoice);
            AuditLog.Add(db, http.User, "InvoiceDraftDeleted", "Invoice", id);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        });

        edit.MapPost("/invoices/{id:guid}/issue", async (Guid id, InvoiceVersionRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            decimal? changed = null;
            var result = await Work.InTransactionAsync(db, async () =>
            {
                var patient = await db.Invoices.Where(i => i.Id == id).Select(i => (Guid?)i.PatientId).FirstOrDefaultAsync();
                if (patient is null) return Results.NotFound();
                await billing.LockAccountAsync(patient.Value);
                var invoice = await db.Invoices.Include(i => i.Lines).FirstAsync(i => i.Id == id);
                if (invoice.Status == InvoiceStatus.Issued) return Results.Ok(await Detail(db, time, billing, id)); // pressed twice
                if (invoice.Status == InvoiceStatus.Void) return Say.No("Cancelled", "This invoice was cancelled.");
                if (invoice.Version != body.Version) return Say.Stale();
                if (invoice.Lines.Count == 0) return Say.Field("lines", "Add at least one line.");
                var policy = invoice.PolicyId is { } pid ? await db.InsurancePolicies.FirstAsync(p => p.Id == pid) : null;
                if (policy is not null && !policy.ValidOn(time.Today)) return Say.Field("policyId", "This policy is no longer valid. Choose another one or none.");
                // Another invoice may have used up the yearly limit since this draft was saved: show it before issuing.
                var before = invoice.InsurerShare;
                await billing.CalculateAsync(invoice, policy);
                await db.SaveChangesAsync();
                if (invoice.InsurerShare != before)
                {
                    changed = invoice.InsurerShare;
                    return Results.Ok();
                }
                (invoice.Status, invoice.Number, invoice.IssuedAt, invoice.IssuedBy) = (InvoiceStatus.Issued, await Work.NumberAsync(db, time, "INV"), time.UtcNow, http.User.SubjectId());
                await db.SaveChangesAsync();
                await billing.ChargeAsync(invoice, http.User);
                if (invoice.InsurerShare > 0)
                {
                    var claim = new InsuranceClaim { InvoiceId = id, PatientId = invoice.PatientId, PolicyId = policy!.Id, Amount = invoice.InsurerShare, CreatedAt = time.UtcNow, Number = await Work.NumberAsync(db, time, "CLM") };
                    db.InsuranceClaims.Add(claim);
                    db.ClaimEvents.Add(new ClaimEvent { ClaimId = claim.Id, At = time.UtcNow, By = http.User.SubjectId(), Action = "Created", Amount = claim.Amount });
                    await db.SaveChangesAsync();
                }
                return Results.Ok(await Detail(db, time, billing, id));
            });
            return changed is { } share
                ? Say.No("The insurer's share changed", $"Another invoice used part of the yearly limit. The insurer's share is now {Money.Text(share)}. Check the invoice and issue it again.")
                : result;
        });

        // ---------------- Corrections of issued invoices ----------------

        var adjust = app.MapGroup("/api/billing").RequirePermission(Permissions.BillingAdjust);

        adjust.MapPost("/invoices/{id:guid}/credit-note", async (Guid id, CreditNoteRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var amount = check.Amount(body.Amount);
                var reason = check.Text(body.Reason, "reason", "Say why less is charged.", 300, 5);
                if (check.Failed) return check.Result;
                var (invoice, refuse) = await LockedInvoice(db, billing, id);
                if (refuse is not null) return refuse;
                if (await billing.AlreadyAsync(body.RequestId) is { } already) return await Same(db, time, billing, already, LedgerKind.CreditNote, id, -amount, already.Charge);
                var now = await billing.BalanceAsync(id);
                var most = now.Owed + now.PatientPaid;
                if (amount > most)
                    return Say.Field("amount", most == 0 ? "Nothing is left to take off the patient's part." : $"At most {Money.Text(most)}: that is what the patient is still charged on this invoice.");
                await billing.CreditNoteAsync(http.User, invoice!, now, amount, reason, body.RequestId);
                return Results.Ok(await Detail(db, time, billing, id));
            }));

        adjust.MapPost("/invoices/{id:guid}/cancel", async (Guid id, ReasonOnlyRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var reason = check.Text(body.Reason, "reason", "Say why the invoice is cancelled.", 300, 5);
                if (check.Failed) return check.Result;
                var (invoice, refuse) = await LockedInvoice(db, billing, id, voidIsFine: true);
                if (refuse is not null) return refuse;
                if (invoice!.Status == InvoiceStatus.Void) return Results.Ok(await Detail(db, time, billing, id)); // pressed twice
                var now = await billing.BalanceAsync(id);
                if (now.InsurerPaid > 0) return Say.No("The insurer has paid", $"The insurer paid {Money.Text(now.InsurerPaid)} for this invoice. Give that back to the insurer first.");
                await billing.VoidAsync(http.User, invoice, now, reason);
                foreach (var l in await db.InvoiceLines.Where(l => l.InvoiceId == id).ToListAsync()) l.Released = true;
                (invoice.Status, invoice.VoidedAt, invoice.VoidedBy, invoice.VoidReason) = (InvoiceStatus.Void, time.UtcNow, http.User.SubjectId(), reason);
                if (await db.InsuranceClaims.FirstOrDefaultAsync(c => c.InvoiceId == id) is { } claim)
                {
                    claim.Status = ClaimStatus.Cancelled;
                    db.ClaimEvents.Add(new ClaimEvent { ClaimId = claim.Id, At = time.UtcNow, By = http.User.SubjectId(), Action = "Cancelled", Note = reason });
                }
                await EndPlan(db, time, http, id, "The invoice was cancelled.");
                await db.SaveChangesAsync();
                return Results.Ok(await Detail(db, time, billing, id));
            }));

        // ---------------- Money in and out ----------------

        var collect = app.MapGroup("/api/billing").RequirePermission(Permissions.BillingCollect);

        collect.MapPost("/payments", async (PaymentRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var amount = check.Amount(body.Amount);
                check.That(FinanceOptions.Methods.Contains(body.Method), "method", "Choose how the patient paid.");
                var reference = check.Optional(body.Reference, "reference", 60);
                var note = check.Optional(body.Note, "note", 300);
                if (check.Failed) return check.Result;
                if (!await db.Patients.AnyAsync(p => p.Id == body.PatientId)) return Say.Field("patientId", "Choose a patient.");
                await billing.LockAccountAsync(body.PatientId);
                if (await billing.AlreadyAsync(body.RequestId) is { } already)
                    return already.Kind == LedgerKind.Payment && already.Cash == amount && already.PatientId == body.PatientId && already.InvoiceId == body.InvoiceId
                        ? Results.Ok(new { paymentId = already.Id, already.Number }) : RepeatedDifferently();
                var branch = (await Work.BranchAsync(db, null, http.User.SubjectId()))!.Value;
                if (body.InvoiceId is { } invoiceId)
                {
                    var invoice = await db.Invoices.AsNoTracking().FirstOrDefaultAsync(i => i.Id == invoiceId && i.PatientId == body.PatientId);
                    if (invoice is null) return Say.Field("invoiceId", "Choose one of this patient's invoices.");
                    if (invoice.Status != InvoiceStatus.Issued) return Say.No("Cannot take a payment", invoice.Status == InvoiceStatus.Draft ? "Issue the invoice first." : "This invoice was cancelled.");
                    var owed = (await billing.BalanceAsync(invoiceId)).Owed;
                    if (amount > owed)
                        return Say.Field("amount", owed == 0 ? "This invoice is already paid." : $"Only {Money.Text(owed)} is owed. Record anything extra as an advance payment.");
                }
                var e = await billing.PayAsync(http.User, body.PatientId, branch, body.InvoiceId, amount, body.Method!, reference, note, body.RequestId);
                return Results.Created($"/api/billing/payments/{e.Id}", new { paymentId = e.Id, e.Number });
            }));

        collect.MapPost("/invoices/{id:guid}/use-credit", async (Guid id, UseCreditRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var amount = check.Amount(body.Amount);
                if (check.Failed) return check.Result;
                var (invoice, refuse) = await LockedInvoice(db, billing, id);
                if (refuse is not null) return refuse;
                if (await billing.AlreadyAsync(body.RequestId) is { } already) return await Same(db, time, billing, already, LedgerKind.CreditUsed, id, -amount, already.Owed);
                var most = Math.Min((await billing.BalanceAsync(id)).Owed, (await billing.AccountAsync(invoice!.PatientId)).Credit);
                if (amount > most) return Say.Field("amount", most == 0 ? "There is no credit to use, or nothing is owed." : $"At most {Money.Text(most)}.");
                await billing.UseCreditAsync(http.User, invoice, amount, body.RequestId);
                return Results.Ok(await Detail(db, time, billing, id));
            }));

        app.MapPost("/api/billing/refunds", async (RefundRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var amount = check.Amount(body.Amount);
                check.That(FinanceOptions.Methods.Contains(body.Method), "method", "Choose how the money goes back.");
                var reason = check.Text(body.Reason, "reason", "Say why the money goes back.", 300, 5);
                var reference = check.Optional(body.Reference, "reference", 60);
                if (check.Failed) return check.Result;
                await billing.LockAccountAsync(body.PatientId);
                if (await billing.AlreadyAsync(body.RequestId) is { } already)
                    return already.Kind == LedgerKind.Refund && already.Cash == -amount && already.PatientId == body.PatientId && already.RefundOfId == body.PaymentId
                        ? Results.Ok(new { refundId = already.Id, already.Number }) : RepeatedDifferently();
                LedgerEntry? payment = null;
                decimal most;
                if (body.PaymentId is { } paymentId)
                {
                    payment = await db.Ledger.AsNoTracking().FirstOrDefaultAsync(l => l.Id == paymentId && l.PatientId == body.PatientId && l.Cash > 0);
                    if (payment is null) return Say.Field("paymentId", "Choose one of this patient's payments.");
                    most = payment.Cash + await db.Ledger.Where(l => l.RefundOfId == paymentId).SumAsync(l => l.Cash);
                    if (payment.InvoiceId is { } invoiceId)
                    {
                        var now = await billing.BalanceAsync(invoiceId);
                        // After a credit note or cancellation the money is the patient's credit: it goes back from there.
                        most = Math.Min(most, payment.Kind == LedgerKind.InsurerPayment ? now.InsurerPaid : now.PatientPaid);
                        if (most <= 0) return Say.No("Nothing left to refund here", "This payment was already given back, or it became the patient's credit. Pay back the credit instead.");
                    }
                    else most = Math.Min(most, (await billing.AccountAsync(body.PatientId)).Credit);
                }
                else most = (await billing.AccountAsync(body.PatientId)).Credit;
                if (amount > most) return Say.Field("amount", most <= 0 ? "There is nothing to give back." : $"At most {Money.Text(most)} can be given back.");
                var branch = (await Work.BranchAsync(db, null, http.User.SubjectId()))!.Value;
                var e = await billing.RefundAsync(http.User, body.PatientId, branch, payment, amount, body.Method!, reference, reason, body.RequestId);
                if (payment?.Kind == LedgerKind.InsurerPayment && await db.InsuranceClaims.FirstOrDefaultAsync(c => c.InvoiceId == payment.InvoiceId) is { Status: ClaimStatus.Closed } claim)
                {
                    claim.Status = ClaimStatus.Answered;
                    db.ClaimEvents.Add(new ClaimEvent { ClaimId = claim.Id, At = time.UtcNow, By = http.User.SubjectId(), Action = "Payment given back", Amount = amount, Note = reason });
                    await db.SaveChangesAsync();
                }
                return Results.Created($"/api/billing/payments/{e.Id}", new { refundId = e.Id, e.Number });
            })).RequirePermission(Permissions.BillingRefund);

        // One receipt, refund or credit note, as printed.
        g.MapGet("/payments/{id:guid}", async (Guid id, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            var e = await db.Ledger.AsNoTracking().FirstOrDefaultAsync(l => l.Id == id && l.Number != null);
            if (e is null) return Results.NotFound();
            var names = await Clinical.StaffNames(db);
            var p = await db.Patients.AsNoTracking().FirstAsync(x => x.Id == e.PatientId);
            var invoice = e.InvoiceId is { } iid ? await db.Invoices.AsNoTracking().FirstAsync(i => i.Id == iid) : null;
            var refunds = await db.Ledger.AsNoTracking().Where(l => l.RefundOfId == id).OrderBy(l => l.Seq).ToListAsync();
            // The balance as it was right after this entry, so a reprinted receipt says the same as the first.
            var owedThen = e.InvoiceId is null ? (decimal?)null : await db.Ledger.Where(l => l.InvoiceId == e.InvoiceId && l.Seq <= e.Seq).SumAsync(l => l.Owed);
            var creditThen = await db.Ledger.Where(l => l.PatientId == e.PatientId && l.Seq <= e.Seq).SumAsync(l => l.Credit);
            return Results.Ok(new
            {
                entry = EntryDto(e, names, invoice?.Number, time), patient = new { p.Id, p.Code, p.FullName },
                invoice = invoice is null ? null : new { invoice.Id, invoice.Number, invoice.Total }, owedThen, creditThen,
                branch = (await Work.BranchNamesAsync(db))[e.BranchId],
                refundOf = e.RefundOfId is { } rid ? await db.Ledger.Where(l => l.Id == rid).Select(l => l.Number).FirstAsync() : null,
                refunds = refunds.Select(r => new { r.Id, r.Number, amount = -r.Cash, on = time.Date(r.At) }),
            });
        });

        // The day's money by method and person: what should be in the drawer.
        g.MapGet("/day", async (string? date, Guid? branchId, ClinicDbContext db, ClinicTime time) =>
        {
            var day = time.Today;
            if (date is not null && !Validation.TryDate(date, out day)) return Say.Field("date", "Use yyyy-MM-dd.");
            var (start, end) = time.DayRange(day);
            var rows = await db.Ledger.AsNoTracking().Where(l => l.Cash != 0 && l.At >= start && l.At < end && (branchId == null || l.BranchId == branchId)).OrderByDescending(l => l.Seq).ToListAsync();
            var names = await Clinical.StaffNames(db);
            var patients = await PatientNames(db, rows.Select(r => r.PatientId));
            var numbers = await InvoiceNumbers(db, rows.Select(r => r.InvoiceId));
            return Results.Ok(new
            {
                date = day.ToString("yyyy-MM-dd"), total = rows.Sum(r => r.Cash),
                methods = rows.GroupBy(r => r.Method!).Select(m => new { method = m.Key, taken = m.Where(r => r.Cash > 0).Sum(r => r.Cash), givenBack = -m.Where(r => r.Cash < 0).Sum(r => r.Cash), net = m.Sum(r => r.Cash) }).OrderBy(m => m.method),
                entries = rows.Select(r => new { entry = EntryDto(r, names, numbers.GetValueOrDefault(r.InvoiceId ?? default), time), patient = patients[r.PatientId] }),
            });
        });

        // ---------------- Payment plans ----------------

        collect.MapPost("/invoices/{id:guid}/plan", async (Guid id, PaymentPlanRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var parts = body.Installments ?? [];
                var check = new Check();
                check.That(parts.Length is >= 2 and <= FinanceOptions.MaxInstallments, "installments", $"Use 2 to {FinanceOptions.MaxInstallments} installments.");
                var dates = parts.Select((p, n) => check.Date(p.DueOn, "installments", $"Installment {n + 1} needs a date.")).ToArray();
                check.That(parts.All(p => p.Amount is { } a && Money.IsAmount(a)), "installments", "Every installment needs an amount above zero.")
                    .That(dates.Zip(dates.Skip(1)).All(x => x.First < x.Second), "installments", "Each date must be after the one before it.")
                    .That(dates.Length == 0 || dates[0] >= time.Today, "installments", "The first date cannot be in the past.");
                if (check.Failed) return check.Result;
                var (invoice, refuse) = await LockedInvoice(db, billing, id);
                if (refuse is not null) return refuse;
                var owed = (await billing.BalanceAsync(id)).Owed;
                if (owed == 0) return Say.No("Nothing is owed", "This invoice is already paid.");
                if (parts.Sum(p => p.Amount!.Value) is var sum && sum != owed) return Say.Field("installments", $"The installments add up to {Money.Text(sum)}, but {Money.Text(owed)} is owed.");
                await EndPlan(db, time, http, id, "Replaced by a new plan.");
                await db.SaveChangesAsync();
                var plan = new PaymentPlan { InvoiceId = id, PatientId = invoice!.PatientId, Amount = owed, CreatedBy = http.User.SubjectId(), CreatedAt = time.UtcNow };
                plan.Installments = [.. parts.Select((p, n) => new Installment { PlanId = plan.Id, Number = n + 1, DueOn = dates[n], Amount = p.Amount!.Value })];
                db.PaymentPlans.Add(plan);
                AuditLog.Add(db, http.User, "PaymentPlanAgreed", "Invoice", id, $"{parts.Length} installments");
                await db.SaveChangesAsync();
                return Results.Ok(await Detail(db, time, billing, id));
            }));

        collect.MapPost("/invoices/{id:guid}/plan/end", async (Guid id, ReasonOnlyRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var reason = check.Text(body.Reason, "reason", "Say why the plan ends.", 300, 3);
                if (check.Failed) return check.Result;
                var (_, refuse) = await LockedInvoice(db, billing, id);
                if (refuse is not null) return refuse;
                if (!await EndPlan(db, time, http, id, reason)) return Say.No("No payment plan", "This invoice has no payment plan now.");
                await db.SaveChangesAsync();
                return Results.Ok(await Detail(db, time, billing, id));
            }));

        // Installments that are late or due in the next week, with the number to call.
        g.MapGet("/installments", async (ClinicDbContext db, ClinicTime time, Billing billing) => Results.Ok(await DueInstallments(db, time, billing, time.Today.AddDays(7))));

        return app;
    }

    public sealed record DueInstallment(Guid InvoiceId, string? InvoiceNumber, Guid PatientId, string PatientName, string PatientCode, string Phone, int Number, int Of, string DueOn, decimal Left, bool Overdue);

    public static async Task<List<DueInstallment>> DueInstallments(ClinicDbContext db, ClinicTime time, Billing billing, DateOnly until)
    {
        var plans = await db.PaymentPlans.AsNoTracking().Include(p => p.Installments).Where(p => p.EndedAt == null && p.Installments.Any(i => i.DueOn <= until)).ToListAsync();
        var balances = await billing.BalancesAsync([.. plans.Select(p => p.InvoiceId)]);
        var ids = plans.Select(p => p.PatientId).ToList();
        var patients = await db.Patients.AsNoTracking().Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id);
        var numbers = await InvoiceNumbers(db, plans.Select(p => (Guid?)p.InvoiceId));
        return [.. plans.SelectMany(p => Billing.States(p, balances.GetValueOrDefault(p.InvoiceId)?.Owed ?? 0, time.Today).Where(s => s.Left > 0 && s.DueOn <= until)
            .Select(s => new DueInstallment(p.InvoiceId, numbers.GetValueOrDefault(p.InvoiceId), p.PatientId, patients[p.PatientId].FullName, patients[p.PatientId].Code, patients[p.PatientId].Phone,
                s.Number, p.Installments.Count, s.DueOn.ToString("yyyy-MM-dd"), s.Left, s.State == "Overdue"))).OrderBy(s => s.DueOn)];
    }

    // ---------------- Shared pieces ----------------

    private static IResult RepeatedDifferently() => Say.No("Already recorded", "This was already sent with other details. Reload the account to see what was recorded.");

    private static async Task<IResult> Same(ClinicDbContext db, ClinicTime time, Billing billing, LedgerEntry already, string kind, Guid invoiceId, decimal amount, decimal recorded) =>
        already.Kind == kind && already.InvoiceId == invoiceId && recorded == amount ? Results.Ok(await Detail(db, time, billing, invoiceId)) : RepeatedDifferently();

    /// <summary>Locks the patient's account first, then reads the invoice, so its state is current.</summary>
    private static async Task<(Invoice? Invoice, IResult? Refuse)> LockedInvoice(ClinicDbContext db, Billing billing, Guid id, bool voidIsFine = false)
    {
        var patient = await db.Invoices.Where(i => i.Id == id).Select(i => (Guid?)i.PatientId).FirstOrDefaultAsync();
        if (patient is null) return (null, Results.NotFound());
        await billing.LockAccountAsync(patient.Value);
        var invoice = await db.Invoices.FirstAsync(i => i.Id == id);
        return invoice.Status switch
        {
            InvoiceStatus.Draft => (null, Say.No("Not issued yet", "Issue the invoice first.")),
            InvoiceStatus.Void when !voidIsFine => (null, Say.No("Cancelled", "This invoice was cancelled.")),
            _ => (invoice, null),
        };
    }

    private static async Task<bool> EndPlan(ClinicDbContext db, ClinicTime time, HttpContext http, Guid invoiceId, string reason)
    {
        if (await db.PaymentPlans.FirstOrDefaultAsync(p => p.InvoiceId == invoiceId && p.EndedAt == null) is not { } plan) return false;
        (plan.EndedAt, plan.EndedBy, plan.EndedReason) = (time.UtcNow, http.User.SubjectId(), reason);
        AuditLog.Add(db, http.User, "PaymentPlanEnded", "Invoice", invoiceId);
        return true;
    }

    public static async Task<Dictionary<Guid, object>> PatientNames(ClinicDbContext db, IEnumerable<Guid> ids)
    {
        var wanted = ids.Distinct().ToList();
        return await db.Patients.AsNoTracking().Where(p => wanted.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => (object)new { p.Id, p.Code, p.FullName });
    }

    public static async Task<Dictionary<Guid, string?>> InvoiceNumbers(ClinicDbContext db, IEnumerable<Guid?> ids)
    {
        var wanted = ids.OfType<Guid>().Distinct().ToList();
        return await db.Invoices.AsNoTracking().Where(i => wanted.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Number);
    }

    public static object PolicyDto(InsurancePolicy p, DateOnly today, decimal usedThisYear) => new
    {
        p.Id, p.CompanyId, company = p.Company.Name, p.MemberNumber, p.CoverPercent, p.YearlyLimit, validTo = p.ValidTo?.ToString("yyyy-MM-dd"), p.Active, p.Version,
        valid = p.ValidOn(today), limitLeft = p.YearlyLimit is { } limit ? Math.Max(0, limit - usedThisYear) : (decimal?)null,
    };

    private static object Row(Invoice i, InvoiceBalance? b, ClinicTime time, Patient p) => new
    {
        i.Id, i.Number, status = State(i, b), date = time.Date(i.IssuedAt ?? i.CreatedAt), patient = new { p.Id, p.Code, p.FullName },
        summary = string.Join(", ", i.Lines.OrderBy(l => l.SortOrder).Select(l => l.Description).Distinct().Take(3)) + (i.Lines.Select(l => l.Description).Distinct().Count() > 3 ? "…" : ""),
        i.Total, owed = b?.Owed ?? 0, insurerOwed = b?.InsurerOwed ?? 0,
    };

    /// <summary>What a person wants to know about an invoice, in one word.</summary>
    private static string State(Invoice i, InvoiceBalance? b) =>
        i.Status != InvoiceStatus.Issued ? i.Status.ToString() : b is null || b.Owed == 0 ? b?.InsurerOwed > 0 ? "WithInsurer" : "Paid" : b.PatientPaid > 0 ? "PartlyPaid" : "Unpaid";

    public static object EntryDto(LedgerEntry e, Dictionary<Guid, string> names, string? invoiceNumber, ClinicTime time) => new
    {
        e.Id, e.Kind, e.Number, e.At, date = time.Date(e.At), time = time.Time(e.At), by = names.GetValueOrDefault(e.By), e.InvoiceId, invoiceNumber,
        e.Charge, e.Owed, e.InsurerOwed, e.Cash, e.Credit, e.Method, e.Reference, e.Reason, e.RefundOfId,
    };

    private static IEnumerable<object> Entries(List<LedgerEntry> list, Dictionary<Guid, string> names, Dictionary<Guid, string?> numbers, ClinicTime time)
    {
        var given = list.Where(l => l.RefundOfId is not null).GroupBy(l => l.RefundOfId!.Value).ToDictionary(x => x.Key, x => -x.Sum(l => l.Cash));
        return list.Select(l => new { entry = EntryDto(l, names, l.InvoiceId is { } id ? numbers.GetValueOrDefault(id) : null, time), refunded = given.GetValueOrDefault(l.Id) });
    }

    public static async Task<object?> Detail(ClinicDbContext db, ClinicTime time, Billing billing, Guid id)
    {
        var i = await db.Invoices.AsNoTracking().Include(x => x.Patient).Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id);
        if (i is null) return null;
        var names = await Clinical.StaffNames(db);
        var doctors = await db.Doctors.AsNoTracking().Select(d => new { d.Id, d.User.FullName }).ToDictionaryAsync(d => d.Id, d => d.FullName);
        var b = await billing.BalanceAsync(id);
        var entries = await db.Ledger.AsNoTracking().Where(l => l.InvoiceId == id).OrderByDescending(l => l.Seq).ToListAsync();
        var policy = i.PolicyId is { } pid ? await db.InsurancePolicies.AsNoTracking().Include(p => p.Company).FirstAsync(p => p.Id == pid) : null;
        var plan = await db.PaymentPlans.AsNoTracking().Include(p => p.Installments).FirstOrDefaultAsync(p => p.InvoiceId == id && p.EndedAt == null);
        var claim = await db.InsuranceClaims.AsNoTracking().FirstOrDefaultAsync(c => c.InvoiceId == id);
        return new
        {
            i.Id, i.Number, status = State(i, b), i.Version, date = time.Date(i.IssuedAt ?? i.CreatedAt), i.Note,
            patient = new { i.Patient.Id, i.Patient.Code, i.Patient.FullName }, branch = (await Work.BranchNamesAsync(db))[i.BranchId],
            createdBy = names.GetValueOrDefault(i.CreatedBy), issuedBy = i.IssuedBy is { } by ? names.GetValueOrDefault(by) : null,
            policy = policy is null ? null : PolicyDto(policy, time.Today, policy.YearlyLimit is null ? 0 : await billing.ClaimedThisYearAsync(policy.Id)),
            lines = i.Lines.OrderBy(l => l.SortOrder).Select(l => new
            {
                l.Id, l.Description, l.Tooth, l.Quantity, l.UnitPrice, l.Discount, l.Total, l.Covered, l.InsurerShare, l.DoctorId,
                doctor = l.DoctorId is { } d ? doctors.GetValueOrDefault(d) : null, l.PriceItemId, l.StepId,
            }),
            i.Total, i.InsurerShare, i.PatientShare, balance = b, credit = (await billing.AccountAsync(i.PatientId)).Credit,
            entries = Entries(entries, names, new() { [id] = i.Number }, time),
            plan = plan is null ? null : new { plan.Id, plan.Amount, agreedOn = time.Date(plan.CreatedAt), installments = Billing.States(plan, b.Owed, time.Today) },
            claim = claim is null ? null : new { claim.Id, claim.Number, status = claim.Status.ToString() },
            cancelled = i.VoidedAt is { } at ? new { on = time.Date(at), by = names.GetValueOrDefault(i.VoidedBy!.Value), reason = i.VoidReason } : null,
        };
    }
}
