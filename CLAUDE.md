# Dental Clinic — Claude Project Context

**Product name (exact): Dental Clinic.** A university dental clinic system, being upgraded into a professional platform on branch `platform-upgrade` (`master` = the earlier complete demo, `e98a202`).

## Hard boundaries
- This project is fully separate from the **DAWOOD Clinic** production system. Never read, modify or mix with `D:\clinical project`, its database or its processes; never stop another project's processes (DAWOOD's dev server uses port 5173 — never kill anything by port).
- Synthetic data only. Never use or expose real patient data or credentials.
- No paid APIs or services by default; integrations stay optional (prefer FOSS).
- No public deployment, purchases or real-patient use without the owner's explicit approval.
- AI never diagnoses, prescribes, finalizes records or changes treatment decisions on its own; never present rule-based output as AI.
- Never weaken security or tests to make them pass; never claim a feature, compliance or certification without evidence.

## Current mandate — "Global Product Upgrade" (phases 1–10)
1 Foundation repair (audit findings F1–F12) · 2 Complete clinical system · 3 3D/visualization · 4 Imaging centre · 5 Advanced AI · 6 Patient & reception · 7 Specialties · 8 Business/finance with a **Manager** role (own rules — do not reuse DAWOOD's data or financial rules) · 9 UI/UX incl. Arabic/RTL · 10 Production engineering.

Work sequentially: implement real UI → API → DB workflows (no fake buttons, charts, AI or placeholder modules), with authorization, validation, error handling and tests (normal, edge, concurrency, failure). At the end of each phase run every test suite, verify browser workflows, capture real screenshots, update the docs below, and **commit the phase separately**. Then continue with the next unblocked phase; report blockers honestly.

Docs to keep in sync: `FEATURE_MATRIX.md`, `MASTER_ROADMAP.md`, `IMPLEMENTATION_STATUS.md`, `ARCHITECTURE.md`, `TEST_REPORT.md`, `DEPLOYMENT.md` (baseline audit: `CURRENT_SYSTEM_AUDIT.md`).

## Stack and layout
- `apps/web` React 19 + TypeScript (Vite, Vitest, Playwright on local Edge).
- `src/Clinic.Api` ASP.NET Core 10 minimal APIs; `src/Clinic.Domain`; `src/Clinic.Infrastructure` EF Core 10 + PostgreSQL 18 (schema `clinic`, DB triggers protect signed records); `src/Clinic.Ops` encrypted backup / verified restore CLI.
- Roles today: Doctor (the doctor with `CanProvisionStaff` is the clinical lead), Reception, Patient. Manager arrives in Phase 8.
- Ports: web **5273**, API **5080**; E2E stack web 5373 / API 5180. Databases `dental_clinic_dev`, `dental_clinic_test`, `dental_clinic_e2e` (role `dental_clinic`).
- Tests: `dotnet test` (backend, real PostgreSQL) · `npm test` + `npm run typecheck` in `apps/web` · `npx playwright test` in `apps/web` after `dotnet build`.

Design references under `design/` are fictional mockups, not the app.
