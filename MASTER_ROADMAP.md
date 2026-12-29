# Dental Clinic — Master Roadmap

**Goal:** a functional, AI-assisted dental practice platform of international quality, built on the existing codebase (baseline `e98a202`).
**Approach:** finish each phase as working UI → API → database slices with tests. One feature at a time, as the owner requests it: verify it, record it in that phase's `PHASE_N.md`, then stop. Commits only with the owner's explicit approval (see `CLAUDE.md`).
**Rule:** quality over feature count. A feature counts as done only when it is real, authorized, validated, tested and documented.

## Guiding decisions
1. **Keep the modular monolith:** React SPA, ASP.NET Core API, PostgreSQL. New capability goes in as modules (folders and endpoint groups), not new services, unless a strong reason appears. Examples of such a reason: OHIF/Orthanc for DICOM, or a speech model sidecar.
2. **Synthetic data only.** The DAWOOD project is never touched.
3. **Free and open-source first.** External providers (SMTP, SMS, cloud AI) stay optional behind interfaces and are off by default.
4. **Clinical safety:**
   - AI drafts and the doctor decides.
   - Signed records are immutable at the database level.
   - Clinical catalogues are labelled as needing dentist review.
5. **Scope change:** Phase 8 deliberately adds a Manager role and finance. That supersedes the original university rule of three roles and no finance.

## Phases and order

| # | Phase | Main deliverables | Depends on | Known external blockers |
|---|---|---|---|---|
| 1 | Foundation repair (audit F1–F12) | Concurrency-safe patient codes; identity corrections; staff lifecycle and password change/recovery; must-change-password; least-privilege clinical access with emergency access; author-only amendments; DB-enforced signed-record and append-only protection; cross-visit treatment completion; audit viewer; SMTP email with an honest "not configured" state; data-protection keys in the DB; encrypted backup with verified restore; production build (API serves SPA); Dockerfile and staging compose; background cleanup job | — | Docker not installed locally (images written, not built). Real SMTP credentials needed for real delivery |
| 2 | Clinical information system | Patient timeline; medications; medical risk alerts; structured examination; SOAP view; configurable terminology and templates (admin-editable); multi-visit treatment plans with phases, priorities, alternatives, acceptance and digital consent; progress tracking; printable prescriptions and reports | 1 | Catalogues need dentist review |
| 3 | Charting and visualization | Surface charting; multiple conditions per tooth; existing/planned/completed states; persistent tooth history; mixed dentition; condition graphics in 2D and 3D; 6-site perio chart with history and comparison; improved procedural anatomy; STL/PLY/OBJ viewer | 1–2 | Anatomically accurate licensed models (CC0/CC-BY) not yet sourced. Procedural models are labelled educational |
| 4 | Imaging centre (4a done `d74df63`, 4b done `791a2df`: WebGL2 viewer, calibrated measurement, versioned annotations; 4c done `673a7c1`: comparison with landmark alignment and a difference image, full-mouth mount, images of a tooth from the chart; 4d done: sharing chosen images with the patient portal with a plain-language note, before/after, measurements and an audited first opening) | Secure file storage (encrypted at rest); images and documents linked to tooth and visit; viewer with window/level, zoom, rotate and annotations; comparison; DICOM viewing (Cornerstone/dicom-parser, MIT); sharing approved images with the portal | 1 | CBCT needs Orthanc + OHIF (separate server, GPL plugin): documented integration, optional |
| 5 | Advanced AI | Provider abstraction (local llama.cpp, optional OpenAI-compatible endpoint); model evaluation set and latency harness; scribe from transcript; local speech-to-text (whisper.cpp) if feasible; voice charting commands; record Q&A with citations; contradiction detection; Arabic/English patient explanations; PII redaction of free text; cancellation, timeouts and audit | 1–3 | GPU inference needs the CUDA backend (6 GB RTX 4050). Model downloads (~1–5 GB). Radiograph AI is research-only |
| 6 | Patients and reception | Service durations; chairs/rooms; availability exceptions and holidays; waiting list and cancellation fill; reminders and recalls via outbox; online forms and consent; self-check-in; secure messaging; guardian management | 1–2 | SMS needs a provider account (optional) |
| 7 | Specialties | Ortho, endo, implant, prostho, perio, paediatric and oral-surgery records with stages, measurements and follow-ups, built on Phases 2–4 | 2–4 | Clinical review of templates |
| 8 | Practice management | Manager role and permissions; invoices, payments, receipts, balances, installments; refunds and adjustments (audited, decimal, transactional); insurance tracking; commissions; staff attendance/payroll; expenses; inventory with batches and expiry; lab orders; sterilization/equipment logs; branches; analytics | 1 | Electronic insurance claims need clearing-house access (out of scope) |
| 9 | UI/UX and i18n (done 2026-12-21, uncommitted; `PHASE_9.md`) | Design-system refresh; role dashboards; global search; quick actions; English/Arabic with RTL; tablet layouts; accessibility audit | ongoing | — |
| 10 | Production engineering (done 2026-12-21 except what needs a remote or a host, uncommitted; `PHASE_10.md`) | CI on a remote; dependency/security scanning; MFA (TOTP); performance and accessibility tests; monitoring; FHIR export foundations; staging environment | 1 | Needs a git remote and a host (your approval before any public deployment) |

