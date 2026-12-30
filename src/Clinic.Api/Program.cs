using System.Threading.RateLimiting;
using Clinic.Api.Auth;
using Clinic.Api.Endpoints;
using Clinic.Api.Endpoints.Business;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;
builder.WebHost.ConfigureKestrel(k => k.AddServerHeader = false); // do not advertise the server software

var connectionString = config.GetConnectionString("Clinic");
if (string.IsNullOrWhiteSpace(connectionString))
    throw new InvalidOperationException("ConnectionStrings:Clinic is not configured.");

var otpKey = config["Otp:HashKey"];
if (string.IsNullOrWhiteSpace(otpKey) || otpKey.Length < 32)
    throw new InvalidOperationException("Otp:HashKey must be configured with at least 32 characters (environment variable Otp__HashKey).");

// Encrypted file vault (Phase 4): master keys come from configuration, never from the database. Outside Development
// the API refuses to start without one, so images and scans are never stored unencrypted by accident.
var vaultOptions = config.GetSection("Storage").Get<FileVaultOptions>() ?? new FileVaultOptions();
var vault = new FileVault(vaultOptions);
if (!vault.Configured && !builder.Environment.IsDevelopment())
    throw new InvalidOperationException("Storage:Keys and Storage:CurrentKey must be configured (environment variables Storage__CurrentKey and Storage__Keys__<id> = base64 of 32 random bytes).");
builder.Services.AddSingleton(vault);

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
builder.Services.AddSingleton<Clinic.Api.Services.RequestTimings>();
builder.Services.AddScoped<OtpService>();
builder.Services.AddScoped<Scheduling>();
builder.Services.AddScoped<Clinic.Api.Services.Business.Billing>();
// AI clinical assistant: the local open-weights model unless a server is configured (Assistant:Provider). Nothing is sent
// to another computer without an explicit, recorded approval in the configuration.
builder.Services.Configure<Clinic.Api.Services.Assistant.AssistantOptions>(config.GetSection(Clinic.Api.Services.Assistant.AssistantOptions.Section));
builder.Services.AddSingleton<Clinic.Api.Services.Assistant.IAssistantModel>(sp =>
{
    var options = sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<Clinic.Api.Services.Assistant.AssistantOptions>>().Value;
    return options.UsesServer ? ActivatorUtilities.CreateInstance<Clinic.Api.Services.Assistant.OpenAiCompatibleModel>(sp)
        : string.Equals(options.Provider, "Local", StringComparison.OrdinalIgnoreCase) ? ActivatorUtilities.CreateInstance<Clinic.Api.Services.Assistant.LocalLlamaModel>(sp)
        : throw new InvalidOperationException("Assistant:Provider must be \"Local\" or \"OpenAiCompatible\".");
});
builder.Services.AddSingleton<Clinic.Api.Services.Assistant.InferenceGate>();
// Voice input: local speech-to-text only; recordings are never stored.
builder.Services.Configure<Clinic.Api.Services.Speech.SpeechOptions>(config.GetSection(Clinic.Api.Services.Speech.SpeechOptions.Section));
builder.Services.AddSingleton<Clinic.Api.Services.Speech.ISpeechModel, Clinic.Api.Services.Speech.LocalWhisperModel>();

// Cookie encryption keys live in the clinic database, so every API instance (and a restored backup) shares them.
builder.Services.AddDataProtection()
    .SetApplicationName("DentalClinic")
    .PersistKeysToDbContext<ClinicDbContext>();

builder.Services.AddExceptionHandler<ClinicExceptionHandler>();
builder.Services.AddHostedService<Housekeeping>();
builder.Services.AddHostedService<Notices>();
if (config["Clinic:PublicUrl"] is { Length: > 0 } publicUrl && !(Uri.TryCreate(publicUrl, UriKind.Absolute, out var parsed) && parsed.Scheme is "https" or "http"))
    throw new InvalidOperationException("Clinic:PublicUrl must be the full address patients open at home, for example https://clinic.example.");
builder.Services.AddHostedService<Clinic.Api.Services.QueryWarmup>();

// Backups by the API itself (Backup:Folder, Backup:Passphrase); a server with its own nightly job leaves them empty.
builder.Services.AddSingleton<ClinicBackups>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<ClinicBackups>());

