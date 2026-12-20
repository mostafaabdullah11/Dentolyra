using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Clinic.Api.Services.Assistant;
using Clinic.Api.Services.Speech;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Voice input: audio format and limits, transcript cleaning and the chart-command grammar (no model needed).</summary>
public sealed class SpeechRuleTests
{
    [Fact]
    public void A_recording_is_cut_at_its_pauses()
    {
        static float[] Tone(double s) => [.. Enumerable.Range(0, (int)(s * 16000)).Select(i => 0.3f * MathF.Sin(i * 0.1f))];
        static float[] Quiet(double s) => new float[(int)(s * 16000)];
        float[] talk = [.. Quiet(0.5), .. Tone(3), .. Quiet(0.8), .. Tone(0.4), .. Quiet(0.6), .. Tone(4)];
        var cut = Utterances.Split(talk, 1.5);
        Assert.Equal(2, cut.Count);                                          // the single word joins the next utterance
        Assert.InRange(cut[0].Length / 16000.0, 3.7, 4.1);
        Assert.Equal(talk.Length, cut.Sum(c => c.Length));                   // nothing is lost
        Assert.Equal(cut[0].Length, cut[1].Start);
        var nonstop = Utterances.Split(Tone(70), 1.5);
        Assert.All(nonstop, c => Assert.True(c.Length <= Utterances.MaxSeconds * 16000));
        Assert.Equal(70 * 16000, nonstop.Sum(c => c.Length));
        Assert.Empty(Utterances.Split([], 1.5));
    }

    private static float[] Tone(double seconds, float level = 0.2f) =>
        [.. Enumerable.Range(0, (int)(seconds * WavAudio.SampleRate)).Select(i => level * MathF.Sin(i * 0.12f))];

    [Fact]
    public void Wav_reader_accepts_only_16_bit_mono_16_khz_pcm()
    {
        var good = WavAudio.Write(Tone(0.5));
        var (samples, error) = WavAudio.Read(good);
        Assert.Null(error);
        Assert.Equal(8000, samples!.Length);

        static byte[] With(byte[] file, int at, byte value) { var copy = (byte[])file.Clone(); copy[at] = value; return copy; }
        Assert.NotNull(WavAudio.Read(With(good, 22, 2)).Error);                 // stereo
        Assert.NotNull(WavAudio.Read(With(good, 24, 0x44)).Error);              // other sample rate
        Assert.NotNull(WavAudio.Read(With(good, 20, 3)).Error);                 // float samples
        Assert.NotNull(WavAudio.Read(With(good, 0, (byte)'X')).Error);          // not RIFF
        Assert.NotNull(WavAudio.Read("plain text, not audio at all, but long enough for a header"u8).Error);
        Assert.Contains("incomplete", WavAudio.Read(good.AsSpan(0, good.Length - 100)).Error);
        Assert.NotNull(WavAudio.Read([]).Error);
        // A chunk size that points outside the file must not crash or loop.
        Assert.NotNull(WavAudio.Read(With(With(good, 17, 0xFF), 19, 0x7F)).Error);
    }

    [Fact]
    public void Silence_is_recognised_before_the_model_can_invent_words()
    {
        Assert.False(WavAudio.HasSound(new float[WavAudio.SampleRate * 3]));
        Assert.False(WavAudio.HasSound(Tone(3, 0.002f)));
        Assert.True(WavAudio.HasSound([.. new float[16000], .. Tone(0.5)]));
    }

    [Fact]
    public void Segments_become_one_line_per_sentence_without_known_inventions_or_loops()
    {
        var lines = SpeechText.Lines(
        [
            new(" What brings you in?", 0, 2, 0.9f), new(" My tooth hurts", 2.2, 4, 0.9f), new(" when I drink cold water. Since 1.5 weeks.", 4, 6, 0.4f),
            new(" Patient: It wakes me up.", 6, 6.5, 0.9f), new(" [Music]", 6, 7, 0.9f), new(" اشتركوا في القناة", 7, 9, 0.9f), new(" Thanks for watching!", 9, 10, 0.9f),
            new(" Okay.", 10, 11, 0.9f), new(" Okay.", 11, 12, 0.9f), new(" Okay.", 12, 13, 0.9f), new(" Okay.", 13, 14, 0.9f),
        ]);
        Assert.Equal(["What brings you in?", "My tooth hurts when I drink cold water.", "Since 1.5 weeks.", "It wakes me up.", "Okay.", "Okay."], lines.Select(l => l.Text));
        Assert.Equal([false, true, true, false, false, false], lines.Select(l => l.Unsure));
    }

