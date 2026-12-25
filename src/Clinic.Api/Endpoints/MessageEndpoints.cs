using System.Security.Claims;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Api.Services.Business;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

/// <summary>To = "Desk" or "Doctor" (then with DoctorId).</summary>
public sealed record NewThreadRequest(Guid PatientId, string? To, Guid? DoctorId, string? Subject, string? Body);
public sealed record MessageRequest(string? Body);
public sealed record PassOnRequest(Guid DoctorId, uint Version);

/// <summary>
/// Messages between a patient and the clinic. A thread is either with the front desk (read by Reception) or with one doctor
/// (read by that doctor only). Reception can pass a thread on to a doctor and then no longer sees it; a doctor cannot pass
/// one to the desk, so what a patient tells their doctor stays with the doctor. Messages cannot be edited or deleted.
/// </summary>
public static class MessageEndpoints
{
    public const int MaxBody = 2000;

    public static IEndpointRouteBuilder MapMessageEndpoints(this IEndpointRouteBuilder app)
    {
        MapStaff(app.MapGroup("/api/messages").RequireAuthorization(Policies.Staff));
        MapPortal(app.MapGroup("/api/portal").RequireAuthorization(Policies.PatientOnly));
        return app;
    }

    // ---------------- Reception and doctors ----------------

    private static void MapStaff(RouteGroupBuilder g)
    {
        g.MapGet("/", async (string? box, Guid? patientId, HttpContext http, ClinicDbContext db) =>
        {
            var q = Mine(db, http.User).AsNoTracking().Include(t => t.Patient).Include(t => t.Doctor).ThenInclude(d => d!.User).AsQueryable();
            if (patientId is { } p) q = q.Where(t => t.PatientId == p);
            else q = box == "closed" ? q.Where(t => t.ClosedAt != null) : q.Where(t => t.ClosedAt == null);
            var list = await q.OrderByDescending(t => t.WaitingForClinic).ThenByDescending(t => t.LastMessageAt).Take(100).ToListAsync();
            var last = await LastAsync(db, list);
            return Results.Ok(list.Select(t => new
            {
                t.Id, t.Subject, t.To, t.PatientId, patientName = t.Patient.FullName, patientCode = t.Patient.Code, doctorName = t.Doctor?.User.FullName, t.LastMessageAt, t.WaitingForClinic,
                unread = t.WaitingForClinic && (t.ClinicReadAt is null || t.ClinicReadAt < t.LastMessageAt), closed = t.ClosedAt is not null, preview = last.GetValueOrDefault(t.Id),
            }));
        });

        g.MapGet("/count", async (HttpContext http, ClinicDbContext db) =>
            Results.Ok(new { waiting = await Mine(db, http.User).CountAsync(t => t.ClosedAt == null && t.WaitingForClinic) }));

        g.MapGet("/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var t = await Mine(db, http.User).FirstOrDefaultAsync(x => x.Id == id);
            if (t is null) return Results.NotFound();
            t.ClinicReadAt = time.UtcNow;
            AuditLog.Add(db, http.User, "MessagesRead", "MessageThread", id);
            return await ShowAsync(db, id, staff: true);
        });

        g.MapPost("/", (NewThreadRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) => Work.InTransactionAsync(db, async () =>
        {
            var isDoctor = http.User.IsDoctor();
            if (!await db.Patients.AnyAsync(p => p.Id == body.PatientId)) return Results.NotFound();
            if (isDoctor && !await Clinical.CanAccessPatient(db, http.User, body.PatientId, time.UtcNow)) return Results.Forbid();
            var check = new Check();
            var (subject, text) = (check.Text(body.Subject, "subject", "Write a subject.", 120, 3), check.Text(body.Body, "body", "Write a message.", MaxBody));
            if (check.Failed) return check.Result;
            if (!await PortalEndpoints.HasPortal(db, body.PatientId, time))
                return Say.No("No portal access yet", "This patient cannot read messages: link their email to the record first.");
            var now = time.UtcNow;
            var t = new MessageThread { PatientId = body.PatientId, Subject = subject, To = isDoctor ? ThreadTo.Doctor : ThreadTo.Desk, DoctorId = isDoctor ? http.User.DoctorId() : null, CreatedAt = now, ClinicReadAt = now };
            db.MessageThreads.Add(t);
            FromClinic(db, t, http.User, text, now);
            await db.SaveChangesAsync();
            return Results.Created($"/api/messages/{t.Id}", new { t.Id });
        })).RequireRateLimiting("search");

        g.MapPost("/{id:guid}/replies", async (Guid id, MessageRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var t = await Mine(db, http.User).FirstOrDefaultAsync(x => x.Id == id);
            if (t is null) return Results.NotFound();
            var check = new Check();
            var text = check.Text(body.Body, "body", "Write a message.", MaxBody, 1);
            if (check.Failed) return check.Result;
            FromClinic(db, t, http.User, text, time.UtcNow);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        }).RequireRateLimiting("search");

