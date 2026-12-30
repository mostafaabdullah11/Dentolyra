using Clinic.Domain;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Infrastructure;

/// <summary>
/// SYNTHETIC demo data only. Every person, phone and email is fictional (example.test / dentalclinic.test).
/// Appointment dates are relative to the clinic's "today" so the demo always looks current.
/// </summary>
public static class Seeder
{
    public const string DemoPassword = "Demo#Clinic2026";

    public static async Task SeedAsync(ClinicDbContext db, ClinicTime time, FileVault vault, CancellationToken ct = default)
    {
        // Never into a clinic in real use, also not on its first day, when it has no accounts yet.
        if (await GoLive.StageAsync(db, ct) != ClinicStage.New || await db.StaffUsers.AnyAsync(ct)) return;

        var today = time.Today;
        DateTimeOffset At(int dayOffset, int hour, int minute) => time.ToUtc(today.AddDays(dayOffset), new TimeOnly(hour, minute));
        var hash = Passwords.Hash(DemoPassword);

        // ---- Services -------------------------------------------------------------------------
        string[][] svc =
        [
            ["Dental consultation", "An unhurried assessment and a clear plan."],
            ["Cleaning & prevention", "Scaling, polishing and healthy-habit advice."],
            ["Filling", "Tooth-coloured restorations planned with your dentist."],
            ["Root canal consultation", "Evaluation when tooth pain persists."],
            ["Orthodontic consultation", "Braces and aligner options explained."],
            ["Implant consultation", "Planning for missing teeth."],
        ];
        var services = svc.Select((s, i) => new Service { Name = s[0], Description = s[1], SortOrder = i, DurationMinutes = s[0] == "Filling" ? 60 : AppointmentRules.SlotMinutes }).ToList();
        db.Services.AddRange(services);
        Service S(string name) => services.First(s => s.Name == name);

        // ---- Staff ----------------------------------------------------------------------------
        StaffUser Staff(string name, string email, string role, bool provision = false) =>
            new() { FullName = name, Email = email, Role = role, PasswordHash = hash, CanProvisionStaff = provision };

        var layla = Staff("Dr. Layla Ahmed", "layla.ahmed@dentalclinic.test", Roles.Doctor, provision: true);
        var omar = Staff("Dr. Omar Ali", "omar.ali@dentalclinic.test", Roles.Doctor);
        var nada = Staff("Dr. Nada Karim", "nada.karim@dentalclinic.test", Roles.Doctor);
        var sara = Staff("Sara Ahmed", "sara.ahmed@dentalclinic.test", Roles.Reception);
        db.StaffUsers.AddRange(layla, omar, nada, sara);

        var dLayla = new DoctorProfile { User = layla, Specialty = "General Dentistry", Bio = "Check-ups, fillings and preventive care.", Room = "Room 1", WorkDays = 0b1111111 };
        var dOmar = new DoctorProfile { User = omar, Specialty = "Orthodontics", Bio = "Braces, aligners and bite assessment.", Room = "Room 2", WorkDays = 0b1011111 };
        var dNada = new DoctorProfile { User = nada, Specialty = "Oral Surgery", Bio = "Extractions and implant consultations.", Room = "Room 3", WorkDays = 0b0011111, WorkStart = new(10, 0), WorkEnd = new(18, 0), BreakStart = new(14, 0), BreakEnd = new(14, 30) };
        db.Doctors.AddRange(dLayla, dOmar, dNada);

        // ---- Patients -------------------------------------------------------------------------
        Patient P(string code, string name, string phone, string? email, string dob) =>
            new() { Code = code, FullName = name, Phone = phone, Email = email, DateOfBirth = DateOnly.Parse(dob), CreatedBy = sara.Id };

        var maya = P("P-1001", "Maya Hassan", "01000000101", "maya@example.test", "1997-06-14");
        var omarM = P("P-1002", "Omar Maher", "01100000102", "omar@example.test", "1991-01-20");
        var nora = P("P-1003", "Nora Saleh", "01200000103", null, "1990-05-04");
        var youssef = P("P-1004", "Youssef Adel", "01500000104", null, "1984-10-23");
        var nour = P("P-1005", "Nour Sameh", "01000000105", "nour@example.test", "2002-02-07");
        var karim = P("P-1006", "Karim Fawzi", "01100000106", null, "1994-03-10");
        var saraA = P("P-1007", "Sara Amin", "01200000107", "sara.amin@example.test", "1996-08-16");
        // Family sharing: Hana (a child) shares Maya's phone AND email. Her chart must never be reachable by Maya's login.
        var hana = P("P-1008", "Hana Ali", "01000000101", "maya@example.test", "2014-06-10");
        db.Patients.AddRange(maya, omarM, nora, youssef, nour, karim, saraA, hana);

        // ---- Medical history (Unknown ≠ None) -------------------------------------------------
        MedicalHistoryEntry H(Patient p, AllergyStatus status, string[] allergies, string[] conditions, StaffUser by, int daysAgo) =>
            new() { PatientId = p.Id, AllergyStatus = status, Allergies = allergies, Conditions = conditions, RecordedBy = by.Id, RecordedAt = DateTimeOffset.UtcNow.AddDays(-daysAgo) };
        db.MedicalHistory.AddRange(
            H(maya, AllergyStatus.Known, ["Penicillin"], ["No chronic condition recorded"], layla, 260),
            H(omarM, AllergyStatus.None, [], ["Routine dental check-ups"], layla, 170),
            H(nora, AllergyStatus.Known, ["Latex"], ["Previous dental sensitivity"], layla, 88),
            H(karim, AllergyStatus.None, [], ["No chronic condition recorded"], layla, 30),
            H(hana, AllergyStatus.None, [], ["Mixed dentition follow-up"], omar, 60));
        // Youssef, Nour and Sara Amin: no history recorded → shown as "Unknown".

        // ---- Appointments ---------------------------------------------------------------------
        Appointment A(Patient? p, DoctorProfile d, Service s, DateTimeOffset start, AppointmentStatus status, string? reason = null, string source = "Reception") =>
            new()
            {
                Reference = Codes.AppointmentReference(), Patient = p, Doctor = d, Service = s, StartsAt = start,
                EndsAt = start.AddMinutes(AppointmentRules.SlotMinutes), Status = status, Reason = reason, Source = source,
            };

        var todayKarim = A(karim, dLayla, S("Cleaning & prevention"), At(0, 8, 30), AppointmentStatus.Completed, "Routine cleaning");
        var todayMaya = A(maya, dLayla, S("Dental consultation"), At(0, 9, 0), AppointmentStatus.CheckedIn, "Pain in lower right molar");
        var todayOmar = A(omarM, dLayla, S("Cleaning & prevention"), At(0, 9, 30), AppointmentStatus.WithDoctor, "Routine cleaning");
        var todayNora = A(nora, dLayla, S("Dental consultation"), At(0, 10, 30), AppointmentStatus.Confirmed, "Sensitivity with cold drinks");
        var todayYoussef = A(youssef, dLayla, S("Filling"), At(0, 11, 30), AppointmentStatus.Confirmed, "Broken filling");
        var todayNour = A(nour, dOmar, S("Orthodontic consultation"), At(0, 10, 0), AppointmentStatus.Confirmed, "Orthodontic consultation");
        var todaySara = A(saraA, dNada, S("Root canal consultation"), At(0, 13, 0), AppointmentStatus.Cancelled, "Tooth pain");
        todaySara.CancelReason = "Patient requested cancellation";
        var todayHana = A(hana, dOmar, S("Orthodontic consultation"), At(0, 14, 0), AppointmentStatus.Confirmed);
        var tomorrowNour = A(nour, dLayla, S("Dental consultation"), At(1, 11, 30), AppointmentStatus.Confirmed, "Follow-up visit");
        var futureMaya = A(maya, dLayla, S("Filling"), At(7, 10, 30), AppointmentStatus.Confirmed, "Planned restoration");
        // An online booking whose identity Reception has not reviewed yet (no PatientId).
        var onlineBooking = A(null, dLayla, S("Dental consultation"), At(1, 10, 0), AppointmentStatus.Confirmed, "Bleeding gums", "Online");
        onlineBooking.ContactName = "Laila Hassan";
        onlineBooking.ContactPhone = "01000000199";
        onlineBooking.ContactEmail = "laila@example.test";
        var pastMaya1 = A(maya, dNada, S("Cleaning & prevention"), At(-21, 11, 0), AppointmentStatus.Completed);
        var pastMaya2 = A(maya, dOmar, S("Orthodontic consultation"), At(-88, 14, 0), AppointmentStatus.Completed);
        var pastMayaCancelled = A(maya, dLayla, S("Dental consultation"), At(-120, 9, 30), AppointmentStatus.Cancelled);
        pastMayaCancelled.CancelReason = "Schedule conflict";
        var pastYoussefNoShow = A(youssef, dLayla, S("Dental consultation"), At(-6, 12, 0), AppointmentStatus.NoShow);

        foreach (var a in new[] { todayKarim, todayMaya, todayOmar, pastMaya1, pastMaya2 })
        {
            a.CheckedInAt = a.StartsAt.AddMinutes(-10);
            if (a.Status != AppointmentStatus.CheckedIn) a.WithDoctorAt = a.StartsAt;
            if (a.Status == AppointmentStatus.Completed) a.CompletedAt = a.EndsAt;
        }
        (pastMaya1.CheckedOutAt, pastMaya2.CheckedOutAt) = (pastMaya1.EndsAt, pastMaya2.EndsAt);

        var appointments = new[]
        {
            todayKarim, todayMaya, todayOmar, todayNora, todayYoussef, todayNour, todaySara, todayHana,
            tomorrowNour, futureMaya, onlineBooking, pastMaya1, pastMaya2, pastMayaCancelled, pastYoussefNoShow,
        };
        db.Appointments.AddRange(appointments);
        foreach (var a in appointments)
        {
            db.AppointmentEvents.Add(new AppointmentEvent { AppointmentId = a.Id, ActorType = "Seed", Action = "Created", ToStatus = nameof(AppointmentStatus.Confirmed), ToStart = a.StartsAt, At = a.StartsAt.AddDays(-3) });
            if (a.Status != AppointmentStatus.Confirmed)
                db.AppointmentEvents.Add(new AppointmentEvent { AppointmentId = a.Id, ActorType = "Seed", Action = "StatusChanged", FromStatus = nameof(AppointmentStatus.Confirmed), ToStatus = a.Status.ToString(), Reason = a.CancelReason, At = a.StartsAt });
        }

        // ---- Signed past visits (clinical timeline + published care) --------------------------
        Visit Signed(Appointment a, Patient p, DoctorProfile d, string[] complaints, string category, string severity, int? tooth, string[] findings)
        {
            var v = new Visit
            {
                Appointment = a, Patient = p, Doctor = d, Status = VisitStatus.Signed, OpenedAt = a.StartsAt, UpdatedAt = a.EndsAt,
                HistoryReviewedAt = a.StartsAt.AddMinutes(2), Complaints = complaints, Category = category, Severity = severity, Tooth = tooth,
                Findings = findings, SignedAt = a.EndsAt, SignedBy = d.User.Id,
            };
            db.Visits.Add(v);
            return v;
        }

        var v1 = Signed(pastMaya1, maya, dNada, ["Routine check-up"], "Preventive review", "Mild", null, ["Gingival inflammation"]);
        v1.TreatmentSteps.Add(new TreatmentStep { PatientId = maya.Id, Procedure = "Cleaning / scaling", Status = TreatmentStatus.Completed, SharedWithPatient = true });
        v1.TreatmentSteps.Add(new TreatmentStep { PatientId = maya.Id, Procedure = "Composite restoration", Tooth = 46, Status = TreatmentStatus.Planned, SharedWithPatient = true });
        // Structured chart entries (Phase 3): Omar's September visit (v2) is the baseline chart, Nada's November visit (v1) adds to it,
        // so the chart can be compared over time.
        var order = 0;
        ToothFinding C(Patient p, Guid author, DateTimeOffset at, int tooth, string code, string surfaces = "", string status = DentalChart.Existing, string? material = null) => new()
        {
            PatientId = p.Id, Tooth = tooth, Condition = code, Surfaces = surfaces, Status = status, Material = material, AuthorId = author,
            Finding = DentalChart.Describe(tooth, code, surfaces, status, material), CreatedAt = at.AddMicroseconds(order++),
        };
        v1.ToothFindings.AddRange([
            C(maya, nada.Id, pastMaya1.EndsAt, 46, "caries", "MO"),
            C(maya, nada.Id, pastMaya1.EndsAt, 46, "filling", "MO", DentalChart.Planned, "Composite"),
            C(maya, nada.Id, pastMaya1.EndsAt, 47, "sealant", "O", DentalChart.Completed),
        ]);
        v1.Prescriptions.Add(new Prescription
        {
            PatientId = maya.Id, DoctorId = dNada.Id, Medication = "Chlorhexidine 0.12% mouthwash (sample)", Instructions = "Rinse 15 ml twice daily for 7 days",
            SharedWithPatient = true, SignedAt = pastMaya1.EndsAt, PublishedAt = pastMaya1.EndsAt,
        });

        var v2 = Signed(pastMaya2, maya, dOmar, ["Routine check-up"], "Occlusion / orthodontic", "Mild", null, ["No visible abnormality"]);
        v2.TreatmentSteps.Add(new TreatmentStep { PatientId = maya.Id, Procedure = "Preventive follow-up", Status = TreatmentStatus.Completed, SharedWithPatient = true });
        // A private, unshared item: must never appear in the patient portal.
        v2.TreatmentSteps.Add(new TreatmentStep { PatientId = maya.Id, Procedure = "Crown planning", Tooth = 36, Status = TreatmentStatus.Planned, SharedWithPatient = false });
        v2.ToothFindings.AddRange([
            C(maya, omar.Id, pastMaya2.EndsAt, 36, "filling", "O", material: "Amalgam"),
            C(maya, omar.Id, pastMaya2.EndsAt, 16, "rct"),
            C(maya, omar.Id, pastMaya2.EndsAt, 16, "crown", material: "Metal-ceramic"),
            C(maya, omar.Id, pastMaya2.EndsAt, 28, "missing"),
            C(maya, omar.Id, pastMaya2.EndsAt, 21, "wear", "O"),
            C(maya, omar.Id, pastMaya2.EndsAt, 36, "crown", status: DentalChart.Planned, material: "Zirconia"),
        ]);
        // Six-site periodontal charts (Phase 3c): a healthy September baseline and November inflammation (tooth 28 is missing).
        int[] mayaTeeth = [.. Fdi.Adult.Where(t => t != 28)];
        v2.Perio = SeedPerio.Baseline(mayaTeeth);
        v1.Perio = SeedPerio.Inflammation(mayaTeeth);

        var v3 = Signed(todayKarim, karim, dLayla, ["Routine check-up"], "Preventive review", "Mild", null, ["No visible abnormality"]);
        v3.TreatmentSteps.Add(new TreatmentStep { PatientId = karim.Id, Procedure = "Cleaning / scaling", Status = TreatmentStatus.Completed, SharedWithPatient = true });
        v3.Referrals.Add(new Referral { PatientId = karim.Id, Destination = "Orthodontics", Reason = "Crowding of lower incisors (private clinical note)", SharedWithPatient = true });

        // ---- Portal account + staff-verified identity link (Maya only — NOT Hana) ------------
        var mayaAccount = new PortalAccount { Email = "maya@example.test", AppointmentReminders = true };
        db.PortalAccounts.Add(mayaAccount);
        db.PortalLinks.Add(new PortalIdentityLink { PortalAccountId = mayaAccount.Id, Patient = maya, VerifiedByUserId = sara.Id, Relationship = "Self" });

        // ---- Visit templates (demonstration content; needs dentist review) ---------------------
        var now = time.UtcNow;
        VisitTemplate T(string name, string description, TemplateContent content, Guid? owner = null) =>
            new() { Name = name, Description = description, OwnerUserId = owner, Content = content, CreatedAt = now, CreatedBy = layla.Id, UpdatedAt = now, UpdatedBy = layla.Id };
        db.VisitTemplates.AddRange(
            T("Routine check-up", "Recall examination with no complaint.", new TemplateContent
            {
                Complaints = ["Routine check-up"], Findings = ["No visible abnormality"], Category = "Preventive review", Severity = "Mild",
                SoftTissuesNormal = true, Plan = [new("Preventive follow-up", false, "Planned")],
                Notes = "Oral hygiene advice given. Recall as per risk.",
            }),
            T("Caries — composite restoration", "Cavitated caries restored today.", new TemplateContent
            {
                Complaints = ["Tooth pain"], Findings = ["Visible cavity", "Sensitivity to cold"], Category = "Dental caries", Severity = "Moderate",
                Plan = [new("Composite restoration", true, "Completed")],
                Notes = "Local anaesthetic given. Caries removed, composite placed and polished; occlusion checked.",
            }),
            T("Simple extraction with aftercare", "Extraction performed; standard aftercare and analgesia.", new TemplateContent
            {
                Complaints = ["Tooth pain"], Category = "Pulpal condition", Severity = "Severe",
                Plan = [new("Simple extraction", true, "Completed")],
                Prescriptions = [new("Paracetamol 500 mg", "1–2 tablets every 6 hours when needed, maximum 8 tablets in 24 hours")],
                Notes = "Aftercare explained verbally and in writing: bite on gauze, no rinsing for 24 hours, avoid smoking.",
            }),
            T("Periodontal review", "Gingival inflammation with scaling plan.", new TemplateContent
            {
                Complaints = ["Bleeding gums"], Findings = ["Gingival inflammation"], Category = "Periodontal condition", Severity = "Moderate",
                SoftTissuesNormal = true, Plan = [new("Cleaning / scaling", false, "Planned")], Referrals = ["Periodontics"],
            }));

        // ---- 3D scans (Phase 3e): synthetic arches; the November lower scan shows the swollen gum margin of that exam ----
        var baselineDay = time.LocalDate(pastMaya2.EndsAt);
        SeedScans.Add(db, vault, maya.Id, v2.Id, "upper.ply", "upper", baselineDay, omar.Id, pastMaya2.EndsAt);
        SeedScans.Add(db, vault, maya.Id, v2.Id, "lower.ply", "lower", baselineDay, omar.Id, pastMaya2.EndsAt);
        SeedScans.Add(db, vault, maya.Id, v1.Id, "lower-swollen.ply", "lower", time.LocalDate(pastMaya1.EndsAt), nada.Id, pastMaya1.EndsAt, "Gums looked swollen at this visit.");

        // ---- Radiographs (Phase 4): synthetic DICOM projected from the same procedural teeth, matching the chart ----
        if (vault.Configured)
        {
            var novemberDay = time.LocalDate(pastMaya1.EndsAt);
            SeedImages.Add(db, vault, maya, v2.Id, "pa-16", "periapical", [17, 16, 15], baselineDay, omar.Id, pastMaya2.EndsAt.AddMinutes(-20),
                "Root-canal treated 16 under a metal-ceramic crown.");
            SeedImages.Add(db, vault, maya, v2.Id, "pa-36", "periapical", [35, 36, 37], baselineDay, omar.Id, pastMaya2.EndsAt.AddMinutes(-18),
                "Occlusal amalgam on 36.");
            SeedImages.Add(db, vault, maya, v1.Id, "bw-right", "bitewing", [17, 16, 15, 14, 47, 46, 45, 44], novemberDay, nada.Id, pastMaya1.EndsAt.AddMinutes(-15),
                "Mesio-occlusal decay on 46; sealant on 47.");
            SeedImages.Add(db, vault, maya, v1.Id, "bw-left", "bitewing", [27, 26, 25, 24, 37, 36, 35, 34], novemberDay, nada.Id, pastMaya1.EndsAt.AddMinutes(-14),
                "Occlusal amalgam on 36.");
            // Phase 4c: the same right bitewing a year earlier, brought from the previous dentist to the first
            // consultation (no visit here). 46 is sound and 47 unsealed; the film sits differently, as real repeats do.
            SeedImages.Add(db, vault, maya, null, "bw-right-earlier", "bitewing", [17, 16, 15, 14, 47, 46, 45, 44], novemberDay.AddYears(-1), omar.Id, pastMaya2.EndsAt.AddMinutes(-22),
                "From the patient's previous dentist, brought to the first consultation.");
        }

        (await db.BusinessSettings.SingleAsync(ct)).Stage = ClinicStage.Demo;
        db.Audit.Add(new AuditEntry { ActorType = "System", Action = "DemoSeeded", Entity = "Database", Detail = "Synthetic demo data" });
        await db.SaveChangesAsync(ct);
        // Seeded chart numbers are explicit, so new registrations continue after them.
        await db.SyncPatientCodeSequenceAsync(ct);
    }
}