    [Theory]
    [InlineData("Any swelling or fever?", "doctor")]
    [InlineData("إيه اللي تاعبك؟", "doctor")]
    [InlineData("عندك حساسية من أي دوا", "doctor")]
    [InlineData("My tooth hurts.", "patient")]
    [InlineData("ضرسي بيوجعني من يومين", "patient")]
    public void Questions_are_guessed_as_the_dentist(string line, string speaker) => Assert.Equal(speaker, SpeechText.GuessSpeaker(line));

    private static string[] Said(string text) =>
        [.. ChartCommands.Parse(text).Commands.Select(c => $"{c.Tooth}|{c.Condition}|{c.Surfaces}|{c.Status}|{c.Material}")];

    [Theory]
    [InlineData("Tooth 36, occlusal caries.", "36|caries|O|existing|")]
    [InlineData("tooth thirty-six occlusal caries", "36|caries|O|existing|")]
    [InlineData("Tooth three six. Occlusal caries.", "36|caries|O|existing|")]
    [InlineData("Occlusal caries on tooth 36", "36|caries|O|existing|")]
    [InlineData("36 MOD amalgam filling", "36|filling|MOD|existing|Amalgam")]
    [InlineData("Composite on 14 distal and occlusal, done today", "14|filling|OD|completed|Composite")]
    [InlineData("Composite on tooth 14 occlusal", "14|filling|O|existing|Composite")]
    [InlineData("Tooth 11, mesial and incisal caries", "11|caries|MO|existing|")]
    [InlineData("Teeth 36 and 37, distal caries", "36|caries|D|existing|;37|caries|D|existing|")]
    [InlineData("Tooth 46 occlusal caries and root canal treatment planned", "46|caries|O|existing|;46|rct||planned|")]
    [InlineData("Tooth 46 mesial caries. Tooth 48 missing. Tooth 28 extraction planned.", "46|caries|M|existing|;48|missing||existing|;28|extraction||planned|")]
    [InlineData("Tooth 36 caries mesial and distal", "36|caries|MD|existing|")]
    [InlineData("tooth 75 fissure sealant occlusal completed", "75|sealant|O|completed|")]
    [InlineData("Tooth 24 fractured", "24|fracture||existing|")]
    [InlineData("سن 36 تسوس إطباقي", "36|caries|O|existing|")]
    [InlineData("سن ستة وثلاثين، تسوس إطباقي.", "36|caries|O|existing|")]
    [InlineData("ضرس ستة و أربعين حشو كومبوزيت أنسي وإطباقي موجود", "46|filling|MO|existing|Composite")]
    [InlineData("الضرس رقم ٤٨ مفقود", "48|missing||existing|")]
    [InlineData("سن ٢٦ علاج عصب مخطط", "26|rct||planned|")]
    [InlineData("سن 26 حشو عصب تم", "26|rct||completed|")]
    [InlineData("سن 38 مدفون. سن 11 تاج زركونيا مخطط", "38|unerupted||existing|;11|crown||planned|Zirconia")]
    [InlineData("سن 36 occlusal caries", "36|caries|O|existing|")]
    [InlineData("سن 47 مش موجود", "47|missing||existing|")]
    public void Charting_commands_are_read(string text, string expected) => Assert.Equal(expected.Split(';'), Said(text));

    [Theory]
    // Conversation, questions, denials, doubts and incomplete commands never become chart entries.
    [InlineData("My tooth hurts and I think I need a crown.")]
    [InlineData("I am 36 years old and I have caries.")]
    [InlineData("The doctor said tooth 36 has caries")]
    [InlineData("Is there caries on tooth 36?")]
    [InlineData("No caries on tooth 36.")]
    [InlineData("Tooth 36 possible caries occlusal")]
    [InlineData("Tooth 36 not fractured")]
    [InlineData("عندي تسوس في سن 36")]
    [InlineData("ضرسي بيوجعني من تلات أيام")]
    [InlineData("مفيش تسوس في سن 36")]
    [InlineData("عمري 36 سنة وعندي كسر")]
    [InlineData("سن 36 ممكن تسوس إطباقي")]
    [InlineData("هل في تسوس في سن 36؟")]
    [InlineData("Tooth 19 occlusal caries")]             // not an FDI number
    [InlineData("Tooth 99 occlusal caries")]
    [InlineData("Tooth 36 caries")]                      // surface missing
    [InlineData("Tooth 36 extraction")]                  // planned or done?
    [InlineData("Tooth 36 planned and done crown")]
    [InlineData("Tooth 36 crown implant")]
    [InlineData("Tooth 36")]
    [InlineData("Occlusal caries")]
    [InlineData("Tooth 36 allergic to penicillin")]
    [InlineData("Tooth 36 occlusal caries, give amoxicillin")]
    [InlineData("Tooth 36 distal crown")]                // a crown has no surface
    public void Anything_else_is_listed_as_not_understood(string text)
    {
        var result = ChartCommands.Parse(text);
        Assert.Empty(result.Commands);
        Assert.NotEmpty(result.NotUnderstood);
        Assert.All(result.NotUnderstood, r => Assert.NotEmpty(r.Reason));
    }

