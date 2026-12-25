using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

public sealed record CompanyRequest(string? Name, string? Phone, string? Email, int PaymentDays, bool Active, uint Version);
public sealed record PolicyRequest(Guid PatientId, Guid CompanyId, string? MemberNumber, decimal CoverPercent, decimal? YearlyLimit, string? ValidTo, bool Active, uint Version);
public sealed record ClaimSentRequest(string? On, string? Reference, uint Version);
public sealed record ClaimAnswerRequest(string? On, decimal? Approved, string? Reference, string? Note, uint Version);
public sealed record ClaimPaymentRequest(decimal? Amount, string? Method, string? Reference, Guid? RequestId);
public sealed record ClaimShortfallRequest(decimal? Amount, string? To, string? Reason, Guid? RequestId);

/// <summary>
/// Insurance companies, patients' policies and claim tracking. The clinic sends claims by its own means (paper, email or
/// the company's website) and records here what happened; nothing is sent electronically by this system.
/// </summary>
public static class InsuranceEndpoints
{
    public static IEndpointRouteBuilder MapInsuranceEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/insurance").RequirePermission(Permissions.InsuranceClaims, Permissions.InsuranceManage);

        g.MapGet("/companies", async (ClinicDbContext db) =>
        {
            var companies = await db.InsuranceCompanies.AsNoTracking().OrderByDescending(c => c.Active).ThenBy(c => c.Name).ToListAsync();
            var policies = await db.InsurancePolicies.Where(p => p.Active).GroupBy(p => p.CompanyId).Select(x => new { x.Key, N = x.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
            var owed = await db.Ledger.Where(l => l.InvoiceId != null).Join(db.InsuranceClaims, l => l.InvoiceId, c => c.InvoiceId, (l, c) => new { c.Policy.CompanyId, l.InsurerOwed })
                .GroupBy(x => x.CompanyId).Select(x => new { x.Key, Owed = x.Sum(y => y.InsurerOwed) }).ToDictionaryAsync(x => x.Key, x => x.Owed);
            return Results.Ok(companies.Select(c => new { c.Id, c.Name, c.Phone, c.Email, c.PaymentDays, c.Active, c.Version, patients = policies.GetValueOrDefault(c.Id), owed = owed.GetValueOrDefault(c.Id) }));
        });

        var manage = app.MapGroup("/api/insurance/companies").RequirePermission(Permissions.InsuranceManage);
        manage.MapPost("/", (CompanyRequest body, HttpContext http, ClinicDbContext db) => SaveCompany(null, body, http, db));
        manage.MapPut("/{id:guid}", (Guid id, CompanyRequest body, HttpContext http, ClinicDbContext db) => SaveCompany(id, body, http, db));

        // ---------------- Policies ----------------

        var claims = app.MapGroup("/api/insurance").RequirePermission(Permissions.InsuranceClaims);
        claims.MapPost("/policies", (PolicyRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => SavePolicy(null, body, http, db, time));
        claims.MapPut("/policies/{id:guid}", (Guid id, PolicyRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => SavePolicy(id, body, http, db, time));

        // ---------------- Claims ----------------

        // show = open (default), toSend, waiting, late, closed, all.
        g.MapGet("/claims", async (string? show, Guid? companyId, string? q, int? skip, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            var list = db.InsuranceClaims.AsNoTracking().Include(c => c.Policy).ThenInclude(p => p.Company).Include(c => c.Invoice).ThenInclude(i => i.Patient).AsQueryable();
            var today = time.Today;
            list = show switch
            {
                "toSend" => list.Where(c => c.Status == ClaimStatus.ToSend),
                "waiting" => list.Where(c => c.Status == ClaimStatus.Sent || c.Status == ClaimStatus.Answered),
                "late" => list.Where(c => (c.Status == ClaimStatus.Sent || c.Status == ClaimStatus.Answered) && c.SentOn!.Value.AddDays(c.Policy.Company.PaymentDays) < today),
                "closed" => list.Where(c => c.Status == ClaimStatus.Closed || c.Status == ClaimStatus.Cancelled),
                "all" => list,
                _ => list.Where(c => c.Status != ClaimStatus.Closed && c.Status != ClaimStatus.Cancelled),
            };
            if (companyId is { } company) list = list.Where(c => c.Policy.CompanyId == company);
            var term = (q ?? "").Trim().ToLowerInvariant();
            if (term.Length > 0)
                list = list.Where(c => c.Number.ToLower().Contains(term) || c.Invoice.Number!.ToLower().Contains(term) || (c.Reference != null && c.Reference.ToLower().Contains(term)) || c.Invoice.Patient.FullName.ToLower().Contains(term));
            const int size = 50;
            var rows = await list.OrderBy(c => c.CreatedAt).ThenBy(c => c.Id).Skip(Math.Max(0, skip ?? 0)).Take(size + 1).ToListAsync();
            var balances = await billing.BalancesAsync([.. rows.Select(c => c.InvoiceId)]);
            return Results.Ok(new { items = rows.Take(size).Select(c => ClaimDto(c, balances.GetValueOrDefault(c.InvoiceId) ?? InvoiceBalance.None, time)), more = rows.Count > size });
        });

        g.MapGet("/claims/{id:guid}", async (Guid id, ClinicDbContext db, ClinicTime time, Billing billing) => await ClaimDetail(db, time, billing, id) is { } d ? Results.Ok(d) : Results.NotFound());

        claims.MapPost("/claims/{id:guid}/sent", async (Guid id, ClaimSentRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            var check = new Check();
            var on = check.Date(body.On, "on", "When was it sent?");
            check.That(on <= time.Today, "on", "This date is in the future.");
            var reference = check.Optional(body.Reference, "reference", 60);
            if (check.Failed) return check.Result;
            return await ChangeClaim(db, time, billing, id, c =>
            {
                if (c.Status is ClaimStatus.Closed or ClaimStatus.Cancelled) return Closed();
                check.That(on >= time.LocalDate(c.CreatedAt), "on", "It cannot be sent before the invoice was issued.");
                if (check.Failed) return check.Result;
                db.Entry(c).Property(x => x.Version).OriginalValue = body.Version;
                var again = c.Status != ClaimStatus.ToSend;
                // Sent again after an answer (an appeal): the new answer replaces the old one; the history keeps both.
                (c.Status, c.SentOn, c.Reference, c.ApprovedAmount, c.AnsweredOn) = (ClaimStatus.Sent, on, reference ?? c.Reference, null, null);
                Event(db, time, http, c, again ? "Sent again" : "Sent", null, reference);
                AuditLog.Add(db, http.User, "ClaimSent", "InsuranceClaim", c.Id, c.Number);
                return null;
            });
        });

        claims.MapPost("/claims/{id:guid}/answer", async (Guid id, ClaimAnswerRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            var check = new Check();
            var on = check.Date(body.On, "on", "When did the answer come?");
            check.That(on <= time.Today, "on", "This date is in the future.");
            check.That(body.Approved is { } a && Money.IsPrice(a), "approved", "Enter the approved amount; 0 when the claim was turned down.");
            var reference = check.Optional(body.Reference, "reference", 60);
            var note = check.Optional(body.Note, "note", 300);
            if (check.Failed) return check.Result;
            return await ChangeClaim(db, time, billing, id, c =>
            {
                if (c.Status is ClaimStatus.Closed or ClaimStatus.Cancelled) return Closed();
                if (c.Status == ClaimStatus.ToSend) return Say.No("Not sent yet", "Record first when the claim was sent.");
                check.That(on >= c.SentOn, "on", "The answer cannot be older than the claim.")
                    .That(body.Approved <= c.Amount, "approved", $"At most what was claimed: {Money.Text(c.Amount)}.");
                if (check.Failed) return check.Result;
                db.Entry(c).Property(x => x.Version).OriginalValue = body.Version;
                (c.Status, c.ApprovedAmount, c.AnsweredOn, c.Reference) = (ClaimStatus.Answered, body.Approved, on, reference ?? c.Reference);
                Event(db, time, http, c, body.Approved == 0 ? "Turned down" : body.Approved < c.Amount ? "Partly approved" : "Approved", body.Approved, note);
                AuditLog.Add(db, http.User, "ClaimAnswered", "InsuranceClaim", c.Id, c.Number);
                return null;
            });
        });

        claims.MapPost("/claims/{id:guid}/payment", async (Guid id, ClaimPaymentRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var amount = check.Amount(body.Amount);
                check.That(FinanceOptions.Methods.Contains(body.Method), "method", "Choose how the insurer paid.");
                var reference = check.Optional(body.Reference, "reference", 60);
                if (check.Failed) return check.Result;
                if (await LockedClaim(db, billing, id) is not { } c) return Results.NotFound();
                if (await billing.AlreadyAsync(body.RequestId) is { } already)
                    return already.Kind == LedgerKind.InsurerPayment && already.InvoiceId == c.InvoiceId && already.Cash == amount ? Results.Ok(await ClaimDetail(db, time, billing, id)) : Repeated();
                if (c.Status is ClaimStatus.Cancelled or ClaimStatus.Closed) return Closed();
                if (c.Status == ClaimStatus.ToSend) return Say.No("Not sent yet", "Record first when the claim was sent.");
                var owed = (await billing.BalanceAsync(c.InvoiceId)).InsurerOwed;
                if (amount > owed) return Say.Field("amount", $"The insurer owes {Money.Text(owed)} on this claim.");
                await billing.InsurerPaysAsync(http.User, c, c.Invoice.BranchId, amount, body.Method!, reference, body.RequestId);
                Event(db, time, http, c, "Paid", amount, reference);
                CloseIfSettled(db, time, http, c, owed - amount);
                await db.SaveChangesAsync();
                return Results.Ok(await ClaimDetail(db, time, billing, id));
            }));

        // What the insurer does not pay: the patient pays it, or (with the permission for corrections) the clinic gives it up.
        claims.MapPost("/claims/{id:guid}/shortfall", async (Guid id, ClaimShortfallRequest body, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing, StaffPermissions can) =>
            await Work.InTransactionAsync(db, async () =>
            {
                var check = new Check();
                var amount = check.Amount(body.Amount);
                check.That(body.To is "patient" or "clinic", "to", "Choose who takes this amount.");
                var reason = check.Text(body.Reason, "reason", "Say why, for example what the insurer answered.", 300, 5);
                if (check.Failed) return check.Result;
                if (body.To == "clinic" && !await can.HasAsync(http.User, Permissions.BillingAdjust))
                    return Say.NotAllowed("Only someone who may correct invoices can give up money. Ask the manager.");
                if (await LockedClaim(db, billing, id) is not { } c) return Results.NotFound();
                var kind = body.To == "patient" ? LedgerKind.InsurerToPatient : LedgerKind.InsurerWriteOff;
                if (await billing.AlreadyAsync(body.RequestId) is { } already)
                    return already.Kind == kind && already.InvoiceId == c.InvoiceId && already.InsurerOwed == -amount ? Results.Ok(await ClaimDetail(db, time, billing, id)) : Repeated();
                if (c.Status != ClaimStatus.Answered) return Say.No("No answer yet", "Record the insurer's answer first.");
                var owed = (await billing.BalanceAsync(c.InvoiceId)).InsurerOwed;
                if (amount > owed) return Say.Field("amount", $"Only {Money.Text(owed)} is still open on this claim.");
                await billing.InsurerShortfallAsync(http.User, c, c.Invoice.BranchId, amount, body.To == "patient", reason, body.RequestId);
                Event(db, time, http, c, body.To == "patient" ? "Moved to the patient" : "Given up by the clinic", amount, reason);
                CloseIfSettled(db, time, http, c, owed - amount);
                await db.SaveChangesAsync();
                return Results.Ok(await ClaimDetail(db, time, billing, id));
            }));

        return app;
    }

    private static async Task<IResult> SaveCompany(Guid? id, CompanyRequest body, HttpContext http, ClinicDbContext db)
    {
        var check = new Check();
        var name = check.Text(body.Name, "name", "Enter the company's name.", 120);
        var phone = check.Optional(body.Phone, "phone", 20);
        var email = check.Optional(body.Email, "email", 200);
        check.That(email is null || Validation.IsEmail(email), "email", "Enter a valid email address.")
            .That(body.PaymentDays is >= 1 and <= 365, "paymentDays", "Enter 1 to 365 days.");
        if (check.Failed) return check.Result;
        var c = id is { } known ? await db.InsuranceCompanies.FirstOrDefaultAsync(x => x.Id == known) : new InsuranceCompany();
        if (c is null) return Results.NotFound();
        if (id is null) db.InsuranceCompanies.Add(c); else db.Entry(c).Property(x => x.Version).OriginalValue = body.Version;
        (c.Name, c.Phone, c.Email, c.PaymentDays, c.Active) = (name, phone, email, body.PaymentDays, id is null || body.Active);
        AuditLog.Add(db, http.User, id is null ? "InsuranceCompanyAdded" : "InsuranceCompanyChanged", "InsuranceCompany", c.Id);
        return await Work.SaveAsync(db, "This company is already on the list.") ?? Results.Ok(new { c.Id });
    }

    private static async Task<IResult> SavePolicy(Guid? id, PolicyRequest body, HttpContext http, ClinicDbContext db, ClinicTime time)
    {
        var check = new Check();
        var member = check.Text(body.MemberNumber, "memberNumber", "Enter the member number on the card.", 60);
        var validTo = check.OptionalDate(body.ValidTo, "validTo");
        check.That(body.CoverPercent is > 0 and <= 100 && Money.Round(body.CoverPercent) == body.CoverPercent, "coverPercent", "Enter more than 0 and up to 100 percent.")
            .That(body.YearlyLimit is null || Money.IsAmount(body.YearlyLimit.Value), "yearlyLimit", "Enter an amount above zero, or leave it empty.")
            .That(id is not null || validTo is null || validTo >= time.Today, "validTo", "This policy has already ended.");
        var p = id is { } known ? await db.InsurancePolicies.Include(x => x.Company).FirstOrDefaultAsync(x => x.Id == known && x.PatientId == body.PatientId) : new InsurancePolicy { PatientId = body.PatientId, CompanyId = body.CompanyId };
        if (p is null) return Results.NotFound();
        if (id is null)
            check.That(await db.Patients.AnyAsync(x => x.Id == body.PatientId), "patientId", "Choose a patient.")
                .That(await db.InsuranceCompanies.AnyAsync(x => x.Id == body.CompanyId && x.Active), "companyId", "Choose a company from the list.");
        if (check.Failed) return check.Result;
        if (id is null) db.InsurancePolicies.Add(p); else db.Entry(p).Property(x => x.Version).OriginalValue = body.Version;
        (p.MemberNumber, p.CoverPercent, p.YearlyLimit, p.ValidTo, p.Active) = (member, body.CoverPercent, body.YearlyLimit, validTo, id is null || body.Active);
        AuditLog.Add(db, http.User, id is null ? "PolicyAdded" : "PolicyChanged", "Patient", p.PatientId);
        return await Work.SaveAsync(db) ?? Results.Ok(new { p.Id });
    }

    private static IResult Closed() => Say.No("This claim is finished", "It was settled or cancelled, so it cannot change any more.");
    private static IResult Repeated() => Say.No("Already recorded", "This was already sent with other details. Reload the claim to see what was recorded.");

    private static void Event(ClinicDbContext db, ClinicTime time, HttpContext http, InsuranceClaim c, string action, decimal? amount, string? note) =>
        db.ClaimEvents.Add(new ClaimEvent { ClaimId = c.Id, At = time.UtcNow, By = http.User.SubjectId(), Action = action, Amount = amount, Note = note });

    private static void CloseIfSettled(ClinicDbContext db, ClinicTime time, HttpContext http, InsuranceClaim c, decimal left)
    {
        if (left != 0) return;
        c.Status = ClaimStatus.Closed;
        Event(db, time, http, c, "Finished", null, null);
    }

    private static async Task<InsuranceClaim?> LockedClaim(ClinicDbContext db, Billing billing, Guid id)
    {
        var patient = await db.InsuranceClaims.Where(c => c.Id == id).Select(c => (Guid?)c.PatientId).FirstOrDefaultAsync();
        if (patient is null) return null;
        await billing.LockAccountAsync(patient.Value);
        return await db.InsuranceClaims.Include(c => c.Invoice).FirstAsync(c => c.Id == id);
    }

    private static Task<IResult> ChangeClaim(ClinicDbContext db, ClinicTime time, Billing billing, Guid id, Func<InsuranceClaim, IResult?> change) =>
        Work.InTransactionAsync(db, async () =>
        {
            if (await LockedClaim(db, billing, id) is not { } c) return Results.NotFound();
            if (change(c) is { } refuse) return refuse;
            await db.SaveChangesAsync();
            return Results.Ok(await ClaimDetail(db, time, billing, id));
        });

    private static object ClaimDto(InsuranceClaim c, InvoiceBalance b, ClinicTime time)
    {
        var due = c.SentOn?.AddDays(c.Policy.Company.PaymentDays);
        var open = c.Status is ClaimStatus.Sent or ClaimStatus.Answered;
        return new
        {
            c.Id, c.Number, status = c.Status.ToString(), c.Version, c.Amount, approved = c.ApprovedAmount, paid = b.InsurerPaid, owed = b.InsurerOwed, c.Reference,
            company = c.Policy.Company.Name, memberNumber = c.Policy.MemberNumber, invoiceId = c.InvoiceId, invoiceNumber = c.Invoice.Number,
            patient = new { c.Invoice.Patient.Id, c.Invoice.Patient.Code, c.Invoice.Patient.FullName },
            createdOn = time.Date(c.CreatedAt), sentOn = c.SentOn?.ToString("yyyy-MM-dd"), answeredOn = c.AnsweredOn?.ToString("yyyy-MM-dd"),
            dueOn = due?.ToString("yyyy-MM-dd"), late = open && due < time.Today,
        };
    }

    private static async Task<object?> ClaimDetail(ClinicDbContext db, ClinicTime time, Billing billing, Guid id)
    {
        var c = await db.InsuranceClaims.AsNoTracking().Include(x => x.Policy).ThenInclude(p => p.Company).Include(x => x.Invoice).ThenInclude(i => i.Patient).FirstOrDefaultAsync(x => x.Id == id);
        if (c is null) return null;
        var names = await Clinical.StaffNames(db);
        var events = await db.ClaimEvents.AsNoTracking().Where(e => e.ClaimId == id).OrderByDescending(e => e.Id).ToListAsync();
        return new { claim = ClaimDto(c, await billing.BalanceAsync(c.InvoiceId), time), events = events.Select(e => new { e.Id, e.At, by = names.GetValueOrDefault(e.By), e.Action, e.Amount, e.Note }) };
    }
}
