# Dental Clinic

Dental Clinic is a university dental clinic system, now being upgraded into a full dental practice platform (branch `platform-upgrade`; progress in [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md)). Today it has three roles: **Doctor**, **Reception** and **Patient**; a Manager role is planned for Phase 8.
It uses **synthetic data only**. It runs as a separate project with its own database and shares nothing with the old DAWOOD system.

Every workflow runs end to end through the browser, an ASP.NET Core API and PostgreSQL:

1. **Booking:** a patient books online and confirms with an emailed code.
2. **Reception:** confirms the patient's identity, checks them in and sends them to the doctor.
3. **Doctor:**
   - reviews medical history and allergies
   - uses the **AI clinical assistant**, a local model that drafts content for the doctor to approve
   - records a Diagnosis
   - marks findings on the 3D or 2D tooth chart
   - adds a treatment plan and, if needed, a prescription or referral
   - signs the visit, after which corrections are added as amendments
4. **Patient portal:** shows only the items the doctor chose to share.

**Administration and safety (Phase 1):** the clinical lead manages staff accounts (temporary passwords that must be changed, deactivation, resets) and reviews the audit log and every emergency chart access; staff can recover a password by emailed code; reception corrects patient identity with a reason; signed records are locked by the database; encrypted backups restore with automatic verification. Screenshots: [`docs/screenshots/phase-1/`](docs/screenshots/phase-1).

**Clinical information system (Phase 2):** the clinical lead maintains the clinical terminology (with safety flags); the medical history records current medicines; rule-based safety checks (clearly labelled as not AI) warn about allergy conflicts, bleeding risk, antiresorptive therapy and more, and the doctor must record a reason before signing past a high alert. The patient record opens on a unified, filterable timeline of everything that happened to the patient. Visits include a structured examination (vital signs, extra-oral, soft tissues, oral hygiene, BPE) and can be reviewed as a SOAP note. Visit templates fill a structured visit in one step. Multi-visit treatment plans compare alternatives side by side and record the patient's decision with an on-screen signature. Signed visits print a bilingual (English · Arabic) prescription and a visit summary, and plans print with their consent; every printout carries a QR code that anyone can check at `/verify` to see whether it still matches the record. Screenshots: [`docs/screenshots/phase-2/`](docs/screenshots/phase-2).

## Start the demo (Windows, one click)

1. *(Optional, one time, about 1.1 GB.)* Run `.\setup-ai-model.ps1` to download and verify the local AI model.
2. Double-click **`start-demo.cmd`** or run `.\start-demo.ps1 -Fresh`. `-Fresh` reloads the demo data dated today; leave it out to keep your data.
3. The browser opens http://localhost:5273. To stop, run `.\stop-demo.ps1`, which stops only the processes the demo started.

Requirements: .NET SDK 10, Node 24, and a local PostgreSQL 16+ on port 5432. The script creates its own role and databases using your saved `psql` credentials. The build needs any .NET 10 SDK (`global.json` rolls forward from 10.0.100), but VS Code's C# Dev Kit 11.12+ needs SDK **10.0.400 or newer** for its workspace tooling. If C# Doctor reports "Install exited with code 1", its SDK installer was not allowed to elevate: run the installer again and accept the Windows administrator prompt. It installs side by side and keeps your existing SDKs.

| What | Where |
|---|---|
| App | http://localhost:5273 |
| API | http://localhost:5080 (`/api/health/db`) |
| Development mailbox (one-time codes, local demo only) | http://localhost:5080/dev/mailbox |

### Demo sign-in (synthetic accounts)
| Role | Email | Password |
|---|---|---|
| Doctor (primary, can add staff) | layla.ahmed@dentalclinic.test | Demo#Clinic2026 |
| Doctor | omar.ali@dentalclinic.test / nada.karim@dentalclinic.test | Demo#Clinic2026 |
| Reception | sara.ahmed@dentalclinic.test | Demo#Clinic2026 |
| Patient | maya@example.test, or the email used when booking | code from the development mailbox |

## Demonstration sequence (about 10 minutes)
Screenshots of every step are in [`docs/presentation/`](docs/presentation). To regenerate them, run `cd apps/web; npx playwright test -c playwright.presentation.config.ts`.

1. **Online booking:** Book Appointment → Dr. Layla Ahmed → a time today → name, mobile number and email → **Send code**.
2. **Code:** open the development mailbox (linked on screen in demo mode), copy the 6-digit code, then **Verify & confirm**. You get a booking reference.
3. **Reception (Sara):**
   - **Check in** the online booking and confirm identity by registering the patient.
   - Open **Patients → View**, then link the patient's portal email after checking their ID.
   - Go back to Today and click **Send to doctor**.
4. **Doctor consultation (Layla):** Today → **Start visit** → record allergies and conditions → tick the history review.
5. **AI assistance:**
   - Click **AI assistant → Generate**. The local model drafts a summary, S/O/A/P notes, missing-information alerts and examination questions.
   - Edit the draft, then **Approve & save**.
6. **Diagnosis:** select complaints, findings, an assessment, a severity and a tooth (chips and dropdowns, minimal typing). Or click **Templates** → *Simple extraction with aftercare* to see what a template would add, then **Apply template**; it never overwrites your entries. Manage templates under **Templates** in the sidebar.
7. **Dental chart:**
   - Rotate and zoom the 3D model, and record a finding on tooth 46.
   - Show the 2D chart and the primary (child) teeth.
