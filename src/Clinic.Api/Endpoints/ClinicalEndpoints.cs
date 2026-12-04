using System.Security.Claims;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

public sealed record AvailabilityRequest(int WorkDays, string? WorkStart, string? WorkEnd, string? BreakStart, string? BreakEnd);
public sealed record HistoryRequest(string? AllergyStatus, string[]? Allergies, string[]? Conditions, string? Notes);
public sealed record OpenVisitRequest(Guid AppointmentId);
public sealed record ToothFindingInput(int Tooth, string? Finding, string? Note);
public sealed record PlanInput(string? Procedure, int? Tooth, string? Status, bool Shared);
public sealed record PrescriptionInput(string? Medication, string? Instructions, bool Shared);
public sealed record ReferralInput(string? Destination, string? Reason, bool Shared);
public sealed record DraftInput(
    bool HistoryReviewed, string[]? Complaints, string? Category, string? Severity, int? Tooth, string[]? Findings, string? Notes,
    ToothFindingInput[]? ToothFindings, PlanInput[]? Plan, PrescriptionInput[]? Prescriptions, ReferralInput[]? Referrals);
public sealed record SaveDraftRequest(uint Version, DraftInput Draft);
public sealed record SignRequest(uint Version, bool Confirmed);
public sealed record AmendmentRequest(string? Reason, string? Text);

public static class DoctorEndpoints
{
    public static IEndpointRouteBuilder MapDoctorEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/doctor").RequireAuthorization(Policies.DoctorOnly);

        g.MapGet("/queue", async (string? date, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var day = Validation.TryDate(date, out var d) ? d : time.Today;
            var (s, e) = time.DayRange(day);
            var doctorId = http.User.DoctorId();
            var list = await db.Appointments.AsNoTracking().Include(a => a.Doctor).ThenInclude(x => x.User).Include(a => a.Service).Include(a => a.Patient)
                .Where(a => a.DoctorId == doctorId && a.StartsAt >= s && a.StartsAt < e && a.PatientId != null)
                .OrderBy(a => a.StartsAt).ToListAsync();
            var visits = await AppointmentEndpoints.VisitsFor(db, list);
            var patientIds = list.Select(a => a.PatientId!.Value).Distinct().ToList();
            var safety = await Clinical.CurrentHistories(db, patientIds);
            return Results.Ok(new
            {
                date = day.ToString("yyyy-MM-dd"),
                appointments = list.Select(a => a.ToDto(time, false, visits.GetValueOrDefault(a.Id))),
                safety = patientIds.ToDictionary(id => id, id => Clinical.HistoryDto(safety.GetValueOrDefault(id))),
            });
        });

        g.MapGet("/availability", async (HttpContext http, ClinicDbContext db) =>
        {
            var d = await db.Doctors.AsNoTracking().FirstAsync(x => x.Id == http.User.DoctorId());
            return Results.Ok(Availability(d));
        });

