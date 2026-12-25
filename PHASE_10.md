# Phase 10: Production engineering

Roadmap: CI on a remote; dependency/security scanning; MFA (TOTP); performance and accessibility tests; monitoring; FHIR export foundations; staging environment. Done 2026-12-21 as far as possible without a remote or a host; uncommitted, nothing deployed.

## What was built

- **Two-step sign-in for staff (TOTP, RFC 6238).** Set up with any authenticator app (QR and key), 8 one-time recovery codes (hashed), a code cannot be used twice, switching off needs the password and a code, the clinical lead can reset it for a person who lost the phone (audited). The secret is encrypted with the file-vault key. `TwoStepEndpoints.cs`, account page.
- **CI, ready for a private remote** (`.github/workflows/ci.yml`): API build + integration tests on PostgreSQL, web typecheck + unit tests + build + `npm audit`, NuGet vulnerability check, gitleaks secret scan, container build that starts the staging stack and checks it answers, full Playwright run. `codeql.yml` (C# and TypeScript), `dependabot.yml`, `.gitleaks.toml`. **Not run yet: there is no remote.**
- **Monitoring.** `/metrics` (Prometheus text; off until `Ops:MetricsToken` is set, then only with that token; counts only, no patient data): requests and their duration by route, database up and size, active sessions, waiting and failed emails, time of the last verified backup, staff without two-step sign-in. `deploy/monitoring/prometheus.yml` and `alerts.yml` (clinic down, database down, no verified backup, server errors above 1 %, slow requests, emails stuck, many refused sign-ins). `/api/ops/status` and a **System** tab for the clinical lead (version, database, email, backups, AI, pending emails).
- **Nightly operations** (`src/Clinic.Ops/Nightly.cs`): encrypted backup, restore into a scratch database with row-count verification, retention; the result feeds the backup-age metric.
- **FHIR export foundations** (`FhirExport.cs`): a FHIR R4 JSON bundle of one patient (Patient, Practitioner, AllergyIntolerance, Condition, MedicationStatement, MedicationRequest, Encounter, ClinicalImpression, Procedure, Observation, ServiceRequest, Appointment, DocumentReference) for the doctor and for the patient in the portal ("download my record"), audited. Not validated against an official FHIR validator.
- **Staging environment** (`Dockerfile`, `deploy/staging/compose.yaml`, `Caddyfile`, `.env.example`): API + PostgreSQL + Caddy TLS, secrets required from the environment, demo data refused in Production. Images not built here (no Docker).
- **Rehearsal of the first production day** (`node deploy/rehearse.mjs`): release build as in the Dockerfile, Production mode on an empty database, first account, security headers, health, metrics, demo guard, nightly backup, restore into a new database and start on it, then a load check (`deploy/load.mjs`). Its own databases only, dropped at the end.
- **Performance and accessibility tests** in the normal suites: load check, imaging/3D timings (`19-imaging`, `06-mobile-and-3d`), axe accessibility and overflow per role and language (`29`).
- `DEPLOYMENT.md` covers configuration, TLS, proxy trust, first day, upgrades and going back, backups and restore, monitoring.

## Test results

See `FINAL_PROJECT_REPORT.md`.

## Limits and blockers

- **No remote repository, so CI, CodeQL and Dependabot have never run.** Creating one needs the owner.
- **No Docker on this computer:** the images and the staging stack are written and rehearsed piece by piece, not run as containers.
- **No real mail server:** all email went to the development mailbox.
- Single API instance assumed (rate limits and the AI queue are per process).
- Off-site backup copies and their schedule belong to the host.
- No penetration test or external security review; no compliance claim (HIPAA, GDPR or Egyptian law) is made.
