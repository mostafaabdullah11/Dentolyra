using Clinic.Api.Endpoints;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services;

/// <summary>
/// One entry of the unified patient timeline. <see cref="Type"/> is one of <see cref="TimelineTypes.All"/>;
/// <see cref="Items"/> holds short detail lines (e.g. the changes in a medical-history version).
/// </summary>
public sealed record TimelineEvent(
    string Id, DateTimeOffset At, string Date, string Time, string Type, string Title, string? Detail, string? Actor,
    Guid? VisitId, string? Tone, IReadOnlyList<string> Items)
{
    /// <summary>Orders events that share a timestamp (a signed visit first, then what it contains).</summary>
    internal int Rank { get; init; }
}

public static class TimelineTypes
{
    public const string Visit = "visit", Appointment = "appointment", Treatment = "treatment", Prescription = "prescription",
        Referral = "referral", History = "history", Amendment = "amendment", Safety = "safety", Ai = "ai", Admin = "admin", Imaging = "imaging", Specialty = "specialty";
    public static readonly string[] All = [Visit, Appointment, Treatment, Specialty, Prescription, Referral, History, Amendment, Safety, Ai, Imaging, Admin];
}

/// <summary>
/// Builds a patient's unified timeline from the records themselves (no separate event store, so it can never disagree
/// with the chart). Visibility follows the record rules: signed content from every doctor, and only the viewer's own drafts.
/// </summary>
public static class PatientTimeline
{
    public const int MaxEvents = 1000;

