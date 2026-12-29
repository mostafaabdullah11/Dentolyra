using System.Globalization;
using System.Text;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

/// <summary>
/// The manager's overview and reports. Every figure is calculated from the recorded entries when it is asked for; nothing
/// here is stored, estimated or predicted. No report contains clinical information.
/// </summary>
public static class ReportEndpoints
{
    public static IEndpointRouteBuilder MapReportEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/reports").RequirePermission(Permissions.ReportsView);

        // ---------------- Today, and what needs attention ----------------

        g.MapGet("/overview", async (Guid? branchId, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            var today = time.Today;
            var (start, end) = time.DayRange(today);
            var (monthStart, _) = time.DayRange(Work.FirstOfMonth(today));
            var ledger = db.Ledger.AsNoTracking().Where(l => branchId == null || l.BranchId == branchId);
            var statuses = await db.Appointments.Where(a => a.StartsAt >= start && a.StartsAt < end && (branchId == null || a.BranchId == branchId)).GroupBy(a => a.Status).Select(x => new { x.Key, N = x.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
            var unbilled = (await billing.UnbilledAsync()).Where(w => branchId == null || w.BranchId == branchId).ToList();
            var late = (await BillingEndpoints.DueInstallments(db, time, billing, today)).Where(i => i.Overdue).ToList();
            var claims = await db.InsuranceClaims.AsNoTracking().Where(c => branchId == null || c.Invoice.BranchId == branchId).Where(c => c.Status == ClaimStatus.ToSend || c.Status == ClaimStatus.Sent || c.Status == ClaimStatus.Answered)
                .Select(c => new { c.Status, c.SentOn, c.Policy.Company.PaymentDays }).ToListAsync();
            var equipment = await db.Equipment.AsNoTracking().Where(e => e.Active && (branchId == null || e.BranchId == branchId)).ToListAsync();
            var stock = await StockEndpoints.AlertsAsync(db, time, branchId);
            return Results.Ok(new
            {
                date = today.ToString("yyyy-MM-dd"),
                received = await ledger.Where(l => l.At >= start && l.At < end).SumAsync(l => l.Cash),
                receivedMonth = await ledger.Where(l => l.At >= monthStart).SumAsync(l => l.Cash),
                chargedMonth = await ledger.Where(l => l.At >= monthStart).SumAsync(l => l.Charge),
                owed = await ledger.SumAsync(l => l.Owed), insurerOwed = await ledger.SumAsync(l => l.InsurerOwed), credit = await db.Ledger.SumAsync(l => l.Credit),
                appointments = new
                {
                    booked = statuses.Where(s => s.Key != AppointmentStatus.Cancelled).Sum(s => s.Value), waiting = statuses.GetValueOrDefault(AppointmentStatus.CheckedIn), withDoctor = statuses.GetValueOrDefault(AppointmentStatus.WithDoctor),
                    completed = statuses.GetValueOrDefault(AppointmentStatus.Completed), noShow = statuses.GetValueOrDefault(AppointmentStatus.NoShow),
                },
                attention = new
                {
                    unbilled = unbilled.Count, unbilledAmount = unbilled.Sum(w => w.Price ?? 0), unpriced = unbilled.Where(w => w.Price is null).Select(w => w.Procedure).Distinct().Count(),
                    lateInstallments = late.Count, lateInstallmentsAmount = late.Sum(i => i.Left),
                    claimsToSend = claims.Count(c => c.Status == ClaimStatus.ToSend), claimsLate = claims.Count(c => c.SentOn is { } s && s.AddDays(c.PaymentDays) < today),
                    stockLow = stock.Low, stockExpiring = stock.ExpiringSoon, stockExpired = stock.Expired,
                    labLate = await db.LabOrders.CountAsync(o => (o.Status == LabStatus.Ordered || o.Status == LabStatus.Sent) && o.DueOn < today && (branchId == null || o.BranchId == branchId)),
                    equipmentOut = equipment.Count(e => e.OutOfService), equipmentService = equipment.Count(e => EquipmentEndpoints.ServiceState(e, today) is "Overdue" or "Soon"),
                    sporeTests = await db.SterilizationCycles.CountAsync(c => c.SporeTest == SterilizationCycle.Pending && (branchId == null || c.Equipment.BranchId == branchId)),
                    forgottenClockOuts = await db.Attendance.CountAsync(a => a.Out == null && !a.Removed && a.In < start && (branchId == null || a.BranchId == branchId)),
                },
                atWork = await db.Attendance.CountAsync(a => a.Out == null && !a.Removed && a.In >= start && (branchId == null || a.BranchId == branchId)),
            });
        });

        // ---------------- Money ----------------

        g.MapGet("/finance", async (string? from, string? to, Guid? branchId, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            if (Range(from, to, time, out var first, out var last) is { } wrong) return wrong;
            var (start, end) = (time.DayRange(first).Start, time.DayRange(last).End);
            var ledger = await db.Ledger.AsNoTracking().Where(l => l.At >= start && l.At < end && (branchId == null || l.BranchId == branchId))
                .Select(l => new { l.At, l.Kind, l.Charge, l.Cash, l.Method }).ToListAsync();
            var expenses = await db.Expenses.AsNoTracking().Where(e => e.CancelledAt == null && e.PaidOn >= first && e.PaidOn <= last && (branchId == null || e.BranchId == branchId)).Select(e => new { e.PaidOn, e.Category, e.Amount }).ToListAsync();
            var payroll = await db.PayrollRuns.AsNoTracking().Where(r => r.Status == PayrollStatus.Paid && r.PaidOn >= first && r.PaidOn <= last)
                .SelectMany(r => r.Payslips.Where(p => branchId == null || p.BranchId == branchId), (r, p) => new { r.PaidOn, p.Net }).ToListAsync();
            var received = ledger.Sum(l => l.Cash);
            var spent = expenses.Sum(e => e.Amount);
            var paid = payroll.Sum(p => p.Net);

            var lines = await db.InvoiceLines.AsNoTracking().Join(db.Invoices.Where(i => i.Status == InvoiceStatus.Issued && i.IssuedAt >= start && i.IssuedAt < end && (branchId == null || i.BranchId == branchId)), l => l.InvoiceId, i => i.Id, (l, i) => l)
                .GroupBy(l => l.Description).Select(x => new { description = x.Key, quantity = x.Sum(l => l.Quantity), total = x.Sum(l => l.Total), discount = x.Sum(l => l.Discount) }).ToListAsync();
            var charged = await db.InvoiceLines.AsNoTracking().Where(l => l.DoctorId != null).Join(db.Invoices.Where(i => i.Status == InvoiceStatus.Issued && i.IssuedAt >= start && i.IssuedAt < end && (branchId == null || i.BranchId == branchId)), l => l.InvoiceId, i => i.Id, (l, i) => l)
                .GroupBy(l => l.DoctorId!.Value).Select(x => new { x.Key, Total = x.Sum(l => l.Total) }).ToDictionaryAsync(x => x.Key, x => x.Total);
            var byDoctor = await billing.ReceivedByDoctorAsync(start, end, branchId);
            var doctors = await db.Doctors.AsNoTracking().Select(d => new { d.Id, d.User.FullName }).ToListAsync();

            var months = new List<object>();
            for (var m = Work.FirstOfMonth(first); m <= last; m = m.AddMonths(1))
            {
                var next = m.AddMonths(1);
                bool In(DateOnly d) => d >= m && d < next;
                var entries = ledger.Where(l => In(time.LocalDate(l.At))).ToList();
                months.Add(new
                {
                    month = m.ToString("yyyy-MM"), charged = entries.Sum(l => l.Charge), received = entries.Sum(l => l.Cash),
                    spent = expenses.Where(e => In(e.PaidOn)).Sum(e => e.Amount) + payroll.Where(p => In(p.PaidOn!.Value)).Sum(p => p.Net),
                });
            }
            return Results.Ok(new
            {
                from = first.ToString("yyyy-MM-dd"), to = last.ToString("yyyy-MM-dd"),
                charged = ledger.Sum(l => l.Charge), invoiced = ledger.Where(l => l.Kind == LedgerKind.Invoice).Sum(l => l.Charge), corrections = ledger.Where(l => l.Kind != LedgerKind.Invoice).Sum(l => l.Charge),
                received, refunds = -ledger.Where(l => l.Kind == LedgerKind.Refund).Sum(l => l.Cash), fromInsurers = ledger.Where(l => l.Kind == LedgerKind.InsurerPayment).Sum(l => l.Cash),
                expenses = spent, payroll = paid, result = received - spent - paid, discounts = lines.Sum(l => l.discount),
                methods = ledger.Where(l => l.Cash != 0).GroupBy(l => l.Method!).Select(x => new { method = x.Key, total = x.Sum(l => l.Cash) }).OrderByDescending(x => x.total),
                categories = expenses.GroupBy(e => e.Category).Select(x => new { category = x.Key, total = x.Sum(e => e.Amount) }).OrderByDescending(x => x.total),
                doctors = doctors.Where(d => charged.ContainsKey(d.Id) || byDoctor.ContainsKey(d.Id)).Select(d => new { name = d.FullName, charged = charged.GetValueOrDefault(d.Id), received = byDoctor.GetValueOrDefault(d.Id) }).OrderByDescending(d => d.received),
                work = lines.OrderByDescending(l => l.total).Take(12), months,
            });
        });

        // Who owes what, and for how long.
        g.MapGet("/receivables", async (Guid? branchId, ClinicDbContext db, ClinicTime time) => Results.Ok(await Receivables(db, time, branchId)));

        // ---------------- How the clinic runs ----------------

        g.MapGet("/operations", async (string? from, string? to, Guid? branchId, ClinicDbContext db, ClinicTime time) =>
        {
            if (Range(from, to, time, out var first, out var last) is { } wrong) return wrong;
            var (start, end) = (time.DayRange(first).Start, time.DayRange(last).End);
            var visits = await db.Appointments.AsNoTracking().Where(a => a.StartsAt >= start && a.StartsAt < end && (branchId == null || a.BranchId == branchId))
                .Select(a => new { a.Status, a.Source, a.DoctorId, a.StartsAt, a.EndsAt, a.CheckedInAt, a.WithDoctorAt, a.CompletedAt, Service = a.Service.Name }).ToListAsync();
            // Waiting counts from the booked time for people who came early: nobody is late for an early patient.
            var waits = visits.Where(a => a.CheckedInAt is not null && a.WithDoctorAt is not null).Select(a => Math.Max(0, (a.WithDoctorAt!.Value - (a.CheckedInAt > a.StartsAt ? a.CheckedInAt.Value : a.StartsAt)).TotalMinutes)).Order().ToList();
            var lengths = visits.Where(a => a.WithDoctorAt is not null && a.CompletedAt is not null).Select(a => (a.CompletedAt!.Value - a.WithDoctorAt!.Value).TotalMinutes).Order().ToList();
            var past = visits.Where(a => a.Status is AppointmentStatus.Completed or AppointmentStatus.NoShow).ToList();
            var doctors = await db.Doctors.AsNoTracking().Include(d => d.User).Where(d => branchId == null || d.User.BranchId == branchId).ToListAsync();
            var off = await db.TimeOff.AsNoTracking().Where(t => t.EndsAt > start && t.StartsAt < end).ToListAsync();
            var labs = await db.LabOrders.AsNoTracking().Where(o => o.ReceivedOn >= first && o.ReceivedOn <= last && (branchId == null || o.BranchId == branchId)).Select(o => new { o.Lab.Name, OnTime = o.ReceivedOn <= o.DueOn, o.Returns }).ToListAsync();
            var cycles = await db.SterilizationCycles.AsNoTracking().Where(c => c.At >= start && c.At < end && (branchId == null || c.Equipment.BranchId == branchId)).ToListAsync();
            var booked = visits.Where(a => a.Status != AppointmentStatus.Cancelled).ToList();
            return Results.Ok(new
            {
                from = first.ToString("yyyy-MM-dd"), to = last.ToString("yyyy-MM-dd"),
                appointments = visits.Count, completed = visits.Count(a => a.Status == AppointmentStatus.Completed), cancelled = visits.Count(a => a.Status == AppointmentStatus.Cancelled),
                noShow = visits.Count(a => a.Status == AppointmentStatus.NoShow), noShowRate = past.Count == 0 ? (double?)null : Math.Round(100.0 * past.Count(a => a.Status == AppointmentStatus.NoShow) / past.Count, 1),
                online = visits.Count(a => a.Source != "Reception"),
                newPatients = await db.Patients.CountAsync(p => p.CreatedAt >= start && p.CreatedAt < end),
                wait = new { measured = waits.Count, median = At(waits, .5), p90 = At(waits, .9) }, visit = new { measured = lengths.Count, median = At(lengths, .5) },
                services = booked.GroupBy(a => a.Service).Select(x => new { service = x.Key, count = x.Count() }).OrderByDescending(x => x.count).ThenBy(x => x.service),
                doctors = doctors.Select(d =>
                {
                    var own = booked.Where(a => a.DoctorId == d.Id).ToList();
                    var open = OpenMinutes(d, off, time, first, last);
                    var minutes = own.Sum(a => (a.EndsAt - a.StartsAt).TotalMinutes);
                    return new { name = d.User.FullName, appointments = own.Count, bookedHours = Math.Round(minutes / 60, 1), openHours = Math.Round(open / 60, 1), used = open <= 0 ? (double?)null : Math.Round(100 * minutes / open, 1) };
                }).Where(d => d.appointments > 0 || d.openHours > 0).OrderBy(d => d.name),
                // Bookings by weekday (0 = Sunday) and hour: when the clinic is busy.
                busy = booked.Select(a => time.ToLocal(a.StartsAt)).GroupBy(t => new { day = (int)t.DayOfWeek, hour = t.Hour }).Select(x => new { x.Key.day, x.Key.hour, count = x.Count() }).OrderBy(x => x.day).ThenBy(x => x.hour),
                labs = labs.GroupBy(l => l.Name).Select(x => new { lab = x.Key, count = x.Count(), onTime = x.Count(l => l.OnTime), returns = x.Sum(l => l.Returns) }).OrderByDescending(x => x.count),
                sterilization = new { cycles = cycles.Count, failed = cycles.Count(c => !c.Passed) },
            });
        });

        // ---------------- Files for the accountant ----------------

        g.MapGet("/export/{kind}", async (string kind, string? from, string? to, Guid? branchId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (Range(from, to, time, out var first, out var last) is { } wrong) return wrong;
            var (start, end) = (time.DayRange(first).Start, time.DayRange(last).End);
            var names = await Clinical.StaffNames(db);
            var branches = await Work.BranchNamesAsync(db);
            var rows = new List<object?[]>();
            switch (kind)
            {
                case "ledger":
                    rows.Add(["Date", "Time", "Kind", "Number", "Invoice", "Patient code", "Charged", "Patient owes", "Insurer owes", "Money", "Credit", "Method", "Reference", "Reason", "Branch", "By"]);
                    var entries = await db.Ledger.AsNoTracking().Where(l => l.At >= start && l.At < end && (branchId == null || l.BranchId == branchId)).OrderBy(l => l.Seq)
                        .Select(l => new { l, invoice = db.Invoices.Where(i => i.Id == l.InvoiceId).Select(i => i.Number).FirstOrDefault(), patient = db.Patients.Where(p => p.Id == l.PatientId).Select(p => p.Code).First() }).ToListAsync();
                    rows.AddRange(entries.Select(x => new object?[]
                        { time.Date(x.l.At), time.Time(x.l.At), x.l.Kind, x.l.Number, x.invoice, x.patient, x.l.Charge, x.l.Owed, x.l.InsurerOwed, x.l.Cash, x.l.Credit, x.l.Method, x.l.Reference, x.l.Reason, branches[x.l.BranchId], names.GetValueOrDefault(x.l.By) }));
                    break;
                case "expenses":
                    rows.Add(["Paid on", "Number", "Category", "Description", "Paid to", "Amount", "Method", "Reference", "Branch", "Recorded by", "Cancelled"]);
                    rows.AddRange((await db.Expenses.AsNoTracking().Where(e => e.PaidOn >= first && e.PaidOn <= last && (branchId == null || e.BranchId == branchId)).OrderBy(e => e.PaidOn).ThenBy(e => e.Number).ToListAsync())
                        .Select(e => new object?[] { e.PaidOn.ToString("yyyy-MM-dd"), e.Number, e.Category, e.Description, e.PaidTo, e.Amount, e.Method, e.Reference, branches[e.BranchId], names.GetValueOrDefault(e.RecordedBy), e.CancelReason }));
                    break;
                case "receivables":
                    rows.Add(["Patient code", "Patient", "Phone", "Up to 30 days", "31 to 60 days", "61 to 90 days", "Over 90 days", "Total"]);
                    rows.AddRange((await Receivables(db, time, branchId)).Patients.Select(p => new object?[] { p.Code, p.Name, p.Phone, p.Days30, p.Days60, p.Days90, p.Older, p.Total }));
                    break;
                default: return Results.NotFound();
            }
            AuditLog.Add(db, http.User, "ReportExported", "Report", null, $"{kind} {first:yyyy-MM-dd} to {last:yyyy-MM-dd}");
            await db.SaveChangesAsync();
            return Results.File(Csv(rows), "text/csv; charset=utf-8", $"{kind}-{first:yyyy-MM-dd}-{last:yyyy-MM-dd}.csv");
        });

        return app;
    }

    public sealed record PatientOwes(Guid Id, string Code, string Name, string Phone, decimal Days30, decimal Days60, decimal Days90, decimal Older, decimal Total, string OldestOn);
    public sealed record InsurerOwes(string Company, decimal Days30, decimal Days60, decimal Days90, decimal Older, decimal Total);
    public sealed record Owing(IReadOnlyList<PatientOwes> Patients, IReadOnlyList<InsurerOwes> Insurers);

    private static async Task<Owing> Receivables(ClinicDbContext db, ClinicTime time, Guid? branchId)
    {
        var rows = await db.Ledger.AsNoTracking().Where(l => l.InvoiceId != null).GroupBy(l => l.InvoiceId!.Value).Select(x => new { x.Key, Owed = x.Sum(l => l.Owed), Insurer = x.Sum(l => l.InsurerOwed) }).Where(x => x.Owed > 0 || x.Insurer > 0)
            .Join(db.Invoices.Where(i => branchId == null || i.BranchId == branchId), x => x.Key, i => i.Id, (x, i) => new { x.Owed, x.Insurer, i.PatientId, i.IssuedAt, i.PolicyId }).ToListAsync();
        var ids = rows.Select(r => r.PatientId).Distinct().ToList();
        var patients = await db.Patients.AsNoTracking().Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id);
        var policies = rows.Select(r => r.PolicyId).OfType<Guid>().Distinct().ToList();
        var companies = await db.InsurancePolicies.AsNoTracking().Where(p => policies.Contains(p.Id)).Select(p => new { p.Id, p.Company.Name }).ToDictionaryAsync(p => p.Id, p => p.Name);
        // 0: up to 30 days since the invoice, 1: 31–60, 2: 61–90, 3: older.
        int Age(DateTimeOffset issued) => Math.Clamp((time.Today.DayNumber - time.LocalDate(issued).DayNumber - 1) / 30, 0, 3);
        return new(
            [.. rows.Where(r => r.Owed > 0).GroupBy(r => r.PatientId).Select(x =>
            {
                decimal Sum(int age) => x.Where(r => Age(r.IssuedAt!.Value) == age).Sum(r => r.Owed);
                var p = patients[x.Key];
                return new PatientOwes(p.Id, p.Code, p.FullName, p.Phone, Sum(0), Sum(1), Sum(2), Sum(3), x.Sum(r => r.Owed), time.Date(x.Min(r => r.IssuedAt)!.Value));
            }).OrderByDescending(p => p.Total)],
            [.. rows.Where(r => r.Insurer > 0).GroupBy(r => companies[r.PolicyId!.Value]).Select(x =>
            {
                decimal Sum(int age) => x.Where(r => Age(r.IssuedAt!.Value) == age).Sum(r => r.Insurer);
                return new InsurerOwes(x.Key, Sum(0), Sum(1), Sum(2), Sum(3), x.Sum(r => r.Insurer));
            }).OrderByDescending(c => c.Total)]);
    }

