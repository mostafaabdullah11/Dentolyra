using System.Security.Claims;
using Clinic.Api.Auth;
using Clinic.Api.Services;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Endpoints;

/// <summary>Room: null leaves it unchanged, empty clears it.</summary>
public sealed record AvailabilityRequest(int WorkDays, string? WorkStart, string? WorkEnd, string? BreakStart, string? BreakEnd, string? Room = null);
public sealed record MedicationInput(string? Name, string? Dose, string? Frequency);
public sealed record HistoryRequest(string? AllergyStatus, string[]? Allergies, string[]? Conditions, string? Notes, MedicationInput[]? Medications = null, Guid? FromFormId = null);
public sealed record OpenVisitRequest(Guid AppointmentId);
public sealed record ToothFindingInput(int Tooth, string? Finding, string? Note, string? Condition = null, string? Surfaces = null, string? Status = null, string? Material = null, string? Detail = null)
{
    /// <summary>The doctor's wording of an "other" finding (older clients send it as Finding).</summary>
    public string? OtherText => Condition is null or "other" ? (Detail ?? Finding)?.Trim() : null;
}
public sealed record PlanInput(string? Procedure, int? Tooth, string? Status, bool Shared, Guid? PlanItemId = null);
public sealed record PrescriptionInput(string? Medication, string? Instructions, bool Shared);
public sealed record ReferralInput(string? Destination, string? Reason, bool Shared);
public sealed record DraftInput(
    bool HistoryReviewed, string[]? Complaints, string? Category, string? Severity, int? Tooth, string[]? Findings, string? Notes,
    ToothFindingInput[]? ToothFindings, PlanInput[]? Plan, PrescriptionInput[]? Prescriptions, ReferralInput[]? Referrals,
    /// <summary>Ids of planned steps from earlier signed visits done in this visit. Null = leave unchanged.</summary>
    Guid[]? CompletedSteps = null,
    /// <summary>Structured examination. Null = leave unchanged.</summary>
    ExaminationInput? Examination = null,
    /// <summary>Six-site periodontal chart. Null = leave unchanged; a chart with no teeth and no note clears it.</summary>
    PerioInput? Perio = null,
    /// <summary>Specialty records updated in this visit (Phase 7). Null = leave unchanged; an entry that is not listed is removed.</summary>
    SpecialtyInput[]? Specialty = null);
public sealed record SoftTissueInput(string? Site, string? Status, string? Note);
public sealed record ExaminationInput(
    int? BpSystolic, int? BpDiastolic, int? Pulse, string? FacialSymmetry, string? Tmj, string? LymphNodes, int? MaxOpeningMm,
    string? ExtraOralNote, SoftTissueInput[]? SoftTissue, string? OralHygiene, string[]? Bpe);