**State on 2026-12-21:** phases 1–7 are committed (last `fa01f14`); phases 8–10 and the Phase 6 gaps (forms, consent, messaging, portal access, chairs) are built and tested but not committed. Nothing is deployed. Results, open items and the owner approvals needed before real patients are in `FINAL_PROJECT_REPORT.md`.

## Phase 1 detailed scope (done 2026-12-11; see `IMPLEMENTATION_STATUS.md` for the verified result and known limits)

| Audit item | Implementation |
|---|---|
| F1 | PostgreSQL sequence `patient_code_seq` (synced past existing codes in the migration and after seeding; the unique index stays as a backstop). Parallel registration test |
| F2 | `IEmailSender` implementations: SMTP (MailKit, MIT), DevMailbox, None. When none is configured, OTP endpoints answer 503 "email delivery is not configured" instead of silently sending nothing. Tested against an in-process SMTP test server |
| F3 | `ClinicalAccess`: care relationship (a visit, or an appointment checked in or later), *or* an upcoming appointment within 7 days (preparation), *or* time-limited emergency access with a mandatory reason, audited |
| F4 | Amendments by the signing author, or the clinical lead (provisioning permission). Database triggers block UPDATE/DELETE of signed visits and their children, and of append-only tables (history, amendments, audit, appointment events) |
| F5 | `TreatmentStepCompletions`: a later visit records completion of earlier planned steps without mutating signed rows. Follow-ups and the portal reflect it |
| F6 | Staff edit, deactivate/reactivate (revokes sessions), admin password reset (must change at next login), self-service change, email-code recovery |
| F7 | Identity correction (name, DOB) with reason and full change history |
| F8 | Demo footer only in the demo environment |
| F9 | `CLAUDE.md` rewritten for the platform mandate |
| F10 | Approved AI note shown in the visit record and frozen with the signed visit |
| F11 | Data-protection keys stored in PostgreSQL. AI concurrency configurable. Single-instance limits documented |
| F12 | `Clinic.Ops` CLI: pg_dump → AES-256-GCM encrypted backup → restore into a scratch DB with row-count verification. The API serves the built SPA. Dockerfile and staging compose with Caddy TLS. Background cleanup job. `DEPLOYMENT.md` |
| Audit viewer | Clinical-lead page with filters (actor, action, date) |

## Phase 2 detailed scope (done 2026-12-11; see `IMPLEMENTATION_STATUS.md` for the verified result and known limits)

| Slice | Implementation |
|---|---|
| 2a | Configurable terminology with safety flags (clinical lead); current medicines in the medical history; rule-based safety checks labelled "not AI"; high alerts need a recorded reason before signing |
| 2b | Unified patient timeline built from the record itself, with filters, search and paging |
| 2c | Structured examination (vital signs, extra-oral, soft tissues, oral hygiene, BPE); SOAP view; history-at-signing |
| 2d | Visit templates (personal and clinic-wide) that merge into a draft without overwriting; management page; request time limits |
| 2e | Multi-visit treatment plans with phases, priorities and up to 3 alternatives; side-by-side comparison with per-option safety checks; on-screen signed consent with a verified hash; progress read from signed visits; portal view |
| 2f | Printable A5 bilingual prescription, A4 visit summary and treatment plan with consent; QR verification codes (same content → same code); anonymous `/verify` page reporting "matches" or "changed" with minimal disclosure |