    [Fact]
    public void An_assumed_status_is_marked_and_a_good_command_survives_a_bad_neighbour()
    {
        var r = ChartCommands.Parse("Tooth 36 crown. My knee hurts. Tooth 37 occlusal caries.");
        Assert.Equal([36, 37], r.Commands.Select(c => c.Tooth));
        Assert.True(r.Commands[0].StatusAssumed);
        Assert.False(r.Commands[1].StatusAssumed); // a finding is always "existing"
        Assert.Contains("knee", Assert.Single(r.NotUnderstood).Heard);
        Assert.Equal("Crown", r.Commands[0].Finding);
    }

    [Fact]
    public async Task One_local_model_works_at_a_time()
    {
        var gate = new InferenceGate();
        using (var first = await gate.EnterAsync(TimeSpan.FromSeconds(1), default))
        {
            Assert.NotNull(first);
            Assert.Null(await gate.EnterAsync(TimeSpan.FromMilliseconds(30), default));
            using var cancel = new CancellationTokenSource(30);
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => gate.EnterAsync(TimeSpan.FromSeconds(5), cancel.Token));
            first.Dispose();
            first.Dispose(); // releasing twice must not open a second slot
        }
        using var again = await gate.EnterAsync(TimeSpan.Zero, default);
        Assert.NotNull(again);
        Assert.Null(await gate.EnterAsync(TimeSpan.Zero, default));
    }
}

/// <summary>Voice endpoints: consent, ownership, limits, privacy and the chart preview (speech model is a TEST DOUBLE).</summary>
[Collection("db")]
public sealed class SpeechApiTests(ClinicApiFactory f)
{
    private static byte[] Speech(double seconds = 1) => WavAudio.Write([.. Enumerable.Range(0, (int)(seconds * 16000)).Select(i => 0.2f * MathF.Sin(i * 0.1f))]);

    private static Task<HttpResponseMessage> Send(Api api, Guid visit, byte[] audio, string query = "purpose=conversation&language=auto&consent=true", string type = "audio/wav")
    {
        var body = new ByteArrayContent(audio);
        body.Headers.ContentType = new MediaTypeHeaderValue(type);
        return api.Http.PostAsync($"/api/visits/{visit}/speech/transcribe?{query}", body);
    }

    private async Task<(Api Doctor, Guid Visit, Guid Patient)> DraftVisit()
    {
        var flow = new Flow(f);
        var patient = await flow.NewPatient("Voice");
        var doctor = await f.Doctor();
        var visit = await flow.Visit(doctor, await flow.Book(patient, Flow.LaylaName, 60), Flow.Draft(), sign: false);
        return (doctor, visit, patient);
    }

    [Fact]
    public async Task A_recording_becomes_editable_lines_and_leaves_no_trace_but_the_audit()
    {
        var (doctor, visit, _) = await DraftVisit();
        f.Speech.Next = new SpeechResult([new("Any pain?", 0, 1, false), new("Zebra marker pain since Monday.", 1, 3, true)], "en");
        var res = await Send(doctor, visit, Speech());
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await Api.Body(res);
        var lines = body.GetProperty("lines").Items().ToList();
        Assert.Equal(["doctor", "patient"], lines.Select(l => l.Str("speaker")));
        Assert.True(lines[1].GetProperty("unsure").GetBoolean());
        Assert.Equal("auto", f.Speech.LastLanguage);

        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var audit = await db.Audit.AsNoTracking().Where(a => a.Action == "SpeechTranscribed" && a.EntityId == visit.ToString()).SingleAsync();
        Assert.Contains("patient consent confirmed", audit.Detail);
        Assert.Contains("recording not stored", audit.Detail);
        Assert.DoesNotContain("Zebra", audit.Detail);
        Assert.False(await db.AssistantNotes.AnyAsync(n => n.VisitId == visit)); // nothing generated or saved by itself
        Assert.DoesNotContain("Zebra", JsonSerializer.Serialize(await doctor.Json($"/api/visits/{visit}")));
    }

