# Dental Clinic

Dental Clinic is a university dental clinic system with exactly three roles: **Doctor**, **Reception** and **Patient**.
It uses **synthetic data only** and runs as a separate project with its own database, sharing nothing with the old DAWOOD system.

Every workflow works end to end through the browser, the ASP.NET Core API and PostgreSQL:

1. A patient books online and confirms with a code sent by email.
2. Reception confirms the patient's identity and checks them in.
3. Reception sends the patient to the doctor, who sees them in their queue.
4. The doctor completes the visit:
   - reviews the medical history and allergies
   - records a Diagnosis
   - marks findings on the 3D or 2D tooth chart
   - adds a treatment plan
   - optionally adds a prescription or referral
5. The doctor signs the visit, and corrections are added as amendments.
6. The patient sees in their portal only the items the doctor chose to share.

## Start the demo (Windows)

Double-click **`start-demo.cmd`** or run **`.\start-demo.ps1`**. The script:

- creates the database if needed, applies migrations and loads fictional demo data
- builds and starts both apps
- opens the browser

| What | Where |
|---|---|
| App | http://localhost:5273 |
| API | http://localhost:5080 (`/api/health`, `/api/health/db`) |
| Development mailbox (one-time codes) | http://localhost:5080/dev/mailbox |

- `.\start-demo.ps1 -Fresh` reloads fresh demo data dated today, which is useful before each demonstration.
- Without `-Fresh`, all your data is kept between runs.
- `.\stop-demo.ps1` stops only the processes the demo script started. Other programs are never touched.

Requirements: .NET SDK 10, Node 24, and a local PostgreSQL 16+ on port 5432. The script creates the role and databases using your saved `psql` credentials. To do it by hand, run `psql -U postgres -f deploy/init-local-db.sql`.

### Demo sign-in (synthetic accounts)
| Role | Email | Password |
|---|---|---|
| Doctor (primary, can add staff) | layla.ahmed@dentalclinic.test | Demo#Clinic2026 |
| Doctor | omar.ali@dentalclinic.test | Demo#Clinic2026 |
| Doctor | nada.karim@dentalclinic.test | Demo#Clinic2026 |
| Reception | sara.ahmed@dentalclinic.test | Demo#Clinic2026 |
| Patient | maya@example.test | code from the development mailbox |

The demo data includes a deliberate family-sharing case. Maya and her daughter Hana share a phone number and email address, but the account is linked only to Maya. Hana's chart can never be reached with that login.

### Suggested 10-minute demonstration
1. **Patient (public site):** Book Appointment → choose Dr. Layla Ahmed → pick a time today → enter your details → read the code in the mailbox → see the booking confirmed.
2. **Reception (Sara):** Today → **Check in** the online booking → confirm identity (register as a new patient) → **Send to doctor**. On the patient's profile, link their portal email after checking ID.
3. **Doctor (Layla):** Today → **Start visit** → record allergies → Diagnosis by selection → Dental chart (3D or 2D) → treatment, shared with the patient → optional prescription → Review & sign → add an amendment.
4. **Reception:** the appointment now shows **Completed**.
5. **Patient:** sign in with the email and code. The Care plan and Prescriptions pages show only the shared items.

## Architecture
```text
apps/web/                  React 19 + TypeScript (Vite), react-router data router, three.js (3D chart, lazy-loaded)
  src/data/endpoints.ts    Typed API client (public, reception, doctor/clinical, portal, staff)
  src/features/            Booking wizard, visit workspace, 3D/2D odontogram, reception dialogs
  e2e/                     Playwright browser tests against the real stack
src/Clinic.Api/            ASP.NET Core 10 minimal API: cookie sessions, policies, endpoints
src/Clinic.Domain/         Entities and rules (roles, appointment states, FDI teeth, clinic time zone)
src/Clinic.Infrastructure/ EF Core + PostgreSQL (migrations, synthetic seed, password hashing)
tests/Clinic.Api.Tests/    xUnit integration tests on a real PostgreSQL test database
```
Databases: `dental_clinic_dev` (demo), `dental_clinic_test` (integration tests), `dental_clinic_e2e` (browser tests). The test and E2E databases are reset automatically.

## Tests
```bash
dotnet test DentalClinic.slnx                                 # 42 API integration tests (PostgreSQL)
cd apps/web && npm run typecheck && npm test && npm run build # 42 unit/component tests
cd apps/web && npm run e2e                                     # 17 browser tests (Edge; isolated stack on :5180/:5373)
```
See [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md) for how the tests map to U01–U15.

## Security model
- **Sessions:** HttpOnly, SameSite=Strict cookies backed by a session row in the database, so sign-out and expiry take effect on the server. Requests that change data must carry a CSRF header.
- **Abuse limits:** sign-in and one-time code requests are rate-limited, and an account locks after repeated failed staff sign-ins.
- **One-time codes:** stored only as a keyed hash. Each code works once, expires after 10 minutes, allows 5 attempts and has a 60-second resend cooldown. Responses never reveal whether an email is registered.
- **Roles:** Doctor, Reception and Patient are enforced by server policies and query scoping.
  - Reception never receives clinical fields.
  - A doctor sees only patients they have an appointment with, and their own drafts.
  - A patient sees only the charts staff have linked to their account after an in-person identity check, and only the items a doctor shared.
- **Clinical records:** signed visits can't be changed. Corrections are dated, attributed amendments. Medical history is append-only, and an unknown allergy status is never shown as "None".
- **Double booking:** a partial unique index (one active appointment per doctor per slot) plus server-side checks of working hours.
- **Production mode:**
  - The development mailbox and development clock are disabled.
  - Cookies require HTTPS.
  - The API refuses to start without `Otp__HashKey`.
  - A real email provider must be configured before patients can sign in with a code.

## Not in this version (by design)
- No finance, payroll, sales, manager or moderator features, and no real AI.
- No SMS or WhatsApp.
- No outbound email apart from the development mailbox.

The clinical catalogues (complaints, findings, procedures) and the procedural 3D tooth model are demonstration content and need review by a dentist before real use.
