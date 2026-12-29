using System.Globalization;
using System.Text.RegularExpressions;
using Clinic.Api.Endpoints;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services.Records;

public enum EvidenceKind
{
    /// <summary>True now, according to the latest record.</summary>
    Current,
    /// <summary>Happened, or was recorded, at an earlier date.</summary>
    Past,
    /// <summary>Intended, not done.</summary>
    Planned,
    /// <summary>Something the record does not contain. Never evidence that it is absent in the patient.</summary>
    Missing,
    /// <summary>Two entries that disagree.</summary>
    Conflict,
}

/// <summary>One documented fact with the place it comes from. <paramref name="Link"/> opens that place in the app.</summary>
public sealed record Evidence(string Topic, EvidenceKind Kind, string Text, string? Date, string Source, string Link)
{
    public int[] Teeth { get; init; } = [];
    /// <summary>When it was recorded; used to order entries and to find what changed since a visit.</summary>
    public DateTimeOffset? At { get; init; }
    public Guid? VisitId { get; init; }
    /// <summary>The finding or procedure by itself, without tooth, date or status ("Crown"); empty when the entry is not one.</summary>
    public string Term { get; init; } = "";
    public bool Draft { get; init; }
}

public static class Topics
{
    public const string Person = "person", Allergy = "allergy", Medicine = "medicine", Condition = "condition", HistoryNote = "history-note", Visit = "visit",
        Finding = "finding", Exam = "exam", Perio = "perio", Done = "treatment-done", Planned = "treatment-planned", Prescription = "prescription",
        Referral = "referral", Image = "image", Appointment = "appointment", Consent = "consent", Note = "note", Change = "change", Missing = "missing";
}

/// <summary>
/// Reads one patient's record into a list of facts with sources, using the visibility rules of the record itself: signed
/// content from every doctor, only the viewer's own drafts (marked), approved notes only. No other patient is ever queried.
/// </summary>
public static partial class PatientEvidence
{
    public sealed record Set(IReadOnlyList<Evidence> Items, string PatientName, string PatientCode, DateTimeOffset? LastVisitAt);

    [GeneratedRegex(@"allerg|hypersensitiv|حساسي", RegexOptions.IgnoreCase)]
    private static partial Regex AllergyWord();
    [GeneratedRegex(@"\b(?:no|not|denies|without)\b[^.;]{0,30}allerg|allerg[^.;]{0,15}\b(?:none|nil|no)\b", RegexOptions.IgnoreCase)]
    private static partial Regex NoAllergy();

    public static string Day(DateOnly d) => d.ToString("d MMM yyyy", CultureInfo.InvariantCulture);

