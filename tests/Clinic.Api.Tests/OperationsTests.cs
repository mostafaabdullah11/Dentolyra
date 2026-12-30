using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Clinic.Api.Services.Records;
using Clinic.Infrastructure;
using Clinic.Ops;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Clinic.Api.Tests;

/// <summary>An empty clinic, as on the first day in production: no demo data, its own database.</summary>
public sealed class EmptyClinicFactory : ClinicApiFactory
{
    public string Name { get; } = $"dental_clinic_first_{Guid.NewGuid():N}"[..40];
    public string Url => new NpgsqlConnectionStringBuilder(TestConnection) { Database = Name, Pooling = false }.ConnectionString;
    protected override bool Reset => false;
    protected override bool Demo => false;
    protected override string Connection => Url;
    protected override string Environment => "Production";
}

public sealed class UnsafeDemoFactory : ClinicApiFactory
{
    protected override bool Reset => false;
    protected override string Environment => "Production";
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Clinic:DemoMode", "false");
    }
}

public sealed class MetricsFactory : ClinicApiFactory
{
    public const string Token = "TEST-ONLY-metrics-token";
    protected override bool Reset => false;
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Ops:MetricsToken", Token);
    }
}

public sealed class RetentionTests
{
    [Fact]
    public void Old_archives_go_but_one_per_day_and_one_per_month_stay_and_other_files_are_never_touched()
    {
        var now = new DateTime(2026, 12, 20, 2, 0, 0, DateTimeKind.Utc);
        var files = Enumerable.Range(0, 400).SelectMany(d => new[] { now.AddDays(-d), now.AddDays(-d).AddHours(-1) }).Select(t => $"clinic-{t:yyyyMMdd-HHmmss}.dcbak").Append("clinic-before-move.dcbak").Append("notes.txt").ToList();
        var gone = Nightly.ToDelete(files, now, keepDaily: 14, keepMonthly: 12);
        var left = files.Except(gone).ToList();
        Assert.Contains("clinic-before-move.dcbak", left);
        Assert.Contains("notes.txt", left);
        Assert.Equal(14 + 11 + 2, left.Count); // this month's newest is also the newest day
        for (var d = 0; d < 14; d++) Assert.Contains($"clinic-{now.AddDays(-d):yyyyMMdd-HHmmss}.dcbak", left);
        Assert.Contains("clinic-20260131-020000.dcbak", left);
        Assert.DoesNotContain("clinic-20251231-020000.dcbak", left);
        Assert.Empty(Nightly.ToDelete(left, now, 14, 12));
        // Backups stopped months ago: the last ones are still kept.
        Assert.DoesNotContain("clinic-20250101-020000.dcbak", Nightly.ToDelete(["clinic-20250101-020000.dcbak"], now, 14, 12));
    }
}

[Collection("db")]
public sealed class OperationsTests(ClinicApiFactory f)
{
    private readonly Flow _flow = new(f);

    [Fact]
    public async Task A_new_clinic_starts_with_one_account_that_sets_up_everything_else()
    {
        await using var clinic = new EmptyClinicFactory();
        try
        {
            var visitor = clinic.Client(); // creates and migrates the empty database
            Assert.Empty((await visitor.Json("/api/public/doctors")).Items());
            await Assert.ThrowsAsync<ArgumentException>(() => FirstAccount.CreateAsync(clinic.Url, "Dr. First", "not-an-address", "General Dentistry"));
            var password = await FirstAccount.CreateAsync(clinic.Url, "Dr. First Synthetic", " First@Example.test ", "General Dentistry");
            // Never a second way in.
            await Assert.ThrowsAsync<InvalidOperationException>(() => FirstAccount.CreateAsync(clinic.Url, "Dr. Second", "second@example.test", "General Dentistry"));

            var lead = clinic.Client();
            Assert.Equal(HttpStatusCode.OK, (await lead.Post("/api/auth/staff/login", new { email = "first@example.test", password })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await lead.Json("/api/auth/session").ContinueWith(_ => lead.Get("/api/staff")).Unwrap()).StatusCode); // must choose a password first
            var changed = await lead.Post("/api/auth/staff/change-password", new { currentPassword = password, newPassword = "a-Long-Own-Passphrase-77" });
            Assert.True(changed.IsSuccessStatusCode, await changed.Content.ReadAsStringAsync());
            Assert.Equal(HttpStatusCode.OK, (await lead.Get("/api/staff")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await lead.Get("/api/manage/branches")).StatusCode); // the owner of a small clinic is also its manager

            var type = await lead.Post("/api/services", new { name = "Check-up", description = "First visit", durationMinutes = 30 });
            Assert.True(type.IsSuccessStatusCode, await type.Content.ReadAsStringAsync());
            Assert.Single((await visitor.Json("/api/public/services")).Items());
            Assert.Equal("Dr. First Synthetic", Assert.Single((await visitor.Json("/api/public/doctors")).Items()).Str("name"));
        }
        finally { await new BackupService(ClinicApiFactory.TestConnection).DropDatabaseAsync(clinic.Name); }
    }