        g.MapPut("/availability", async (AvailabilityRequest body, HttpContext http, ClinicDbContext db) =>
        {
            var d = await db.Doctors.FirstAsync(x => x.Id == http.User.DoctorId());
            if (!Validation.TryTime(body.WorkStart, out var ws) || !Validation.TryTime(body.WorkEnd, out var we) || ws >= we || ws.Minute % 30 != 0 || we.Minute % 30 != 0)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["workStart"] = ["Choose a start before the end, on the hour or half hour."] });
            TimeOnly? bs = null, be = null;
            if (!string.IsNullOrEmpty(body.BreakStart) || !string.IsNullOrEmpty(body.BreakEnd))
            {
                if (!Validation.TryTime(body.BreakStart, out var b1) || !Validation.TryTime(body.BreakEnd, out var b2) || b1 >= b2 || b1 < ws || b2 > we || b1.Minute % 30 != 0 || b2.Minute % 30 != 0)
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["breakStart"] = ["The break must sit inside working hours, on the hour or half hour."] });
                (bs, be) = (b1, b2);
            }
            if (body.WorkDays is < 0 or > 127) return Results.ValidationProblem(new Dictionary<string, string[]> { ["workDays"] = ["Invalid working days."] });
            (d.WorkDays, d.WorkStart, d.WorkEnd, d.BreakStart, d.BreakEnd) = (body.WorkDays, ws, we, bs, be);
            AuditLog.Add(db, http.User, "AvailabilityUpdated", "DoctorProfile", d.Id);
            await db.SaveChangesAsync();
            return Results.Ok(Availability(d));
        });

        // Only patients this doctor is authorized for (has an appointment with). No contact details.
        g.MapGet("/patients", async (string? q, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var doctorId = http.User.DoctorId();
            var term = (q ?? "").Trim().ToLower();
            var query = db.Patients.AsNoTracking().Where(p => db.Appointments.Any(a => a.PatientId == p.Id && a.DoctorId == doctorId));
            if (term.Length > 0) query = query.Where(p => p.FullName.ToLower().Contains(term) || p.Code.ToLower().Contains(term));
            var patients = await query.OrderBy(p => p.FullName).Take(50).ToListAsync();
            var ids = patients.Select(p => p.Id).ToList();
            var appts = await db.Appointments.AsNoTracking().Where(a => a.PatientId != null && ids.Contains(a.PatientId.Value)).Select(a => new { a.PatientId, a.StartsAt, a.Status }).ToListAsync();
            var now = time.UtcNow;
            return Results.Ok(patients.Select(p => new
            {
                patient = p.ToDto(false),
                lastVisit = appts.Where(a => a.PatientId == p.Id && a.Status == AppointmentStatus.Completed).Select(a => (DateTimeOffset?)a.StartsAt).Max(),
                nextAppointment = appts.Where(a => a.PatientId == p.Id && a.StartsAt > now && AppointmentRules.Active.Contains(a.Status)).Select(a => (DateTimeOffset?)a.StartsAt).Min(),
            }));
        }).RequireRateLimiting("search");

        g.MapGet("/patients/{id:guid}/record", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id)) return Results.Forbid();
            var p = await db.Patients.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            var history = await db.MedicalHistory.AsNoTracking().Where(h => h.PatientId == id).OrderByDescending(h => h.RecordedAt).ToListAsync();
            var myUserId = http.User.SubjectId();
            var visits = await Clinical.FullVisits(db).AsNoTracking()
                .Where(v => v.PatientId == id && (v.Status == VisitStatus.Signed || v.Doctor.UserId == myUserId))
                .OrderByDescending(v => v.OpenedAt).ToListAsync();
            var appts = await db.Appointments.AsNoTracking().Include(a => a.Doctor).ThenInclude(d => d.User).Include(a => a.Service).Include(a => a.Patient)
                .Where(a => a.PatientId == id).OrderByDescending(a => a.StartsAt).ToListAsync();
            var names = await Clinical.StaffNames(db);
            AuditLog.Add(db, http.User, "PatientRecordViewed", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                patient = p.ToDto(false),
                history = Clinical.HistoryDto(history.FirstOrDefault(), names),
                historyVersions = history.Count,
                visits = visits.Select(v => Clinical.VisitSummary(v, time, names)),
                appointments = appts.Select(a => a.ToDto(time, false)),
            });
        });

        g.MapPut("/patients/{id:guid}/history", async (Guid id, HistoryRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id)) return Results.Forbid();
            if (!Enum.TryParse<AllergyStatus>(body.AllergyStatus, out var status))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["allergyStatus"] = ["Choose Known, None or Unknown."] });
            var allergies = Clean(body.Allergies, 20, 60);
            if (status == AllergyStatus.Known && allergies.Length == 0)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["allergies"] = ["List at least one allergy, or choose None / Unknown."] });
            if (status != AllergyStatus.Known) allergies = [];
            var entry = new MedicalHistoryEntry
            {
                PatientId = id, AllergyStatus = status, Allergies = allergies, Conditions = Clean(body.Conditions, 30, 120),
                Notes = PublicEndpoints.Trim(body.Notes, 1000), RecordedBy = http.User.SubjectId(), RecordedAt = time.UtcNow,
            };
            db.MedicalHistory.Add(entry); // append-only: earlier versions are retained
            AuditLog.Add(db, http.User, "MedicalHistoryUpdated", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(Clinical.HistoryDto(entry, await Clinical.StaffNames(db)));
        });

        g.MapGet("/follow-ups", async (HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var doctorId = http.User.DoctorId();
            var drafts = await db.Visits.AsNoTracking().Include(v => v.Patient).Include(v => v.Appointment)
                .Where(v => v.DoctorId == doctorId && v.Status == VisitStatus.Draft).OrderBy(v => v.OpenedAt)
                .Select(v => new { visitId = v.Id, appointmentId = v.AppointmentId, patientId = v.PatientId, patientName = v.Patient.FullName, patientCode = v.Patient.Code, v.UpdatedAt }).ToListAsync();
            var now = time.UtcNow;
            var planned = await db.TreatmentSteps.AsNoTracking()
                .Join(db.Visits.Where(v => v.DoctorId == doctorId && v.Status == VisitStatus.Signed), t => t.VisitId, v => v.Id, (t, v) => new { t, v.SignedAt })
                .Where(x => x.t.Status == TreatmentStatus.Planned)
                .Join(db.Patients, x => x.t.PatientId, p => p.Id, (x, p) => new
                {
                    stepId = x.t.Id, x.t.Procedure, x.t.Tooth, patientId = p.Id, patientName = p.FullName, patientCode = p.Code, plannedAt = x.SignedAt,
                    nextAppointment = db.Appointments.Where(a => a.PatientId == p.Id && a.StartsAt > now && a.Status == AppointmentStatus.Confirmed).Min(a => (DateTimeOffset?)a.StartsAt),
                })
                .OrderBy(x => x.plannedAt).ToListAsync();
            return Results.Ok(new { drafts, plannedTreatments = planned });
        });

        return app;
    }

    private static object Availability(DoctorProfile d) => new
    {
        workDays = d.WorkDays,
        workStart = d.WorkStart.ToString("HH:mm"),
        workEnd = d.WorkEnd.ToString("HH:mm"),
        breakStart = d.BreakStart?.ToString("HH:mm"),
        breakEnd = d.BreakEnd?.ToString("HH:mm"),
    };

    public static string[] Clean(string[]? items, int maxItems, int maxLength) =>
        (items ?? []).Select(x => (x ?? "").Trim()).Where(x => x.Length > 0).Select(x => x.Length > maxLength ? x[..maxLength] : x)
            .Distinct(StringComparer.OrdinalIgnoreCase).Take(maxItems).ToArray();
}

