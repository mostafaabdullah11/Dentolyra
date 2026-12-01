# 04 — Data Model & API Contracts (Implementation Targets)

These are **semantic contracts**, not instructions to replace existing code with new names. Claude should map them to reusable old code where correct, avoiding schema duplication.

## Minimum entities
| Entity | Essential fields / constraints |
|---|---|
| `User` | ID, staff/patient auth identity, role/permission grants, status |
| `DoctorProfile` | DoctorId, UserId, specialty, active, working hours |
| `Patient` | immutable PatientId, code, name, normalized phone, optional email/DOB, privacy status; no phone uniqueness assumption |
| `PortalIdentityLink` | authenticated PortalAccountId ↔ verified PatientId, verification method, verifiedBy/date, guardian relationship if supported |
| `Appointment` | AppointmentId, PatientId or provisional booking identity, DoctorId, service, start/end UTC and clinic timezone, status, version |
| `AppointmentEvent` | appointment, actor, time, old/new status/time, reason (append-only) |
| `Visit` | VisitId, AppointmentId, PatientId, DoctorId, draft/final status, author, timestamps, version |
| `MedicalHistory` | patient, conditions, allergies with `Unknown` distinct from `None`, verified status, author/date |
| `DiagnosisEntry` | visit, selected complaint/findings/assessment, severity, text notes, doctor confirmation, author/date |
| `ToothFinding` | visit/patient, adult FDI tooth ID, finding code, note, author/date |
| `TreatmentStep` | visit/patient, procedure code, tooth ID if applicable, status, planned follow-up |
| `Prescription` | visit, doctor, patient, medication/instructions clinician-entered, signedAt, publishedAt nullable |
| `Referral` | visit, destination/service, reason, status, publication status |
| `AuditEntry` | actor, action, entity ID, time, reason, redacted detail; immutable |
| `OtpChallenge` | email/account target, secure hash, expiry, usedAt, attempt count, resend control |

**Constraints:** referential integrity; no two active overlapping appointments for same doctor; immutable signed records and event history; server-side concurrency token; patient publication flags default false. Store clinic timezone explicitly, convert correctly.

## Suggested API groups (names flexible)

| Group | Required operations |
|---|---|
| Public | list services/doctors/available slots; begin booking; verify OTP; confirm booking |
| Auth | staff sign-in/out/session; patient OTP request/verify/logout; secure staff provisioning |
| Patients | safe search, create, duplicate candidates, admin update, authorized read |
| Appointments | list/filter, create, change time, cancel with reason, check-in, send to doctor, read current state |
| Doctor queue | read own queue, open assigned visit |
| Clinical | read authorized history/timeline; save diagnosis draft; save tooth findings/treatments; save/edit prescription draft; referral; finalize visit |
| Publishing | explicitly release selected safe summary/care plan/prescription, revoke future visibility when policy allows |
| Patient portal | own identity links, profile, appointments, published care information |

### Invariants
- **No** API automatically turns a booking into a visit, payment, or treatment.
- `POST /booking/confirm` (or equivalent) is idempotent and atomically validates slot, identity state and OTP confirmation; duplicate retry returns the original result.
- Search endpoints must be scoped, pagination-enabled and rate-limited. Avoid enumerable patient identifiers in URLs or responses to unauthenticated users.
- `CompleteVisit` requires doctor permission, matching patient/appointment, reviewed history, clinician-signed assessment, optimistic concurrency; performs status and document commit consistently.
- Public booking responses disclose **minimum necessary information**. An unlinked booking account cannot query prior health data.
- Store medication data as **clinician-entered** values, not inferred or automatically generated prescriptions.

## 3D odontogram contract
- Adult FDI IDs: maxillary `18..11,21..28`; mandibular `48..41,31..38`.
- True rotatable GLB/glTF per-tooth mesh picking (or approved equivalent), zoom/pan/reset; clinical labels must be validated by a dentist.
- Accessible 2D chart and dropdown use the **same ToothFinding API**, no duplicate medical storage.
- Lazy-load 3D; error/fallback state; no unlicensed assets or invented diagnostic imaging.

## Identity link and OTP distinction
`BookingContact` (verified email) is not necessarily an approved `PortalIdentityLink`. Patient can confirm booking and see its reference, but **never historical diagnoses** until a staff-verified link is established.
