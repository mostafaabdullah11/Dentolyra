# Implementation Status (durable tracker)

Update this file at the end of every work session and phase. Future sessions resume from here.

| Field | Value |
|---|---|
| Baseline | `e98a202` (2026-12-04): 55 API / 45 web / 19 E2E tests passing (re-verified 2026-12-11) |
| Current phase | **Phase 3: Charting and visualization — 3a done (`c863a23`), 3b done (3D anatomy, this session), 3c next (six-site perio chart).** Phase 2 done (2a terminology, medicines, safety checks · 2b unified timeline · 2c examination, SOAP · 2d visit templates · 2e treatment plans, consent · 2f printing and verification). Independent-review fixes done (2026-12-12). Phase 3 follows `PHASE3_DESIGN.md` (approved) |
| Last verified commit | Phase 3b commit (see `git log`; follows `500003e`) — 175 API / 146 web / 29 E2E passing, plus the Phase 3b evidence run |

## Phase checklist

| Phase | Status | Commit | Notes |
|---|---|---|---|
| 0 | Done | `3b9d7d6`…`e98a202` | Original university scope. See `CURRENT_SYSTEM_AUDIT.md` |
| Planning | Done | (this commit) | `FEATURE_MATRIX.md`, `MASTER_ROADMAP.md`, `ARCHITECTURE.md`, `TEST_REPORT.md`, `DEPLOYMENT.md` |
| 1 Foundation | Done (2026-12-11) | `platform-upgrade` | See below; screenshots in `docs/screenshots/phase-1/` |
| 2 Clinical information system | Done (2026-12-11) | 2a `24a77ff`, 2b `08b2bf6`, 2c `f59aefc`, 2d `995ad99`, 2e `965f6eb`, 2f `086d92c` | 2a terminology/medicines/safety, 2b timeline, 2c examination/SOAP, 2d visit templates, 2e treatment plans and consent, 2f printing and QR verification; screenshots 01–27 in `docs/screenshots/phase-2/` |
| Review fixes | Done (2026-12-12) | `4817723` | Independent-review findings; screenshots 01–11 in `docs/screenshots/review-fixes/` |
| 3 Charting and visualization | In progress: 3a, 3b done (2026-12-12) | 3a `c863a23`, 3b (this commit) | `PHASE3_DESIGN.md` (approved); 3a unified chart model, 2D anatomical chart with surfaces, mixed dentition, chart over time; screenshots 01–09 in `docs/screenshots/phase-3/`. 3b procedural 3D anatomy with surfaces, primary/mixed, X-ray, touch, measured on two GPUs; screenshots 01–13 in `docs/screenshots/phase-3b/`, perf `docs/perf/phase3b-3d.json`. Next 3c six-site perio chart |
| 4 Imaging centre | Not started | — | |
| 5 Advanced AI | Not started | — | |
| 6 Patients and reception | Not started | — | |
| 7 Specialties | Not started | — | |
| 8 Practice management | Not started | — | |
| 9 UI/UX and i18n | Not started | — | |
| 10 Production engineering | Not started | — | |

## Phase 1 items (all verified 2026-12-11)

- [x] F1 Patient code sequence — `clinic.patient_code_seq`, synced after seeding; 25 parallel registrations all succeed with distinct codes
- [x] F2 SMTP email (MailKit) and an honest "not configured" state — OTP/booking/password recovery answer 503 instead of pretending; startup refuses invalid SMTP settings; tested against an in-process SMTP server
- [x] F3 Clinical access policy — care relationship, or a confirmed booking from 12 h ago to 7 days ahead; otherwise chart-number lookup + 4-hour emergency access with a ≥10-character reason, audited and listed for the clinical lead
- [x] F4 Amendments only by the signing doctor or the clinical lead; PostgreSQL triggers make signed visits, their children and append-only tables (history, amendments, audit, appointment events, identity changes) immutable (HTTP 409 on violation)
- [x] F5 Cross-visit treatment completion — `TreatmentCompletions` rows in the new visit; the signed plan is never edited; follow-ups and the patient care plan show completion; duplicate completion → 409
- [x] F6 Staff lifecycle — edit, deactivate/reactivate (sessions revoked, doctors with future bookings need confirmation, last clinical lead protected), admin reset to a temporary password, forced change at next sign-in, self-service change, emailed-code recovery
- [x] F7 Identity corrections (name, date of birth) with mandatory reason and visible history
- [x] F8 Demo notices shown only when the server reports demo mode
- [x] F9 `CLAUDE.md` rewritten for the platform mandate
- [x] F10 Approved AI note shown in the visit record, labelled "AI-assisted · approved by …"
- [x] F11 Data-protection keys in PostgreSQL; AI concurrency and queue timeout configurable
- [x] F12 `clinic-ops` encrypted backup / verified restore; API serves the built SPA (verified with the Production build in Edge: no CSP violations); Dockerfile + staging compose (Caddy TLS) + `.env.example`; housekeeping background job; security headers, no `Server` header
- [x] Audit viewer for the clinical lead (action/date filters, keyset paging, emergency-access review)