public static class ClinicalEndpoints
{
    public static IEndpointRouteBuilder MapClinicalEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/visits").RequireAuthorization(Policies.DoctorOnly);

        // Start (or resume) the visit for an appointment handed to this doctor. Idempotent.
        g.MapPost("/", async (OpenVisitRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var a = await db.Appointments.FirstOrDefaultAsync(x => x.Id == body.AppointmentId);
            if (a is null || a.DoctorId != http.User.DoctorId()) return Results.NotFound();
            var existing = await db.Visits.FirstOrDefaultAsync(v => v.AppointmentId == a.Id);
            if (existing is not null) return Results.Ok(new { visitId = existing.Id });
            if (a.Status != AppointmentStatus.WithDoctor || a.PatientId is null)
                return Results.Problem("Reception sends the patient to you after check-in; the visit opens then.", statusCode: 409, title: "Patient not ready");
            var v = new Visit { AppointmentId = a.Id, PatientId = a.PatientId.Value, DoctorId = a.DoctorId, OpenedAt = time.UtcNow, UpdatedAt = time.UtcNow };
            db.Visits.Add(v);
            AuditLog.Add(db, http.User, "VisitOpened", "Visit", v.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException)
            {
                db.ChangeTracker.Clear();
                return Results.Ok(new { visitId = (await db.Visits.FirstAsync(x => x.AppointmentId == a.Id)).Id });
            }
            return Results.Ok(new { visitId = v.Id });
        });

