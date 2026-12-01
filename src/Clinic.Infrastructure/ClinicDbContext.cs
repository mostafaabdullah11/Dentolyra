using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Infrastructure;

/// <summary>
/// PostgreSQL database context. Entities (patients, appointments, visits, ...)
/// are added in later phases together with their migrations.
/// </summary>
public sealed class ClinicDbContext(DbContextOptions<ClinicDbContext> options) : DbContext(options)
{
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("clinic");
        base.OnModelCreating(modelBuilder);
    }
}

public static class InfrastructureServiceCollectionExtensions
{
    public static IServiceCollection AddClinicDatabase(this IServiceCollection services, string connectionString)
    {
        services.AddDbContext<ClinicDbContext>(o => o.UseNpgsql(connectionString));
        return services;
    }
}