### Phase 1 known limits (honest)
- Container images are written but **not built or run** here (no Docker on this machine).
- Real email delivery needs SMTP relay credentials; only the local test SMTP server was used.
- The audit viewer filters by action and date in the UI; filtering by person is available in the API only.
- Single API instance assumed: rate limits and the AI model queue are per process (data-protection keys are already shared through the database).
- Backups are run on demand (`clinic-ops backup`); scheduling and off-site copies are the host's job (see `DEPLOYMENT.md`).

## Phase 2 items

- [x] 2a Configurable clinical terminology — table `Catalog` (9 kinds) seeded by migration, unique per kind (case-insensitive); clinical lead adds, edits, hides and restores terms with safety flags, allergy/drug groups and invasive markers (audited, `xmin` concurrency); every visit list reads from it
- [x] 2a Current medicines (name, dose, frequency) in the versioned medical history
- [x] 2a Rule-based safety checks (labelled "Rule-based · not AI") on the record, the visit sidebar, treatment, prescription and review steps; high alerts block signing until a reason (≥5 characters) is recorded; reasons are frozen in the signed visit and audited (`SafetyAlertOverridden`)
- [x] 2b Unified patient timeline — `GET /api/doctor/patients/{id}/timeline` assembles events from the records (no second event store, so it cannot disagree with the chart); signed content from every doctor, only the viewer's own drafts; medical-history versions show what changed (allergies, conditions, medicines started/changed/stopped); filters, search and paging in the record page. Fixed on the way: appointment events now use the clinic clock (they used the machine clock, which mis-ordered events under the shifted demo/E2E clock)
- [x] 2c Structured examination (new visit step 2 of 7; jsonb on the visit, validated against fixed vocabularies and ranges, immutable once signed; half-typed values pause autosave instead of failing) and a SOAP view in review/signed visits; rule-based blood-pressure prompt. Fixed on the way: a signed visit now shows the medical history version it was signed with (it showed the current one) and says when the history has changed since
- [x] 2d Visit templates — personal or clinic-wide (clinic-wide only by the clinical lead); a template can pre-fill complaints, findings, assessment, severity, notes, treatment steps ("on the visit tooth" instead of a stored tooth), prescriptions, referrals and examination defaults. Applying it *merges* into the draft and never overwrites what the doctor entered; the dialog previews exactly what will be added, what is kept and what still needs doing (choose a tooth, check medicines against allergies). Nothing is signed: every safety rule still runs. "Save this visit as a template" in one step; management page `/doctor/templates` with a builder, archive/restore, usage ranking (atomic counter) and audit (`VisitTemplateCreated/Changed/Applied`). Also: client request time limits (30 s reads, 60 s writes, none for local-AI generation) so a stalled request becomes a retryable error instead of an endless spinner
- [x] 2e Multi-visit treatment plans — tables `TreatmentPlans` / `TreatmentPlanOptions` / `TreatmentPlanItems` / `TreatmentConsents`; Draft → Presented → Accepted/Declined (→ Superseded by a revision; Withdrawn). Up to 3 alternatives compared side by side (items, estimated visits, teeth, invasive flag, rule-based safety checks per option). Chair-side decision with on-screen signature (pointer events; mouse, finger or stylus), consent wording filled identically on client and server, stored append-only with the plan snapshot and a SHA-256 hash verified on every view. Accepted items are ticked in the visit's Treatment step (server takes procedure and tooth from the item; one visit per item by unique index; signing re-checks the plan is still accepted). Timeline events, patient-portal view with progress, audit (`TreatmentPlanCreated/Changed/Presented/Accepted/Declined/Revised/Withdrawn/Viewed`). DB triggers freeze presented content and decided plans
- [x] 2f Printable documents — `/print/prescription/:visitId` (A5, English · Arabic labels, allergy line, medicines with instructions), `/print/visit/:visitId` (A4 SOAP summary with amendments) and `/print/plan/:planId` (A4; the accepted option only once decided, with progress, consent text and signature). Print buttons on signed visits and non-draft plans; the browser prints or saves as PDF. Each printout gets a 12-character verification code (table `IssuedDocuments`, append-only by trigger; same content → same code) and a QR code drawn as SVG (`qrcode-generator`, MIT). Public `/verify/{code}` (anonymous, rate-limited, audited `DocumentVerified`) recomputes the content hash from the live record: "Matches the clinic's record" or "The record has changed since printing" (after an amendment or plan revision). (Disclosure tightened in the review fixes: no patient or medicine names; see below.) Demo printouts say "Not valid for dispensing or treatment". Audit `DocumentPrinted`. Fixed on the way: print pages explain why a document cannot be printed yet instead of a generic load error

