using System.Net;
using System.Text.Json;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Clinic.Api.Tests;

/// <summary>Phase 6: lengths and overlaps, time off, moving bookings, the desk (late, no-show, queue, handoff), waiting list and emails.</summary>
[Collection("db")]
public sealed class ReceptionFlowTests(ClinicApiFactory f)
{
    private readonly Flow _flow = new(f);

    private async Task<T> Db<T>(Func<ClinicDbContext, ClinicTime, Task<T>> work)
    {
        using var scope = f.Services.CreateScope();
        return await work(scope.ServiceProvider.GetRequiredService<ClinicDbContext>(), scope.ServiceProvider.GetRequiredService<ClinicTime>());
    }

    private Task<string> Day(int ahead) => Db((_, t) => Task.FromResult(t.Today.AddDays(ahead).ToString("yyyy-MM-dd")));

    /// <summary>A doctor of their own for a test (every day 09:00–17:00, break 13:00), so tests never fight over times.</summary>
    private async Task<(Guid Id, string Name, Api Api)> NewDoctor()
    {
        var (_, email) = await _flow.Provision("Doctor");
        var (id, name) = await Db(async (db, _) =>
        {
            var u = await db.StaffUsers.Include(x => x.Doctor).FirstAsync(x => x.Email == email);
            u.MustChangePassword = false;
            (u.Doctor!.WorkDays, u.Doctor.WorkStart, u.Doctor.WorkEnd, u.Doctor.BreakStart, u.Doctor.BreakEnd) = (127, new(9, 0), new(17, 0), new(13, 0), new(13, 30));
            await db.SaveChangesAsync();
            return (u.Doctor.Id, u.FullName);
        });
        return (id, name, (await _flow.Login(email, "TempPassw0rd!")).Api);
    }

    private async Task<Guid> Service(string name) => (await f.Client().Json("/api/public/services")).Items().First(s => s.Str("name") == name).Id();

    private async Task<HttpResponseMessage> Book(Api reception, Guid patientId, Guid doctorId, string date, string time, string service = "Dental consultation") =>
        await reception.Post("/api/appointments", new { patientId, doctorId, serviceId = await Service(service), date, time });

    private static async Task<JsonElement> Ok(HttpResponseMessage res, HttpStatusCode expected = HttpStatusCode.OK)
    {
        Assert.True(res.StatusCode == expected, $"{(int)res.StatusCode}: {await res.Content.ReadAsStringAsync()}");
        return await Api.Body(res);
    }

    private static uint V(JsonElement a) => a.GetProperty("version").GetUInt32();

    private async Task<List<string>> Slots(Api api, Guid doctor, string date, int minutes = 30) =>
        (await api.Json($"/api/public/slots?doctorId={doctor}&date={date}&minutes={minutes}")).GetProperty("times").Items().Select(t => t.GetString()!).ToList();

    // ---- Lengths and overlaps ----

    [Fact]
    public async Task Visits_of_different_lengths_never_overlap()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var date = await Day(5);

        var filling = await Ok(await Book(reception, await _flow.NewPatient(), doctor, date, "10:00", "Filling"), HttpStatusCode.Created);
        Assert.Equal((60, "11:00"), (filling.GetProperty("durationMinutes").GetInt32(), filling.Str("endTime")));

        var halfHour = await Slots(reception, doctor, date);
        Assert.DoesNotContain("10:00", halfHour);
        Assert.DoesNotContain("10:30", halfHour);
        Assert.Contains("11:00", halfHour);
        var hour = await Slots(reception, doctor, date, 60);
        Assert.DoesNotContain("09:30", hour); // would run into 10:00
        Assert.DoesNotContain("12:30", hour); // would run into the break
        Assert.DoesNotContain("16:30", hour); // would run past the end of the day
        Assert.Contains("09:00", hour);

