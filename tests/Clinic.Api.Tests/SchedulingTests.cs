using System.Net;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>U02 online booking, U03 deduplication, U04 calendar/concurrency, U05 check-in & handoff, E2E 3.</summary>
[Collection("db")]
public sealed class SchedulingTests(ClinicApiFactory f)
{
    private static int _dayOffset = 20;
    /// <summary>A distinct future day per test so tests never fight over slots.</summary>
    private static string FreshDate(ClinicApiFactory f)
    {
        using var scope = f.Services.CreateScope();
        var today = scope.ServiceProvider.GetRequiredService<ClinicTime>().Today;
        return today.AddDays(Interlocked.Increment(ref _dayOffset)).ToString("yyyy-MM-dd");
    }

    private async Task<(Guid DoctorId, Guid ServiceId)> LaylaAndService()
    {
        var api = f.Client();
        var doctors = await api.Json("/api/public/doctors");
        var services = await api.Json("/api/public/services");
        return (doctors.Items().First(d => d.Str("name") == "Dr. Layla Ahmed").Id(), services.Items().First().Id());
    }

    /// <summary>A mobile number no other test uses: each number may hold only 3 upcoming online bookings.</summary>
    private static string Phone() => $"010{Random.Shared.Next(0, 100_000_000):D8}";

    private async Task<(Api Api, Guid RequestId)> StartBooking(string date, string time, string? email = null, string? phone = null)
    {
        var (doctor, service) = await LaylaAndService();
        var api = f.Client();
        var res = await api.Post("/api/public/booking/start", new { doctorId = doctor, serviceId = service, date, time, fullName = "Test Booker", phone = phone ?? Phone(), email });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        return (api, (await Api.Body(res)).Id("bookingRequestId"));
    }

    [Fact]
    public async Task Public_booking_needs_no_email_or_code_and_is_idempotent()
    {
        var date = FreshDate(f);
        var sentBefore = f.Email.Sent.Count;
        var (api, req) = await StartBooking(date, "10:00"); // name and mobile only

        // Starting holds nothing: the time is taken only by the confirmation.
        var slotsBefore = await api.Json($"/api/public/slots?doctorId={(await LaylaAndService()).DoctorId}&date={date}");
        Assert.Contains("10:00", slotsBefore.GetProperty("times").Items().Select(t => t.GetString()));
        Assert.Equal(sentBefore, f.Email.Sent.Count); // no code is sent

        var ok = await Api.Body(await api.Post("/api/public/booking/confirm", new { bookingRequestId = req }));
        Assert.Equal("Confirmed", ok.Str("status"));
        var again = await Api.Body(await api.Post("/api/public/booking/confirm", new { bookingRequestId = req }));
        Assert.Equal(ok.Str("reference"), again.Str("reference")); // duplicate retry returns the original

        var slotsAfter = await api.Json($"/api/public/slots?doctorId={(await LaylaAndService()).DoctorId}&date={date}");
        Assert.DoesNotContain("10:00", slotsAfter.GetProperty("times").Items().Select(t => t.GetString()));

        // An online booking never attaches to a chart by itself.
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var appt = await db.Appointments.SingleAsync(a => a.Reference == ok.Str("reference"));
        Assert.Null(appt.PatientId);
        Assert.Equal("Online", appt.Source);
        Assert.Null(appt.ContactEmail);
    }

