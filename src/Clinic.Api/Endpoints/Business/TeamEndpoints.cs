using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

public sealed record ClockInRequest(Guid? BranchId);
public sealed record ClockOutRequest(string? LeftAt);
public sealed record AttendanceRequest(Guid StaffId, Guid? BranchId, string? Date, string? In, string? Out, string? Reason, uint Version);
public sealed record LeaveRequest(Guid StaffId, string? Type, string? From, string? To, string? Note);
public sealed record PayTermsRequest(string? FromMonth, decimal? MonthlySalary, decimal? CommissionPercent);
public sealed record PayslipRequest(decimal Extra, string? ExtraReason, decimal Deduction, string? DeductionReason);
public sealed record PayrollApproveRequest(uint Version);
public sealed record PayrollPaidRequest(string? On, string? Method, uint Version);

/// <summary>
/// Working hours, leave, pay and the monthly payroll. Hours and leave are shown next to the pay but never turned into
/// money automatically; an approved month is frozen by the database.
/// </summary>
public static class TeamEndpoints
{
    public static IEndpointRouteBuilder MapTeamEndpoints(this IEndpointRouteBuilder app)
    {
        // ---------------- My own work (everyone with a staff account) ----------------

        var mine = app.MapGroup("/api/team").RequireAuthorization(Policies.AnyStaff);

        mine.MapGet("/me", async (string? month, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!ManageEndpoints.TryMonth(month, time, out var first)) return Say.Field("month", "Use yyyy-MM.");
            var me = http.User.SubjectId();
            var branches = await Work.BranchNamesAsync(db);
            var open = await db.Attendance.AsNoTracking().FirstOrDefaultAsync(a => a.StaffId == me && a.Out == null && !a.Removed);
            var entries = await Entries(db, time, first, me);
            var leave = await db.StaffLeave.AsNoTracking().Where(l => l.StaffId == me && l.CancelledAt == null && l.To >= first).OrderBy(l => l.From).ToListAsync();
            var slips = await db.Payslips.AsNoTracking().Where(p => p.StaffId == me)
                .Join(db.PayrollRuns.Where(r => r.Status != PayrollStatus.Draft), p => p.RunId, r => r.Id, (p, r) => new { p.Id, r.Month, r.Status, p.Net, r.PaidOn })
                .OrderByDescending(x => x.Month).Take(24).ToListAsync();
            return Results.Ok(new
            {
                month = first.ToString("yyyy-MM"),
                open = open is null ? null : new { open.Id, date = time.Date(open.In), time = time.Time(open.In), branch = branches[open.BranchId], forgotten = time.LocalDate(open.In) < time.Today },
                minutes = entries.Sum(Minutes), days = entries.Where(e => e.Out != null).Select(e => time.LocalDate(e.In)).Distinct().Count(),
                entries = entries.Select(e => EntryDto(e, time, branches)),
                leave = leave.Select(LeaveDto),
                payslips = slips.Select(s => new { s.Id, month = s.Month.ToString("yyyy-MM"), status = s.Status.ToString(), s.Net, paidOn = s.PaidOn?.ToString("yyyy-MM-dd") }),
            });
        });

