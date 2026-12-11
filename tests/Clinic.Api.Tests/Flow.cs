using System.Net;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Shared synthetic-data workflows used by the platform tests (always through the real API).</summary>
public sealed class Flow(ClinicApiFactory f)
{
    public const string LaylaName = "Dr. Layla Ahmed";
    public const string OmarName = "Dr. Omar Ali";

    public async Task<Guid> DoctorId(string name)
    {
        var reception = await f.Reception();
        return (await reception.Json("/api/public/doctors")).Items().First(d => d.Str("name") == name).Id();
    }

    public async Task<Guid> NewPatient(string prefix = "Flow")
    {
        var reception = await f.Reception();
        var res = await reception.Post("/api/patients", new { fullName = $"{prefix} {Guid.NewGuid().ToString()[..8]}", phone = "01522334455", confirmDistinct = true, dateOfBirth = "1992-03-04" });
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        return (await Api.Body(res)).Id();
    }

    /// <summary>Books the first free reception slot at least <paramref name="minDays"/> days ahead.</summary>
    public async Task<JsonElement> Book(Guid patientId, string doctorName, int minDays, int maxDays = 170)
    {
        var reception = await f.Reception();
        var doctorId = await DoctorId(doctorName);
        var serviceId = (await reception.Json("/api/public/services")).Items().First().Id();
        using var scope = f.Services.CreateScope();
        var today = scope.ServiceProvider.GetRequiredService<ClinicTime>().Today;
        for (var day = minDays; day < maxDays; day++)
        {
            var date = today.AddDays(day).ToString("yyyy-MM-dd");
            foreach (var time in (await reception.Json($"/api/public/slots?doctorId={doctorId}&date={date}")).GetProperty("times").Items().Select(t => t.GetString()))
            {
                var res = await reception.Post("/api/appointments", new { patientId, doctorId, serviceId, date, time, reason = "Check-up" });
                if (res.StatusCode == HttpStatusCode.Created) return await Api.Body(res);
            }
        }
        throw new InvalidOperationException("No free slot found for the test booking.");
    }

    /// <summary>Reception checks the patient in and sends them to the doctor.</summary>
    public async Task HandOff(JsonElement appointment)
    {
        var reception = await f.Reception();
        var id = appointment.Id();
        var ci = await Api.Body(await reception.Post($"/api/appointments/{id}/check-in", new { version = appointment.GetProperty("version").GetUInt32() }));
        var sent = await reception.Post($"/api/appointments/{id}/send-to-doctor", new { version = ci.GetProperty("version").GetUInt32() });
        Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
    }

    public static object Draft(object[]? plan = null, Guid[]? completedSteps = null) => new
    {
        historyReviewed = true,
        complaints = new[] { "Tooth pain" },
        category = "Dental caries",
        severity = "Moderate",
        tooth = 36,
        findings = new[] { "Visible cavity" },
        notes = "Synthetic test visit.",
        toothFindings = new[] { new { tooth = 36, finding = "Caries (observed)", note = "" } },
        plan = plan ?? [],
        prescriptions = Array.Empty<object>(),
        referrals = Array.Empty<object>(),
        completedSteps,
    };

    /// <summary>Opens a visit for a handed-off appointment, saves the draft and (optionally) signs it.</summary>
    public async Task<Guid> Visit(Api doctor, JsonElement appointment, object draft, bool sign = true)
    {
        await HandOff(appointment);
        var visitId = (await Api.Body(await doctor.Post("/api/visits", new { appointmentId = appointment.Id() }))).Id("visitId");
        var v = await doctor.Json($"/api/visits/{visitId}");
        var saved = await doctor.Put($"/api/visits/{visitId}/draft", new { version = v.GetProperty("version").GetUInt32(), draft });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        if (sign)
        {
            var version = (await Api.Body(saved)).GetProperty("version").GetUInt32();
            var signed = await doctor.Post($"/api/visits/{visitId}/sign", new { version, confirmed = true });
            Assert.True(signed.IsSuccessStatusCode, await signed.Content.ReadAsStringAsync());
        }
        return visitId;
    }

    /// <summary>Provisions a new staff account (temporary password) through the clinical lead.</summary>
    public async Task<(Guid Id, string Email)> Provision(string role = "Reception", string password = "TempPassw0rd!")
    {
        var lead = await f.Doctor();
        var email = $"staff-{Guid.NewGuid():N}@dentalclinic.test";
        var res = await lead.Post("/api/staff", new { fullName = $"Test {role} {Guid.NewGuid().ToString()[..4]}", email, role, specialty = role == "Doctor" ? "General Dentistry" : "", temporaryPassword = password });
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        return ((await Api.Body(res)).Id(), email);
    }

    public async Task<(Api Api, HttpResponseMessage Response)> Login(string email, string password)
    {
        var api = f.Client();
        var res = await api.Post("/api/auth/staff/login", new { email, password });
        return (api, res);
    }
}