8. **Treatment:** add a composite restoration on 46 and turn on **Shared with patient**. Add a second step and leave it private.
8b. **Treatment plan** (optional): on the patient record choose **Treatment plans → Create plan**, add two options, **Present to patient**, then **Record patient decision** and let the patient sign on screen. Accepted items then appear in the visit's Treatment step to tick when done.
9. **Prescription** (optional): the allergy banner stays visible. Then go to **Review & sign** → confirm → **Sign & finalize**. Optionally add an amendment.
9b. **Print** (optional): on the signed visit choose **Print prescription** or **Print summary**, then **Print** (or save as PDF). Open `/verify` in a private window and type the code under the QR code: it reads "Matches the clinic's record". After an amendment, the old summary's code reads "The record has changed since printing".
10. **Patient portal:** sign in with the booking email and code. The Care plan and Prescriptions show only the shared items.

## AI clinical assistant
- **Model:** Qwen2.5-1.5B-Instruct, a free open-weights model (Apache-2.0, GGUF Q4_K_M quantisation). It runs **inside the API on this computer's CPU** using llama.cpp (LLamaSharp). There's no API key, no paid service and no internet access at run time.
- **Inputs:** documented facts only, with no identifiers:
  - medical history and allergy status
  - reason for visit and complaints
  - findings, tooth chart, planned steps and the doctor's notes
  - previous signed visits

  Names, phone numbers, emails, dates of birth and patient codes are never sent to the model.
- **Outputs:** a concise summary, structured S/O/A/P notes, missing-information alerts and suggested examination questions.
- **Workflow:** Generate → **Edit** → **Approve & save**, or Discard. Nothing enters the record without approval, and the model's original answer is kept for audit.
- **Guardrails:**
  - The instructions forbid inventing findings, diagnosing or prescribing.
  - Decoding is grammar-constrained, so the answer is always the expected JSON shape. If it can't be read, nothing is saved.
  - The prompt separates **documented** from **not yet documented** facts.
  - The answer is then checked against the visit's own data. These checks are transparent, rule-based and labelled as such, not AI:
    - Missing-information items that refer to documented fields are dropped.
    - Plan or assessment text the doctor never entered is flagged.
    - Medication or diagnostic wording is flagged.
    - Flags are shown to the doctor. Nothing else is changed silently.
  - The assistant is available only to the visit's author and only on drafts. Reception and patients never see it.
- **If the model file is not installed**, the assistant says "not available" and generates nothing. There is no simulated output.
- **Limits:** a 1.5B model is small. Expect occasional imprecise wording, and generation takes roughly 15–60 seconds on a laptop CPU. It is a documentation aid, not clinical decision support, and the doctor remains responsible for every word.

## Development (demo) features vs production
| Feature | In this demo | In production |
|---|---|---|
| Email one-time codes | **Simulated delivery:** shown in the local development mailbox, with an on-screen "Development mode" label | Any SMTP relay (`Email__Provider=Smtp`). Without one, email features answer "email is not configured" instead of pretending. The mailbox doesn't exist outside Development. |
| Data | Synthetic people with reserved `.test` addresses | Real data needs a separate security and privacy assessment |
| AI assistant | Real local model (optional download) | Same local model; its output always needs doctor approval |
| E2E clock (`Dev:ClockStartsAt`) | Used only by the automated test stack | Refused outside Development |
| Cookies | HTTP on localhost | HTTPS only (`Secure`) |

## Tests
```bash
dotnet test DentalClinic.slnx                                  # API integration tests on PostgreSQL (incl. AI workflow)
cd apps/web && npm run typecheck && npm test && npm run build  # web unit/component tests
cd apps/web && npm run e2e                                      # browser E2E (Edge) on an isolated stack :5180/:5373
```
Deployment, staging and backups: [`DEPLOYMENT.md`](DEPLOYMENT.md).
[`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md) maps the results to U01–U15.

## Architecture
```text
apps/web/                  React 19 + TypeScript (Vite), three.js (3D chart, lazy-loaded)
src/Clinic.Api/            ASP.NET Core 10 minimal API: cookie sessions, policies, AI assistant (LLamaSharp)
src/Clinic.Domain/         Entities and rules (roles, appointment states, FDI permanent + primary teeth)
src/Clinic.Infrastructure/ EF Core + PostgreSQL (migrations, integrity triggers, synthetic seed)
src/Clinic.Ops/            clinic-ops: encrypted backup and verified restore (see DEPLOYMENT.md)
tests/Clinic.Api.Tests/    xUnit integration tests (real PostgreSQL)
models/                    Local AI model file (downloaded by setup-ai-model.ps1; not committed)
```

## Security in brief
- **Sessions:** HttpOnly, SameSite=Strict cookies backed by a server session row, plus a CSRF header check and rate limits.
- **One-time codes:** stored hashed, single-use, expiring and limited to a few attempts.
- **Roles:** enforced by server policies. Reception never receives clinical data, and patients see only staff-verified charts and shared items.
- **Records:** signed visits can't be changed (amendments only, by the signing doctor or the clinical lead), enforced by PostgreSQL triggers. Doctors open charts only for patients in their care, or through reasoned, time-limited emergency access that the clinical lead reviews. A partial unique index prevents double booking.

The clinical catalogues and the procedural 3D tooth model are demonstration content and need review by a dentist before real use.
