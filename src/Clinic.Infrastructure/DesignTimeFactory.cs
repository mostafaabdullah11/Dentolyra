using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Clinic.Infrastructure;

/// <summary>Used only by `dotnet ef` so tooling never runs the app's startup (migrate/seed).</summary>
public sealed class DesignTimeFactory : IDesignTimeDbContextFactory<ClinicDbContext>
{
    public ClinicDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<ClinicDbContext>()
            .UseNpgsql(Environment.GetEnvironmentVariable("ConnectionStrings__Clinic")
                ?? "Host=localhost;Port=5432;Database=dental_clinic_dev;Username=dental_clinic;Password=dental_clinic_dev_only")
            .Options);
}
