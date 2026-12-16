using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Phase 4d: a dentist shares chosen images with the patient, who sees them (and only them) in the portal.</summary>
[Collection("db")]
public sealed class ImageShareTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    const string Note = "This X-ray shows the filling in your lower left back tooth is sealed well.";

    static MultipartFormDataContent Form(byte[] file, string name, string kind, string takenOn, string? teeth = null, bool thumb = true)
    {
        var form = new MultipartFormDataContent();
        var content = new ByteArrayContent(file);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(content, "file", name);
        form.Add(new StringContent(kind), "kind");
        form.Add(new StringContent(takenOn), "takenOn");
        if (teeth is not null) form.Add(new StringContent(teeth), "teeth");
        if (thumb)
        {
            var t = new ByteArrayContent(TestImages.Png(320, 240, metadata: false));
            t.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            form.Add(t, "thumbnail", "thumb.png");
        }
        return form;
    }

    sealed record Setup(Guid Patient, Guid Before, Guid After, Guid Photo, Api Doctor, Api Portal);

    /// <summary>A new patient in Layla's care with their own portal account, two periapicals of tooth 36 and a photo.</summary>
    async Task<Setup> Linked()
    {
        var patient = await flow.NewPatient("Share");
        await flow.Book(patient, Flow.LaylaName, 1);
        var reception = await f.Reception();
        var email = $"share-{Guid.NewGuid().ToString()[..8]}@example.test";
        Assert.Equal(HttpStatusCode.Created, (await reception.Post($"/api/patients/{patient}/portal-links", new { email, identityConfirmed = true, relationship = "Self" })).StatusCode);
        var doctor = await f.Doctor();
        async Task<Guid> Upload(string kind, string takenOn, string name, int width)
        {
            var res = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Jpeg(width), name, kind, takenOn, "36"));
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
            return (await Api.Body(res)).Id();
        }
        var before = await Upload("periapical", "2026-05-01", "pa-may.jpg", 640);
        var after = await Upload("periapical", "2026-11-21", "pa-nov.jpg", 650);
        var photo = await Upload("intraoral-photo", "2026-11-21", "photo.jpg", 660);
        return new Setup(patient, before, after, photo, doctor, await f.Patient(email));
    }

    static ClinicDbContext Db(IServiceScope scope) => scope.ServiceProvider.GetRequiredService<ClinicDbContext>();

    [Fact]
    public async Task A_shared_image_appears_in_the_portal_until_it_is_withdrawn()
    {
        var s = await Linked();
        JsonElement Library(JsonElement all, Guid id) => all.GetProperty("images").Items().Single(i => i.Id() == id);
        var lib = await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/images");
        Assert.True(Library(lib, s.After).GetProperty("shareable").GetBoolean());
        Assert.Equal(0, Library(lib, s.After).GetProperty("sharedWithPatient").GetInt32());

        // Nothing is shown before the dentist shares.
        var portalUrl = $"/api/portal/images?patientId={s.Patient}";
        Assert.Equal(0, (await s.Portal.Json(portalUrl)).GetArrayLength());

        var res = await s.Doctor.Post($"/api/doctor/images/{s.After}/shares", new { note = "  " + Note + "  ", compareWithId = s.Before });
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var share = (await Api.Body(res)).Id();

        lib = await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/images");
        Assert.Equal((1, 1, 0), (Library(lib, s.After).GetProperty("sharedWithPatient").GetInt32(),
            Library(lib, s.Before).GetProperty("sharedWithPatient").GetInt32(), Library(lib, s.Photo).GetProperty("sharedWithPatient").GetInt32()));

        var item = Assert.Single((await s.Portal.Json(portalUrl)).Items());
        Assert.Equal((share, Note, Flow.LaylaName), (item.Id(), item.Str("note"), item.Str("dentist")));
        Assert.False(item.GetProperty("hasMeasurements").GetBoolean());
        Assert.False(item.GetProperty("opened").GetBoolean());
        var image = item.GetProperty("image");
        Assert.Equal(("periapical", "Periapical X-ray", "2026-11-21", "image/jpeg"), (image.Str("kind"), image.Str("kindLabel"), image.Str("takenOn"), image.Str("mediaType")));
        Assert.True(image.GetProperty("radiograph").GetBoolean());
        Assert.Equal([36], image.GetProperty("teeth").Items().Select(t => t.GetInt32()));
        // The portal is told nothing about file names, hashes or who uploaded.
        foreach (var hidden in new[] { "fileName", "sha256", "uploadedBy", "id", "note" })
            Assert.False(image.TryGetProperty(hidden, out _), hidden);
        Assert.Equal("2026-05-01", item.GetProperty("compare").Str("takenOn"));

        // Opening the "before" image or a preview is not the first opening of the shared image.
        var thumb = await s.Portal.Get($"/api/portal/images/{share}/thumb?which=compare");
        Assert.Equal(HttpStatusCode.OK, thumb.StatusCode);
        Assert.Equal("image/png", thumb.Content.Headers.ContentType?.MediaType);
        var before = await s.Portal.Get($"/api/portal/images/{share}/file?which=compare");
        Assert.Equal(HttpStatusCode.OK, before.StatusCode);
        async Task<JsonElement> Shares() => (await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/image-shares")).Items().Single(x => x.Id() == share);
        Assert.Equal(JsonValueKind.Null, (await Shares()).GetProperty("firstViewedAt").ValueKind);

        var file = await s.Portal.Get($"/api/portal/images/{share}/file?which=image");
        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        Assert.Equal("image/jpeg", file.Content.Headers.ContentType?.MediaType);
        Assert.NotEmpty(await file.Content.ReadAsByteArrayAsync());
        var firstViewed = (await Shares()).GetProperty("firstViewedAt").GetDateTimeOffset();
        Assert.Equal(HttpStatusCode.OK, (await s.Portal.Get($"/api/portal/images/{share}/file")).StatusCode);
        Assert.Equal(firstViewed, (await Shares()).GetProperty("firstViewedAt").GetDateTimeOffset());
        Assert.True(Assert.Single((await s.Portal.Json(portalUrl)).Items()).GetProperty("opened").GetBoolean());

        // The same pair cannot be shared twice at once.
        var again = await s.Doctor.Post($"/api/doctor/images/{s.After}/shares", new { note = Note, compareWithId = s.Before });
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        Assert.Contains("Withdraw", (await Api.Body(again)).Str("title"));

        var withdraw = $"/api/doctor/image-shares/{share}/withdraw";
        Assert.Equal(HttpStatusCode.BadRequest, (await s.Doctor.Post(withdraw, new { reason = "no" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await s.Doctor.Post(withdraw, new { reason = "Shared the wrong pair of X-rays" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await s.Doctor.Post(withdraw, new { reason = "Shared the wrong pair of X-rays" })).StatusCode);

        // Withdrawn: gone from the portal at once, files included.
        Assert.Equal(0, (await s.Portal.Json(portalUrl)).GetArrayLength());
        Assert.Equal(HttpStatusCode.NotFound, (await s.Portal.Get($"/api/portal/images/{share}/file")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await s.Portal.Get($"/api/portal/images/{share}/thumb")).StatusCode);
        var gone = await Shares();
        Assert.Equal((Flow.LaylaName, "Shared the wrong pair of X-rays", false), (gone.Str("withdrawnBy"), gone.Str("withdrawnReason"), gone.GetProperty("visible").GetBoolean()));
        lib = await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/images");
        Assert.Equal(0, Library(lib, s.After).GetProperty("sharedWithPatient").GetInt32());

        // Sharing again is a new record; the withdrawn one stays in the history.
        var reshare = await s.Doctor.Post($"/api/doctor/images/{s.After}/shares", new { note = Note + " Compare it with May.", compareWithId = s.Before });
        Assert.Equal(HttpStatusCode.Created, reshare.StatusCode);
        Assert.Equal(2, (await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/image-shares")).GetArrayLength());

        var events = (await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/timeline")).GetProperty("events").Items().ToList();
        var shared = events.Single(e => e.Str("id") == $"imageshare-{s.After}.{share}");
        Assert.Equal(("Image shared with the patient: Periapical X-ray", $"Note: {Note}", Flow.LaylaName),
            (shared.Str("title"), shared.Str("detail"), shared.Str("actor")));
        Assert.Contains("Shown with the periapical x-ray of May 1, 2026", shared.GetProperty("items").Items().Select(i => i.GetString()));
        var withdrawn = events.Single(e => e.Str("id") == $"imagesharew-{share}");
        Assert.Equal(("Share withdrawn: Periapical X-ray", "Reason: Shared the wrong pair of X-rays", "warning"), (withdrawn.Str("title"), withdrawn.Str("detail"), withdrawn.Str("tone")));
        Assert.Equal("Opened by the patient: Periapical X-ray", events.Single(e => e.Str("id") == $"imageshareo-{share}").Str("title"));

        using var scope = f.Services.CreateScope();
        var db = Db(scope);
        Assert.Equal(2, await db.Audit.CountAsync(a => a.Action == "ImageShared" && a.EntityId == s.After.ToString()));
        Assert.Equal(1, await db.Audit.CountAsync(a => a.Action == "ImageShareWithdrawn" && a.EntityId == s.After.ToString()));
        Assert.Equal(2, await db.Audit.CountAsync(a => a.Action == "PortalImageOpened" && a.EntityId == s.After.ToString()));
        Assert.Equal(1, await db.Audit.CountAsync(a => a.Action == "PortalImageOpened" && a.EntityId == s.Before.ToString()));
        Assert.True(await db.Audit.CountAsync(a => a.Action == "PortalImagesViewed" && a.EntityId == s.Patient.ToString()) >= 4);
    }

    [Fact]
    public async Task Each_problem_with_a_share_is_explained()
    {
        var s = await Linked();
        var url = $"/api/doctor/images/{s.After}/shares";
        async Task<JsonElement> Errors(object body)
        {
            var res = await s.Doctor.Post(url, body);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            return (await Api.Body(res)).GetProperty("errors");
        }
        Assert.True((await Errors(new { note = "Look here" })).TryGetProperty("note", out _));
        Assert.True((await Errors(new { note = new string('a', 601) })).TryGetProperty("note", out _));
        Assert.True((await Errors(new { })).TryGetProperty("note", out _));
        // Compared with itself, with a photo (an X-ray goes with an X-ray), or with another patient's image.
        var other = await Linked();
        foreach (var compare in new[] { s.After, s.Photo, other.Before, Guid.NewGuid() })
            Assert.True((await Errors(new { note = Note, compareWithId = compare })).TryGetProperty("compareWithId", out _));
        Assert.True((await Errors(new { note = Note, annotationVersion = 1 })).TryGetProperty("annotationVersion", out _));

        // A photo goes with a photo.
        var photo2 = await s.Doctor.Http.PostAsync($"/api/doctor/patients/{s.Patient}/images", Form(TestImages.Jpeg(670), "photo2.jpg", "intraoral-photo", "2026-06-01"));
        Assert.Equal(HttpStatusCode.Created, (await s.Doctor.Post($"/api/doctor/images/{s.Photo}/shares", new { note = Note, compareWithId = (await Api.Body(photo2)).Id() })).StatusCode);

        // Documents are not shared this way; unknown and removed images are not found.
        var doc = await s.Doctor.Http.PostAsync($"/api/doctor/patients/{s.Patient}/images", Form(TestImages.Jpeg(680), "referral.jpg", "document", "2026-11-21", thumb: false));
        Assert.Equal(HttpStatusCode.Created, doc.StatusCode);
        var docId = (await Api.Body(doc)).Id();
        var lib = (await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/images")).GetProperty("images").Items();
        Assert.False(lib.Single(i => i.Id() == docId).GetProperty("shareable").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await s.Doctor.Post($"/api/doctor/images/{docId}/shares", new { note = Note })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await s.Doctor.Post($"/api/doctor/images/{Guid.NewGuid()}/shares", new { note = Note })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await s.Doctor.Post($"/api/doctor/images/{s.Before}/remove", new { reason = "Uploaded to the wrong visit" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await s.Doctor.Post($"/api/doctor/images/{s.Before}/shares", new { note = Note })).StatusCode);
        Assert.True((await Errors(new { note = Note, compareWithId = s.Before })).TryGetProperty("compareWithId", out _));

        // Only a dentist with this patient in their care shares or withdraws; reception and patients cannot.
        var omar = await f.Staff(Demo.Omar);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Post(url, new { note = Note })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{s.Patient}/image-shares")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Post(url, new { note = Note })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await s.Portal.Post(url, new { note = Note })).StatusCode);
        var share = (await Api.Body(await s.Doctor.Post(url, new { note = Note }))).Id();
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Post($"/api/doctor/image-shares/{share}/withdraw", new { reason = "Not my patient" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await s.Doctor.Post($"/api/doctor/image-shares/{Guid.NewGuid()}/withdraw", new { reason = "Unknown share" })).StatusCode);
    }

    [Fact]
    public async Task Removing_a_shared_image_takes_it_out_of_the_portal_but_keeps_the_history()
    {
        var s = await Linked();
        var share = (await Api.Body(await s.Doctor.Post($"/api/doctor/images/{s.After}/shares", new { note = Note, compareWithId = s.Before }))).Id();
        var alone = (await Api.Body(await s.Doctor.Post($"/api/doctor/images/{s.After}/shares", new { note = Note }))).Id();
        Assert.Equal(2, (await s.Portal.Json($"/api/portal/images?patientId={s.Patient}")).GetArrayLength());

        // Removing the "before" image hides the pair but not the image shown alone.
        Assert.Equal(HttpStatusCode.NoContent, (await s.Doctor.Post($"/api/doctor/images/{s.Before}/remove", new { reason = "Belongs to another patient" })).StatusCode);
        Assert.Equal(alone, Assert.Single((await s.Portal.Json($"/api/portal/images?patientId={s.Patient}")).Items()).Id());
        Assert.Equal(HttpStatusCode.NotFound, (await s.Portal.Get($"/api/portal/images/{share}/file")).StatusCode);
        var list = (await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/image-shares")).Items().ToList();
        Assert.False(list.Single(x => x.Id() == share).GetProperty("visible").GetBoolean());
        Assert.True(list.Single(x => x.Id() == alone).GetProperty("visible").GetBoolean());

        Assert.Equal(HttpStatusCode.NoContent, (await s.Doctor.Post($"/api/doctor/images/{s.After}/remove", new { reason = "Belongs to another patient" })).StatusCode);
        Assert.Equal(0, (await s.Portal.Json($"/api/portal/images?patientId={s.Patient}")).GetArrayLength());
        var events = (await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/timeline")).GetProperty("events").Items().Select(e => e.Str("id")).ToList();
        // The record of sharing stays, without a link to the removed image.
        Assert.Contains($"imagesharex-{s.After}.{share}", events);
        Assert.DoesNotContain($"imageshare-{s.After}.{share}", events);
    }

    [Fact]
    public async Task The_measurements_shown_are_the_version_saved_when_sharing()
    {
        var s = await Linked();
        var url = $"/api/doctor/images/{s.After}/annotations";
        object Length(double x2) => new { id = "a", type = "length", points = new[] { new[] { 10.0, 10 }, new[] { x2, 10 } } };
        Assert.Equal(HttpStatusCode.Created, (await s.Doctor.Post(url, new { baseVersion = 0, content = new { items = new[] { Length(110) } } })).StatusCode);
        var share = (await Api.Body(await s.Doctor.Post($"/api/doctor/images/{s.After}/shares", new { note = Note, annotationVersion = 1 }))).Id();
        // The dentist keeps measuring after sharing; the patient still sees what was shared.
        Assert.Equal(HttpStatusCode.Created, (await s.Doctor.Post(url, new { baseVersion = 1, content = new { items = new[] { Length(300) } } })).StatusCode);

        Assert.True(Assert.Single((await s.Portal.Json($"/api/portal/images?patientId={s.Patient}")).Items()).GetProperty("hasMeasurements").GetBoolean());
        var m = await s.Portal.Json($"/api/portal/images/{share}/measurements");
        Assert.Equal(1, m.GetProperty("version").GetInt32());
        Assert.Equal(110, m.GetProperty("content").GetProperty("items")[0].GetProperty("points")[1][0].GetDouble());

        var plain = (await Api.Body(await s.Doctor.Post($"/api/doctor/images/{s.Before}/shares", new { note = Note }))).Id();
        Assert.Equal(HttpStatusCode.NotFound, (await s.Portal.Get($"/api/portal/images/{plain}/measurements")).StatusCode);
        var timeline = (await s.Doctor.Json($"/api/doctor/patients/{s.Patient}/timeline")).GetProperty("events").Items().Single(e => e.Str("id") == $"imageshare-{s.After}.{share}");
        Assert.Contains("Measurements included (version 1)", timeline.GetProperty("items").Items().Select(i => i.GetString()));
    }

    [Fact]
    public async Task The_portal_shows_shares_only_to_accounts_linked_to_that_patient()
    {
        var s = await Linked();
        var share = (await Api.Body(await s.Doctor.Post($"/api/doctor/images/{s.After}/shares", new { note = Note, compareWithId = s.Before }))).Id();
        var maya = await f.Patient(Demo.MayaEmail);
        Assert.Equal(HttpStatusCode.Forbidden, (await maya.Get($"/api/portal/images?patientId={s.Patient}")).StatusCode);
        foreach (var path in new[] { "file", "file?which=compare", "thumb", "measurements" })
            Assert.Equal(HttpStatusCode.NotFound, (await maya.Get($"/api/portal/images/{share}/{path}")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.Client().Get($"/api/portal/images/{share}/file")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await s.Doctor.Get($"/api/portal/images/{share}/file")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await s.Portal.Get($"/api/portal/images/{Guid.NewGuid()}/file")).StatusCode);
        // A share of the image alone has no "before".
        var alone = (await Api.Body(await s.Doctor.Post($"/api/doctor/images/{s.Photo}/shares", new { note = Note }))).Id();
        Assert.Equal(HttpStatusCode.NotFound, (await s.Portal.Get($"/api/portal/images/{alone}/file?which=compare")).StatusCode);

        using var scope = f.Services.CreateScope();
        Assert.Null((await Db(scope).ImageShares.AsNoTracking().SingleAsync(x => x.Id == share)).FirstViewedAt);
    }

    [Fact]
    public async Task Sharing_and_withdrawing_at_the_same_moment_has_one_winner()
    {
        var s = await Linked();
        var url = $"/api/doctor/images/{s.After}/shares";
        var tries = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => s.Doctor.Post(url, new { note = Note, compareWithId = s.Before })));
        Assert.Equal(1, tries.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(3, tries.Count(r => r.StatusCode == HttpStatusCode.Conflict));
        var share = (await Api.Body(tries.Single(r => r.StatusCode == HttpStatusCode.Created))).Id();

        // Two first openings at once: neither fails and one time is kept.
        var opens = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => s.Portal.Get($"/api/portal/images/{share}/file")));
        Assert.All(opens, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));

        var withdrawals = await Task.WhenAll(Enumerable.Range(0, 4).Select(i => s.Doctor.Post($"/api/doctor/image-shares/{share}/withdraw", new { reason = $"Duplicate share {i}" })));
        Assert.Equal(1, withdrawals.Count(r => r.StatusCode == HttpStatusCode.NoContent));
        Assert.Equal(3, withdrawals.Count(r => r.StatusCode == HttpStatusCode.Conflict));

        using var scope = f.Services.CreateScope();
        var db = Db(scope);
        var row = await db.ImageShares.AsNoTracking().SingleAsync(x => x.Id == share);
        Assert.NotNull(row.FirstViewedAt);
        Assert.StartsWith("Duplicate share", row.WithdrawnReason);
        Assert.Equal(1, await db.Audit.CountAsync(a => a.Action == "ImageShareWithdrawn" && a.EntityId == s.After.ToString()));
    }

    [Fact]
    public async Task The_database_keeps_shares_as_they_were_made()
    {
        var s = await Linked();
        var other = await Linked();
        var share = (await Api.Body(await s.Doctor.Post($"/api/doctor/images/{s.After}/shares", new { note = Note }))).Id();
        using var scope = f.Services.CreateScope();
        var db = Db(scope);
        async Task Refused(string sql, params object[] args)
        {
            var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(sql, args));
            Assert.Contains("immutable", ex.Message);
        }
        await Refused("""UPDATE clinic."ImageShares" SET "Note" = 'Changed after sharing' WHERE "Id" = {0}""", share);
        await Refused("""UPDATE clinic."ImageShares" SET "AnnotationNumber" = 1 WHERE "Id" = {0}""", share);
        await Refused("""DELETE FROM clinic."ImageShares" WHERE "Id" = {0}""", share);

        // Withdrawal and first opening are each filled in once.
        Assert.Equal(1, await db.Database.ExecuteSqlRawAsync("""UPDATE clinic."ImageShares" SET "FirstViewedAt" = now() WHERE "Id" = {0}""", share));
        await Refused("""UPDATE clinic."ImageShares" SET "FirstViewedAt" = now() + interval '1 day' WHERE "Id" = {0}""", share);
        Assert.Equal(1, await db.Database.ExecuteSqlRawAsync("""UPDATE clinic."ImageShares" SET "WithdrawnAt" = now(), "WithdrawnBy" = "SharedBy", "WithdrawnReason" = 'Test withdrawal' WHERE "Id" = {0}""", share));
        await Refused("""UPDATE clinic."ImageShares" SET "WithdrawnReason" = 'Another reason' WHERE "Id" = {0}""", share);
        // A half-filled withdrawal breaks the check constraint.
        var share2 = (await Api.Body(await s.Doctor.Post($"/api/doctor/images/{s.After}/shares", new { note = Note }))).Id();
        await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync("""UPDATE clinic."ImageShares" SET "WithdrawnAt" = now() WHERE "Id" = {0}""", share2));

        // Only ids and numbers go into this text, so writing them in directly is safe.
        static string Insert(Guid patient, Guid image, Guid? compare = null, int? version = null, bool opened = false) =>
            $"""INSERT INTO clinic."ImageShares" ("Id", "PatientId", "ImageId", "CompareImageId", "AnnotationNumber", "Note", "SharedBy", "SharedAt", "FirstViewedAt") VALUES (gen_random_uuid(), '{patient}', '{image}', {(compare is { } c ? $"'{c}'" : "NULL")}, {version?.ToString() ?? "NULL"}, 'Inserted directly', gen_random_uuid(), now(), {(opened ? "now()" : "NULL")})""";
        // Another patient's image, a "before" of another patient, a measurement version that does not exist, a share that starts opened.
        await Refused(Insert(s.Patient, other.After));
        await Refused(Insert(s.Patient, s.Before, other.Before));
        await Refused(Insert(s.Patient, s.Before, version: 7));
        await Refused(Insert(s.Patient, s.Before, opened: true));
        // An image compared with itself breaks the pair constraint.
        await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(Insert(s.Patient, s.Before, s.Before)));
        // A removed image cannot be shared even directly.
        Assert.Equal(HttpStatusCode.NoContent, (await s.Doctor.Post($"/api/doctor/images/{s.Photo}/remove", new { reason = "Wrong patient photo" })).StatusCode);
        await Refused(Insert(s.Patient, s.Photo));
        // The same insert for an image still in the record is accepted, which shows the refusals above were for their reasons.
        Assert.Equal(1, await db.Database.ExecuteSqlRawAsync(Insert(s.Patient, s.Before)));
    }
}
