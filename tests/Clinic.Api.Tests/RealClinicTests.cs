using System.Net;
using System.Text.Json;
using Clinic.Api.Endpoints;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Clinic.Ops;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;

namespace Clinic.Api.Tests;

/// <summary>The test server has no network, so a request says in a header where it comes from (default: this computer).</summary>
internal sealed class CallerAddress : IStartupFilter
{
    public const string Header = "Test-From";
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use((http, go) =>
        {
            http.Connection.RemoteIpAddress = IPAddress.Parse(http.Request.Headers[Header].FirstOrDefault() ?? "127.0.0.1");
            return go(http);
        });
        next(app);
    };
}

/// <summary>Host with the real sender of the connected address, talking to a mail server on this computer instead of Google.</summary>
public sealed class ConnectedMailFactory : ClinicApiFactory
{
    public const string Address = "our.clinic@gmail.com", AppPassword = "abcdefghijklmnop";
    public SmtpTestServer Google { get; init; } = new() { Login = (Address, AppPassword) };
    protected override bool Reset => false;
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Email:Gmail:Host", "127.0.0.1");
        builder.UseSetting("Email:Gmail:Port", Google.Port.ToString());
        builder.UseSetting("Email:Gmail:Security", "None");
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<IEmailSender>();
            s.AddSingleton<IEmailSender, ClinicMail>();
        });
    }
}

/// <summary>The demo clinic as it stands on the clinic's own computer, in its own database, on the day it goes into real use.</summary>
public sealed class LastDemoDayFactory(string name, string folder, bool seed = true, string environment = "Production") : ClinicApiFactory
{
    protected override bool Reset => false;
    protected override bool Demo => seed;
    protected override string Connection => new NpgsqlConnectionStringBuilder(TestConnection) { Database = name, Pooling = false }.ConnectionString;
    protected override string Environment => environment;
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("Clinic:SetupInBrowser", "true");
        builder.UseSetting("Backup:Folder", folder);
        builder.UseSetting("Backup:Passphrase", "synthetic-test-passphrase-02");
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<IEmailSender>();
            s.AddSingleton<IEmailSender, ClinicMail>();
            s.AddSingleton<IStartupFilter, CallerAddress>();
        });
    }
}

[Collection("db")]
public sealed class RealClinicTests(ClinicApiFactory f)
{
    private const string Url = "/api/ops/email";
    private static object Connect(string? address = ConnectedMailFactory.Address, string? appPassword = ConnectedMailFactory.AppPassword, string? password = Seeder.DemoPassword) => new { address, appPassword, password };
    private static async Task<string> Fields(HttpResponseMessage res)
    {
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        return string.Join(",", (await Api.Body(res)).GetProperty("errors").EnumerateObject().Select(e => e.Name).Order());
    }