## Phase 3 items

- [x] 3a Unified chart model — `ToothFindings` gains condition / surfaces / status / material / detail (migration `ChartModel`; check constraints; legacy free text classified once, original text kept). 17 conditions in `Clinic.Domain/DentalChart.cs` (findings, restorations, tooth states) with per-condition scope (surfaces, whole tooth, optional), allowed statuses and materials; validation messages name the tooth and the problem. Up to 96 entries per visit, several per tooth; duplicates collapse server-side; entry order is kept (microsecond ordering — fixed a pre-existing ordering loss at PostgreSQL precision)
- [x] 3a Replay — the chart is computed from signed visits in signing order (rules in `PHASE3_DESIGN.md`); identical C# and TypeScript implementations checked against `tests/fixtures/chart-replay.json` (12 cases). `GET /api/visits/{id}` returns `chartEvents`; new `GET /api/doctor/patients/{id}/chart` (clinical access policy, audited `PatientChartViewed`) returns events, current teeth and open work (unfinished planned steps of earlier visits and accepted plan items with a tooth)
- [x] 3a 2D anatomical chart — per-type crown/root profiles (incisor, canine, premolar, molar; upper/lower; primary teeth smaller), five-surface diagram oriented to the arch (mesial towards the midline, buccal outward), condition graphics (caries, fillings by surface, crown, RCT, implant, pontic, periapical lesion, missing, planned extraction, unerupted), planned work hatched, teeth changed in this visit tinted. Permanent / primary / mixed dentition (mixed: 4 rows with aligned columns; default from age and charted teeth); one tab stop, arrow keys; every tooth's accessible name lists its conditions
- [x] 3a Chart editor in the visit (`features/chart/ChartStep.tsx`) — "On this tooth" (active conditions with since-date and source, open work), condition chips by group, clickable surface picker, status (existing / planned / done today), material, note, live "Will record: …" preview, inline validation, "Recorded this visit" list with remove and "Add … to treatment"
- [x] 3a Chart over time (`features/chart/PatientChartView.tsx`, record → "Dental chart") — chart after any signed visit, compare with another visit (side by side plus a list of changes per tooth), history playback, open planned work on the latest chart
- [x] 3a The 3D model is coloured from the same chart state (pathology, planned, done, restoration; absent teeth as ghosts)
- [x] 3a Startup query warm-up (`Services/QueryWarmup.cs`) — root cause of the intermittent "Opening visit…" delay: EF Core compiling the visit page's query shapes on the first request (3.6 s server time measured). Warm-up runs before the API accepts requests (~0.7 s); first visit load 0.38 s. Visit page queries were also made lighter (earlier encounters as a projection instead of full visits)
- [x] 3a Web test runner capped at half the CPUs (`maxWorkers: '50%'`): with one jsdom worker per logical CPU the long user-event tests timed out whenever other work loaded the machine; assertions and timeouts unchanged
- [x] 3b Procedural anatomy (`features/odontogram/anatomy.ts`) — crowns lofted from a superellipse outline per tooth type with occlusal relief (cusps, fossa, groove; canine tip; incisal edge), roots with the usual count per tooth and canals; permanent and primary dimension tables; every crown triangle labelled with its chart surface. 16 unit tests (`src/test/anatomy3d.test.ts`: closed outward meshes, sizes, surface placement, root counts, layouts, eruption, gums)
- [x] 3b Arches and dentitions (`layout.ts`) — arc-length placement on superellipse arches; permanent, primary and mixed (per position from age and charted teeth; unerupted successors inside the jaw, drawn in X-ray mode; charted "unerupted" respected)
- [x] 3b Gums (`gingiva.ts`) — scalloped margin following each crown, healed ridge over gaps, orientation checked by signed volume
- [x] 3b Scene (`scene3d.ts`) — chart state painted on the surfaces (pathology, restorations, done today, planned as stripes); shells for crown, abutment, pontic and implant crown (full metal as gold, planned see-through); bridge connectors; canals for RCT; implant fixture; apical lesion; ghosts for absent teeth with a healed ridge; render on demand; turntable; open-mouth hinge; label decluttering (screen-space, facing test); performance stats as data attributes
- [x] 3b Interaction (`Odontogram3D.tsx`, `ChartStep.tsx`) — click a surface: tooth and surface go to the entry editor (surface chip pre-selected); hover names tooth, surface and conditions; five camera views; focus on the tooth's facial surface; keyboard (arrows along the arch and across jaws, Enter, +/−, Home); full screen with an info panel; touch (tap, double-tap focus, pinch); phone layout (views under the model, aspect-aware camera)
- [x] 3b Patient record: chart over time in 3D (`PatientChartView.tsx`, "Chart view" 2D / 3D)
- [x] 3b Evidence (`presentation/phase3b-3d.spec.ts`): 13 screenshots in `docs/screenshots/phase-3b/`, and `docs/perf/phase3b-3d.json` measured on the integrated GPU (default) and on the RTX 4050 (`--force_high_performance_gpu`). E2E 06 gained a 3D test (surface pick → entry, keyboard, roots, phone-width layout); E2E 08 now asserts the 3D primary model before using the 2D grid
- [x] 3b Fixes found while testing: a missing tooth was drawn solid after a repaint (three.js keeps the `OPAQUE` shader define unless `needsUpdate` is set when `transparent` flips); "Focus tooth" used the camera's mid-animation angle; gums were not built for an empty chart; render stats were reported only once; the E2E server now uses the backend test host's public rate limit (all simulated users share one IP)

