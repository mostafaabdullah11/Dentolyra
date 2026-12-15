using System.Buffers.Binary;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Synthetic meshes for the scan tests (no real anatomy).</summary>
public static class TestMeshes
{
    /// <summary>A binary STL of a w×h grid of squares (2 triangles each) in the z = 0 plane, 1 mm apart, optional "solid" header.</summary>
    public static byte[] BinaryStl(int w, int h, bool solidHeader = false)
    {
        var count = w * h * 2;
        var bytes = new byte[84 + 50 * count];
        if (solidHeader) Encoding.ASCII.GetBytes("solid grid exported by a scanner").CopyTo(bytes, 0);
        BinaryPrimitives.WriteUInt32LittleEndian(bytes.AsSpan(80), (uint)count);
        var o = 84;
        void Tri(float ax, float ay, float bx, float by, float cx, float cy)
        {
            o += 12; // normal (zero: allowed)
            foreach (var (x, y) in new[] { (ax, ay), (bx, by), (cx, cy) })
            {
                BinaryPrimitives.WriteSingleLittleEndian(bytes.AsSpan(o), x);
                BinaryPrimitives.WriteSingleLittleEndian(bytes.AsSpan(o + 4), y);
                BinaryPrimitives.WriteSingleLittleEndian(bytes.AsSpan(o + 8), (x + y) * 0.1f);
                o += 12;
            }
            o += 2;
        }
        for (var i = 0; i < w; i++)
            for (var j = 0; j < h; j++)
            {
                Tri(i, j, i + 1, j, i + 1, j + 1);
                Tri(i, j, i + 1, j + 1, i, j + 1);
            }
        return bytes;
    }

    public static readonly string AsciiStl = """
        solid tetra
          facet normal 0 0 -1
            outer loop
              vertex 0 0 0
              vertex 10 0 0
              vertex 0 8 0
            endloop
          endfacet
          facet normal 0 0 1
            outer loop
              vertex 0 0 0
              vertex 0 8 0
              vertex 0 0 6.5
            endloop
          endfacet
        endsolid tetra
        """.ReplaceLineEndings("\n");

    public static readonly string AsciiPly = """
        ply
        format ascii 1.0
        comment synthetic test mesh
        element vertex 4
        property float x
        property float y
        property float z
        property uchar red
        property uchar green
        property uchar blue
        element face 1
        property list uchar int vertex_indices
        end_header
        0 0 0 255 255 255
        12 0 0 255 200 200
        12 9 0 250 240 230
        0 9 3 250 240 230
        4 0 1 2 3
        """.ReplaceLineEndings("\n");

    /// <summary>Binary PLY: 4 vertices (float xyz), 2 triangles; little or big endian.</summary>
    public static byte[] BinaryPly(bool bigEndian, int badIndex = -1)
    {
        var header = $"ply\nformat {(bigEndian ? "binary_big_endian" : "binary_little_endian")} 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 2\nproperty list uchar int vertex_indices\nend_header\n";
        var ms = new MemoryStream();
        ms.Write(Encoding.ASCII.GetBytes(header));
        var b4 = new byte[4];
        void F(float v)
        {
            if (bigEndian) BinaryPrimitives.WriteSingleBigEndian(b4, v); else BinaryPrimitives.WriteSingleLittleEndian(b4, v);
            ms.Write(b4);
        }
        void I(int v)
        {
            if (bigEndian) BinaryPrimitives.WriteInt32BigEndian(b4, v); else BinaryPrimitives.WriteInt32LittleEndian(b4, v);
            ms.Write(b4);
        }
        foreach (var (x, y, z) in new[] { (0f, 0f, 0f), (20f, 0f, 0f), (20f, 15f, 2f), (0f, 15f, 2f) }) { F(x); F(y); F(z); }
        ms.WriteByte(3); I(0); I(1); I(badIndex >= 0 ? badIndex : 2);
        ms.WriteByte(3); I(0); I(2); I(3);
        return ms.ToArray();
    }

    public static readonly string Obj = """
        # synthetic quad strip with vertex colours
        v 0 0 0 1 1 1
        v 5 0 0 1 0.9 0.9
        v 5 5 1 1 0.9 0.9
        v 0 5 1 1 1 1
        v 10 0 0 1 1 1
        vt 0 0
        vn 0 0 1
        f 1/1/1 2/1/1 3/1/1 4/1/1
        f -4 5 -3
        """.ReplaceLineEndings("\n");
}