    public static async Task<(List<TimelineEvent> Events, bool Truncated)> BuildAsync(ClinicDbContext db, Guid patientId, Guid viewerUserId, ClinicTime time)
    {
        var names = await Clinical.StaffNames(db);
        var doctors = await db.Doctors.AsNoTracking().Select(d => new { d.Id, d.UserId }).ToDictionaryAsync(d => d.Id, d => d.UserId);
        string? Name(Guid? userId) => userId is { } u ? names.GetValueOrDefault(u) : null;
        string? DoctorName(Guid doctorId) => doctors.TryGetValue(doctorId, out var u) ? names.GetValueOrDefault(u) : null;

        var events = new List<TimelineEvent>();
        TimelineEvent E(string id, DateTimeOffset at, string type, string title, string? detail = null, string? actor = null,
            Guid? visitId = null, string? tone = null, IReadOnlyList<string>? items = null, int rank = 0) =>
            new(id, at, time.Date(at), time.Time(at), type, title, detail, actor, visitId, tone, items ?? [])
            { Rank = rank };

        // ---- Visits (signed from anyone; drafts only the viewer's own) and everything they contain ----
        var visits = await Clinical.FullVisits(db).AsNoTracking()
            .Where(v => v.PatientId == patientId && (v.Status == VisitStatus.Signed || v.Doctor.UserId == viewerUserId))
            .ToListAsync();
        var stepDetails = await Clinical.StepDetails(db, visits);
        var stepPlannedAt = await db.TreatmentSteps.AsNoTracking().Where(t => t.PatientId == patientId)
            .Join(db.Visits, t => t.VisitId, v => v.Id, (t, v) => new { t.Id, v.SignedAt }).ToDictionaryAsync(x => x.Id, x => x.SignedAt);

        foreach (var v in visits)
        {
            var doctor = v.Doctor.User.FullName;
            if (v.Status == VisitStatus.Draft)
            {
                events.Add(E($"visit-{v.Id}", v.UpdatedAt, TimelineTypes.Visit, "Visit in progress (your unsigned draft)",
                    Summary(v), doctor, v.Id, "warning"));
                continue;
            }
            var at = v.SignedAt!.Value;
            var items = new List<string>();
            if (v.Complaints.Length > 0) items.Add($"Complaint: {string.Join(", ", v.Complaints)}");
            if (v.Findings.Length > 0) items.Add($"Findings: {string.Join(", ", v.Findings)}");
            foreach (var f in v.ToothFindings.OrderBy(f => f.CreatedAt)) items.Add($"Tooth {f.Tooth}: {f.Finding}");
            items.AddRange(ExaminationLines(v.Examination));
            if (v.Perio is { } perio) items.Add($"Periodontal chart: {Perio.SummaryLine(Perio.Summarize(perio))}");
            events.Add(E($"visit-{v.Id}", at, TimelineTypes.Visit, $"Visit signed · {Assessment(v) ?? "no assessment recorded"}",
                v.Notes, Name(v.SignedBy) ?? doctor, v.Id, "success", items));

            foreach (var t in v.TreatmentSteps.OrderBy(t => t.CreatedAt))
                events.Add(E($"step-{t.Id}", at, TimelineTypes.Treatment,
                    $"{(t.Status == TreatmentStatus.Completed ? "Performed" : "Planned")}: {Proc(t.Procedure, t.Tooth)}",
                    null, doctor, v.Id, t.Status == TreatmentStatus.Completed ? "success" : null, rank: 2));
            foreach (var c in v.Completions.OrderBy(c => c.CompletedAt))
            {
                var (procedure, tooth) = stepDetails.GetValueOrDefault(c.StepId);
                var planned = stepPlannedAt.GetValueOrDefault(c.StepId);
                events.Add(E($"done-{c.Id}", at, TimelineTypes.Treatment, $"Completed from earlier plan: {Proc(procedure, tooth)}",
                    planned is { } p ? $"Planned on {time.DayWords(p)}" : null, Name(c.CompletedBy) ?? doctor, v.Id, "success", rank: 2));
            }
            foreach (var e in v.SpecialtyEntries.OrderBy(e => e.CreatedAt))
            {
                var def = Specialties.Find(e.Case.Specialty)!;
                events.Add(E($"spec-{e.Id}", at, TimelineTypes.Specialty, $"{Specialties.Title(e.Case.Kind, e.Case.Teeth)}: {e.Stage}", def.Label, doctor, v.Id,
                    e.Status switch { SpecialtyStatus.Completed => "success", SpecialtyStatus.Stopped => "warning", _ => null }, Specialties.Lines(def, e), rank: 2));
            }
            foreach (var rx in v.Prescriptions.OrderBy(p => p.CreatedAt))
                events.Add(E($"rx-{rx.Id}", at, TimelineTypes.Prescription, $"Prescribed: {rx.Medication}", rx.Instructions, doctor, v.Id, rank: 3));
            foreach (var r in v.Referrals.OrderBy(r => r.CreatedAt))
                events.Add(E($"ref-{r.Id}", at, TimelineTypes.Referral, $"Referred to {r.Destination}", r.Reason, doctor, v.Id, rank: 4));
            foreach (var a in v.SafetyAcknowledgements)
                events.Add(E($"ack-{v.Id}-{a.Code}", at, TimelineTypes.Safety, $"Safety alert acknowledged: {a.Title}",
                    $"Reason: {a.Reason}", Name(v.SignedBy) ?? doctor, v.Id, "danger", rank: 1));
            foreach (var a in v.Amendments)
                events.Add(E($"amend-{a.Id}", a.CreatedAt, TimelineTypes.Amendment, $"Amendment to the visit of {time.DayWords(at)}",
                    $"{a.Reason}: {a.Text}", Name(a.AuthorId), v.Id, "warning"));
        }

        // ---- Approved AI notes (never unapproved or discarded suggestions) ----
        var visitIds = visits.Select(v => v.Id).ToList();
        var notes = await db.AssistantNotes.AsNoTracking()
            .Where(n => visitIds.Contains(n.VisitId) && n.Status == AssistantNoteStatus.Approved).ToListAsync();
        foreach (var n in notes)
            events.Add(E($"ai-{n.Id}", n.ApprovedAt ?? n.GeneratedAt, TimelineTypes.Ai, "AI-assisted note approved by the doctor",
                n.Summary, Name(n.ApprovedBy), n.VisitId, "sky",
                [$"Model: {n.Model}{(n.EditedByDoctor ? " · edited before approval" : "")}"], rank: 5));

        // ---- Referral handling by reception ----
        var referralIds = visits.Where(v => v.Status == VisitStatus.Signed).SelectMany(v => v.Referrals).ToDictionary(r => r.Id, r => r);
        var refIdList = referralIds.Keys.ToList();
        var contacts = await db.FollowUpContacts.AsNoTracking().Where(c => c.Kind == "Referral" && refIdList.Contains(c.TargetId)).ToListAsync();
        foreach (var c in contacts)
            events.Add(E($"refc-{c.Id}", c.At, TimelineTypes.Referral, $"Referral to {referralIds[c.TargetId].Destination} arranged",
                c.Note, Name(c.ContactedBy), referralIds[c.TargetId].VisitId, "success"));

        // ---- Medical history versions, each with what changed ----
        var history = await db.MedicalHistory.AsNoTracking().Where(h => h.PatientId == patientId).OrderBy(h => h.RecordedAt).ThenBy(h => h.Id).ToListAsync();
        MedicalHistoryEntry? previous = null;
        foreach (var h in history)
        {
            var changes = HistoryChanges(previous, h);
            events.Add(E($"hist-{h.Id}", h.RecordedAt, TimelineTypes.History,
                previous is null ? "Medical history recorded" : changes.Count == 0 ? "Medical history reviewed, no changes" : "Medical history updated",
                null, Name(h.RecordedBy), null, changes.Any(c => c.StartsWith("Allergy", StringComparison.Ordinal)) ? "danger" : null, changes));
            previous = h;
        }

        // ---- Appointments: the append-only appointment events ----
        var appts = await db.Appointments.AsNoTracking().Include(a => a.Service).Where(a => a.PatientId == patientId).ToListAsync();
        var apptById = appts.ToDictionary(a => a.Id);
        var apptIds = apptById.Keys.ToList();
        var apptEvents = await db.AppointmentEvents.AsNoTracking().Where(e => apptIds.Contains(e.AppointmentId)).ToListAsync();
        foreach (var e in apptEvents)
        {
            var a = apptById[e.AppointmentId];
            var slot = time.SlotWords(a.StartsAt);
            var what = $"{a.Service.Name} with {DoctorName(a.DoctorId) ?? "a doctor"}";
            var actor = e.ActorType switch
            {
                "Public" => "Online booking",
                Roles.Patient => "Patient portal",
                "Seed" => null,
                _ => Name(e.ActorId),
            };
            var (title, detail, tone) = e.Action switch
            {
                "Created" => ($"Appointment booked for {Slot(e.ToStart, time) ?? slot}", what, (string?)null),
                "Rescheduled" => ($"Appointment moved to {Slot(e.ToStart, time) ?? slot}", $"From {Slot(e.FromStart, time) ?? "—"} · {what}{Reason(e.Reason)}", null),
                // The same words as in the history that the desk sees.
                "ArrivalReported" => ("Patient said they have arrived", $"{slot} · {what}", null),
                "IdentityConfirmed" => ("Identity confirmed, patient record attached", $"{slot} · {what}", null),
                "IdentityCleared" => ("Patient record detached again", $"{slot} · {what}", null),
                "MovedToFront" => ("Moved to the front of the line", $"{slot} · {what}", null),
                "MovedBack" => ("Back in the normal order", $"{slot} · {what}", null),
                "ChairChanged" => ("Moved to another chair", $"{e.Reason} · {slot} · {what}", null),
                "CheckedOut" => ("Visit closed at reception", $"{slot} · {what}", null),
                _ => e.ToStatus switch
                {
                    nameof(AppointmentStatus.Confirmed) => ("Check-in undone", $"{slot} · {what}", null),
                    nameof(AppointmentStatus.CheckedIn) when e.FromStatus == nameof(AppointmentStatus.WithDoctor) => ("Back in the waiting room", $"{slot} · {what}", null),
                    nameof(AppointmentStatus.CheckedIn) => ("Checked in", $"{slot} · {what}", null),
                    nameof(AppointmentStatus.WithDoctor) => ("Called in by the doctor", $"{slot} · {what}", null),
                    nameof(AppointmentStatus.Completed) => ("Appointment completed", $"{slot} · {what}", "success"),
                    nameof(AppointmentStatus.Cancelled) => ($"Appointment of {slot} cancelled", $"{what}{Reason(e.Reason)}", "warning"),
                    nameof(AppointmentStatus.NoShow) => ($"Missed appointment of {slot}", what, "warning"),
                    _ => ("Appointment changed", $"{slot} · {what}", null),
                },
            };
            events.Add(E($"appt-{e.Id}", e.At, TimelineTypes.Appointment, title, detail, actor, null, tone, rank: 6));
        }
        var apptContacts = await db.FollowUpContacts.AsNoTracking().Where(c => c.Kind == "Appointment" && apptIds.Contains(c.TargetId)).ToListAsync();
        foreach (var c in apptContacts)
        {
            var a = apptById[c.TargetId];
            events.Add(E($"apptc-{c.Id}", c.At, TimelineTypes.Appointment, $"Reception followed up the appointment of {time.DayWords(a.StartsAt)}",
                c.Note, Name(c.ContactedBy)));
        }

        // ---- Administrative: identity corrections and emergency (break-glass) access ----
        var identity = await db.PatientIdentityChanges.AsNoTracking().Where(c => c.PatientId == patientId).ToListAsync();
        foreach (var c in identity)
            events.Add(E($"id-{c.Id}", c.ChangedAt, TimelineTypes.Admin,
                $"{(c.Field == "FullName" ? "Name" : "Date of birth")} corrected: {Identity(c.Field, c.OldValue)} → {Identity(c.Field, c.NewValue)}",
                $"Reason: {c.Reason}", Name(c.ChangedBy)));
        var grants = await db.EmergencyAccess.AsNoTracking().Where(g => g.PatientId == patientId).ToListAsync();
        foreach (var g in grants)
            events.Add(E($"ea-{g.Id}", g.GrantedAt, TimelineTypes.Admin, "Chart opened with emergency access",
                $"Reason: {g.Reason}", DoctorName(g.DoctorId), null, "warning"));

        // ---- Treatment plans: presented, decided (with who signed) and withdrawn. Drafts are working documents and stay out. ----
        var plans = await db.TreatmentPlans.AsNoTracking().Include(p => p.Options).Where(p => p.PatientId == patientId && (p.PresentedAt != null || p.DecidedAt != null)).ToListAsync();
        var consents = await db.TreatmentConsents.AsNoTracking().Where(c => c.PatientId == patientId).ToDictionaryAsync(c => c.PlanId);
        var withdrawals = await db.TreatmentConsentWithdrawals.AsNoTracking().Where(w => w.PatientId == patientId).ToDictionaryAsync(w => w.PlanId);
        foreach (var p in plans)
        {
            if (p.PresentedAt is { } presented)
                events.Add(E($"plan-{p.Id}", presented, TimelineTypes.Treatment, $"Treatment plan presented: {p.Title}",
                    p.Options.Count == 1 ? "1 option" : $"{p.Options.Count} options to compare", Name(p.CreatedBy), rank: 2));
            if (consents.TryGetValue(p.Id, out var c))
                events.Add(E($"consent-{c.Id}", c.RecordedAt, TimelineTypes.Treatment,
                    c.Decision == PlanEndpoints.Accept ? $"Treatment plan accepted: {p.Options.FirstOrDefault(o => o.Id == c.OptionId)?.Title}" : $"Treatment plan declined: {p.Title}",
                    $"Consent signed on screen by {c.SignerName} ({c.SignerRelationship.ToLowerInvariant()})", Name(c.RecordedBy), null,
                    c.Decision == PlanEndpoints.Accept ? "success" : "warning", rank: 2));
            if (p.Status == PlanStatus.Withdrawn)
                events.Add(E($"planw-{p.Id}", p.UpdatedAt, TimelineTypes.Treatment, $"Treatment plan withdrawn: {p.Title}", null, Name(p.UpdatedBy), rank: 2));
            if (withdrawals.TryGetValue(p.Id, out var w))
                events.Add(E($"consentw-{w.Id}", w.RecordedAt, TimelineTypes.Treatment, $"Consent withdrawn: {p.Title}",
                    $"{w.Method} by {w.SignerName} ({w.SignerRelationship.ToLowerInvariant()}); {w.ItemsDone} done, {w.ItemsNotDone} not carried out", Name(w.RecordedBy), null, "warning", rank: 2));
        }

        // ---- 3D scans: added and removed (with the reason). The scan itself opens from the record's Scans view. ----
        var scans = await db.Scans.AsNoTracking().Where(x => x.PatientId == patientId).ToListAsync();
        foreach (var x in scans)
        {
            var what = Scans.KindLabel(x.Kind).ToLowerInvariant();
            var captured = $"Captured {x.CapturedOn.Words()}";
            // "scan-" ids can be opened; a scan removed later keeps its entry under "scanx-" (the file is no longer served).
            events.Add(E($"{(x.RemovedAt is null ? "scan" : "scanx")}-{x.Id}", x.UploadedAt, TimelineTypes.Imaging, $"3D scan added: {what}",
                string.IsNullOrWhiteSpace(x.Note) ? captured : $"{captured} · {x.Note}", Name(x.UploadedBy), x.VisitId, rank: 5));
            if (x.RemovedAt is { } removed)
                events.Add(E($"scanr-{x.Id}", removed, TimelineTypes.Imaging, $"3D scan removed: {what}",
                    $"Reason: {x.RemovedReason}", Name(x.RemovedBy), null, "warning", rank: 5));
        }

        // ---- Images (Phase 4): radiographs, photos and documents, added and removed (with the reason). ----
        var images = await db.Images.AsNoTracking().Where(x => x.PatientId == patientId).ToListAsync();
        foreach (var x in images)
        {
            var what = Imaging.KindLabel(x.Kind);
            var taken = $"Taken {x.TakenOn.Words()}";
            if (x.Teeth.Length > 0) taken += $" · teeth {string.Join(", ", x.Teeth)}";
            var lines = new List<string>();
            if (x.PatientCheck == "confirmed") lines.Add($"The file named a different patient; confirmed: {x.MismatchReason}");
            // "image-" ids can be opened; an image removed later keeps its entry under "imagex-" (the file is no longer served).
            events.Add(E($"{(x.RemovedAt is null ? "image" : "imagex")}-{x.Id}", x.UploadedAt, TimelineTypes.Imaging, $"Image added: {what}",
                string.IsNullOrWhiteSpace(x.Note) ? taken : $"{taken} · {x.Note}", Name(x.UploadedBy), x.VisitId,
                x.PatientCheck == "confirmed" ? "warning" : null, lines, rank: 5));
            if (x.RemovedAt is { } removed)
                events.Add(E($"imager-{x.Id}", removed, TimelineTypes.Imaging, $"Image removed: {what}",
                    $"Reason: {x.RemovedReason}", Name(x.RemovedBy), null, "warning", rank: 5));
        }

        // ---- Measurements over images (Phase 4b): each saved version. Open ones link back to the image. ----
        var imageIds = images.Select(i => i.Id).ToList();
        var marks = await db.ImageAnnotations.AsNoTracking().Where(a => imageIds.Contains(a.ImageId)).ToListAsync();
        foreach (var a in marks)
        {
            var img = images.First(i => i.Id == a.ImageId);
            var prefix = img.RemovedAt is null ? "imagem" : "imagemx";
            events.Add(E($"{prefix}-{a.ImageId}.{a.Number}", a.CreatedAt, TimelineTypes.Imaging, $"Measurements saved: {Imaging.KindLabel(img.Kind)}",
                $"Version {a.Number} · {Annotations.Describe(Annotations.Parse(a.Content))}", Name(a.AuthorId), img.VisitId, rank: 6));
        }

        // ---- Images shared with the patient (Phase 4d): shared, withdrawn (with the reason), first opened. ----
        var shares = await db.ImageShares.AsNoTracking().Where(s => s.PatientId == patientId).ToListAsync();
        foreach (var s in shares)
        {
            var img = images.FirstOrDefault(i => i.Id == s.ImageId);
            if (img is null) continue;
            var what = Imaging.KindLabel(img.Kind);
            var open = img.RemovedAt is null;
            var detail = s.Note.Length > 160 ? s.Note[..157] + "…" : s.Note;
            var lines = new List<string>();
            if (s.CompareImageId is { } c && images.FirstOrDefault(i => i.Id == c) is { } before)
                lines.Add($"Shown with the {Imaging.KindLabel(before.Kind).ToLowerInvariant()} of {before.TakenOn.Words()}");
            if (s.AnnotationNumber is { } n) lines.Add($"Measurements included (version {n})");
            // "imageshare-<image>.<share>" opens the image; after removal the entry stays without a link.
            events.Add(E($"{(open ? "imageshare" : "imagesharex")}-{s.ImageId}.{s.Id}", s.SharedAt, TimelineTypes.Imaging, $"Image shared with the patient: {what}",
                $"Note: {detail}", Name(s.SharedBy), img.VisitId, null, lines, rank: 6));
            if (s.WithdrawnAt is { } w)
                events.Add(E($"imagesharew-{s.Id}", w, TimelineTypes.Imaging, $"Share withdrawn: {what}",
                    $"Reason: {s.WithdrawnReason}", Name(s.WithdrawnBy), null, "warning", rank: 6));
            if (s.FirstViewedAt is { } v)
                events.Add(E($"imageshareo-{s.Id}", v, TimelineTypes.Imaging, $"Opened by the patient: {what}",
                    "First opened in the patient portal", null, null, rank: 6));
        }

        var ordered = events.OrderByDescending(e => e.At).ThenBy(e => e.Rank).ThenBy(e => e.Id, StringComparer.Ordinal).ToList();
        return ordered.Count > MaxEvents ? (ordered.Take(MaxEvents).ToList(), true) : (ordered, false);
    }