    public static async Task<Set?> BuildAsync(ClinicDbContext db, Guid patientId, Guid viewerUserId, ClinicTime time, CancellationToken ct)
    {
        var patient = await db.Patients.AsNoTracking().FirstOrDefaultAsync(p => p.Id == patientId, ct);
        if (patient is null) return null;
        var items = new List<Evidence>();
        var record = $"/doctor/patients/{patientId}";
        string D(DateTimeOffset at) => Day(DateOnly.ParseExact(time.Date(at), "yyyy-MM-dd", CultureInfo.InvariantCulture));
        string Event(string id) => $"{record}?event={Uri.EscapeDataString(id)}";
        var names = await Clinical.StaffNames(db);

        // ---- Person ----
        if (patient.DateOfBirth is { } dob)
        {
            var age = time.Today.Year - dob.Year - (time.Today < dob.AddYears(time.Today.Year - dob.Year) ? 1 : 0);
            items.Add(new(Topics.Person, EvidenceKind.Current, $"Age {age} years (born {Day(dob)})", null, "Patient details", record));
        }
        else items.Add(new(Topics.Person, EvidenceKind.Missing, "Date of birth is not recorded", null, "Patient details", record));

        // ---- Medical history: the latest version is current; what earlier versions said is past ----
        var history = await db.MedicalHistory.AsNoTracking().Where(h => h.PatientId == patientId).OrderBy(h => h.RecordedAt).ThenBy(h => h.Id).ToListAsync(ct);
        var now = history.LastOrDefault();
        if (now is null)
        {
            foreach (var (topic, text) in new[] { (Topics.Allergy, "No allergy status has been recorded"), (Topics.Condition, "No medical history has been recorded"), (Topics.Medicine, "No current medicines have been recorded") })
                items.Add(new(topic, EvidenceKind.Missing, text, null, "Medical history", record));
        }
        else
        {
            var (date, source, link) = (D(now.RecordedAt), $"Medical history of {D(now.RecordedAt)}", Event($"hist-{now.Id}"));
            Evidence H(string topic, EvidenceKind kind, string text) => new(topic, kind, text, date, source, link) { At = now.RecordedAt };
            switch (now.AllergyStatus)
            {
                case AllergyStatus.Known: items.AddRange(now.Allergies.Select(a => H(Topics.Allergy, EvidenceKind.Current, $"Allergic to {a}"))); break;
                case AllergyStatus.None: items.Add(H(Topics.Allergy, EvidenceKind.Current, "No known allergies")); break;
                default: items.Add(H(Topics.Allergy, EvidenceKind.Missing, "Allergy status has not been confirmed")); break;
            }
            items.AddRange(now.Conditions.Select(c => H(Topics.Condition, EvidenceKind.Current, $"Medical condition: {c}")));
            if (now.Conditions.Length == 0) items.Add(H(Topics.Condition, EvidenceKind.Missing, "No medical conditions are listed"));
            items.AddRange(now.Medications.Select(m => H(Topics.Medicine, EvidenceKind.Current, $"Takes {Med(m)}")));
            if (now.Medications.Count == 0) items.Add(H(Topics.Medicine, EvidenceKind.Missing, "No current medicines are listed"));
            if (!string.IsNullOrWhiteSpace(now.Notes)) items.Add(H(Topics.HistoryNote, EvidenceKind.Current, $"Medical history note: {now.Notes.Trim()}"));
            if (now.RecordedAt < time.UtcNow.AddYears(-1)) items.Add(H(Topics.Missing, EvidenceKind.Missing, "The medical history has not been updated for over a year"));

            for (var i = 1; i < history.Count; i++)
                foreach (var change in PatientTimeline.HistoryChanges(history[i - 1], history[i]))
                    items.Add(new(change.StartsWith("Allerg", StringComparison.Ordinal) ? Topics.Allergy : change.StartsWith("Cond", StringComparison.Ordinal) ? Topics.Condition : change.StartsWith("Med", StringComparison.Ordinal) ? Topics.Medicine : Topics.HistoryNote,
                        EvidenceKind.Past, change, D(history[i].RecordedAt), $"Medical history of {D(history[i].RecordedAt)}", Event($"hist-{history[i].Id}")) { At = history[i].RecordedAt });
        }

        // ---- Visits ----
        var visits = await Clinical.FullVisits(db).AsNoTracking()
            .Where(v => v.PatientId == patientId && (v.Status == VisitStatus.Signed || v.Doctor.UserId == viewerUserId)).ToListAsync(ct);
        visits = [.. visits.OrderByDescending(v => v.SignedAt ?? DateTimeOffset.MaxValue)];
        var steps = await Clinical.StepDetails(db, visits);
        var noteIds = visits.Select(v => v.Id).ToList();
        var notes = await db.AssistantNotes.AsNoTracking().Where(n => noteIds.Contains(n.VisitId) && n.Status == AssistantNoteStatus.Approved).ToListAsync(ct);
        foreach (var v in visits)
        {
            var draft = v.Status == VisitStatus.Draft;
            var at = v.SignedAt ?? v.UpdatedAt;
            var date = D(at);
            var doctor = v.Doctor.User.FullName;
            var source = draft ? "Your unsigned draft" : $"Visit of {date}, {doctor}";
            var link = $"/doctor/visits/{v.Id}";
            Evidence V(string topic, string text, int[]? teeth = null, EvidenceKind kind = EvidenceKind.Past) =>
                new(topic, kind, text, draft ? "Draft" : date, source, link) { Teeth = teeth ?? [], At = at, VisitId = v.Id, Draft = draft };

            // One line for the whole visit, and one fact per entry for precise questions.
            var performed = v.TreatmentSteps.OrderBy(t => t.CreatedAt).Where(t => t.Status == TreatmentStatus.Completed).Select(t => Proc(t.Procedure, t.Tooth))
                .Concat(v.Completions.Select(c => steps.GetValueOrDefault(c.StepId) is { Procedure: not null } s ? Proc(s.Procedure, s.Tooth) : null).OfType<string>()).ToList();
            var planned = v.TreatmentSteps.OrderBy(t => t.CreatedAt).Where(t => t.Status == TreatmentStatus.Planned).Select(t => Proc(t.Procedure, t.Tooth)).ToList();
            var assessment = string.Join(", ", new[] { v.Category, v.Severity, v.Tooth is { } at1 ? $"tooth {at1}" : null }.Where(x => !string.IsNullOrWhiteSpace(x)));
            var parts = new List<string>();
            if (v.Complaints.Length > 0) parts.Add($"complaint: {string.Join(", ", v.Complaints)}");
            if (assessment.Length > 0) parts.Add($"assessment: {assessment}");
            if (performed.Count > 0) parts.Add($"performed: {string.Join(", ", performed)}");
            if (planned.Count > 0) parts.Add($"planned then: {string.Join(", ", planned)}");
            if (v.Prescriptions.Count > 0) parts.Add($"prescribed: {string.Join(", ", v.Prescriptions.Select(p => p.Medication))}");
            if (v.Referrals.Count > 0) parts.Add($"referred to: {string.Join(", ", v.Referrals.Select(r => r.Destination))}");
            items.Add(V(Topics.Visit, $"{(draft ? "Visit in progress (unsigned)" : $"Visit with {doctor}")}: {(parts.Count > 0 ? string.Join("; ", parts) : "no clinical details were recorded")}", v.Tooth is { } vt ? [vt] : []));

            foreach (var c in v.Complaints) items.Add(V(Topics.Finding, $"Complaint: {c}"));
            if (assessment.Length > 0) items.Add(V(Topics.Finding, $"Dentist's assessment: {assessment}", v.Tooth is { } t1 ? [t1] : []) with { Term = v.Category ?? "" });
            foreach (var x in v.Findings) items.Add(V(Topics.Finding, $"Finding: {x}") with { Term = x });
            foreach (var f in v.ToothFindings.OrderBy(f => f.CreatedAt))
                items.Add(V(Topics.Finding, $"Tooth {f.Tooth}: {f.Finding}{(string.IsNullOrWhiteSpace(f.Note) ? "" : $" ({f.Note.Trim()})")}", [f.Tooth]));
            foreach (var l in PatientTimeline.ExaminationLines(v.Examination)) items.Add(V(Topics.Exam, l));
            if (!string.IsNullOrWhiteSpace(v.Examination?.ExtraOralNote)) items.Add(V(Topics.Exam, $"Extra-oral note: {v.Examination.ExtraOralNote.Trim()}"));
            if (v.Perio is { } perio) items.Add(V(Topics.Perio, $"Periodontal chart: {Perio.SummaryLine(Perio.Summarize(perio))}"));
            foreach (var e in v.SpecialtyEntries.OrderBy(e => e.CreatedAt))
            {
                // Planning and assessment are findings; later stages are care that was given. Gum care answers questions about the gums.
                var def = Specialties.Find(e.Case.Specialty)!;
                var topic = def.Id == "periodontics" ? Topics.Perio : def.StagesOf(e.Case.Kind)[0] == e.Stage ? Topics.Finding : Topics.Done;
                var lines = Specialties.Lines(def, e);
                items.Add(V(topic, $"{def.Label}, {Specialties.Title(e.Case.Kind, e.Case.Teeth)}, {e.Stage.ToLowerInvariant()}{(lines.Count == 0 ? "" : $": {string.Join("; ", lines)}")}", e.Case.Teeth));
            }
            if (!string.IsNullOrWhiteSpace(v.Notes)) items.Add(V(Topics.Note, $"Dentist's notes: {v.Notes.Trim()}", TeethIn(v.Notes)));
            foreach (var t in v.TreatmentSteps.OrderBy(t => t.CreatedAt).Where(t => t.Status == TreatmentStatus.Completed)) items.Add(V(Topics.Done, $"Performed: {Proc(t.Procedure, t.Tooth)}", Tooth(t.Tooth)) with { Term = t.Procedure });
            foreach (var c in v.Completions)
                if (steps.GetValueOrDefault(c.StepId) is { Procedure: not null } s) items.Add(V(Topics.Done, $"Performed (planned earlier): {Proc(s.Procedure, s.Tooth)}", Tooth(s.Tooth)) with { Term = s.Procedure });
            foreach (var p in v.Prescriptions) items.Add(V(Topics.Prescription, $"Prescribed: {p.Medication}{(string.IsNullOrWhiteSpace(p.Instructions) ? "" : $", {p.Instructions.Trim()}")}"));
            foreach (var r in v.Referrals) items.Add(V(Topics.Referral, $"Referred to {r.Destination}{(string.IsNullOrWhiteSpace(r.Reason) ? "" : $": {r.Reason.Trim()}")}"));
            foreach (var a in v.Amendments) items.Add(V(Topics.Note, $"Amendment to this visit ({a.Reason}): {a.Text}", TeethIn(a.Text)) with { Date = D(a.CreatedAt), At = a.CreatedAt });
            foreach (var n in notes.Where(n => n.VisitId == v.Id)) items.Add(V(Topics.Note, $"Approved AI-assisted note: {n.Summary}", TeethIn(n.Summary)));
        }

        // ---- The chart today: the last entry of each tooth condition after replaying the signed visits ----
        var events = await Clinical.ChartEvents(db, time, patientId);
        var chart = DentalChart.Replay(events.Select(e => e.ToEvent()));
        foreach (var (tooth, conditions) in chart)
            foreach (var c in conditions)
            {
                var last = events.LastOrDefault(e => e.Tooth == tooth && e.Condition == c.Condition);
                if (last is null) continue;
                var date = Day(DateOnly.Parse(last.Date, CultureInfo.InvariantCulture));
                items.Add(new(Topics.Finding, c.Status == DentalChart.Planned ? EvidenceKind.Planned : EvidenceKind.Current, $"Chart now, tooth {tooth}: {c.Label}",
                    date, $"Visit of {date}, {last.Doctor}", $"/doctor/visits/{last.VisitId}") { Teeth = [tooth], VisitId = last.VisitId, Term = c.Condition, At = visits.FirstOrDefault(v => v.Id == last.VisitId)?.SignedAt });
            }

        // ---- Work still to do ----
        var open = await Clinical.OpenPlannedSteps(db, patientId, Guid.Empty);
        foreach (var s in open)
        {
            var date = s.PlannedAt is { } p ? D(p) : null;
            items.Add(new(Topics.Planned, EvidenceKind.Planned, $"Planned, not done: {Proc(s.Procedure, s.Tooth)}", date, $"Visit of {date}, {names.GetValueOrDefault(s.PlannedByUserId) ?? "a doctor"}", $"/doctor/visits/{s.PlannedInVisit}")
            { Teeth = Tooth(s.Tooth), At = s.PlannedAt, VisitId = s.PlannedInVisit, Term = s.Procedure });
        }
        var plans = await db.TreatmentPlans.AsNoTracking().Include(p => p.Options).ThenInclude(o => o.Items).Where(p => p.PatientId == patientId).AsSplitQuery().ToListAsync(ct);
        var openItems = await PlanEndpoints.OpenItems(db, patientId, Guid.Empty);
        foreach (var p in plans.Where(p => p.Status is not PlanStatus.Draft and not PlanStatus.Superseded))
        {
            var link = $"/doctor/plans/{p.Id}";
            var when = p.DecidedAt ?? p.PresentedAt ?? p.UpdatedAt;
            var (date, source) = (D(when), $"Treatment plan “{p.Title}”");
            Evidence P(string topic, EvidenceKind kind, string text, int? tooth = null) => new(topic, kind, text, date, source, link) { Teeth = Tooth(tooth), At = when };
            string Options() => string.Join(" or ", p.Options.OrderBy(o => o.SortOrder).Select(o => o.Title));
            switch (p.Status)
            {
                case PlanStatus.Accepted:
                    items.Add(P(Topics.Consent, EvidenceKind.Current, $"Plan accepted by the patient: {p.Options.FirstOrDefault(o => o.Id == p.AcceptedOptionId)?.Title ?? p.Title}"));
                    foreach (var i in openItems.Where(i => i.PlanId == p.Id)) items.Add(P(Topics.Planned, EvidenceKind.Planned, $"Accepted plan, not done: {Proc(i.Procedure, i.Tooth)}", i.Tooth) with { Term = i.Procedure });
                    break;
                case PlanStatus.Presented:
                    items.Add(P(Topics.Planned, EvidenceKind.Planned, $"Proposed plan waiting for the patient's decision: {p.Title} ({Options()})"));
                    items.Add(P(Topics.Missing, EvidenceKind.Missing, $"The patient has not decided on the proposed plan “{p.Title}”"));
                    break;
                case PlanStatus.Declined: items.Add(P(Topics.Consent, EvidenceKind.Past, $"Plan declined by the patient: {p.Title}")); break;
                case PlanStatus.ConsentWithdrawn: items.Add(P(Topics.Consent, EvidenceKind.Past, $"Consent withdrawn by the patient: {p.Title}")); break;
                default: items.Add(P(Topics.Consent, EvidenceKind.Past, $"Plan withdrawn by the clinic: {p.Title}")); break;
            }
        }

        // ---- Images and scans still on the record ----
        foreach (var x in await db.Images.AsNoTracking().Where(x => x.PatientId == patientId && x.RemovedAt == null).OrderByDescending(x => x.TakenOn).ToListAsync(ct))
            items.Add(new(Topics.Image, EvidenceKind.Past, $"{Imaging.KindLabel(x.Kind)}{(x.Teeth.Length > 0 ? $" of teeth {string.Join(", ", x.Teeth)}" : "")}{(string.IsNullOrWhiteSpace(x.Note) ? "" : $": {x.Note.Trim()}")}",
                Day(x.TakenOn), "Images", $"{record}/images/{x.Id}") { Teeth = x.Teeth, At = x.UploadedAt });
        foreach (var x in await db.Scans.AsNoTracking().Where(x => x.PatientId == patientId && x.RemovedAt == null).OrderByDescending(x => x.CapturedOn).ToListAsync(ct))
            items.Add(new(Topics.Image, EvidenceKind.Past, $"3D scan, {Scans.KindLabel(x.Kind)}{(string.IsNullOrWhiteSpace(x.Note) ? "" : $": {x.Note.Trim()}")}", Day(x.CapturedOn), "3D scans", $"{record}/scans/{x.Id}") { At = x.UploadedAt });

        // ---- Appointments ----
        var appointments = await db.Appointments.AsNoTracking().Include(a => a.Service).Include(a => a.Doctor).ThenInclude(d => d.User).Where(a => a.PatientId == patientId).OrderBy(a => a.StartsAt).ToListAsync(ct);
        foreach (var a in appointments)
        {
            var (kind, text) = a.Status switch
            {
                AppointmentStatus.Cancelled => (EvidenceKind.Past, "Cancelled appointment"),
                AppointmentStatus.NoShow => (EvidenceKind.Past, "Missed appointment"),
                AppointmentStatus.Completed => (EvidenceKind.Past, "Completed appointment"),
                _ => a.StartsAt >= time.UtcNow.AddHours(-12) ? (EvidenceKind.Planned, "Booked appointment") : (EvidenceKind.Past, "Earlier appointment"),
            };
            items.Add(new(Topics.Appointment, kind, $"{text}: {a.Service.Name} with {a.Doctor.User.FullName} at {time.ClockWords(a.StartsAt)}", D(a.StartsAt), "Appointments", $"{record}#appointments") { At = a.StartsAt });
        }

        Gaps(items, visits, record, D);
        Conflicts(items, history, visits, events, time, Event, D);
        return new Set(items, patient.FullName, patient.Code, visits.Where(v => v.SignedAt is not null).Max(v => v.SignedAt));
    }

