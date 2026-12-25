using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints.Business;

/// <summary>Lists and lookups that several business screens share.</summary>
public static class SharedEndpoints
{
    public static IEndpointRouteBuilder MapBusinessSharedEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/business/options", async (HttpContext http, ClinicDbContext db) =>
        {
            var own = http.User.SubjectId();
            return Results.Ok(new
            {
                currency = Money.Currency,
                methods = FinanceOptions.Methods,
                expenseCategories = FinanceOptions.ExpenseCategories,
                stockCategories = StockItem.Categories,
                labWorks = LabOrder.Works,
                equipmentKinds = Equipment.Kinds,
                equipmentRecords = EquipmentRecord.Kinds,
                sterilizationPrograms = SterilizationCycle.Programs,
                leaveTypes = StaffLeave.Types,
                branches = await db.Branches.AsNoTracking().Where(b => b.Active).OrderBy(b => b.Name).Select(b => new { b.Id, b.Name }).ToListAsync(),
                myBranchId = await db.StaffUsers.Where(u => u.Id == own).Select(u => u.BranchId).FirstAsync(),
                doctors = await db.Doctors.AsNoTracking().Where(d => d.Active && d.User.Active).OrderBy(d => d.User.FullName).Select(d => new { d.Id, name = d.User.FullName }).ToListAsync(),
            });
        }).RequireAuthorization(Policies.AnyStaff);

        // Find a patient by name, file number or phone. A doctor finds only their own patients, without the phone number.
        app.MapGet("/api/business/patients", async (string? q, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var term = (q ?? "").Trim().ToLowerInvariant();
            if (term.Length < 2) return Results.Ok(Array.Empty<object>());
            var doctor = http.User.IsDoctor();
            var source = doctor ? Clinical.AccessiblePatients(db, http.User.DoctorId(), time.UtcNow) : db.Patients;
            var rows = await source.AsNoTracking().Where(p => p.FullName.ToLower().Contains(term) || p.Code.ToLower().Contains(term) || (!doctor && p.Phone.Contains(term)))
                .OrderBy(p => p.FullName).Take(10).Select(p => new { p.Id, p.Code, p.FullName, phone = doctor ? null : p.Phone }).ToListAsync();
            return Results.Ok(rows);
        }).RequirePermission(Permissions.BillingView, Permissions.LabManage, Permissions.StockUse).RequireRateLimiting("search");

        // The price list as used on invoices: active items only.
        app.MapGet("/api/business/prices", async (ClinicDbContext db) =>
            Results.Ok(await db.Prices.AsNoTracking().Where(p => p.Active).OrderBy(p => p.Name).Select(p => new { p.Id, p.Name, p.Price }).ToListAsync()))
            .RequirePermission(Permissions.BillingInvoice, Permissions.PricesManage);

        return app;
    }
}