    /// <summary>What changed between two medical-history versions, as short readable lines (empty when nothing changed).</summary>
    public static List<string> HistoryChanges(MedicalHistoryEntry? before, MedicalHistoryEntry after)
    {
        var lines = new List<string>();
        var cmp = StringComparer.OrdinalIgnoreCase;
        if (before is null)
        {
            lines.Add(after.AllergyStatus switch
            {
                AllergyStatus.Known => $"Allergies: {string.Join(", ", after.Allergies)}",
                AllergyStatus.None => "Allergies: none known",
                _ => "Allergies: not yet confirmed",
            });
            if (after.Conditions.Length > 0) lines.Add($"Conditions: {string.Join(", ", after.Conditions)}");
            if (after.Medications.Count > 0) lines.Add($"Medicines: {string.Join(", ", after.Medications.Select(Med))}");
            if (!string.IsNullOrWhiteSpace(after.Notes)) lines.Add("Notes recorded");
            return lines;
        }

        if (before.AllergyStatus != after.AllergyStatus) lines.Add($"Allergy status: {Status(before.AllergyStatus)} → {Status(after.AllergyStatus)}");
        lines.AddRange(after.Allergies.Except(before.Allergies, cmp).Select(a => $"Allergy added: {a}"));
        lines.AddRange(before.Allergies.Except(after.Allergies, cmp).Select(a => $"Allergy removed: {a}"));
        lines.AddRange(after.Conditions.Except(before.Conditions, cmp).Select(c => $"Condition added: {c}"));
        lines.AddRange(before.Conditions.Except(after.Conditions, cmp).Select(c => $"Condition removed: {c}"));
        var old = before.Medications.ToDictionary(m => m.Name, cmp);
        var cur = after.Medications.ToDictionary(m => m.Name, cmp);
        foreach (var m in after.Medications)
        {
            if (!old.TryGetValue(m.Name, out var o)) lines.Add($"Medicine started: {Med(m)}");
            else if (!string.Equals(o.Dose ?? "", m.Dose ?? "", StringComparison.OrdinalIgnoreCase) || !string.Equals(o.Frequency ?? "", m.Frequency ?? "", StringComparison.OrdinalIgnoreCase))
                lines.Add($"Medicine changed: {Med(o)} → {Dosing(m)}");
        }
        lines.AddRange(before.Medications.Where(m => !cur.ContainsKey(m.Name)).Select(m => $"Medicine stopped: {m.Name}"));
        if ((before.Notes ?? "").Trim() != (after.Notes ?? "").Trim()) lines.Add("Notes updated");
        return lines;

        static string Status(AllergyStatus s) => s switch { AllergyStatus.Known => "Known", AllergyStatus.None => "None", _ => "Unknown" };
        static string Dosing(MedicationEntry m) => string.Join(" · ", new[] { m.Dose, m.Frequency }.Where(x => !string.IsNullOrWhiteSpace(x))) is { Length: > 0 } d ? d : "no dose recorded";
        static string Med(MedicationEntry m) => string.Join(" · ", new[] { m.Name, m.Dose, m.Frequency }.Where(x => !string.IsNullOrWhiteSpace(x)));
    }