    [Fact]
    public void Demo_accounts_are_refused_in_production()
    {
        using var unsafeHost = new UnsafeDemoFactory();
        var ex = Assert.ThrowsAny<Exception>(() => unsafeHost.CreateClient());
        Assert.Contains("DemoMode", ex.ToString());
    }

    [Fact]
    public async Task A_nightly_backup_is_verified_recorded_and_visible_to_the_clinical_lead()
    {
        f.CreateClient().Dispose();
        var dir = Directory.CreateTempSubdirectory("dental-nightly-test");
        try
        {
            var old = Path.Combine(dir.FullName, "clinic-20200101-020000.dcbak");
            var older = Path.Combine(dir.FullName, "clinic-20200101-010000.dcbak");
            File.WriteAllText(old, "x");
            File.WriteAllText(older, "x");
            var file = await Nightly.RunAsync(ClinicApiFactory.TestConnection, "synthetic-test-passphrase-01", dir.FullName, 14, 12, _ => { }, iterations: 100_000);
            Assert.True(File.Exists(file));
            Assert.True(File.Exists(old));
            Assert.False(File.Exists(older)); // a second one of the same day
            var status = await (await f.Doctor()).Json("/api/ops/status");
            Assert.True(status.GetProperty("checks").Items().Single(c => c.Str("name") == "Backup").GetProperty("ok").GetBoolean());
            Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get("/api/ops/status")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Get("/api/ops/status")).StatusCode);
            await using var admin = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(ClinicApiFactory.TestConnection) { Database = "postgres", Pooling = false }.ConnectionString);
            await admin.OpenAsync();
            await using var left = new NpgsqlCommand("SELECT count(*) FROM pg_database WHERE datname LIKE 'dental_clinic_verify_%'", admin);
            Assert.Equal(0L, await left.ExecuteScalarAsync());
        }
        finally { dir.Delete(recursive: true); }
    }

    [Fact]
    public async Task Metrics_need_their_token_and_contain_no_personal_data()
    {
        Assert.Equal(HttpStatusCode.NotFound, (await f.Client().Get("/metrics")).StatusCode);
        await using var host = new MetricsFactory();
        var api = host.Client();
        await api.Get("/api/public/doctors");
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.Get("/metrics")).StatusCode);
        api.Http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "wrong");
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.Get("/metrics")).StatusCode);
        api.Http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", MetricsFactory.Token);
        var text = await (await api.Get("/metrics")).Content.ReadAsStringAsync();
        Assert.Contains("clinic_database_up 1", text);
        Assert.Contains("clinic_last_verified_backup_timestamp_seconds", text);
        Assert.Matches(@"_bucket\{[^}]*le=""\+Inf""", text);
        Assert.DoesNotContain("@", text);
        Assert.DoesNotContain("Layla", text);
        Assert.DoesNotMatch("[0-9a-f]{8}-[0-9a-f]{4}-", text); // route patterns, never ids
    }

    [Fact]
    public async Task A_record_exports_as_fhir_for_its_dentist_and_the_patient_gets_only_what_was_shared()
    {
        var patient = await _flow.NewPatient("Fhir");
        var layla = await f.Doctor();
        await _flow.Visit(layla, await _flow.Book(patient, Flow.LaylaName, 1), Flow.Draft([new { procedure = "Composite filling", tooth = 36, status = "Planned", shared = true }, new { procedure = "Night guard", tooth = (int?)null, status = "Planned", shared = false }]));

        var res = await layla.Get($"/api/doctor/patients/{patient}/fhir");
        Assert.Equal("application/fhir+json", res.Content.Headers.ContentType!.MediaType);
        var bundle = await Api.Body(res);
        Assert.Equal("Bundle", bundle.Str("resourceType"));
        var resources = bundle.GetProperty("entry").Items().Select(e => e.GetProperty("resource")).ToList();
        string[] Types(IEnumerable<JsonElement> r) => [.. r.Select(x => x.Str("resourceType"))];
        foreach (var type in new[] { "Patient", "Practitioner", "Appointment", "Encounter", "Condition", "Observation", "ClinicalImpression", "ServiceRequest" }) Assert.Contains(type, Types(resources));
        // Every reference points at a resource of the bundle, every id is unique, nothing is an empty list.
        var urls = bundle.GetProperty("entry").Items().Select(e => e.Str("fullUrl")).ToHashSet();
        Assert.Equal(resources.Count, urls.Count);
        foreach (var reference in References(bundle)) Assert.Contains(reference, urls);
        Assert.DoesNotContain("[]", bundle.GetRawText());

        // No treating relationship, no export.
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Get($"/api/doctor/patients/{patient}/fhir")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get($"/api/doctor/patients/{patient}/fhir")).StatusCode);

        var email = $"fhir{Guid.NewGuid():N}@example.test";
        Assert.Equal(HttpStatusCode.Created, (await (await f.Reception()).Post($"/api/patients/{patient}/portal-links", new { email, relationship = "Self", identityConfirmed = true })).StatusCode);
        var portal = await f.Patient(email);
        var own = await Api.Body(await portal.Get($"/api/portal/fhir?patientId={patient}"));
        var shared = own.GetProperty("entry").Items().Select(e => e.GetProperty("resource")).ToList();
        foreach (var hidden in new[] { "Observation", "ClinicalImpression", "DocumentReference" }) Assert.DoesNotContain(hidden, Types(shared));
        Assert.Contains("Composite filling", own.GetRawText());
        Assert.DoesNotContain("Night guard", own.GetRawText());
        Assert.DoesNotContain("Synthetic test visit", own.GetRawText());
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Patient(Demo.MayaEmail)).Get($"/api/portal/fhir?patientId={patient}")).StatusCode);
    }

    private static IEnumerable<string> References(JsonElement e) => e.ValueKind switch
    {
        JsonValueKind.Object => e.EnumerateObject().SelectMany(p => p.Name == "reference" && p.Value.ValueKind == JsonValueKind.String ? [p.Value.GetString()!] : References(p.Value)),
        JsonValueKind.Array => e.EnumerateArray().SelectMany(References),
        _ => [],
    };

    [Fact]
    public async Task The_clinical_lead_manages_visit_types()
    {
        var lead = await f.Doctor();
        var name = "Whitening " + Guid.NewGuid().ToString()[..6];
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Post("/api/services", new { name })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Staff(Demo.Omar)).Post("/api/services", new { name })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Post("/api/services", new { name = "x" })).StatusCode);
        var id = (await Api.Body(await lead.Post("/api/services", new { name, description = "Synthetic", durationMinutes = 60 }))).Id();
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Post("/api/services", new { name = name.ToUpperInvariant() })).StatusCode);
        async Task<bool> Offered() => (await f.Client().Json("/api/public/services")).Items().Any(s => s.Id() == id);
        Assert.True(await Offered());
        Assert.Equal(HttpStatusCode.OK, (await lead.Put($"/api/services/{id}", new { active = false })).StatusCode);
        Assert.False(await Offered());
    }

    [Fact]
    public async Task When_a_doctor_changes_branch_their_bookings_take_a_chair_there()
    {
        var b = new Business(f);
        var (manager, reception) = (await b.Manager(), await f.Reception());
        async Task<Guid> Branch(string n) => (await Api.Body(await manager.Post("/api/manage/branches", new { name = $"{n} {Guid.NewGuid().ToString()[..6]}" }))).Id();
        var (one, two) = (await Branch("One"), await Branch("Two"));
        foreach (var branch in new[] { one, two })
            Assert.True((await manager.Post("/api/manage/chairs", new { name = "Chair 1", branchId = branch, active = true })).IsSuccessStatusCode);
        var (staff, _) = await _flow.Provision("Doctor");
        var name = (await manager.Json("/api/manage/staff")).GetProperty("staff").Items().Single(s => s.Id() == staff).Str("fullName");
        async Task Move(Guid branch)
        {
            var res = await manager.Put($"/api/manage/staff/{staff}", new { branchId = branch });
            Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        }
        await Move(one);
        var booked = await _flow.Book(await _flow.NewPatient(), name, 3);
        async Task<Guid?> ChairBranch() => await b.Db(async db => await db.Appointments.Where(a => a.Id == booked.Id()).Select(a => a.Chair == null ? (Guid?)null : a.Chair.BranchId).SingleAsync());
        Assert.Equal(one, await ChairBranch());
        await Move(two);
        Assert.Equal(two, await ChairBranch());
    }
}