### Phase 3b measured performance (Edge 158, 1440×900 at 1.5×, `docs/perf/phase3b-3d.json`)
| Measure | Intel UHD (default GPU) | RTX 4050 Laptop |
|---|---|---|
| Open the 3D view (click → first frame) | 0.61 s (warm browser) | 1.50 s (cold browser, first load of the chunk) |
| Build geometry for 32 teeth and gums | 32 ms | — |
| First frame (includes shader compilation) | 175 ms | 168 ms |
| Median render CPU time (60 frames) | 0.7 ms | 0.6 ms |
| Frame rate, turntable (5 × 1 s) | 144 fps every second | 143–144 fps |
| Dragging with a real mouse (3 s): median / p95 frame interval | 6.9 / 7.1 ms (144 fps) | — |
| Triangles / draw calls (crowns · with roots) | 64 k / 66 · 85 k / 99 | 64 k / 48 |
The display runs at 144 Hz, so both GPUs are capped by the display, not by the scene. GPU time is not measured separately; the evidence is the frame interval (what the user sees) and the render CPU time.

### Phase 3b known limits (honest)
- The anatomy is procedural and plausible for documentation and explanation, not a scanned or patient-specific shape; it is labelled "Simplified anatomy for documentation, not a diagnostic image".
- No jaw-bone mesh yet (the lower jaw is a hinged group); bone and cross-sections are slice 3d.
- Surfaces are assigned by position on the crown (cap and top band occlusal, cervical band, then mesial / distal / buccal / lingual by direction), so a click near a boundary may pick the neighbouring surface; the hover text always shows which surface will be chosen.
- The phone list of today's patients collapses table rows into cards and loses the row role for assistive technology (pre-existing; recorded for Phase 9).