    /// <summary>What a dentist would expect to find and the record does not have.</summary>
    private static void Gaps(List<Evidence> items, List<Visit> visits, string record, Func<DateTimeOffset, string> day)
    {
        void Gap(string text, string link, string source, string? date = null) => items.Add(new(Topics.Missing, EvidenceKind.Missing, text, date, source, link));
        if (visits.FirstOrDefault(v => v.Status == VisitStatus.Signed) is { } last)
        {
            var (link, source, date) = ($"/doctor/visits/{last.Id}", $"Visit of {day(last.SignedAt!.Value)}, {last.Doctor.User.FullName}", day(last.SignedAt.Value));
            if (string.IsNullOrWhiteSpace(last.Category)) Gap("The last visit has no assessment", link, source, date);
            if (VisitExamination.IsEmpty(last.Examination)) Gap("The last visit has no examination entries (vital signs, soft tissues, oral hygiene)", link, source, date);
            if (last.ToothFindings.Count == 0) Gap("The last visit has no tooth chart entries", link, source, date);
        }
        else Gap("No signed visit yet", record, "Visits");
        if (!visits.Any(v => v.Perio is not null || v.Examination?.Bpe?.Any(b => !string.IsNullOrEmpty(b)) == true)) Gap("No periodontal chart or BPE has been recorded", $"{record}?view=perio", "Periodontal charts");
        if (!items.Any(i => i.Topic == Topics.Image)) Gap("No radiographs, photos or scans are on the record", $"{record}?view=images", "Images");
    }

