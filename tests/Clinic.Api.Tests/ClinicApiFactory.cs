using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Clinic.Api.Tests;

/// <summary>
/// Test host. No database is required: Phase 0 endpoints under test never open a connection.
/// </summary>
public abstract class ClinicApiFactoryBase(string environment) : WebApplicationFactory<Program>
{
    public const string TestSigningKey = "TEST-ONLY-signing-key-for-dental-clinic-integration-tests";

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment(environment);
        builder.UseSetting("ConnectionStrings:Clinic", "Host=127.0.0.1;Port=1;Database=unused;Username=unused;Password=unused");
        builder.UseSetting("Auth:JwtSigningKey", TestSigningKey);
        builder.UseSetting("Auth:EnableDevLogin", "true");
    }
}

public sealed class ClinicApiFactory() : ClinicApiFactoryBase("Development");

/// <summary>Production environment with EnableDevLogin=true, to prove the environment gate holds.</summary>
public sealed class ProductionApiFactory() : ClinicApiFactoryBase("Production");