        g.MapGet("/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var v = await Clinical.FullVisits(db).Include(x => x.Appointment).ThenInclude(a => a.Doctor).ThenInclude(d => d.User)
                .Include(x => x.Appointment).ThenInclude(a => a.Service).Include(x => x.Appointment).ThenInclude(a => a.Patient)
                .AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (v is null) return Results.NotFound();
            // Drafts are private to their author; signed visits to any authorized doctor.
            var isAuthor = v.Doctor.UserId == http.User.SubjectId();
            if (!(isAuthor || (v.Status == VisitStatus.Signed && await Clinical.CanAccessPatient(db, http.User, v.PatientId)))) return Results.Forbid();
            var history = await db.MedicalHistory.AsNoTracking().Where(h => h.PatientId == v.PatientId).OrderByDescending(h => h.RecordedAt).FirstOrDefaultAsync();
            var names = await Clinical.StaffNames(db);
            var previous = await Clinical.FullVisits(db).AsNoTracking()
                .Where(x => x.PatientId == v.PatientId && x.Id != v.Id && x.Status == VisitStatus.Signed).OrderByDescending(x => x.SignedAt).Take(10).ToListAsync();
            AuditLog.Add(db, http.User, "VisitViewed", "Visit", v.Id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                id = v.Id,
                status = v.Status.ToString(),
                version = v.Version,
                isAuthor,
                updatedAt = v.UpdatedAt,
                signedAt = v.SignedAt,
                signedBy = v.SignedBy is { } sb ? names.GetValueOrDefault(sb) : null,
                appointment = v.Appointment.ToDto(time, false, v),
                patient = v.Patient.ToDto(false),
                history = Clinical.HistoryDto(history, names),
                encounters = previous.Select(p => new { date = time.Date(p.SignedAt ?? p.OpenedAt), title = p.Category ?? "Visit", doctor = p.Doctor.User.FullName }),
                chartHistory = previous.SelectMany(p => p.ToothFindings.Select(f => new { f.Tooth, f.Finding, date = time.Date(p.SignedAt ?? p.OpenedAt) })),
                draft = Clinical.DraftDto(v),
                amendments = v.Amendments.OrderBy(a => a.CreatedAt).Select(a => new { a.Id, author = names.GetValueOrDefault(a.AuthorId), a.CreatedAt, a.Reason, a.Text }),
            });
        });

        g.MapPut("/{id:guid}/draft", async (Guid id, SaveDraftRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var v = await Clinical.FullVisits(db).FirstOrDefaultAsync(x => x.Id == id);
            if (v is null) return Results.NotFound();
            if (v.Doctor.UserId != http.User.SubjectId()) return Results.Forbid();
            if (v.Status == VisitStatus.Signed)
                return Results.Problem("Signed visits cannot be changed. Add an amendment instead.", statusCode: 409, title: "Visit is signed");
            if (Clinical.ValidateDraft(body.Draft) is { } errors) return Results.ValidationProblem(errors);

            db.Entry(v).Property(x => x.Version).OriginalValue = body.Version;
            Clinical.ApplyDraft(db, v, body.Draft, http.User.SubjectId(), time.UtcNow);
            AuditLog.Add(db, http.User, "VisitDraftSaved", "Visit", v.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException)
            {
                return Results.Problem("This visit was saved from another window. Reload to see the latest version.", statusCode: 409, title: "Changed elsewhere");
            }
            return Results.Ok(new { version = v.Version, updatedAt = v.UpdatedAt });
        });

        // Sign: all-or-nothing. Visit becomes immutable and the appointment completes in the same transaction.
        g.MapPost("/{id:guid}/sign", async (Guid id, SignRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var v = await Clinical.FullVisits(db).Include(x => x.Appointment).FirstOrDefaultAsync(x => x.Id == id);
            if (v is null) return Results.NotFound();
            if (v.Doctor.UserId != http.User.SubjectId()) return Results.Forbid();
            if (v.Status == VisitStatus.Signed) return Results.Problem("This visit is already signed.", statusCode: 409, title: "Visit is signed");
            var blockers = new List<string>();
            if (v.HistoryReviewedAt is null) blockers.Add("Confirm the medical history review.");
            if (v.Complaints.Length == 0) blockers.Add("Select at least one chief complaint.");
            if (string.IsNullOrWhiteSpace(v.Category)) blockers.Add("Select a clinical assessment.");
            if (!body.Confirmed) blockers.Add("Confirm the entries belong to this patient.");
            if (blockers.Count > 0) return Results.Json(new { title = "Cannot sign yet", blockers }, statusCode: 422);

            db.Entry(v).Property(x => x.Version).OriginalValue = body.Version;
            var now = time.UtcNow;
            v.Status = VisitStatus.Signed;
            v.SignedAt = now;
            v.SignedBy = http.User.SubjectId();
            v.UpdatedAt = now;
            foreach (var rx in v.Prescriptions)
            {
                rx.SignedAt = now;
                rx.PublishedAt = rx.SharedWithPatient ? now : null;
            }
            if (v.Appointment.Status == AppointmentStatus.WithDoctor)
                AppointmentTransitions.Apply(db, v.Appointment, AppointmentStatus.Completed, http.User, "Visit signed");
            AuditLog.Add(db, http.User, "VisitSigned", "Visit", v.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException)
            {
                return Results.Problem("This visit changed since you last saved. Reload, review and sign again.", statusCode: 409, title: "Changed elsewhere");
            }
            return Results.Ok(new { status = "Signed", signedAt = now });
        });

        g.MapPost("/{id:guid}/amendments", async (Guid id, AmendmentRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var v = await db.Visits.FirstOrDefaultAsync(x => x.Id == id);
            if (v is null) return Results.NotFound();
            if (!await Clinical.CanAccessPatient(db, http.User, v.PatientId)) return Results.Forbid();
            if (v.Status != VisitStatus.Signed) return Results.Problem("Drafts are edited directly; amendments are for signed visits.", statusCode: 409, title: "Visit not signed");
            var reason = PublicEndpoints.Trim(body.Reason, 200);
            var text = PublicEndpoints.Trim(body.Text, 2000);
            if (reason is null || text is null)
                return Results.ValidationProblem(new Dictionary<string, string[]> { [reason is null ? "reason" : "text"] = ["Required for an amendment."] });
            var amendment = new VisitAmendment { VisitId = v.Id, AuthorId = http.User.SubjectId(), CreatedAt = time.UtcNow, Reason = reason, Text = text };
            db.Amendments.Add(amendment);
            AuditLog.Add(db, http.User, "VisitAmended", "Visit", v.Id);
            await db.SaveChangesAsync();
            return Results.Created($"/api/visits/{id}/amendments/{amendment.Id}", new { amendment.Id, amendment.CreatedAt });
        });

        return app;
    }
}