    /// <summary>Entries that cannot both be right. They are shown, never resolved.</summary>
    private static void Conflicts(List<Evidence> items, List<MedicalHistoryEntry> history, List<Visit> visits, List<Clinical.ChartEventRow> events, ClinicTime time, Func<string, string> link, Func<DateTimeOffset, string> day)
    {
        void Conflict(string topic, string text, string date, string source, string to, DateTimeOffset? at = null, params int[] teeth) =>
            items.Add(new(topic, EvidenceKind.Conflict, text, date, source, to) { At = at, Teeth = teeth });

        // An allergy that was once recorded and is not in the current history.
        if (history.LastOrDefault() is { } now)
        {
            foreach (var a in history.SelectMany(h => h.Allergies).Distinct(StringComparer.OrdinalIgnoreCase).Where(a => !now.Allergies.Contains(a, StringComparer.OrdinalIgnoreCase)))
            {
                var last = history.Last(h => h.Allergies.Contains(a, StringComparer.OrdinalIgnoreCase));
                var status = now.AllergyStatus switch { AllergyStatus.None => "says no known allergies", AllergyStatus.Known => "does not list it", _ => "has no confirmed allergy status" };
                Conflict(Topics.Allergy, $"Allergy to {a} was recorded on {day(last.RecordedAt)}, but the history of {day(now.RecordedAt)} {status}. Confirm with the patient", day(now.RecordedAt), $"Medical history of {day(last.RecordedAt)}", link($"hist-{last.Id}"), now.RecordedAt);
            }
            if (now.AllergyStatus == AllergyStatus.None)
                foreach (var v in visits.Where(v => v.Notes is { } n && AllergyWord().IsMatch(n) && !NoAllergy().IsMatch(n)))
                    Conflict(Topics.Allergy, "The medical history says no known allergies, but the notes of this visit mention an allergy. Confirm with the patient", day(v.SignedAt ?? v.UpdatedAt), v.SignedAt is { } s ? $"Visit of {day(s)}, {v.Doctor.User.FullName}" : "Your unsigned draft", $"/doctor/visits/{v.Id}", v.SignedAt);
        }

        // A tooth recorded as missing or extracted that later has work or disease on it.
        string[] fits = ["missing", "extraction", "implant", "pontic", "unerupted"];
        foreach (var tooth in events.Select(e => e.Tooth).Distinct())
        {
            var own = events.Where(e => e.Tooth == tooth).ToList();
            var gone = own.FindIndex(e => e.Condition == "missing" || (e.Condition == "extraction" && e.Status == DentalChart.Completed));
            if (gone < 0) continue;
            var later = own.Skip(gone + 1).FirstOrDefault(e => !fits.Contains(e.Condition) && e.VisitId != own[gone].VisitId);
            // After an implant the crown belongs to the implant.
            if (later is null || own.Skip(gone + 1).Any(e => e.Condition == "implant")) continue;
            Conflict(Topics.Finding, $"Tooth {tooth} was recorded as {(own[gone].Condition == "missing" ? "missing" : "extracted")} on {Fmt(own[gone].Date)}, but on {Fmt(later.Date)} the chart has “{later.Label}” on it",
                Fmt(later.Date), $"Visit of {Fmt(later.Date)}, {later.Doctor}", $"/doctor/visits/{later.VisitId}", visits.FirstOrDefault(v => v.Id == later.VisitId)?.SignedAt, tooth);
        }

        // Treated, but the chart still shows the disease: one of the two was not recorded.
        foreach (var caries in items.Where(i => i.Kind == EvidenceKind.Current && i.Teeth.Length == 1 && i.Text.Contains(": Caries", StringComparison.Ordinal)).ToList())
            if (items.FirstOrDefault(i => i.Topic == Topics.Done && i.Teeth.SequenceEqual(caries.Teeth) && i.At >= caries.At && Removes().IsMatch(i.Text)) is { } done)
                Conflict(Topics.Finding, $"The chart still shows caries on tooth {caries.Teeth[0]}, but “{Short(done.Text)}” was performed on {done.Date}. Update the chart if the caries was treated", done.Date ?? "", done.Source, done.Link, done.At, caries.Teeth[0]);

        // Work still planned on a tooth that is gone, and open plans that exclude each other.
        var planned = items.Where(i => i.Kind == EvidenceKind.Planned && i.Teeth.Length == 1 && i.Topic == Topics.Planned).GroupBy(i => i.Teeth[0]);
        foreach (var g in planned)
        {
            var extraction = g.FirstOrDefault(i => i.Text.Contains("extraction", StringComparison.OrdinalIgnoreCase));
            var keep = g.FirstOrDefault(i => Keeps().IsMatch(i.Text));
            if (extraction is not null && keep is not null)
                Conflict(Topics.Planned, $"Two open plans for tooth {g.Key} disagree: “{Short(extraction.Text)}” and “{Short(keep.Text)}”", keep.Date ?? "", keep.Source, keep.Link, keep.At, g.Key);
        }
        static string Short(string s) => s[(s.IndexOf(':') + 1)..].Trim();
        static string Fmt(string iso) => Day(DateOnly.Parse(iso, CultureInfo.InvariantCulture));
    }

    [GeneratedRegex(@"restoration|filling|composite|amalgam|crown\b(?! (?:planning|lengthening))|extraction\b(?! assessment)", RegexOptions.IgnoreCase)]
    private static partial Regex Removes();
    [GeneratedRegex(@"root canal|\brct\b|filling|crown|veneer|endodontic", RegexOptions.IgnoreCase)]
    private static partial Regex Keeps();

    [GeneratedRegex(@"(?:tooth|teeth|سن|ضرس)\s*#?\s*(\d{2})\b", RegexOptions.IgnoreCase)]
    private static partial Regex ToothMention();
    private static int[] TeethIn(string text) => [.. ToothMention().Matches(text).Select(m => int.Parse(m.Groups[1].Value)).Where(Fdi.IsValid).Distinct()];
    private static int[] Tooth(int? t) => t is { } x ? [x] : [];
    private static string Proc(string procedure, int? tooth) => tooth is { } t ? $"{procedure} (tooth {t})" : procedure;
    private static string Med(MedicationEntry m) => string.Join(", ", new[] { m.Name, m.Dose, m.Frequency }.Where(x => !string.IsNullOrWhiteSpace(x)));
}
