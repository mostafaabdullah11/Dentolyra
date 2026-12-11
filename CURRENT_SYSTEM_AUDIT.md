# Dental Clinic — Current System Audit

**Audit date:** 2026-12-11.
**Method:** I read the source code, schema, configuration, scripts and tests directly. I also re-ran the automated test suites on the date of the audit (see §16). Earlier reports (`README.md`, `docs/ACCEPTANCE.md`) were checked against the code, not taken as given.
**Scope:** only the university **Dental Clinic** project. The separate DAWOOD Clinic project (`D:\clinical project`) was not opened, inspected or changed. Nothing in this repository depends on it.
**Privacy:** this report contains no passwords, keys or real patient data. All people named in the system are synthetic.

---

## 0. Identification

| Item | Value |
|---|---|
| Product name (exact) | **Dental Clinic** |
| Repository path | `D:\junior\Clinical informatics\Dental-Clinical-System\Dental_Clinic_Claude_Starter` |
| VCS | Local git only. Branch `master`, **no remote configured** |
| Current commit | `e98a2029a08e48c9343bcab8119a9ab6581f8148`, "AI clinical assistant (local model), primary dentition, presentation readiness" (2026-12-04) |
| Working tree | Clean (apart from this report) |
| History | 9 commits: Phase 0 (`3b9d7d6`) → Phase 7 (`43e2dfc`) → AI/presentation (`e98a202`) |
| Deployment status | **Not deployed anywhere.** The system runs only as a local demo on one Windows laptop, using `start-demo.ps1` (web on `localhost:5273`, API on `localhost:5080`). The demo was **not running** when the audit started. There is no server, cloud, container image, domain or HTTPS setup. |
| Size | 189 tracked files. About 3,200 lines of C# in the backend (excluding migrations and tests) and about 8,700 lines of TypeScript/CSS in the frontend (excluding tests). |
| Data | Synthetic only. The seed uses reserved `.test` / `example.test` addresses. |

### Status vocabulary used below
- **Real:** implemented end to end (UI → API → PostgreSQL) and exercised by automated tests.
- **Partial:** works, but has a clear functional gap noted beside it.
- **Simulated:** works only as a stand-in for a production service (for example, the development mailbox).
- **Placeholder:** appears in the UI or data model but has no behaviour.
- **Missing:** no code exists.

---

## Executive summary

Dental Clinic is a working **modular monolith**. It has three roles (Doctor, Reception, Patient) and covers this flow end to end:

1. Online or reception booking.
2. Identity confirmation and check-in.
3. Handoff to the doctor.
4. Structured visit documentation: history, guided diagnosis, FDI tooth chart (3D/2D), treatment plan, prescription, referral.
5. Sign-off with immutable records and amendments.
6. A patient portal limited to items the doctor shared.
7. A local, doctor-approved AI documentation assistant.

Security fundamentals are solid. Sessions are server-validated, a CSRF header is required, OTP codes are hashed, booking concurrency is enforced in the database, and every role check runs on the server.

Compared with a full commercial dental practice system, the scope is **deliberately narrow**. These modules have **no code**:
- tooth-surface charting
- periodontal charting
- imaging/X-rays/documents
- billing/finance
- inventory
- laboratory orders
- reporting/analytics
- outbound reminders/SMS
- backups
- production deployment

There is also **no real email provider**, so patient sign-in and online booking cannot work outside the local demo yet. This is the most important production gap (§12).

Test status on the audit date:

| Suite | Result |
|---|---|
| Backend integration | **55/55** |
| Web unit/component | **45/45** |
| Browser E2E (real API, PostgreSQL and AI model) | **19/19** |

---

## 1. Architecture and technology stack