/// <summary>Phase 3e — the server checks every scan file before storing it (pure).</summary>
public sealed class ScanInspectorTests
{
    static ScanInfo? Inspect(byte[] bytes, string name, out string? error) => Scans.Inspect(new MemoryStream(bytes), name, out error);
    static ScanInfo? Inspect(string text, string name, out string? error) => Inspect(Encoding.ASCII.GetBytes(text.Replace("\r\n", "\n")), name, out error);

    [Fact]
    public void Binary_and_ascii_stl_are_measured()
    {
        var grid = Inspect(TestMeshes.BinaryStl(10, 4), "upper.stl", out var e1)!;
        Assert.Null(e1);
        Assert.Equal(("stl", "binary", 80, 240, false), (grid.Format, grid.Encoding, grid.Triangles, grid.Vertices, grid.HasColor));
        Assert.Equal([10d, 4d, 1.4d], grid.Size.Select(v => Math.Round(v, 3)));
        // A binary file whose header starts with "solid" is still binary: the exact size decides.
        Assert.Equal("binary", Inspect(TestMeshes.BinaryStl(3, 3, solidHeader: true), "a.STL", out _)!.Encoding);
        var tetra = Inspect(TestMeshes.AsciiStl, "tetra.stl", out _)!;
        Assert.Equal(("ascii", 2), (tetra.Encoding, tetra.Triangles));
        Assert.Equal([10d, 8d, 6.5d], tetra.Size);
    }

    [Fact]
    public void Damaged_stl_files_are_refused_with_a_reason()
    {
        var truncated = TestMeshes.BinaryStl(4, 4)[..^7];
        Assert.Null(Inspect(truncated, "a.stl", out var e1));
        Assert.Contains("not a valid STL", e1);
        Assert.Null(Inspect(TestMeshes.AsciiStl.Replace("vertex 0 8 0\n    endloop", "endloop"), "a.stl", out var e2));
        Assert.Contains("three vertices", e2);
        Assert.Null(Inspect(TestMeshes.AsciiStl.Replace("vertex 10 0 0", "vertex 10 nan 0"), "a.stl", out var e3));
        Assert.Contains("not numbers", e3);
        Assert.Null(Inspect("solid empty\nendsolid empty\n", "a.stl", out var e4));
        Assert.Contains("no triangles", e4);
    }

    [Fact]
    public void Ply_ascii_binary_both_endians_quads_and_colour()
    {
        var ascii = Inspect(TestMeshes.AsciiPly, "scan.ply", out var e1)!;
        Assert.Null(e1);
        Assert.Equal(("ply", "ascii", 2, 4, true), (ascii.Format, ascii.Encoding, ascii.Triangles, ascii.Vertices, ascii.HasColor)); // one quad = 2 triangles
        Assert.Equal([12d, 9d, 3d], ascii.Size);
        foreach (var big in new[] { false, true })
        {
            var bin = Inspect(TestMeshes.BinaryPly(big), "scan.ply", out var e2)!;
            Assert.Null(e2);
            Assert.Equal(("binary", 2, 4, false), (bin.Encoding, bin.Triangles, bin.Vertices, bin.HasColor));
            Assert.Equal([20d, 15d, 2d], bin.Size);
        }
        Assert.Null(Inspect(TestMeshes.BinaryPly(false, badIndex: 9), "scan.ply", out var e3));
        Assert.Contains("vertex that does not exist", e3);
        Assert.Null(Inspect(TestMeshes.BinaryPly(false)[..^3], "scan.ply", out var e4));
        Assert.Contains("ends too early", e4);
        var cloud = TestMeshes.AsciiPly.Replace("element face 1", "element face 0").Replace("4 0 1 2 3", "");
        Assert.Null(Inspect(cloud, "scan.ply", out var e5));
        Assert.Contains("point cloud", e5);
        Assert.Null(Inspect("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header\n1\n", "a.ply", out var e6));
        Assert.Contains("x, y, z", e6);
        Assert.Null(Inspect("solid x\nend_header\n", "a.ply", out var e7));
        Assert.Contains("start with \"ply\"", e7);
    }

    [Fact]
    public void Obj_with_quads_negative_indices_and_vertex_colours()
    {
        var obj = Inspect(TestMeshes.Obj, "model.obj", out var e1)!;
        Assert.Null(e1);
        Assert.Equal(("obj", 3, 5, true), (obj.Format, obj.Triangles, obj.Vertices, obj.HasColor));
        Assert.Null(Inspect(TestMeshes.Obj.Replace("f -4 5 -3", "f 1 2 9"), "model.obj", out var e2));
        Assert.Contains("vertex 9", e2);
        Assert.Null(Inspect(TestMeshes.Obj.Replace("v 10 0 0", "v 10 x 0"), "model.obj", out var e3));
        Assert.Contains("not a number", e3);
    }

