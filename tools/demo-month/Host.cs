using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Assistant;
using Clinic.Api.Services.Speech;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;

namespace DemoMonth;

/// <summary>The clinic's clock while the past weeks are played. It only ever moves forward.</summary>
public sealed class PlayClock(DateTimeOffset start) : TimeProvider
{
    public DateTimeOffset Now { get; private set; } = start.ToUniversalTime();
    public override DateTimeOffset GetUtcNow() => Now;
    public void MoveTo(DateTimeOffset at) { if (at > Now) Now = at.ToUniversalTime(); }
    /// <summary>People need a moment between two clicks; it also keeps every row's time different.</summary>
    public void Tick(int milliseconds = 350) => Now = Now.AddMilliseconds(milliseconds);
}

/// <summary>Nothing is ever really sent while the past is played: letters are kept here, and one-time codes are read from them.</summary>
public sealed class MailCatcher : IEmailSender
{
    private readonly Dictionary<string, string> _last = new(StringComparer.OrdinalIgnoreCase);
    public int Count { get; private set; }

    public Task SendAsync(string to, string subject, string body)
    {
        Count++;
        _last[to] = body;
        return Task.CompletedTask;
    }

    public string CodeFor(string to) => Regex.Match(_last[to], @"\b(\d{6})\b").Groups[1].Value;
}

/// <summary>
/// The clinic's own API, unchanged, inside this program: every booking, visit and payment of the demo goes through the same
/// endpoints, permissions and database rules as in real use. Only the clock, the mailbox and the AI models are replaced.
/// </summary>
public sealed class ClinicHost(string connection, string root, string otpKey, string storageKeyId, IReadOnlyDictionary<string, string> storageKeys, PlayClock clock) : WebApplicationFactory<Program>
{
    public MailCatcher Mail { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing").UseContentRoot(Path.Combine(root, "src", "Clinic.Api"));
        builder.UseSetting("ConnectionStrings:Clinic", connection);
        builder.UseSetting("Otp:HashKey", otpKey);
        builder.UseSetting("Storage:CurrentKey", storageKeyId);
        foreach (var (id, key) in storageKeys) builder.UseSetting($"Storage:Keys:{id}", key);
        builder.UseSetting("Sessions:CookieSecure", "SameAsRequest");
        foreach (var off in new[] { "Database:MigrateOnStartup", "Database:ResetOnStartup", "Database:SeedDemoData", "Notices:Enabled", "Housekeeping:Enabled" }) builder.UseSetting(off, "false");
        foreach (var limit in new[] { "Auth", "Otp", "Booking", "Public", "Search", "Speech" }) builder.UseSetting($"RateLimits:{limit}PerMinute", "1000000"); // the limiter counts real minutes
        builder.ConfigureLogging(l => l.ClearProviders());
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<TimeProvider>();
            s.AddSingleton<TimeProvider>(clock);
            s.RemoveAll<IEmailSender>();
            s.AddSingleton<IEmailSender>(Mail);
            s.RemoveAll<IAssistantModel>();
            s.AddSingleton<IAssistantModel, NoAssistant>();
            s.RemoveAll<ISpeechModel>();
            s.AddSingleton<ISpeechModel, NoSpeech>();
            s.AddTransient<IStartupFilter, SignInDoor>();
            s.ConfigureDbContext<ClinicDbContext>(o => o.AddInterceptors(new PlayedTimes(clock)));
        });
    }

    public Actor Person(string name)
    {
        var http = CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true, BaseAddress = new Uri("http://localhost"), AllowAutoRedirect = false });
        http.DefaultRequestHeaders.Add(CsrfHeaderMiddleware.Header, CsrfHeaderMiddleware.Value);
        http.Timeout = TimeSpan.FromMinutes(2);
        return new Actor(http, clock, name);
    }

    public async Task<T> Db<T>(Func<ClinicDbContext, Task<T>> read)
    {
        await using var scope = Services.CreateAsyncScope();
        return await read(scope.ServiceProvider.GetRequiredService<ClinicDbContext>());
    }

    private sealed class NoAssistant : IAssistantModel
    {
        public string Name => "none";
        public bool IsAvailable => false;
        public string? Runtime => null;
        public Task<string> CompleteAsync(string system, string user, CancellationToken ct, OutputFormat? format = null) => Task.FromException<string>(new InvalidOperationException("No AI is used for the demo data."));
    }

    private sealed class NoSpeech : ISpeechModel
    {
        public string Name => "none";
        public bool IsAvailable => false;
        public Task<SpeechResult> TranscribeAsync(float[] samples, string language, SpeechPurpose purpose, CancellationToken ct) => Task.FromException<SpeechResult>(new InvalidOperationException("No speech model is used for the demo data."));
    }

    /// <summary>
    /// The people of the past sign in here without a password: their own passwords are not known to this program. The door
    /// exists only inside this program, never in the clinic that people open.
    /// </summary>
    private sealed class SignInDoor : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (HttpContext http, RequestDelegate go) =>
            {
                if (!http.Request.Path.StartsWithSegments("/play/sign-in", out var rest)) { await go(http); return; }
                var db = http.RequestServices.GetRequiredService<ClinicDbContext>();
                var id = Guid.Parse(rest.Value!.Trim('/'));
                var u = await db.StaffUsers.AsNoTracking().Include(x => x.Doctor).FirstAsync(x => x.Id == id);
                var extra = new List<Claim>();
                if (u.Doctor is { } d) extra.Add(new(ClinicClaims.DoctorId, d.Id.ToString()));
                if (u.CanProvisionStaff) extra.Add(new(ClinicClaims.CanProvision, "true"));
                await AuthSetup.SignInAsync(http, db, http.RequestServices.GetRequiredService<ClinicTime>(), "Staff", u.Id, u.Role, u.FullName, TimeSpan.FromHours(15), extra);
                http.Response.StatusCode = StatusCodes.Status204NoContent;
            });
            next(app);
        };
    }

    /// <summary>Some rows take their time from the computer's clock when they are made. In a played week that would be wrong.</summary>
    private sealed class PlayedTimes(PlayClock clock) : SaveChangesInterceptor
    {
        private static readonly HashSet<string> Names =
            ["CreatedAt", "VerifiedAt", "ChangedAt", "At", "RecordedAt", "OpenedAt", "UpdatedAt", "GrantedAt", "CompletedAt", "GeneratedAt", "PublishedAt", "RequestedAt", "LastMessageAt", "SentAt"];

        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData e, InterceptionResult<int> result, CancellationToken ct = default)
        {
            var real = DateTimeOffset.UtcNow;
            if (e.Context is { } db && (real - clock.Now).Duration() > TimeSpan.FromSeconds(30))
                foreach (var row in db.ChangeTracker.Entries().Where(x => x.State == EntityState.Added))
                    foreach (var p in row.Properties)
                        if (p.CurrentValue is DateTimeOffset at && Names.Contains(p.Metadata.Name) && (at - real).Duration() < TimeSpan.FromSeconds(20)) p.CurrentValue = clock.Now;
            return base.SavingChangesAsync(e, result, ct);
        }
    }
}

