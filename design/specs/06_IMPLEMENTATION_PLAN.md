# 06 — Implementation Plan Optimized for Low Claude Usage

## Rules for every phase
- **New repo and new DB.** Old `D:\clinical project` (DAWOOD) is **read-only source for selective reuse**; no git pushes or migration changes there.
- Keep `README.md` + `specs/*.md` as single source of truth. Do not spend tokens on repeated whole-repo analysis.
- Before each phase: read this phase's spec and **only relevant code**. Implement/tests/commit only for that phase. Summarize changed files, checks and remaining issues in ≤12 lines.
- On failure: fix errors directly, don't redesign unrelated modules. Zero real patient data, zero external AI calls.

## Phase gates
| Phase | Work | Completion criteria |
|---|---|---|
| 0 | New repository, project structure, copied design references, CI skeleton | Build starts locally; old repo untouched; sample data only |
| 1 | Common React design tokens, accessible shells, Landing/Doctor/Reception/Patient routes | Visual parity with prototypes on desktop/mobile; common components |
| 2 | Auth, roles/permissions, patient identity & fake development OTP | Server policies tested; no name+phone access; staff provisioning restricted |
| 3 | Doctor availability, public booking, Reception calendar/registration/check-in | Concurrent slot protection; U02–U05 test passes |
| 4 | Doctor workspace: patient history, Diagnosis, visit drafts, treatment, prescriptions, referrals, finalize | U06–U07, U09–U11; immutable signed records |
| 5 | Real 3D odontogram with accurate FDI mapping + 2D fallback | U08 + U14; resource/performance check |
| 6 | Patient portal, identity linking, patient-only published records | U12–U13; isolation tests |
| 7 | Integrated E2E, access audits, error/empty states, responsive polish | U01–U15; clean CI; stakeholder UI review |

## Suggested repository structure
```text
Dental Clinic/
  apps/web/                  React + TS frontend
  src/Clinic.Api/           ASP.NET Core API
  src/Clinic.Domain/        domain models/rules
  src/Clinic.Infrastructure/ EF Core / PostgreSQL
  tests/                    unit / integration / browser
  design/                   this handoff (no sensitive files)
  deploy/                   local Docker Compose, separate environment files
```
Adapt to minimal proven architecture already in old repo; do not add unnecessary layers or microservices.

## Reuse review (not blind copy)
From old DAWOOD: authentication plumbing, patient validation, appointment persistence, migration tooling, Caddy/Compose, CI, audit utilities **after examining dependencies and trimming finance/sales functionality**. Build new patient OTP/portal and role policy separately. Never copy real Excel, imports, secrets, backup files, migrations blindly or business logic tied to Manager/Sales.

## Risk priorities
1. Patient authorization and chart linkage.
2. Concurrent appointment consistency / clinical audit.
3. Medication safety and clinician attribution.
4. 3D accuracy & 2D accessibility.
5. Mobile UX, empty/error states and performance.

## Readiness definition
A Phase is Done when testable through frontend + backend + isolated database and traceability U-IDs; screenshots alone are not completion.