| Layer | Technology (exact versions from project files) | Location |
|---|---|---|
| Frontend | React 19.3, react-router 8.5, TypeScript 7.0, Vite 8.4 | `apps/web/` |
| 3D chart | three.js 0.187, lazy-loaded | `apps/web/src/features/odontogram/` |
| API | ASP.NET Core minimal API, .NET 10 (`net10.0`; SDK pinned by `global.json` to 10.0.100 with `rollForward: latestFeature`) | `src/Clinic.Api/` |
| Domain | Plain C# entities and rules (roles, appointment states, FDI) | `src/Clinic.Domain/` |
| Data access | EF Core 10 + Npgsql 10.0.4, 2 migrations | `src/Clinic.Infrastructure/` |
| Database | PostgreSQL (18.6 installed locally; CI uses 17) | role `dental_clinic`; databases `dental_clinic_dev`, `_test`, `_e2e` |
| AI | LLamaSharp 0.30.0 (CPU backend) running Qwen2.5-1.5B-Instruct GGUF Q4_K_M in-process | `src/Clinic.Api/Services/Assistant/`, `models/` (git-ignored) |
| Tests | xUnit 2.9 + WebApplicationFactory; Vitest 5.1 + Testing Library; Playwright 1.65 (Edge locally, Chromium in CI) | `tests/`, `apps/web/src/test/`, `apps/web/e2e/` |
| CI | GitHub Actions workflow (api, web and e2e jobs) | `.github/workflows/ci.yml`, **never executed** (no remote) |

**Shape:**
- The browser talks only to the API.
- In the demo, `vite preview` proxies `/api` and `/dev` to the API, so cookies stay same-origin.
- The API owns all authorization, reads and writes PostgreSQL, and hosts the AI model in-process.
- There is no CORS (by design), no message queue, no background jobs and no file storage.

**Time handling:**
- All times are stored in UTC and shown in clinic-local time, Africa/Cairo (`src/Clinic.Domain/ClinicTime.cs`).
- A development-only shifted clock (`Dev:ClockStartsAt`) exists for E2E tests. It is refused outside Development (`Program.cs`).

**Limitations:**
- Single instance only. Rate limits and the dev mailbox are in-memory.
- Data-protection keys are stored as plain files under `%LOCALAPPDATA%\DentalClinic\keys`.
- There is no production hosting of the SPA. The demo serves it with `vite preview`.

---

## 2. Users, roles and permissions

| Feature | Status | Notes |
|---|---|---|
| Exactly three roles (Doctor, Reception, Patient) | Real | `src/Clinic.Domain/Roles.cs`. DB check `ck_staff_role` allows only Doctor/Reception for staff. Patients are separate portal accounts |
| Staff sign-in (email + password) | Real | PBKDF2-SHA256 with 210,000 iterations (`Security.cs`). Generic errors. Lockout after repeated failures |
| Patient sign-in (email + one-time code) | Real in the demo; **simulated delivery** | Codes go to the dev mailbox. No production email provider exists (§12) |
| Server-side sessions | Real | `AuthSession` row checked on every request. Logout revokes it. Staff sessions last 10 h, patient sessions 60 min, with no sliding expiry |
| Policies | Real | `DoctorOnly`, `ReceptionOnly`, `PatientOnly`, `Staff`, `StaffProvisioning`. The fallback policy requires authentication (`Auth/AuthSetup.cs`) |
| CSRF protection | Real | `X-Requested-With: DentalClinic` is required on unsafe `/api` calls. The cookie is SameSite=Strict and HttpOnly |
| Rate limits | Real (in-memory) | auth, otp, public and search policies (`Program.cs`) |
| Staff provisioning | Partial | Only a doctor with the `CanProvisionStaff` flag can list and create staff (`/api/staff`, Doctor → Team page) |
| Staff deactivate / edit / password change / password reset | **Missing** | `StaffUser.Active` exists and is checked at login, but no endpoint or UI changes it. Temporary passwords are never forced to change |
| MFA for staff | Missing | |
| Per-doctor patient access | Real, broad | A doctor may open a patient's record if they have **any** appointment with that patient, including a future one not yet attended (`Clinical.CanAccessPatient`) |
| Audit log | Real (write-only) | `AuditEntry` records logins, record views, edits, signing and AI actions, without clinical text. **No UI or API to read it** |

**Tests:**
- `AuthTests.cs` has 17 tests: role matrix, CSRF, lockout, session expiry and revocation, OTP, provisioning, audit, and environment safety.
- E2E `02` and `05`.

---

## 3. Patient management and electronic medical record

