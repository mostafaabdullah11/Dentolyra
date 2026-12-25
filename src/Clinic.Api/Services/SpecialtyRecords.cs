using System.Globalization;
using System.Text.Json;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services;

/// <summary>
/// One specialty entry of a draft visit as the client sends it. <paramref name="CaseId"/> is chosen by the client when it
/// starts a record, so saving the same draft again never creates a second one. For a record from an earlier visit only
/// the entry is taken; specialty, kind and teeth stay as they were signed.
/// </summary>
public sealed record SpecialtyInput(
    Guid CaseId, string? Specialty, string? Kind, int[]? Teeth, string? Stage, string? Status = null, string? StatusReason = null,
    Dictionary<string, JsonElement>? Values = null, string? Note = null, int? ReviewDays = null);

/// <summary>
/// Saving and reading specialist records (Phase 7). Entries are part of the visit draft: only the visit's dentist writes
/// them, and they are frozen when the visit is signed. Status, stage, review date and awaited work are always worked out
/// from the signed entries, so the record can never disagree with the visits.
/// </summary>
public static class SpecialtyRecords
{
    /// <summary>
    /// Makes the draft's specialty entries match <paramref name="inputs"/>. Returns validation messages, or null when
    /// everything was applied (nothing is applied when there are messages).
    /// </summary>
    public static async Task<string[]?> ApplyAsync(ClinicDbContext db, Visit v, SpecialtyInput[] inputs, Guid authorId, DateTimeOffset now)
    {
        if (inputs.Length > Specialties.MaxEntriesPerVisit) return [$"At most {Specialties.MaxEntriesPerVisit} specialty records in one visit."];
        if (inputs.Select(i => i.CaseId).Distinct().Count() != inputs.Length || inputs.Any(i => i.CaseId == Guid.Empty)) return ["Each specialty record can appear once in a visit."];

        var ids = inputs.Select(i => i.CaseId).ToList();
        var cases = await db.SpecialtyCases.Where(c => ids.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var openingVisits = cases.Values.Select(c => c.VisitId).Distinct().ToList();
        var signed = (await db.Visits.AsNoTracking().Where(x => openingVisits.Contains(x.Id) && x.Status == VisitStatus.Signed).Select(x => x.Id).ToListAsync()).ToHashSet();

        var errors = new List<string>();
        var apply = new List<(SpecialtyInput In, SpecialtyCase Case, bool New, Dictionary<string, JsonElement> Values)>();
        foreach (var i in inputs)
        {
            var existing = cases.GetValueOrDefault(i.CaseId);
            // Another patient's record, or a colleague's unsigned one, is treated as if it did not exist.
            if (existing is not null && (existing.PatientId != v.PatientId || !(existing.VisitId == v.Id || signed.Contains(existing.VisitId))))
            { errors.Add("A specialty record is not available for this patient. Remove it and start again."); continue; }
            var editable = existing is null || existing.VisitId == v.Id;
            var def = Specialties.Find(existing is null ? i.Specialty : existing.Specialty);
            if (def is null) { errors.Add("Choose a listed specialty."); continue; }
            var kind = editable ? i.Kind ?? "" : existing!.Kind;
            var teeth = editable ? Specialties.SortTeeth(i.Teeth) : existing!.Teeth;
            var title = $"{def.Label}, {Specialties.Title(kind.Length > 0 ? kind : "new record", teeth)}";
            if (editable && Specialties.ValidateCase(def, kind, teeth) is { } problem) { errors.Add($"{title}: {problem}"); continue; }
            if (!def.StagesOf(kind).Contains(i.Stage)) errors.Add($"{title}: Choose a listed stage.");
            if (i.Status is not null && !SpecialtyStatus.All.Contains(i.Status)) errors.Add($"{title}: Choose Active, Completed or Stopped.");
            if ((i.StatusReason?.Length ?? 0) > Specialties.MaxReason) errors.Add($"{title}: The reason is limited to {Specialties.MaxReason} characters.");
            if ((i.Note?.Length ?? 0) > Specialties.MaxNote) errors.Add($"{title}: The note is limited to {Specialties.MaxNote} characters.");
            if (i.ReviewDays is < 1 or > Specialties.MaxReviewDays) errors.Add($"{title}: Choose a review within one year.");
            var fieldErrors = new Dictionary<string, string>();
            var values = Specialties.Clean(def, kind, i.Values, fieldErrors);
            errors.AddRange(fieldErrors.Values.Select(m => $"{title}: {m}"));
            var c = existing ?? new SpecialtyCase { Id = i.CaseId, PatientId = v.PatientId, Specialty = def.Id, VisitId = v.Id, OpenedBy = authorId, OpenedAt = now };
            if (existing is not null && existing.VisitId == v.Id && i.Specialty is not null && i.Specialty != existing.Specialty) { errors.Add($"{title}: The specialty of a record cannot change. Remove it and start a new one."); continue; }
            apply.Add((i, c, existing is null, values));
        }
        if (errors.Count > 0) return [.. errors];

        // One running record per treatment: a second one would split the history of the same tooth in two.
        var started = apply.Where(a => a.Case.VisitId == v.Id).ToList();
        if (started.Count > 0)
        {
            string Key(string specialty, string kind, IEnumerable<int> teeth) => $"{specialty}|{kind}|{string.Join(",", teeth)}";
            var own = started.GroupBy(a => Key(a.Case.Specialty, a.In.Kind!, Specialties.SortTeeth(a.In.Teeth))).FirstOrDefault(g => g.Count() > 1);
            if (own is not null) return [$"{own.First().In.Kind}: This visit already has the same record. Use one of them."];
            var closedHere = apply.Where(a => (a.In.Status ?? SpecialtyStatus.Active) != SpecialtyStatus.Active).Select(a => a.Case.Id).ToHashSet();
            var running = (await LoadAsync(db, v.PatientId, v.Id)).Where(r => r.Status == SpecialtyStatus.Active && !closedHere.Contains(r.Case.Id))
                .ToDictionary(r => r.Case.Id, r => Key(r.Case.Specialty, r.Case.Kind, r.Case.Teeth));
            if (started.FirstOrDefault(a => running.ContainsValue(Key(a.Case.Specialty, a.In.Kind!, Specialties.SortTeeth(a.In.Teeth)))) is { In: not null } twice)
                return [$"{Specialties.Title(twice.In.Kind!, Specialties.SortTeeth(twice.In.Teeth))}: This record is already running from an earlier visit. Continue it instead."];
        }

        foreach (var gone in v.SpecialtyEntries.Where(e => !ids.Contains(e.CaseId)).ToList())
        {
            db.SpecialtyEntries.Remove(gone);
            if (gone.Case.VisitId == v.Id) db.SpecialtyCases.Remove(gone.Case); // opened here, so nothing else refers to it
        }
        var n = 0;
        foreach (var (i, c, isNew, values) in apply)
        {
            if (c.VisitId == v.Id) (c.Kind, c.Teeth) = (i.Kind!, Specialties.SortTeeth(i.Teeth));
            if (isNew) db.SpecialtyCases.Add(c);
            var entry = v.SpecialtyEntries.FirstOrDefault(e => e.CaseId == c.Id);
            if (entry is null)
            {
                entry = new SpecialtyEntry { CaseId = c.Id, Case = c, VisitId = v.Id, PatientId = v.PatientId, CreatedAt = now.AddMicroseconds(n) };
                db.SpecialtyEntries.Add(entry);
            }
            n++;
            entry.AuthorId = authorId;
            entry.Stage = i.Stage!;
            entry.Status = i.Status ?? SpecialtyStatus.Active;
            entry.StatusReason = entry.Status == SpecialtyStatus.Active ? null : Trim(i.StatusReason);
            entry.Values = values;
            entry.Note = Trim(i.Note);
            entry.ReviewDays = i.ReviewDays;
            entry.UpdatedAt = now;
        }
        return null;
    }

    static string? Trim(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>What still has to be recorded before the visit can be signed.</summary>
    public static IEnumerable<string> Missing(Visit v) =>
        v.SpecialtyEntries.OrderBy(e => e.CreatedAt).SelectMany(e =>
        {
            var def = Specialties.Find(e.Case.Specialty)!;
            return Specialties.Missing(def, e.Case, e).Select(m => $"{Specialties.Title(e.Case.Kind, e.Case.Teeth)}: {m}");
        });

    /// <summary>Invasive specialist care in this visit, for the safety rules.</summary>
    public static List<string> Invasive(Visit v) =>
        [.. v.SpecialtyEntries.Select(e => Specialties.Invasive(Specialties.Find(e.Case.Specialty)!, e.Case, e)).OfType<string>().Distinct()];

    // ---------------- Reading ----------------

    public sealed record EntryAt(SpecialtyEntry Entry, DateTimeOffset At, bool Draft, Guid DoctorId, string Doctor);

    /// <summary>A record with its entries, oldest first. Everything but a draft entry is signed.</summary>
    public sealed record Record(SpecialtyCase Case, SpecialtyDef Def, List<EntryAt> Entries)
    {
        IEnumerable<EntryAt> Signed => Entries.Where(e => !e.Draft);
        public EntryAt? Last => Signed.LastOrDefault();
        /// <summary>The last signed word on the treatment; a record that exists only in a draft is active.</summary>
        public string Status => Last?.Entry.Status ?? SpecialtyStatus.Active;
        /// <summary>When the last entry was written and in how many days to review. Counted in calendar days by the caller: adding days to an instant moves the date across a change to summer time.</summary>
        public (DateTimeOffset At, int Days)? Review => Last is { Entry.ReviewDays: { } days } last && last.Entry.Status != SpecialtyStatus.Stopped ? (last.At, days) : null;
        public List<Specialties.Awaited> Awaiting => Status == SpecialtyStatus.Stopped ? [] : Specialties.AwaitedFrom(Def, Signed.Select(e => e.Entry));
    }

    static IQueryable<EntryRow> Rows(ClinicDbContext db) =>
        db.SpecialtyEntries.AsNoTracking()
            .Join(db.Visits, e => e.VisitId, v => v.Id, (e, v) => new EntryRow { Entry = e, Case = e.Case, Status = v.Status, SignedAt = v.SignedAt, DoctorId = v.DoctorId, DoctorUserId = v.Doctor.UserId, Doctor = v.Doctor.User.FullName });

    sealed class EntryRow
    {
        public SpecialtyEntry Entry { get; init; } = null!;
        public SpecialtyCase Case { get; init; } = null!;
        public VisitStatus Status { get; init; }
        public DateTimeOffset? SignedAt { get; init; }
        public Guid DoctorId { get; init; }
        public Guid DoctorUserId { get; init; }
        public string Doctor { get; init; } = "";
    }

    static List<Record> Group(IEnumerable<EntryRow> rows) =>
        [.. rows.GroupBy(r => r.Case.Id).Select(g => new Record(g.First().Case, Specialties.Find(g.First().Case.Specialty)!,
                [.. g.OrderBy(r => r.SignedAt ?? DateTimeOffset.MaxValue).Select(r => new EntryAt(r.Entry, r.SignedAt ?? r.Entry.UpdatedAt, r.Status == VisitStatus.Draft, r.DoctorId, r.Doctor))]))
            .Where(r => r.Def is not null).OrderBy(r => r.Status == SpecialtyStatus.Active ? 0 : 1).ThenByDescending(r => r.Entries[^1].At)];

    /// <summary>
    /// A patient's records from signed visits, plus the viewer's own drafts when <paramref name="viewerUserId"/> is given.
    /// Active ones first. <paramref name="excludeVisitId"/> leaves one visit out (the one being written).
    /// </summary>
    public static async Task<List<Record>> LoadAsync(ClinicDbContext db, Guid patientId, Guid? excludeVisitId = null, Guid? viewerUserId = null, CancellationToken ct = default) =>
        Group(await Rows(db).Where(r => r.Entry.PatientId == patientId && r.Entry.VisitId != excludeVisitId && (r.Status == VisitStatus.Signed || r.DoctorUserId == viewerUserId)).ToListAsync(ct));

    /// <summary>Records in which this doctor has the last signed entry: their work list.</summary>
    public static async Task<List<Record>> LastSeenByAsync(ClinicDbContext db, Guid doctorId)
    {
        var mine = db.SpecialtyEntries.Where(e => db.Visits.Any(v => v.Id == e.VisitId && v.DoctorId == doctorId && v.Status == VisitStatus.Signed)).Select(e => e.CaseId);
        return [.. Group(await Rows(db).Where(r => r.Status == VisitStatus.Signed && mine.Contains(r.Entry.CaseId)).ToListAsync()).Where(r => r.Last!.DoctorId == doctorId)];
    }

    static object AwaitedDto(Specialties.Awaited a) => new { a.Label, sent = a.Sent.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), due = a.Due?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) };

