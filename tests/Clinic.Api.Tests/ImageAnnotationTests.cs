using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Phase 4b: measurements and notes over an image, saved as numbered versions that never change.</summary>
[Collection("db")]
public sealed class ImageAnnotationTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    static MultipartFormDataContent Form(byte[] file, string name, string kind)
    {
        var form = new MultipartFormDataContent();
        var content = new ByteArrayContent(file);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(content, "file", name);
        form.Add(new StringContent(kind), "kind");
        form.Add(new StringContent("2026-11-21"), "takenOn");
        return form;
    }

    /// <summary>A 640 × 480 photo of a new patient in Layla's care.</summary>
    async Task<(Guid Patient, Guid Image, Api Doctor)> Image()
    {
        var patient = await flow.NewPatient("Measure");
        await flow.Book(patient, Flow.LaylaName, 1);
        var doctor = await f.Doctor();
        var res = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Jpeg(), "pa.jpg", "periapical"));
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        return (patient, (await Api.Body(res)).Id(), doctor);
    }

    static object Length(string id, double x1, double y1, double x2, double y2) => new { id, type = "length", points = new[] { new[] { x1, y1 }, new[] { x2, y2 } } };
    static object Bone(string id, int tooth) => new { id, type = "boneLevel", tooth, points = new[] { new[] { 100.0, 100 }, new[] { 100.0, 130 }, new[] { 100.0, 200 } } };

    [Fact]
    public async Task Measurements_are_saved_as_numbered_versions_and_a_stale_save_is_refused()
    {
        var (patient, image, doctor) = await Image();
        var url = $"/api/doctor/images/{image}/annotations";
        var empty = await doctor.Json(url);
        Assert.Equal(JsonValueKind.Null, empty.GetProperty("latest").ValueKind);
        Assert.Equal(0, empty.GetProperty("versions").GetArrayLength());
        // Nothing drawn: there is nothing to save yet.
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post(url, new { baseVersion = 0, content = new { items = Array.Empty<object>() } })).StatusCode);

        var first = await doctor.Post(url, new
        {
            baseVersion = 0,
            content = new
            {
                calibration = new { line = new[] { new[] { 10.0, 10 }, new[] { 110.0, 10 } }, knownMm = 10, mmPerPixel = 99 },
                items = new[] { Length("a", 1.234567, 2, 50, 2), Bone("b", 36) },
                extra = "dropped",
            },
        });
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        var v1 = await Api.Body(first);
        Assert.Equal((1, 2, Flow.LaylaName), (v1.GetProperty("version").GetInt32(), v1.GetProperty("itemCount").GetInt32(), v1.Str("author")));
        var content = v1.GetProperty("content");
        // The server works out mm per pixel itself (10 mm over 100 px) and rounds points to 0.01 px.
        Assert.Equal(0.1, content.GetProperty("calibration").GetProperty("mmPerPixel").GetDouble(), 8);
        Assert.Equal(1.23, content.GetProperty("items")[0].GetProperty("points")[0][0].GetDouble());
        Assert.Equal(36, content.GetProperty("items")[1].GetProperty("tooth").GetInt32());
        Assert.False(content.TryGetProperty("extra", out _));

        // The same content again records nothing new.
        var same = await doctor.Post(url, new { baseVersion = 1, content = new { calibration = new { line = new[] { new[] { 10.0, 10 }, new[] { 110.0, 10 } }, knownMm = 10 }, items = new[] { Length("a", 1.23, 2, 50, 2), Bone("b", 36) } } });
        Assert.Equal(HttpStatusCode.OK, same.StatusCode);
        Assert.Equal(1, (await Api.Body(same)).GetProperty("version").GetInt32());

        var second = await doctor.Post(url, new { baseVersion = 1, content = new { items = new[] { Length("a", 1, 2, 50, 2) } } });
        Assert.Equal(HttpStatusCode.Created, second.StatusCode);
        // A save started from version 1 after version 2 exists is refused, naming the newest version.
        var stale = await doctor.Post(url, new { baseVersion = 1, content = new { items = new[] { Length("z", 5, 5, 60, 60) } } });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var problem = await Api.Body(stale);
        Assert.Equal(2, problem.GetProperty("latestVersion").GetInt32());
        Assert.Contains("version 2", problem.Str("detail"));

        // Clearing everything is a version too.
        Assert.Equal(HttpStatusCode.Created, (await doctor.Post(url, new { baseVersion = 2, content = new { items = Array.Empty<object>() } })).StatusCode);

        var all = await doctor.Json(url);
        Assert.Equal(3, all.GetProperty("latest").GetProperty("version").GetInt32());
        Assert.Equal([3, 2, 1], all.GetProperty("versions").Items().Select(v => v.GetProperty("version").GetInt32()));
        Assert.Equal([0, 1, 2], all.GetProperty("versions").Items().Select(v => v.GetProperty("itemCount").GetInt32()));
        var old = await doctor.Json($"{url}/1");
        Assert.Equal(2, old.GetProperty("content").GetProperty("items").GetArrayLength());
        Assert.Equal(HttpStatusCode.NotFound, (await doctor.Get($"{url}/9")).StatusCode);

        // The library shows the newest version and its count; the timeline lists each save.
        var listed = (await doctor.Json($"/api/doctor/patients/{patient}/images")).GetProperty("images").Items().Single(i => i.Id() == image);
        Assert.Equal((3, 0), (listed.GetProperty("annotationVersion").GetInt32(), listed.GetProperty("measurements").GetInt32()));
        var events = (await doctor.Json($"/api/doctor/patients/{patient}/timeline")).GetProperty("events").Items().Where(e => e.Str("id").StartsWith($"imagem-{image}.")).ToList();
        Assert.Equal(3, events.Count);
        var firstEvent = events.Single(e => e.Str("id") == $"imagem-{image}.1");
        Assert.Equal(("Measurements saved: Periapical X-ray", "Version 1 · 1 bone level, 1 length, calibrated"), (firstEvent.Str("title"), firstEvent.Str("detail")));
        Assert.Equal("Version 3 · all measurements cleared", events.Single(e => e.Str("id") == $"imagem-{image}.3").Str("detail"));

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        Assert.Equal(3, await db.Audit.CountAsync(a => a.Action == "ImageAnnotationsSaved" && a.EntityId == image.ToString()));
    }

    [Fact]
    public async Task Each_problem_in_a_set_is_explained()
    {
        var (_, image, doctor) = await Image();
        var url = $"/api/doctor/images/{image}/annotations";
        async Task<JsonElement> Errors(object content)
        {
            var res = await doctor.Post(url, new { baseVersion = 0, content });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            return (await Api.Body(res)).GetProperty("errors");
        }
        Assert.Contains("Unknown kind", (await Errors(new { items = new[] { new { id = "a", type = "circle", points = new[] { new[] { 1.0, 1 } } } } })).GetProperty("items[0]")[0].GetString());
        Assert.Contains("needs 3 points", (await Errors(new { items = new[] { new { id = "a", type = "angle", points = new[] { new[] { 1.0, 1 }, new[] { 5.0, 5 } } } } })).GetProperty("items[0]")[0].GetString());
        Assert.Contains("outside the image", (await Errors(new { items = new[] { Length("a", 1, 1, 641, 10) } })).GetProperty("items[0]")[0].GetString());
        Assert.Contains("outside the image", (await Errors(new { items = new[] { Length("a", -1, 1, 40, 10) } })).GetProperty("items[0]")[0].GetString());
        Assert.Contains("same point", (await Errors(new { items = new[] { Length("a", 5, 5, 5.2, 5.2) } })).GetProperty("items[0]")[0].GetString());
        Assert.Contains("Write the note", (await Errors(new { items = new[] { new { id = "a", type = "note", points = new[] { new[] { 1.0, 1 } }, text = "  " } } })).GetProperty("items[0]")[0].GetString());
        Assert.Contains("under 120", (await Errors(new { items = new[] { new { id = "a", type = "note", points = new[] { new[] { 1.0, 1 } }, text = new string('x', 121) } } })).GetProperty("items[0]")[0].GetString());
        Assert.Contains("FDI", (await Errors(new { items = new[] { Bone("a", 19) } })).GetProperty("items[0]")[0].GetString());
        Assert.Contains("own short id", (await Errors(new { items = new[] { Length("a", 1, 1, 9, 9), Length("a", 2, 2, 9, 9) } })).GetProperty("items[1]")[0].GetString());
        Assert.Contains("own short id", (await Errors(new { items = new[] { Length("bad id!", 1, 1, 9, 9) } })).GetProperty("items[0]")[0].GetString());
        Assert.Contains("10 pixels", (await Errors(new { calibration = new { line = new[] { new[] { 1.0, 1 }, new[] { 5.0, 5 } }, knownMm = 5 }, items = Array.Empty<object>() })).GetProperty("calibration")[0].GetString());
        Assert.Contains("0.1 to 300", (await Errors(new { calibration = new { line = new[] { new[] { 1.0, 1 }, new[] { 100.0, 5 } }, knownMm = 0 }, items = Array.Empty<object>() })).GetProperty("calibration.knownMm")[0].GetString());
        var many = Enumerable.Range(0, Annotations.MaxItems + 1).Select(i => Length($"i{i}", 1, 1, 20, 20)).ToArray();
        Assert.Contains("at most 100", (await Errors(new { items = many })).GetProperty("items")[0].GetString());
        // Nothing was stored by any of these.
        Assert.Equal(0, (await doctor.Json(url)).GetProperty("versions").GetArrayLength());
    }

    [Fact]
    public async Task Two_saves_from_the_same_version_cannot_both_win()
    {
        var (_, image, doctor) = await Image();
        var url = $"/api/doctor/images/{image}/annotations";
        var other = await f.Doctor();
        var results = await Task.WhenAll(
            doctor.Post(url, new { baseVersion = 0, content = new { items = new[] { Length("a", 1, 1, 50, 50) } } }),
            other.Post(url, new { baseVersion = 0, content = new { items = new[] { Length("b", 2, 2, 60, 60) } } }),
            doctor.Post(url, new { baseVersion = 0, content = new { items = new[] { Length("c", 3, 3, 70, 70) } } }));
        Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(2, results.Count(r => r.StatusCode == HttpStatusCode.Conflict));
        Assert.Single((await doctor.Json(url)).GetProperty("versions").Items());
    }

    [Fact]
    public async Task Saved_versions_never_change_and_need_clinical_access()
    {
        var (patient, image, doctor) = await Image();
        var url = $"/api/doctor/images/{image}/annotations";
        Assert.Equal(HttpStatusCode.Created, (await doctor.Post(url, new { baseVersion = 0, content = new { items = new[] { Length("a", 1, 1, 50, 50) } } })).StatusCode);

        var omar = await f.Staff(Demo.Omar); // no care relationship with this patient
        var reception = await f.Reception();
        foreach (var client in new[] { omar, reception })
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await client.Get(url)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.Get($"{url}/1")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.Post(url, new { baseVersion = 1, content = new { items = Array.Empty<object>() } })).StatusCode);
        }
        Assert.Equal(HttpStatusCode.NotFound, (await doctor.Get($"/api/doctor/images/{Guid.NewGuid()}/annotations")).StatusCode);

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        foreach (var sql in new[]
        {
            """UPDATE clinic."ImageAnnotations" SET "Content" = '{{}}' WHERE "ImageId" = {0}""",
            """DELETE FROM clinic."ImageAnnotations" WHERE "ImageId" = {0}""",
            // Numbers run in order: a gap is refused.
            """INSERT INTO clinic."ImageAnnotations" ("Id", "ImageId", "Number", "Content", "ItemCount", "AuthorId", "CreatedAt") VALUES (gen_random_uuid(), {0}, 5, '{{}}', 0, gen_random_uuid(), now())""",
        })
        {
            var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(sql, image));
            Assert.Contains("immutable", ex.Message);
        }

        // A PDF carries no measurements.
        var pdf = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/images", Form(TestImages.Pdf(), "letter.pdf", "document")));
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post($"/api/doctor/images/{pdf.Id()}/annotations", new { baseVersion = 0, content = new { items = new[] { Length("a", 1, 1, 5, 5) } } })).StatusCode);

        // Once the image is removed from view its measurements are closed, in the API and in the database.
        Assert.Equal(HttpStatusCode.NoContent, (await doctor.Post($"/api/doctor/images/{image}/remove", new { reason = "Wrong patient" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post(url, new { baseVersion = 1, content = new { items = Array.Empty<object>() } })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await doctor.Get(url)).StatusCode);
        var closed = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(
            """INSERT INTO clinic."ImageAnnotations" ("Id", "ImageId", "Number", "Content", "ItemCount", "AuthorId", "CreatedAt") VALUES (gen_random_uuid(), {0}, 2, '{{}}', 0, gen_random_uuid(), now())""", image));
        Assert.Contains("was removed", closed.Message);
        var events = (await doctor.Json($"/api/doctor/patients/{patient}/timeline")).GetProperty("events").Items();
        Assert.Contains(events, e => e.Str("id") == $"imagemx-{image}.1");
    }

    [Fact]
    public void A_set_is_described_for_the_timeline()
    {
        var errors = new Dictionary<string, string[]>();
        var content = Annotations.Normalise(new AnnotationContent(null,
        [
            new("a", "length", [[0, 0], [10, 0]], null, null),
            new("b", "length", [[0, 0], [0, 10]], "root", null),
            new("c", "angle", [[10, 0], [0, 0], [0, 10]], null, null),
            new("d", "note", [[5, 5]], "Check margin", 11),
        ]), 100, 100, errors);
        Assert.Empty(errors);
        Assert.Equal("1 angle, 2 lengths, 1 note", Annotations.Describe(content));
        Assert.Equal("root", content.Items![1].Text);
        // Without a known image size only finite, non-negative points are required.
        Assert.Empty(Errs(new AnnotationContent(null, [new("a", "length", [[5000, 5000], [6000, 6000]], null, null)]), null, null));
        Assert.NotEmpty(Errs(new AnnotationContent(null, [new("a", "length", [[double.NaN, 1], [6, 6]], null, null)]), null, null));
        Assert.NotEmpty(Errs(null, 10, 10));

        static Dictionary<string, string[]> Errs(AnnotationContent? c, int? w, int? h)
        {
            var e = new Dictionary<string, string[]>();
            Annotations.Normalise(c, w, h, e);
            return e;
        }
    }
}
