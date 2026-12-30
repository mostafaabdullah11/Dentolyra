using System.Net;
using System.Text.Json;

namespace Clinic.Api.Tests;

/// <summary>What a doctor signs often is offered again: only for patients of the same age group, and never against the patient's record.</summary>
[Collection("db")]
public sealed class UsualPrescriptionTests(ClinicApiFactory f)
{
    private readonly Flow flow = new(f);

    async Task<Guid> Patient(string? born)
    {
        var reception = await f.Reception();
        var res = await reception.Post("/api/patients", new { fullName = $"Usual {Guid.NewGuid().ToString()[..8]}", phone = "01522334456", confirmDistinct = true, dateOfBirth = born });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        return (await Api.Body(res)).Id();
    }

    async Task Sign(Api doctor, Guid patient, params (string Medication, string Instructions)[] lines)
    {
        var draft = JsonSerializer.SerializeToNode(Flow.Draft())!.AsObject();
        draft["prescriptions"] = JsonSerializer.SerializeToNode(lines.Select(l => new { medication = l.Medication, instructions = l.Instructions, shared = false }));
        var appointment = await flow.Book(patient, Flow.OmarName, 0);
        var history = await doctor.Put($"/api/doctor/patients/{patient}/history", new { allergyStatus = "None" });
        Assert.True(history.IsSuccessStatusCode, await history.Content.ReadAsStringAsync());
        await flow.Visit(doctor, appointment, draft);
    }

    [Fact]
    public async Task A_doctor_is_offered_what_they_write_often_for_the_same_age_group()
    {
        var doctor = await f.Staff(Demo.Omar);
        var tag = Guid.NewGuid().ToString("N")[..8];
        (string, string) habit = ($"Mouthwash {tag}", "Rinse twice a day."), once = ($"Once {tag}", "For one patient only."), weighed = ($"Syrup {tag}", "7 ml every 6 hours, for 24 kg."),
            forChildren = ($"Drops {tag}", "Three drops a day."), second = ($"Gel {tag}", "Thinly, twice a day."), third = ($"Spray {tag}", "Once a day.");
        var adults = new[] { await Patient("1985-05-05"), await Patient("1990-05-05") };
        foreach (var a in adults) await Sign(doctor, a, habit, weighed, second, third);
        await Sign(doctor, adults[0], once);
        foreach (var c in new[] { await Patient("2020-05-05"), await Patient("2021-05-05") }) await Sign(doctor, c, forChildren);

        async Task<(JsonElement All, List<string> Names)> Offered(Guid patient)
        {
            var r = await doctor.Json($"/api/doctor/prescriptions/usual?patientId={patient}");
            return (r, r.GetProperty("usual").Items().Select(u => u.Str("medication")!).Where(m => m.EndsWith(tag)).Order().ToList());
        }
        var adult = await Offered(adults[1]);
        Assert.Equal(("mine", "adult"), (adult.All.Str("scope"), adult.All.Str("age")));
        Assert.Equal([$"Gel {tag}", $"Mouthwash {tag}", $"Spray {tag}"], adult.Names);

        var child = await Patient("2019-01-01");
        await flow.Book(child, Flow.OmarName, 1);
        var young = await Offered(child);
        Assert.Equal("child", young.All.Str("age"));
        Assert.Equal([$"Drops {tag}"], young.Names);

        // Another doctor with little of their own sees neither these lines (two patients only) nor this patient's page.
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Doctor()).Get($"/api/doctor/prescriptions/usual?patientId={child}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Reception()).Get($"/api/doctor/prescriptions/usual?patientId={child}")).StatusCode);
    }

    [Fact]
    public async Task A_medicine_that_the_record_speaks_against_is_named_but_not_offered()
    {
        var doctor = await f.Staff(Demo.Omar);
        (string, string) usual = ("Amoxicillin", $"500 mg, 1 capsule every 8 hours for 5 days. {Guid.NewGuid().ToString("N")[..6]}");
        var patients = new[] { await Patient("1980-01-01"), await Patient("1981-01-01") };
        foreach (var p in patients) await Sign(doctor, p, usual);

        var allergic = await Patient(null); // the age is not known either
        await flow.Book(allergic, Flow.OmarName, 1);
        var saved = await doctor.Put($"/api/doctor/patients/{allergic}/history", new { allergyStatus = "Known", allergies = new[] { "Penicillin" }, conditions = Array.Empty<string>(), medications = Array.Empty<object>() });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        // Allergies that were never asked about are asked before any medicine: no reason to leave this one out.
        var unasked = await Patient("1982-01-01");
        await flow.Book(unasked, Flow.OmarName, 1);
        Assert.Contains((await doctor.Json($"/api/doctor/prescriptions/usual?patientId={unasked}")).GetProperty("usual").Items(), u => u.Str("instructions") == usual.Item2);

        var r = await doctor.Json($"/api/doctor/prescriptions/usual?patientId={allergic}");
        Assert.Equal("unknown", r.Str("age"));
        Assert.DoesNotContain(r.GetProperty("usual").Items(), u => u.Str("medication") == "Amoxicillin");
        Assert.Contains(r.GetProperty("leftOut").Items(), u => u.Str("medication") == "Amoxicillin");
    }
}
