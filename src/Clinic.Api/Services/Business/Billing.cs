using System.Security.Claims;
using Clinic.Api.Auth;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services.Business;

/// <summary>Where one invoice stands, summed from its ledger entries.</summary>
public sealed record InvoiceBalance(decimal Charged, decimal Owed, decimal InsurerOwed, decimal PatientPaid, decimal InsurerPaid)
{
    public static readonly InvoiceBalance None = new(0, 0, 0, 0, 0);
}

public sealed record AccountBalance(decimal Owed, decimal InsurerOwed, decimal Credit);

/// <summary>Finished work that is not on any invoice yet.</summary>
public sealed record UnbilledWork(Guid StepId, Guid PatientId, string Procedure, int? Tooth, DateOnly DoneOn, Guid DoctorId, string DoctorName, Guid BranchId, Guid? PriceItemId, decimal? Price);

/// <summary>
/// The only place that writes the ledger. Every method runs inside a transaction that first locks the patient's account, so
/// the amounts it checks cannot change under it; the database triggers check the same rules again.
/// </summary>
public sealed class Billing(ClinicDbContext db, ClinicTime time)
{
    /// <summary>Entries of one patient wait for each other (the same key as the database trigger).</summary>
    public Task LockAccountAsync(Guid patientId) =>
        Work.LockAsync(db, "account:" + patientId);

    // ---------------- Balances ----------------

    public async Task<InvoiceBalance> BalanceAsync(Guid invoiceId) => (await BalancesAsync([invoiceId])).GetValueOrDefault(invoiceId) ?? InvoiceBalance.None;

    public async Task<Dictionary<Guid, InvoiceBalance>> BalancesAsync(IReadOnlyCollection<Guid> invoiceIds) =>
        await db.Ledger.AsNoTracking().Where(l => l.InvoiceId != null && invoiceIds.Contains(l.InvoiceId.Value)).GroupBy(l => l.InvoiceId!.Value)
            .Select(g => new
            {
                g.Key, Charged = g.Sum(l => l.Charge), Owed = g.Sum(l => l.Owed), InsurerOwed = g.Sum(l => l.InsurerOwed),
                // Money from the insurer is the only entry with both cash and an insurer amount.
                PatientPaid = g.Sum(l => l.Cash != 0 && l.InsurerOwed != 0 ? 0 : l.Cash - l.Credit),
                InsurerPaid = g.Sum(l => l.Cash != 0 && l.InsurerOwed != 0 ? l.Cash : 0),
            })
            .ToDictionaryAsync(x => x.Key, x => new InvoiceBalance(x.Charged, x.Owed, x.InsurerOwed, x.PatientPaid, x.InsurerPaid));

    public async Task<AccountBalance> AccountAsync(Guid patientId) =>
        await db.Ledger.AsNoTracking().Where(l => l.PatientId == patientId).GroupBy(l => l.PatientId)
            .Select(g => new AccountBalance(g.Sum(l => l.Owed), g.Sum(l => l.InsurerOwed), g.Sum(l => l.Credit))).FirstOrDefaultAsync() ?? new(0, 0, 0);

    // ---------------- Finished work ----------------