/// <summary>The clinic refused something. In a played week that is a mistake in the story, never something to hide.</summary>
public sealed class Refused(string who, string call, int status, string body) : Exception($"{who}: {call} → {status} {body}")
{
    public int Status => status;
    public string Body => body;
}

/// <summary>One signed-in person with a browser of their own.</summary>
public sealed class Actor(HttpClient http, PlayClock clock, string name)
{
    public string Name => name;

    public Task<JsonElement> Get(string url) => Send(HttpMethod.Get, url, null);
    public Task<JsonElement> Post(string url, object? body = null) => Send(HttpMethod.Post, url, JsonContent.Create(body ?? new { }));
    public Task<JsonElement> Put(string url, object body) => Send(HttpMethod.Put, url, JsonContent.Create(body));
    public Task<JsonElement> Upload(string url, MultipartFormDataContent form) => Send(HttpMethod.Post, url, form);

    private async Task<JsonElement> Send(HttpMethod method, string url, HttpContent? content)
    {
        clock.Tick();
        using var request = new HttpRequestMessage(method, url) { Content = content };
        using var response = await http.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        if (!response.IsSuccessStatusCode) throw new Refused(name, $"{method} {url}", (int)response.StatusCode, text.Length > 900 ? text[..900] : text);
        return text.Length > 0 && response.Content.Headers.ContentType?.MediaType?.Contains("json") == true ? JsonDocument.Parse(text).RootElement.Clone() : default;
    }

    public static StreamContent File(byte[] bytes, string type) => new(new MemoryStream(bytes)) { Headers = { ContentType = new MediaTypeHeaderValue(type) } };
}

public static class Json
{
    public static Guid Id(this JsonElement e, string name = "id") => e.GetProperty(name).GetGuid();
    public static string? Str(this JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind != JsonValueKind.Null ? v.ToString() : null;
    public static decimal Num(this JsonElement e, string name) => e.GetProperty(name).GetDecimal();
    public static uint Version(this JsonElement e) => e.GetProperty("version").GetUInt32();
}
