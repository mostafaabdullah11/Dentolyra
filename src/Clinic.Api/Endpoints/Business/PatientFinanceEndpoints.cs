using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

/// <summary>What money looks like from the patient's side: an estimate next to a treatment plan, and their own bills in the portal.</summary>
public static class PatientFinanceEndpoints
{
    public static IEndpointRouteBuilder MapPatientFinanceEndpoints(this IEndpointRouteBuilder app)
    {
        // Cost of each option of a treatment plan at today's prices. Information for the conversation with the patient: it
        // never ranks, recommends or changes an option.
        app.MapGet("/api/doctor/plans/{id:guid}/estimate", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            var plan = await db.TreatmentPlans.AsNoTracking().Include(p => p.Options).ThenInclude(o => o.Items).AsSplitQuery().FirstOrDefaultAsync(p => p.Id == id);
            if (plan is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, plan.PatientId, time.UtcNow)) return Results.Forbid();
            var prices = await billing.PricesByNameAsync();
            var policies = (await db.InsurancePolicies.AsNoTracking().Include(p => p.Company).Where(p => p.PatientId == plan.PatientId && p.Active).ToListAsync()).Where(p => p.ValidOn(time.Today)).ToList();
            var policy = policies.Count == 1 ? policies[0] : null; // with several, only Reception can say which one pays
            var limitLeft = policy?.YearlyLimit is { } limit ? Math.Max(0, limit - await billing.ClaimedThisYearAsync(policy.Id)) : (decimal?)null;
            return Results.Ok(new
            {
                insurer = policy is null ? null : new { company = policy.Company.Name, policy.CoverPercent, limitLeft }, severalPolicies = policies.Count > 1,
                options = plan.Options.OrderBy(o => o.SortOrder).Select(o =>
                {
                    var items = o.Items.Select(i => prices.GetValueOrDefault(i.Procedure.Trim().ToLowerInvariant())?.Price).ToList();
                    var total = items.Sum(p => p ?? 0);
                    var insurer = policy is null ? 0 : Math.Min(limitLeft ?? decimal.MaxValue, items.Sum(p => Money.Round((p ?? 0) * policy.CoverPercent / 100)));
                    return new
                    {
                        optionId = o.Id, total, insurer, patient = total - insurer,
                        unpriced = o.Items.Where(i => !prices.ContainsKey(i.Procedure.Trim().ToLowerInvariant())).Select(i => i.Procedure).Distinct(),
                    };
                }),
            });
        }).RequireAuthorization(Policies.DoctorOnly);

        // The patient's own account: issued invoices, what is still owed, the payment plan and receipts. Never a draft.
        app.MapGet("/api/portal/bills", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            if (!await PortalEndpoints.IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            var invoices = await db.Invoices.AsNoTracking().Include(i => i.Lines).Where(i => i.PatientId == patientId && i.Status != InvoiceStatus.Draft).OrderByDescending(i => i.IssuedAt).ToListAsync();
            var ids = invoices.Select(i => i.Id).ToList();
            var balances = await billing.BalancesAsync(ids);
            var account = await billing.AccountAsync(patientId);
            var plans = await db.PaymentPlans.AsNoTracking().Include(p => p.Installments).Where(p => p.EndedAt == null && ids.Contains(p.InvoiceId)).ToListAsync();
            var payments = await db.Ledger.AsNoTracking().Where(l => l.PatientId == patientId && (l.Kind == LedgerKind.Payment || l.Kind == LedgerKind.Refund) && l.InsurerOwed == 0).OrderByDescending(l => l.Seq).ToListAsync();
            return Results.Ok(new
            {
                account.Owed, account.Credit,
                invoices = invoices.Select(i =>
                {
                    var b = balances.GetValueOrDefault(i.Id) ?? InvoiceBalance.None;
                    var plan = plans.FirstOrDefault(p => p.InvoiceId == i.Id);
                    return new
                    {
                        i.Id, i.Number, date = time.Date(i.IssuedAt!.Value), cancelled = i.Status == InvoiceStatus.Void, i.Total, charged = b.Charged, insurerOwed = b.InsurerOwed, insurerPaid = b.InsurerPaid, paid = b.PatientPaid, b.Owed,
                        lines = i.Lines.OrderBy(l => l.SortOrder).Select(l => new { l.Description, l.Tooth, l.Quantity, l.Total }),
                        installments = plan is null ? null : Billing.States(plan, b.Owed, time.Today),
                    };
                }),
                payments = payments.Select(p => new { p.Id, p.Number, date = time.Date(p.At), amount = p.Cash, p.Method }),
            });
        }).RequireAuthorization(Policies.PatientOnly);

        return app;
    }
}