    /// <summary>
    /// Treatment steps completed in signed visits that are on no live invoice and were not marked "no charge". Work finished
    /// before the clinic started billing here is left out.
    /// </summary>
    public async Task<List<UnbilledWork>> UnbilledAsync(Guid? patientId = null, IReadOnlyCollection<Guid>? steps = null)
    {
        var from = time.DayRange(await db.BusinessSettings.Select(s => s.BillingFrom).FirstOrDefaultAsync()).Start;
        var signed = db.Visits.AsNoTracking().Where(v => v.Status == VisitStatus.Signed && v.SignedAt >= from && (patientId == null || v.PatientId == patientId));
        // Completed in the visit itself, or planned earlier and completed in a later visit.
        var same = db.TreatmentSteps.AsNoTracking().Where(s => s.Status == TreatmentStatus.Completed)
            .Join(signed, s => s.VisitId, v => v.Id, (s, v) => new { s.Id, s.PatientId, s.Procedure, s.Tooth, v.SignedAt, v.DoctorId, v.AppointmentId });
        var later = db.TreatmentCompletions.AsNoTracking().Join(signed, c => c.VisitId, v => v.Id, (c, v) => new { c.StepId, v.SignedAt, v.DoctorId, v.AppointmentId })
            .Join(db.TreatmentSteps, x => x.StepId, s => s.Id, (x, s) => new { s.Id, s.PatientId, s.Procedure, s.Tooth, x.SignedAt, x.DoctorId, x.AppointmentId });
        var open = same.Concat(later)
            .Where(x => !db.InvoiceLines.Any(l => l.StepId == x.Id && !l.Released) && !db.NoCharges.Any(n => n.StepId == x.Id));
        if (steps is not null) open = open.Where(x => steps.Contains(x.Id));
        var rows = await open.Join(db.Doctors, x => x.DoctorId, d => d.Id, (x, d) => new { x, doctor = d.User.FullName })
            .Join(db.Appointments, y => y.x.AppointmentId, a => a.Id, (y, a) => new { y.x, y.doctor, a.BranchId })
            .OrderByDescending(z => z.x.SignedAt).Take(500).ToListAsync();
        var prices = await PricesByNameAsync();
        return [.. rows.Select(r =>
        {
            var price = prices.GetValueOrDefault(r.x.Procedure.Trim().ToLowerInvariant());
            return new UnbilledWork(r.x.Id, r.x.PatientId, r.x.Procedure, r.x.Tooth, time.LocalDate(r.x.SignedAt!.Value), r.x.DoctorId, r.doctor, r.BranchId, price?.Id, price?.Price);
        })];
    }

    public async Task<Dictionary<string, PriceItem>> PricesByNameAsync() =>
        (await db.Prices.AsNoTracking().Where(p => p.Active).ToListAsync()).ToDictionary(p => p.Name.ToLowerInvariant());

    // ---------------- Invoices ----------------

    /// <summary>
    /// Works out line totals and the insurer's share: the policy's percentage of each covered line, up to what is left of
    /// the yearly limit. The insurer decides in the end; this is what will be claimed.
    /// </summary>
    public async Task CalculateAsync(Invoice invoice, InsurancePolicy? policy)
    {
        var left = policy?.YearlyLimit is { } limit ? Math.Max(0, limit - await ClaimedThisYearAsync(policy.Id)) : decimal.MaxValue;
        foreach (var l in invoice.Lines.OrderBy(l => l.SortOrder))
        {
            l.Total = Money.Round(l.Quantity * l.UnitPrice - l.Discount);
            l.InsurerShare = policy is null || !l.Covered ? 0 : Math.Min(left, Money.Round(l.Total * policy.CoverPercent / 100));
            left -= l.InsurerShare;
        }
        invoice.Total = invoice.Lines.Sum(l => l.Total);
        invoice.InsurerShare = invoice.Lines.Sum(l => l.InsurerShare);
    }

    /// <summary>What was claimed on this policy this year and not turned down.</summary>
    public async Task<decimal> ClaimedThisYearAsync(Guid policyId)
    {
        var start = time.DayRange(new DateOnly(time.Today.Year, 1, 1)).Start;
        return await db.Ledger.Where(l => l.InvoiceId != null && db.Invoices.Any(i => i.Id == l.InvoiceId && i.PolicyId == policyId && i.Status == InvoiceStatus.Issued && i.IssuedAt >= start)
                && (l.Kind == LedgerKind.Invoice || l.Kind == LedgerKind.InsurerToPatient || l.Kind == LedgerKind.InsurerWriteOff))
            .SumAsync(l => l.InsurerOwed);
    }

    private LedgerEntry Entry(string kind, ClaimsPrincipal user, Guid patientId, Guid branchId, Guid? invoiceId, Guid? requestId = null) =>
        new() { Kind = kind, PatientId = patientId, InvoiceId = invoiceId, BranchId = branchId, At = time.UtcNow, By = user.SubjectId(), RequestId = requestId };

    private async Task<LedgerEntry> PostAsync(LedgerEntry e, ClaimsPrincipal user, string action, string? detail = null)
    {
        db.Ledger.Add(e);
        AuditLog.Add(db, user, action, "LedgerEntry", e.Id, detail ?? e.Number);
        await db.SaveChangesAsync();
        return e;
    }