    sealed class HugeStream() : MemoryStream([1, 2, 3])
    {
        public override long Length => Scans.MaxBytes + 1;
    }

    [Fact]
    public void Wrong_type_empty_and_oversized_files_are_refused_and_names_are_cleaned()
    {
        Assert.Null(Inspect(TestMeshes.BinaryStl(1, 1), "scan.dcm", out var e1));
        Assert.Equal("Choose an STL, PLY or OBJ file.", e1);
        Assert.Null(Inspect([], "scan.stl", out var e2));
        Assert.Equal("The file is empty.", e2);
        Assert.Null(Scans.Inspect(new HugeStream(), "big.stl", out var e3));
        Assert.Contains("larger than 100 MB", e3);
        Assert.Equal("upper.stl", Scans.CleanFileName(@"C:\Users\dr\Desktop\upper.stl"));
        Assert.Equal("scan.ply", Scans.CleanFileName("../../etc/sc<an>.ply"));
        Assert.Equal(120, Scans.CleanFileName(new string('a', 300) + ".stl").Length);
    }
}

/// <summary>Phase 3e — scans in the patient record: upload, list, stream back, remove; access and integrity.</summary>
[Collection("db")]
public sealed class ScanTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    static MultipartFormDataContent Form(byte[] file, string name, string kind = "lower", string? capturedOn = "2026-11-21", string? note = null, Guid? visitId = null)
    {
        var form = new MultipartFormDataContent();
        var content = new ByteArrayContent(file);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(content, "file", name);
        form.Add(new StringContent(kind), "kind");
        if (capturedOn is not null) form.Add(new StringContent(capturedOn), "capturedOn");
        if (note is not null) form.Add(new StringContent(note), "note");
        if (visitId is not null) form.Add(new StringContent(visitId.ToString()!), "visitId");
        return form;
    }

    async Task<Guid> PatientWithLayla()
    {
        var patient = await flow.NewPatient("Scan");
        await flow.Book(patient, Flow.LaylaName, 1); // a booking gives the doctor access to the record
        return patient;
    }

    [Fact]
    public async Task Scan_is_checked_stored_encrypted_in_chunks_listed_streamed_back_unchanged_and_audited()
    {
        var patient = await PatientWithLayla();
        var doctor = await f.Doctor();
        var bytes = TestMeshes.BinaryStl(150, 100); // 30,000 triangles, 1.5 MB: two chunks
        var res = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/scans", Form(bytes, @"C:\scans\lower jaw.stl", note: "Pre-treatment record."));
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var scan = await Api.Body(res);
        Assert.Equal(("lower", "Lower jaw", "lower jaw.stl", "stl", "binary"), (scan.Str("kind"), scan.Str("kindLabel"), scan.Str("fileName"), scan.Str("format"), scan.Str("encoding")));
        Assert.Equal(30_000, scan.GetProperty("triangles").GetInt32());
        Assert.Equal(bytes.Length, scan.GetProperty("sizeBytes").GetInt64());
        Assert.Equal([150d, 100d, 25d], scan.GetProperty("size").Items().Select(v => Math.Round(v.GetDouble(), 1)));
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(bytes)), scan.Str("sha256"));
        Assert.Equal(Flow.LaylaName, scan.Str("uploadedBy"));
        Assert.True(scan.GetProperty("canRemove").GetBoolean());

        var list = await doctor.Json($"/api/doctor/patients/{patient}/scans");
        Assert.Equal(scan.Id(), Assert.Single(list.GetProperty("scans").Items()).Id());
        Assert.Equal(0, list.GetProperty("removed").GetInt32());

        var file = await doctor.Get($"/api/doctor/scans/{scan.Id()}/file");
        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        Assert.Equal(bytes, await file.Content.ReadAsByteArrayAsync());
        Assert.Equal("no-store", file.Headers.CacheControl?.ToString());
        Assert.Equal("model/stl", file.Content.Headers.ContentType?.MediaType);
        Assert.Equal("inline", file.Content.Headers.ContentDisposition?.DispositionType);
        var download = await doctor.Get($"/api/doctor/scans/{scan.Id()}/file?download=1");
        Assert.Equal("attachment", download.Content.Headers.ContentDisposition?.DispositionType);
        Assert.Equal("lower jaw.stl", download.Content.Headers.ContentDisposition?.FileNameStar);

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        // Phase 4: the content is in the vault, encrypted in 1 MiB chunks (each with its 16-byte tag), never in plain form.
        var fileId = await db.Scans.Where(s => s.Id == scan.Id()).Select(s => s.FileId).SingleAsync();
        Assert.NotNull(fileId);
        Assert.False(await db.ScanChunks.AnyAsync(c => c.ScanId == scan.Id()));
        var chunks = await db.StoredFileChunks.Where(c => c.FileId == fileId).OrderBy(c => c.Index).Select(c => c.Data).ToListAsync();
        Assert.Equal([FileVault.ChunkSize + 16, bytes.Length - FileVault.ChunkSize + 16], chunks.Select(c => c.Length));
        Assert.True(chunks[0].AsSpan().IndexOf(bytes.AsSpan(84, 64)) < 0);
        foreach (var action in new[] { "ScanUploaded", "PatientScansViewed", "ScanViewed" })
            Assert.True(await db.Audit.AnyAsync(a => a.Action == action), action);
        // The audit entry names the format and size, never the note.
        Assert.DoesNotContain(await db.Audit.Where(a => a.Action == "ScanUploaded").Select(a => a.Detail).ToListAsync(), d => d != null && d.Contains("Pre-treatment"));
    }

    [Fact]
    public async Task Upload_validation_explains_each_problem()
    {
        var patient = await PatientWithLayla();
        var other = await PatientWithLayla();
        var doctor = await f.Doctor();
        var otherVisit = await flow.Visit(doctor, await flow.Book(other, Flow.LaylaName, 2), Flow.Draft(), sign: false);
        var cases = new (MultipartFormDataContent Form, string Field, string Message)[]
        {
            (Form(TestMeshes.BinaryStl(2, 2), "a.stl", kind: "jaw"), "kind", "Choose what the scan shows"),
            (Form(TestMeshes.BinaryStl(2, 2), "a.stl", capturedOn: "2099-01-01"), "capturedOn", "cannot be in the future"),
            (Form(TestMeshes.BinaryStl(2, 2), "a.stl", capturedOn: "1980-01-01"), "capturedOn", "before the patient's date of birth"),
            (Form(TestMeshes.BinaryStl(2, 2), "a.stl", capturedOn: null), "capturedOn", "Enter the date"),
            (Form(TestMeshes.BinaryStl(2, 2), "a.stl", note: new string('n', 501)), "note", "under 500"),
            (Form(TestMeshes.BinaryStl(2, 2), "a.stl", visitId: otherVisit), "visitId", "does not belong to this patient"),
            (Form(Encoding.ASCII.GetBytes("not a mesh at all"), "a.stl"), "file", "not a valid STL"),
            (Form(TestMeshes.BinaryStl(2, 2), "a.dcm"), "file", "Choose an STL, PLY or OBJ file"),
        };
        foreach (var (form, field, message) in cases)
        {
            var res = await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/scans", form);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            var body = await Api.Body(res);
            Assert.Contains(message, body.GetProperty("errors").GetProperty(field)[0].GetString());
        }
        Assert.Equal(0, (await doctor.Json($"/api/doctor/patients/{patient}/scans")).GetProperty("scans").GetArrayLength());
        // A PLY and an OBJ are accepted too, and a scan can belong to one of the patient's visits.
        var visit = await flow.Visit(doctor, await flow.Book(patient, Flow.LaylaName, 3), Flow.Draft(), sign: false);
        Assert.Equal(HttpStatusCode.Created, (await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/scans", Form(Encoding.ASCII.GetBytes(TestMeshes.AsciiPly), "bite.ply", kind: "bite", visitId: visit))).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/scans", Form(Encoding.ASCII.GetBytes(TestMeshes.Obj), "model.obj", kind: "other"))).StatusCode);
        var scans = (await doctor.Json($"/api/doctor/patients/{patient}/scans")).GetProperty("scans").Items().ToList();
        Assert.Equal(2, scans.Count);
        Assert.Contains(scans, s => s.Str("format") == "ply" && s.GetProperty("hasColor").GetBoolean() && s.Id("visitId") == visit);
    }

    [Fact]
    public async Task Scans_need_clinical_access_and_the_doctor_role()
    {
        var patient = await PatientWithLayla();
        var doctor = await f.Doctor();
        var created = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/scans", Form(TestMeshes.BinaryStl(3, 3), "a.stl")));
        var omar = await f.Staff(Demo.Omar); // no care relationship with this patient
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/patients/{patient}/scans")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Get($"/api/doctor/scans/{created.Id()}/file")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Http.PostAsync($"/api/doctor/patients/{patient}/scans", Form(TestMeshes.BinaryStl(3, 3), "a.stl"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await omar.Post($"/api/doctor/scans/{created.Id()}/remove", new { reason = "Not mine to remove" })).StatusCode);
        var reception = await f.Reception();
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get($"/api/doctor/patients/{patient}/scans")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Get($"/api/doctor/scans/{created.Id()}/file")).StatusCode);
        // Without the CSRF header an upload is refused before anything is read.
        var bare = f.CreateClient();
        Assert.Equal(HttpStatusCode.Forbidden, (await bare.PostAsync($"/api/doctor/patients/{patient}/scans", Form(TestMeshes.BinaryStl(3, 3), "a.stl"))).StatusCode);
    }

    [Fact]
    public async Task A_scan_is_removed_from_view_with_a_reason_and_its_content_can_never_change()
    {
        var patient = await PatientWithLayla();
        var doctor = await f.Doctor();
        var scan = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/scans", Form(TestMeshes.BinaryStl(4, 4), "wrong.stl")));
        var id = scan.Id();

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        // Phase 4: the content is in the vault; its rows are append-only like the scan's own.
        var fileId = (await db.Scans.Where(s => s.Id == id).Select(s => s.FileId).SingleAsync())!.Value;
        foreach (var (sql, key) in new[]
        {
            ("""UPDATE clinic."StoredFileChunks" SET "Data" = '\x00' WHERE "FileId" = {0}""", fileId),
            ("""DELETE FROM clinic."StoredFileChunks" WHERE "FileId" = {0}""", fileId),
            ("""DELETE FROM clinic."StoredFiles" WHERE "Id" = {0}""", fileId),
            ("""UPDATE clinic."Scans" SET "Note" = 'edited' WHERE "Id" = {0}""", id),
            ("""UPDATE clinic."Scans" SET "FileId" = NULL WHERE "Id" = {0}""", id),
            ("""UPDATE clinic."Scans" SET "RemovedAt" = now(), "RemovedBy" = "UploadedBy", "RemovedReason" = 'x', "Triangles" = 1 WHERE "Id" = {0}""", id),
            ("""DELETE FROM clinic."Scans" WHERE "Id" = {0}""", id),
        })
        {
            var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(sql, key));
            Assert.Contains("immutable", ex.Message);
        }

        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post($"/api/doctor/scans/{id}/remove", new { reason = "no" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await doctor.Post($"/api/doctor/scans/{id}/remove", new { reason = "Uploaded to the wrong patient" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post($"/api/doctor/scans/{id}/remove", new { reason = "Uploaded to the wrong patient" })).StatusCode);
        var list = await doctor.Json($"/api/doctor/patients/{patient}/scans");
        Assert.Equal(0, list.GetProperty("scans").GetArrayLength());
        Assert.Equal(1, list.GetProperty("removed").GetInt32());
        Assert.Equal(HttpStatusCode.NotFound, (await doctor.Get($"/api/doctor/scans/{id}/file")).StatusCode);
        // Kept for the record: the content is still there and the removal cannot be undone.
        Assert.Equal(1, await db.StoredFileChunks.CountAsync(c => c.FileId == fileId));
        var undo = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync("""UPDATE clinic."Scans" SET "RemovedAt" = NULL WHERE "Id" = {0}""", id));
        Assert.Contains("already removed", undo.Message);
        Assert.True(await db.Audit.AnyAsync(a => a.Action == "ScanRemoved" && a.EntityId == id.ToString()));
    }

    [Fact]
    public async Task Scans_appear_in_the_timeline_and_the_list_names_the_patient()
    {
        var patient = await PatientWithLayla();
        var doctor = await f.Doctor();
        var visit = await flow.Visit(doctor, await flow.Book(patient, Flow.LaylaName, 2), Flow.Draft(), sign: false);
        var kept = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/scans", Form(TestMeshes.BinaryStl(3, 3), "upper.stl", kind: "upper", capturedOn: "2026-11-20", note: "Before the bleaching", visitId: visit)));
        var wrong = await Api.Body(await doctor.Http.PostAsync($"/api/doctor/patients/{patient}/scans", Form(TestMeshes.BinaryStl(3, 3), "bite.stl", kind: "bite", capturedOn: "2026-11-19")));
        Assert.Equal(HttpStatusCode.NoContent, (await doctor.Post($"/api/doctor/scans/{wrong.Id()}/remove", new { reason = "Uploaded to the wrong patient" })).StatusCode);

        // The list carries the patient header, without contact details.
        var list = await doctor.Json($"/api/doctor/patients/{patient}/scans");
        var header = list.GetProperty("patient");
        Assert.Equal(patient, header.Id());
        Assert.StartsWith("P-", header.Str("code"));
        Assert.False(string.IsNullOrWhiteSpace(header.Str("fullName")));
        Assert.Equal(JsonValueKind.Null, header.GetProperty("phone").ValueKind);
        Assert.Equal(JsonValueKind.Null, header.GetProperty("email").ValueKind);
        // An unknown patient looks the same as one without access (no existence leak).
        Assert.Equal(HttpStatusCode.Forbidden, (await doctor.Get($"/api/doctor/patients/{Guid.NewGuid()}/scans")).StatusCode);

        var timeline = await doctor.Json($"/api/doctor/patients/{patient}/timeline");
        var imaging = timeline.GetProperty("events").Items().Where(e => e.Str("type") == "imaging").ToList();
        Assert.Equal(3, imaging.Count);
        Assert.Equal(3, timeline.GetProperty("counts").GetProperty("imaging").GetInt32());

        // A scan that is still in the record can be opened from its entry ("scan-" id) and belongs to its visit.
        var added = imaging.Single(e => e.Str("id") == $"scan-{kept.Id()}");
        Assert.Equal("3D scan added: upper jaw", added.Str("title"));
        Assert.Equal("Captured Nov 20, 2026 · Before the bleaching", added.Str("detail"));
        Assert.Equal(Flow.LaylaName, added.Str("actor"));
        Assert.Equal(visit.ToString(), added.Str("visitId"));

        // A removed scan keeps its "added" entry under another id (its file is no longer served) plus a removal with the reason.
        Assert.DoesNotContain(imaging, e => e.Str("id") == $"scan-{wrong.Id()}");
        var stale = imaging.Single(e => e.Str("id") == $"scanx-{wrong.Id()}");
        Assert.Equal("3D scan added: bite", stale.Str("title"));
        Assert.Equal("Captured Nov 19, 2026", stale.Str("detail"));
        var removal = imaging.Single(e => e.Str("id") == $"scanr-{wrong.Id()}");
        Assert.Equal("3D scan removed: bite", removal.Str("title"));
        Assert.Equal("Reason: Uploaded to the wrong patient", removal.Str("detail"));
        Assert.Equal("warning", removal.Str("tone"));
        var events = timeline.GetProperty("events").Items().ToList();
        Assert.True(events.IndexOf(removal) < events.IndexOf(stale), "newest first: the removal comes before the upload it undoes");
    }
}

