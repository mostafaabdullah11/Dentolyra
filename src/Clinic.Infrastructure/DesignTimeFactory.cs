using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Clinic.Infrastructure;

/// <summary>
/// Used only by `dotnet ef` so tooling never runs the app's startup (migrate/seed). It works on the test database:
/// the clinic's own database changes only through start-clinic.ps1, after a backup.
/// </summary>
public sealed class DesignTimeFactory : IDesignTimeDbContextFactory<ClinicDbContext>
{
    public ClinicDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<ClinicDbContext>()
            .UseNpgsql(Environment.GetEnvironmentVariable("ConnectionStrings__Clinic")
                ?? "Host=localhost;Port=5432;Database=dental_clinic_test;Username=dental_clinic;Password=dental_clinic_dev_only")
            .Options);
}