    [Fact]
    public async Task The_clinical_lead_connects_the_clinics_own_address_and_everything_is_sent_from_it()
    {
        f.CreateClient().Dispose();
        using var google = new SmtpTestServer { Login = (ConnectedMailFactory.Address, ConnectedMailFactory.AppPassword) };
        await using var host = new ConnectedMailFactory { Google = google };
        var lead = await host.Doctor();
        try
        {
            var before = await lead.Json(Url);
            Assert.False(before.GetProperty("managed").GetBoolean());
            Assert.Equal(JsonValueKind.Null, before.GetProperty("address").ValueKind);
            Assert.False((await lead.Json("/api/public/clinic")).GetProperty("emailEnabled").GetBoolean());
            Assert.Equal(HttpStatusCode.Conflict, (await lead.Post(Url + "/test")).StatusCode);

            // Only the clinical lead, only with their own password, and nothing is stored that Google does not accept.
            foreach (var other in new[] { await host.Reception(), await host.Staff(Demo.Omar) })
            {
                Assert.Equal(HttpStatusCode.Forbidden, (await other.Get(Url)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await other.Put(Url, Connect())).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await other.Http.DeleteAsync(Url)).StatusCode);
            }
            Assert.Equal("address,appPassword,password", await Fields(await lead.Put(Url, Connect("nobody", "my-google-password", "wrong"))));
            Assert.Equal("appPassword", await Fields(await lead.Put(Url, Connect(appPassword: "zzzz zzzz zzzz zzzz"))));
            // The browser wrote the sign-in address of the demo into the field: that one is wrong, not the app password.
            Assert.Equal("address", await Fields(await lead.Put(Url, Connect(address: "layla.ahmed@dentalclinic.test"))));
            Assert.Equal("layla.ahmed@dentalclinic.test", before.Str("signInEmail"));
            google.Busy = true;
            Assert.Contains("or it is busy", await (await lead.Put(Url, Connect())).Content.ReadAsStringAsync());
            google.Busy = false;
            Assert.Empty(google.Messages);
            Assert.Equal(JsonValueKind.Null, (await lead.Json(Url)).GetProperty("address").ValueKind);

            // As copied from Google: four groups, also with the special space some browsers copy.
            var res = await lead.Put(Url, Connect(" Our.Clinic@gmail.com ", "abcd efgh\u00a0ijkl mnop"));
            var text = await res.Content.ReadAsStringAsync();
            Assert.True(res.IsSuccessStatusCode, text);
            Assert.DoesNotContain(ConnectedMailFactory.AppPassword, text);
            var state = await lead.Json(Url);
            Assert.Equal(ConnectedMailFactory.Address, state.Str("address"));
            Assert.Equal("Dr. Layla Ahmed", state.Str("connectedBy"));
            Assert.True(state.GetProperty("working").GetBoolean());
            Assert.Equal([ConnectedMailFactory.Address], google.Messages.Single().To); // the test message, to itself
            using (var scope = host.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
                Assert.DoesNotContain(ConnectedMailFactory.AppPassword, (await db.MailAccounts.SingleAsync()).SealedPassword);
                Assert.Equal(ConnectedMailFactory.Address, await db.Audit.Where(a => a.Action == "ClinicEmailConnected").OrderByDescending(a => a.Id).Select(a => a.Detail).FirstAsync());
            }

            // A patient's sign-in code really leaves from the clinic's address, at once.
            var visitor = host.Client();
            Assert.True((await visitor.Json("/api/public/clinic")).GetProperty("emailEnabled").GetBoolean());
            var patient = $"real-{Guid.NewGuid():N}@patient.eg";
            Assert.Equal(HttpStatusCode.Accepted, (await visitor.Post("/api/auth/patient/request-code", new { email = patient })).StatusCode);
            var code = google.Messages.Single(m => m.To.Contains(patient));
            Assert.Contains(ConnectedMailFactory.Address, code.From);
            Assert.Matches(@"code is \d{6}\b", code.Data);
            Assert.Matches(@"رمزك هو \d{6}\b", code.Data);
            Assert.Matches(@"<p dir=""rtl""[^>]*>رمزك هو \d{6}<", System.Net.WebUtility.HtmlDecode(code.Html));
            // The invented addresses of the demo are never written to: it would only come back as an error.
            Assert.Equal(HttpStatusCode.Accepted, (await visitor.Post("/api/auth/patient/request-code", new { email = $"x{Guid.NewGuid():N}@example.test" })).StatusCode);
            Assert.Equal(2, google.Messages.Count);

            // After a restart it is still connected.
            await using (var restarted = new ConnectedMailFactory { Google = google })
                Assert.True((await restarted.Client().Json("/api/public/clinic")).GetProperty("emailEnabled").GetBoolean());

            // Google withdraws the app password (this happens when the Google password changes): the clinic is told why.
            google.Login = (ConnectedMailFactory.Address, "somethingelsenow");
            Assert.Equal(HttpStatusCode.ServiceUnavailable, (await visitor.Post("/api/auth/patient/request-code", new { email = $"y{Guid.NewGuid():N}@patient.eg" })).StatusCode);
            var broken = await lead.Json(Url);
            Assert.False(broken.GetProperty("working").GetBoolean());
            Assert.Contains("Google no longer accepts", broken.Str("problem"));
            var check = (await lead.Json("/api/ops/status")).GetProperty("checks").Items().Single(c => c.Str("name") == "Email");
            Assert.False(check.GetProperty("ok").GetBoolean());
            Assert.Equal(HttpStatusCode.Conflict, (await lead.Post(Url + "/test")).StatusCode);
            Assert.True((await lead.Put(Url, Connect(appPassword: "somethingelsenow"))).IsSuccessStatusCode);
            Assert.True((await lead.Json(Url)).GetProperty("working").GetBoolean());
            Assert.Equal(HttpStatusCode.NoContent, (await lead.Post(Url + "/test")).StatusCode);
        }
        finally
        {
            Assert.Equal(HttpStatusCode.NoContent, (await lead.Http.DeleteAsync(Url)).StatusCode);
        }
        Assert.False((await lead.Json("/api/public/clinic")).GetProperty("emailEnabled").GetBoolean());
    }

    [Fact]
    public async Task An_address_set_in_the_servers_configuration_is_not_changed_in_the_app()
    {
        var lead = await f.Doctor(); // this host has its own sender
        Assert.True((await lead.Json(Url)).GetProperty("managed").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await lead.Put(Url, Connect())).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await lead.Http.DeleteAsync(Url)).StatusCode);
    }

    [Fact]
    public async Task While_the_mailbox_is_down_emails_wait_and_one_bad_address_never_stops_the_others()
    {
        f.CreateClient().Dispose();
        using var google = new SmtpTestServer { Login = (ConnectedMailFactory.Address, ConnectedMailFactory.AppPassword) };
        await using var host = new ConnectedMailFactory { Google = google };
        var lead = await host.Doctor();
        Assert.True((await lead.Put(Url, Connect())).IsSuccessStatusCode);
        using var scope = host.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var time = scope.ServiceProvider.GetRequiredService<ClinicTime>();
        var mail = (ClinicMail)scope.ServiceProvider.GetRequiredService<IEmailSender>();
        try
        {
            // Empty the outbox of other tests: their addresses cannot be reached, so nothing is sent.
            google.Messages.Clear();
            for (var i = 0; i < 40 && await db.AppointmentNotices.AnyAsync(n => n.SentAt == null && n.SkippedReason == null && n.Attempts < Notices.MaxAttempts && n.DueAt <= time.UtcNow); i++)
            {
                await Notices.RunOnceAsync(db, time, mail);
                db.ChangeTracker.Clear();
            }
            Assert.Empty(google.Messages);

            var any = await db.Appointments.AsNoTracking().FirstAsync();
            Guid Queue(string email, int minute)
            {
                var a = new Appointment
                {
                    Reference = Codes.AppointmentReference(), DoctorId = any.DoctorId, ServiceId = any.ServiceId, StartsAt = time.UtcNow.AddDays(300).AddMinutes(minute), EndsAt = time.UtcNow.AddDays(300).AddMinutes(minute + 1),
                    Status = AppointmentStatus.Confirmed, ContactName = "Synthetic", ContactPhone = "01000000000", ContactEmail = email,
                };
                db.Appointments.Add(a);
                Notices.Queue(db, a, NoticeKind.Confirmed, time.UtcNow.AddMinutes(minute - 60));
                return a.Id;
            }
            // The first two can never be delivered: one is not an address Google knows, the other not an address at all.
            var (unknown, nonsense, fine) = ("gone@patient.eg", "a,b@c.d", "fine@patient.eg");
            var ids = new[] { Queue(unknown, 1), Queue(nonsense, 2), Queue(fine, 3) };
            google.Refused.Add(unknown);
            await db.SaveChangesAsync();
            db.ChangeTracker.Clear();
            Task<int[]> Attempts() => db.AppointmentNotices.AsNoTracking().Where(n => ids.Contains(n.AppointmentId)).OrderBy(n => n.DueAt).Select(n => n.Attempts).ToArrayAsync();

            google.Login = (ConnectedMailFactory.Address, "revokedrevokedxx");
            var down = await Assert.ThrowsAsync<EmailDeliveryException>(() => Notices.RunOnceAsync(db, time, mail));
            Assert.Equal(EmailFailure.SignIn, down.Failure);
            db.ChangeTracker.Clear();
            Assert.All(await Attempts(), n => Assert.Equal(0, n)); // nothing is given up because the clinic's own mailbox was down
            Assert.Contains("no longer accepts", mail.Problem);

            google.Login = (ConnectedMailFactory.Address, ConnectedMailFactory.AppPassword);
            // Google is only busy: nobody is sent to make a new app password for that.
            google.Busy = true;
            Assert.Equal(EmailFailure.Connection, (await Assert.ThrowsAsync<EmailDeliveryException>(() => Notices.RunOnceAsync(db, time, mail))).Failure);
            db.ChangeTracker.Clear();
            Assert.Contains("busy", mail.Problem);
            google.Busy = false;
            Assert.Equal(1, await Notices.RunOnceAsync(db, time, mail));
            Assert.Null(mail.Problem);
            Assert.Equal([fine], google.Messages.Single().To);
            Assert.Equal(1, await db.AppointmentNotices.CountAsync(n => ids.Contains(n.AppointmentId) && n.SentAt != null));
            Assert.Equal(2, await db.AppointmentNotices.CountAsync(n => ids.Contains(n.AppointmentId) && n.Attempts == 1));
            await db.Appointments.Where(a => ids.Contains(a.Id)).ExecuteUpdateAsync(s => s.SetProperty(a => a.Status, AppointmentStatus.Cancelled));
        }
        finally { await lead.Http.DeleteAsync(Url); }
    }

    [Theory]
    [InlineData("someone@gmail.com", true)]
    [InlineData("someone@clinic.com.eg", true)]
    [InlineData("someone@testing.com", true)]
    [InlineData("maya@example.test", false)]
    [InlineData("maya@EXAMPLE.com", false)]
    [InlineData("root@localhost", false)]
    public void Addresses_reserved_for_examples_are_not_written_to(string address, bool reachable)
    {
        using var scope = f.Services.CreateScope();
        Assert.Equal(reachable, ActivatorUtilities.CreateInstance<ClinicMail>(scope.ServiceProvider).CanReach(address));
    }

    [Fact]
    public async Task The_demo_becomes_a_real_clinic_once_in_the_same_database()
    {
        var name = $"dental_clinic_live_{Guid.NewGuid():N}"[..40];
        var folder = Directory.CreateTempSubdirectory("dental-live-test");
        try
        {
            await using (var host = new LastDemoDayFactory(name, folder.FullName))
            {
                var lead = await host.Doctor();
                var reception = await host.Reception();
                var info = await lead.Json("/api/public/clinic");
                Assert.True(info.GetProperty("demo").GetBoolean());
                Assert.False(info.GetProperty("setup").GetBoolean());
                Assert.Empty((await lead.Json("/api/doctor/alerts")).GetProperty("clinic").Items()); // nobody is nagged about a demo
                Assert.True((await reception.Post("/api/patients", new { fullName = "Added Later", phone = "01012345678" })).IsSuccessStatusCode);
                // The moment the demo was loaded is moved back, so that this patient counts as added later.
                async Task Sql(string sql)
                {
                    await using var c = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(ClinicApiFactory.TestConnection) { Database = name, Pooling = false }.ConnectionString);
                    await c.OpenAsync();
                    await using var cmd = new NpgsqlCommand(sql, c);
                    await cmd.ExecuteNonQueryAsync();
                }
                await Sql("""ALTER TABLE clinic."Audit" DISABLE TRIGGER USER; UPDATE clinic."Audit" SET "At" = now() - interval '10 minutes' WHERE "Action" = 'DemoSeeded'; ALTER TABLE clinic."Audit" ENABLE TRIGGER USER; UPDATE clinic."Patients" SET "CreatedAt" = now() - interval '1 day' WHERE "FullName" <> 'Added Later'""");

                var preview = await lead.Json("/api/ops/demo-data");
                Assert.True(preview.GetProperty("present").GetBoolean());
                Assert.True(preview.GetProperty("ready").GetBoolean());
                Assert.Equal(9, preview.GetProperty("patients").GetInt32());
                Assert.Equal(1, preview.GetProperty("addedPatients").GetInt32());
                Assert.Equal(0, preview.GetProperty("addedStaff").GetInt32());

                // Only the clinical lead, with their password, and knowingly.
                Assert.Equal(HttpStatusCode.Forbidden, (await reception.Post("/api/ops/go-live", new { password = Seeder.DemoPassword, understood = true })).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await (await host.Staff(Demo.Omar)).Get("/api/ops/demo-data")).StatusCode);
                Assert.Equal("password,understood", await Fields(await lead.Post("/api/ops/go-live", new { password = "wrong", understood = false })));
                Assert.Empty(folder.GetFiles());

                var gone = await lead.Post("/api/ops/go-live", new { password = Seeder.DemoPassword, understood = true });
                Assert.True(gone.IsSuccessStatusCode, await gone.Content.ReadAsStringAsync());
                var backup = Assert.Single(folder.GetFiles("*.dcbak"));
                Assert.Equal(backup.Name, (await Api.Body(gone)).Str("backup"));
                Assert.Equal(9, BackupService.ReadManifest(backup.FullName, "synthetic-test-passphrase-02").RowCounts["clinic.Patients"]);

                // Everything invented is gone, everyone is signed out, and nothing else was touched.
                Assert.Equal(HttpStatusCode.Unauthorized, (await lead.Get("/api/ops/status")).StatusCode);
                Assert.Equal(HttpStatusCode.Unauthorized, (await host.Client().Post("/api/auth/staff/login", new { email = Demo.Layla, password = Seeder.DemoPassword })).StatusCode);
                using (var scope = host.Services.CreateScope())
                {
                    var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
                    var filled = new List<string>();
                    foreach (var table in await db.Database.SqlQuery<string>($"SELECT tablename::text AS \"Value\" FROM pg_tables WHERE schemaname = 'clinic'").ToListAsync())
#pragma warning disable EF1003 // the names come from the database's own catalogue
                        if ((await db.Database.SqlQueryRaw<bool>("SELECT EXISTS (SELECT 1 FROM clinic.\"" + table + "\") AS \"Value\"").ToListAsync())[0]) filled.Add(table);
#pragma warning restore EF1003
                    Assert.Equal(["Audit", "Branches", "BusinessSettings", "Catalog", "ConsentForms", "DataProtectionKeys", "Services"], filled.Where(t => t != "__EFMigrationsHistory").Order(StringComparer.Ordinal));
                    Assert.All(await db.ConsentForms.ToListAsync(), c => Assert.True(c.Sample && !c.Active && c.PublishedBy is null));
                    Assert.Equal(backup.Name, await db.Audit.Where(a => a.Action == "WentLive").Select(a => a.Detail).SingleAsync());
                    Assert.Equal(scope.ServiceProvider.GetRequiredService<ClinicTime>().Today, (await db.BusinessSettings.SingleAsync()).BillingFrom);
                }

                // The first account: on this computer only, once, and it signs in at once.
                var owner = host.Client();
                info = await owner.Json("/api/public/clinic");
                Assert.False(info.GetProperty("demo").GetBoolean());
                Assert.True(info.GetProperty("setup").GetBoolean());
                var account = new { fullName = "  Dr. First   Owner ", email = " Owner@Clinic.eg ", specialty = "General Dentistry", password = "a-Long-Own-Passphrase-77" };
                foreach (var (header, value) in new[] { (CallerAddress.Header, "192.168.1.20"), ("X-Forwarded-For", "10.1.1.1"), ("Host", "clinic.example") })
                {
                    var outside = host.Client();
                    outside.Http.DefaultRequestHeaders.TryAddWithoutValidation(header, value);
                    Assert.False((await outside.Json("/api/public/clinic")).GetProperty("setup").GetBoolean());
                    Assert.Equal(HttpStatusCode.NotFound, (await outside.Post("/api/setup", account)).StatusCode);
                }
                Assert.Equal("email,fullName,password,specialty", await Fields(await owner.Post("/api/setup", new { fullName = "x", email = "x", specialty = "", password = "short" })));
                var opened = await owner.Post("/api/setup", account);
                Assert.True(opened.IsSuccessStatusCode, await opened.Content.ReadAsStringAsync());
                var me = (await owner.Json("/api/auth/session")).GetProperty("user");
                Assert.Equal("Dr. First Owner", me.Str("displayName"));
                Assert.True(me.GetProperty("canProvisionStaff").GetBoolean());
                Assert.False(me.GetProperty("mustChangePassword").GetBoolean());
                Assert.Equal(Permissions.Keys.Order(), me.GetProperty("permissions").Items().Select(p => p.GetString()!).Order()); // prices and money need no second account
                Assert.Equal(HttpStatusCode.Conflict, (await host.Client().Post("/api/setup", account)).StatusCode);
                Assert.False((await owner.Json("/api/public/clinic")).GetProperty("setup").GetBoolean());
                Assert.Equal(HttpStatusCode.OK, (await host.Client().Post("/api/auth/staff/login", new { email = "owner@clinic.eg", password = account.password })).StatusCode);

                // From now on the clinic is told what it is missing, and there is no way back into the demo.
                var alerts = (await owner.Json("/api/doctor/alerts")).GetProperty("clinic").Items().Select(p => p.Str("title")).ToList();
                Assert.Equal(["Clinic email", "Recovery keys"], alerts);
                Assert.False((await owner.Json("/api/ops/demo-data")).GetProperty("present").GetBoolean());
                Assert.Equal(HttpStatusCode.Conflict, (await owner.Post("/api/ops/go-live", new { password = account.password, understood = true })).StatusCode);
                var status = await owner.Json("/api/ops/status");
                Assert.Equal(folder.FullName, status.Str("backupFolder"));
                var steps = status.GetProperty("firstSteps");
                Assert.All(new[] { "contact", "prices", "forms", "team" }, s => Assert.False(steps.GetProperty(s).GetBoolean()));
                Assert.Empty((await owner.Json("/api/public/clinic")).GetProperty("contacts").Items());
                var place = (await owner.Json("/api/manage/branches")).Items().Single();
                Assert.True((await owner.Put($"/api/manage/branches/{place.Id()}", new { name = place.Str("name"), address = "12 Synthetic Street", phone = "0225550100", active = true, version = place.Version() })).IsSuccessStatusCode);
                Assert.True((await owner.Json("/api/ops/status")).GetProperty("firstSteps").GetProperty("contact").GetBoolean());
                var contact = (await host.Client().Json("/api/public/clinic")).GetProperty("contacts").Items().Single();
                Assert.Equal((JsonValueKind.Null, "0225550100"), (contact.GetProperty("name").ValueKind, contact.Str("phone"))); // one branch needs no name

                // The keys without which a backup is worthless leave this computer once, in the hands of the person who runs the clinic.
                Assert.False(status.GetProperty("recoveryKeysSaved").GetBoolean());
                Assert.Equal("password", await Fields(await owner.Post("/api/ops/recovery-keys", new { password = "wrong" })));
                var keys = (await Api.Body(await owner.Post("/api/ops/recovery-keys", new { account.password }))).Str("text")!;
                Assert.Contains("backup-passphrase = synthetic-test-passphrase-02\r\n", keys);
                Assert.Matches(@"storage-current-key = (\S+)\r\nstorage-key \1 = \S{44}\r\n", keys);
                Assert.Equal(["Clinic email"], (await owner.Json("/api/doctor/alerts")).GetProperty("clinic").Items().Select(p => p.Str("title")));
                Assert.All(status.GetProperty("checks").Items().Where(c => c.Str("name") is "Backup" or "Demo data" or "Encryption key"), c => Assert.True(c.GetProperty("ok").GetBoolean(), c.Str("detail")));

                // Real work starts: the first patient gets the first chart number.
                Assert.True((await owner.Post("/api/staff", new { fullName = "First Reception", email = "desk@clinic.eg", role = "Reception", temporaryPassword = "Temporary-Pass-1" })).IsSuccessStatusCode);
                var desk = host.Client();
                Assert.Equal(HttpStatusCode.OK, (await desk.Post("/api/auth/staff/login", new { email = "desk@clinic.eg", password = "Temporary-Pass-1" })).StatusCode);
                Assert.True((await desk.Post("/api/auth/staff/change-password", new { currentPassword = "Temporary-Pass-1", newPassword = "Own-Password-22" })).IsSuccessStatusCode);
                Assert.Equal("P-1001", (await Api.Body(await desk.Post("/api/patients", new { fullName = "First Patient", phone = "01098765432" }))).Str("code"));
                Assert.Equal(JsonValueKind.Null, (await owner.Json("/api/ops/status")).GetProperty("firstSteps").ValueKind); // over with the first patient
                var again = await owner.Post("/api/ops/backup");
                Assert.True(again.IsSuccessStatusCode, await again.Content.ReadAsStringAsync());
            }

            // Not even a start with demo data switched on puts the demo back, and development settings are refused.
            await using (var careless = new LastDemoDayFactory(name, folder.FullName))
            {
                Assert.Equal(HttpStatusCode.Unauthorized, (await careless.Client().Post("/api/auth/staff/login", new { email = Demo.Layla, password = Seeder.DemoPassword })).StatusCode);
                using var scope = careless.Services.CreateScope();
                Assert.Equal(1, await scope.ServiceProvider.GetRequiredService<ClinicDbContext>().Patients.CountAsync());
            }
            await using (var development = new LastDemoDayFactory(name, folder.FullName, environment: "Development"))
                Assert.Contains("clinic in real use", Assert.ThrowsAny<Exception>(() => development.CreateClient()).ToString());
        }
        finally
        {
            await new BackupService(ClinicApiFactory.TestConnection).DropDatabaseAsync(name);
            folder.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task Without_a_backup_the_demo_is_not_removed()
    {
        var lead = await f.Doctor(); // this host has no backup folder and no setup page
        Assert.False((await lead.Json("/api/ops/demo-data")).GetProperty("ready").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await lead.Post("/api/ops/go-live", new { password = Seeder.DemoPassword, understood = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await lead.Post("/api/ops/backup")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await lead.Post("/api/ops/recovery-keys", new { password = Seeder.DemoPassword })).StatusCode);
        Assert.Equal(JsonValueKind.Null, (await lead.Json("/api/ops/status")).GetProperty("recoveryKeysSaved").ValueKind);
        Assert.Equal(HttpStatusCode.NotFound, (await f.Client().Post("/api/setup", new { fullName = "Dr. Nobody", email = "nobody@clinic.eg", specialty = "General Dentistry", password = "a-Long-Own-Passphrase-77" })).StatusCode);
    }
}