public static class Clinical
{
    public static IQueryable<Visit> FullVisits(ClinicDbContext db) =>
        db.Visits.Include(v => v.Doctor).ThenInclude(d => d.User).Include(v => v.Patient)
            .Include(v => v.ToothFindings).Include(v => v.TreatmentSteps).Include(v => v.Prescriptions).Include(v => v.Referrals).Include(v => v.Amendments)
            .AsSplitQuery();

    /// <summary>A doctor is authorized for patients they have (or had) an appointment with.</summary>
    public static Task<bool> CanAccessPatient(ClinicDbContext db, ClaimsPrincipal user, Guid patientId)
    {
        var doctorId = user.DoctorId();
        return db.Appointments.AnyAsync(a => a.PatientId == patientId && a.DoctorId == doctorId);
    }

    public static async Task<Dictionary<Guid, MedicalHistoryEntry>> CurrentHistories(ClinicDbContext db, List<Guid> patientIds)
    {
        var all = await db.MedicalHistory.AsNoTracking().Where(h => patientIds.Contains(h.PatientId)).ToListAsync();
        return all.GroupBy(h => h.PatientId).ToDictionary(g => g.Key, g => g.OrderByDescending(h => h.RecordedAt).First());
    }

    public static Task<Dictionary<Guid, string>> StaffNames(ClinicDbContext db) =>
        db.StaffUsers.AsNoTracking().ToDictionaryAsync(u => u.Id, u => u.FullName);

