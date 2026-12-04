using System.Threading.RateLimiting;
using Clinic.Api.Auth;
using Clinic.Api.Endpoints;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;

var connectionString = config.GetConnectionString("Clinic");
if (string.IsNullOrWhiteSpace(connectionString))
    throw new InvalidOperationException("ConnectionStrings:Clinic is not configured.");

var otpKey = config["Otp:HashKey"];
if (string.IsNullOrWhiteSpace(otpKey) || otpKey.Length < 32)
    throw new InvalidOperationException("Otp:HashKey must be configured with at least 32 characters (environment variable Otp__HashKey).");

builder.Services.AddProblemDetails();
builder.Services.AddClinicDatabase(connectionString);
builder.Services.AddClinicAuth(config);
builder.Services.Configure<OtpOptions>(config.GetSection(OtpOptions.Section));
var zone = ClinicTime.FindZone(config["Clinic:TimeZone"] ?? "Africa/Cairo");
if (config["Dev:ClockStartsAt"] is { Length: > 0 } clockStart)
{
    if (!builder.Environment.IsDevelopment())
        throw new InvalidOperationException("Dev:ClockStartsAt is a development/E2E setting and is refused outside Development.");
    builder.Services.AddSingleton<TimeProvider>(ShiftedTimeProvider.StartingAt(TimeOnly.Parse(clockStart), zone));
}
else builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton(sp => new ClinicTime(zone, sp.GetRequiredService<TimeProvider>()));
builder.Services.AddScoped<OtpService>();
builder.Services.AddScoped<Scheduling>();
// AI clinical assistant: local open-weights model only (no external API, no paid service).
builder.Services.Configure<Clinic.Api.Services.Assistant.AssistantOptions>(config.GetSection(Clinic.Api.Services.Assistant.AssistantOptions.Section));
builder.Services.AddSingleton<Clinic.Api.Services.Assistant.IAssistantModel, Clinic.Api.Services.Assistant.LocalLlamaModel>();

// Session cookies survive an API restart because the encryption keys are persisted locally.
builder.Services.AddDataProtection()
    .SetApplicationName("DentalClinic")
    .PersistKeysToFileSystem(new DirectoryInfo(config["DataProtection:KeysPath"]
        ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DentalClinic", "keys")));

var devMailbox = builder.Environment.IsDevelopment() && config.GetValue<bool>("Dev:Mailbox");
if (devMailbox) builder.Services.AddSingleton<DevMailbox>().AddSingleton<IEmailSender>(sp => sp.GetRequiredService<DevMailbox>());
else builder.Services.AddSingleton<IEmailSender, UnconfiguredEmailSender>();

// Rate limits: sign-in and OTP per client IP; searches per user.
var limits = config.GetSection("RateLimits");
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.OnRejected = async (ctx, ct) =>
        await ctx.HttpContext.Response.WriteAsJsonAsync(new { title = "Too many requests", detail = "Please wait a moment and try again." }, ct);
    RateLimitPartition<string> PerIp(HttpContext h, int permits) =>
        RateLimitPartition.GetFixedWindowLimiter(h.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = permits, Window = TimeSpan.FromMinutes(1) });
    o.AddPolicy("auth", h => PerIp(h, limits.GetValue("AuthPerMinute", 10)));
    o.AddPolicy("otp", h => PerIp(h, limits.GetValue("OtpPerMinute", 10)));
    o.AddPolicy("public", h => PerIp(h, limits.GetValue("PublicPerMinute", 120)));
    o.AddPolicy("search", h => RateLimitPartition.GetFixedWindowLimiter(h.User.Identity?.Name ?? h.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = limits.GetValue("SearchPerMinute", 120), Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();

// Development/e2e: apply migrations and seed synthetic demo data automatically.
if (config.GetValue<bool>("Database:MigrateOnStartup"))
{
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
    var dbName = new Npgsql.NpgsqlConnectionStringBuilder(connectionString).Database ?? "";
    if (config.GetValue<bool>("Database:ResetOnStartup"))
    {
        // Safety: only throwaway databases may be wiped.
        if (!(dbName.EndsWith("_e2e") || dbName.EndsWith("_test")))
            throw new InvalidOperationException($"Refusing to reset database '{dbName}'. Only *_e2e or *_test databases can be reset.");
        await db.Database.EnsureDeletedAsync();
    }
    await db.Database.MigrateAsync();
    if (config.GetValue<bool>("Database:SeedDemoData"))
        await Seeder.SeedAsync(db, scope.ServiceProvider.GetRequiredService<ClinicTime>());
}

app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseMiddleware<CsrfHeaderMiddleware>();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

app.MapHealthEndpoints();
app.MapAuthEndpoints();
app.MapPublicEndpoints();
app.MapPatientEndpoints();
app.MapAppointmentEndpoints();
app.MapDoctorEndpoints();
app.MapClinicalEndpoints();
app.MapPortalEndpoints();
app.MapAssistantEndpoints();
if (devMailbox) app.MapDevMailbox();

app.Run();

/// <summary>Exposed for WebApplicationFactory integration tests.</summary>
public partial class Program;