    /// <summary>Records an issued invoice: from now on the patient (and the insurer) owe it.</summary>
    public Task<LedgerEntry> ChargeAsync(Invoice i, ClaimsPrincipal user)
    {
        var e = Entry(LedgerKind.Invoice, user, i.PatientId, i.BranchId, i.Id);
        (e.Charge, e.Owed, e.InsurerOwed) = (i.Total, i.PatientShare, i.InsurerShare);
        return PostAsync(e, user, "InvoiceIssued", i.Number);
    }

    /// <summary>The same action sent twice (double click, retry after a lost answer) finds its first entry here.</summary>
    public Task<LedgerEntry?> AlreadyAsync(Guid? requestId) =>
        requestId is null ? Task.FromResult<LedgerEntry?>(null) : db.Ledger.AsNoTracking().FirstOrDefaultAsync(l => l.RequestId == requestId);

    /// <summary>Money from the patient: for an invoice, or kept as credit when no invoice is given.</summary>
    public async Task<LedgerEntry> PayAsync(ClaimsPrincipal user, Guid patientId, Guid branchId, Guid? invoiceId, decimal amount, string method, string? reference, string? note, Guid? requestId)
    {
        var e = Entry(LedgerKind.Payment, user, patientId, branchId, invoiceId, requestId);
        (e.Cash, e.Method, e.Reference, e.Reason, e.Number) = (amount, method, reference, note, await Work.NumberAsync(db, time, "RCP"));
        if (invoiceId is null) e.Credit = amount; else e.Owed = -amount;
        return await PostAsync(e, user, invoiceId is null ? "AdvancePaymentTaken" : "PaymentTaken");
    }

    public Task<LedgerEntry> UseCreditAsync(ClaimsPrincipal user, Invoice i, decimal amount, Guid? requestId)
    {
        var e = Entry(LedgerKind.CreditUsed, user, i.PatientId, i.BranchId, i.Id, requestId);
        (e.Owed, e.Credit) = (-amount, -amount);
        return PostAsync(e, user, "CreditUsed", i.Number);
    }

    /// <summary>
    /// Money back. With <paramref name="payment"/>: that payment is (partly) undone, so its invoice is owed again. Without:
    /// the patient's credit is paid out.
    /// </summary>
    public async Task<LedgerEntry> RefundAsync(ClaimsPrincipal user, Guid patientId, Guid branchId, LedgerEntry? payment, decimal amount, string method, string? reference, string reason, Guid? requestId)
    {
        var e = Entry(LedgerKind.Refund, user, patientId, branchId, payment?.InvoiceId, requestId);
        (e.Cash, e.Method, e.Reference, e.Reason, e.RefundOfId, e.Number) = (-amount, method, reference, reason, payment?.Id, await Work.NumberAsync(db, time, "REF"));
        if (payment?.InvoiceId is null) e.Credit = -amount;
        else if (payment.Kind == LedgerKind.InsurerPayment) e.InsurerOwed = amount;
        else e.Owed = amount;
        return await PostAsync(e, user, "Refunded");
    }

    /// <summary>Charges less on an issued invoice. What the patient has already paid above the new amount becomes credit.</summary>
    public async Task<LedgerEntry> CreditNoteAsync(ClaimsPrincipal user, Invoice i, InvoiceBalance now, decimal amount, string reason, Guid? requestId)
    {
        var e = Entry(LedgerKind.CreditNote, user, i.PatientId, i.BranchId, i.Id, requestId);
        var fromOwed = Math.Min(amount, now.Owed);
        (e.Charge, e.Owed, e.Credit, e.Reason, e.Number) = (-amount, -fromOwed, amount - fromOwed, reason, await Work.NumberAsync(db, time, "CRN"));
        return await PostAsync(e, user, "CreditNoteIssued");
    }

    /// <summary>Takes back everything the invoice still says: nobody owes it, and the patient's money becomes credit.</summary>
    public Task<LedgerEntry> VoidAsync(ClaimsPrincipal user, Invoice i, InvoiceBalance now, string reason)
    {
        var e = Entry(LedgerKind.Void, user, i.PatientId, i.BranchId, i.Id);
        (e.Owed, e.InsurerOwed, e.Credit, e.Reason) = (-now.Owed, -now.InsurerOwed, now.PatientPaid, reason);
        e.Charge = e.Owed + e.InsurerOwed - e.Credit;
        return PostAsync(e, user, "InvoiceCancelled", i.Number);
    }

