# Dental Clinic

University dental clinical system with three roles: **Doctor**, **Reception** and **Patient**.
It uses **synthetic data only**. This project is separate from the old DAWOOD system and shares no code or database with it.

**Status: Phase 1 (UI foundation) is complete.** Every screen for the Landing page, Doctor, Reception and Patient is built, navigable and responsive. The screens read synthetic data.
Server-side business features (saving, booking, check-in, sign-off) are **not built yet**. Every action that would change data is shown as **"Available in Phase N"**. These actions can be focused and explain why they are unavailable, but they never pretend to succeed.

### What works in Phase 1
| Area | Works now | Pending (phase) |
|---|---|---|
| Landing | Services, dentist directory with specialty filter, how to book, FAQ, responsive navigation | – |
| Booking (public and patient) | 4-step wizard with validation, slot picker with booked times disabled | Email OTP (2), confirmed booking (3) |
| Doctor | Today's queue with search and filter, next-patient card, clinical reminders, patients, patient record, schedule, follow-ups | Save draft, finalize and sign, amendments (4) |
| Doctor visit | 6 guided steps: history review, Diagnosis chips, 2D FDI chart, treatment, prescription, review with finalize checks. Identity and allergy always visible. Warns before you leave with unsaved entries | Persistence (4), 3D odontogram (5) |
| Reception | Today, calendar board by doctor, patients, check-in desk, follow-ups. Booking, reschedule, cancel and register dialogs with validation and a duplicate-phone safeguard | Check-in, send to doctor, saving any change (3) |
| Patient | Overview, appointments with filters, care plan, prescriptions, profile and preferences, booking | Reschedule, cancel, preferences (6) |

Data access is in `apps/web/src/data/clinic.ts`. It uses async functions over synthetic data, and later phases will replace their bodies with API calls without changing the screens.
The HTML files in `design/previews/` are design mockups and are not part of this app.

## Stack and layout
```text
apps/web/                  React 19 + TypeScript (Vite), react-router (data router), Vitest
  src/components/ui        Shared design system: Button, PendingButton, fields, chips, Dialog, DataTable, states…
  src/components/domain    StatusBadge, PatientIdentity, AllergyBanner, ToothChart (FDI), DoctorCard
  src/features/            Booking wizard, visit workspace, reception dialogs
  src/pages/               Public, Doctor, Reception and Patient screens
  src/data/                Types, synthetic sample data, data-access functions
src/Clinic.Api/            ASP.NET Core 10 minimal API: JWT auth, role policies
src/Clinic.Domain/         Domain rules (Roles: Doctor, Reception, Patient)
src/Clinic.Infrastructure/ EF Core + PostgreSQL (Npgsql)
tests/Clinic.Api.Tests/    xUnit integration tests (role boundaries)
deploy/                    Local Postgres (Docker Compose or SQL script)
design/                    Reference handoff (specs, prototypes). Not production code
```

## Run locally
1. **Database** (pick one):
   - Docker: `docker compose -f deploy/docker-compose.yml up -d`
   - Locally installed PostgreSQL: `psql -U postgres -f deploy/init-local-db.sql`
2. **API**: `dotnet run --project src/Clinic.Api --launch-profile http` → http://localhost:5080
   - Check: `GET /api/health`. Database readiness: `GET /api/health/db`
3. **Web**: `cd apps/web && npm install && npm run dev` → http://localhost:5273. Requests to `/api` are proxied to :5080.
   - Port 5273 is used on purpose so it does not clash with other projects that run on Vite's default port, 5173.

Sign-in is a **development-only** role picker that signs you in as a synthetic user. The server only enables it when the environment is `Development` and `Auth:EnableDevLogin=true`.
Real staff login and patient email OTP are planned for Phase 2.

## Tests
```bash
dotnet test DentalClinic.slnx           # API: 401/403 role matrix, forged/foreign-role tokens, prod hardening
cd apps/web && npm run typecheck && npm test && npm run build
```
The web tests cover the following:
- every navigation link for each role
- route guards and session expiry
- the visit workspace: identity and allergy visibility, finalize blockers, keyboard tooth chart, the unsaved-changes guard, and refusing visits that are not checked in or belong to another doctor
- booking validation
- the reception duplicate-phone safeguard and clinical boundary
- patient isolation
- accessible shared components: focus trap, arrow-key radios, and pending actions
CI (`.github/workflows/ci.yml`) runs both test suites.

## Security baseline (Phase 0)
- Secure by default: every API endpoint requires authentication unless it is explicitly marked public.
- The only roles are `Doctor`, `Reception` and `Patient`. A token is rejected unless it carries exactly one of these roles.
- The server enforces all permissions. Route guards in the client only control navigation.
- Outside Development, the JWT signing key must come from the environment (`Auth__JwtSigningKey`, at least 32 characters). If it is missing, the API refuses to start.
- The development credentials in `appsettings.Development.json` are for local use only.

## Phases
Follow `design/specs/06_IMPLEMENTATION_PLAN.md` and `design/prompts/PHASE_PROMPTS.md`. The next phase is **Phase 2: auth, roles and patient identity** (staff login, development email OTP adapter, identity-linking boundaries).