public sealed record PerioToothInput(int Tooth, int?[]? Pd, int?[]? Recession, bool[]? Bleeding, bool[]? Suppuration, bool[]? Plaque, int? Mobility, int?[]? Furcation);
public sealed record PerioInput(PerioToothInput[]? Teeth, string? Note)
{
    /// <summary>Missing arrays mean "nothing recorded"; wrong lengths are kept so validation can reject them.</summary>
    public PerioChart ToChart() => new()
    {
        Note = Note,
        Teeth = (Teeth ?? []).Select(t => new PerioTooth
        {
            Tooth = t.Tooth, Pd = t.Pd ?? new int?[6], Recession = t.Recession ?? new int?[6], Bleeding = t.Bleeding ?? new bool[6],
            Suppuration = t.Suppuration ?? new bool[6], Plaque = t.Plaque ?? new bool[6], Mobility = t.Mobility, Furcation = t.Furcation ?? [],
        }).ToList(),
    };
}
public sealed record SaveDraftRequest(uint Version, DraftInput Draft);
public sealed record SafetyAckInput(string? Code, string? Reason);
/// <summary>NextVisitDays asks Reception to book a next visit in about that many days; null = none needed.</summary>
public sealed record SignRequest(uint Version, bool Confirmed, SafetyAckInput[]? Acknowledgements = null, int? NextVisitDays = null);
public sealed record AmendmentRequest(string? Reason, string? Text);
public sealed record EmergencyAccessRequest(string? Reason);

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
            var list = await Clinical.QueueAppointments(db, doctorId, s, e);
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

        g.MapPut("/availability", async (AvailabilityRequest body, HttpContext http, ClinicDbContext db, Scheduling scheduling) =>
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
            if (body.Room is not null) d.Room = PublicEndpoints.Trim(body.Room, 40);
            AuditLog.Add(db, http.User, "AvailabilityUpdated", "DoctorProfile", d.Id);
            await db.SaveChangesAsync();
            // Booked appointments are never moved automatically: say how many now need a new time (Reception sees the list).
            return Results.Ok(Availability(d, (await scheduling.MisfitsAsync(d.Id)).Count));
        });

        // Only patients this doctor has a care relationship with (see Clinical.AccessiblePatients). No contact details.
        g.MapGet("/patients", async (string? q, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var doctorId = http.User.DoctorId();
            var now = time.UtcNow;
            var term = (q ?? "").Trim().ToLower();
            var query = Clinical.AccessiblePatients(db, doctorId, now).AsNoTracking();
            if (Guid.TryParse(term, out var one)) query = query.Where(p => p.Id == one); // the patient that a form already shows
            else if (term.Length > 0) query = query.Where(p => p.FullName.ToLower().Contains(term) || p.Code.ToLower().Contains(term));
            var patients = await query.OrderBy(p => p.FullName).Take(50).ToListAsync();
            var ids = patients.Select(p => p.Id).ToList();
            var appts = await db.Appointments.AsNoTracking().Where(a => a.PatientId != null && ids.Contains(a.PatientId.Value)).Select(a => new { a.PatientId, a.StartsAt, a.Status }).ToListAsync();
            var grants = await db.EmergencyAccess.AsNoTracking().Where(x => x.DoctorId == doctorId && ids.Contains(x.PatientId) && x.ExpiresAt > now)
                .GroupBy(x => x.PatientId).Select(gr => new { gr.Key, Until = gr.Max(x => x.ExpiresAt) }).ToDictionaryAsync(x => x.Key, x => x.Until);
            return Results.Ok(patients.Select(p => new
            {
                patient = p.ToDto(false),
                lastVisit = appts.Where(a => a.PatientId == p.Id && a.Status == AppointmentStatus.Completed).Select(a => (DateTimeOffset?)a.StartsAt).Max(),
                nextAppointment = appts.Where(a => a.PatientId == p.Id && a.StartsAt > now && AppointmentRules.Active.Contains(a.Status)).Select(a => (DateTimeOffset?)a.StartsAt).Min(),
                emergencyAccessUntil = grants.TryGetValue(p.Id, out var until) ? (DateTimeOffset?)until : null,
            }));
        }).RequireRateLimiting("search");

        // Exact chart-number lookup, so a doctor without a care relationship can request emergency access.
        // Returns identity only (no clinical data) and is audited.
        g.MapGet("/patients/lookup", async (string? code, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var c = (code ?? "").Trim().ToUpperInvariant();
            if (!System.Text.RegularExpressions.Regex.IsMatch(c, @"^P-\d{4,9}$"))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["code"] = ["Enter the full chart number, for example P-1001."] });
            var p = await db.Patients.AsNoTracking().FirstOrDefaultAsync(x => x.Code == c);
            AuditLog.Add(db, http.User, "PatientLookup", "Patient", p?.Id);
            await db.SaveChangesAsync();
            if (p is null) return Results.NotFound();
            var hasAccess = await Clinical.CanAccessPatient(db, http.User, p.Id, time.UtcNow);
            return Results.Ok(new { id = p.Id, p.Code, p.FullName, hasAccess });
        }).RequireRateLimiting("search");

        // Break-glass: time-limited access with a recorded reason. Visible to the clinical lead in the audit log.
        g.MapPost("/patients/{id:guid}/emergency-access", async (Guid id, EmergencyAccessRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var reason = PublicEndpoints.Trim(body.Reason, 300);
            if (reason is null || reason.Length < 10)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["reason"] = ["Explain why you need this chart (at least 10 characters)."] });
            if (!await db.Patients.AnyAsync(p => p.Id == id)) return Results.NotFound();
            var now = time.UtcNow;
            var grant = new EmergencyAccessGrant { DoctorId = http.User.DoctorId(), PatientId = id, Reason = reason, GrantedAt = now, ExpiresAt = now.Add(Clinical.EmergencyAccessLifetime) };
            db.EmergencyAccess.Add(grant);
            AuditLog.Add(db, http.User, "EmergencyAccessGranted", "Patient", id, $"grant:{grant.Id}");
            await db.SaveChangesAsync();
            return Results.Ok(new { grant.Id, grant.ExpiresAt });
        });

        g.MapGet("/patients/{id:guid}/record", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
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
            var steps = await Clinical.StepDetails(db, visits);
            var notes = await Clinical.ApprovedNotes(db, visits);
            var identity = await db.PatientIdentityChanges.AsNoTracking().Where(c => c.PatientId == id).OrderBy(c => c.ChangedAt).ToListAsync();
            AuditLog.Add(db, http.User, "PatientRecordViewed", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                patient = p.ToDto(false),
                history = Clinical.HistoryDto(history.FirstOrDefault(), names),
                historyVersions = history.Count,
                alerts = ClinicalSafety.Evaluate(history.FirstOrDefault(), await ClinicalSafety.LoadCatalog(db), SafetyContext.None),
                visits = visits.Select(v => Clinical.VisitSummary(v, time, names, steps, notes.GetValueOrDefault(v.Id))),
                appointments = appts.Select(a => a.ToDto(time, false)),
                // The visit this doctor can start or go on with from the record: handed over today, or opened and not signed yet. Never another doctor's.
                current = appts.Where(a => a.Status == AppointmentStatus.WithDoctor && a.Doctor.UserId == myUserId)
                    .Select(a => (Appointment: a, Visit: visits.Find(v => v.AppointmentId == a.Id)))
                    .Where(x => x.Visit is not null || time.LocalDate(x.Appointment.StartsAt) == time.Today)
                    .Select(x => x.Appointment.ToDto(time, false, x.Visit)).FirstOrDefault(),
                identityCorrections = identity.Select(c => new { c.Field, c.OldValue, c.NewValue, c.Reason, c.ChangedAt, changedBy = names.GetValueOrDefault(c.ChangedBy) }),
            });
        });

        // The unified dental chart: signed chart events (for time comparison), the current replayed state,
        // and open planned work from visits and accepted treatment plans that has a tooth.
        g.MapGet("/patients/{id:guid}/chart", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            var p = await db.Patients.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (p is null) return Results.NotFound();
            var events = await Clinical.ChartEvents(db, time, id);
            var state = DentalChart.Replay(events.Select(e => e.ToEvent()));
            var steps = await Clinical.OpenPlannedSteps(db, id, Guid.Empty);
            var items = await PlanEndpoints.OpenItems(db, id, Guid.Empty);
            AuditLog.Add(db, http.User, "PatientChartViewed", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                dateOfBirth = p.DateOfBirth,
                events,
                teeth = state.Select(kv => new { tooth = kv.Key, conditions = kv.Value }),
                openWork = steps.Where(s => s.Tooth is not null).Select(s => new { tooth = s.Tooth!.Value, s.Procedure, condition = DentalChart.ConditionForProcedure(s.Procedure), source = "visit", title = "Planned in a visit" })
                    .Concat(items.Where(i => i.Tooth is not null).Select(i => new { tooth = i.Tooth!.Value, i.Procedure, condition = DentalChart.ConditionForProcedure(i.Procedure), source = "plan", title = i.PlanTitle })),
            });
        });

        g.MapGet("/patients/{id:guid}/perio", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            if (!await db.Patients.AnyAsync(p => p.Id == id)) return Results.NotFound();
            var exams = await Clinical.PerioExams(db, time, id);
            AuditLog.Add(db, http.User, "PatientPerioViewed", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(new { exams });
        });

        g.MapGet("/patients/{id:guid}/timeline", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            if (!await db.Patients.AnyAsync(p => p.Id == id)) return Results.NotFound();
            var (events, truncated) = await PatientTimeline.BuildAsync(db, id, http.User.SubjectId(), time);
            AuditLog.Add(db, http.User, "PatientTimelineViewed", "Patient", id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                events,
                truncated,
                counts = TimelineTypes.All.ToDictionary(t => t, t => events.Count(e => e.Type == t)),
            });
        });

        g.MapPut("/patients/{id:guid}/history", async (Guid id, HistoryRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            if (!await Clinical.CanAccessPatient(db, http.User, id, time.UtcNow)) return Results.Forbid();
            if (!Enum.TryParse<AllergyStatus>(body.AllergyStatus, out var status))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["allergyStatus"] = ["Choose Known, None or Unknown."] });
            var allergies = Clean(body.Allergies, 20, 60);
            if (status == AllergyStatus.Known && allergies.Length == 0)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["allergies"] = ["List at least one allergy, or choose None / Unknown."] });
            if (status != AllergyStatus.Known) allergies = [];
            if (CleanMedications(body.Medications, out var medications) is { } medErrors) return Results.ValidationProblem(medErrors);
            var entry = new MedicalHistoryEntry
            {
                PatientId = id, AllergyStatus = status, Allergies = allergies, Conditions = Clean(body.Conditions, 30, 120), Medications = medications,
                Notes = PublicEndpoints.Trim(body.Notes, 1000), RecordedBy = http.User.SubjectId(), RecordedAt = time.UtcNow,
            };
            // The doctor took the patient's online answers into account: they are marked as read in the same step.
            if (body.FromFormId is { } formId)
            {
                var form = await db.PatientForms.FirstOrDefaultAsync(f => f.Id == formId && f.PatientId == id && f.Kind == FormKind.Health && f.SubmittedAt != null);
                if (form is null) return Results.NotFound();
                if (form.ReviewedAt is not null) return Results.Problem("Another doctor has already reviewed these answers. Reload the record.", statusCode: 409, title: "Already reviewed");
                FormEndpoints.MarkReviewed(form, http.User.SubjectId(), time.UtcNow, FormEndpoints.Added);
            }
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
                // Done in a later signed visit ⇒ no longer outstanding.
                .Where(x => !db.TreatmentCompletions.Any(c => c.StepId == x.t.Id && db.Visits.Any(cv => cv.Id == c.VisitId && cv.Status == VisitStatus.Signed)))
                .Join(db.Patients, x => x.t.PatientId, p => p.Id, (x, p) => new
                {
                    stepId = x.t.Id, x.t.Procedure, x.t.Tooth, patientId = p.Id, patientName = p.FullName, patientCode = p.Code, plannedAt = x.SignedAt,
                    nextAppointment = db.Appointments.Where(a => a.PatientId == p.Id && a.StartsAt > now && a.Status == AppointmentStatus.Confirmed).Min(a => (DateTimeOffset?)a.StartsAt),
                })
                .OrderBy(x => x.plannedAt).ToListAsync();
            // Specialist care this doctor saw last: still running, waiting for work or a result, or due for review (Phase 7).
            var records = (await SpecialtyRecords.LastSeenByAsync(db, doctorId))
                .Where(r => r.Status == SpecialtyStatus.Active || r.Awaiting.Count > 0 || r.Review is not null).ToList();
            var ids = records.Select(r => r.Case.PatientId).Distinct().ToList();
            var people = await db.Patients.AsNoTracking().Where(p => ids.Contains(p.Id)).Select(p => new
            {
                p.Id, p.FullName, p.Code,
                next = db.Appointments.Where(a => a.PatientId == p.Id && a.StartsAt > now && a.Status == AppointmentStatus.Confirmed).Min(a => (DateTimeOffset?)a.StartsAt),
            }).ToDictionaryAsync(p => p.Id);
            return Results.Ok(new
            {
                drafts, plannedTreatments = planned,
                specialties = records.Select(r => new { record = SpecialtyRecords.Dto(r, time), patientId = r.Case.PatientId, patientName = people[r.Case.PatientId].FullName, patientCode = people[r.Case.PatientId].Code, nextAppointment = people[r.Case.PatientId].next }),
            });
        });

        return app;
    }

    private static object Availability(DoctorProfile d, int needMoving = 0) => new
    {
        workDays = d.WorkDays,
        workStart = d.WorkStart.ToString("HH:mm"),
        workEnd = d.WorkEnd.ToString("HH:mm"),
        breakStart = d.BreakStart?.ToString("HH:mm"),
        breakEnd = d.BreakEnd?.ToString("HH:mm"),
        room = d.Room,
        needMoving,
    };

    /// <summary>Validates the current-medication list of a history update (names required; at most 30 items).</summary>
    public static Dictionary<string, string[]>? CleanMedications(MedicationInput[]? input, out List<MedicationEntry> result)
    {
        result = [];
        foreach (var m in input ?? [])
        {
            var name = PublicEndpoints.Trim(m.Name, 80);
            if (name is null || name.Length < 2) return new() { ["medications"] = ["Each medicine needs a name (2–80 characters)."] };
            if (result.Any(x => string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase))) continue;
            result.Add(new MedicationEntry(name, PublicEndpoints.Trim(m.Dose, 40), PublicEndpoints.Trim(m.Frequency, 60)));
        }
        return result.Count > 30 ? new() { ["medications"] = ["List at most 30 current medicines."] } : null;
    }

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
            await using var tx = await db.Database.BeginTransactionAsync();
            await AppointmentEndpoints.LockRow(db, body.AppointmentId); // Reception may be taking the patient back to the waiting room
            var a = await db.Appointments.FirstOrDefaultAsync(x => x.Id == body.AppointmentId);
            if (a is null || a.DoctorId != http.User.DoctorId()) return Results.NotFound();
            var existing = await db.Visits.FirstOrDefaultAsync(v => v.AppointmentId == a.Id);
            if (existing is not null) return Results.Ok(new { visitId = existing.Id });
            if (a.Status != AppointmentStatus.WithDoctor || a.PatientId is null)
                return Results.Problem("Reception sends the patient to you after check-in; the visit opens then.", statusCode: 409, title: "Patient not ready");
            // One clock reading: "untouched" (back to the waiting room) means UpdatedAt == OpenedAt.
            var opened = time.UtcNow;
            var v = new Visit { AppointmentId = a.Id, PatientId = a.PatientId.Value, DoctorId = a.DoctorId, OpenedAt = opened, UpdatedAt = opened };
            db.Visits.Add(v);
            AuditLog.Add(db, http.User, "VisitOpened", "Visit", v.Id);
            await db.SaveChangesAsync(); // a second click waits for the row lock above and then finds this visit
            await tx.CommitAsync();
            return Results.Ok(new { visitId = v.Id });
        });

        g.MapGet("/{id:guid}", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var v = await Clinical.VisitForView(db, id);
            if (v is null) return Results.NotFound();
            // Drafts are private to their author; signed visits to any authorized doctor.
            var isAuthor = v.Doctor.UserId == http.User.SubjectId();
            if (!(isAuthor || (v.Status == VisitStatus.Signed && await Clinical.CanAccessPatient(db, http.User, v.PatientId, time.UtcNow)))) return Results.Forbid();
            var history = await Clinical.HistoryForVisit(db, v);
            var current = await Clinical.CurrentHistory(db, v.PatientId);
            var names = await Clinical.StaffNames(db);
            var previous = await Clinical.EarlierEncounters(db, v.PatientId, v.Id);
            // Planned work from earlier signed visits that can be marked done in this (draft) visit.
            var open = isAuthor && v.Status == VisitStatus.Draft ? await Clinical.OpenPlannedSteps(db, v.PatientId, v.Id) : [];
            var steps = await Clinical.StepDetails(db, [v]);
            var note = (await Clinical.ApprovedNotes(db, [v])).GetValueOrDefault(v.Id);
            AuditLog.Add(db, http.User, "VisitViewed", "Visit", v.Id);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                id = v.Id,
                status = v.Status.ToString(),
                version = v.Version,
                isAuthor,
                canAmend = v.Status == VisitStatus.Signed && (isAuthor || Clinical.IsClinicalLead(http.User)),
                openPlannedSteps = open.Select(s => new { s.Id, s.Procedure, s.Tooth, s.PlannedAt, plannedBy = names.GetValueOrDefault(s.PlannedByUserId) }),
                openPlanItems = isAuthor && v.Status == VisitStatus.Draft ? await PlanEndpoints.OpenItems(db, v.PatientId, v.Id) : [],
                completedSteps = Clinical.CompletionDtos(v, steps),
                assistantNote = note,
                alerts = ClinicalSafety.Evaluate(history, await ClinicalSafety.LoadCatalog(db), await ClinicalSafety.ContextFor(db, v)),
                safetyAcknowledgements = v.SafetyAcknowledgements,
                updatedAt = v.UpdatedAt,
                signedAt = v.SignedAt,
                signedBy = v.SignedBy is { } sb ? names.GetValueOrDefault(sb) : null,
                appointment = v.Appointment.ToDto(time, false, v),
                patient = v.Patient.ToDto(false),
                history = Clinical.HistoryDto(history, names),
                // A signed visit shows the history it was signed with; say so when the patient's history has changed since.
                historyChangedSinceSigning = v.Status == VisitStatus.Signed && current is not null && current.Id != history?.Id,
                encounters = previous.Select(p => new { date = time.Date(p.At), title = p.Category ?? "Visit", doctor = p.Doctor }),
                // Signed history before this visit (a signed visit shows the chart as it was when signed).
                chartEvents = await Clinical.ChartEvents(db, time, v.PatientId, v.Id, v.Status == VisitStatus.Signed ? v.SignedAt : null),
                // The latest signed periodontal chart before this visit, for comparison while charting.
                previousPerio = (await Clinical.PerioExams(db, time, v.PatientId, v.Id, v.Status == VisitStatus.Signed ? v.SignedAt : null, take: 1)).FirstOrDefault(),
                draft = Clinical.DraftDto(v),
                // Beside the draft, not in it: printed visit summaries are verified against the draft's exact content.
                specialty = SpecialtyRecords.VisitEntries(v),
                // Records from signed visits that this (draft) visit can continue.
                specialtyRecords = isAuthor && v.Status == VisitStatus.Draft ? (await SpecialtyRecords.LoadAsync(db, v.PatientId, v.Id)).Select(r => SpecialtyRecords.Dto(r, time)) : [],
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
            // Steps that carry out an accepted treatment-plan item take the item's procedure and tooth.
            var linked = (body.Draft.Plan ?? []).Where(p => p.PlanItemId is not null).ToList();
            if (linked.Count > 0)
            {
                var openItems = (await PlanEndpoints.OpenItems(db, v.PatientId, v.Id)).ToDictionary(i => i.Id);
                if (linked.Select(p => p.PlanItemId).Distinct().Count() != linked.Count || linked.Any(p => p.Status != "Completed" || !openItems.ContainsKey(p.PlanItemId!.Value)))
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["plan"] = ["Only open items of this patient's accepted treatment plans can be marked done, once each."] });
                body = body with { Draft = body.Draft with { Plan = body.Draft.Plan!.Select(p => p.PlanItemId is { } pid ? p with { Procedure = openItems[pid].Procedure, Tooth = openItems[pid].Tooth } : p).ToArray() } };
            }
            HashSet<Guid>? completed = null;
            if (body.Draft.CompletedSteps is { } requested)
            {
                completed = requested.ToHashSet();
                var open = (await Clinical.OpenPlannedSteps(db, v.PatientId, v.Id)).Select(s => s.Id).ToHashSet();
                if (completed.Count > 50 || !completed.IsSubsetOf(open))
                    return Results.ValidationProblem(new Dictionary<string, string[]> { ["completedSteps"] = ["Only steps planned in this patient's earlier signed visits, and not completed elsewhere, can be marked done."] });
            }

            if (body.Draft.Specialty is { } specialty && await SpecialtyRecords.ApplyAsync(db, v, specialty, http.User.SubjectId(), time.UtcNow) is { } problems)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["specialty"] = problems });

            db.Entry(v).Property(x => x.Version).OriginalValue = body.Version;
            Clinical.ApplyDraft(db, v, body.Draft, http.User.SubjectId(), time.UtcNow);
            if (completed is not null) Clinical.ApplyCompletions(db, v, completed, http.User.SubjectId(), time.UtcNow);
            AuditLog.Add(db, http.User, "VisitDraftSaved", "Visit", v.Id);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException)
            {
                return Results.Problem("This visit was saved from another window. Reload to see the latest version.", statusCode: 409, title: "Changed elsewhere");
            }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation, ConstraintName: "PK_SpecialtyCases" or "IX_SpecialtyEntries_CaseId_VisitId" })
            {
                return Results.Problem("This visit was saved from another window. Reload to see the latest version.", statusCode: 409, title: "Changed elsewhere");
            }
            catch (DbUpdateException ex) when (Clinical.IsDuplicateCompletion(ex))
            {
                return Results.Problem("One of these planned steps was just marked done in another visit. Reload to see the current plan.", statusCode: 409, title: "Already completed");
            }
            catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation } pg && pg.ConstraintName == "IX_TreatmentSteps_PlanItemId")
            {
                return Results.Problem("A treatment-plan item was just marked done in another visit. Reload to see the current plan.", statusCode: 409, title: "Already completed");
            }
            return Results.Ok(new { version = v.Version, updatedAt = v.UpdatedAt, alerts = await ClinicalSafety.ForVisit(db, v) });
        });

        // Current safety alerts for a visit (e.g. after the medical history changed). Same visibility as the visit.
        g.MapGet("/{id:guid}/alerts", async (Guid id, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var v = await Clinical.FullVisits(db).AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (v is null) return Results.NotFound();
            var isAuthor = v.Doctor.UserId == http.User.SubjectId();
            if (!(isAuthor || (v.Status == VisitStatus.Signed && await Clinical.CanAccessPatient(db, http.User, v.PatientId, time.UtcNow)))) return Results.Forbid();
            return Results.Ok(await ClinicalSafety.ForVisit(db, v));
        });

        // Sign: all-or-nothing. Visit becomes immutable and the appointment completes in the same transaction.
        g.MapPost("/{id:guid}/sign", async (Guid id, SignRequest body, HttpContext http, ClinicDbContext db, ClinicTime time) =>
        {
            var v = await Clinical.FullVisits(db).Include(x => x.Appointment).FirstOrDefaultAsync(x => x.Id == id);
            if (v is null) return Results.NotFound();
            if (v.Doctor.UserId != http.User.SubjectId()) return Results.Forbid();
            if (v.Status == VisitStatus.Signed) return Results.Problem("This visit is already signed.", statusCode: 409, title: "Visit is signed");
            if (body.NextVisitDays is < 1 or > 365) return Results.ValidationProblem(new Dictionary<string, string[]> { ["nextVisitDays"] = ["Choose a next visit within one year."] });
            var blockers = new List<string>();
            if (v.HistoryReviewedAt is null) blockers.Add("Confirm the medical history review.");
            if (v.Complaints.Length == 0) blockers.Add("Select at least one chief complaint.");
            if (string.IsNullOrWhiteSpace(v.Category)) blockers.Add("Select a clinical assessment.");
            blockers.AddRange(SpecialtyRecords.Missing(v));
            if (!body.Confirmed) blockers.Add("Confirm the entries belong to this patient.");
            if (blockers.Count > 0) return Results.Json(new { title = "Cannot sign yet", blockers }, statusCode: 422);

            // High-level safety alerts must each be acknowledged with a reason; the reasons are frozen with the visit.
            var now = time.UtcNow;
            var high = (await ClinicalSafety.ForVisit(db, v)).Where(a => a.RequiresAcknowledgement).ToList();
            var given = (body.Acknowledgements ?? []).Where(a => a.Code is not null)
                .GroupBy(a => a.Code!).ToDictionary(g => g.Key, g => PublicEndpoints.Trim(g.First().Reason, 300));
            var missing = high.Where(a => given.GetValueOrDefault(a.Code) is not { Length: >= 5 }).ToList();
            if (missing.Count > 0)
                return Results.Json(new
                {
                    title = "Safety acknowledgement required",
                    blockers = missing.Select(a => $"Acknowledge \"{a.Title}\" with a reason (at least 5 characters)."),
                    requiredAcknowledgements = missing,
                }, statusCode: 422);
            // A linked plan item must still belong to an accepted plan (it may have been revised since the draft was saved).
            var planItemIds = v.TreatmentSteps.Where(t => t.PlanItemId is not null).Select(t => t.PlanItemId!.Value).ToList();
            if (planItemIds.Count > 0)
            {
                var stillOpen = (await PlanEndpoints.OpenItems(db, v.PatientId, v.Id)).Select(i => i.Id).ToHashSet();
                if (!planItemIds.All(stillOpen.Contains))
                    return Results.Problem("A treatment plan linked to this visit was revised, replaced or its consent withdrawn. Open the Treatment step, remove or update the linked items and sign again.", statusCode: 409, title: "Treatment plan changed");
            }
            v.SafetyAcknowledgements = high.Select(a => new SafetyAcknowledgement(a.Code, a.Title, given[a.Code]!, now)).ToList();
            foreach (var a in high) AuditLog.Add(db, http.User, "SafetyAlertOverridden", "Visit", v.Id, a.Code);

            db.Entry(v).Property(x => x.Version).OriginalValue = body.Version;
            v.Status = VisitStatus.Signed;
            v.SignedAt = now;
            v.SignedBy = http.User.SubjectId();
            v.UpdatedAt = now;
            foreach (var rx in v.Prescriptions)
            {
                rx.SignedAt = now;
                rx.PublishedAt = rx.SharedWithPatient ? now : null;
            }
            v.Appointment.NextVisitDays = body.NextVisitDays;
            if (v.Appointment.Status == AppointmentStatus.WithDoctor)
                AppointmentTransitions.Apply(db, v.Appointment, AppointmentStatus.Completed, http.User, now, "Visit signed");
            AuditLog.Add(db, http.User, "VisitSigned", "Visit", v.Id);
            foreach (var e in v.SpecialtyEntries) AuditLog.Add(db, http.User, "SpecialtyRecordSigned", "SpecialtyCase", e.CaseId, $"{e.Case.Specialty}:{e.Status}");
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
            // Only the signing author, or the clinical lead with access to the chart, may amend.
            var isAuthor = v.SignedBy == http.User.SubjectId();
            if (!(isAuthor || (Clinical.IsClinicalLead(http.User) && await Clinical.CanAccessPatient(db, http.User, v.PatientId, time.UtcNow))))
                return Results.Problem("Only the doctor who signed this visit, or the clinical lead, can amend it.", statusCode: 403, title: "Not allowed");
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
            .Include(v => v.ToothFindings).Include(v => v.TreatmentSteps).Include(v => v.Prescriptions).Include(v => v.Referrals).Include(v => v.Amendments).Include(v => v.Completions)
            .Include(v => v.SpecialtyEntries).ThenInclude(e => e.Case)
            .AsSplitQuery();

    /// <summary>A visit with everything the visit screen shows (shared with <see cref="Services.QueryWarmup"/>, so the query is compiled at startup).</summary>
    public static Task<Visit?> VisitForView(ClinicDbContext db, Guid id) =>
        FullVisits(db).Include(x => x.Appointment).ThenInclude(a => a.Doctor).ThenInclude(d => d.User)
            .Include(x => x.Appointment).ThenInclude(a => a.Service).Include(x => x.Appointment).ThenInclude(a => a.Patient)
            .AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);

    public static Task<List<Appointment>> QueueAppointments(ClinicDbContext db, Guid doctorId, DateTimeOffset start, DateTimeOffset end) =>
        db.Appointments.AsNoTracking().Include(a => a.Doctor).ThenInclude(x => x.User).Include(a => a.Service).Include(a => a.Patient)
.Include(a => a.Chair)
            .Where(a => a.DoctorId == doctorId && a.StartsAt >= start && a.StartsAt < end && a.PatientId != null)
            .OrderBy(a => a.StartsAt).ToListAsync();

    public static Task<MedicalHistoryEntry?> CurrentHistory(ClinicDbContext db, Guid patientId) =>
        db.MedicalHistory.AsNoTracking().Where(h => h.PatientId == patientId).OrderByDescending(h => h.RecordedAt).ThenByDescending(h => h.Id).FirstOrDefaultAsync();

    public sealed record Encounter(DateTimeOffset At, string? Category, string Doctor);

    /// <summary>The patient's ten latest signed visits before this one: date, category and doctor only.</summary>
    public static async Task<List<Encounter>> EarlierEncounters(ClinicDbContext db, Guid patientId, Guid excludeVisitId) =>
        (await db.Visits.AsNoTracking().Where(x => x.PatientId == patientId && x.Id != excludeVisitId && x.Status == VisitStatus.Signed)
            .OrderByDescending(x => x.SignedAt).Take(10)
            .Select(x => new { x.SignedAt, x.OpenedAt, x.Category, Doctor = x.Doctor.User.FullName }).ToListAsync())
        .Select(x => new Encounter(x.SignedAt ?? x.OpenedAt, x.Category, x.Doctor)).ToList();


    public const int UpcomingAccessDays = 7;
    public static readonly TimeSpan EmergencyAccessLifetime = TimeSpan.FromHours(4);

    /// <summary>
    /// Least-privilege clinical access. A doctor may open a chart only when there is a care relationship:
    /// <list type="bullet">
    /// <item>they have a visit with the patient (treating doctor, past or present);</item>
    /// <item>the patient was seen by them (appointment checked in, with the doctor, or completed);</item>
    /// <item>a confirmed appointment with them starts within the next <see cref="UpcomingAccessDays"/> days (preparation), or earlier today;</item>
    /// <item>an unexpired, audited emergency-access grant with a stated reason.</item>
    /// </list>
    /// A booking that was cancelled or missed, or one far in the future, does not open the chart.
    /// </summary>
    public static IQueryable<Patient> AccessiblePatients(ClinicDbContext db, Guid doctorId, DateTimeOffset now)
    {
        var horizon = now.AddDays(UpcomingAccessDays);
        var sameDay = now.AddHours(-12);
        return db.Patients.Where(p =>
            db.Visits.Any(v => v.PatientId == p.Id && v.DoctorId == doctorId)
            || db.Appointments.Any(a => a.PatientId == p.Id && a.DoctorId == doctorId
                && (a.Status == AppointmentStatus.CheckedIn || a.Status == AppointmentStatus.WithDoctor || a.Status == AppointmentStatus.Completed
                    || (a.Status == AppointmentStatus.Confirmed && a.StartsAt <= horizon && a.StartsAt >= sameDay)))
            || db.EmergencyAccess.Any(g => g.PatientId == p.Id && g.DoctorId == doctorId && g.ExpiresAt > now));
    }

    public static Task<bool> CanAccessPatient(ClinicDbContext db, ClaimsPrincipal user, Guid patientId, DateTimeOffset now) =>
        AccessiblePatients(db, user.DoctorId(), now).AnyAsync(p => p.Id == patientId);

    /// <summary>The clinical lead is the doctor who holds the staff-management permission.</summary>
    public static bool IsClinicalLead(ClaimsPrincipal user) => user.IsDoctor() && user.HasClaim(ClinicClaims.CanProvision, "true");

    public sealed record OpenStep(Guid Id, string Procedure, int? Tooth, DateTimeOffset? PlannedAt, Guid PlannedByUserId, Guid PlannedInVisit);

    /// <summary>Planned steps from this patient's signed visits that no other visit has completed yet.</summary>
    public static async Task<List<OpenStep>> OpenPlannedSteps(ClinicDbContext db, Guid patientId, Guid currentVisitId)
    {
        var rows = await db.TreatmentSteps.AsNoTracking()
            .Where(t => t.PatientId == patientId && t.Status == TreatmentStatus.Planned && t.VisitId != currentVisitId
                && !db.TreatmentCompletions.Any(c => c.StepId == t.Id && c.VisitId != currentVisitId))
            .Join(db.Visits.Where(v => v.Status == VisitStatus.Signed), t => t.VisitId, v => v.Id,
                (t, v) => new { t.Id, t.Procedure, t.Tooth, v.SignedAt, v.DoctorId, VisitId = v.Id, t.CreatedAt })
            .Join(db.Doctors, x => x.DoctorId, d => d.Id, (x, d) => new { x.Id, x.Procedure, x.Tooth, x.SignedAt, d.UserId, x.VisitId, x.CreatedAt })
            .ToListAsync();
        return rows.OrderBy(r => r.SignedAt).ThenBy(r => r.CreatedAt)
            .Select(r => new OpenStep(r.Id, r.Procedure, r.Tooth, r.SignedAt, r.UserId, r.VisitId)).ToList();
    }

    /// <summary>Procedure details for completions shown in summaries.</summary>
    public static async Task<Dictionary<Guid, (string Procedure, int? Tooth)>> StepDetails(ClinicDbContext db, IEnumerable<Visit> visits)
    {
        var ids = visits.SelectMany(v => v.Completions).Select(c => c.StepId).Distinct().ToList();
        if (ids.Count == 0) return [];
        return await db.TreatmentSteps.AsNoTracking().Where(t => ids.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => (t.Procedure, t.Tooth));
    }

    public static bool IsDuplicateCompletion(DbUpdateException ex) =>
        ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation } pg && pg.ConstraintName == "IX_TreatmentCompletions_StepId";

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
        medications = h?.Medications ?? [],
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
        toothFindings = v.ToothFindings.OrderBy(f => f.CreatedAt).Select(ChartEntryDto),
        plan = v.TreatmentSteps.OrderBy(t => t.CreatedAt).Select(t => new { t.Procedure, tooth = t.Tooth?.ToString() ?? "", status = t.Status.ToString(), shared = t.SharedWithPatient, planItemId = t.PlanItemId }),
        prescriptions = v.Prescriptions.OrderBy(p => p.CreatedAt).Select(p => new { p.Medication, p.Instructions, shared = p.SharedWithPatient }),
        referrals = v.Referrals.OrderBy(r => r.CreatedAt).Select(r => new { r.Destination, reason = r.Reason ?? "", shared = r.SharedWithPatient }),
        completedSteps = v.Completions.Select(c => c.StepId),
        examination = v.Examination,
        perio = v.Perio,
    };

    public static object VisitSummary(Visit v, ClinicTime time, Dictionary<Guid, string> names,
        Dictionary<Guid, (string Procedure, int? Tooth)>? steps = null, object? assistantNote = null) => new
    {
        id = v.Id,
        appointmentId = v.AppointmentId,
        status = v.Status.ToString(),
        date = time.Date(v.SignedAt ?? v.OpenedAt),
        doctorName = v.Doctor.User.FullName,
        signedAt = v.SignedAt,
        signedBy = v.SignedBy is { } sb ? names.GetValueOrDefault(sb) : null,
        draft = DraftDto(v),
        specialty = SpecialtyRecords.VisitEntries(v),
        completedSteps = CompletionDtos(v, steps ?? []),
        assistantNote,
        amendments = v.Amendments.OrderBy(a => a.CreatedAt).Select(a => new { a.Id, author = names.GetValueOrDefault(a.AuthorId), a.CreatedAt, a.Reason, a.Text }),
    };

    public static IEnumerable<object> CompletionDtos(Visit v, Dictionary<Guid, (string Procedure, int? Tooth)> steps) =>
        v.Completions.OrderBy(c => c.CompletedAt).Select(c => (object)new
        {
            c.StepId,
            procedure = steps.TryGetValue(c.StepId, out var s) ? s.Procedure : "",
            tooth = steps.TryGetValue(c.StepId, out var s2) ? s2.Tooth : null,
            c.CompletedAt,
        });

    /// <summary>
    /// The doctor-approved AI note of each visit, labelled as such. Shown with the record; for a signed visit it is frozen
    /// (the database rejects changes). Unapproved or discarded suggestions never appear in the record.
    /// </summary>
    public static async Task<Dictionary<Guid, object>> ApprovedNotes(ClinicDbContext db, IEnumerable<Visit> visits)
    {
        var ids = visits.Select(v => v.Id).ToList();
        var notes = await db.AssistantNotes.AsNoTracking().Where(n => ids.Contains(n.VisitId) && n.Status == AssistantNoteStatus.Approved)
            .OrderByDescending(n => n.ApprovedAt).ToListAsync();
        var names = notes.Count > 0 ? await StaffNames(db) : [];
        return notes.GroupBy(n => n.VisitId).ToDictionary(g => g.Key, g =>
        {
            var n = g.First();
            return (object)new
            {
                n.Id, label = "AI-assisted note, reviewed and approved by the doctor", n.Model, n.Summary, n.Subjective, n.PatientReported, n.Objective, n.Assessment, n.Plan,
                n.EditedByDoctor, n.ApprovedAt, approvedBy = n.ApprovedBy is { } a ? names.GetValueOrDefault(a) : null,
            };
        });
    }

    /// <summary>Makes the visit's completions match <paramref name="stepIds"/> (already validated as open steps).</summary>
    public static void ApplyCompletions(ClinicDbContext db, Visit v, HashSet<Guid> stepIds, Guid doctorUserId, DateTimeOffset now)
    {
        foreach (var c in v.Completions.Where(c => !stepIds.Contains(c.StepId)).ToList()) db.TreatmentCompletions.Remove(c);
        var existing = v.Completions.Select(c => c.StepId).ToHashSet();
        foreach (var id in stepIds.Where(id => !existing.Contains(id)))
            db.TreatmentCompletions.Add(new TreatmentStepCompletion { StepId = id, VisitId = v.Id, PatientId = v.PatientId, CompletedBy = doctorUserId, CompletedAt = now });
    }

    public static Dictionary<string, string[]>? ValidateDraft(DraftInput d)
    {
        var e = new Dictionary<string, string[]>();
        if ((d.Complaints?.Length ?? 0) > 20 || (d.Findings?.Length ?? 0) > 20) e["complaints"] = ["Too many selections."];
        if ((d.Notes?.Length ?? 0) > 800) e["notes"] = ["Notes are limited to 800 characters."];
        if (d.Severity is { Length: > 0 } s && s is not ("Mild" or "Moderate" or "Severe" or "Uncertain")) e["severity"] = ["Choose Mild, Moderate, Severe or Uncertain."];
        if (d.Tooth is { } t && !Fdi.IsValid(t)) e["tooth"] = ["Use an FDI tooth number (permanent 11–48 or primary 51–85)."];
        if ((d.ToothFindings?.Length ?? 0) > 96) e["toothFindings"] = ["Too many chart entries in one visit."];
        foreach (var f in d.ToothFindings ?? [])
        {
            // Older clients send only a free-text finding: it is kept as an "other" finding.
            var error = DentalChart.Validate(f.Tooth, f.Condition ?? "other", f.Surfaces, f.Status, f.Material, f.OtherText);
            if ((f.Note?.Length ?? 0) > 300) error = "Chart notes are limited to 300 characters.";
            if (error is not null) { e["toothFindings"] = [$"Tooth {f.Tooth}: {error}"]; break; }
        }
        foreach (var p in d.Plan ?? [])
            if (string.IsNullOrWhiteSpace(p.Procedure) || (p.Tooth is { } pt && !Fdi.IsValid(pt)) || p.Status is not (null or "Planned" or "Completed")) { e["plan"] = ["Each step needs a procedure and a valid tooth."]; break; }
        foreach (var rx in d.Prescriptions ?? [])
            if (string.IsNullOrWhiteSpace(rx.Medication) || string.IsNullOrWhiteSpace(rx.Instructions) || rx.Medication.Length > 200 || rx.Instructions.Length > 400) { e["prescriptions"] = ["Each prescription needs a medication and instructions."]; break; }
        foreach (var r in d.Referrals ?? [])
            if (string.IsNullOrWhiteSpace(r.Destination) || r.Destination.Length > 100) { e["referrals"] = ["Each referral needs a destination."]; break; }
        if (d.Examination is { } x) ValidateExamination(x, e);
        if (d.Perio is { } pc && Perio.Validate(pc.ToChart()) is { Count: > 0 } pe) e["perio"] = [.. pe];
        return e.Count > 0 ? e : null;
    }

    static bool OneOf(string? value, string[] allowed) => string.IsNullOrEmpty(value) || allowed.Contains(value);

    /// <summary>Checks the structured examination against its fixed vocabularies and plausible ranges.</summary>
    public static void ValidateExamination(ExaminationInput x, Dictionary<string, string[]> e)
    {
        if (x.BpSystolic is < 60 or > 260 || x.BpDiastolic is < 30 or > 160) e["examination.bp"] = ["Blood pressure must be between 60–260 / 30–160 mmHg."];
        else if (x.BpSystolic is { } s && x.BpDiastolic is { } dia && dia >= s) e["examination.bp"] = ["Diastolic pressure must be lower than systolic."];
        else if ((x.BpSystolic is null) != (x.BpDiastolic is null)) e["examination.bp"] = ["Enter both systolic and diastolic pressure."];
        if (x.Pulse is < 30 or > 220) e["examination.pulse"] = ["Pulse must be between 30 and 220 per minute."];
        if (x.MaxOpeningMm is < 0 or > 80) e["examination.maxOpeningMm"] = ["Mouth opening must be between 0 and 80 mm."];
        if (!OneOf(x.FacialSymmetry, ExamOptions.FacialSymmetry) || !OneOf(x.Tmj, ExamOptions.Tmj) || !OneOf(x.LymphNodes, ExamOptions.LymphNodes) || !OneOf(x.OralHygiene, ExamOptions.OralHygiene))
            e["examination"] = ["Choose a listed option for each examination item."];
        if ((x.ExtraOralNote?.Length ?? 0) > 300) e["examination.extraOralNote"] = ["The extra-oral note is limited to 300 characters."];
        foreach (var t in x.SoftTissue ?? [])
            if (!ExamOptions.SoftTissueSites.Contains(t.Site) || !ExamOptions.SoftTissueStatus.Contains(t.Status) || (t.Note?.Length ?? 0) > 200)
            { e["examination.softTissue"] = ["Each soft-tissue entry needs a listed site, Normal or Abnormal, and a note of at most 200 characters."]; break; }
        if (x.SoftTissue?.Where(t => t.Status == "Abnormal").Any(t => string.IsNullOrWhiteSpace(t.Note)) == true)
            e["examination.softTissue"] = ["Describe each abnormal soft-tissue finding."];
        if (x.Bpe is { } bpe && (bpe.Length is not (0 or 6) || bpe.Any(c => !OneOf(c, ExamOptions.Bpe))))
            e["examination.bpe"] = ["BPE needs six sextant codes (0–4, optional * for furcation, X for no teeth)."];
    }

    public static VisitExamination CleanExamination(ExaminationInput x) => new()
    {
        BpSystolic = x.BpSystolic, BpDiastolic = x.BpDiastolic, Pulse = x.Pulse, MaxOpeningMm = x.MaxOpeningMm,
        FacialSymmetry = NullIfEmpty(x.FacialSymmetry), Tmj = NullIfEmpty(x.Tmj), LymphNodes = NullIfEmpty(x.LymphNodes), OralHygiene = NullIfEmpty(x.OralHygiene),
        ExtraOralNote = PublicEndpoints.Trim(x.ExtraOralNote, 300),
        // One entry per site, in the fixed site order.
        SoftTissue = ExamOptions.SoftTissueSites.Select(site => (x.SoftTissue ?? []).LastOrDefault(t => t.Site == site)).Where(t => t is not null)
            .Select(t => new SoftTissueFinding(t!.Site!, t.Status!, PublicEndpoints.Trim(t.Note, 200))).ToList(),
        Bpe = x.Bpe is { Length: 6 } b && b.Any(c => !string.IsNullOrEmpty(c)) ? b.Select(c => c ?? "").ToArray() : [],
    };

    static string? NullIfEmpty(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>
    /// The medical-history version that applies to a visit: for a signed visit, the version in effect when it was signed
    /// (what the doctor reviewed); for a draft, the current one.
    /// </summary>
    public static Task<MedicalHistoryEntry?> HistoryForVisit(ClinicDbContext db, Visit v)
    {
        var q = db.MedicalHistory.AsNoTracking().Where(h => h.PatientId == v.PatientId);
        if (v.Status == VisitStatus.Signed && v.SignedAt is { } signedAt) q = q.Where(h => h.RecordedAt <= signedAt);
        return q.OrderByDescending(h => h.RecordedAt).ThenByDescending(h => h.Id).FirstOrDefaultAsync();
    }

    /// <summary>A validated chart input as an entity (visit, patient, author and order are set by the caller).</summary>
    public static ToothFinding ToChartEntry(ToothFindingInput f)
    {
        var code = f.Condition ?? "other";
        var surfaces = DentalChart.NormalizeSurfaces(f.Surfaces) ?? "";
        var status = f.Status ?? DentalChart.Existing;
        var material = string.IsNullOrWhiteSpace(f.Material) ? null : f.Material;
        var detail = f.OtherText;
        return new ToothFinding
        {
            Tooth = f.Tooth, Condition = code, Surfaces = surfaces, Status = status, Material = material, Detail = detail,
            Finding = DentalChart.Describe(f.Tooth, code, surfaces, status, material, detail),
            Note = PublicEndpoints.Trim(f.Note, 300),
        };
    }

    /// <summary>The same condition on the same tooth, surfaces and status is recorded once (the last one wins).</summary>
    public static IEnumerable<ToothFindingInput> DedupeChart(ToothFindingInput[]? entries) =>
        (entries ?? []).GroupBy(f => (f.Tooth, f.Condition ?? "other", DentalChart.NormalizeSurfaces(f.Surfaces), f.Status ?? DentalChart.Existing, f.OtherText))
            .Select(g => g.Last());

    public static object ChartEntryDto(ToothFinding f) => new
    {
        f.Tooth, f.Finding, note = f.Note ?? "", condition = f.Condition, surfaces = f.Surfaces, status = f.Status, material = f.Material, detail = f.Detail,
    };

    /// <summary>One chart entry of a signed visit, in the order used by <see cref="DentalChart.Replay"/>.</summary>
    public sealed record PerioExamRow(Guid VisitId, string Date, string DoctorName, PerioChart Chart, PerioSummary Summary);

    public sealed record ChartEventRow(int Tooth, string Condition, string Surfaces, string Status, string? Material, string Label, string? Note, string? Detail, string Date, Guid VisitId, string Doctor)
    {
        public DentalChart.Event ToEvent() => new(Tooth, Condition, Surfaces, Status, Material, Label, DateOnly.Parse(Date), VisitId);
    }

    /// <summary>Chart events of signed visits in signing order (the input of <see cref="DentalChart.Replay"/>).</summary>
    /// <summary>Periodontal charts of a patient's signed visits, newest first (optionally only those signed before a time, excluding one visit).</summary>
    public static async Task<List<PerioExamRow>> PerioExams(ClinicDbContext db, ClinicTime time, Guid patientId, Guid? excludeVisitId = null, DateTimeOffset? signedBefore = null, int? take = null)
    {
        var q = db.Visits.AsNoTracking()
            .Where(v => v.PatientId == patientId && v.Status == VisitStatus.Signed && v.Perio != null && v.Id != excludeVisitId && (signedBefore == null || v.SignedAt < signedBefore))
            .OrderByDescending(v => v.SignedAt)
            .Select(v => new { v.Id, v.SignedAt, v.Perio, doctor = v.Doctor.User.FullName });
        var rows = take is { } n ? await q.Take(n).ToListAsync() : await q.ToListAsync();
        return rows.Select(r => new PerioExamRow(r.Id, time.Date(r.SignedAt!.Value), r.doctor, r.Perio!, Perio.Summarize(r.Perio))).ToList();
    }

    public static async Task<List<ChartEventRow>> ChartEvents(ClinicDbContext db, ClinicTime time, Guid patientId, Guid? excludeVisitId = null, DateTimeOffset? signedBefore = null)
    {
        var rows = await db.ToothFindings.AsNoTracking()
            .Join(db.Visits.Where(v => v.PatientId == patientId && v.Status == VisitStatus.Signed && v.Id != excludeVisitId && (signedBefore == null || v.SignedAt < signedBefore)), f => f.VisitId, v => v.Id,
                (f, v) => new { f, v.SignedAt, doctor = v.Doctor.User.FullName })
            .OrderBy(x => x.SignedAt).ThenBy(x => x.f.CreatedAt).ToListAsync();
        return rows.Select(x => new ChartEventRow(x.f.Tooth, x.f.Condition, x.f.Surfaces, x.f.Status, x.f.Material, x.f.Finding, x.f.Note, x.f.Detail,
            time.Date(x.SignedAt!.Value), x.f.VisitId, x.doctor)).ToList();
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
        if (d.Examination is { } exam) v.Examination = CleanExamination(exam);
        if (d.Perio is { } perio) v.Perio = Perio.Clean(perio.ToChart());
        v.UpdatedAt = now;

        db.ToothFindings.RemoveRange(v.ToothFindings);
        db.TreatmentSteps.RemoveRange(v.TreatmentSteps);
        db.Prescriptions.RemoveRange(v.Prescriptions);
        db.Referrals.RemoveRange(v.Referrals);
        var i = 0;
        DateTimeOffset Order() => now.AddMicroseconds(i++); // keeps the doctor's order stable (PostgreSQL stores microseconds)
        db.ToothFindings.AddRange(DedupeChart(d.ToothFindings).Select(f =>
        {
            var e = Clinical.ToChartEntry(f);
            e.VisitId = v.Id; e.PatientId = v.PatientId; e.AuthorId = authorId; e.CreatedAt = Order();
            return e;
        }));
        db.TreatmentSteps.AddRange((d.Plan ?? []).Select(p =>
            new TreatmentStep { VisitId = v.Id, PatientId = v.PatientId, Procedure = p.Procedure!.Trim(), Tooth = p.Tooth, Status = p.Status == "Completed" ? TreatmentStatus.Completed : TreatmentStatus.Planned, SharedWithPatient = p.Shared, PlanItemId = p.PlanItemId, CreatedAt = Order() }));
        db.Prescriptions.AddRange((d.Prescriptions ?? []).Select(p =>
            new Prescription { VisitId = v.Id, PatientId = v.PatientId, DoctorId = v.DoctorId, Medication = p.Medication!.Trim(), Instructions = p.Instructions!.Trim(), SharedWithPatient = p.Shared, CreatedAt = Order() }));
        db.Referrals.AddRange((d.Referrals ?? []).Select(r =>
            new Referral { VisitId = v.Id, PatientId = v.PatientId, Destination = r.Destination!.Trim(), Reason = PublicEndpoints.Trim(r.Reason, 300), SharedWithPatient = r.Shared, CreatedAt = Order() }));
    }
}
