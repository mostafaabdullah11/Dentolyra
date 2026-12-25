using System.Text.Json.Nodes;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Api.Services.Records;

/// <summary>
/// A patient's record as an HL7 FHIR R4 (4.0.1) collection bundle, so it can be handed to another system or to the patient.
/// Foundations only: what is written comes from signed visits and the current medical history, terms stay as the dentist
/// wrote them (text, no invented SNOMED or LOINC codes), and teeth carry their FDI (ISO 3950) number. Images are listed, not
/// included. Drafts, AI drafts, internal notes and other people's data are never part of it.
/// </summary>
public static class FhirExport
{
    public const string ContentType = "application/fhir+json; charset=utf-8";
    private const string ToothSystem = "urn:iso:std:iso:3950";
    private const string Ids = "urn:dental-clinic:";

    /// <param name="shared">Only what was shared with the patient (portal), instead of the whole record (treating dentist).</param>
    public static async Task<JsonObject> BundleAsync(ClinicDbContext db, ClinicTime time, Guid patientId, bool shared, CancellationToken ct = default)
    {
        var p = await db.Patients.AsNoTracking().FirstAsync(x => x.Id == patientId, ct);
        var visits = await db.Visits.AsNoTracking().AsSplitQuery().Include(v => v.Doctor).ThenInclude(d => d.User).Include(v => v.ToothFindings).Include(v => v.TreatmentSteps)
            .Include(v => v.Prescriptions).Include(v => v.Referrals).Include(v => v.Completions).Include(v => v.Amendments)
            .Where(v => v.PatientId == patientId && v.Status == VisitStatus.Signed).OrderBy(v => v.SignedAt).ToListAsync(ct);
        var history = await db.MedicalHistory.AsNoTracking().Where(h => h.PatientId == patientId).OrderByDescending(h => h.RecordedAt).ThenByDescending(h => h.Id).FirstOrDefaultAsync(ct);
        var appointments = await db.Appointments.AsNoTracking().Include(a => a.Doctor).ThenInclude(d => d.User).Include(a => a.Service).Where(a => a.PatientId == patientId).OrderBy(a => a.StartsAt).ToListAsync(ct);

        var entries = new JsonArray();
        void Add(string type, Guid id, JsonObject content)
        {
            var resource = new JsonObject { ["resourceType"] = type, ["id"] = id.ToString() };
            foreach (var (key, value) in content.ToList())
            {
                content.Remove(key);
                if (value is not null and not JsonArray { Count: 0 }) resource[key] = value; // FHIR allows no empty lists
            }
            entries.Add(new JsonObject { ["fullUrl"] = $"urn:uuid:{id}", ["resource"] = resource });
        }

        var subject = $"urn:uuid:{p.Id}";
        Add("Patient", p.Id, new()
        {
            ["identifier"] = Arr(new JsonObject { ["system"] = Ids + "chart-number", ["value"] = p.Code }),
            ["name"] = Arr(new JsonObject { ["use"] = "official", ["text"] = p.FullName }),
            ["telecom"] = Arr(new JsonObject { ["system"] = "phone", ["value"] = p.Phone, ["use"] = "mobile" }, p.Email is null ? null : new JsonObject { ["system"] = "email", ["value"] = p.Email }),
            ["birthDate"] = p.DateOfBirth?.ToString("yyyy-MM-dd"),
        });

        var doctors = visits.Select(v => v.Doctor).Concat(appointments.Select(a => a.Doctor)).DistinctBy(d => d.Id).ToDictionary(d => d.Id);
        foreach (var d in doctors.Values)
            Add("Practitioner", d.Id, new()
            {
                ["name"] = Arr(new JsonObject { ["text"] = d.User.FullName }),
                ["qualification"] = Arr(new JsonObject { ["code"] = Text(d.Specialty) }),
            });

        foreach (var a in appointments)
            Add("Appointment", a.Id, new()
            {
                ["identifier"] = Arr(new JsonObject { ["system"] = Ids + "booking-reference", ["value"] = a.Reference }),
                ["status"] = a.Status switch
                {
                    AppointmentStatus.Confirmed => "booked", AppointmentStatus.CheckedIn => "checked-in", AppointmentStatus.WithDoctor => "arrived", AppointmentStatus.Completed => "fulfilled",
                    AppointmentStatus.NoShow => "noshow", _ => "cancelled",
                },
                ["serviceType"] = Arr(Text(a.Service.Name)),
                ["start"] = At(a.StartsAt), ["end"] = At(a.EndsAt), ["created"] = At(a.CreatedAt),
                ["participant"] = Arr(new JsonObject { ["actor"] = Ref(subject, p.FullName), ["status"] = "accepted" }, new JsonObject { ["actor"] = Ref($"urn:uuid:{a.DoctorId}", a.Doctor.User.FullName), ["status"] = "accepted" }),
            });

        // Medical history: the patient sees their own; it is information they gave.
        if (history is not null)
        {
            JsonNode? Recorded() => At(history.RecordedAt);
            if (history.AllergyStatus == AllergyStatus.None)
                Add("AllergyIntolerance", Derived(history.Id, "no-allergy"), new()
                {
                    ["clinicalStatus"] = Coded("http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical", "active"), ["code"] = Text("No known allergy"), ["patient"] = Ref(subject), ["recordedDate"] = Recorded(),
                });
            foreach (var a in history.Allergies)
                Add("AllergyIntolerance", Derived(history.Id, "allergy:" + a), new()
                {
                    ["clinicalStatus"] = Coded("http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical", "active"), ["code"] = Text(a), ["patient"] = Ref(subject), ["recordedDate"] = Recorded(),
                });
            foreach (var c in history.Conditions)
                Add("Condition", Derived(history.Id, "condition:" + c), new()
                {
                    ["category"] = Arr(Coded("http://terminology.hl7.org/CodeSystem/condition-category", "problem-list-item")), ["code"] = Text(c), ["subject"] = Ref(subject), ["recordedDate"] = Recorded(),
                });
            foreach (var m in history.Medications)
                Add("MedicationStatement", Derived(history.Id, "medicine:" + m.Name), new()
                {
                    ["status"] = "active", ["medicationCodeableConcept"] = Text(m.Name), ["subject"] = Ref(subject), ["dateAsserted"] = Recorded(),
                    ["dosage"] = m.Dose is null && m.Frequency is null ? null : Arr(new JsonObject { ["text"] = string.Join(", ", new[] { m.Dose, m.Frequency }.OfType<string>()) }),
                });
        }

        var completedLater = visits.SelectMany(v => v.Completions.Select(c => (c.StepId, Visit: v))).ToLookup(x => x.StepId, x => x.Visit);
        foreach (var v in visits)
        {
            var (encounter, doctor) = (Ref($"urn:uuid:{v.Id}"), $"urn:uuid:{v.DoctorId}");
            Add("Encounter", v.Id, new()
            {
                ["status"] = "finished", ["class"] = new JsonObject { ["system"] = "http://terminology.hl7.org/CodeSystem/v3-ActCode", ["code"] = "AMB", ["display"] = "ambulatory" },
                ["subject"] = Ref(subject), ["participant"] = Arr(new JsonObject { ["individual"] = Ref(doctor, v.Doctor.User.FullName) }),
                ["appointment"] = Arr(Ref($"urn:uuid:{v.AppointmentId}")), ["period"] = new JsonObject { ["start"] = At(v.OpenedAt), ["end"] = At(v.SignedAt ?? v.UpdatedAt) },
                ["reasonCode"] = shared ? null : Arr([.. v.Complaints.Select(c => (JsonNode)Text(c))]),
            });

            if (!shared)
            {
                if (v.Category is { Length: > 0 } category)
                    Add("Condition", Derived(v.Id, "assessment"), new()
                    {
                        ["category"] = Arr(Coded("http://terminology.hl7.org/CodeSystem/condition-category", "encounter-diagnosis")), ["code"] = Text(category), ["severity"] = v.Severity is { Length: > 0 } s ? Text(s) : null,
                        ["bodySite"] = Tooth(v.Tooth), ["subject"] = Ref(subject), ["encounter"] = encounter.DeepClone(), ["recordedDate"] = At(v.SignedAt ?? v.UpdatedAt), ["recorder"] = Ref(doctor),
                    });
                foreach (var f in v.ToothFindings.OrderBy(f => f.Tooth))
                    Add("Observation", f.Id, new()
                    {
                        ["status"] = "final", ["category"] = Arr(Coded("http://terminology.hl7.org/CodeSystem/observation-category", "exam")), ["code"] = Text("Tooth finding"), ["subject"] = Ref(subject), ["encounter"] = encounter.DeepClone(),
                        ["effectiveDateTime"] = At(v.SignedAt ?? v.UpdatedAt), ["performer"] = Arr(Ref(doctor)), ["bodySite"] = Tooth(f.Tooth)?[0]?.DeepClone(), ["valueString"] = f.Finding,
                        ["note"] = f.Note is { Length: > 0 } n ? Arr(new JsonObject { ["text"] = n }) : null,
                    });
                if (v.Notes is { Length: > 0 } || v.Findings.Length > 0 || v.Amendments.Count > 0)
                    Add("ClinicalImpression", Derived(v.Id, "note"), new()
                    {
                        ["status"] = "completed", ["subject"] = Ref(subject), ["encounter"] = encounter.DeepClone(), ["date"] = At(v.SignedAt ?? v.UpdatedAt), ["assessor"] = Ref(doctor), ["summary"] = v.Notes is { Length: > 0 } text ? text : null,
                        ["finding"] = v.Findings.Length == 0 ? null : Arr([.. v.Findings.Select(f => (JsonNode)new JsonObject { ["itemCodeableConcept"] = Text(f) })]),
                        ["note"] = v.Amendments.Count == 0 ? null : Arr([.. v.Amendments.OrderBy(a => a.CreatedAt).Select(a => (JsonNode)new JsonObject { ["time"] = At(a.CreatedAt), ["text"] = $"Correction ({a.Reason}): {a.Text}" })]),
                    });
            }

            foreach (var t in v.TreatmentSteps.Where(t => !shared || t.SharedWithPatient).OrderBy(t => t.CreatedAt))
            {
                var done = t.Status == TreatmentStatus.Completed ? v : completedLater[t.Id].FirstOrDefault();
                if (done is not null)
                    Add("Procedure", t.Id, new()
                    {
                        ["status"] = "completed", ["code"] = Text(t.Procedure), ["subject"] = Ref(subject), ["encounter"] = Ref($"urn:uuid:{done.Id}"), ["performedDateTime"] = At(done.SignedAt ?? done.UpdatedAt),
                        ["performer"] = Arr(new JsonObject { ["actor"] = Ref($"urn:uuid:{done.DoctorId}", done.Doctor.User.FullName) }), ["bodySite"] = Tooth(t.Tooth),
                    });
                else
                    Add("ServiceRequest", t.Id, new()
                    {
                        ["status"] = "active", ["intent"] = "plan", ["code"] = Text(t.Procedure), ["subject"] = Ref(subject), ["encounter"] = encounter.DeepClone(), ["authoredOn"] = At(v.SignedAt ?? v.UpdatedAt), ["requester"] = Ref(doctor), ["bodySite"] = Tooth(t.Tooth),
                    });
            }
            foreach (var r in v.Prescriptions.Where(r => !shared || (r.SharedWithPatient && r.PublishedAt != null)))
                Add("MedicationRequest", r.Id, new()
                {
                    // Whether it is still being taken is not known here.
                    ["status"] = "unknown", ["intent"] = "order", ["medicationCodeableConcept"] = Text(r.Medication), ["subject"] = Ref(subject), ["encounter"] = encounter.DeepClone(), ["authoredOn"] = At(r.SignedAt ?? v.SignedAt ?? v.UpdatedAt), ["requester"] = Ref(doctor),
                    ["dosageInstruction"] = Arr(new JsonObject { ["text"] = r.Instructions }),
                });
            foreach (var r in v.Referrals.Where(r => !shared || r.SharedWithPatient))
                Add("ServiceRequest", r.Id, new()
                {
                    ["status"] = "active", ["intent"] = "order", ["category"] = Arr(Text("Referral")), ["code"] = Text(r.Destination), ["subject"] = Ref(subject), ["encounter"] = encounter.DeepClone(), ["authoredOn"] = At(v.SignedAt ?? v.UpdatedAt), ["requester"] = Ref(doctor),
                    ["reasonCode"] = shared || string.IsNullOrEmpty(r.Reason) ? null : Arr(Text(r.Reason)),
                });
        }

        // Images: what exists and when. The files themselves are downloaded from the clinic system.
        if (!shared)
            foreach (var i in await db.Images.AsNoTracking().Where(i => i.PatientId == patientId && i.RemovedAt == null).OrderBy(i => i.TakenOn).ToListAsync(ct))
                Add("DocumentReference", i.Id, new()
                {
                    ["status"] = "current", ["type"] = Text(i.Kind.ToString()), ["subject"] = Ref(subject), ["date"] = At(i.UploadedAt),
                    ["content"] = Arr(new JsonObject { ["attachment"] = new JsonObject { ["title"] = $"{i.Kind} {i.TakenOn:yyyy-MM-dd} (file kept in the clinic system)", ["creation"] = i.TakenOn.ToString("yyyy-MM-dd") } }),
                });

        return new JsonObject
        {
            ["resourceType"] = "Bundle", ["id"] = Guid.NewGuid().ToString(), ["type"] = "collection", ["timestamp"] = At(time.UtcNow), ["entry"] = entries,
        };
    }

    private static JsonArray Arr(params JsonNode?[] items) => new([.. items.Where(i => i is not null)]);
    private static JsonNode At(DateTimeOffset at) => at.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ", System.Globalization.CultureInfo.InvariantCulture);
    private static JsonObject Text(string text) => new() { ["text"] = text };
    private static JsonObject Coded(string system, string code) => new() { ["coding"] = Arr(new JsonObject { ["system"] = system, ["code"] = code }) };

    private static JsonObject Ref(string reference, string? display = null)
    {
        var r = new JsonObject { ["reference"] = reference };
        if (display is not null) r["display"] = display;
        return r;
    }

    private static JsonArray? Tooth(int? tooth) => tooth is not { } t ? null
        : Arr(new JsonObject { ["coding"] = Arr(new JsonObject { ["system"] = ToothSystem, ["code"] = t.ToString() }), ["text"] = $"Tooth {t} (FDI)" });

    /// <summary>The same source row always gets the same resource id, so two exports can be compared.</summary>
    private static Guid Derived(object source, string what) => new(System.Security.Cryptography.MD5.HashData(System.Text.Encoding.UTF8.GetBytes($"{source}|{what}")));
}
