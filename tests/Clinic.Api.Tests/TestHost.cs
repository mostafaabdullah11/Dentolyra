using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Clinic.Api.Services;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Clinic.Api.Tests;

/// <summary>TEST DOUBLE of the language model: records the prompt and returns a scripted answer.</summary>
public sealed class FakeAssistantModel : Clinic.Api.Services.Assistant.IAssistantModel
{
    public string Name => "test-double";
    public bool IsAvailable { get; set; } = true;
    public string NextAnswer { get; set; } = "{}";
    public string? LastPrompt { get; private set; }
    public string? Runtime { get; set; }
    public Exception? Fail { get; set; }
    public Task<string> CompleteAsync(string system, string user, CancellationToken ct, Clinic.Api.Services.Assistant.OutputFormat? format = null)
    {
        LastPrompt = system + Environment.NewLine + user;
        return Fail is { } ex ? Task.FromException<string>(ex) : Task.FromResult(NextAnswer);
    }
}

/// <summary>TEST DOUBLE of the speech model: returns a scripted transcript.</summary>
public sealed class FakeSpeechModel : Clinic.Api.Services.Speech.ISpeechModel
{
    public string Name => "speech-double";
    public bool IsAvailable { get; set; } = true;
    public Clinic.Api.Services.Speech.SpeechResult Next { get; set; } = new([], null);
    public Exception? Fail { get; set; }
    public string? LastLanguage { get; private set; }
    public Clinic.Api.Services.Speech.SpeechPurpose LastPurpose { get; private set; }
    public Task<Clinic.Api.Services.Speech.SpeechResult> TranscribeAsync(float[] samples, string language, Clinic.Api.Services.Speech.SpeechPurpose purpose, CancellationToken ct)
    {
        (LastLanguage, LastPurpose) = (language, purpose);
        return Fail is { } ex ? Task.FromException<Clinic.Api.Services.Speech.SpeechResult>(ex) : Task.FromResult(Next);
    }
}

/// <summary>Captures emails so tests can read one-time codes (no real email).</summary>
public sealed class CapturingEmailSender : IEmailSender
{
    public ConcurrentQueue<EmailMessage> Sent { get; } = new();

    public Task SendAsync(string to, string subject, string body)
    {
        Sent.Enqueue(new EmailMessage(to, subject, body, DateTimeOffset.UtcNow));
        return Task.CompletedTask;
    }

    public string LatestCode(string to) =>
        Regex.Match(Sent.Reverse().First(m => m.To == to).Body, @"\b(\d{6})\b").Groups[1].Value;
}