    /// <summary>Short lines for what the examination recorded; normal extra-oral and soft-tissue items are summarised, not listed.</summary>
    public static List<string> ExaminationLines(VisitExamination? x)
    {
        var lines = new List<string>();
        if (VisitExamination.IsEmpty(x)) return lines;
        var vitals = new List<string>();
        if (x!.BpSystolic is { } s && x.BpDiastolic is { } d) vitals.Add($"BP {s}/{d} mmHg");
        if (x.Pulse is { } p) vitals.Add($"pulse {p}/min");
        if (vitals.Count > 0) lines.Add($"Vital signs: {string.Join(", ", vitals)}");
        var extra = new List<string>();
        if (x.FacialSymmetry is { } fs && fs != "Normal") extra.Add($"facial {fs.ToLowerInvariant()}");
        if (x.Tmj is { } tmj && tmj != "Normal") extra.Add($"TMJ {tmj.ToLowerInvariant()}");
        if (x.LymphNodes is { } ln && ln != "Normal") extra.Add($"lymph nodes {ln.ToLowerInvariant()}");
        if (x.MaxOpeningMm is { } mo) extra.Add($"opening {mo} mm");
        if (extra.Count > 0) lines.Add($"Extra-oral: {string.Join(", ", extra)}");
        var abnormal = x.SoftTissue.Where(t => t.Status == "Abnormal").Select(t => $"{t.Site} ({t.Note})").ToList();
        if (abnormal.Count > 0) lines.Add($"Soft tissue: {string.Join("; ", abnormal)}");
        else if (x.SoftTissue.Count > 0) lines.Add($"Soft tissue: no abnormality at {x.SoftTissue.Count} site(s) examined");
        if (x.OralHygiene is { } oh) lines.Add($"Oral hygiene: {oh}");
        if (x.Bpe is { Length: 6 } b) lines.Add($"BPE: {Code(b[0])} {Code(b[1])} {Code(b[2])} / {Code(b[5])} {Code(b[4])} {Code(b[3])}");
        return lines;

        static string Code(string c) => string.IsNullOrEmpty(c) ? "–" : c;
    }

    private static string Proc(
string procedure, int? tooth) => tooth is { } t ? $"{procedure} (tooth {t})" : procedure;
    private static string? Assessment(Visit v) =>
        string.Join(" · ", new[] { v.Category, v.Severity, v.Tooth is { } t ? $"tooth {t}" : null }.Where(x => !string.IsNullOrWhiteSpace(x))) is { Length: > 0 } s ? s : null;
    private static string? Summary(Visit v) => v.Complaints.Length > 0 ? $"Complaint: {string.Join(", ", v.Complaints)}" : null;
    private static string? Slot(DateTimeOffset? at, ClinicTime time) => at is { } x ? time.SlotWords(x) : null;
    private static string Identity(string field, string? value) =>
        value is null ? "—" : field == "DateOfBirth" && DateOnly.TryParseExact(value, "yyyy-MM-dd", out var day) ? day.Words() : value;
    private static string Reason(string? r) => string.IsNullOrWhiteSpace(r) ? "" : $" · Reason: {r}";
}