// Email: use the connected mailbox unless configured for SMTP or an isolated local test inbox.
builder.Services.Configure<EmailOptions>(config.GetSection(EmailOptions.Section));
var emailOptions = config.GetSection(EmailOptions.Section).Get<EmailOptions>() ?? new EmailOptions();
if (emailOptions.Provider == "Smtp")
{
    if (emailOptions.SmtpProblem() is { } problem) throw new InvalidOperationException(problem);
    builder.Services.AddSingleton<IEmailSender, SmtpEmailSender>();
}
else if (emailOptions.Provider == "Folder")
{
    // Writes one-time codes to disk, so it is refused where real people sign in.
    if (builder.Environment.IsProduction()) throw new InvalidOperationException("Email:Provider 'Folder' is for local previews and automated tests and is refused in Production.");
    if (string.IsNullOrWhiteSpace(emailOptions.Folder)) throw new InvalidOperationException("Email:Folder is required when Email:Provider is Folder.");
    builder.Services.AddSingleton<IEmailSender, FolderEmailSender>();
}
else if (emailOptions.Provider is "None" or "") builder.Services.AddSingleton<IEmailSender, ClinicMail>();
else throw new InvalidOperationException($"Email:Provider '{emailOptions.Provider}' is not supported (use None or Smtp).");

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
    o.AddPolicy("booking", h => PerIp(h, limits.GetValue("BookingPerMinute", 10)));
    o.AddPolicy("public", h => PerIp(h, limits.GetValue("PublicPerMinute", 120)));
    o.AddPolicy("speech", h => RateLimitPartition.GetFixedWindowLimiter(h.User.Identity?.Name ?? h.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = limits.GetValue("SpeechPerMinute", 20), Window = TimeSpan.FromMinutes(1) }));
    o.AddPolicy("search", h => RateLimitPartition.GetFixedWindowLimiter(h.User.Identity?.Name ?? h.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = limits.GetValue("SearchPerMinute", 120), Window = TimeSpan.FromMinutes(1) }));
});

// Demo accounts have a published password: outside Development they are created only when the server is openly a demo.
if (config.GetValue<bool>("Database:SeedDemoData") && builder.Environment.IsProduction() && !config.GetValue<bool>("Clinic:DemoMode"))
    throw new InvalidOperationException("Database:SeedDemoData creates demo accounts with a known password. In Production it also needs Clinic:DemoMode=true (a staging or demo server without real patients).");

var app = builder.Build();

// Private deployments must never run on a staging volume, even when seeding is disabled.
var rejectDemo = config.GetValue<bool>("Clinic:RejectDemoData");
if (rejectDemo)
{
    if (config.GetValue<bool>("Clinic:DemoMode") || config.GetValue<bool>("Database:SeedDemoData") || config.GetValue<bool>("Database:ResetOnStartup"))
        throw new InvalidOperationException("Clinic:RejectDemoData forbids demo mode, seeding and database resets.");
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
    if (await GoLive.StageBeforeMigrationAsync(db) == ClinicStage.Demo)
        throw new InvalidOperationException("Clinic:RejectDemoData refuses a demonstration database. Use a separate volume.");
}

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
    // Development settings have published keys and may bring unfinished migrations, so they never touch a clinic in real use.
    if (app.Environment.IsDevelopment() && await GoLive.StageBeforeMigrationAsync(db) == ClinicStage.Live)
        throw new InvalidOperationException($"Database '{dbName}' belongs to a clinic in real use. Start it with start-clinic.ps1. For development, use another database: without ConnectionStrings__Clinic it is dental_clinic_demo.");
    // An update that changes the database of a running clinic starts with a backup of how it was.
    var backups = app.Services.GetRequiredService<ClinicBackups>();
    if (backups.Configured && await db.Database.CanConnectAsync() && (await db.Database.GetAppliedMigrationsAsync()).Any() && (await db.Database.GetPendingMigrationsAsync()).Any())
        await backups.RunAsync();
    await db.Database.MigrateAsync();
    if (config.GetValue<bool>("Database:SeedDemoData"))
    {
        var clinicTime = scope.ServiceProvider.GetRequiredService<ClinicTime>();
        await Seeder.SeedAsync(db, clinicTime, vault);
        await SeedBusiness.SeedAsync(db, clinicTime);
        await SeedPatientServices.SeedAsync(db, clinicTime);
    }
}