        mine.MapPost("/clock-in", async (ClockInRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var me = http.User.SubjectId();
            if (await db.Attendance.AnyAsync(a => a.StaffId == me && a.Out == null && !a.Removed)) return Say.No("Already started", "You are already clocked in. Clock out first.");
            if (await Work.BranchAsync(db, body.BranchId, me) is not { } branch) return Say.Field("branchId", "Choose a branch.");
            var e = new AttendanceEntry { StaffId = me, BranchId = branch, In = Minute(time.UtcNow) };
            db.Attendance.Add(e);
            AuditLog.Add(db, http.User, "ClockedIn", "Attendance", e.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (Work.IsUnique(ex)) { return Say.No("Already started", "You are already clocked in. Clock out first."); }
            catch (DbUpdateException ex) when (Work.IsOverlap(ex)) { return Say.No("Just clocked out", "You clocked out less than a minute ago. Try again in a minute."); }
            return Results.NoContent();
        });

        // Forgot yesterday: the person says when they left; the entry is marked as corrected.
        mine.MapPost("/clock-out", async (ClockOutRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var me = http.User.SubjectId();
            var e = await db.Attendance.FirstOrDefaultAsync(a => a.StaffId == me && a.Out == null && !a.Removed);
            if (e is null) return Say.No("Not started", "You are not clocked in.");
            var day = time.LocalDate(e.In);
            if (day < time.Today)
            {
                if (!Validation.TryTime(body.LeftAt, out var left)) return Say.Field("leftAt", "You forgot to clock out that day. Enter the time you left.");
                var at = time.ToUtc(day, left);
                if (at <= e.In) return Say.Field("leftAt", $"This must be after {time.ClockWords(e.In)}, when you clocked in.");
                db.AttendanceChanges.Add(new AttendanceChange { EntryId = e.Id, OldIn = e.In, NewIn = e.In, NewOut = at, Reason = "Forgot to clock out; time entered by the person", By = me, At = time.UtcNow });
                (e.Out, e.Corrected) = (at, true);
            }
            else e.Out = Minute(time.UtcNow) is var now && now > e.In ? now : e.In.AddMinutes(1);
            AuditLog.Add(db, http.User, "ClockedOut", "Attendance", e.Id);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        });

        mine.MapGet("/payslips/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time, StaffPermissions can) =>
        {
            var slip = await db.Payslips.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id);
            if (slip is null) return Results.NotFound();
            var run = await db.PayrollRuns.AsNoTracking().FirstAsync(r => r.Id == slip.RunId);
            var manager = await can.HasAsync(http.User, Permissions.PayrollManage);
            // Someone else's payslip, or my own before it is approved, does not exist for me.
            if (!manager && (slip.StaffId != http.User.SubjectId() || run.Status == PayrollStatus.Draft)) return Results.NotFound();
            return Results.Ok(new
            {
                month = run.Month.ToString("yyyy-MM"), status = run.Status.ToString(), paidOn = run.PaidOn?.ToString("yyyy-MM-dd"), run.Method,
                branch = (await Work.BranchNamesAsync(db))[slip.BranchId], slip = SlipDto(slip),
            });
        });

        // ---------------- Everyone's hours and leave ----------------

        var team = app.MapGroup("/api/team").RequirePermission(Permissions.AttendanceManage);

        team.MapGet("/attendance", async (string? month, Guid? staffId, ClinicDbContext db, ClinicTime time) =>
        {
            if (!ManageEndpoints.TryMonth(month, time, out var first)) return Say.Field("month", "Use yyyy-MM.");
            var last = first.AddMonths(1).AddDays(-1);
            var branches = await Work.BranchNamesAsync(db);
            var names = await Clinical.StaffNames(db);
            var staff = await db.StaffUsers.AsNoTracking().Where(u => u.Active).OrderBy(u => u.FullName).ToListAsync();
            var entries = await Entries(db, time, first, null);
            var leave = await db.StaffLeave.AsNoTracking().Where(l => l.CancelledAt == null && l.From <= last && l.To >= first).OrderBy(l => l.From).ToListAsync();
            var ids = entries.Where(e => e.StaffId == staffId).Select(e => e.Id).ToList();
            var changes = (await db.AttendanceChanges.AsNoTracking().Where(c => ids.Contains(c.EntryId)).OrderBy(c => c.Id).ToListAsync()).ToLookup(c => c.EntryId);
            return Results.Ok(new
            {
                month = first.ToString("yyyy-MM"),
                staff = staff.Select(u => new
                {
                    u.Id, u.FullName, u.Role, minutes = entries.Where(e => e.StaffId == u.Id).Sum(Minutes),
                    days = entries.Where(e => e.StaffId == u.Id && e.Out != null).Select(e => time.LocalDate(e.In)).Distinct().Count(),
                    leaveDays = leave.Where(l => l.StaffId == u.Id).Sum(l => Days(l, first, last)),
                    open = entries.Where(e => e.StaffId == u.Id && e.Out == null)
                        .Select(e => new { date = time.Date(e.In), time = time.Time(e.In), forgotten = time.LocalDate(e.In) < time.Today }).FirstOrDefault(),
                }),
                entries = entries.Where(e => e.StaffId == staffId).Select(e => new
                {
                    entry = EntryDto(e, time, branches),
                    changes = changes[e.Id].Select(c => new
                    {
                        by = names.GetValueOrDefault(c.By), on = time.Date(c.At), c.Reason,
                        was = c.OldIn is null ? "added" : $"{time.Time(c.OldIn.Value)}–{(c.OldOut is { } o ? time.Time(o) : "open")}",
                    }),
                }),
                leave = leave.Select(l => new { leave = LeaveDto(l), staff = names.GetValueOrDefault(l.StaffId), l.StaffId }),
            });
        });