[Collection("db")]
public sealed class SeedScanTests(ClinicApiFactory f)
{
    [Fact]
    public async Task Seeded_patient_has_three_synthetic_scans_that_pass_the_upload_checks()
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var maya = await db.Patients.AsNoTracking().FirstAsync(p => p.Code == "P-1001");
        var doctor = await f.Doctor();
        var scans = (await doctor.Json($"/api/doctor/patients/{maya.Id}/scans")).GetProperty("scans").Items().ToList();
        Assert.Equal(3, scans.Count);
        Assert.Equal(["lower", "lower", "upper"], scans.Select(s => s.Str("kind")).Order());
        Assert.All(scans, s =>
        {
            Assert.Equal(("ply", "binary"), (s.Str("format"), s.Str("encoding")));
            Assert.True(s.GetProperty("hasColor").GetBoolean());
            Assert.InRange(s.GetProperty("triangles").GetInt32(), 20_000, 60_000);
            Assert.Contains("Synthetic demonstration scan", s.Str("note"));
            // An adult arch is roughly 50–70 mm wide.
            Assert.InRange(s.GetProperty("size")[0].GetDouble(), 45, 75);
        });
        // Newest first: the November lower scan belongs to the visit with the gingival inflammation.
        Assert.Contains("swollen", scans[0].Str("note"));
        var bytes = await (await doctor.Get($"/api/doctor/scans/{scans[0].Id()}/file")).Content.ReadAsByteArrayAsync();
        Assert.Equal(scans[0].Str("sha256"), Convert.ToHexStringLower(SHA256.HashData(bytes)));
    }
}