    [Fact]
    public async Task An_email_given_online_is_checked_and_kept_for_appointment_emails()
    {
        var (doctor, service) = await LaylaAndService();
        var api = f.Client();
        var date = FreshDate(f);
        var bad = await api.Post("/api/public/booking/start", new { doctorId = doctor, serviceId = service, date, time = "10:00", fullName = "Test Booker", phone = Phone(), email = "not-an-email" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.True((await Api.Body(bad)).GetProperty("errors").TryGetProperty("email", out _));

        var email = $"book-{Guid.NewGuid():N}@example.test";
        var (_, req) = await StartBooking(date, "10:00", email: $"  {email.ToUpperInvariant()} ");
        var ok = await Api.Body(await api.Post("/api/public/booking/confirm", new { bookingRequestId = req }));
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        Assert.Equal(email, (await db.Appointments.SingleAsync(a => a.Reference == ok.Str("reference"))).ContactEmail);
    }

    [Fact]
    public async Task One_mobile_number_holds_at_most_three_upcoming_online_bookings()
    {
        var date = FreshDate(f);
        var phone = Phone();
        foreach (var time in new[] { "09:00", "09:30" })
        {
            var (api, req) = await StartBooking(date, time, phone: phone);
            Assert.Equal(HttpStatusCode.OK, (await api.Post("/api/public/booking/confirm", new { bookingRequestId = req })).StatusCode);
        }
        // Two requests started side by side both pass the first check; only one of them may be confirmed.
        var third = await StartBooking(date, "10:00", phone: phone);
        var fourth = await StartBooking(date, "10:30", phone: phone);
        Assert.Equal(HttpStatusCode.OK, (await third.Api.Post("/api/public/booking/confirm", new { bookingRequestId = third.RequestId })).StatusCode);
        var refused = await fourth.Api.Post("/api/public/booking/confirm", new { bookingRequestId = fourth.RequestId });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains("call the clinic", (await Api.Body(refused)).GetProperty("errors").GetProperty("phone")[0].GetString());

        var (doctor, service) = await LaylaAndService();
        var again = await f.Client().Post("/api/public/booking/start", new { doctorId = doctor, serviceId = service, date, time = "11:00", fullName = "Test Booker", phone, email = (string?)null });
        Assert.Equal(HttpStatusCode.BadRequest, again.StatusCode);
        Assert.True((await Api.Body(again)).GetProperty("errors").TryGetProperty("phone", out _));
        // Another number books the same day as usual.
        await StartBooking(date, "11:00");
    }

    [Fact]
    public async Task Parallel_bookings_for_the_same_slot_confirm_exactly_one()
    {
        var date = FreshDate(f);
        var a = await StartBooking(date, "11:00");
        var b = await StartBooking(date, "11:00");
        var results = await Task.WhenAll(
            a.Api.Post("/api/public/booking/confirm", new { bookingRequestId = a.RequestId }),
            b.Api.Post("/api/public/booking/confirm", new { bookingRequestId = b.RequestId }));
        Assert.Single(results, r => r.StatusCode == HttpStatusCode.OK);
        var conflict = Assert.Single(results, r => r.StatusCode == HttpStatusCode.Conflict);
        var body = await Api.Body(conflict);
        Assert.True(body.GetProperty("alternatives").GetArrayLength() > 0);

        // The loser picks an alternative with the same request.
        var loser = results[0].StatusCode == HttpStatusCode.Conflict ? a : b;
        var alt = body.GetProperty("alternatives")[0];
        var retry = await loser.Api.Post("/api/public/booking/confirm", new { bookingRequestId = loser.RequestId, date = alt.Str("date"), time = alt.Str("time") });
        Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
    }

    [Fact]
    public async Task Parallel_reception_bookings_for_the_same_slot_confirm_exactly_one()
    {
        var date = FreshDate(f);
        var (doctor, service) = await LaylaAndService();
        var r1 = await f.Reception();
        var r2 = await f.Reception();
        var patients = await r1.Json("/api/patients?q=P-100");
        var p1 = patients.Items().ElementAt(0).GetProperty("patient").Id();
        var p2 = patients.Items().ElementAt(1).GetProperty("patient").Id();
        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(i =>
            (i % 2 == 0 ? r1 : r2).Post("/api/appointments", new { patientId = i % 2 == 0 ? p1 : p2, doctorId = doctor, serviceId = service, date, time = "12:00" })));
        Assert.Single(results, r => r.StatusCode == HttpStatusCode.Created);
        Assert.All(results.Where(r => r.StatusCode != HttpStatusCode.Created), r => Assert.Equal(HttpStatusCode.Conflict, r.StatusCode));
    }

    [Fact]
    public async Task Booking_outside_working_hours_or_in_the_past_is_rejected()
    {
        var (doctor, service) = await LaylaAndService();
        var api = f.Client();
        var late = await api.Post("/api/public/booking/start", new { doctorId = doctor, serviceId = service, date = FreshDate(f), time = "21:00", fullName = "Test", phone = Phone(), email = "x@example.test" });
        Assert.Equal(HttpStatusCode.BadRequest, late.StatusCode);
        Assert.True((await Api.Body(late)).GetProperty("errors").TryGetProperty("time", out _));
        var misaligned = await api.Post("/api/public/booking/start", new { doctorId = doctor, serviceId = service, date = FreshDate(f), time = "10:15", fullName = "Test", phone = Phone(), email = "x@example.test" });
        Assert.Equal(HttpStatusCode.BadRequest, misaligned.StatusCode);
        Assert.True((await Api.Body(misaligned)).GetProperty("errors").TryGetProperty("time", out _));
        var past = await api.Post("/api/public/booking/start", new { doctorId = doctor, serviceId = service, date = "2020-01-01", time = "10:00", fullName = "Test", phone = Phone(), email = "x@example.test" });
        Assert.Equal(HttpStatusCode.BadRequest, past.StatusCode);
        Assert.True((await Api.Body(past)).GetProperty("errors").TryGetProperty("time", out _));
    }

    [Fact]
    public async Task Shared_phone_triggers_review_and_exact_duplicates_are_blocked()
    {
        var reception = await f.Reception();
        var dup = await reception.Post("/api/patients", new { fullName = "maya hassan", phone = "010 0000 0101" });
        Assert.Equal(HttpStatusCode.Conflict, dup.StatusCode);
        Assert.Contains("already registered", (await Api.Body(dup)).Str("detail"));

        var shared = await reception.Post("/api/patients", new { fullName = "Laila Hassan Sibling", phone = "01000000101" });
        Assert.Equal(HttpStatusCode.Conflict, shared.StatusCode);
        Assert.True((await Api.Body(shared)).GetProperty("requiresConfirmation").GetBoolean());

        var created = await reception.Post("/api/patients", new { fullName = "Laila Hassan Sibling", phone = "01000000101", confirmDistinct = true });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var body = await Api.Body(created);
        Assert.StartsWith("P-", body.Str("code"));
        Assert.NotEqual(Guid.Empty, body.Id());
    }

    [Fact]
    public async Task Online_booking_check_in_requires_identity_then_reaches_the_doctor_queue()
    {
        var date = (await StartAndConfirmToday());
        var reception = await f.Reception();
        var doctor = await f.Doctor();
        var appt = date;

        var noIdentity = await reception.Post($"/api/appointments/{appt.Id}/check-in", new { version = appt.Version });
        Assert.Equal(HttpStatusCode.BadRequest, noIdentity.StatusCode);

        var registered = await Api.Body(await reception.Post("/api/patients", new { fullName = $"Walk In {Guid.NewGuid().ToString()[..6]}", phone = "01277778888", confirmDistinct = true }));
        var checkedIn = await Api.Body(await reception.Post($"/api/appointments/{appt.Id}/check-in", new { patientId = registered.Id(), version = appt.Version }));
        Assert.Equal("CheckedIn", checkedIn.Str("status"));

        var sent = await Api.Body(await reception.Post($"/api/appointments/{appt.Id}/send-to-doctor", new { version = checkedIn.GetProperty("version").GetUInt32() }));
        Assert.Equal("WithDoctor", sent.Str("status"));

        // Same AppointmentId and PatientId appear in the doctor's queue, without contact details.
        var queue = await doctor.Json($"/api/doctor/queue?date={appt.Date}");
        var item = queue.GetProperty("appointments").Items().Single(a => a.Id() == appt.Id);
        Assert.Equal("WithDoctor", item.Str("status"));
        Assert.Equal(registered.Id(), item.GetProperty("patientId").GetGuid());
        Assert.Equal(JsonValueKind.Null, item.GetProperty("contactPhone").ValueKind);
    }

    private async Task<(Guid Id, uint Version, string Date)> StartAndConfirmToday()
    {
        // Reception-created walk-in style booking for a fresh future day, then turned into an unlinked online one.
        var date = FreshDate(f);
        var (api, req) = await StartBooking(date, "09:30");
        var ok = await Api.Body(await api.Post("/api/public/booking/confirm", new { bookingRequestId = req }));
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClinicDbContext>();
        var a = await db.Appointments.SingleAsync(x => x.Reference == ok.Str("reference"));
        var version = await f.DayOfVisit(a.Id); // the day of the visit has come
        return (a.Id, version, scope.ServiceProvider.GetRequiredService<ClinicTime>().Today.ToString("yyyy-MM-dd"));
    }

    [Fact]
    public async Task Reschedule_and_cancel_need_reasons_keep_history_and_release_the_slot()
    {
        var reception = await f.Reception();
        var (doctor, service) = await LaylaAndService();
        var date = FreshDate(f);
        var patient = (await reception.Json("/api/patients?q=P-1004")).Items().First().GetProperty("patient").Id();
        // The booking form asks for the chosen patient by id: one row, however many patients the clinic has.
        Assert.Equal("P-1004", Assert.Single((await reception.Json($"/api/patients?q={patient}")).Items()).GetProperty("patient").Str("code"));
        var created = await Api.Body(await reception.Post("/api/appointments", new { patientId = patient, doctorId = doctor, serviceId = service, date, time = "14:00" }));
        var id = created.Id();

        var noReason = await reception.Post($"/api/appointments/{id}/reschedule", new { date, time = "15:00", version = created.GetProperty("version").GetUInt32() });
        Assert.Equal(HttpStatusCode.BadRequest, noReason.StatusCode);
        var moved = await Api.Body(await reception.Post($"/api/appointments/{id}/reschedule", new { date, time = "15:00", reason = "Patient asked for later", version = created.GetProperty("version").GetUInt32() }));
        Assert.Equal("15:00", moved.Str("time"));
        Assert.Equal("Confirmed", moved.Str("status"));

        // Stale version is rejected (no silent overwrite).
        var stale = await reception.Post($"/api/appointments/{id}/cancel", new { reason = "Duplicate booking", version = created.GetProperty("version").GetUInt32() });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);

        var cancelled = await Api.Body(await reception.Post($"/api/appointments/{id}/cancel", new { reason = "Patient requested cancellation", version = moved.GetProperty("version").GetUInt32() }));
        Assert.Equal("Cancelled", cancelled.Str("status"));

        var detail = await reception.Json($"/api/appointments/{id}");
        var actions = detail.GetProperty("events").Items().Select(e => e.Str("action")).ToList();
        Assert.Contains("Rescheduled", actions);
        Assert.Contains("StatusChanged", actions);

        // Slot released: the same time can be booked again.
        var rebook = await reception.Post("/api/appointments", new { patientId = patient, doctorId = doctor, serviceId = service, date, time = "15:00" });
        Assert.Equal(HttpStatusCode.Created, rebook.StatusCode);
        // Cancelled cannot be reactivated by check-in.
        Assert.Equal(HttpStatusCode.Conflict, (await reception.Post($"/api/appointments/{id}/check-in", new { version = cancelled.GetProperty("version").GetUInt32() })).StatusCode);
    }

    [Fact]
    public async Task Doctor_only_sees_own_appointments_and_no_contact_details()
    {
        var omar = await f.Staff(Demo.Omar);
        var list = await omar.Json("/api/appointments");
        Assert.All(list.Items(), a =>
        {
            Assert.Equal("Dr. Omar Ali", a.Str("doctorName"));
            Assert.Equal(JsonValueKind.Null, a.GetProperty("contactEmail").ValueKind);
        });
    }

    [Fact]
    public async Task Reception_follow_ups_show_referral_destination_but_never_the_clinical_reason()
    {
        var reception = await f.Reception();
        var res = await reception.Get("/api/reception/follow-ups");
        var text = await res.Content.ReadAsStringAsync();
        Assert.Contains("Orthodontics", text);
        Assert.DoesNotContain("private clinical note", text);
        Assert.DoesNotContain("Crowding", text);
    }
}