    [Fact]
    public async Task Conversations_need_consent_and_chart_dictation_does_not()
    {
        var (doctor, visit, _) = await DraftVisit();
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(doctor, visit, Speech(), "purpose=conversation&language=auto")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(doctor, visit, Speech(), "purpose=conversation&language=auto&consent=false")).StatusCode);
        f.Speech.Next = new SpeechResult([new("Tooth 36 occlusal caries.", 0, 1, false)], "en");
        Assert.Equal(HttpStatusCode.OK, (await Send(doctor, visit, Speech(), "purpose=chart&language=en")).StatusCode);
        Assert.Equal(SpeechPurpose.Chart, f.Speech.LastPurpose);
    }

    [Fact]
    public async Task Audio_limits_format_silence_and_failures_are_clear_errors()
    {
        var (doctor, visit, _) = await DraftVisit();
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await Send(doctor, visit, Speech(), type: "audio/webm")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(doctor, visit, new byte[5000])).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(doctor, visit, Speech(0.1))).StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await Send(doctor, visit, Speech(62), "purpose=chart&language=en")).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(doctor, visit, WavAudio.Write(new float[32000]))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(doctor, visit, Speech(), "purpose=other&language=auto&consent=true")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(doctor, visit, Speech(), "purpose=conversation&language=fr&consent=true")).StatusCode);

        f.Speech.Next = new SpeechResult([], null);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(doctor, visit, Speech())).StatusCode);
        f.Speech.Fail = new InvalidOperationException("secret words");
        var failed = await Send(doctor, visit, Speech());
        Assert.Equal(HttpStatusCode.BadGateway, failed.StatusCode);
        Assert.DoesNotContain("secret words", await failed.Content.ReadAsStringAsync());
        f.Speech.Fail = new AssistantUnavailableException("The local AI is busy with another request.");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Send(doctor, visit, Speech())).StatusCode);
        f.Speech.Fail = null;
        f.Speech.IsAvailable = false;
        try
        {
            Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Send(doctor, visit, Speech())).StatusCode);
            Assert.False((await doctor.Json($"/api/visits/{visit}/speech")).GetProperty("available").GetBoolean());
        }
        finally { f.Speech.IsAvailable = true; }
    }

    [Fact]
    public async Task Only_the_author_of_a_draft_visit_may_use_voice_input()
    {
        var (doctor, visit, _) = await DraftVisit();
        var other = await f.Staff(Demo.Omar);
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(other, visit, Speech())).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await other.Post($"/api/visits/{visit}/speech/chart-commands", new { text = "Tooth 36 missing" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(await f.Reception(), visit, Speech())).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(f.Client(), visit, Speech())).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(doctor, Guid.NewGuid(), Speech())).StatusCode);

        var v = await doctor.Json($"/api/visits/{visit}");
        Assert.Equal(HttpStatusCode.OK, (await doctor.Post($"/api/visits/{visit}/sign", new { version = v.GetProperty("version").GetUInt32(), confirmed = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(doctor, visit, Speech())).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await doctor.Post($"/api/visits/{visit}/speech/chart-commands", new { text = "Tooth 36 missing" })).StatusCode);
    }

    [Fact]
    public async Task Chart_commands_only_propose_and_the_dentist_saves_them_through_the_draft()
    {
        var (doctor, visit, _) = await DraftVisit();
        var before = JsonSerializer.Serialize((await doctor.Json($"/api/visits/{visit}")).GetProperty("draft"));
        var preview = await Api.Body(await doctor.Post($"/api/visits/{visit}/speech/chart-commands", new { text = "Tooth 46 occlusal amalgam filling existing. He is allergic to penicillin." }));
        var command = Assert.Single(preview.GetProperty("commands").Items());
        Assert.Equal("Filling (O, Amalgam)", command.Str("finding"));
        Assert.Single(preview.GetProperty("notUnderstood").Items());
        var v = await doctor.Json($"/api/visits/{visit}");
        Assert.Equal(before, JsonSerializer.Serialize(v.GetProperty("draft"))); // a preview changes nothing

        var saved = await doctor.Put($"/api/visits/{visit}/draft", new
        {
            version = v.GetProperty("version").GetUInt32(),
            draft = new { historyReviewed = true, complaints = new[] { "Tooth pain" }, toothFindings = new[] { new { tooth = 46, condition = command.Str("condition"), surfaces = command.Str("surfaces"), status = command.Str("status"), material = command.Str("material") } } },
        });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var stored = (await doctor.Json($"/api/visits/{visit}")).GetProperty("draft").GetProperty("toothFindings").Items().Single();
        Assert.Equal("Filling (O, Amalgam)", stored.Str("finding"));
        Assert.Equal(HttpStatusCode.BadRequest, (await doctor.Post($"/api/visits/{visit}/speech/chart-commands", new { text = " " })).StatusCode);
    }

    [Fact]
    public async Task Browsers_may_use_the_microphone_only_for_this_site()
    {
        var res = await f.Client().Get("/api/health");
        Assert.Contains("microphone=(self)", res.Headers.GetValues("Permissions-Policy").Single());
        Assert.Contains("media-src 'self' blob:", res.Headers.GetValues("Content-Security-Policy").Single());
    }
}