        team.MapPost("/attendance", (AttendanceRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => SaveEntry(null, body, http, db, time));
        team.MapPut("/attendance/{id:guid}", (Guid id, AttendanceRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => SaveEntry(id, body, http, db, time));

        team.MapPost("/attendance/{id:guid}/remove", async (Guid id, ReasonOnlyRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var check = new Check();
            var reason = check.Text(body.Reason, "reason", "Say why it is removed.", 300, 5);
            if (check.Failed) return check.Result;
            var e = await db.Attendance.FirstOrDefaultAsync(a => a.Id == id && !a.Removed);
            if (e is null) return Results.NotFound();
            db.AttendanceChanges.Add(new AttendanceChange { EntryId = id, OldIn = e.In, OldOut = e.Out, Reason = reason, By = http.User.SubjectId(), At = time.UtcNow });
            (e.Removed, e.Corrected) = (true, true);
            AuditLog.Add(db, http.User, "AttendanceRemoved", "Attendance", id);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        });

        team.MapPost("/leave", async (LeaveRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var check = new Check();
            var from = check.Date(body.From, "from", "Choose the first day.");
            var to = check.Date(body.To, "to", "Choose the last day.");
            var note = check.Optional(body.Note, "note", 200);
            check.That(StaffLeave.Types.Contains(body.Type), "type", "Choose a kind of leave.")
                .That(to >= from, "to", "The last day is before the first.")
                .That(to.DayNumber - from.DayNumber <= 180, "to", "At most 180 days at once.")
                .That(await db.StaffUsers.AnyAsync(u => u.Id == body.StaffId && u.Active), "staffId", "Choose a person.");
            if (check.Failed) return check.Result;
            var l = new StaffLeave { StaffId = body.StaffId, Type = body.Type!, From = from, To = to, Note = note, RecordedBy = http.User.SubjectId(), RecordedAt = time.UtcNow };
            db.StaffLeave.Add(l);
            AuditLog.Add(db, http.User, "LeaveRecorded", "Leave", l.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (Work.IsOverlap(ex)) { return Say.Field("from", "There is already leave on some of these days."); }
            return Results.Ok(new { l.Id });
        });

        team.MapPost("/leave/{id:guid}/cancel", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var l = await db.StaffLeave.FirstOrDefaultAsync(x => x.Id == id);
            if (l is null) return Results.NotFound();
            if (l.CancelledAt is not null) return Results.NoContent();
            (l.CancelledAt, l.CancelledBy) = (time.UtcNow, http.User.SubjectId());
            AuditLog.Add(db, http.User, "LeaveCancelled", "Leave", id);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // ---------------- Pay and payroll ----------------

        var pay = app.MapGroup("/api/team").RequirePermission(Permissions.PayrollManage);

        pay.MapGet("/pay", async (ClinicDbContext db, ClinicTime time) =>
        {
            var names = await Clinical.StaffNames(db);
            var staff = await db.StaffUsers.AsNoTracking().Where(u => u.Active).OrderBy(u => u.FullName).ToListAsync();
            var terms = (await db.PayTerms.AsNoTracking().OrderByDescending(t => t.From).ThenByDescending(t => t.Id).ToListAsync()).ToLookup(t => t.StaffId);
            var month = Work.FirstOfMonth(time.Today);
            return Results.Ok(staff.Select(u => new
            {
                u.Id, u.FullName, u.Role, current = terms[u.Id].FirstOrDefault(t => t.From <= month) is { } c ? TermsDto(c, names) : null,
                history = terms[u.Id].Select(t => TermsDto(t, names)),
            }));
        });

        pay.MapPost("/pay/{staffId:guid}", async (Guid staffId, PayTermsRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var u = await db.StaffUsers.AsNoTracking().FirstOrDefaultAsync(x => x.Id == staffId);
            if (u is null) return Results.NotFound();
            var check = new Check();
            check.That(ManageEndpoints.TryMonth(body.FromMonth ?? "", time, out var from), "fromMonth", "Choose the month from which this applies.");
            check.That(body.MonthlySalary is { } s && Money.IsPrice(s), "monthlySalary", "Enter the salary with at most two decimals; 0 when there is none.")
                .That(body.CommissionPercent is { } p && p is >= 0 and <= 100 && Money.Round(p) == p, "commissionPercent", "Enter 0 to 100 percent.")
                .That(body.CommissionPercent is null or 0 || u.Role == Roles.Doctor, "commissionPercent", "Only doctors have a commission.");
            if (check.Failed) return check.Result;
            return await Work.InTransactionAsync(db, async () =>
            {
                await Work.LockAsync(db, "payroll");
                if (await db.PayrollRuns.Where(r => r.Status != PayrollStatus.Draft && r.Month >= from).OrderByDescending(r => r.Month).Select(r => (DateOnly?)r.Month).FirstOrDefaultAsync() is { } closed)
                    return Say.Field("fromMonth", $"Payroll of {closed.ToString("MMMM yyyy", System.Globalization.CultureInfo.InvariantCulture)} is approved. Choose a later month.");
                db.PayTerms.Add(new PayTerms { StaffId = staffId, From = from, MonthlySalary = body.MonthlySalary!.Value, CommissionPercent = body.CommissionPercent!.Value, SetBy = http.User.SubjectId(), SetAt = time.UtcNow });
                AuditLog.Add(db, http.User, "PayTermsSet", "PayTerms", staffId); // the audit says that it changed, never the amount
                await db.SaveChangesAsync();
                return Results.NoContent();
            });
        });

        pay.MapGet("/payroll", async (ClinicDbContext db) =>
            Results.Ok((await db.PayrollRuns.AsNoTracking().Include(r => r.Payslips).OrderByDescending(r => r.Month).Take(36).ToListAsync())
                .Select(r => new { month = r.Month.ToString("yyyy-MM"), status = r.Status.ToString(), people = r.Payslips.Count, total = r.Payslips.Sum(p => p.Net), paidOn = r.PaidOn?.ToString("yyyy-MM-dd") })));

        pay.MapGet("/payroll/{month}", async (string month, ClinicDbContext db, ClinicTime time) =>
            !ManageEndpoints.TryMonth(month, time, out var first) ? Say.Field("month", "Use yyyy-MM.") : Results.Ok(await RunDetail(db, time, first)));

        pay.MapPost("/payroll/{month}/calculate", async (string month, HttpContext http, ClinicDbContext db, ClinicTime time, Billing billing) =>
            await Work.InTransactionAsync(db, async () =>
            {
                if (!ManageEndpoints.TryMonth(month, time, out var first)) return Say.Field("month", "Use yyyy-MM.");
                if (first > time.Today) return Say.No("Too early", "This month has not started yet.");
                await Work.LockAsync(db, "payroll");
                var run = await db.PayrollRuns.Include(r => r.Payslips).FirstOrDefaultAsync(r => r.Month == first);
                if (run is not null && run.Status != PayrollStatus.Draft) return Frozen();
                if (run is null) db.PayrollRuns.Add(run = new PayrollRun { Month = first });
                run.CalculatedAt = time.UtcNow;
                var (start, end) = MonthRange(time, first);
                var last = first.AddMonths(1).AddDays(-1);
                var terms = (await db.PayTerms.AsNoTracking().Where(t => t.From <= first).ToListAsync())
                    .GroupBy(t => t.StaffId).ToDictionary(x => x.Key, x => x.OrderByDescending(t => t.From).ThenByDescending(t => t.Id).First());
                var staff = await db.StaffUsers.AsNoTracking().Include(u => u.Doctor).Where(u => u.Active || u.DeactivatedAt >= start).ToListAsync();
                var received = await billing.ReceivedByDoctorAsync(start, end);
                var entries = (await Entries(db, time, first, null)).ToLookup(e => e.StaffId);
                var leave = (await db.StaffLeave.AsNoTracking().Where(l => l.CancelledAt == null && l.From <= last && l.To >= first).ToListAsync()).ToLookup(l => l.StaffId);
                var old = run.Payslips.ToDictionary(p => p.StaffId);
                foreach (var u in staff)
                {
                    if (!terms.TryGetValue(u.Id, out var t) || (t.MonthlySalary == 0 && t.CommissionPercent == 0)) continue;
                    if (!old.Remove(u.Id, out var slip)) db.Payslips.Add(slip = new Payslip { RunId = run.Id, StaffId = u.Id });
                    (slip.StaffName, slip.Role, slip.BranchId, slip.Salary, slip.CommissionPercent) = (u.FullName, u.Role, u.BranchId, t.MonthlySalary, t.CommissionPercent);
                    slip.CommissionBase = t.CommissionPercent > 0 && u.Doctor is { } d ? received.GetValueOrDefault(d.Id) : 0;
                    slip.Commission = Money.Round(slip.CommissionBase * t.CommissionPercent / 100);
                    slip.Net = slip.Salary + slip.Commission + slip.Extra - slip.Deduction;
                    slip.DaysWorked = entries[u.Id].Where(e => e.Out != null).Select(e => time.LocalDate(e.In)).Distinct().Count();
                    slip.MinutesWorked = entries[u.Id].Sum(Minutes);
                    slip.LeaveDays = leave[u.Id].Sum(l => Days(l, first, last));
                    slip.UnpaidLeaveDays = leave[u.Id].Where(l => l.Type == StaffLeave.Unpaid).Sum(l => Days(l, first, last));
                }
                db.Payslips.RemoveRange(old.Values); // no longer paid this month
                AuditLog.Add(db, http.User, "PayrollCalculated", "Payroll", run.Id, month);
                await db.SaveChangesAsync();
                return Results.Ok(await RunDetail(db, time, first));
            }));

        pay.MapPut("/payroll/{month}/payslips/{id:guid}", async (string month, Guid id, PayslipRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                if (!ManageEndpoints.TryMonth(month, time, out var first)) return Say.Field("month", "Use yyyy-MM.");
                await Work.LockAsync(db, "payroll");
                var run = await db.PayrollRuns.FirstOrDefaultAsync(r => r.Month == first);
                var slip = await db.Payslips.FirstOrDefaultAsync(p => p.Id == id);
                if (run is null || slip is null || slip.RunId != run.Id) return Results.NotFound();
                if (run.Status != PayrollStatus.Draft) return Frozen();
                var check = new Check();
                check.That(Money.IsPrice(body.Extra), "extra", "Enter an amount with at most two decimals.").That(Money.IsPrice(body.Deduction), "deduction", "Enter an amount with at most two decimals.");
                var extraReason = body.Extra > 0 ? check.Text(body.ExtraReason, "extraReason", "Say what the extra amount is for.", 200, 3) : null;
                var deductionReason = body.Deduction > 0 ? check.Text(body.DeductionReason, "deductionReason", "Say what is taken off.", 200, 3) : null;
                if (check.Failed) return check.Result;
                (slip.Extra, slip.ExtraReason, slip.Deduction, slip.DeductionReason) = (body.Extra, extraReason, body.Deduction, deductionReason);
                slip.Net = slip.Salary + slip.Commission + slip.Extra - slip.Deduction;
                db.Entry(run).Property(r => r.CalculatedAt).IsModified = true; // whoever is about to approve must see this change
                AuditLog.Add(db, http.User, "PayslipAdjusted", "Payroll", run.Id, month);
                await db.SaveChangesAsync();
                return Results.Ok(await RunDetail(db, time, first));
            }));

        pay.MapPost("/payroll/{month}/approve", async (string month, PayrollApproveRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                if (!ManageEndpoints.TryMonth(month, time, out var first)) return Say.Field("month", "Use yyyy-MM.");
                await Work.LockAsync(db, "payroll");
                var run = await db.PayrollRuns.Include(r => r.Payslips).FirstOrDefaultAsync(r => r.Month == first);
                if (run is null || run.Payslips.Count == 0) return Say.No("Nothing to approve", "Calculate the month first.");
                if (run.Status != PayrollStatus.Draft) return Frozen();
                if (run.Version != body.Version) return Say.Stale();
                var (_, end) = MonthRange(time, first);
                if (time.UtcNow < end) return Say.No("The month is not over", "Payments that still come in this month count for commission. Approve it after the last day.");
                if (await NeedsRecalculation(db, time, run)) return Say.No("Calculate again first", "Pay or payments changed after this was calculated.");
                if (run.Payslips.FirstOrDefault(p => p.Net < 0) is { } below)
                    return Say.No("Below zero", $"{below.StaffName}'s pay is {Money.Text(below.Net)}. Add an extra amount to bring it to zero, and take it off next month.");
                (run.Status, run.ApprovedBy, run.ApprovedAt) = (PayrollStatus.Approved, http.User.SubjectId(), time.UtcNow);
                AuditLog.Add(db, http.User, "PayrollApproved", "Payroll", run.Id, month);
                await db.SaveChangesAsync();
                return Results.Ok(await RunDetail(db, time, first));
            }));

        pay.MapPost("/payroll/{month}/paid", async (string month, PayrollPaidRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
            await Work.InTransactionAsync(db, async () =>
            {
                if (!ManageEndpoints.TryMonth(month, time, out var first)) return Say.Field("month", "Use yyyy-MM.");
                var check = new Check();
                var on = check.Date(body.On, "on", "When was it paid?");
                check.That(on <= time.Today, "on", "This date is in the future.").That(FinanceOptions.Methods.Contains(body.Method), "method", "Choose how it was paid.");
                if (check.Failed) return check.Result;
                await Work.LockAsync(db, "payroll");
                var run = await db.PayrollRuns.FirstOrDefaultAsync(r => r.Month == first);
                if (run is null || run.Status == PayrollStatus.Draft) return Say.No("Not approved yet", "Approve the month first.");
                if (run.Status == PayrollStatus.Paid) return Say.No("Already paid", "This month is already recorded as paid.");
                if (on < time.LocalDate(run.ApprovedAt!.Value)) return Say.Field("on", "It cannot be paid before it was approved.");
                db.Entry(run).Property(r => r.Version).OriginalValue = body.Version;
                (run.Status, run.PaidBy, run.PaidOn, run.Method) = (PayrollStatus.Paid, http.User.SubjectId(), on, body.Method);
                AuditLog.Add(db, http.User, "PayrollPaid", "Payroll", run.Id, month);
                await db.SaveChangesAsync();
                return Results.Ok(await RunDetail(db, time, first));
            }));

        // Why a commission is what it is: the money received per invoice.
        pay.MapGet("/payroll/{month}/commission/{staffId:guid}", async (string month, Guid staffId, ClinicDbContext db, ClinicTime time, Billing billing) =>
        {
            if (!ManageEndpoints.TryMonth(month, time, out var first)) return Say.Field("month", "Use yyyy-MM.");
            var doctor = await db.Doctors.Where(d => d.UserId == staffId).Select(d => (Guid?)d.Id).FirstOrDefaultAsync();
            var (start, end) = MonthRange(time, first);
            var rows = doctor is null ? [] : (await billing.ReceivedAsync(start, end)).Where(r => r.DoctorId == doctor).ToList();
            var numbers = await BillingEndpoints.InvoiceNumbers(db, rows.Select(r => (Guid?)r.InvoiceId));
            return Results.Ok(rows.Select(r => new { r.InvoiceId, number = numbers.GetValueOrDefault(r.InvoiceId), r.Amount }).OrderBy(r => r.number));
        });

        return app;
    }

    private static DateTimeOffset Minute(DateTimeOffset t) => new(t.Year, t.Month, t.Day, t.Hour, t.Minute, 0, t.Offset);
    private static int Minutes(AttendanceEntry e) => e.Out is { } o ? (int)(o - e.In).TotalMinutes : 0;
    private static int Days(StaffLeave l, DateOnly first, DateOnly last) => (l.To < last ? l.To : last).DayNumber - (l.From > first ? l.From : first).DayNumber + 1;
    public static (DateTimeOffset Start, DateTimeOffset End) MonthRange(ClinicTime time, DateOnly first) => (time.DayRange(first).Start, time.DayRange(first.AddMonths(1)).Start);
    private static IResult Frozen() => Say.No("Already approved", "This month is approved and cannot change. Put a correction into next month's payroll as an extra amount or a deduction.");

    private static async Task<List<AttendanceEntry>> Entries(ClinicDbContext db, ClinicTime time, DateOnly first, Guid? staffId)
    {
        var (start, end) = MonthRange(time, first);
        return await db.Attendance.AsNoTracking().Where(a => !a.Removed && a.In >= start && a.In < end && (staffId == null || a.StaffId == staffId)).OrderByDescending(a => a.In).ToListAsync();
    }

    private static object EntryDto(AttendanceEntry e, ClinicTime time, Dictionary<Guid, string> branches) => new
    {
        e.Id, e.Version, date = time.Date(e.In), @in = time.Time(e.In), @out = e.Out is { } o ? time.Time(o) : null, minutes = Minutes(e), branch = branches[e.BranchId], e.Corrected,
    };

    private static object LeaveDto(StaffLeave l) => new { l.Id, l.Type, from = l.From.ToString("yyyy-MM-dd"), to = l.To.ToString("yyyy-MM-dd"), l.Note };

    private static object TermsDto(PayTerms t, Dictionary<Guid, string> names) => new { from = t.From.ToString("yyyy-MM"), t.MonthlySalary, t.CommissionPercent, by = names.GetValueOrDefault(t.SetBy), t.SetAt };

    private static object SlipDto(Payslip p) => new
    {
        p.Id, p.StaffId, p.StaffName, p.Role, p.Salary, p.CommissionBase, p.CommissionPercent, p.Commission, p.Extra, p.ExtraReason, p.Deduction, p.DeductionReason, p.Net,
        p.DaysWorked, p.MinutesWorked, p.LeaveDays, p.UnpaidLeaveDays,
    };

    /// <summary>The figures are older than the end of the month, or than a change of somebody's pay for it.</summary>
    private static async Task<bool> NeedsRecalculation(ClinicDbContext db, ClinicTime time, PayrollRun run)
    {
        var (_, end) = MonthRange(time, run.Month);
        return run.Status == PayrollStatus.Draft && ((run.CalculatedAt < end && time.UtcNow >= end) || await db.PayTerms.AnyAsync(t => t.From <= run.Month && t.SetAt > run.CalculatedAt));
    }

    private static async Task<object> RunDetail(ClinicDbContext db, ClinicTime time, DateOnly first)
    {
        var run = await db.PayrollRuns.AsNoTracking().Include(r => r.Payslips).FirstOrDefaultAsync(r => r.Month == first);
        var (_, end) = MonthRange(time, first);
        if (run is null) return new { month = first.ToString("yyyy-MM"), status = "None", over = time.UtcNow >= end, payslips = Array.Empty<object>(), total = 0m };
        var names = await Clinical.StaffNames(db);
        return new
        {
            month = first.ToString("yyyy-MM"), status = run.Status.ToString(), run.Version, over = time.UtcNow >= end, run.CalculatedAt, recalculate = await NeedsRecalculation(db, time, run),
            approvedBy = run.ApprovedBy is { } a ? names.GetValueOrDefault(a) : null, run.ApprovedAt, paidBy = run.PaidBy is { } p ? names.GetValueOrDefault(p) : null,
            paidOn = run.PaidOn?.ToString("yyyy-MM-dd"), run.Method,
            payslips = run.Payslips.OrderBy(s => s.StaffName).Select(SlipDto), total = run.Payslips.Sum(s => s.Net),
        };
    }

    private static async Task<IResult> SaveEntry(Guid? id, AttendanceRequest body, HttpContext http, ClinicDbContext db, ClinicTime time)
    {
        var check = new Check();
        var day = check.Date(body.Date, "date");
        check.That(Validation.TryTime(body.In, out var from), "in", "Enter the start, like 09:00.");
        var hasEnd = !string.IsNullOrWhiteSpace(body.Out);
        TimeOnly to = default;
        check.That(!hasEnd || Validation.TryTime(body.Out, out to), "out", "Enter the end, like 17:00.").That(hasEnd || day == time.Today, "out", "Enter the end.");
        var reason = check.Text(body.Reason, "reason", "Say why it is corrected.", 300, 5);
        if (check.Failed) return check.Result;
        var start = time.ToUtc(day, from);
        // An end earlier than the start means the next morning.
        DateTimeOffset? end = hasEnd ? time.ToUtc(to <= from ? day.AddDays(1) : day, to) : null;
        check.That(start <= time.UtcNow, "in", "This is in the future.").That(end is null || end <= time.UtcNow, "out", "This is in the future.")
            .That(end is null || end - start <= TimeSpan.FromHours(18), "out", "More than 18 hours: check the times.");
        var e = id is { } known ? await db.Attendance.FirstOrDefaultAsync(a => a.Id == known && !a.Removed) : new AttendanceEntry { StaffId = body.StaffId };
        if (e is null) return Results.NotFound();
        if (id is null) check.That(await db.StaffUsers.AnyAsync(u => u.Id == body.StaffId && u.Active), "staffId", "Choose a person.");
        if (check.Failed) return check.Result;
        if (id is null)
        {
            if (await Work.BranchAsync(db, body.BranchId, body.StaffId) is not { } branch) return Say.Field("branchId", "Choose a branch.");
            e.BranchId = branch;
            db.Attendance.Add(e);
        }
        else db.Entry(e).Property(x => x.Version).OriginalValue = body.Version;
        db.AttendanceChanges.Add(new AttendanceChange { EntryId = e.Id, OldIn = id is null ? null : e.In, OldOut = e.Out, NewIn = start, NewOut = end, Reason = reason, By = http.User.SubjectId(), At = time.UtcNow });
        (e.In, e.Out, e.Corrected) = (start, end, true);
        AuditLog.Add(db, http.User, "AttendanceCorrected", "Attendance", e.Id);
        try { return await Work.SaveAsync(db) ?? Results.Ok(new { e.Id }); }
        catch (DbUpdateException ex) when (Work.IsOverlap(ex) || Work.IsUnique(ex)) { return Say.Field("in", "This overlaps another entry of the same person."); }
    }
}