        var second = await Book(reception, await _flow.NewPatient(), doctor, date, "10:30");
        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
        var body = await Api.Body(second);
        Assert.Equal("DoctorBusy", body.Str("code"));
        Assert.NotEmpty(body.GetProperty("alternatives").Items());
        Assert.Equal(HttpStatusCode.BadRequest, (await Book(reception, await _flow.NewPatient(), doctor, date, "12:30", "Filling")).StatusCode);
    }

    [Fact]
    public async Task Parallel_overlapping_bookings_confirm_exactly_one()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var date = await Day(6);
        var patients = new List<Guid>();
        for (var i = 0; i < 6; i++) patients.Add(await _flow.NewPatient());
        // Two start times, one hour each: every pair overlaps, so only one of the six can exist.
        var results = await Task.WhenAll(patients.Select((p, i) => Book(reception, p, doctor, date, i % 2 == 0 ? "10:00" : "10:30", "Filling")));
        Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(5, results.Count(r => r.StatusCode == HttpStatusCode.Conflict));
    }

    [Fact]
    public async Task A_patient_cannot_be_booked_with_two_doctors_at_the_same_time()
    {
        var (a, _, _) = await NewDoctor();
        var (b, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var patient = await _flow.NewPatient();
        var date = await Day(7);
        var results = await Task.WhenAll(Book(reception, patient, a, date, "10:00", "Filling"), Book(reception, patient, b, date, "10:30"));
        Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));
        var refused = results.Single(r => r.StatusCode != HttpStatusCode.Created);
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal("PatientBusy", (await Api.Body(refused)).Str("code"));
        Assert.Equal(HttpStatusCode.Created, (await Book(reception, patient, b, date, "11:00")).StatusCode);
    }

    [Fact]
    public async Task Only_the_clinical_lead_changes_visit_lengths_and_booked_visits_keep_theirs()
    {
        var (doctor, _, other) = await NewDoctor();
        var lead = await f.Doctor();
        var reception = await f.Reception();
        var id = await Service("Cleaning & prevention");
        var date = await Day(8);
        var before = await Ok(await Book(reception, await _flow.NewPatient(), doctor, date, "09:00", "Cleaning & prevention"), HttpStatusCode.Created);

        Assert.Equal(HttpStatusCode.Forbidden, (await other.Put($"/api/services/{id}", new { durationMinutes = 60 })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reception.Put($"/api/services/{id}", new { durationMinutes = 60 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await lead.Put($"/api/services/{id}", new { durationMinutes = 45 })).StatusCode);
        try
        {
            await Ok(await lead.Put($"/api/services/{id}", new { durationMinutes = 90 }));
            var after = await Ok(await Book(reception, await _flow.NewPatient(), doctor, date, "09:30", "Cleaning & prevention"), HttpStatusCode.Created);
            Assert.Equal(90, after.GetProperty("durationMinutes").GetInt32());
            Assert.Equal(30, (await reception.Json($"/api/appointments/{before.Id()}")).GetProperty("appointment").GetProperty("durationMinutes").GetInt32());
        }
        finally { await Ok(await lead.Put($"/api/services/{id}", new { durationMinutes = 30 })); }
    }

    // ---- Time off ----

    [Fact]
    public async Task Time_off_blocks_booking_lists_affected_patients_and_can_be_removed()
    {
        var (doctor, name, api) = await NewDoctor();
        var reception = await f.Reception();
        var (date, next) = (await Day(9), await Day(11));
        var booked = await Ok(await Book(reception, await _flow.NewPatient(), doctor, date, "10:00"), HttpStatusCode.Created);

        var created = await Ok(await api.Post("/api/time-off", new { from = date, to = await Day(10), reason = "Course" }), HttpStatusCode.Created);
        Assert.Equal(1, created.GetProperty("needMoving").GetInt32());
        var off = created.GetProperty("timeOff");
        Assert.Equal((date, name), (off.Str("from"), off.Str("doctorName")));
        Assert.Equal(JsonValueKind.Null, off.GetProperty("fromTime").ValueKind);

        var slots = await reception.Json($"/api/public/slots?doctorId={doctor}&date={date}");
        Assert.Empty(slots.GetProperty("times").Items());
        Assert.Equal(next, slots.GetProperty("next").Items().First().Str("date")); // a full day is not a dead end
        var refused = await Book(reception, await _flow.NewPatient(), doctor, date, "11:00");
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains("away", await refused.Content.ReadAsStringAsync());

        // The booked patient keeps the booking and appears on Reception's work list.
        var moving = (await reception.Json("/api/reception/follow-ups")).GetProperty("schedule").GetProperty("needsMoving").Items().Single(x => x.GetProperty("appointment").Id() == booked.Id());
        Assert.Equal("The doctor is away", moving.Str("problem"));
        Assert.Equal("Confirmed", moving.GetProperty("appointment").Str("status"));

        Assert.Equal(HttpStatusCode.NoContent, (await api.Http.DeleteAsync($"/api/time-off/{off.Id()}")).StatusCode);
        Assert.Contains("11:00", await Slots(reception, doctor, date));
        Assert.DoesNotContain((await reception.Json("/api/reception/follow-ups")).GetProperty("schedule").GetProperty("needsMoving").Items(), x => x.GetProperty("appointment").Id() == booked.Id());
    }

    [Fact]
    public async Task Part_of_a_day_can_be_blocked_and_bad_periods_are_refused()
    {
        var (doctor, _, api) = await NewDoctor();
        var date = await Day(12);
        await Ok(await api.Post("/api/time-off", new { from = date, fromTime = "11:00", toTime = "12:00" }), HttpStatusCode.Created);
        var slots = await Slots(api, doctor, date);
        Assert.Contains("10:30", slots);
        Assert.DoesNotContain("11:00", slots);
        Assert.DoesNotContain("11:30", slots);
        Assert.Contains("12:00", slots);
        Assert.DoesNotContain("10:30", await Slots(api, doctor, date, 60));

        foreach (var bad in new object[]
        {
            new { from = date, to = await Day(11) }, new { from = await Day(-3), to = await Day(-2) }, new { from = date, to = await Day(400) },
            new { from = date, fromTime = "12:00", toTime = "11:00" }, new { from = date, to = await Day(13), fromTime = "11:00", toTime = "12:00" }, new { from = "soon" },
        })
            Assert.Equal(HttpStatusCode.BadRequest, (await api.Post("/api/time-off", bad)).StatusCode);
    }

    [Fact]
    public async Task Doctors_manage_only_their_own_time_off_and_reception_can_close_the_clinic()
    {
        var (mine, _, api) = await NewDoctor();
        var (other, _, otherApi) = await NewDoctor();
        var reception = await f.Reception();
        var date = await Day(150);
        Assert.Equal(HttpStatusCode.Forbidden, (await api.Post("/api/time-off", new { doctorId = other, from = date })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await api.Post("/api/time-off", new { wholeClinic = true, from = date })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.Client().Get("/api/time-off")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await f.Patient(Demo.MayaEmail)).Get("/api/time-off")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post("/api/time-off", new { from = date })).StatusCode); // for whom?

        var ofOther = (await Ok(await reception.Post("/api/time-off", new { doctorId = other, from = date }), HttpStatusCode.Created)).GetProperty("timeOff").Id();
        Assert.Equal(HttpStatusCode.Forbidden, (await api.Http.DeleteAsync($"/api/time-off/{ofOther}")).StatusCode);
        Assert.DoesNotContain((await api.Json("/api/time-off")).Items(), o => o.Id() == ofOther);

        var closed = (await Ok(await reception.Post("/api/time-off", new { wholeClinic = true, from = date, reason = "Public holiday" }), HttpStatusCode.Created)).GetProperty("timeOff").Id();
        try
        {
            Assert.Contains((await api.Json("/api/time-off")).Items(), o => o.Id() == closed && o.GetProperty("doctorId").ValueKind == JsonValueKind.Null);
            Assert.Empty(await Slots(api, mine, date));
            Assert.Contains("closed", await (await Book(reception, await _flow.NewPatient(), mine, date, "10:00")).Content.ReadAsStringAsync());
            Assert.Equal(HttpStatusCode.Forbidden, (await otherApi.Http.DeleteAsync($"/api/time-off/{closed}")).StatusCode);
        }
        finally { Assert.Equal(HttpStatusCode.NoContent, (await reception.Http.DeleteAsync($"/api/time-off/{closed}")).StatusCode); }
    }

    [Fact]
    public async Task A_booking_never_slips_unseen_into_time_off_added_at_the_same_moment()
    {
        var (doctor, _, api) = await NewDoctor();
        var reception = await f.Reception();
        for (var i = 0; i < 6; i++)
        {
            var date = await Day(20 + i);
            var patient = await _flow.NewPatient();
            var booking = Book(reception, patient, doctor, date, "10:00");
            var off = api.Post("/api/time-off", new { from = date });
            await Task.WhenAll(booking, off);
            var needMoving = (await Ok(await off, HttpStatusCode.Created)).GetProperty("needMoving").GetInt32();
            // Either the booking came first and the doctor is told about it, or it was refused.
            var saved = (await booking).StatusCode;
            if (saved == HttpStatusCode.Created) Assert.Equal(1, needMoving);
            else Assert.True(saved is HttpStatusCode.Conflict or HttpStatusCode.BadRequest, saved.ToString());
        }
    }

    [Fact]
    public async Task Changed_working_hours_say_which_bookings_no_longer_fit()
    {
        var (doctor, _, api) = await NewDoctor();
        var reception = await f.Reception();
        var booked = await Ok(await Book(reception, await _flow.NewPatient(), doctor, await Day(14), "16:00"), HttpStatusCode.Created);
        var saved = await Ok(await api.Put("/api/doctor/availability", new { workDays = 127, workStart = "09:00", workEnd = "14:00", breakStart = "", breakEnd = "", room = "Room 9" }));
        Assert.Equal((1, "Room 9"), (saved.GetProperty("needMoving").GetInt32(), saved.Str("room")));
        var moving = (await reception.Json("/api/reception/follow-ups")).GetProperty("schedule").GetProperty("needsMoving").Items().Single(x => x.GetProperty("appointment").Id() == booked.Id());
        Assert.Contains("working hours", moving.Str("problem"));
        Assert.Equal("Room 9", moving.GetProperty("appointment").Str("room"));
    }

    // ---- Moving and reading the calendar ----

    [Fact]
    public async Task Reschedule_can_change_doctor_and_day_keeps_the_length_and_records_both()
    {
        var (from, fromName, _) = await NewDoctor();
        var (to, toName, _) = await NewDoctor();
        var reception = await f.Reception();
        var a = await Ok(await Book(reception, await _flow.NewPatient(), from, await Day(15), "10:00", "Filling"), HttpStatusCode.Created);
        var date = await Day(16);
        await Ok(await Book(reception, await _flow.NewPatient(), to, date, "10:30"), HttpStatusCode.Created);

        Task<HttpResponseMessage> Move(string time, uint version) => reception.Post($"/api/appointments/{a.Id()}/reschedule", new { doctorId = to, date, time, reason = "Patient asked", version });
        Assert.Equal(HttpStatusCode.Conflict, (await Move("10:00", V(a))).StatusCode); // 10:00–11:00 hits the 10:30 booking
        var moved = await Ok(await Move("11:00", V(a)));
        Assert.Equal((toName, date, "11:00", 60), (moved.Str("doctorName"), moved.Str("date"), moved.Str("time"), moved.GetProperty("durationMinutes").GetInt32()));
        Assert.Equal(HttpStatusCode.Conflict, (await Move("14:00", V(a))).StatusCode); // an old screen cannot overwrite the move

        var reason = (await reception.Json($"/api/appointments/{a.Id()}")).GetProperty("events").Items().Single(e => e.Str("action") == "Rescheduled").Str("reason");
        Assert.Contains($"{fromName} → {toName}", reason);
        Assert.Contains("10:00", await Slots(reception, from, await Day(15))); // the old time is free again
    }

    [Fact]
    public async Task A_waiting_patient_moved_to_another_day_is_no_longer_waiting()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var a = await Ok(await Book(reception, await _flow.NewPatient(), doctor, await Day(17), "10:00"), HttpStatusCode.Created);
        var here = await Ok(await reception.Post($"/api/appointments/{a.Id()}/check-in", new { version = await f.DayOfVisit(a.Id()) }));
        Assert.NotEqual(JsonValueKind.Null, here.GetProperty("checkedInAt").ValueKind);
        // (Test setup shortened the visit to one second; give it its length back.)
        var version = await Db(async (db, _) => { var x = await db.Appointments.FindAsync(a.Id()); x!.EndsAt = x.StartsAt.AddMinutes(30); await db.SaveChangesAsync(); return x.Version; });
        var moved = await Ok(await reception.Post($"/api/appointments/{a.Id()}/reschedule", new { date = await Day(18), time = "10:00", reason = "Patient unwell", version }));
        Assert.Equal("Confirmed", moved.Str("status"));
        Assert.Equal(JsonValueKind.Null, moved.GetProperty("checkedInAt").ValueKind);
    }

    [Fact]
    public async Task Week_view_returns_only_the_doctors_own_appointments_in_the_range()
    {
        var (doctor, _, api) = await NewDoctor();
        var (other, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var (first, last, after) = (await Day(21), await Day(27), await Day(28));
        foreach (var (d, date) in new[] { (doctor, first), (doctor, last), (doctor, after), (other, first) })
            await Ok(await Book(reception, await _flow.NewPatient(), d, date, "10:00"), HttpStatusCode.Created);
        var list = (await api.Json($"/api/appointments?from={first}&to={last}")).Items().ToList();
        Assert.Equal([first, last], list.Select(a => a.Str("date")));
        Assert.All(list, a => Assert.Equal(JsonValueKind.Null, a.GetProperty("contactPhone").ValueKind));
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Get($"/api/appointments?from={first}&to={await Day(90)}")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Get($"/api/appointments?from={last}&to={first}")).StatusCode);
    }

    // ---- The desk ----

    [Fact]
    public async Task Check_in_is_only_possible_on_the_day_of_the_appointment()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var a = await Ok(await Book(reception, await _flow.NewPatient(), doctor, await Day(19), "10:00"), HttpStatusCode.Created);
        var res = await reception.Post($"/api/appointments/{a.Id()}/check-in", new { version = V(a) });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Contains("another day", await res.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_no_show_who_arrives_late_is_checked_in_unless_the_time_was_given_away()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var a = await Ok(await Book(reception, await _flow.NewPatient(), doctor, await Day(19), "10:00"), HttpStatusCode.Created);
        var missed = await Ok(await reception.Post($"/api/appointments/{a.Id()}/no-show", new { version = await f.DayOfVisit(a.Id()) }));
        Assert.Equal("NoShow", missed.Str("status"));
        var here = await Ok(await reception.Post($"/api/appointments/{a.Id()}/check-in", new { version = V(missed) }));
        Assert.Equal("CheckedIn", here.Str("status"));

        var b = await Ok(await Book(reception, await _flow.NewPatient(), doctor, await Day(19), "11:00"), HttpStatusCode.Created);
        missed = await Ok(await reception.Post($"/api/appointments/{b.Id()}/no-show", new { version = await f.DayOfVisit(b.Id()) }));
        var someoneElse = await _flow.NewPatient();
        await Db(async (db, _) =>
        {
            var old = await db.Appointments.AsNoTracking().FirstAsync(x => x.Id == b.Id());
            db.Appointments.Add(new Appointment { Reference = Codes.AppointmentReference(), DoctorId = doctor, ServiceId = old.ServiceId, PatientId = someoneElse, StartsAt = old.StartsAt, EndsAt = old.EndsAt, Status = AppointmentStatus.Confirmed, Source = "Reception" });
            return await db.SaveChangesAsync();
        });
        var late = await reception.Post($"/api/appointments/{b.Id()}/check-in", new { version = V(missed) });
        Assert.Equal(HttpStatusCode.Conflict, late.StatusCode);
        Assert.Equal("Time no longer free", (await Api.Body(late)).Str("title"));
    }

    [Fact]
    public async Task Undoing_a_check_in_also_undoes_the_patient_record_chosen_with_it()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var patient = await _flow.NewPatient();
        var service = await Service("Dental consultation");
        var online = await Db(async (db, time) =>
        {
            var start = time.ToUtc(time.Today.AddDays(19), new TimeOnly(10, 0));
            var x = new Appointment { Reference = Codes.AppointmentReference(), DoctorId = doctor, ServiceId = service, StartsAt = start, EndsAt = start.AddMinutes(30), Status = AppointmentStatus.Confirmed, Source = "Online", ContactName = "Online Person", ContactPhone = "01011112222" };
            db.Appointments.Add(x);
            await db.SaveChangesAsync();
            return x.Id;
        });
        var here = await Ok(await reception.Post($"/api/appointments/{online}/check-in", new { version = await f.DayOfVisit(online), patientId = patient }));
        Assert.Equal(patient, here.Id("patientId"));
        var undone = await Ok(await reception.Post($"/api/appointments/{online}/undo-check-in", new { version = V(here) }));
        Assert.Equal("Confirmed", undone.Str("status"));
        Assert.Equal(JsonValueKind.Null, undone.GetProperty("patientId").ValueKind);

        // A booking made for a registered patient keeps its patient.
        var b = await Ok(await Book(reception, patient, doctor, await Day(19), "12:00"), HttpStatusCode.Created);
        here = await Ok(await reception.Post($"/api/appointments/{b.Id()}/check-in", new { version = await f.DayOfVisit(b.Id()) }));
        undone = await Ok(await reception.Post($"/api/appointments/{b.Id()}/undo-check-in", new { version = V(here) }));
        Assert.Equal(patient, undone.Id("patientId"));
    }

    [Fact]
    public async Task Back_to_the_waiting_room_removes_an_untouched_visit_but_never_written_work()
    {
        var (doctor, _, api) = await NewDoctor();
        var reception = await f.Reception();
        var a = await Ok(await Book(reception, await _flow.NewPatient(), doctor, await Day(19), "10:00"), HttpStatusCode.Created);
        await _flow.HandOff(a);
        async Task<uint> Version() => V((await reception.Json($"/api/appointments/{a.Id()}")).GetProperty("appointment"));

        var empty = (await Ok(await api.Post("/api/visits", new { appointmentId = a.Id() }))).Id("visitId");
        var back = await Ok(await reception.Post($"/api/appointments/{a.Id()}/back-to-waiting", new { version = await Version() }));
        Assert.Equal("CheckedIn", back.Str("status"));
        Assert.Equal(HttpStatusCode.NotFound, (await api.Get($"/api/visits/{empty}")).StatusCode);

        await Ok(await reception.Post($"/api/appointments/{a.Id()}/send-to-doctor", new { version = V(back) }));
        var visit = (await Ok(await api.Post("/api/visits", new { appointmentId = a.Id() }))).Id("visitId");
        var v = await api.Json($"/api/visits/{visit}");
        await Ok(await api.Put($"/api/visits/{visit}/draft", new { version = V(v), draft = Flow.Draft() }));
        var refused = await reception.Post($"/api/appointments/{a.Id()}/back-to-waiting", new { version = await Version() });
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await api.Get($"/api/visits/{visit}")).StatusCode);
    }

    [Fact]
    public async Task Steps_that_do_not_fit_the_status_are_refused_without_a_change()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var a = await Ok(await Book(reception, await _flow.NewPatient(), doctor, await Day(19), "10:00"), HttpStatusCode.Created);
        async Task<HttpStatusCode> Try(string step) => (await reception.Post($"/api/appointments/{a.Id()}/{step}", new { version = V((await reception.Json($"/api/appointments/{a.Id()}")).GetProperty("appointment")), urgent = true, reason = "Test" })).StatusCode;

        Assert.Equal(HttpStatusCode.Conflict, await Try("send-to-doctor"));
        Assert.Equal(HttpStatusCode.Conflict, await Try("back-to-waiting"));
        Assert.Equal(HttpStatusCode.Conflict, await Try("undo-check-in"));
        Assert.Equal(HttpStatusCode.BadRequest, await Try("urgent"));
        Assert.Equal(HttpStatusCode.BadRequest, await Try("check-out"));
        Assert.Equal(HttpStatusCode.BadRequest, await Try("no-show")); // not started yet
        Assert.Equal("Confirmed", (await reception.Json($"/api/appointments/{a.Id()}")).GetProperty("appointment").Str("status"));
        Assert.Equal(HttpStatusCode.OK, await Try("cancel"));
        foreach (var step in new[] { "check-in", "send-to-doctor", "no-show", "cancel", "undo-check-in" })
            Assert.Equal(HttpStatusCode.Conflict, await Try(step));
    }

    [Fact]
    public async Task The_whole_day_from_waiting_to_checked_out_with_a_next_visit()
    {
        var (doctor, _, api) = await NewDoctor();
        var reception = await f.Reception();
        var patient = await _flow.NewPatient();
        var a = await Ok(await Book(reception, patient, doctor, await Day(19), "10:00"), HttpStatusCode.Created);
        var here = await Ok(await reception.Post($"/api/appointments/{a.Id()}/check-in", new { version = await f.DayOfVisit(a.Id()) }));
        var first = await Ok(await reception.Post($"/api/appointments/{a.Id()}/urgent", new { version = V(here), urgent = true }));
        Assert.True(first.GetProperty("urgent").GetBoolean());
        await Ok(await reception.Post($"/api/appointments/{a.Id()}/send-to-doctor", new { version = V(first) }));

        var queue = (await api.Json("/api/doctor/queue")).GetProperty("appointments").Items().Single();
        Assert.Equal((a.Id(), patient), (queue.Id(), queue.Id("patientId")));
        var visit = (await Ok(await api.Post("/api/visits", new { appointmentId = a.Id() }))).Id("visitId");
        var saved = await Ok(await api.Put($"/api/visits/{visit}/draft", new { version = V(await api.Json($"/api/visits/{visit}")), draft = Flow.Draft() }));
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Post($"/api/visits/{visit}/sign", new { version = V(saved), confirmed = true, nextVisitDays = 400 })).StatusCode);
        await Ok(await api.Post($"/api/visits/{visit}/sign", new { version = V(saved), confirmed = true, nextVisitDays = 30 }));

        JsonElement Mine(JsonElement list) => list.Items().SingleOrDefault(x => x.GetProperty("appointment").Id() == a.Id());
        var leaving = Mine(await reception.Json("/api/reception/departures"));
        Assert.Equal(("Completed", 30), (leaving.GetProperty("appointment").Str("status"), leaving.GetProperty("appointment").GetProperty("nextVisitDays").GetInt32()));
        Assert.Equal(JsonValueKind.Null, leaving.GetProperty("next").ValueKind);
        Assert.Equal(HttpStatusCode.Forbidden, (await api.Get("/api/reception/departures")).StatusCode);

        await Ok(await reception.Post($"/api/appointments/{a.Id()}/check-out", new { version = V(leaving.GetProperty("appointment")) }));
        Assert.Equal(JsonValueKind.Undefined, Mine(await reception.Json("/api/reception/departures")).ValueKind);
        // Left without booking: Reception is reminded until the visit is booked.
        async Task<JsonElement> Asked() => Mine((await reception.Json("/api/reception/follow-ups")).GetProperty("schedule").GetProperty("nextVisits"));
        Assert.Equal(await Day(30), (await Asked()).Str("dueDate"));
        await Ok(await Book(reception, patient, doctor, await Day(30), "10:00"), HttpStatusCode.Created);
        Assert.Equal(JsonValueKind.Undefined, (await Asked()).ValueKind);

        // The patient's record tells the same day, and every step has its own words.
        var told = (await api.Json($"/api/doctor/patients/{patient}/timeline")).GetProperty("events").Items().Where(e => e.Str("type") == "appointment").Select(e => e.Str("title")).ToList();
        foreach (var step in new[] { "Checked in", "Moved to the front of the line", "Called in by the doctor", "Appointment completed", "Visit closed at reception" }) Assert.Contains(step, told);
        Assert.DoesNotContain(told, t => t.TrimEnd().EndsWith(':') || t == "Appointment changed");
    }

    // ---- Waiting list ----

    [Fact]
    public async Task Waiting_list_offers_a_free_time_and_books_it_once()
    {
        var (doctor, _, api) = await NewDoctor();
        var reception = await f.Reception();
        var patient = await _flow.NewPatient();
        var service = await Service("Filling");
        var request = new { patientId = patient, doctorId = doctor, serviceId = service, note = "Mornings" };
        Assert.Equal(HttpStatusCode.Forbidden, (await api.Post("/api/reception/waitlist", request)).StatusCode);
        var id = (await Ok(await reception.Post("/api/reception/waitlist", request), HttpStatusCode.Created)).Id();
        Assert.Equal(HttpStatusCode.Conflict, (await reception.Post("/api/reception/waitlist", request)).StatusCode);

        async Task<JsonElement> Entry(Guid e) => (await reception.Json("/api/reception/follow-ups")).GetProperty("schedule").GetProperty("waitlist").Items().SingleOrDefault(w => w.Id() == e);
        var offer = (await Entry(id)).GetProperty("offer");
        var book = new { doctorId = offer.Id("doctorId"), date = offer.Str("date"), time = offer.Str("time") };
        var results = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => reception.Post($"/api/reception/waitlist/{id}/book", book)));
        Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(2, results.Count(r => r.StatusCode == HttpStatusCode.Conflict));
        var a = await Api.Body(results.Single(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal((patient, 60), (a.Id("patientId"), a.GetProperty("durationMinutes").GetInt32()));
        Assert.Equal(JsonValueKind.Undefined, (await Entry(id)).ValueKind);
        Assert.Equal(1, await Db((db, _) => db.Appointments.CountAsync(x => x.PatientId == patient)));
    }

    [Fact]
    public async Task Waiting_list_brings_an_existing_booking_forward_instead_of_adding_one()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var patient = await _flow.NewPatient();
        var a = await Ok(await Book(reception, patient, doctor, await Day(40), "15:00"), HttpStatusCode.Created);
        var id = (await Ok(await reception.Post("/api/reception/waitlist", new { patientId = patient, doctorId = doctor, serviceId = a.Id("serviceId"), appointmentId = a.Id() }), HttpStatusCode.Created)).Id();
        var entry = (await reception.Json("/api/reception/follow-ups")).GetProperty("schedule").GetProperty("waitlist").Items().Single(w => w.Id() == id);
        Assert.Equal(await Day(40), entry.GetProperty("current").Str("date"));
        var offer = entry.GetProperty("offer");
        var moved = await Ok(await reception.Post($"/api/reception/waitlist/{id}/book", new { doctorId = offer.Id("doctorId"), date = offer.Str("date"), time = offer.Str("time") }));
        Assert.Equal((a.Id(), offer.Str("date")), (moved.Id(), moved.Str("date")));
        Assert.Equal(1, await Db((db, _) => db.Appointments.CountAsync(x => x.PatientId == patient)));

        // Someone else's booking cannot be named.
        Assert.Equal(HttpStatusCode.BadRequest, (await reception.Post("/api/reception/waitlist", new { patientId = await _flow.NewPatient(), serviceId = a.Id("serviceId"), appointmentId = a.Id() })).StatusCode);
    }

    // ---- Patient portal ----

    private async Task<(Guid Patient, string Email, Api Api)> PortalPatient(bool reminders = true)
    {
        var patient = await _flow.NewPatient();
        var email = $"portal-{Guid.NewGuid():N}@example.test";
        var api = await f.Patient(email);
        Assert.Equal(HttpStatusCode.Created, (await (await f.Reception()).Post($"/api/patients/{patient}/portal-links", new { email, identityConfirmed = true, relationship = "Self" })).StatusCode);
        Assert.True((await api.Put("/api/portal/preferences", new { appointmentReminders = reminders, clinicUpdates = false })).IsSuccessStatusCode);
        return (patient, email, api);
    }

    [Fact]
    public async Task A_patient_says_they_have_arrived_and_only_for_their_own_visit_today()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var (patient, _, api) = await PortalPatient();
        var a = await Ok(await Book(reception, patient, doctor, await Day(19), "10:00"), HttpStatusCode.Created);
        Assert.Equal(HttpStatusCode.Conflict, (await api.Post($"/api/portal/appointments/{a.Id()}/arrived")).StatusCode); // not today
        await f.DayOfVisit(a.Id());
        Assert.True((await api.Json("/api/portal/appointments")).Items().Single().GetProperty("canReportArrival").GetBoolean());
        Assert.Equal(HttpStatusCode.NotFound, (await (await PortalPatient()).Api.Post($"/api/portal/appointments/{a.Id()}/arrived")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await api.Post($"/api/portal/appointments/{a.Id()}/arrived")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await api.Post($"/api/portal/appointments/{a.Id()}/arrived")).StatusCode); // pressed twice
        var seen = (await reception.Json($"/api/appointments/{a.Id()}")).GetProperty("appointment");
        Assert.Equal("Confirmed", seen.Str("status")); // Reception still checks in, in person
        Assert.NotEqual(JsonValueKind.Null, seen.GetProperty("arrivalReportedAt").ValueKind);
    }

    [Fact]
    public async Task The_same_portal_booking_sent_twice_books_once()
    {
        var (doctor, _, _) = await NewDoctor();
        var (patient, _, api) = await PortalPatient();
        var body = new { doctorId = doctor, serviceId = await Service("Filling"), patientId = patient, date = await Day(22), time = "10:00" };
        var results = await Task.WhenAll(api.Post("/api/portal/appointments", body), api.Post("/api/portal/appointments", body));
        var references = new List<string>();
        foreach (var r in results) references.Add((await Ok(r)).Str("reference"));
        Assert.Single(references.Distinct());
        Assert.Equal(60, (await api.Json("/api/portal/appointments")).Items().Single().GetProperty("durationMinutes").GetInt32());
    }

    // ---- Online booking: confirming twice, or too late ----

    private async Task<(Api Api, Guid Request)> StartOnline(Guid doctor, string date, string time)
    {
        var api = f.Client();
        var phone = $"011{Random.Shared.Next(0, 100_000_000):D8}"; // a number of its own: each may hold 3 upcoming online bookings
        var started = await Ok(await api.Post("/api/public/booking/start", new { doctorId = doctor, serviceId = await Service("Filling"), date, time, fullName = "Online Person", phone }));
        return (api, started.Id("bookingRequestId"));
    }

    [Fact]
    public async Task Confirming_an_online_booking_twice_at_once_books_once_and_answers_both()
    {
        var (doctor, _, _) = await NewDoctor();
        var (api, request) = await StartOnline(doctor, await Day(31), "10:00");
        var body = new { bookingRequestId = request };
        var results = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => api.Post("/api/public/booking/confirm", body)));
        var references = new List<string>();
        foreach (var r in results) references.Add((await Ok(r)).Str("reference"));
        Assert.Single(references.Distinct());
        Assert.Equal(1, await Db((db, _) => db.Appointments.CountAsync(a => a.DoctorId == doctor)));
    }

    [Fact]
    public async Task One_online_request_confirmed_for_two_times_at_once_becomes_one_appointment()
    {
        var (doctor, _, own) = await NewDoctor();
        var (date, free) = (await Day(33), await Day(34));
        var (api, request) = await StartOnline(doctor, date, "10:00");
        await Ok(await own.Post("/api/time-off", new { from = date }), HttpStatusCode.Created);
        Assert.Equal(HttpStatusCode.Conflict, (await api.Post("/api/public/booking/confirm", new { bookingRequestId = request })).StatusCode); // time refused
        var results = await Task.WhenAll(new[] { "09:00", "11:00", "14:00" }.Select(time => api.Post("/api/public/booking/confirm", new { bookingRequestId = request, date = free, time })));
        var references = new List<string>();
        foreach (var r in results) references.Add((await Ok(r)).Str("reference"));
        Assert.Single(references.Distinct());
        Assert.Equal(1, await Db((db, _) => db.Appointments.CountAsync(a => a.DoctorId == doctor)));
    }

    [Fact]
    public async Task A_time_blocked_before_the_guest_confirms_is_not_booked_and_others_are_offered()
    {
        var (doctor, _, own) = await NewDoctor();
        var date = await Day(32);
        var (api, request) = await StartOnline(doctor, date, "10:00");
        await Ok(await own.Post("/api/time-off", new { from = date }), HttpStatusCode.Created);
        var refused = await api.Post("/api/public/booking/confirm", new { bookingRequestId = request });
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        var body = await Api.Body(refused);
        Assert.Equal("DoctorAway", body.Str("code"));
        var other = body.GetProperty("alternatives").Items().First();
        // The same request takes another time.
        var booked = await Ok(await api.Post("/api/public/booking/confirm", new { bookingRequestId = request, date = other.Str("date"), time = other.Str("time") }));
        Assert.Equal(other.Str("date"), booked.Str("date"));
    }

    // ---- Emails ----

    /// <summary>Runs the outbox until it is empty, optionally on a later day.</summary>
    private Task<int> SendDue(TimeSpan? later = null, IEmailSender? through = null) => Db(async (db, time) =>
    {
        var clock = new ClinicTime(time.Zone, new ShiftedTimeProvider(later ?? TimeSpan.Zero));
        int total = 0, waiting;
        do
        {
            total += await Notices.RunOnceAsync(db, clock, through ?? f.Email);
            db.ChangeTracker.Clear();
            var now = clock.UtcNow;
            waiting = await db.AppointmentNotices.CountAsync(n => n.SentAt == null && n.SkippedReason == null && n.Attempts < Notices.MaxAttempts && n.DueAt <= now);
        } while (waiting > 0);
        return total;
    });

    private List<EmailMessage> About(string email) => f.Email.Sent.Where(m => m.To == email && m.Subject.Contains("Dentolyra") && !m.Subject.Contains("code")).ToList();

    [Fact]
    public async Task Booking_moving_and_cancelling_send_one_email_each_without_private_details()
    {
        var (doctor, name, _) = await NewDoctor();
        var reception = await f.Reception();
        var (patient, email, _) = await PortalPatient();
        var a = await Ok(await Book(reception, patient, doctor, await Day(23), "10:00", "Filling"), HttpStatusCode.Created);
        await SendDue();
        await SendDue();
        var moved = await Ok(await reception.Post($"/api/appointments/{a.Id()}/reschedule", new { date = await Day(24), time = "11:30", reason = "Patient asked", version = V(a) }));
        await SendDue();
        await Ok(await reception.Post($"/api/appointments/{a.Id()}/cancel", new { reason = "Patient request", version = V(moved) }));
        await SendDue();

        var mails = About(email);
        Assert.Equal(["confirmed", "new time", "cancelled"], mails.Select(m => new[] { "confirmed", "new time", "cancelled" }.Single(m.Subject.Contains)));
        Assert.Contains("10:00 AM", mails[0].Body);
        Assert.Contains("11:30 AM", mails[1].Body);
        Assert.All(mails, m => Assert.Contains(name, m.Body));
        var fullName = (await Db((db, _) => db.Patients.Where(p => p.Id == patient).Select(p => p.FullName).SingleAsync()));
        Assert.All(mails, m => Assert.False((m.Subject + m.Body).Contains(fullName) || (m.Subject + m.Body).Contains("Filling") || m.Body.Contains("Patient request")));
    }

    [Fact]
    public async Task Reminder_goes_once_and_only_to_those_who_agreed()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var (yes, yesEmail, _) = await PortalPatient();
        var (no, noEmail, _) = await PortalPatient(reminders: false);
        await Ok(await Book(reception, yes, doctor, await Day(26), "10:00"), HttpStatusCode.Created);
        await Ok(await Book(reception, no, doctor, await Day(26), "11:00"), HttpStatusCode.Created);
        await SendDue();
        Assert.Empty(About(noEmail));
        // The evening before both visits.
        var later = await Db((_, t) => Task.FromResult(t.ToUtc(t.Today.AddDays(25), new TimeOnly(22, 0)) - t.UtcNow));
        await SendDue(later);
        await SendDue(later);
        Assert.Single(About(yesEmail), m => m.Subject.Contains("Reminder"));
        Assert.Empty(About(noEmail));
    }

    [Fact]
    public async Task What_reception_books_reaches_a_patient_who_agreed_at_the_clinic()
    {
        var (doctor, name, api) = await NewDoctor();
        var reception = await f.Reception();
        const string phone = "01055554444";
        async Task<(Guid Id, string Email)> Patient(bool agreed, string? address = null)
        {
            var email = address ?? $"desk-{Guid.NewGuid():N}@example.test";
            var p = await Ok(await reception.Post("/api/patients", new { fullName = $"Desk Patient {Guid.NewGuid().ToString()[..6]}", phone, email, confirmDistinct = true, appointmentEmails = agreed }), HttpStatusCode.Created);
            Assert.Equal(agreed, p.GetProperty("appointmentEmails").GetBoolean());
            return (p.Id(), email);
        }
        Task<int> Clinic(string? address, string? number) => Db((db, _) => db.Branches.Where(b => b.Id == Branch.MainId).ExecuteUpdateAsync(s => s.SetProperty(b => b.Address, address).SetProperty(b => b.Phone, number)));
        var (yes, yesEmail) = await Patient(true);
        var (no, noEmail) = await Patient(false); // an address alone is not an agreement
        var (_, refusedEmail, _) = await PortalPatient(reminders: false);
        var (refused, _) = await Patient(true, refusedEmail);
        await Clinic("12 Synthetic Street, Cairo", "+20225550100");
        try
        {
            var a = await Ok(await Book(reception, yes, doctor, await Day(35), "10:00", "Filling"), HttpStatusCode.Created);
            await Ok(await Book(reception, no, doctor, await Day(35), "11:00"), HttpStatusCode.Created);
            await Ok(await Book(reception, refused, doctor, await Day(35), "12:00"), HttpStatusCode.Created);
            await SendDue();

            // In both languages: when, with whom, where, and whom to call. This clinic's portal does not open at home, so it is not mentioned.
            var mail = Assert.Single(About(yesEmail));
            Assert.StartsWith("تم تأكيد موعدك · Your Dentolyra appointment is confirmed", mail.Subject);
            foreach (var part in new[] { "الوقت: 10:00 ص", "Time: 10:00 AM", $"الطبيب: {name}", $"Dentist: {name}", $"رقم الحجز: {a.Str("reference")}", $"Reference: {a.Str("reference")}", "الهاتف: \u200E+20225550100", "Phone: \u200E+20225550100" })
                Assert.Contains(part, mail.Body);
            Assert.Equal(2, mail.Body.Split("12 Synthetic Street, Cairo").Length - 1);
            Assert.False(mail.Body.Contains("portal") || mail.Body.Contains("http") || mail.Body.Contains("Filling") || mail.Body.Contains("Desk Patient"));

            // The evening before. Whoever switched reminders off in the portal keeps that, whatever was ticked at the desk.
            await SendDue(await Db((_, t) => Task.FromResult(t.ToUtc(t.Today.AddDays(34), new TimeOnly(22, 0)) - t.UtcNow)));
            Assert.Single(About(yesEmail), m => m.Subject.Contains("Reminder"));
            Assert.Contains("confirmed", Assert.Single(About(refusedEmail)).Subject);

            // The next visit that nobody booked is mentioned as well.
            var visit = await _flow.Visit(api, a, Flow.Draft(), sign: false);
            await Ok(await api.Post($"/api/visits/{visit}/sign", new { version = V(await api.Json($"/api/visits/{visit}")), confirmed = true, nextVisitDays = 90 }));
            await SendDue(TimeSpan.FromDays(84));
            Assert.Contains("+20225550100", Assert.Single(About(yesEmail), m => m.Subject.Contains("Time to book")).Body);

            // The patient changes their mind at the desk; without an address there is no agreement either.
            var saved = await Ok(await reception.Put($"/api/patients/{yes}", new { phone, email = yesEmail, confirmDistinct = true, appointmentEmails = false }));
            Assert.False(saved.GetProperty("appointmentEmails").GetBoolean());
            var before = About(yesEmail).Count;
            await Ok(await Book(reception, yes, doctor, await Day(36), "10:00"), HttpStatusCode.Created);
            await SendDue();
            Assert.Equal(before, About(yesEmail).Count);
            Assert.False((await Ok(await reception.Put($"/api/patients/{yes}", new { phone, email = "", confirmDistinct = true, appointmentEmails = true }))).GetProperty("appointmentEmails").GetBoolean());
            Assert.Empty(About(noEmail));
        }
        finally { await Clinic(null, null); }
    }

    [Fact]
    public void Every_email_says_the_same_in_arabic_and_english_and_reads_in_the_right_direction()
    {
        var time = new ClinicTime(ClinicTime.FindZone("Africa/Cairo"), TimeProvider.System);
        var a = new Appointment { Reference = "DC-TEST", StartsAt = new DateTimeOffset(2027, 1, 6, 12, 30, 0, TimeSpan.Zero), Doctor = new DoctorProfile { User = new StaffUser { FullName = "Dr. <b>Test</b>" } } };
        const string portal = "https://clinic.example/sign-in?as=patient";
        var full = new Letters.Place("12 Synthetic Street", "02-25550100", portal);
        var all = new[] { NoticeKind.Confirmed, NoticeKind.Moved, NoticeKind.Cancelled, NoticeKind.Reminder, NoticeKind.Recall }.SelectMany(k => new[] { Letters.Visit(k, a, time, full), Letters.Visit(k, a, time, new(null, null, null)) })
            .Concat([Letters.Code(OtpPurpose.Login, "123456", 10), Letters.Code(OtpPurpose.StaffReset, "123456", 15), Letters.Portal(portal), Letters.Portal(null), Letters.Test()]).ToList();
        Assert.All(all, m =>
        {
            var halves = m.Body.Split("\n\n———\n\n");
            Assert.Equal(2, halves.Length);
            Assert.Matches(@"^[\u0600-\u06FF]", m.Subject);
            Assert.Matches(@"^[\u0600-\u06FF]", halves[0]);
            Assert.DoesNotMatch(@"[\u0600-\u06FF]", halves[1]);
            Assert.Equal(halves[0].Split("\n\n").Length, halves[1].Split("\n\n").Length);
            Assert.DoesNotContain("\n\n\n", m.Body);
            var html = Letters.Html(m.Body);
            Assert.Equal(halves[0].Split("\n\n").Length, html.Split("dir=\"rtl\"").Length - 1);
            Assert.Equal(halves[1].Split("\n\n").Length, html.Split("dir=\"ltr\"").Length - 1);
        });

        var confirmed = Letters.Visit(NoticeKind.Confirmed, a, time, full);
        Assert.Contains("التاريخ: الأربعاء، 6 يناير 2027\nالوقت: 2:30 م", confirmed.Body);
        Assert.Contains("Date: Wednesday, 6 January 2027\nTime: 2:30 PM", confirmed.Body);
        Assert.Contains("Dr. &lt;b&gt;Test&lt;/b&gt;", Letters.Html(confirmed.Body)); // names are text, never markup
        Assert.Equal(2, Letters.Html(confirmed.Body).Split($"<a href=\"{portal}\">{portal}</a>").Length - 1);
        Assert.Contains("خلال 10 دقائق", Letters.Code(OtpPurpose.Login, "123456", 10).Body);
        Assert.Contains("خلال 15 دقيقة", Letters.Code(OtpPurpose.Login, "123456", 15).Body);
        // A cancelled visit needs no way there, only a way to book again.
        Assert.DoesNotContain("Synthetic Street", Letters.Visit(NoticeKind.Cancelled, a, time, full).Body);
        var (main, other) = (new Branch { Name = "Main clinic", Address = "12 Synthetic Street" }, new Branch { Name = "North" });
        Assert.Equal(["12 Synthetic Street", "Main clinic, 12 Synthetic Street", null, "North"], new[] { Letters.Place.Of(main, false, null), Letters.Place.Of(main, true, null), Letters.Place.Of(other, false, null), Letters.Place.Of(other, true, null) }.Select(p => p.Address));
    }

    [Fact]
    public async Task An_email_that_could_not_be_sent_is_tried_again_later()
    {
        var (doctor, _, _) = await NewDoctor();
        var reception = await f.Reception();
        var (patient, email, _) = await PortalPatient();
        await SendDue(); // empty the outbox of other tests first
        var a = await Ok(await Book(reception, patient, doctor, await Day(29), "10:00"), HttpStatusCode.Created);
        Assert.Equal(0, await SendDue(through: new BrokenEmail()));
        Assert.Equal(1, await Db((db, _) => db.AppointmentNotices.Where(n => n.AppointmentId == a.Id()).Select(n => n.Attempts).SingleAsync()));
        Assert.Equal(0, await SendDue()); // waits before trying again
        await SendDue(TimeSpan.FromMinutes(5));
        Assert.Single(About(email));
    }

    private sealed class BrokenEmail : IEmailSender
    {
        public Task SendAsync(string to, string subject, string body) => throw new EmailDeliveryException("The email could not be sent.");
    }

    [Fact]
    public async Task A_requested_next_visit_that_nobody_booked_brings_one_invitation()
    {
        var (doctor, _, api) = await NewDoctor();
        var reception = await f.Reception();
        var (patient, email, _) = await PortalPatient();
        var a = await Ok(await Book(reception, patient, doctor, await Day(19), "10:00"), HttpStatusCode.Created);
        var visit = await _flow.Visit(api, a, Flow.Draft(), sign: false);
        await Ok(await api.Post($"/api/visits/{visit}/sign", new { version = V(await api.Json($"/api/visits/{visit}")), confirmed = true, nextVisitDays = 90 }));
        static bool Recall(EmailMessage m) => m.Subject.Contains("Time to book");
        await SendDue(TimeSpan.FromDays(80));
        Assert.DoesNotContain(About(email), Recall);
        await SendDue(TimeSpan.FromDays(84));
        await SendDue(TimeSpan.FromDays(86));
        Assert.Single(About(email), Recall);
    }

    // ---- Clinic days around the clock change (Egypt: the clock skips midnight in April) ----

    [Fact]
    public void Days_are_right_when_summer_time_starts_and_ends()
    {
        var time = new ClinicTime(ClinicTime.FindZone("Africa/Cairo"), TimeProvider.System);
        double Hours(DateOnly d) { var (s, e) = time.DayRange(d); return (e - s).TotalHours; }
        var year = Enumerable.Range(0, 365).Select(i => new DateOnly(2027, 1, 1).AddDays(i)).ToList();
        Assert.Equal(1, year.Count(d => Hours(d) == 23));
        Assert.Equal(1, year.Count(d => Hours(d) == 25));
        Assert.All(year, d => Assert.Equal((d, new TimeOnly(9, 0)), (time.LocalDate(time.ToUtc(d, new(9, 0))), time.LocalTime(time.ToUtc(d, new(9, 0))))));
        Assert.All(year, d => Assert.Equal(d, time.LocalDate(time.DayRange(d).Start)));
    }
}