    /// <summary>No entry ⇒ Unknown (never "None").</summary>
    public static object HistoryDto(MedicalHistoryEntry? h, Dictionary<Guid, string>? names = null) => new
    {
        allergyStatus = (h?.AllergyStatus ?? AllergyStatus.Unknown).ToString(),
        allergies = h?.Allergies ?? [],
        conditions = h?.Conditions ?? [],
        notes = h?.Notes,
        recordedAt = h?.RecordedAt,
        recordedBy = h is not null && names is not null ? names.GetValueOrDefault(h.RecordedBy) : null,
    };

    public static object DraftDto(Visit v) => new
    {
        historyReviewed = v.HistoryReviewedAt is not null,
        complaints = v.Complaints,
        category = v.Category ?? "",
        severity = v.Severity ?? "",
        tooth = v.Tooth?.ToString() ?? "",
        findings = v.Findings,
        notes = v.Notes ?? "",
        toothFindings = v.ToothFindings.OrderBy(f => f.CreatedAt).Select(f => new { f.Tooth, f.Finding, note = f.Note ?? "" }),
        plan = v.TreatmentSteps.OrderBy(t => t.CreatedAt).Select(t => new { t.Procedure, tooth = t.Tooth?.ToString() ?? "", status = t.Status.ToString(), shared = t.SharedWithPatient }),
        prescriptions = v.Prescriptions.OrderBy(p => p.CreatedAt).Select(p => new { p.Medication, p.Instructions, shared = p.SharedWithPatient }),
        referrals = v.Referrals.OrderBy(r => r.CreatedAt).Select(r => new { r.Destination, reason = r.Reason ?? "", shared = r.SharedWithPatient }),
    };

    public static object VisitSummary(Visit v, ClinicTime time, Dictionary<Guid, string> names) => new
    {
        id = v.Id,
        appointmentId = v.AppointmentId,
        status = v.Status.ToString(),
        date = time.Date(v.SignedAt ?? v.OpenedAt),
        doctorName = v.Doctor.User.FullName,
        signedAt = v.SignedAt,
        signedBy = v.SignedBy is { } sb ? names.GetValueOrDefault(sb) : null,
        draft = DraftDto(v),
        amendments = v.Amendments.OrderBy(a => a.CreatedAt).Select(a => new { a.Id, author = names.GetValueOrDefault(a.AuthorId), a.CreatedAt, a.Reason, a.Text }),
    };