        g.MapPost("/{id:guid}/close", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var t = await Mine(db, http.User).FirstOrDefaultAsync(x => x.Id == id);
            if (t is null) return Results.NotFound();
            if (t.ClosedAt is not null) return Results.NoContent();
            (t.ClosedAt, t.WaitingForClinic) = (time.UtcNow, false);
            AuditLog.Add(db, http.User, "MessageThreadClosed", "MessageThread", id);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        });

        g.MapPost("/{id:guid}/pass-on", async (Guid id, PassOnRequest body, HttpContext http, ClinicDbContext db) =>
        {
            var t = await Mine(db, http.User).FirstOrDefaultAsync(x => x.Id == id);
            if (t is null) return Results.NotFound();
            if (!http.User.IsReception()) return Say.NotAllowed("Only the front desk passes messages on to a doctor.");
            if (!await db.Doctors.AnyAsync(d => d.Id == body.DoctorId && d.Active)) return Say.Field("doctorId", "Choose a doctor.");
            db.Entry(t).Property(x => x.Version).OriginalValue = body.Version;
            (t.To, t.DoctorId, t.ClinicReadAt, t.ClosedAt, t.WaitingForClinic) = (ThreadTo.Doctor, body.DoctorId, null, null, true);
            AuditLog.Add(db, http.User, "MessageThreadPassedOn", "MessageThread", id);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        });
    }

    /// <summary>Threads this person may read. The clinical lead also gets threads of doctors who no longer work here, so no question is lost.</summary>
    private static IQueryable<MessageThread> Mine(ClinicDbContext db, ClaimsPrincipal user)
    {
        if (user.IsReception()) return db.MessageThreads.Where(t => t.To == ThreadTo.Desk);
        var me = user.DoctorId();
        var lead = Clinical.IsClinicalLead(user);
        return db.MessageThreads.Where(t => t.To == ThreadTo.Doctor && (t.DoctorId == me || (lead && !t.Doctor!.Active)));
    }

    private static async Task<Dictionary<Guid, string>> LastAsync(ClinicDbContext db, List<MessageThread> list)
    {
        var ids = list.Select(t => t.Id).ToList();
        var last = await db.ThreadMessages.Where(m => ids.Contains(m.ThreadId)).GroupBy(m => m.ThreadId).Select(x => x.Max(m => m.Id)).ToListAsync();
        var rows = await db.ThreadMessages.AsNoTracking().Where(m => last.Contains(m.Id)).Select(m => new { m.ThreadId, m.Body }).ToListAsync();
        return rows.ToDictionary(m => m.ThreadId, m => m.Body.Length > 90 ? m.Body[..90] + "…" : m.Body);
    }

    private static void Add(ClinicDbContext db, MessageThread t, ClaimsPrincipal user, string name, string text, DateTimeOffset now, bool fromClinic)
    {
        db.ThreadMessages.Add(new ThreadMessage { ThreadId = t.Id, SenderRole = user.RoleName(), SenderId = user.SubjectId(), SenderName = name, Body = text, SentAt = now });
        (t.LastMessageAt, t.WaitingForClinic, t.ClosedAt) = (now, !fromClinic, null); // a new message opens a closed thread again
        if (fromClinic) t.ClinicReadAt = now;
        else t.PatientReadAt = now;
        AuditLog.Add(db, user, "MessageSent", "MessageThread", t.Id);
    }

    private static void FromClinic(ClinicDbContext db, MessageThread t, ClaimsPrincipal user, string text, DateTimeOffset now)
    {
        Add(db, t, user, user.Identity!.Name!, text, now, fromClinic: true);
        Notices.QueuePortal(db, t.PatientId, PortalNoticeKind.Message, t.Id, now);
    }

    /// <summary>Saves "read" and returns the thread. Two people opening it at the same moment is no conflict: both have read it.</summary>
    private static async Task<IResult> ShowAsync(ClinicDbContext db, Guid id, bool staff)
    {
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateConcurrencyException) { db.ChangeTracker.Clear(); }
        var t = await db.MessageThreads.AsNoTracking().Include(x => x.Patient).Include(x => x.Doctor).ThenInclude(d => d!.User).Include(x => x.Messages.OrderBy(m => m.Id)).FirstAsync(x => x.Id == id);
        return Results.Ok(new
        {
            t.Id, t.Subject, t.To, t.PatientId, patientName = t.Patient.FullName, patientCode = staff ? t.Patient.Code : null, t.DoctorId, doctorName = t.Doctor?.User.FullName, closed = t.ClosedAt is not null, t.WaitingForClinic, t.Version,
            messages = t.Messages.Select(m => new { m.Id, from = m.SenderRole == Roles.Patient ? "Patient" : "Clinic", m.SenderName, m.Body, m.SentAt }),
        });
    }

    // ---------------- Patient portal ----------------

    private static void MapPortal(RouteGroupBuilder g)
    {
        // Doctors the patient has a visit or booking with: only they can be written to.
        g.MapGet("/messages", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await PortalEndpoints.IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            var list = await db.MessageThreads.AsNoTracking().Include(t => t.Doctor).ThenInclude(d => d!.User).Where(t => t.PatientId == patientId).OrderByDescending(t => t.LastMessageAt).Take(100).ToListAsync();
            var last = await LastAsync(db, list);
            return Results.Ok(new
            {
                doctors = await MyDoctors(db, patientId).OrderBy(d => d.User.FullName).Select(d => new { d.Id, name = d.User.FullName }).ToListAsync(),
                threads = list.Select(t => new
                {
                    t.Id, t.Subject, t.To, doctorName = t.Doctor?.User.FullName, t.LastMessageAt, closed = t.ClosedAt is not null, preview = last.GetValueOrDefault(t.Id),
                    unread = t.PatientReadAt is null || t.PatientReadAt < t.LastMessageAt,
                }),
            });
        });

        // Numbers for the menu: unread answers and forms to fill in.
        g.MapGet("/waiting", async (Guid patientId, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await PortalEndpoints.IsLinked(db, http.User.SubjectId(), patientId, time)) return Results.Forbid();
            return Results.Ok(new
            {
                messages = await db.MessageThreads.CountAsync(t => t.PatientId == patientId && (t.PatientReadAt == null || t.PatientReadAt < t.LastMessageAt)),
                forms = await db.PatientForms.CountAsync(f => f.PatientId == patientId && f.SubmittedAt == null && f.CancelledAt == null),
            });
        });

        g.MapGet("/messages/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var (t, _) = await Own(db, http.User, id, time);
            if (t is null) return Results.NotFound();
            t.PatientReadAt = time.UtcNow;
            AuditLog.Add(db, http.User, "MessagesRead", "MessageThread", id);
            return await ShowAsync(db, id, staff: false);
        });

        g.MapPost("/messages", async (NewThreadRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var link = await PortalEndpoints.LinkAsync(db, http.User.SubjectId(), body.PatientId, time);
            if (link is null) return Results.Forbid();
            var check = new Check();
            var (subject, text) = (check.Text(body.Subject, "subject", "Write a subject.", 120, 3), check.Text(body.Body, "body", "Write a message.", MaxBody));
            check.That(body.To is ThreadTo.Desk or ThreadTo.Doctor, "to", "Choose who should read it.");
            if (body.To == ThreadTo.Doctor)
                check.That(body.DoctorId is { } d && await MyDoctors(db, body.PatientId).AnyAsync(x => x.Id == d), "doctorId", "Choose one of your dentists.");
            if (check.Failed) return check.Result;
            if (await db.MessageThreads.CountAsync(t => t.PatientId == body.PatientId && t.WaitingForClinic && t.ClosedAt == null) >= 10)
                return Say.No("Please wait for an answer", "You have several open questions already. Add to one of them, or call the clinic.");
            var t = new MessageThread { PatientId = body.PatientId, Subject = subject, To = body.To!, DoctorId = body.To == ThreadTo.Doctor ? body.DoctorId : null, CreatedAt = time.UtcNow };
            db.MessageThreads.Add(t);
            Add(db, t, http.User, await SenderName(db, link), text, time.UtcNow, fromClinic: false);
            await db.SaveChangesAsync();
            return Results.Created($"/api/portal/messages/{t.Id}", new { t.Id });
        }).RequireRateLimiting("search");

        g.MapPost("/messages/{id:guid}/replies", async (Guid id, MessageRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var (t, link) = await Own(db, http.User, id, time);
            if (t is null || link is null) return Results.NotFound();
            var check = new Check();
            var text = check.Text(body.Body, "body", "Write a message.", MaxBody, 1);
            if (check.Failed) return check.Result;
            Add(db, t, http.User, await SenderName(db, link), text, time.UtcNow, fromClinic: false);
            return await Work.SaveAsync(db) ?? Results.NoContent();
        }).RequireRateLimiting("search");
    }

    private static async Task<(MessageThread? Thread, PortalIdentityLink? Link)> Own(ClinicDbContext db, ClaimsPrincipal user, Guid id, ClinicTime time)
    {
        var t = await db.MessageThreads.FirstOrDefaultAsync(x => x.Id == id);
        var link = t is null ? null : await PortalEndpoints.LinkAsync(db, user.SubjectId(), t.PatientId, time);
        return link is null ? (null, null) : (t, link);
    }

    private static IQueryable<DoctorProfile> MyDoctors(ClinicDbContext db, Guid patientId) =>
        db.Doctors.Where(d => d.Active && (db.Visits.Any(v => v.PatientId == patientId && v.DoctorId == d.Id)
            || db.Appointments.Any(a => a.PatientId == patientId && a.DoctorId == d.Id && a.Status != AppointmentStatus.Cancelled && a.Status != AppointmentStatus.NoShow)));

    private static async Task<string> SenderName(ClinicDbContext db, PortalIdentityLink link)
    {
        var patient = await db.Patients.Where(p => p.Id == link.PatientId).Select(p => p.FullName).FirstAsync();
        return link.Relationship == PortalRelationship.Self ? patient : $"{link.PersonName ?? link.Relationship} ({link.Relationship.ToLowerInvariant()} of {patient})";
    }
}