    static object EntryFields(SpecialtyCase c, SpecialtyEntry e, SpecialtyDef def, Guid visitId, string? date, string? doctor, bool draft) => new
    {
        caseId = c.Id, c.Specialty, specialtyLabel = def.Label, c.Kind, c.Teeth, title = Specialties.Title(c.Kind, c.Teeth),
        openedHere = c.VisitId == visitId, visitId, date, doctor, draft,
        e.Stage, e.Status, statusReason = e.StatusReason ?? "", e.Values, note = e.Note ?? "", e.ReviewDays,
        lines = Specialties.Lines(def, e),
    };

    /// <summary>The specialty entries of one visit, in the order the dentist added them.</summary>
    public static IEnumerable<object> VisitEntries(Visit v) =>
        v.SpecialtyEntries.OrderBy(e => e.CreatedAt).Select(e => EntryFields(e.Case, e, Specialties.Find(e.Case.Specialty)!, v.Id, null, null, v.Status == VisitStatus.Draft));

    public static object Dto(Record r, ClinicTime time) => new
    {
        id = r.Case.Id, r.Case.Specialty, specialtyLabel = r.Def.Label, r.Case.Kind, r.Case.Teeth, title = Specialties.Title(r.Case.Kind, r.Case.Teeth),
        status = r.Status,
        stage = (r.Last ?? r.Entries[^1]).Entry.Stage,
        openedOn = time.LocalDate(r.Entries[0].At).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        // Nothing is signed yet: only the viewer's own draft knows about it.
        draftOnly = r.Last is null,
        reviewDue = r.Review is { } review ? time.LocalDate(review.At).AddDays(review.Days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : null,
        awaiting = r.Awaiting.Select(AwaitedDto),
        entries = r.Entries.Select(e => EntryFields(r.Case, e.Entry, r.Def, e.Entry.VisitId, time.LocalDate(e.At).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), e.Doctor, e.Draft)),
    };
}