    public static Dictionary<string, string[]>? ValidateDraft(DraftInput d)
    {
        var e = new Dictionary<string, string[]>();
        if ((d.Complaints?.Length ?? 0) > 20 || (d.Findings?.Length ?? 0) > 20) e["complaints"] = ["Too many selections."];
        if ((d.Notes?.Length ?? 0) > 800) e["notes"] = ["Notes are limited to 800 characters."];
        if (d.Severity is { Length: > 0 } s && s is not ("Mild" or "Moderate" or "Severe" or "Uncertain")) e["severity"] = ["Choose Mild, Moderate, Severe or Uncertain."];
        if (d.Tooth is { } t && !Fdi.IsValid(t)) e["tooth"] = ["Use an FDI tooth number (permanent 11–48 or primary 51–85)."];
        foreach (var f in d.ToothFindings ?? [])
            if (!Fdi.IsValid(f.Tooth) || string.IsNullOrWhiteSpace(f.Finding)) { e["toothFindings"] = ["Each finding needs an FDI tooth (11–48 or 51–85) and a finding."]; break; }
        foreach (var p in d.Plan ?? [])
            if (string.IsNullOrWhiteSpace(p.Procedure) || (p.Tooth is { } pt && !Fdi.IsValid(pt)) || p.Status is not (null or "Planned" or "Completed")) { e["plan"] = ["Each step needs a procedure and a valid tooth."]; break; }
        foreach (var rx in d.Prescriptions ?? [])
            if (string.IsNullOrWhiteSpace(rx.Medication) || string.IsNullOrWhiteSpace(rx.Instructions) || rx.Medication.Length > 200 || rx.Instructions.Length > 400) { e["prescriptions"] = ["Each prescription needs a medication and instructions."]; break; }
        foreach (var r in d.Referrals ?? [])
            if (string.IsNullOrWhiteSpace(r.Destination) || r.Destination.Length > 100) { e["referrals"] = ["Each referral needs a destination."]; break; }
        return e.Count > 0 ? e : null;
    }

    /// <summary>Replaces the draft content (only allowed while the visit is a Draft).</summary>
    public static void ApplyDraft(ClinicDbContext db, Visit v, DraftInput d, Guid authorId, DateTimeOffset now)
    {
        v.HistoryReviewedAt = d.HistoryReviewed ? v.HistoryReviewedAt ?? now : null;
        v.Complaints = DoctorEndpoints.Clean(d.Complaints, 20, 60);
        v.Category = PublicEndpoints.Trim(d.Category, 80);
        v.Severity = PublicEndpoints.Trim(d.Severity, 20);
        v.Tooth = d.Tooth;
        v.Findings = DoctorEndpoints.Clean(d.Findings, 20, 80);
        v.Notes = PublicEndpoints.Trim(d.Notes, 800);
        v.UpdatedAt = now;

        db.ToothFindings.RemoveRange(v.ToothFindings);
        db.TreatmentSteps.RemoveRange(v.TreatmentSteps);
        db.Prescriptions.RemoveRange(v.Prescriptions);
        db.Referrals.RemoveRange(v.Referrals);
        var i = 0;
        DateTimeOffset Order() => now.AddTicks(i++); // keeps the doctor's order stable
        db.ToothFindings.AddRange((d.ToothFindings ?? []).GroupBy(f => f.Tooth).Select(g => g.Last()).Select(f =>
            new ToothFinding { VisitId = v.Id, PatientId = v.PatientId, Tooth = f.Tooth, Finding = f.Finding!.Trim(), Note = PublicEndpoints.Trim(f.Note, 300), AuthorId = authorId, CreatedAt = Order() }));
        db.TreatmentSteps.AddRange((d.Plan ?? []).Select(p =>
            new TreatmentStep { VisitId = v.Id, PatientId = v.PatientId, Procedure = p.Procedure!.Trim(), Tooth = p.Tooth, Status = p.Status == "Completed" ? TreatmentStatus.Completed : TreatmentStatus.Planned, SharedWithPatient = p.Shared, CreatedAt = Order() }));
        db.Prescriptions.AddRange((d.Prescriptions ?? []).Select(p =>
            new Prescription { VisitId = v.Id, PatientId = v.PatientId, DoctorId = v.DoctorId, Medication = p.Medication!.Trim(), Instructions = p.Instructions!.Trim(), SharedWithPatient = p.Shared, CreatedAt = Order() }));
        db.Referrals.AddRange((d.Referrals ?? []).Select(r =>
            new Referral { VisitId = v.Id, PatientId = v.PatientId, Destination = r.Destination!.Trim(), Reason = PublicEndpoints.Trim(r.Reason, 300), SharedWithPatient = r.Shared, CreatedAt = Order() }));
    }
}