    public async Task<LedgerEntry> InsurerPaysAsync(ClaimsPrincipal user, InsuranceClaim c, Guid branchId, decimal amount, string method, string? reference, Guid? requestId)
    {
        var e = Entry(LedgerKind.InsurerPayment, user, c.PatientId, branchId, c.InvoiceId, requestId);
        (e.Cash, e.InsurerOwed, e.Method, e.Reference, e.Number) = (amount, -amount, method, reference, await Work.NumberAsync(db, time, "RCP"));
        return await PostAsync(e, user, "InsurerPaymentTaken");
    }

    /// <summary>What the insurer will not pay: asked from the patient, or given up.</summary>
    public Task<LedgerEntry> InsurerShortfallAsync(ClaimsPrincipal user, InsuranceClaim c, Guid branchId, decimal amount, bool patientPays, string reason, Guid? requestId)
    {
        var e = Entry(patientPays ? LedgerKind.InsurerToPatient : LedgerKind.InsurerWriteOff, user, c.PatientId, branchId, c.InvoiceId, requestId);
        (e.InsurerOwed, e.Reason) = (-amount, reason);
        if (patientPays) e.Owed = amount; else e.Charge = -amount;
        return PostAsync(e, user, patientPays ? "InsurerShareToPatient" : "InsurerShareWrittenOff", c.Number);
    }

    // ---------------- Payment plans ----------------

    public sealed record InstallmentState(Guid Id, int Number, DateOnly DueOn, decimal Amount, decimal Left, string State);

    /// <summary>Money fills the installments in order. What was paid is never stored twice: it follows from what is still owed.</summary>
    public static List<InstallmentState> States(PaymentPlan plan, decimal owed, DateOnly today)
    {
        var covered = Math.Max(0, plan.Amount - owed);
        var list = new List<InstallmentState>();
        foreach (var i in plan.Installments.OrderBy(i => i.Number))
        {
            var part = Math.Min(covered, i.Amount);
            covered -= part;
            var left = i.Amount - part;
            list.Add(new(i.Id, i.Number, i.DueOn, i.Amount, left, left == 0 ? "Paid" : i.DueOn < today ? "Overdue" : part > 0 ? "PartlyPaid" : "Due"));
        }
        return list;
    }

    // ---------------- Commission ----------------

    /// <summary>
    /// Money received in a period for each doctor's own work: every payment is shared over the invoice's lines by their
    /// price. Refunds and cancelled invoices count negatively in the month they happen.
    /// </summary>
    public async Task<Dictionary<Guid, decimal>> ReceivedByDoctorAsync(DateTimeOffset from, DateTimeOffset to, Guid? branchId = null) =>
        (await ReceivedAsync(from, to, branchId)).GroupBy(r => r.DoctorId).ToDictionary(g => g.Key, g => g.Sum(r => r.Amount));

    public sealed record Received(Guid DoctorId, Guid InvoiceId, decimal Amount);

    /// <summary>The same, invoice by invoice, so every commission can be explained.</summary>
    public async Task<List<Received>> ReceivedAsync(DateTimeOffset from, DateTimeOffset to, Guid? branchId = null)
    {
        var received = await db.Ledger.AsNoTracking()
            .Where(l => l.InvoiceId != null && l.At >= from && l.At < to && l.Cash != l.Credit && (branchId == null || l.BranchId == branchId))
            .GroupBy(l => l.InvoiceId!.Value).Select(g => new { g.Key, Amount = g.Sum(l => l.Cash - l.Credit) }).ToListAsync();
        var ids = received.Select(r => r.Key).ToList();
        var shares = (await db.InvoiceLines.AsNoTracking().Where(l => ids.Contains(l.InvoiceId)).Select(l => new { l.InvoiceId, l.DoctorId, l.Total }).ToListAsync()).ToLookup(l => l.InvoiceId);
        var result = new List<Received>();
        foreach (var r in received)
        {
            var total = shares[r.Key].Sum(l => l.Total);
            if (total == 0) continue;
            foreach (var g in shares[r.Key].Where(l => l.DoctorId != null).GroupBy(l => l.DoctorId!.Value))
                result.Add(new(g.Key, r.Key, Money.Round(r.Amount * g.Sum(l => l.Total) / total)));
        }
        return result;
    }
}