    /// <summary>This month until today unless given; at most a year.</summary>
    private static IResult? Range(string? from, string? to, ClinicTime time, out DateOnly first, out DateOnly last)
    {
        (first, last) = (Work.FirstOfMonth(time.Today), time.Today);
        if (from is not null && !Validation.TryDate(from, out first)) return Say.Field("from", "Use yyyy-MM-dd.");
        if (to is not null && !Validation.TryDate(to, out last)) return Say.Field("to", "Use yyyy-MM-dd.");
        return last < first ? Say.Field("to", "The end is before the start.") : last.DayNumber - first.DayNumber > 366 ? Say.Field("from", "Choose at most one year.") : null;
    }

    private static double? At(List<double> sorted, double share) => sorted.Count == 0 ? null : Math.Round(sorted[(int)Math.Ceiling(share * sorted.Count) - 1]);

    /// <summary>Minutes a doctor could be booked: working hours without the break, minus time off and closures.</summary>
    private static double OpenMinutes(DoctorProfile d, List<TimeOff> off, ClinicTime time, DateOnly first, DateOnly last)
    {
        double sum = 0;
        for (var day = first; day <= last; day = day.AddDays(1))
        {
            if (!d.Active || !d.WorksOn(day.DayOfWeek)) continue;
            (TimeOnly From, TimeOnly To)[] parts = d.BreakStart is { } b && d.BreakEnd is { } e ? [(d.WorkStart, b), (e, d.WorkEnd)] : [(d.WorkStart, d.WorkEnd)];
            foreach (var (from, to) in parts)
            {
                var (s, t) = (time.ToUtc(day, from), time.ToUtc(day, to));
                // Blocks can overlap each other: take their union inside this part of the day.
                var at = s;
                foreach (var o in off.Where(o => (o.DoctorId is null || o.DoctorId == d.Id) && o.EndsAt > s && o.StartsAt < t).OrderBy(o => o.StartsAt))
                {
                    if (o.StartsAt > at) sum += (o.StartsAt - at).TotalMinutes;
                    if (o.EndsAt > at) at = o.EndsAt;
                }
                if (at < t) sum += (t - at).TotalMinutes;
            }
        }
        return sum;
    }

    /// <summary>
    /// CSV with a byte-order mark, so Excel reads Arabic names correctly. Text that a spreadsheet would run as a formula is
    /// made harmless with a leading apostrophe; amounts stay numbers.
    /// </summary>
    internal static byte[] Csv(IEnumerable<object?[]> rows)
    {
        static string Cell(object? v)
        {
            if (v is decimal d) return d.ToString("0.00", CultureInfo.InvariantCulture);
            var s = v?.ToString() ?? "";
            if (s.Length > 0 && s[0] is '=' or '+' or '-' or '@' or '\t' or '\r') s = "'" + s;
            return s.AsSpan().IndexOfAny(",\"\r\n") >= 0 ? $"\"{s.Replace("\"", "\"\"")}\"" : s;
        }
        var text = string.Join("\r\n", rows.Select(r => string.Join(",", r.Select(Cell)))) + "\r\n";
        return [.. Encoding.UTF8.GetPreamble(), .. Encoding.UTF8.GetBytes(text)];
    }
}