if (rejectDemo)
{
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
    if (await GoLive.StageAsync(db) == ClinicStage.Demo)
        throw new InvalidOperationException("Clinic:RejectDemoData refuses a demo after migration.");
}

// The address connected in the app. Read again regularly by Notices, so a database that is not up yet is no problem.
if (app.Services.GetRequiredService<IEmailSender>() is ClinicMail clinicMail)
{
    using var scope = app.Services.CreateScope();
    try { await clinicMail.LoadAsync(scope.ServiceProvider.GetRequiredService<ClinicDbContext>()); }
    catch (Exception ex) when (ex is Npgsql.NpgsqlException or InvalidOperationException) { app.Logger.LogWarning("The clinic's email address could not be read yet: {Error}", ex.GetType().Name); }
}

// Behind a TLS reverse proxy (staging/production compose): trust X-Forwarded-* so HTTPS and client IPs are seen correctly.
if (config.GetValue<bool>("Proxy:TrustForwardedHeaders"))
{
    var fwd = new Microsoft.AspNetCore.Builder.ForwardedHeadersOptions
    {
        ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor | Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto,
    };
    fwd.KnownIPNetworks.Clear(); // the proxy runs on the private container network
    fwd.KnownProxies.Clear();
    app.UseForwardedHeaders(fwd);
}
if (!app.Environment.IsDevelopment()) app.UseHsts();
app.UseMiddleware<SecurityHeadersMiddleware>();
app.UseMiddleware<Clinic.Api.Services.RequestTimingMiddleware>();
app.UseExceptionHandler();
app.UseStatusCodePages();

// Single deployable unit: when the built web app is in wwwroot, the API serves it (no separate web server needed).
var spaIndex = app.Environment.WebRootPath is { } webRoot ? Path.Combine(webRoot, "index.html") : null;
var serveSpa = spaIndex is not null && File.Exists(spaIndex);
if (serveSpa) app.UseStaticFiles();

app.UseMiddleware<CsrfHeaderMiddleware>();
app.UseAuthentication();
app.UseMiddleware<MustChangePasswordMiddleware>();
app.UseAuthorization();
app.UseRateLimiter();

app.MapHealthEndpoints();
app.MapOperationsEndpoints();
app.MapSystemEndpoints();
app.MapAuthEndpoints();
app.MapTwoStepEndpoints();
app.MapPublicEndpoints();
app.MapPatientEndpoints();
app.MapAppointmentEndpoints();
app.MapSchedulingEndpoints();
app.MapDoctorEndpoints();
app.MapClinicalEndpoints();
app.MapDrugEndpoints();
app.MapSpecialtyEndpoints();
app.MapPortalEndpoints();
app.MapChairEndpoints();
app.MapFormEndpoints();
app.MapMessageEndpoints();
app.MapAssistantEndpoints();
app.MapSpeechEndpoints();
app.MapRecordQuestionEndpoints();
app.MapAuditEndpoints();
app.MapCatalogEndpoints();
app.MapTemplateEndpoints();
app.MapPlanEndpoints();
app.MapDocumentEndpoints();
app.MapScanEndpoints();
app.MapImageEndpoints();
app.MapImageAnnotationEndpoints();
app.MapImageShareEndpoints();
app.MapExplanationEndpoints();
app.MapBusinessSharedEndpoints();
app.MapBillingEndpoints();
app.MapInsuranceEndpoints();
app.MapManageEndpoints();
app.MapTeamEndpoints();
app.MapStockEndpoints();
app.MapLabEndpoints();
app.MapEquipmentEndpoints();
app.MapReportEndpoints();
app.MapPatientFinanceEndpoints();
if (serveSpa)
{
    // Client-side routes get index.html; unknown API paths stay 404.
    app.MapFallback(async ctx =>
    {
        if (ctx.Request.Path.StartsWithSegments("/api") || ctx.Request.Path.StartsWithSegments("/dev") || ctx.Request.Path.StartsWithSegments("/metrics"))
        {
            ctx.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
        ctx.Response.ContentType = "text/html; charset=utf-8";
        ctx.Response.Headers.CacheControl = "no-cache";
        await ctx.Response.SendFileAsync(spaIndex!);
    }).AllowAnonymous();
}

app.Run();

/// <summary>Exposed for WebApplicationFactory integration tests.</summary>
public partial class Program;