### Phase 3a known limits (honest)
- Anatomy in 2D is a schematic per tooth type, not a patient-specific shape (the 3D model was replaced in 3b).
- Bridges are charted per tooth (abutments and pontics); the connector is drawn in 3D since 3b, not in the 2D chart.
- Procedure-to-condition mapping for open work uses keywords (for example "root canal" → RCT); a procedure that matches no condition (for example "scaling") is not drawn on the chart; it still appears as open work in the Treatment step.
- Legacy free-text findings that were not one of the five old list labels became "Other" with their text; they are not re-interpreted.

## Independent-review fixes (2026-12-12)

- [x] Visit stepper rebuilt (7-column grid, full labels, numbered dots only on phones); toasts at the bottom centre, click-through, dismissible, a new confirmation replaces older ones
- [x] Public QR check: no patient or medicine names; three explicit statements (issued by the clinic · matches / changed · the paper itself is not checked); `POST /api/public/verify/{code}/confirm` lets a pharmacist confirm one printed detail (name, birth date, medicine) — match/no match only, nothing echoed, audit stores only the outcome, 10 checks per code per hour
- [x] Consent withdrawal — table `TreatmentConsentWithdrawals` (append-only, hashed), status `ConsentWithdrawn`, trigger update (`PlanIntegrityTriggers.ConsentWithdrawal`), `POST /api/doctor/plans/{id}/withdraw-consent`; stale visit links flagged in the Treatment step and refused at signing; revise from ConsentWithdrawn; timeline, audit, portal
- [x] Template privacy screen (`Services/TemplatePrivacy.cs`) on create and edit; field-labelled errors in both template dialogs
- [x] Unsaved-work protection: `features/visit/draftBackup.ts` (session storage per doctor and visit; cleared on save, sign, sign-out), Restore/Discard offer, retry every 10 s and on `online`, clearer sign failure; `LeaveGuard` for the plan editor; discard confirmation in the template editor
- [x] Review-step prompt of unexamined areas (`unrecordedChecks`) — informative, never blocking
- [x] Request timing (`Services/RequestTiming.cs`): `Server-Timing` header, per-route latency, slow-request log, `GET /api/ops/performance`, Audit log → Performance tab

### Review fixes known limits (honest)
- The draft backup lives in the browser tab; a crash of the whole browser loses changes that never reached the server.
- The template privacy screen is heuristic; it cannot recognise every description of a person.
- Latency data is in memory and resets on restart. The "Opening visit…" timeout has not recurred, so it is monitored, not proven fixed.

### Phase 2f known limits (honest)
- The verification code proves the printout matches the clinic's record; it is not a qualified electronic signature or an e-prescription, and no regulatory compliance is claimed.
- Arabic covers the printed labels only; medicine names and instructions print as the doctor typed them. Full Arabic UI is Phase 9.
- Printing uses the browser's print dialog; page layout was checked in Edge's print media emulation, not on a physical printer.
- The QR code points to the address the doctor's browser uses (`localhost` in this demo); a real deployment needs a public address for patients and pharmacists to reach.

### Phase 2e known limits (honest)
- The on-screen signature is an image captured at the chair, witnessed by the recording doctor. It is evidence of the decision, not a qualified electronic signature, and no legal compliance is claimed.
- No fees or insurance estimates in the comparison yet (Phase 8, Manager role). Patients cannot sign remotely in the portal yet.
- The consent wording is a reasonable default, not reviewed by a lawyer or a dentist.

### Phase 2d known limits (honest)
- Templates are documentation shortcuts only; the four seeded clinic templates are demonstration content that needs dentist review.
- Editing a template does not change visits it was already applied to (by design: applied content becomes part of that draft).

### Phase 2a known limits (honest)
- Rules match catalogue terms only (exact or contained label, minimum 4 characters); medicines typed outside the catalogue get an "unchecked" note instead of a check.
- No licensed drug-interaction or dosing database; the default catalogue is demonstration content that needs dentist review.

## Known blockers (external)
- **Docker** is not installed on the development machine. Container files can be written, but building and running them can't be verified here.
- **Real email** needs SMTP credentials. Without them the code is tested against a local test SMTP server.
- **Git remote:** none, so CI has never run.
- **Licensed anatomical 3D assets:** none sourced yet.
- **Clinical review** of catalogues and templates by a dentist.