| Feature | Status | Notes |
|---|---|---|
| Patient registration (Reception) | Real | Name, Egyptian mobile (010/011/012/015), optional email and DOB. Immutable GUID plus a `P-####` chart code |
| Duplicate handling | Real | A shared phone needs explicit confirmation. An exact name+phone match is blocked. No auto-merge |
| Patient search | Real | Reception searches name, code, phone and email. Doctors see only their own patients, without contact details |
| Edit contact details | Partial | Reception can change phone and email only. **Name and DOB cannot be corrected** after registration |
| Patient merge / archive / delete | Missing | |
| Medical history | Real | Allergy status is Known/None/Unknown, and Unknown is never shown as "none". Allergies, conditions and notes are stored. History is append-only, so every version is kept (`MedicalHistoryEntry`) |
| Patient record view (Doctor) | Real | History, visits (signed ones, plus the doctor's own drafts), appointments and amendments. Each view is audited |
| Clinical lists (complaints, findings, assessments, procedures, allergies, conditions) | **Demonstration content** | Hard-coded in `apps/web/src/features/visit/visitDraft.ts` and marked "require dentist review". No coding standard (ICD/SNOMED/CDT) |
| Family / guardian links | Real | Portal links carry Self or Guardian. A shared family email reaches only the charts Reception has linked |
| Medical alerts beyond allergies | Partial | Conditions such as anticoagulant therapy or pregnancy are recorded and shown, but no alerting rules exist |

**Key files:**
- `src/Clinic.Api/Endpoints/StaffEndpoints.cs` (patients)
- `ClinicalEndpoints.cs` (record, history)
- `apps/web/src/pages/reception/ReceptionPages.tsx`
- `pages/doctor/DoctorPages.tsx`

**Tests:**
- API: duplicate handling, history versions, privacy.
- Web: shared-phone confirmation, unknown allergies.
- E2E `01` and `07`.

---

## 4. Appointments and reception workflows

| Feature | Status | Notes |
|---|---|---|
| Public online booking | Real | Dentist and service → free slots from the server → contact details → email code → confirmed reference. Booking requests expire after 20 min. Confirmation is idempotent |
| Double-booking prevention | Real | Partial unique index `ux_appointments_active_slot` on (doctor, start) for active statuses. A conflict returns alternatives. Tested with parallel requests |
| Optimistic concurrency | Real | PostgreSQL `xmin` row version on appointments and visits. A stale write gets 409 |
| Reception calendar / today board | Real | Filters by doctor and status. Walk-in booking can use the slot currently running |
| Check-in with identity confirmation | Real | An online booking has no `PatientId` until Reception attaches a verified chart |
| Send to doctor / no-show / cancel / reschedule | Real | A state machine (`AppointmentTransitions`) controls changes. Reasons are required. Every change is kept in `AppointmentEvent` |
| Reception follow-ups | Real | Lists unlinked online bookings, lapsed cancellations and no-shows to rebook, and referral destinations (never the clinical reason) |
| Doctor availability | Partial | Weekly pattern per doctor: working days, start/end and one break. **No holidays, leave, per-date exceptions or clinic closures** |
| Appointment length | Partial | Fixed 30-minute slot for every service. No per-service duration, no chairs/rooms, no multi-slot procedures |
| Waiting list, recall scheduling, overbooking | Missing | |
| Reminders (SMS, email, WhatsApp) | Missing | See §12 |

**Key files:**
- `PublicEndpoints.cs`
- `StaffEndpoints.cs` (`AppointmentEndpoints`)
- `Services/CoreServices.cs` (`Scheduling`)
- `apps/web/src/features/booking/`
- `features/reception/ReceptionDialogs.tsx`

**Tests:**
- `SchedulingTests.cs` (9 tests).
- E2E `01`, `03` (booking race) and `07`.

---

## 5. Doctor workspace and diagnosis

| Feature | Status | Notes |
|---|---|---|
| Today queue | Real | Checked-in and handed-over patients, with allergy and unknown-history reminders |
| Visit lifecycle | Real | A visit opens only after Reception hands the patient over. One visit per appointment (unique index) |
| Visit steps | Real | History & allergies → Guided Diagnosis → Dental chart → Treatment plan → Prescription/referral → Review & sign |
| Guided Diagnosis | Real | Chip and dropdown selection: chief complaints, findings, assessment category, severity (Mild/Moderate/Severe/Uncertain) and tooth. **No automated diagnosis** |
| Draft autosave and recovery | Real | Server draft with version check. The draft is recovered after reload or leaving. Drafts are private to their author |
| Sign-off | Real | Blocked (422) until history is reviewed, there is at least one complaint, an assessment is chosen and the doctor confirms. On signing, the visit becomes immutable and the appointment completes in the same transaction |
| Amendments | Real | Dated and attributed, and the signed record never changes. **Any doctor with access to the patient can amend, not only the author.** This is a policy choice worth reviewing |
| Free-text clinical notes | Partial | One notes field, limited to 800 characters. No templates |
| Doctor follow-ups | Real | Lists open drafts and planned treatment steps from signed visits |
| Clinical decision support | Missing | Only the AI documentation aid exists (§11) |

**Key files:**
- `ClinicalEndpoints.cs`
- `apps/web/src/features/visit/VisitWorkspace.tsx`
- `VisitSteps.tsx`
- `visitDraft.ts`

**Tests:**
- API: draft/sign/amend, handoff, draft privacy.
- Web: sign blockers and read-only signed visits.
- E2E `01` and `04`.

---

## 6. 2D/3D odontogram and tooth-surface charting

| Feature | Status | Notes |
|---|---|---|
| FDI numbering, permanent 11–48 | Real | Validated in the UI, the API (`Fdi.IsValid`) and the DB check constraint `ck_tooth_fdi` |
| FDI numbering, primary 51–85 | Real | Same validation |
| 3D odontogram | Real; **simplified anatomy** | Procedurally generated per-tooth meshes. Rotate, zoom, pan and click to select. Lazy-loaded. **Permanent teeth only.** Not a diagnostic image (`Odontogram3D.tsx`) |
| 2D chart | Real | Keyboard accessible: one tab stop, arrow keys. Permanent (32 teeth) and primary (20 teeth) layouts (`components/domain/ToothChart.tsx`) |
| Dentition switch | Real | Permanent/primary. Defaults to primary when the patient is under 6 or has primary findings. Primary mode always uses 2D |
| Tooth findings | Partial | **One finding per tooth per visit**, from 5 demonstration labels plus an optional note. Previous visits' findings are shown as history |
| Tooth surfaces (M/O/D/B/L, I) | **Missing** | No surface field in `ToothFinding`, the API or the UI |
| Charting conventions (colour legend for restorations, missing, implants, crowns, etc.) | Missing | Only a few text labels |
| Mixed dentition in one view | Missing | It is either permanent or primary |
| Charting over time (base chart and treatment status per tooth) | Missing | No persistent per-tooth state. Each visit stores its own findings |

**Tests:**
- Web: FDI layout and keyboard navigation for both dentitions.
- E2E `06` (3D render and rotation, WebGL fallback to 2D) and `08` (primary finding on 84 persisted).

---

## 7. Periodontal charting

**Missing.** There are no probing depths, recession, bleeding on probing, mobility, furcation or plaque indices, and no perio chart UI. The only periodontal items are the catalogue label "Periodontal condition", the finding "Gingival inflammation" and the referral destination "Periodontics".

---

## 8. Treatment planning and specialties

| Feature | Status | Notes |
|---|---|---|
| Treatment steps within a visit | Real | Procedure from a demonstration list of 7, an optional FDI tooth, Planned/Completed, and per-item "shared with patient" |
| Cross-visit treatment plan | Partial | Planned steps from signed visits appear in the doctor's follow-ups. **They cannot be marked completed later.** Status is editable only inside the draft that created them. No phases, alternatives, consent or sequencing |
| Cost estimates / treatment acceptance | Missing | No finance module (§13) |
| Procedure coding (CDT/ICD-10/SNOMED) | Missing | Plain text labels |
| Referrals | Real | Destination from a list of 5, a clinical reason visible to doctors only, and optional sharing. Reception sees only the destination and can mark the referral arranged |
| Specialties | Partial | Only a `Specialty` text field on the doctor profile (seed: General Dentistry, Orthodontics, Oral Surgery), used to filter the public dentist list. No specialty-specific workflows (ortho, endo, implant, prosthodontics) |

---

## 9. Imaging, X-rays and documents

**Missing.** There is:
- no file upload or file storage
- no DICOM viewer or X-ray/photo attachment
- no consent forms or scanned documents
- no PDF generation

"Radiographic finding" is only a catalogue label, and "Imaging review" is only a referral destination.

---

## 10. Prescriptions and clinical safety

| Feature | Status | Notes |
|---|---|---|
| Prescription entry | Real | Free-text medication (max 200 characters) and instructions (max 400). Optional per visit. Signed with the visit. Published to the portal only if shared |
| Allergy visibility while prescribing | Real | An allergy banner stays visible on the prescription step and in the visit identity bar. "Unknown" is shown explicitly |
| Drug database, dose calculation, interaction or allergy cross-checking | **Missing** | The UI states this explicitly: "No automated dosage, interaction or allergy checking is performed" (`VisitSteps.tsx`) |
| Printable / e-prescription | Missing | No print stylesheet and no PDF |
| Clinical safety rules | Real | Sign blockers, identity confirmation before signing, immutability after signing, draft privacy, history review required |
| AI never prescribes | Real (flag, not block) | The prompt forbids medication. Any medication wording in AI output is shown to the doctor as a safety warning |

---

## 11. AI assistant — models, capabilities and limitations

| Aspect | Facts from the code |
|---|---|
| Model | Qwen2.5-1.5B-Instruct, GGUF Q4_K_M (Apache-2.0, about 1.1 GB). Downloaded and SHA-256-verified by `setup-ai-model.ps1` into `models/` (git-ignored). The file is present on this machine |
| Runtime | In-process llama.cpp through LLamaSharp 0.30 on the **CPU only** (`GpuLayerCount = 0`). Lazy load. **One generation at a time** (semaphore, 3-minute wait). Temperature 0.2, seed 42, up to 700 tokens, 4,096-token context (`LocalModel.cs`) |
| Output control | GBNF grammar forces a fixed JSON shape: `summary`, `subjective`, `objective`, `assessment`, `plan`, `missingInformation[]`, `suggestedQuestions[]`. An unparseable answer returns 502 and nothing is saved |
| Inputs | **Documented and not-yet-documented facts** built from the visit: age, allergy status, conditions, history review, reason, complaints, findings, assessment, severity, tooth chart, planned steps, notes and up to 5 previous signed visits. **No name, phone, email, DOB or patient code** is sent (tested) |
| Post-processing (rule-based, labelled as not AI) | Drops "missing information" items that refer to documented fields. Removes duplicate questions. Flags medication or diagnostic wording, and plan or assessment text the doctor never entered (`ClinicalAssistant.cs`) |
| Workflow | Generate → edit → **Approve & save**, or Discard. The raw model answer is kept for audit, and approval records who approved and whether it was edited. A new generation replaces older unapproved drafts |
| Permissions | Visit author only, draft visits only. A signed visit returns 409. Reception and patients get 403 |
| Not installed | The API returns 503 and the UI says "AI assistant not available". **No simulated output exists outside tests** (`FakeAssistantModel` lives only in `tests/`) |
| Performance | About 9–36 s per generation measured on an i7-13620H laptop CPU. The GPU is not used |
| Where the approved note goes | It is shown on the Review step as "Approved AI-assisted note" and stored in `AssistantNotes`. **It is not merged into the visit's structured fields, and it is not shown in the portal** |
| Limitations | A small 1.5B model: its wording can be imprecise, and it has earlier copied prompt headings or invented a plan (both now caught by the checks above). English only. No retrieval of clinical guidelines. No evaluation dataset or quality metrics. In a published deployment the model path resolves relative to the repository layout (`ContentRoot/../..`), so `Assistant:ModelPath` must be set to an absolute path |

**Tests:**
- `AssistantTests.cs` (13): workflow, 503/502, flags, permissions, parser and validation.
- Web (2).
- E2E `08` runs the **real model**, and skips with a stated reason if the file is absent.

---

## 12. Patient portal and communications

| Feature | Status | Notes |
|---|---|---|
| Portal sign-in | Real (demo delivery) | Email + 6-digit code. The code is stored as an HMAC hash, is single-use, expires in 10 min, allows 5 attempts, has a 60 s cooldown and is limited to 5 per hour |
| Identity linking | Real | A code alone never grants chart access. Reception links an email to a chart after an in-person ID check, and links can be revoked |
| Overview / appointments | Real | Linked charts plus bookings made with the same email. Unlinked bookings show booking details only |
| Book / reschedule / cancel | Real | Upcoming confirmed appointments only. A reason is required to cancel |
| Care plan / prescriptions | Real | **Only shared items from signed visits** |
| Profile | Real (read-only) | The patient's own contact details |
| Preferences (reminders, clinic updates) | **Placeholder behaviour** | Choices and the consent timestamp are stored, but **nothing ever sends reminders or updates** |
| Email delivery | **Simulated in Development; missing in production** | `DevMailbox` (in-memory, lost on restart) exists only in Development. Outside Development the registered sender is `UnconfiguredEmailSender`, which logs and sends nothing. **No SMTP or other provider implementation exists in code**, despite a code comment saying it is "configuration". So patient sign-in and online booking **cannot work in production** until a sender is written |
| SMS / WhatsApp / push / in-app messaging | Missing | |
| Language | English (LTR) only | No Arabic UI |

**Tests:**
- API: portal isolation, unlinked accounts, linking, preferences.
- E2E `01`, `02` and `05`.

---

## 13. Finance, inventory, laboratories and administration

| Area | Status |
|---|---|
| Billing, invoices, payments, insurance | **Missing**, by scope. The original brief excluded Finance. The booking page says "No payment is collected online" |
| Inventory / materials | Missing |
| Dental laboratory orders | Missing |
| Administration | Partial: staff provisioning only (§2). No settings UI. Services, clinic time zone and session lengths are seed data or configuration. No user management beyond creating accounts. No audit viewer |

---

## 14. Reports and analytics

**Missing.** There are no dashboards, KPIs, exports (CSV/PDF), utilisation, no-show or production reports. The only aggregated views are operational lists: today's queue, the reception board and the follow-up lists.

---

## 15. Security, backups and deployment

| Area | Status | Notes |
|---|---|---|
| Authentication and sessions | Real | See §2 |
| Secrets | Partial | Production `appsettings.json` ships an **empty** OTP key and the API **refuses to start** without one (≥32 characters, `Otp__HashKey`). **Development-only** credentials (local DB password, dev OTP key) are committed in `appsettings.Development.json`, `deploy/` and the CI workflow, and are labelled dev-only. They must never be reused |
| Transport security | Not configured | `CookieSecure=Always` is the production default, but no HTTPS, certificate, HSTS or reverse proxy is set up anywhere |
| Data at rest | Not addressed | No column or database encryption. Data-protection keys are unencrypted files |
| Environment safety | Real | The database reset is refused unless the name ends in `_e2e`/`_test`. The dev mailbox and dev clock are refused outside Development. The seed uses only `.test` domains (tested) |
| Privacy design | Real | Reception never receives clinical data. Doctors see no patient contact details. The portal shows only shared items. Record views are audited |
| Backups / restore | **Missing** | No backup scripts, schedule or restore procedure. `start-demo.ps1 -Fresh` **drops and recreates** the dev database |
| Deployment | **Missing** | No application Dockerfile, no production hosting for the SPA (the demo uses `vite preview`), no infrastructure-as-code, no monitoring or log aggregation. `deploy/docker-compose.yml` runs only a local PostgreSQL |
| Demo launcher | Real | `start-demo.cmd` / `start-demo.ps1` (prerequisite checks, DB role/database creation, build, start, AI model status) and `stop-demo.ps1` (stops only its own process IDs) |
| CI | Configured, **never run** | No remote repository. CI has no AI model, so the real-model E2E test would skip there |
| Compliance (HIPAA/GDPR/Egyptian PDPL) | Not assessed | No DPIA, retention policy, consent for data processing or data-subject export/delete |

---

## 16. Automated tests and working end-to-end flows

### Re-run on the audit date (2026-12-11)

| Suite | Command | Result |
|---|---|---|
| Backend integration (real PostgreSQL `dental_clinic_test`) | `dotnet test DentalClinic.slnx` | **55 passed, 0 failed** (15 s) |
| Web typecheck | `npm run typecheck` | Clean |
| Web unit/component | `npx vitest run` | **45 passed, 0 failed** (2 files) |
| Browser E2E (isolated stack: API 5180, web 5373, `dental_clinic_e2e`, real AI model) | `npm run e2e` | **19 passed, 0 failed** (1.1 min). The real-model AI test passed in 13.6 s |

### Test inventory

| File | Tests | Covers |
|---|---|---|
| `tests/Clinic.Api.Tests/AuthTests.cs` | 17 | Roles, authorization matrix, CSRF, lockout, sessions, OTP, provisioning, audit, environment safety, seed safety |
| `tests/Clinic.Api.Tests/AssistantTests.cs` | 13 | AI workflow, unavailable/unreadable model, safety flags, permissions, parsing/validation, FDI |
| `tests/Clinic.Api.Tests/ClinicalAndPortalTests.cs` | 10 | Visit lifecycle, FDI validation, history versions, clinical privacy, portal isolation, linking, preferences |
| `tests/Clinic.Api.Tests/SchedulingTests.cs` | 9 | Booking/OTP, parallel booking races, working hours, duplicates, check-in identity, reschedule/cancel, follow-ups |
| `apps/web/src/test/app.test.tsx` and `features.test.tsx` | 45 | Routing/role guards, sign-in, landing, booking wizard, visit workflow, tooth charts, dialogs/accessibility, AI panel |
| `apps/web/e2e/01`–`08` | 19 | See the flows below |
| `apps/web/presentation/capture.spec.ts` | 1 | Not a test: captures the 30 screenshots in `docs/presentation/` |

**Not covered by tests:**
- load or performance
- security scanning (SAST/DAST, dependency audit)
- accessibility tooling (for example axe)
- concurrent patient registration (see finding F1)
- AI output quality (there is no evaluation set)

### End-to-end flows proven by browser tests (real UI → API → PostgreSQL)
1. **Golden path (E2E 01):**
   1. Landing → online booking → wrong code rejected → code accepted → reference.
   2. Reception check-in with identity → send to doctor.
   3. Doctor: history, diagnosis, chart, plan, prescription, sign.
   4. Appointment Completed.
   5. Portal shows only shared items.
2. **Privacy and roles (02):** a family email reaches only the linked chart. A fresh login sees no history. The server rejects cross-role API calls.
3. **Booking race (03):** two parallel bookings for one slot → exactly one succeeds. The browser recovers with alternatives.
4. **Clinical safety (04):** the draft is recovered after leaving. A signed visit cannot be changed, and amendments work.
5. **OTP and sessions (05):** generic errors, attempt lock, and identical answers for known and unknown emails. Sign-out ends access, and a patient session can't reach staff areas.
6. **Mobile and 3D (06):** 3D renders and rotates. WebGL fallback to 2D. No overflow at 390 px for any role.
7. **Reception operations (07):** walk-in registration, booking, reschedule, cancel, follow-ups.
8. **AI and primary teeth (08):** real local model generate → edit → approve. A primary finding on tooth 84 is persisted.

---

## Findings from this audit (bugs, risks, inaccuracies)

All findings come from reading the code. None of them was fixed, because this audit changes nothing.

| # | Finding | Severity | Evidence |
|---|---|---|---|
| F1 | **Patient code race.** `NextCodeAsync` reads every code, takes the maximum and adds 1. Two simultaneous registrations can produce the same `P-####`. The unique index then throws a `DbUpdateException` that is not caught, so the user gets a 500 error. Not reproduced, and no test covers it | Medium | `StaffEndpoints.cs` (`NextCodeAsync`, `MapPost("/")`) |
| F2 | **No production email sender.** Only `DevMailbox` and `UnconfiguredEmailSender` exist, so patient OTP sign-in and online booking are unusable outside Development | High (for deployment) | `Services/CoreServices.cs`, `Program.cs` |
| F3 | **Broad doctor access rule.** Any appointment with the doctor, even a future booking, grants read access to the full record, including other doctors' signed visits | Policy review | `Clinical.CanAccessPatient` |
| F4 | **Any authorized doctor can amend** another doctor's signed visit. It is attributed, but the policy is not author-only | Policy review | `ClinicalEndpoints.cs` amendments |
| F5 | Planned treatment steps **cannot be completed after signing**. The follow-up list keeps growing | Functional gap | `Clinical.ApplyDraft`, `DoctorEndpoints /follow-ups` |
| F6 | Staff accounts **cannot be deactivated, edited or have their passwords changed or reset**. Temporary passwords are permanent | Functional/security gap | `AuthEndpoints.cs` (only GET/POST `/api/staff`) |
| F7 | Patient **name and DOB cannot be corrected** after registration | Functional gap | `StaffEndpoints.cs` `MapPut` updates phone/email only |
| F8 | The public footer always says "No real appointments are created". That is inaccurate (appointments are persisted) and would also show in production | Low (wording) | `components/layout/PublicLayout.tsx` |
| F9 | `CLAUDE.md` is out of date. It says "Phases 0–1 are done" and "No … real AI", which contradicts the current code | Low (docs) | `CLAUDE.md` |
| F10 | The approved AI note is stored separately and **not merged** into the structured visit record | Design limitation | `AssistantEndpoints.cs` |
| F11 | **Single-instance assumptions:** in-memory rate limits, in-memory dev mailbox, one AI generation at a time, local key files | Scalability | `Program.cs`, `LocalModel.cs` |
| F12 | No backups and no deployment artefacts (see §15) | High (for production) | Repository contents |

## Documentation status
- `README.md`, `docs/ACCEPTANCE.md` and `docs/presentation/README.md` match the code for implemented features. Their test counts (55/45/19) were reconfirmed today for the backend and web suites.
- `README.md` estimates 15–60 s per AI generation, while `ACCEPTANCE.md` says about 10–35 s. The measured range on this laptop was about 9–36 s.
- `design/` holds the original specifications and HTML prototypes. The prototypes are mock-ups, not the application.

---

## Appendix A — API endpoint inventory (from source)

| Area | Endpoints | Policy |
|---|---|---|
| Health | `GET /api/health`, `GET /api/health/db` | Anonymous |
| Auth | `POST /api/auth/staff/login`, `POST /api/auth/patient/request-code`, `POST /api/auth/patient/verify`, `POST /api/auth/logout`, `GET /api/auth/session` | Anonymous, rate-limited |
| Staff provisioning | `GET/POST /api/staff` | StaffProvisioning |
| Public | `GET /api/public/clinic`, `/doctors`, `/services`, `/slots`; `POST /api/public/booking/start`, `/resend`, `/confirm` | Anonymous, rate-limited |
| Patients (Reception) | `GET /api/patients`, `GET /api/patients/{id}`, `POST /api/patients`, `PUT /api/patients/{id}`, `POST /api/patients/{id}/portal-links`, `DELETE /api/patients/{id}/portal-links/{linkId}` | ReceptionOnly |
| Appointments | `GET /api/appointments` (Staff); `GET /{id}`, `GET /{id}/identity-candidates`, `POST /`, `POST /{id}/reschedule`, `/cancel`, `/check-in`, `/send-to-doctor`, `/no-show` (ReceptionOnly) | Staff / ReceptionOnly |
| Reception follow-ups | `GET/POST /api/reception/follow-ups` | ReceptionOnly |
| Doctor | `GET /api/doctor/queue`, `GET/PUT /api/doctor/availability`, `GET /api/doctor/patients`, `GET /api/doctor/patients/{id}/record`, `PUT /api/doctor/patients/{id}/history`, `GET /api/doctor/follow-ups` | DoctorOnly |
| Visits | `POST /api/visits`, `GET /api/visits/{id}`, `PUT /{id}/draft`, `POST /{id}/sign`, `POST /{id}/amendments` | DoctorOnly |
| AI assistant | `GET /api/visits/{id}/assistant`, `POST /generate`, `PUT /{noteId}/approve`, `POST /{noteId}/discard` | DoctorOnly (author) |
| Portal | `GET /api/portal/me`, `GET/POST /api/portal/appointments`, `POST /{id}/reschedule`, `/cancel`, `GET /care`, `GET /prescriptions`, `GET /profile`, `PUT /preferences` | PatientOnly |
| Development only | `GET /api/dev/mailbox`, `GET /dev/mailbox` | Mapped only when Development **and** `Dev:Mailbox=true` |

## Appendix B — Database tables (EF Core `ClinicDbContext`, 21 entity sets)

| Group | Tables |
|---|---|
| Identity and access | StaffUsers, Doctors (profiles), PortalAccounts, PortalLinks, Sessions, OtpChallenges |
| Scheduling | Services, Patients, BookingRequests, Appointments, AppointmentEvents, FollowUpContacts |
| Clinical | MedicalHistory, Visits, ToothFindings, TreatmentSteps, Prescriptions, Referrals, Amendments |
| Audit and AI | Audit, AssistantNotes |

**Key constraints:**
- `ux_appointments_active_slot`: a partial unique index on (DoctorId, StartsAt) for Confirmed/CheckedIn/WithDoctor.
- `ck_staff_role`.
- `ck_tooth_fdi`.
- Unique indexes on staff email, portal email, patient code, appointment reference and visit-per-appointment.
- `xmin` row versions on Appointments and Visits.

**Migrations:** `20261201183312_InitialSchema`, `20261204181236_AssistantNotesAndPrimaryTeeth`.

## Appendix C — Synthetic seed (`src/Clinic.Infrastructure/Seeder.cs`)

The seed runs only when the staff table is empty. It creates:
- 3 doctors (General Dentistry, Orthodontics, Oral Surgery; one has the provisioning permission)
- 1 receptionist
- 8 patients (`P-1001`–`P-1008`), including a mother and daughter who share a phone and email
- services
- today's and future appointments, plus one unlinked online booking
- signed historical visits with treatment steps and a prescription
- one staff-verified portal link

The demo sign-in details are in `README.md` and are not repeated here.