/// <summary>
/// Real API + real PostgreSQL (database dental_clinic_test, recreated and seeded once per run).
/// </summary>
public class ClinicApiFactory : WebApplicationFactory<Program>
{
    /// <summary>TEST ONLY: a fixed vault master key (base64 of 32 bytes).</summary>
    public const string TestVaultKey = "hAJflQSR/ZNYnMDjKfBTpC+5zkQQ6xK+v0/GuMyl3p4=";
    /// <summary>With CLINIC_TEST_DATABASE (a name ending in _test) parts of the suite can run side by side, each on a database of its own.</summary>
    public static readonly string TestConnection = $"Host=localhost;Port=5432;Database={System.Environment.GetEnvironmentVariable("CLINIC_TEST_DATABASE") ?? "dental_clinic_test"};Username=dental_clinic;Password=dental_clinic_dev_only;Include Error Detail=true";
    public CapturingEmailSender Email { get; } = new();
    /// <summary>TEST DOUBLE ONLY: the product itself uses the real local model or reports "not available".</summary>
    public FakeAssistantModel Assistant { get; } = new();
    public FakeSpeechModel Speech { get; } = new();
    protected virtual bool Reset => true;
    protected virtual bool Demo => true;
    protected virtual string Connection => TestConnection;
    protected virtual string Environment => "Testing";
    protected virtual int AuthPerMinute => 1000;

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment(Environment);
        builder.UseSetting("ConnectionStrings:Clinic", Connection);
        builder.UseSetting("Otp:HashKey", "TEST-ONLY-otp-hash-key-for-dental-clinic-integration");
        builder.UseSetting("Storage:CurrentKey", "test-1");
        builder.UseSetting("Storage:Keys:test-1", TestVaultKey);
        builder.UseSetting("Sessions:CookieSecure", "SameAsRequest");
        builder.UseSetting("Database:MigrateOnStartup", "true");
        builder.UseSetting("Database:ResetOnStartup", Reset ? "true" : "false");
        builder.UseSetting("Database:SeedDemoData", Demo ? "true" : "false");
        builder.UseSetting("Clinic:DemoMode", Demo ? "true" : "false"); // synthetic data only; Production refuses demo accounts without it
        builder.UseSetting("Notices:Enabled", "false"); // tests run the outbox themselves
        builder.UseSetting("RateLimits:AuthPerMinute", AuthPerMinute.ToString());
        builder.UseSetting("RateLimits:OtpPerMinute", "1000");
        builder.UseSetting("RateLimits:BookingPerMinute", "1000");
        builder.UseSetting("RateLimits:PublicPerMinute", "1000");
        builder.UseSetting("RateLimits:SearchPerMinute", "1000");
        builder.UseSetting("RateLimits:SpeechPerMinute", "1000");
        builder.UseSetting("DataProtection:KeysPath", Path.Combine(Path.GetTempPath(), "dental-clinic-test-keys"));
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<IEmailSender>();
            s.AddSingleton<IEmailSender>(Email);
            s.RemoveAll<Clinic.Api.Services.Assistant.IAssistantModel>();
            s.AddSingleton<Clinic.Api.Services.Assistant.IAssistantModel>(Assistant);
            s.RemoveAll<Clinic.Api.Services.Speech.ISpeechModel>();
            s.AddSingleton<Clinic.Api.Services.Speech.ISpeechModel>(Speech);
        });
    }

    /// <summary>A browser-like client: keeps cookies and sends the CSRF header.</summary>
    public Api Client()
    {
        var http = CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true, BaseAddress = new Uri("http://localhost") });
        http.DefaultRequestHeaders.Add("X-Requested-With", "DentalClinic");
        return new Api(http, this);
    }

    public async Task<Api> Staff(string email)
    {
        var api = Client();
        var res = await api.Post("/api/auth/staff/login", new { email, password = Seeder.DemoPassword });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return api;
    }

    private static int _arrivals;

    /// <summary>
    /// Test setup: the day of the visit has come. Check-in is only possible on the day of the appointment, and tests book days
    /// ahead (today may have no free time when they run), so this moves the booking to today and returns its new version.
    /// </summary>
    public async Task<uint> DayOfVisit(Guid appointmentId)
    {
        using var scope = Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var time = scope.ServiceProvider.GetRequiredService<Clinic.Domain.ClinicTime>();
        // One second each, just after midnight: these never overlap each other or a bookable time.
        var start = time.DayRange(time.Today).Start.AddSeconds(Interlocked.Increment(ref _arrivals) * 2);
        var a = await db.Appointments.FindAsync(appointmentId);
        (a!.StartsAt, a.EndsAt) = (start, start.AddSeconds(1));
        await db.SaveChangesAsync();
        return a.Version;
    }

    public Task<Api> Doctor() => Staff(Tests.Demo.Layla);
    public Task<Api> Reception() => Staff(Tests.Demo.Sara);

    public async Task<Api> Patient(string email)
    {
        // Test setup: earlier tests may have signed in with this email within the resend cooldown.
        // Clear old challenges so a fresh code is issued (the cooldown itself is tested separately).
        using (var scope = Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
            await Microsoft.EntityFrameworkCore.EntityFrameworkQueryableExtensions.ExecuteDeleteAsync(db.OtpChallenges.Where(c => c.Email == email));
        }
        var api = Client();
        Assert.Equal(HttpStatusCode.Accepted, (await api.Post("/api/auth/patient/request-code", new { email })).StatusCode);
        var res = await api.Post("/api/auth/patient/verify", new { email, code = Email.LatestCode(email) });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return api;
    }
}

/// <summary>Second host on the same DB without reset (used for low-rate-limit and production-mode checks).</summary>
public sealed class StrictRateLimitFactory : ClinicApiFactory
{
    protected override bool Reset => false;
    protected override int AuthPerMinute => 3;
}

public sealed class ProductionFactory : ClinicApiFactory
{
    protected override bool Reset => false;
    protected override string Environment => "Production";
}

public static class Demo
{
    public const string Layla = "layla.ahmed@dentalclinic.test";
    public const string Omar = "omar.ali@dentalclinic.test";
    public const string Sara = "sara.ahmed@dentalclinic.test";
    public const string MayaEmail = "maya@example.test";
}

public sealed class Api(HttpClient http, ClinicApiFactory factory)
{
    public HttpClient Http { get; } = http;
    public ClinicApiFactory Factory { get; } = factory;

    public Task<HttpResponseMessage> Get(string url) => Http.GetAsync(url);
    public Task<HttpResponseMessage> Post(string url, object? body = null) => Http.PostAsJsonAsync(url, body ?? new { });
    public Task<HttpResponseMessage> Put(string url, object body) => Http.PutAsJsonAsync(url, body);

    public async Task<JsonElement> Json(string url)
    {
        var res = await Http.GetAsync(url);
        Assert.True(res.IsSuccessStatusCode, $"GET {url} → {(int)res.StatusCode}: {await res.Content.ReadAsStringAsync()}");
        return await res.Content.ReadFromJsonAsync<JsonElement>();
    }

    public static async Task<JsonElement> Body(HttpResponseMessage res) => await res.Content.ReadFromJsonAsync<JsonElement>();
}

[CollectionDefinition("db")]
public sealed class DbCollection : ICollectionFixture<ClinicApiFactory>;

public static class JsonExt
{
    public static string Str(this JsonElement e, string name) => e.GetProperty(name).ToString();
    public static Guid Id(this JsonElement e, string name = "id") => e.GetProperty(name).GetGuid();
    public static IEnumerable<JsonElement> Items(this JsonElement e) => e.EnumerateArray();
}
