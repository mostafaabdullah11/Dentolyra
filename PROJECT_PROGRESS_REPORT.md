# Dental Clinic: Project Progress Report

**Purpose:** a self-contained status report for an independent technical review.
**Report date:** 2026-12-16 · **Branch:** `platform-upgrade` · **Latest commit:** (Phase 4d commit, see git log) Phase 4d (sharing chosen images with the patient portal; Phase 4 complete), after `673a7c1` Phase 4c, `791a2df` Phase 4b, `2472560` tooling, `d74df63` Phase 4a, `87789e3` Phase 3e, `4ff8204` Phase 3d, `20a4d2d` Phase 3c, `184e681` Phase 3b and `c863a23` Phase 3a · **Deployment:** none (local only).
**Update rule:** this file is updated at the end of every major development session (see `CLAUDE.md`).

## How to read this report

Every capability below carries one of these labels. A feature is **Completed** only if it works end to end in the UI, API and database and has automated tests.

| Label | Meaning |
|---|---|
| **Completed** | Works end to end, with automated tests |
| **Partial** | Works, with a stated gap |
| **Planned** | No code yet; scheduled in a roadmap phase |
| **External** | Code can exist, but real use needs something outside the project (credentials, licences, hardware, a host) |
| **Research** | Needs validated models or clinical validation; would only ever be a labelled research module |

Evidence is given as file paths, test names and screenshots in the repository. Paths are relative to the repository root `Dental_Clinic_Claude_Starter/`.

**Privacy:** all people, phone numbers and emails in the system are synthetic. This report contains no passwords, keys or patient data. The synthetic demo accounts are listed in `README.md`.

---

## 1. Project summary

Dental Clinic began as a university dental-clinic system: public booking, reception, a doctor's visit workspace and a patient portal. That original scope (Phase 0) was audited on 2026-12-11 (`CURRENT_SYSTEM_AUDIT.md`). It is now being upgraded on branch `platform-upgrade` into a professional platform through ten phases (`MASTER_ROADMAP.md`).

| Phase | Scope | Status | Commit(s) |
|---|---|---|---|
| 0 | Original university system (booking, reception, visit workspace, 3D chart, portal, local AI assistant) | Completed | `3b9d7d6` … `e98a202` |
| Audit | System audit, international feature matrix, roadmap | Completed | `87dc26c` |
| 1 | Foundation repair (audit findings F1–F12) | **Completed** | `489c64e` |
| 2 | Clinical information system (slices 2a–2f) | **Completed** | `24a77ff`, `08b2bf6`, `f59aefc`, `995ad99`, `965f6eb`, `086d92c` |
| Review | Fixes for the independent review (§2a below) | **Completed** | `4817723` |
| 3 | Charting and visualization (surfaces, states, perio chart, scan viewer) | **Completed:** 3a unified dental chart, 3b 3D anatomy, 3c six-site perio chart, 3d cross-section and education mode, 3e 3D scans with viewer and comparison (`PHASE3_DESIGN.md`, approved) | 3a `c863a23`, 3b `184e681`, 3c `20a4d2d`, 3d `4ff8204`, 3e `87789e3` |
| 4 | Imaging centre | **Completed:** 4a encrypted file vault, X-rays / photos / documents in the record with upload safety checks, browser DICOM decoding and a first viewer (`PHASE4_DESIGN.md`); 4b WebGL2 viewer with sharpen and gamma, calibrated measurement, radiographic bone level and versioned annotations; 4c comparison with landmark alignment and a difference image, full-mouth mount, images of a tooth from the chart; 4d sharing chosen images with the patient portal (note with a word-list check, before/now, frozen measurements, withdrawal, audited first opening) | 4a `d74df63`, 4b `791a2df`, 4c `673a7c1`, 4d (Phase 4d commit, see git log) |
| 5 | Advanced AI | Planned | — |
| 6 | Patients and reception (durations, chairs, recalls, forms) | Planned | — |
| 7 | Specialties | Planned | — |
| 8 | Practice management, with a new Manager role | Planned | — |
| 9 | UI/UX, Arabic/RTL | Planned | — |
| 10 | Production engineering (CI, MFA, monitoring, FHIR) | Planned | — |

**Size (files in the repository at the Phase 4d commit, 2026-12-16):**
- 593 files (including screenshots, performance records, three synthetic demo scans and five synthetic demo radiographs).
- About 62,400 lines of hand-written C#, TypeScript and CSS, plus about 28,300 lines of generated EF Core migration designer and snapshot files (the earlier figure of 67,600 mixed the two and is replaced by this split).
- 122 mapped API routes, 41 database tables in the EF model and 15 migrations.

---

## 2. Completed phases and implemented features

### Phase 0: original system (baseline `e98a202`)

All of the following are **Completed**, as verified in `CURRENT_SYSTEM_AUDIT.md`:

- **Public website and booking:**
  - Online booking with an email one-time code.
  - Double booking prevented by a partial unique index.
  - Lost-slot recovery that offers alternatives.
- **Reception:**
  - Registration with a duplicate review.
  - Calendar, check-in, "send to doctor", reschedule, cancel and no-show.
  - Follow-ups.
  - Family and guardian portal links.
- **Doctor visit workspace:** guided steps (History, Diagnosis, Dental chart, Treatment, Prescription, Review & sign), draft autosave with recovery, signing and amendments.
- **Charting:** FDI permanent (11–48) and primary (51–85) teeth, an interactive 3D odontogram and a keyboard-accessible 2D chart.
- **Patient portal:** appointments, shared care-plan items, shared prescriptions, profile and booking.
- **Local AI documentation assistant:** described in §5.

### Phase 1: foundation repair (`489c64e`)

All items are **Completed**; details are in `IMPLEMENTATION_STATUS.md`.

| Item | What was built |
|---|---|
| F1 | Race-free patient chart numbers (PostgreSQL sequence `patient_code_seq`). Test: 25 parallel registrations, all distinct |
| F2 | SMTP email (MailKit). When email is not configured, the API answers an honest 503 instead of pretending |
| F3 | Clinical access policy: a doctor needs a care relationship or a booking within 7 days. Otherwise a reasoned 4-hour **emergency ("break-glass") access** applies, which is audited and reviewed by the clinical lead |
| F4 | Amendments only by the signing doctor or the clinical lead. **PostgreSQL triggers** make signed visits, their children and append-only tables immutable (SQLSTATE P0001 → HTTP 409) |
| F5 | A later visit completes an earlier planned step without editing the signed record. Duplicate completion → 409 |
| F6 | Staff lifecycle: edit, deactivate/reactivate (revokes sessions), admin reset to a temporary password, forced change, self-service change, emailed-code recovery, last-clinical-lead guard |
| F7 | Identity corrections (name, date of birth) with a mandatory reason and visible history |
| F8–F11 | Demo notices only in demo mode; approved AI note shown in the record; data-protection keys stored in PostgreSQL; AI concurrency configurable |
| F12 | `clinic-ops` CLI: AES-256-GCM encrypted backup and restore into a scratch database with row-count verification. The API serves the built SPA. Dockerfile and staging compose with Caddy TLS are written (see §11) |
| Audit viewer | Clinical-lead page with action and date filters, keyset paging and an emergency-access review |

### Phase 2: clinical information system (`24a77ff` … `086d92c`)

All slices are **Completed**.

| Slice | What was built | Evidence |
|---|---|---|
| 2a Terminology and safety | **Terminology and medicines:**<br>• 9 terminology lists in the database, managed by the clinical lead (audited, optimistic concurrency).<br>• Each term can carry risk flags, drug/allergy groups and an invasive marker.<br>• Current medicines are part of the versioned medical history.<br><br>**Rule-based safety checks**, labelled "Rule-based · not AI": allergy-group conflicts, unknown allergies, bleeding risk, antiresorptive/MRONJ, radiotherapy, healing, cardiac, pregnancy and NSAID-asthma. A high alert blocks signing until a reason is recorded; the reason is frozen with the visit and audited | `Services/ClinicalSafety.cs`, `TerminologyAndSafetyTests.cs` (12), E2E `10` |
| 2b Timeline | **Unified patient timeline**, built on request from the source tables, so it cannot disagree with the record. Filter, search and paging. History versions show what changed (for example, medicine started, stopped or changed) | `Services/PatientTimeline.cs`, `TimelineTests.cs` (5) |
| 2c Examination and SOAP | **Structured examination:**<br>• Vital signs, extra-oral, 7 soft-tissue sites, oral hygiene and BPE per sextant.<br>• Validated on the server and frozen at signing.<br>• Rule-based blood-pressure prompt.<br><br>**Other:**<br>• SOAP view of the same structured data (nothing is generated).<br>• A signed visit shows the medical-history version it was signed with | `ExaminationTests.cs` (6), E2E `11` |
| 2d Templates | **Visit templates** (personal or clinic-wide):<br>• Applying a template *merges* into the draft and never overwrites it.<br>• A preview shows what will be added, what is kept and what still needs doing.<br>• "Save this visit as a template".<br>• Management page and usage ranking.<br><br>Also added: client request time limits | `TemplateTests.cs` (3), `templates.test.tsx` (9), E2E `12` |
| 2e Treatment plans | **Multi-visit treatment plans:**<br>• Up to 3 alternatives.<br>• 4 phases (urgent, disease control, definitive, maintenance) and 4 priorities.<br>• Side-by-side comparison with rule-based safety checks **per option**.<br><br>**Decision and consent:**<br>• Chair-side signature by the patient or a representative.<br>• Consent text, plan snapshot and signature are stored append-only, with a SHA-256 hash re-verified on every view.<br><br>**Progress:** accepted items are ticked in visits, and progress is *derived from signed visits*. Database triggers freeze presented and decided plans | `PlanEndpoints.cs`, `PlanIntegrityTriggers.cs`, `PlanTests.cs` (4), `plans.test.tsx` (7), E2E `13` |
| 2f Printing and verification | **Printouts:**<br>• A5 prescription with English · Arabic labels.<br>• A4 visit summary (SOAP and amendments).<br>• A4 treatment plan with consent and signature.<br><br>**Verification:**<br>• Every printout carries a QR code and a 12-character code.<br>• The public `/verify/{code}` page recomputes the hash from the live record and reports "matches" or "changed since printing".<br>• Minimal disclosure (tightened after the review, §2a): no patient or medicine names; details on the paper can be confirmed one at a time.<br>• Demo printouts say "not valid for dispensing" | `DocumentEndpoints.cs`, `DocumentTests.cs` (3), `printing.test.tsx` (10), E2E `14`, screenshots 22–27 |

Screenshots of Phase 1 and Phase 2 are in `docs/screenshots/phase-1/` (9 images) and `docs/screenshots/phase-2/` (27 images). They were captured from the running system by Playwright scripts in `apps/web/presentation/`.

### 2a. Independent-review fixes (session of 2026-12-12)

Each finding from the independent review, what was done, and the evidence. Screenshots: `docs/screenshots/review-fixes/` (11 images, script `apps/web/presentation/review-fixes.spec.ts`).

| Review finding | Resolution | Status | Evidence |
|---|---|---|---|
| Visit step navigation clipped; notifications covering action buttons | Stepper rebuilt as a 7-column grid with full labels and connectors; on phones only numbered dots show (the step title is in the page). Toasts moved to the bottom centre, let clicks pass through, can be dismissed, and a new confirmation replaces older confirmations (an error is never pushed away by one) | Completed | screenshots 01, 05; E2E `06` mobile |
| Public QR check exposed patient initials, birth year and medicine names | The public page now shows only issuer, document type and date, doctor and counts (for example "2 medicine(s)"). A pharmacist can **confirm a detail printed on the paper** (patient name, birth date, a medicine): the server answers match / no match only, never echoes data, logs only "field: match/no match", and allows 10 checks per code per hour | Completed | `DocumentTests.cs` (asserts no name, initials, birth year or medicine in the response; 429 after 10), `printing.test.tsx`, E2E `14` |
| Distinguish verifying the electronic record from verifying the paper | The result is three explicit statements: issued by the clinic · matches (or has changed since printing) · **the paper itself is not checked by the code**; the confirm-a-detail form is how the paper's contents are checked | Completed | `VerifyPage.tsx`, E2E `14` |
| Verify consent withdrawal, revision and later treatment | New **consent withdrawal** record: who, relationship, how received (in person with signature / by phone / in writing, no signature), reason, "consequences explained", items done and not done; append-only and SHA-256 hashed. Plan becomes "Consent withdrawn": remaining items disappear from visits, a visit draft that still links them cannot be signed (clear message), done work stays. Revising afterwards carries over only unfinished items. Timeline, audit and patient portal ("Stopped at your request") show it | Completed | `PlanTests.Withdrawing_consent_…` (validation, 403, tamper → `immutable:`, stale draft sign → 409, revise), `plans.test.tsx` (3 new), E2E `13` extended, screenshots 08–10 |
| Patient-specific information in reusable templates, including free text | Server-side screen on every template text field (name, description, notes, complaints, findings, diagnosis, steps, prescriptions, referrals): phone/ID numbers, e-mail, chart codes, dates, "Mr./Mrs. Name" and any registered patient's full name are refused with a message naming the field; the offending text is never echoed or logged. Ordinary wording (doses, tooth numbers, durations) passes | Completed | `Services/TemplatePrivacy.cs`, `TemplateTests` (6-case theory + field coverage), `templates.test.tsx`, screenshot 06 |
| Unsaved changes silently lost (navigation, signing, connection failure) | Visit drafts: unsaved changes are mirrored to this tab's session storage (scoped to the doctor, cleared on save, signing and sign-out); after a reload or conflict the doctor is offered **Restore / Discard** (with a warning if the server copy changed since); failed saves retry every 10 s and immediately when the browser reports it is back online; signing explains it was not signed because saving failed. Plan editor: leave-page guard with "Save and leave". Template editor: asks before discarding | Completed | `draftBackup.ts`, `draftSafety.test.tsx` (4), plan/template guard tests; real offline → online and aborted-save → reload → restore captured by Playwright (screenshots 02–03) |
| Review prompts for incomplete examinations without forcing entries | The Review step lists what was not recorded (vital signs, extra-oral, soft-tissue sites "6 of 7 not examined", oral hygiene, BPE, dental chart), each a link to the step. It is not a blocker: blanks stay "not examined", never normal | Completed | `unrecordedChecks()` in `visitDraft.ts`, `examination.test.tsx`, screenshot 04 |
| Intermittent "Opening visit…" delay | Instrumented in this session (`Server-Timing`, per-route latency, Performance view). **Root cause found in Phase 3a** (below): EF Core query compilation on the first request after a restart; fixed by a startup warm-up | Completed (in 3a) | `Services/RequestTiming.cs`, `Services/QueryWarmup.cs`, `MonitoringTests.cs`, `monitoring.test.tsx`, screenshot 11 |

### Phase 3a: unified dental chart (session of 2026-12-12)

The design note `PHASE3_DESIGN.md` (asset licence research, four approaches, decision) was approved by the owner. Slice 3a delivers the data model every later visualization uses, and the 2D chart on top of it. Screenshots: `docs/screenshots/phase-3/` (9 images, script `apps/web/presentation/phase3-chart.spec.ts`).

| Capability | What it does | Status | Evidence |
|---|---|---|---|
| Unified chart model | Each entry is tooth + condition (17: caries, fracture, wear, periapical lesion, watch, other, filling, sealant, crown, veneer, root canal, implant, bridge abutment, pontic, extraction, missing, unerupted) + surfaces (M, O/I, D, B/F, L/P, cervical) + status (existing / planned / done today) + material. Several entries per tooth per visit. Validated in the browser, the API (`DentalChart.Validate`) and the database (check constraints). Earlier free-text findings were classified once by the migration; their text is unchanged | Completed | `Clinic.Domain/DentalChart.cs`, migration `ChartModel`, `ChartTests` |
| Chart over time as a replay | The chart is computed from signed visits in signing order (a crown removes caries and fillings, a filling subtracts its surfaces from caries, an extraction clears the tooth, planned work is fulfilled when done, …). C# and TypeScript implementations share one golden fixture so they cannot drift | Completed | `tests/fixtures/chart-replay.json` (12 cases), `ChartModelTests`, `chartModel.test.ts` |
| 2D anatomical chart | Crown and root profile per tooth type, five-surface diagram oriented to the arch, condition graphics (caries and fillings on their surfaces, crown, root filling, implant, pontic, periapical lesion, missing, planned extraction), planned work hatched, teeth changed in this visit tinted. Permanent, primary and **mixed** dentition (default from age and charted teeth). One tab stop and arrow keys; each tooth's accessible name lists its conditions | Completed | `ToothFigure.tsx`, `ToothChart.tsx`, `chart.test.tsx`, screenshots 01, 05–07 |
| Chart editor in the visit | "On this tooth" (conditions with since-date, open work), condition chips, clickable surface picker, status, material, note, live "Will record: Tooth 36 · Filling (MO, Composite), planned" preview, inline validation, list of today's entries with remove and **"Add … to treatment"** | Completed | `ChartStep.tsx`, `chart.test.tsx`, E2E `01`, `08`, `15`, screenshots 02–03 |
| Open planned work on the chart | Unfinished planned steps of earlier visits and accepted plan items with a tooth are drawn as planned, with their source | Completed | `GET /api/doctor/patients/{id}/chart` (`openWork`), `ChartTests` |
| Compare visits, play the history | Record → "Dental chart": the chart after any signed visit, side by side with another visit and a list of changes per tooth; playback through all visits | Completed | `PatientChartView.tsx`, `chart.test.tsx`, E2E `15`, screenshots 08–09 |
| 3D model uses the same state | Crown colours from the chart state; absent teeth as ghosts. Anatomy and surfaces in 3D are slice 3b | Partial | `Odontogram3D.tsx`, screenshot 04 |

### Phase 3b: 3D anatomy, surfaces and performance (session of 2026-12-12)

The 3D chart was rebuilt on the 3a chart state. Everything is generated in the browser from dimension tables (no third-party meshes, so no licence question). Screenshots: `docs/screenshots/phase-3b/` (13). Measurements: `docs/perf/phase3b-3d.json`.

| Capability | What it does | Status | Evidence |
|---|---|---|---|
| Procedural anatomy | Crowns lofted per tooth type with occlusal relief (cusps, fossa and groove; canine tip; incisal edge), roots with the usual count per tooth, canals, gums with a scalloped margin and a healed ridge over gaps; permanent and primary sizes | Completed | `anatomy.ts`, `gingiva.ts`; 16 unit tests (`anatomy3d.test.ts`); screenshots 01–05 |
| Conditions on 3D surfaces | Every crown triangle knows its surface (M, O/I, D, B/F, L/P, cervical); caries and fillings are painted on their surfaces, crowns / abutments / pontics / implant crowns as shells (full metal as gold), bridge connectors, planned work striped or see-through, planned extraction in red stripes, missing teeth as ghosts | Completed | `scene3d.ts`; screenshots 01, 04, 06 |
| Roots (X-ray) mode | Translucent gums and roots; root fillings, implant fixture, apical lesion and unerupted teeth become visible | Completed | screenshots 02, 03, 10; E2E `06` (roots add geometry) |
| Primary and mixed dentition in 3D | Mixed dentition decided per position from age and charted teeth; successors inside the jaw | Completed | `layout.ts` tests (exact lists at age 8); screenshots 09–11; E2E `08` |
| Click a surface to chart it | Hover names tooth, surface and conditions; the click selects the tooth and pre-selects the surface in the entry editor | Completed | E2E `06` (surface pick → entry recorded on tooth 11), screenshot 07 |
| Navigation | Five camera views, focus on the tooth's front, zoom, keyboard (arrows along the arch and across jaws, Enter, +/−, Home), open-mouth hinge, turntable, full screen with an info panel | Completed | E2E `06` (keyboard), screenshots 06, 08 |
| Touch and phones | Tap to select, double-tap to focus, pinch to zoom; camera views under the model in one row; camera steps back on portrait screens | Completed | Evidence run (touch tap selects 16), screenshot 13; E2E `06` (phone width, no overflow) |
| Chart over time in 3D | Record → Dental chart → "3D model" shows the chart after the chosen visit | Completed | screenshot 12 |
| Measured performance | 0.61 s to open the 3D view; 144 fps (the display's refresh rate) on both the Intel UHD and the RTX 4050; median render CPU 0.7 ms; dragging with a real mouse: p95 frame interval 7.1 ms; 64 k triangles (85 k with roots), 48–99 draw calls | Completed | `docs/perf/phase3b-3d.json`, `IMPLEMENTATION_STATUS.md` (table) |

Found and fixed by the evidence runs: a missing tooth was drawn solid after a repaint (three.js keeps an opaque shader until told to recompile); "Focus tooth" used the camera angle of an unfinished animation; gums were not built for an empty chart; render stats were reported only once; tooth numbers overlapped at the sides; the camera-view bar was clipped on phones.

---

### Phase 3c: six-site periodontal chart (session of 2026-12-12)

A full periodontal chart inside the Examination step, built for speed at the chair and for honest comparison over time. Screenshots: `docs/screenshots/phase-3c/` (10). Measurements: `docs/perf/phase3c-perio.json`.

| Capability | What it does | Status | Evidence |
|---|---|---|---|
| Six-site data per tooth | Pocket depth, recession (negative = margin above the CEJ), CAL computed where recession was recorded, bleeding, pus, plaque, mobility 0–3, furcation 0–3 only at the tooth's real entrances, note. Stored with the visit and locked at signing by the database trigger | Completed | `Periodontal.cs`, migration `PerioChart`; `PerioTests.cs` (save → sign → frozen) |
| Fast keyboard entry | Type digits and the cursor follows the usual path round the mouth (upper buccal, upper palatal, lower lingual, lower buccal), skipping teeth the dental chart shows as absent; `+` for 10–15, `-` for recession above the CEJ, B/P/S for bleeding/pus/plaque, M mobility, F furcation, Backspace to step back, arrows to move. On-screen keypad for touch; full-screen mode | Completed | E2E `16`; evidence run: full mouth (186 sites) in 565 keys; key → paint p95 29.5 ms |
| Graph | Gingival margin and pocket depth drawn per side, mirrored around the tooth numbers like a paper chart; the earlier exam in grey; hover any site for its readings | Completed | screenshots 02–04, 09; E2E `16` (hover readout) |
| Exam comparison | Sites ≥2 mm deeper or shallower and attachment ≥2 mm worse or better are flagged on the cells (also for screen readers) and counted; every figure shows its change. Smaller changes are not highlighted (within probing variability) | Completed | screenshots 05, 07, 09; `perio.test.tsx` |
| Figures, not diagnoses | Sites probed, BOP %, plaque %, sites ≥4 mm, deepest pocket, mean CAL; the same numbers from C# and TypeScript (shared fixture). No stage, grade or diagnosis is derived, and the screen says so | Completed | `tests/fixtures/perio-summary.json`; screenshot 05 |
| Connected workflow | BPE guidance (code 3 → sextant chart after initial therapy, code 4 → full chart); "Last chart" line; Review & sign asks for the chart after a BPE 4; summary in the SOAP note and the unified timeline; record → "Periodontal": any chart against any earlier one, figures over time | Completed | screenshots 01, 06–08, 10; E2E `16` |
| Demo data | Maya Hassan: a healthy September baseline and a November exam with gingival swelling (deeper readings, unchanged attachment, more bleeding), generated deterministically | Completed | `SeedPerio.cs`; E2E `16` (seeded comparison) |

Found and fixed during the slice: a scripted edit had removed three existing lines from the visit endpoints (chart events in the visit response, examination validation and saving). The first full E2E run caught it; restored, and every suite re-run green. From the screenshot review: the earlier exam's line was invisible when attachment was unchanged (now the earlier margin is drawn too), "0 % plaque" read as a finding when plaque had simply not been marked (now "none marked"), the chart was wider than the visit step (narrower columns plus full-screen mode), and a five-option switch overflowed on phones.

### Phase 3d: cross-sections and patient-education mode (session of 2026-12-12)

"Inside the tooth": a cross-section of the selected tooth that follows what is charted and what was probed, as a labelled diagram and a 3D cut-away, and an education mode that walks the patient through the planned treatment on their own tooth. Screenshots: `docs/screenshots/phase-3d/` (16). Measurements: `docs/perf/phase3d-section.json`.

| Capability | What it does | Status | Evidence |
|---|---|---|---|
| Analytic cross-section | Computed from the same parameters as the 3D teeth (crown outline cut in closed form, roots ring by ring): enamel, dentin, pulp chamber with horns, canals, ligament, gum, pocket and schematic bone, for all 52 permanent and primary teeth, cheek-to-tongue or front-to-back at any position (slider) | Completed | `sectionGeometry.ts`; `section.test.tsx` (every tooth × orientation × five positions; layers nested) |
| The patient's chart in the section | Decay under the charted surfaces, fillings and sealants by material, crowns on a prepared stump (metal coping for metal-ceramic), root canal treatment (access, core, root filling), implants with bone on the fixture, pontics, sockets, unerupted teeth, root-tip lesions; planned work in the planned orange with a hatch. The default plane shows what is charted; a surface or lesion outside the plane is named with "Show it" | Completed | screenshots 01, 05, 06; `section.test.tsx`; E2E `17` |
| Gum from the periodontal chart | Margin and pocket on each side from the nearest probing site of this visit's chart (or the last signed one); the drawn pocket equals the labelled reading, bleeding marked; bone level labelled schematic; healthy default with a note when nothing was probed | Completed | screenshots 01, 05; E2E `17` (5 mm bleeding pocket entered in the Examination step, shown in the section) |
| 3D cut-away | Tooth, gum and bone clipped by the plane with the cut faces filled by the same polygons as the diagram; optional ghost of the removed half; drag, wheel and keyboard; diagram fallback without WebGL. Measured: cut faces rebuilt in 0.8 ms (p95 1.7 ms) per plane move, slider to frame p95 26.9 ms, turning at the display's full 120 Hz | Completed | screenshots 02–04, 07; `docs/perf/phase3d-section.json`; E2E `17` (caps, slider, keyboard) |
| Patient-education mode | "Explain to patient" opens a full-screen view titled with the tooth's plain name. Each planned item becomes steps on the patient's own tooth (filling 3, crown 4, root canal treatment 4, extraction 3, implant 4, veneer 3, sealant 2, pontic 2) with plain text, Play, arrow keys and a 3D toggle; findings explained in general terms; a gum page with the deepest reading and bleeding sites against the usual 1–3 mm and a healthy comparison. No diagnosis, stage or grade; every page says "not a diagnostic image" and that the wording is demonstration text for dentist review | Completed (chair-side; English; sharing with the patient is Phase 6) | screenshots 08–14, 16; `section.test.tsx`; E2E `17` |
| Accessibility | Diagram with a title and a description listing every label and pocket reading; keyboard-operable 3D; modal dialog with focus trap, Escape and focus return; phone layouts without page overflow | Completed | `section.test.tsx`; E2E `17` (phone) |

Found and fixed during the slice (by the new tests and the screenshot review): the diagram's accessible name contained its whole description; a periapical lesion disappeared from off-centre planes (now an ellipsoid at each root tip cut by the plane, with "Show it" where a plane still misses it, e.g. the widely flared roots of primary molars); the 3D legend showed a planned filling in the existing material's colour; the first-frame timing measured an empty scene; on phones the disclaimer took a fixed slice of the screen; one evidence screenshot duplicated another.

### Phase 3e: 3D scans in the patient record (session of 2026-12-13 to 2026-12-14)

The clinic's own intra-oral or model scans (STL, PLY, OBJ from any scanner) become part of the record. They are checked and stored on the clinic's server and opened in a 3D viewer with measurement and cuts. Two visits can be compared on the same surface. Screenshots: `docs/screenshots/phase-3e/` (14). Measurements: `docs/perf/phase3e-scans.json`.

| Capability | What it does | Status | Evidence |
|---|---|---|---|
| Checked, unchangeable storage | The server parses binary and ASCII STL, both PLY encodings in both byte orders, and OBJ before storing anything. It checks exact sizes, index ranges, finite coordinates, at least 1 and at most 5 M triangles, and at most 100 MiB; each failure has a specific message. Content is stored in 1 MiB chunks in PostgreSQL, so the verified backup covers it. Database triggers make content and metadata unchangeable; a scan can only be removed from view, once, with a reason. Downloads are `no-store`; uploads, lists, views and removals are audited | Completed | `Scans.cs`, `ScanEndpoints.cs`, migration `PatientScans`; `ScanTests.cs` (11 tests incl. tamper attempts) |
| Scans in the record | The record has a "3D scans" view. Cards show what each scan shows, the date, format, triangles, size in mm and note. Actions are "Open in 3D", "Compare with" (the earlier scan of the same jaw), "Download" and "Remove" (with a reason). "Add scan" accepts a dropped or chosen file, checks it in the browser first, guesses the jaw from the file name, takes the date from a linked visit and shows upload progress | Completed | screenshots 01, 02, 12; `scans.test.tsx`; E2E `18` |
| Viewer | Opens in a lazy-loaded page; parsing runs in a Web Worker, which welds STL/OBJ into smooth indexed meshes. Each scan is oriented automatically (biting plane, side the teeth face, front of the arch), with "Turn over" for a wrong guess. Five views; Scan colour, Stone and Detail looks; distance measurement in mm; turntable; save image; full screen; touch; keyboard (arrows, + / −, Home) | Completed | screenshots 03–05, 09; `scanGeometry.test.ts`; E2E `18` |
| Cut with a profile | Cuts side to side, front to back or level, at any position, optionally showing the other side. The outline is drawn on the model, with a profile in millimetres and a scale bar docked beside the 3D view (below it on phones); both visits are overlaid when comparing | Completed | screenshots 06, 08, 14; E2E `18` |
| Comparison of two visits | The newer scan is lined up on the older one automatically (trimmed ICP, average gap before and after, overlap). Show either scan, both side by side with one camera, or a change map (blue in / grey / orange out at ±0.25, ±0.5 or ±1 mm). Click a point to read the change there; the summary gives the share of the surface beyond ±0.2 mm. Labelled "A visual comparison of two scans, not a diagnosis" | Completed (visual comparison; not a validated measurement) | screenshots 07, 08, 11, 13; E2E `18` |
| Timeline | A new Imaging type: "3D scan added" (date taken, note, uploader, visit, "Open 3D scan" link) and "3D scan removed" with the reason | Completed | screenshot 10; `ScanTests.cs`; E2E `18` |
| Demo data | Maya Hassan has three synthetic scans generated from the 3b procedural anatomy: upper and lower jaw in September, and the lower jaw in November with the gum margin swollen by up to 0.45 mm. This matches her seeded November perio exam. No real anatomy | Completed | `SeedScans.cs`, `apps/web/scripts/demo-scans.ts` |
| Performance on a large scan | A 42.6 MB, 892,416-triangle STL: uploaded and checked in 2.3 s, opened in 1.42 s, turned at the display's full 144 Hz (median 6.9 ms per frame with a real mouse). A click takes 55.5 ms, a cut outline 47 ms, alignment 122 ms and the change map 753 ms | Completed (measured) | `docs/perf/phase3e-scans.json`; screenshot 11 |

Found and fixed during the slice (by the tests and the screenshot review):
- STL files looked faceted and used three times the memory. They are now welded.
- The change map of the large scan took 3.2 s. The search grid is now sized from the surface area, which brought it to 0.75 s.
- Showing both scans at once flickered (z-fighting). That mode was replaced by side by side.
- The cut profile covered the model. It now docks beside it.
- The scale label crossed its bar.
- The timeline was stale after a scan was removed.
- "up" matched inside other words when guessing the jaw.
- PLY colours came back as 0–255.
- A test fixture for orientation was a mirror image.

### Phase 4a: imaging centre, encrypted file vault and first viewer (session of 2026-12-14 to 2026-12-15)

Radiographs, photos and documents become part of the record. Every file is checked by its content, cleaned of hidden location data, checked against the patient for DICOM, stored encrypted, and opened in a browser viewer built for radiographs. Design and the deviations from it: `PHASE4_DESIGN.md`. Screenshots: `docs/screenshots/phase-4a/` (11). Measurements: `docs/perf/phase4a-imaging.json`.

| Capability | What it does | Status | Evidence |
|---|---|---|---|
| Encrypted file vault | Each file gets its own random 256-bit data key; content is split into 1 MiB chunks encrypted with AES-256-GCM, with the file id, chunk index and last-chunk flag bound as associated data (no swapping, reordering or truncation without detection). The data key is wrapped by a master key from configuration, never the database, with key ids for rotation. Append-only triggers on both tables. Outside Development the API refuses to start without a key. A file that fails its integrity check is never served | Completed | `FileVault.cs`, migration `ImagingVault`; `FileVaultTests` (round trip, tamper, swap, reorder, truncate, missing chunk, wrong and unknown key, rotation, triggers, key validation) |
| New 3D scans in the vault | Scan uploads from 3e are now stored encrypted too; older scans still stream from their plain chunks | Completed | `ScanEndpoints.cs`, `SeedScans.cs`; `ScanTests` (ciphertext does not contain the file), `ImageTests` (legacy scan still opens) |
| Checked upload | JPEG, PNG, WebP, PDF and DICOM recognised by their bytes, never the name; sizes read from the headers; up to 60 MB. JPEG EXIF/XMP/IPTC/comments, PNG text and time chunks and WebP EXIF/XMP removed without re-encoding (orientation kept as a field); a browser-made preview accepted only as a small checked image. Duplicates (same cleaned content for the patient) refused with the existing image named. A PDF can only be filed as a document | Completed | `Imaging.cs`, `ImageEndpoints.cs`; `ImagingFormatTests`, `ImageTests` |
| Wrong-patient check (DICOM) | The patient name and birth date written in a DICOM file are compared with the record (any order, case and accents ignored). The upload dialog shows the comparison before sending; the server repeats it, and a mismatch is refused (409) unless the doctor gives a reason of 10–300 characters, which is stored, shown on the image and in the timeline, and audited | Completed | `ImageTests`; `dicom.test.ts`, `imaging.test.tsx`; E2E `19`; screenshot 07 |
| Images in the record | An "Images" view groups images by date and visit, with filters (X-rays, photos, documents), previews, teeth by quadrant, safety badges ("Name in file differed · confirmed", "Location removed"), download, correction (kind, teeth, date, visit, note; versioned, each change kept as before/after) and removal with a reason. Several files can be added at once; the kind is guessed from the name or DICOM modality and the date from the DICOM study date | Completed | `ImageLibrary.tsx`; `imaging.test.tsx`; E2E `19`; screenshots 02, 08, 09 |
| DICOM in the browser | Own parser and decoder (no library): explicit and implicit VR little endian, explicit big endian, nested sequences, 8/16/32-bit pixels (signed, stored-bit masking, rescale), MONOCHROME1/2, RGB, YBR_FULL(_422), RLE lossless and JPEG baseline. JPEG lossless, JPEG-LS and JPEG 2000 files are stored and downloadable, and the viewer says it cannot show them | Completed for the listed encodings | `dicom.ts`; `dicom.test.ts` (15 tests incl. the three seeded files read from disk) |
| Viewer | Contrast (DICOM window, drag or right-drag; presets from the file, auto 0.5–99.5 %, full range), negative, zoom (wheel, pinch, keys, fit, 1:1), pan, rotate, mirror, scale bar from the pixel spacing, filmstrip and Page Up/Down, EXIF orientation applied; PDF opens in the browser's reader. Patient name and image title stay above the viewer; viewing and downloading are audited | Completed (upgraded in 4b, below) | `ImageViewer.tsx`; E2E `19` reads the drawn pixels back to prove contrast and the negative change them; screenshots 03–06, 10, 11 |
| Timeline | "Image added" (kind, date, teeth, note, the confirmed mismatch reason as a warning, "Open image" link) and "Image removed" with the reason | Completed | `PatientTimeline.cs`; `ImageTests`; screenshot 01 |
| Demo radiographs | Maya Hassan has three synthetic DICOM radiographs (two periapicals, one bitewing; five since 4c, see below; 12-bit, 0.04 mm pixels, one file in each of explicit, implicit and RLE encoding) generated from the 3b procedural teeth, matching her chart (root-canal-treated 16 under a crown, amalgam on 36, decay on 46, sealant on 47). Stylised, not clinically realistic, and labelled as synthetic in the record | Completed | `apps/web/scripts/demo-radiographs.ts`, `SeedImages.cs`; `SeedImageTests` |
| Performance | Four evidence runs on the same shared PC (timings varied up to about 3× with background load; all four are in the perf file). Seeded 1025 × 775 radiographs: decoded in 8–65 ms (median per image, 5 openings each), first drawn in 7–24 ms; contrast drag redraw median 7–20 ms, p95 9–23 ms. A 3000 × 1500 synthetic image (9 MB): decode 84–220 ms, first draw 35–122 ms, contrast drag redraw median 35–119 ms, p95 48–185 ms. That is not smooth enough on large panoramic images, so 4b moves rendering to WebGL2. Three files (incl. the 9 MB one) uploaded, checked, cleaned and encrypted in 1.1–3.2 s on the local stack | Completed (measured) | `docs/perf/phase4a-imaging.json` |

Found and fixed during the slice:
- The contrast lookup rounded half to even when stored in a typed array, so a photo's default window shifted odd pixel values by one. It now floors, and the default window shows a photo unchanged (test added).
- When the server found a different patient than the browser (e.g. a name the browser could not read), the row kept the browser's empty reading. It now shows the name and birth date the server read.
- **The whole app kept the previous page's scroll position on navigation** (pre-existing), which could leave the patient's name and the page title scrolled out of view, for example when opening an image from a long record. A router-level scroll restoration now opens each new page at the top, returns to the previous position on Back, and keeps the position when only the record's view changes.
- From the screenshot review: the viewer toolbar wrapped onto two rows (Download is now icon-only on medium stages), and the visit date broke onto its own line in the image details.
- The staging compose file had no vault key and its proxy would have refused image uploads over 25 MB; both added (not run: no Docker or Caddy here). A blank rotation slot is now ignored instead of stopping the API.

### Phase 4b: WebGL2 viewer, calibrated measurement and annotations (session of 2026-12-15)

The viewer now draws radiographs on the graphics card, and a doctor can measure on them. Measurements are calibrated, saved as numbered versions that are never overwritten, and appear in the timeline. Design: `PHASE4_DESIGN.md` (4b). Screenshots: `docs/screenshots/phase-4b/` (13). Measurements: `docs/perf/phase4b-viewer.json`.

| Capability | What it does | Status | Evidence |
|---|---|---|---|
| WebGL2 rendering | The image is uploaded once as a 32-bit float texture at its own resolution. One fragment shader pass applies an unsharp mask, the contrast window, gamma and the negative. Zoom, pan and rotation stay a CSS transform, so moving the image never redraws it. Canvas 2D runs the same arithmetic as a fallback: when WebGL2 is missing, when the texture is too large or when the context is lost (`?renderer=canvas2d` forces it). With sharpen 0 and gamma 1 it equals the 4a output | Completed | `renderer.ts`; `measure.test.ts` (CPU path equals 4a); E2E `19` reads the drawn pixels back; evidence run on both renderers |
| Sharpen and gamma | An "Adjust" panel with sharpen (0–1.5) and gamma (0.4–2.5) sliders, a reset, and the active renderer with its last draw time | Completed | `imaging.test.tsx`; E2E `20`; screenshot 01 |
| Measurement tools | Length, angle, radiographic bone level, arrow with text and note. Each is placed with a click per point, or by press-drag-release for two-point tools. Points can be dragged afterwards, hover highlights the item, and Delete removes it. Shortcuts: M measure, S select, Escape cancel. A hint under the image names the next point to place | Completed | `AnnotationLayer.tsx`, `ImageViewer.tsx`; E2E `20`; screenshots 02, 04–07, 12, 13 |
| Calibration | The scale used is shown and its source is named. The order of precedence is: a calibration line the doctor draws over a known length, then the DICOM pixel spacing, then none (values shown in pixels and marked uncalibrated). The server recomputes mm per pixel from the line and refuses lines under 10 px or lengths outside 0.1–300 mm | Completed | `Annotations.Normalise`; `ImageAnnotationTests`; `measure.test.ts`; E2E `20`; screenshot 03 |
| Radiographic bone level | Three points per tooth (CEJ, bone crest, apex). The distance CEJ→crest is projected onto the root axis and shown in mm and as a % of root length, with its third (coronal, middle, apical). It is linked to an FDI tooth and labelled as a measurement for the dentist to interpret, not a diagnosis | Completed | `annotations.ts` (`boneLevelOf`); `measure.test.ts`; E2E `20`; screenshot 04 |
| Versioned annotations | Each save adds a numbered version. Earlier versions can be viewed read-only or used as the start of a new one, and nothing is overwritten. The database refuses updates and deletes, numbering out of order, and saves on a removed image. A save made from an outdated version gets 409 with the newest version; the viewer then merges (the newest version plus the doctor's new items) and asks them to check it before saving again. Saving unchanged content returns the existing version. Audited | Completed | `ImageAnnotationEndpoints.cs`, migration `ImageAnnotations`; `ImageAnnotationTests` (three racing saves → one created, two conflicts; triggers; access); `imaging.test.tsx` (merge); E2E `20`; screenshots 06, 08, 09 |
| In the record | The library tile shows "N measurements". The timeline shows "Measurements saved" with the version and a summary (for example "1 bone level, 1 length, 1 note, calibrated") and an "Open measurements" link. Leaving with unsaved measurements asks first | Completed | `PatientTimeline.cs`; E2E `20`; screenshots 10, 11 |
| Performance | Median contrast-drag redraw over two evidence runs on the same shared PC (Intel UHD through ANGLE/Direct3D 11). 3000 × 1500 image: WebGL2 3.7–5.2 ms, Canvas 2D 66.6–188.9 ms; with sharpen and gamma on: WebGL2 7.1–8.3 ms, Canvas 2D 339–960 ms. Seeded bitewing: WebGL2 2.8–4.0 ms, Canvas 2D 31.2–31.7 ms. Large-image contrast dragging is now smooth on this integrated GPU | Completed | `docs/perf/phase4b-viewer.json`; `presentation/phase4b-viewer.spec.ts` |

Found and fixed during the slice:
- From the screenshot review: the bone-level and arrow labels covered their own handles, and the arrow label could drift over the readout at the stage edge. Labels now keep clear of the points and stay inside the image area. The unsaved-changes dot wrapped the tab label. A read-only version notice opened hidden under the sticky tabs; the side panel now scrolls to the top when the viewed version changes.
- The E2E pixel check read a WebGL canvas directly, which returns nothing without a preserved buffer. It now copies the canvas through a 2D canvas.
- Tooling (`2472560`): the C# Dev Kit failed to install its own SDK because the elevation prompt was dismissed. The signed installer was run with elevation (SDK 10.0.405 added beside 10.0.116 and 10.0.301; `global.json` unchanged). A raw-SQL test was switched to a parameterised query that the newer SDK's analyser requires.

### Phase 4c: comparison over time, full-mouth mount, images of a tooth (session of 2026-12-16)

A dentist can now put two films of the same teeth next to each other, line them up with four clicks and see what changed. The patient's radiographs form a full-mouth mount without anyone arranging them, and a tooth on the chart leads straight to its X-rays. No new tables or endpoints: everything comes from the audited image list. Design: `PHASE4_DESIGN.md` (4c). Screenshots: `docs/screenshots/phase-4c/` (11). Measurements: `docs/perf/phase4c-compare.json`.

| Capability | What it does | Status | Evidence |
|---|---|---|---|
| Comparison page | Two images, always earlier → later: side by side with one shared zoom, pan and rotation, overlay with an opacity slider, swipe with a divider (drag or arrow keys), and for radiographs a difference image. Each film keeps its own contrast; saved measurements can be shown on both. Mode and alignment stay in the address. Two-finger pinch zooms both | Completed | `ImageCompare.tsx`; `imaging.test.tsx`; E2E `21`; screenshots 02, 05, 06, 11 |
| Lining up by two landmarks | The dentist clicks the same two points on each film. Scale, rotation and shift follow exactly and are stated in words ("scale 1.03 × · turned −2.2° · moved 1.0 mm"); undoable. Points under 20 px apart or a scale change beyond 1.6 × are refused with the reason. Before lining up, films are shown at the same physical size and the screen says "Not lined up yet" | Completed | `compare.ts`; `compare.test.ts` (exact recovery, refusals); E2E `21` (known synthetic geometry recovered, corners within 2 px); screenshot 04 |
| Difference image | One WebGL2 pass resamples the later film into the earlier one's pixels, averages 3 × 3, matches brightness and colours changes above a threshold: orange lighter, blue darker in the later film, over the earlier film in grey. A legend, a threshold slider, the brightness correction shown, and a warning until the films are lined up. The words describe pixels; the dentist interprets them. Canvas 2D gives the same picture | Completed | `renderer.ts`; `compare.test.ts`; E2E `21` (GPU vs CPU pixel by pixel, mean under 1.5 levels); screenshots 03, 07, 08 |
| Full-mouth mount | The radiographs placed in a labial mount (patient's right on the left) by their kind and teeth: 7 upper and 7 lower periapical regions, right and left bitewings, a panoramic band. "Newest of each region" or one series by date; each region links to its comparison with the earlier film. Correcting a film's teeth moves it | Completed | `mount.ts`, `ImageMount.tsx`; `mount.test.ts`; E2E `21`; screenshot 01 |
| Images of a tooth | The visit's chart step and the record's dental chart list the selected tooth's X-rays and photos, newest first, with "Compare the newest two X-rays". The viewer and each library tile have a Compare link to the nearest earlier film of the same kind and teeth | Completed | `ToothImages.tsx`; `chart.test.tsx`; E2E `21`; screenshots 09, 10 |
| Demo data | Two more synthetic bitewings for Maya Hassan: the left side, and an earlier right bitewing "from the previous dentist" generated from the same scene with 46 and 47 still healthy, turned −2.2°, scaled 1.03 × and moved 1 mm, so the alignment can be checked against a known answer | Completed | `demo-radiographs.ts`, `Seeder.cs`; `SeedImageTests` |
| Performance | Opening a comparison (both 1025 × 775 films downloaded, decoded and drawn): median 937 ms. Difference redraw: WebGL2 median 3.3 ms, Canvas 2D 420 ms (fallback only). Coloured share: 30.3 % before lining up, 2.7 % after | Completed (measured) | `docs/perf/phase4c-compare.json`; `presentation/phase4c-compare.spec.ts` |

Found and fixed during the slice:
- From the screenshot review: the single-stage views kept the zoom that fitted a half-width side-by-side pane, so the films used half the stage; a fitted view now stays fitted when the stage changes size. The mount board was cut off in the record column (minimum width reduced). The pane labels' inset shadow looked like a bracket (now a dot). The side-by-side panes were too tall for a laptop screen. The demo left bitewing showed tooth 28, which her chart records as missing (regenerated).
- Brightness matching first used a least-squares fit, which shrank the gain to 0.51 on unaligned films and would hide real change; it now matches mean and spread.
- The comparison advertised pinch zoom without handling two fingers; implemented and tested with real touch input.

### Phase 4d: sharing chosen images with the patient (session of 2026-12-16)

The dentist can now show a patient their own X-ray or photo in the portal, with a note in everyday words, an earlier film as "before" and, if wanted, the measurements. The patient sees only what was shared, and the dentist sees when it was first opened. This completes Phase 4.

| Capability | What it does | Status | Evidence |
|---|---|---|---|
| Share records | One row per decision: image, optional "before", optional measurement version (frozen), note, who and when; withdrawal (who, when, reason) and the first opening are filled in once each. The database refuses deletes and other changes, images of another patient or removed images, and a measurement version that does not exist; one active share per image or pair | Completed | `ImageShares.cs`, migration `20261215233717_ImageShares`; `ImageShareTests.The_database_keeps_shares_as_they_were_made` |
| Sharing (dentist) | "Share" in the viewer and "Share this comparison with the patient" on the comparison page. Note of 10–600 characters; a wording check from a fixed list of about 30 dental terms suggests everyday words with a "Use" button and flags long sentences (labelled "a fixed word list, not AI"); "Show it with" offers only images of the same group; measurements optional. Each share shows its state; withdrawal asks for a reason; library tiles say "Shared with patient"; the timeline records sharing, opening and withdrawal | Completed | `ImageShare.tsx`, `ImageShareEndpoints.cs`; `share.test.tsx`; E2E `22-share`; screenshots `docs/screenshots/phase-4d/01–06, 15–17` |
| My images (patient) | A portal page with each shared image: preview (Before and Now for a pair), a plain title ("Close-up X-ray of your lower left first molar"), what that kind of image is, the teeth by name or side, the dentist's note and name, "New" until opened. Files are reachable only through an active share of a linked patient; no file names or uploader shown; every listing and opening audited | Completed | `PatientImages.tsx`, `portalImages.ts`; `ImageShareTests.The_portal_shows_shares_only_to_accounts_linked_to_that_patient`; screenshots 07, 12 |
| Patient viewer | Decoded in the browser like the clinic viewer: drag, wheel, pinch and keys to zoom and move, brightness and contrast, the dentist's measurements on or off, a before/now divider or side by side; "Book a visit" for questions; "This image is no longer shared" after withdrawal | Completed | `PortalImageViewer.tsx`, `useLayer.ts`; screenshots 08–11, 13–14 |
| Performance | Portal list 171 ms median from page load; before-and-now viewer 939 ms median to both 1025 × 775 DICOM films drawn (p95 1.43 s); portal list API 8 ms median | Completed (measured) | `docs/perf/phase4d-share.json`; `presentation/phase4d-share.spec.ts` |

Found and fixed during the slice:
- Two withdrawals or two first openings at the same moment: the second hit the database guard and returned 500. Both are now one conditional update (the losing withdrawal gets 409); tested with four parallel requests.
- From the screenshot review: Before/Now date tags were clipped on paired previews (now "Before"/"Now"; the dates are in the text), teeth were listed unsorted after a doubled "Teeth:" (now grouped by side: "upper right 14–17 · lower right 44–47"), the phone viewer was mostly empty around a landscape film (stage height now follows the width), and the Withdraw button was cramped (the row wraps).

---

## 3. End-to-end workflows by role

Every workflow below is **Completed** and is exercised by at least one browser E2E test against the real API and PostgreSQL (`apps/web/e2e/`, 44 tests).

### Public visitor (no account)
1. Browse services and dentists, then book online: choose a doctor, date and slot, enter contact details and confirm with an emailed one-time code. *(E2E `01`, `03`)*
2. Two people racing for the same slot: exactly one confirms; the other is offered alternatives. *(E2E `03`)*
3. Check a printed document at `/verify`: scan the QR code or type the code, and see "Matches the clinic's record" or "changed". *(E2E `14`)*

### Reception
1. Register a walk-in patient (duplicate review), book, reschedule and cancel. Handle follow-ups and unlinked online bookings. *(E2E `07`)*
2. Day flow: check in, then send to the doctor; mark no-shows. *(E2E `01`)*
3. Correct a misspelt name or date of birth with a documented reason. *(E2E `09`)*
4. Link portal accounts as Self or Guardian; a shared family email sees only the linked charts. *(E2E `02`)*
5. Reception never receives clinical data. The server enforces this on every protected API. *(E2E `02`, backend `AuthTests`)*

### Doctor
1. Work from today's queue and open a visit, which has 7 steps: History, Examination, Diagnosis, Dental chart, Treatment, Prescription, Review & sign. *(E2E `01`, `11`)*
2. Record the medical history and medicines, then review rule-based safety alerts. A high alert needs a reason before signing. *(E2E `10`)*
3. Apply a visit template (merge preview) or save the visit as a template. *(E2E `12`)*
4. Chart findings on the 3D or 2D chart, including primary teeth. *(E2E `06`, `08`, `15`)* Record a six-site periodontal chart by keyboard or keypad, compared with the previous exam. *(E2E `16`)*
5. Use the AI assistant: generate a draft note with the local model, edit it, then approve or discard. *(E2E `08`, real model)*
6. Sign the visit. The signed record is immutable; corrections are dated amendments. *(E2E `01`, `04`)*
7. Build a treatment plan with alternatives and present it. The patient signs a decision on screen, and accepted items are carried out in later visits. *(E2E `13`)*
8. Print a prescription, visit summary or plan with a QR verification code. *(E2E `14`)*
9. Open the patient record: unified timeline, plans and history. Use reasoned emergency access when there is no care relationship. *(E2E `09`, `10`)*
10. Add a patient's 3D scan (STL, PLY or OBJ), open it in 3D, measure, cut through it, and compare it with an earlier scan of the same jaw side by side or as a change map; remove a wrong upload with a reason. *(E2E `18`)*
11. Open a radiograph, adjust contrast, sharpen and gamma, calibrate it, measure lengths, angles and bone levels, add notes and save them as a version that appears in the timeline. *(E2E `19`, `20`)* Compare two films over time, lined up by two landmarks, with a difference image; see the full-mouth mount. *(E2E `21`)* Share an image or a before/after pair with the patient with a note, see when it was opened, withdraw it with a reason. *(E2E `22`)*
12. **Clinical lead only:**
    - staff accounts and resets *(E2E `09`)*
    - the audit log and emergency-access review
    - clinical terminology *(E2E `10`)*
    - clinic-wide templates

### Patient (portal, sign-in by email code)
1. See appointments, shared care-plan items, shared prescriptions, presented or accepted treatment plans with progress, and the profile. Book a new visit. *(E2E `01`, `02`)*
2. A brand-new email sees no clinical history; only charts that reception verified become visible. *(E2E `02`)*
3. Sign-in is protected: wrong codes fail generically and too many attempts lock the code. *(E2E `05`)*
4. See the X-rays and photos the dentist shared under "My images", with the dentist's note and plain explanations, and open them: zoom, brightness, a before/now divider, the dentist's measurements on or off. *(E2E `22`)*

### Cross-cutting
All three role areas work at a 390 px mobile width without horizontal overflow. *(E2E `06`)*

---

## 4. Innovations beyond the original roadmap

These were not in the roadmap's wording. They were added because they make the system safer or more useful. The full list, with ratings, is in `INNOVATION_BACKLOG.md`.

| Innovation | Why it matters | Where |
|---|---|---|
| Emergency ("break-glass") chart access with clinical-lead review | Hospital-EHR practice that is uncommon in dental software; privacy without blocking urgent care | Phase 1, `ClinicalAccess` |
| Record integrity enforced **in the database**, not only in code | A bug or a direct SQL write cannot silently change a signed record | Phase 1, 2e, 2f triggers |
| Timeline derived from the record (no second event store) | It cannot drift out of sync with the chart | 2b |
| "Not examined" is never shown as "normal" | Avoids a common documentation-safety error | 2c |
| History-at-signing, with a "changed since" notice | A signed visit shows the history the doctor actually saw | 2c |
| Templates that merge and never overwrite, with a preview of adds, keeps and to-dos | Speed without silent data loss | 2d |
| Rule-based safety checks **per treatment option** before the patient decides | For example, a bleeding-risk alert appears only on the extraction option | 2e |
| Consent hash re-verified on every view | Tampering becomes visible ("Integrity check failed") | 2e |
| Plan progress derived from signed visits | Nothing is typed twice; the portal updates on signing | 2e |
| QR-verifiable printouts with minimal public disclosure | A pharmacist or patient can confirm a printout is current; amendments make old copies read "changed" | 2f |
| Bilingual (English · Arabic) printed labels with correct RTL markup | Usable in the target region before full Phase 9 i18n | 2f |
| AI prompt split into "documented" and "not yet documented" facts, plus a rule-based validator of the model's answer | Reduces hallucinated plans and assessments from a small local model | Phase 0, hardened since |
| Client request time limits | A stalled request becomes a retryable error, not an endless spinner | 2d |
| "Confirm a detail from the paper" on the public check | Proves what is printed without publishing anything identifying | Review fixes |
| Consent withdrawal as a hashed, append-only record | Stops remaining work everywhere at once while keeping done work and the original consent | Review fixes |
| Privacy screen for reusable templates | Patient identifiers cannot leak into text reused for other patients | Review fixes |
| Unsaved visit changes survive reloads, conflicts and lost connections | No silent loss; nothing clinical outlives the browser tab | Review fixes |
| Built-in latency monitor (route templates only) | Slow screens become measurable instead of anecdotal | Review fixes |
| Chart as a replay of signed visits, with a visit-to-visit "time machine" | The chart can never disagree with the signed record; any two visits can be compared, or the history played | 3a |
| Planned work drawn where it really lives (earlier visits, accepted plans) and "Add to treatment" from a chart entry | No double entry between chart, visit steps and plans | 3a |
| Live "Will record: …" preview of the exact signed text | Ambiguous entries are caught before they are written | 3a |
| Click a surface on the 3D model to chart it, with hover preview | Charting from the model without a second step, never a blind click | 3b |
| Licence-clean procedural anatomy for permanent, primary and mixed dentition | Credible 3D without third-party mesh licences | 3b |
| 3D performance measured on both GPUs of a hybrid laptop | Evidence that ordinary clinic PCs (integrated graphics) run the model at full display rate | 3b |
| Perio entry that skips teeth the dental chart shows as absent, with BPE-driven guidance | Fewer keystrokes and no forgotten full chart after a BPE 4 | 3c |
| Exam comparison that only flags changes of 2 mm or more, with the earlier exam drawn in the graph | Real change stands out; probing noise does not | 3c |
| Key-to-paint latency of perio entry measured in a real browser | Evidence that entry keeps up with fast typing (p95 under 30 ms) | 3c |
| One analytic section geometry for the diagram and the 3D cut faces, with the gum drawn from the probing readings | The picture and the recorded numbers cannot disagree; sections are exact at any plane position and unit-testable without a GPU | 3d |
| Education mode built from the patient's own chart, step by step | The patient sees their tooth go from decay to cavity to filling (or preparation to crown), not a generic animation | 3d |
| "Show it" for charted findings outside the current plane | Nothing charted is silently invisible in the section | 3d |
| Scans that orient themselves (biting plane, teeth side, front of the arch) | Named views work on any scanner's export without setup | 3e |
| Cut through the patient's real scan with a profile in millimetres, both visits overlaid | The 3d section idea applied to real anatomy; change is visible in a single line | 3e |
| Two scans lined up automatically and shown side by side or as a change map, labelled as a visual comparison | Before/after on the same surface without a separate scanner tool; no diagnostic claim | 3e |
| Large scans in a Web Worker, measured | A 0.9 M-triangle scan opens in 1.4 s and turns at 144 Hz; numbers recorded, not asserted | 3e |
| Images shared with the dentist's own words, before/now and frozen measurements | The patient sees their own films explained, with an earlier film behind a divider; a fixed word list (labelled not AI) helps the dentist avoid jargon; the dentist sees when it was opened | 4d |

---

## 5. Current 2D/3D visualization capabilities

| Capability | Status | Detail and evidence |
|---|---|---|
| FDI permanent (11–48) and primary (51–85) numbering | Completed | Validated in the UI, the API (`Fdi.IsValid`) and the DB check constraint `ck_tooth_fdi` |
| Interactive 3D odontogram | Completed (3b) | **Implementation:**<br>• three.js 0.187, lazy-loaded; procedural anatomy (`features/odontogram/anatomy.ts`, `layout.ts`, `gingiva.ts`, `scene3d.ts`).<br>• Conditions painted on surfaces from the same chart state as the 2D chart; click a surface to chart it; roots (X-ray) mode; permanent, primary and mixed; touch and keyboard.<br>• Measured: 144 fps on integrated and discrete GPU, 0.6 s to open (`docs/perf/phase3b-3d.json`).<br><br>**Limits:** simplified anatomy labelled "for documentation, not a diagnostic image"; no jaw-bone mesh in the full-arch model (bone appears in the 3d cross-section). |
| 2D chart | Completed | Anatomical figure per tooth type with a five-surface diagram; keyboard accessible (one tab stop, arrow keys) for permanent (32), primary (20) and mixed (52) views (`components/domain/ToothChart.tsx`, `features/chart/ToothFigure.tsx`) |
| WebGL fallback | Completed | Without WebGL the 2D chart is used *(E2E `06`)* |
| Tooth charting | Completed (3a) | Several conditions per tooth per visit with surfaces, status and material; chart replayed from signed visits; open planned work shown (§2, Phase 3a) |
| Surface charting (M/O/D/B/L/I), multiple conditions per tooth, existing/planned/completed states, restoration graphics | Completed in 2D (3a) and 3D (3b) | Surfaces painted and clickable in 3D |
| Mixed dentition in one view | Completed in 2D (3a) and 3D (3b) | Default chosen from age and charted teeth; successors inside the jaw in 3D |
| Chart history and visit-to-visit comparison | Completed (3a) | Chart after any signed visit, compare two visits, history playback |
| Six-site periodontal chart, comparison between exams | Completed (3c) | Keyboard and keypad entry, graph, comparison with any earlier exam, record history (§2, Phase 3c). Adult layout only |
| Tooth cross-section (diagram and 3D cut-away) | Completed (3d) | From the chart and the perio readings; two orientations at any position (§2, Phase 3d). Procedural anatomy, schematic bone |
| Patient-education mode | Completed (3d), chair-side | Step-by-step planned treatment on the patient's own tooth; English only (Arabic in Phase 9); sharing with the patient in Phase 6 |
| STL/PLY/OBJ scan viewer | Completed (3e) | Scans stored in the record (checked, unchangeable, audited); automatic orientation, views, looks, measurement, cuts with a profile, turntable, image export, full screen, touch and keyboard; measured on a 42.6 MB scan (§2, Phase 3e) |
| Radiograph, photo and document viewer | Completed (4a, 4b) | DICOM decoded in the browser; WebGL2 rendering (contrast, negative, sharpen, gamma; Canvas 2D fallback), zoom / rotate / mirror, scale bar, filmstrip; calibrated length, angle, bone level, arrows and notes saved as versions; measured (§2, Phases 4a and 4b) |
| Comparison, full-mouth mount, images of a tooth | Completed (4c) | Side by side, overlay, swipe and a difference image after lining up by two landmarks; derived FMX mount; a tooth on the chart lists its X-rays; measured (§2, Phase 4c) |
| Before/after comparison of scans or photos | Completed for scans (3e); images Planned (4c) | Scans lined up automatically and shown side by side or as a change map, labelled a visual comparison, not a diagnosis; chart comparison Completed (3a) |
| Anatomically accurate licensed tooth models | External | No CC0/CC-BY model sourced yet; the 3b procedural model is licence-clean but not a scanned anatomy |

---

## 6. Current AI capabilities, model, performance and limitations

| Aspect | Facts (from the code) |
|---|---|
| Capability | **Documentation assistant only:** the model drafts a summary, a SOAP outline, "missing information" and suggested questions from what the doctor has already recorded. The doctor edits the draft, then approves or discards it |
| Model | Qwen2.5-1.5B-Instruct, GGUF Q4_K_M (Apache-2.0, about 1.1 GB). Downloaded and SHA-256-verified by `setup-ai-model.ps1` into `models/`, which is not committed |
| Runtime | **Engine:** in-process llama.cpp through LLamaSharp 0.30, **CPU only**.<br>**Generation settings:** temperature 0.2, seed 42, at most 700 tokens, 4,096-token context.<br>**Concurrency:** one generation at a time, through a semaphore with a configurable queue timeout (`Services/Assistant/LocalModel.cs`) |
| Output control | A GBNF grammar forces a fixed JSON shape. An unusable answer returns an error, and nothing is saved |
| Privacy | The prompt contains no name, phone, email, date of birth or patient code (tested in `AssistantTests`) |
| Safety post-processing | **Rule-based checks, not AI:**<br>• Drop "missing" items that are actually documented.<br>• Remove duplicate questions.<br>• Flag medication or diagnostic wording.<br>• Flag plan or assessment text the doctor never entered.<br><br>All of this is in `ClinicalAssistant.cs` |
| Governance | **Who can use it:** visit author only, draft visits only.<br>**Audit:** the raw answer is kept for audit, and approval records who approved it and whether it was edited.<br>**Where approved notes appear:** they are labelled "AI-assisted · approved by …" in the record and are never shown in the portal |
| Without the model | The API returns 503 and the UI says the assistant is unavailable. **There is no simulated output outside tests**: `FakeAssistantModel` exists only in `tests/` |
| Performance | **Measured on an i7-13620H laptop CPU:**<br>• 9–36 s per generation at the baseline audit.<br>• The real-model E2E test took 13.9 s on 2026-12-11 and 20.7 s on 2026-12-12 (whole test, including model load and generation).<br><br>The GPU (RTX 4050, 6 GB) is not used yet |
| Limitations | **Model limitations:**<br>• A 1.5B model's wording can be imprecise.<br>• English only.<br>• No retrieval of guidelines.<br><br>**Gaps in evaluation and features:**<br>• No evaluation dataset or quality metrics yet.<br>• No speech-to-text.<br>• No radiograph AI, which is **Research** and regulated elsewhere (FDA-cleared products exist).<br><br>The AI never diagnoses, prescribes, signs or changes treatment decisions |
| Not AI, by design | The safety checks (2a), blood-pressure prompt (2c) and per-option plan checks (2e) are deterministic rules and are labelled "Rule-based · not AI" in the UI |

---

## 7. Architecture, database and API

### Architecture (`ARCHITECTURE.md`)

The system is a modular monolith:
- **Front end:** a React 19 + TypeScript SPA (Vite; three.js lazy-loaded).
- **API:** ASP.NET Core 10 minimal APIs. It handles cookie sessions with server-side session rows, a CSRF header check, rate limits and policies, and hosts the AI model.
- **Database:** EF Core 10 on PostgreSQL 18 (schema `clinic`).
- **Background job:** housekeeping.
- **Operations:** the `clinic-ops` CLI for encrypted backup and verified restore.
- **Production hosting:** the API serves the built SPA.
- **Security headers:** strict CSP (`script-src 'self'`), `nosniff`, `DENY` framing, `no-referrer`, HSTS outside Development and `no-store` on the API.

### Database invariants enforced in PostgreSQL

| Invariant | Mechanism |
|---|---|
| No double booking | Partial unique index |
| Valid FDI teeth and staff roles | Check constraints |
| Lost-update protection | `xmin` row versions (HTTP 409 on conflict) |
| Signed visits and their children immutable | Triggers `fn_protect_signed_visit*` |
| Append-only records | Triggers on history, amendments, audit, appointment events, identity changes, treatment consents and issued documents |
| Treatment-plan lifecycle | `PlanIntegrityTriggers`: items are editable only in Draft, decided plans can only be superseded, Superseded and Withdrawn are final |
| One visit per plan item; a step completed once | Unique (filtered) indexes |
| Scan content unchangeable; a scan removed only once, with a reason, never restored | `ScanChunks` append-only; `fn_protect_scan` on `Scans` |
| Image shares never edited or deleted; withdrawal and first opening filled in once; only the patient's own, present images; one active share per image or pair | `fn_image_share_guard` on `ImageShares`, check constraints, partial unique index `ux_image_share_active` |

### Migrations (15)

| Migration | Phase |
|---|---|
| `InitialSchema` | 0 |
| `AssistantNotesAndPrimaryTeeth` | 0 |
| `FoundationRepair` | 1 |
| `ClinicalTerminology` | 2a |
| `StructuredExamination` | 2c |
| `VisitTemplates` | 2d |
| `TreatmentPlans` | 2e |
| `IssuedDocuments` | 2f |
| `ConsentWithdrawal` | Review fixes |
| `ChartModel` | 3a |
| `PerioChart` | 3c |
| `PatientScans` | 3e |
| `ImagingVault` | 4a |
| `ImageAnnotations` | 4b |
| `ImageShares` | 4d |

### Tables (41)

| Area | Tables |
|---|---|
| Staff, accounts and sessions | `StaffUsers`, `Doctors`, `PortalAccounts`, `PortalLinks`, `Sessions`, `OtpChallenges` |
| Patients | `Patients`, `PatientIdentityChanges`, `EmergencyAccess`, `MedicalHistory` |
| Scheduling | `Services`, `BookingRequests`, `Appointments`, `AppointmentEvents`, `FollowUpContacts` |
| Visits | `Visits`, `ToothFindings`, `TreatmentSteps`, `TreatmentCompletions`, `Prescriptions`, `Referrals`, `Amendments`, `AssistantNotes` |
| Configuration | `Catalog`, `VisitTemplates` |
| Treatment plans | `TreatmentPlans`, `TreatmentPlanOptions`, `TreatmentPlanItems`, `TreatmentConsents`, `TreatmentConsentWithdrawals` |
| Imaging | `Scans`, `ScanChunks`, `StoredFiles`, `StoredFileChunks`, `Images`, `ImageCorrections`, `ImageAnnotations`, `ImageShares` |
| Documents and audit | `IssuedDocuments`, `Audit`, `DataProtectionKeys` |

### API changes since the baseline

All routes require authentication by default. Public routes are explicitly anonymous and rate-limited.

| Area | Routes |
|---|---|
| Staff and audit | `/api/staff/*` (lifecycle), `/api/audit` (lead) |
| Clinical access | `/api/doctor/patients/{id}/emergency-access`, `/api/patients/{id}/identity` (corrections) |
| Terminology | `/api/catalog`, `/api/catalog/manage` |
| Timeline | `/api/doctor/patients/{id}/timeline` |
| Dental chart | `GET /api/doctor/patients/{id}/chart` (events, current teeth, open work; clinical access policy, audited); the visit GET returns `chartEvents`; the draft PUT accepts chart entries with condition, surfaces, status and material |
| Periodontal chart | `GET /api/doctor/patients/{id}/perio` (every signed chart with its figures; clinical access policy, audited); the visit GET returns `previousPerio`; the draft PUT accepts `perio` |
| 3D scans | `GET` and `POST /api/doctor/patients/{id}/scans` (list with the patient header; checked upload), `GET /api/doctor/scans/{id}/file` (streamed, `no-store`, `?download=1`), `POST /api/doctor/scans/{id}/remove` (reason required); clinical access policy, audited |
| Images | `GET` and `POST /api/doctor/patients/{id}/images` (library; checked, encrypted upload with the wrong-patient check), `GET /api/doctor/images/{id}` (with `annotationVersion` and `measurements`), `/file` and `/thumb` (decrypted stream, `no-store`), `PUT /api/doctor/images/{id}` (versioned correction), `POST /api/doctor/images/{id}/remove` (reason required); clinical access policy, audited |
| Image measurements | `GET /api/doctor/images/{id}/annotations` (newest version and the version list), `GET …/annotations/{n}`, `POST …/annotations` with `baseVersion` (201 new version, 200 when unchanged, 409 with `latestVersion` when outdated); clinical access policy, audited |
| Image sharing | Doctor: `GET /api/doctor/patients/{id}/image-shares`, `POST /api/doctor/images/{id}/shares` (201; 404 missing or removed; 409 not shareable or already shared), `POST /api/doctor/image-shares/{id}/withdraw` (reason; 409 if already withdrawn). Portal (verified link only): `GET /api/portal/images?patientId=`, `GET /api/portal/images/{shareId}/file` and `/thumb` with `which=image|compare`, `GET /api/portal/images/{shareId}/measurements`. Audited. The image list gains `sharedWithPatient` and `shareable` |
| Templates | `/api/templates`, `/api/templates/manage`, `POST /api/visits/{id}/templates/{tid}/applied` |
| Treatment plans | `/api/doctor/patients/{pid}/plans`, `/api/doctor/plans/{id}`, plus `/present`, `/return-to-draft`, `/decision`, `/revise`, `/withdraw` and `/withdraw-consent` |
| Documents | `POST /api/documents/issue` (Doctor), `GET /api/public/verify/{code}` and `POST /api/public/verify/{code}/confirm` (anonymous, rate-limited, audited; confirm limited to 10 per code per hour) |
| Monitoring | `GET /api/ops/performance` (clinical lead); `Server-Timing` header on every API response |
| Visits | The draft PUT accepts a structured examination and plan-item links. Signing re-validates safety acknowledgements and plan links |

---

## 8. Test results (exact)

Commands are run from the repository root unless noted. The backend tests use a real PostgreSQL database (`dental_clinic_test`). The E2E tests run against an isolated stack: API on 5180, web on 5373, database `dental_clinic_e2e`, real local AI model.

| Suite | Command | Result (run 2026-12-16, Phase 4d working tree, before the Phase 4d commit) |
|---|---|---|
| Backend (xUnit, real PostgreSQL) | `dotnet test DentalClinic.slnx` | **251 passed, 0 failed** (build 0 warnings, 0 errors; new `ImageShareTests` 7) |
| Web (Vitest + Testing Library) | `cd apps/web && npx vitest run` | **289 passed, 0 failed** (25 files, with 4 workers; new `share.test.tsx` 8) |
| Web typecheck | `cd apps/web && npm run typecheck` | **clean** |
| Browser E2E (Playwright, Microsoft Edge) | `cd apps/web && npx playwright test` (after `dotnet build src/Clinic.Api`) | **45 passed, 0 failed** (3.1 min; new spec `22-share`). Phase 4c's run before had 44/44 after the spec 06 fix (a 3D click could land on tooth 11's number label) |

**Backend tests by file** (counts are `[Fact]`/`[Theory]` attributes; theories expand to more cases, so the run total is 251):

| File | Attributes | File | Attributes |
|---|---|---|---|
| `FoundationTests` | 25 | `ExaminationTests` | 6 |
| `AuthTests` | 17 | `BackupTests` | 6 |
| `AssistantTests` | 13 | `TimelineTests` | 5 |
| `TerminologyAndSafetyTests` | 12 | `PlanTests` | 5 |
| `ClinicalAndPortalTests` | 10 | `TemplateTests` | 5 |
| `SchedulingTests` | 9 | `ChartTests` | 9 |
| `DocumentTests` | 3 | `MonitoringTests` | 2 |
| `PerioTests` | 8 | `ScanTests` | 11 |
| `ImagingTests` (formats, vault, images, seed) | 22 | `ImageAnnotationTests` | 5 |
| `ImageShareTests` | 7 | | |

The tests cover normal paths, validation, permissions (403 for the wrong role or doctor), concurrency (parallel bookings, registrations and decisions), and database tamper attempts (direct SQL updates rejected with `immutable:`).

**E2E scenarios (45):**
- **Specs 01–07** (original scope):
  - golden path across all roles
  - privacy and role boundaries
  - booking races
  - draft recovery and immutability
  - OTP and session security
  - mobile layout and 3D/WebGL fallback; since 3b also a 3D test (surface click → chart entry, keyboard, roots, phone width)
  - reception operations
- **Spec 08:** AI with the real model, and primary teeth.
- **Spec 09:** foundation (staff lifecycle, emergency access, identity correction).
- **Spec 10:** terminology and safety.
- **Spec 11:** examination and SOAP.
- **Spec 12:** templates.
- **Spec 13:** treatment plans with a real mouse-drawn signature, then consent withdrawn by phone (record, integrity badge, timeline).
- **Spec 14:** printing and verification, including print-media emulation and an anonymous browser context; asserts no patient or medicine name on the public page and confirms printed details.
- **Spec 15:** dental chart: several conditions with surfaces on one tooth, signed, replayed in a second visit the same day, and compared between the two visits in the record.
- **Spec 16:** periodontal chart: keyboard entry skipping a missing tooth, recession via the keypad, signed and frozen, compared in a second visit, record and timeline; the seeded record comparison with graph hover and a phone layout.
- **Spec 17:** inside the tooth: decay and a planned filling charted, this visit's perio readings entered, the section's labels and 5 mm bleeding pocket, "Show it", the WebGL cut-away with its cut faces, slider and keyboard, education steps, Escape and focus return, phone layout.
- **Spec 18:** 3D scans: from the timeline into the record's scan library and the viewer (measurement, cut with profile, comparison with alignment, change readout, back link); a bad .txt and a broken .stl refused, a valid STL uploaded, opened and removed with a reason, the timeline updated; phone layout and the no-WebGL fallback with a download link.
- **Spec 19:** imaging: the seeded radiographs in the timeline and the library (server previews loaded), the viewer's decode and draw times, contrast by dragging and the negative proven on the drawn pixels, wheel zoom, rotation, presets, Page Down to the next image; a new patient gets a photo with location text, a DICOM naming someone else (reason required) and a refused text file, a duplicate is refused with the existing image named, the DICOM opens with its reason shown, the photo is corrected and removed with a reason; phone layout.
- **Spec 20:** viewer and measurements (3 tests): WebGL2 draws the radiograph and the Canvas 2D fallback gives the same pixels (within one level), with gamma and sharpening proven on the drawn pixels; on a seeded radiograph, calibration (an out-of-range length refused), a length checked in mm, a bone level on tooth 36 (30 %, coronal third), Escape abandoning a half-drawn angle, an arrow note, a handle dragged (10 → 15 mm), saved as version 1, marks following a rotation, reloaded; a second tab saves version 2, this tab's outdated save is merged (the colleague's removal stands, its own note is kept) and saved as version 3; version 1 viewed read-only; the timeline entry with its summary and link; the tools on a phone.
- **Spec 21:** comparison (3 tests): the full-mouth mount and its series, opening a comparison from the mount, lining up by four clicks at known anatomy of the synthetic pair (scale, angle and every corner checked against the construction), the difference before and after lining up (coloured share at least halved), WebGL2 vs Canvas 2D pixel by pixel; overlay, swipe by keyboard, the viewer's Compare button and tooth 46 on the record's chart leading to the same comparison; the phone layout with a real two-finger pinch.
- **Spec 22:** sharing with the patient: the dentist shares the seeded bitewing pair from the comparison page through the wording check; Maya, in her own browser session, sees only that share with the note, opens it, drags the divider and zooms; phone layout without sideways scrolling; the dentist sees "Opened" and withdraws with a reason; the timeline keeps sharing, opening and withdrawal; Maya's list empties and the old link says the image is no longer shared.

**Trend:**

| Point | Backend | Web | E2E |
|---|---|---|---|
| Baseline `e98a202` | 55 | 45 | 19 |
| Phase 1 | 90 | 55 | 22 |
| Phase 2e | 123 | 88 | 26 |
| Phase 2f | 126 | 98 | 27 |
| Review fixes | 135 | 109 | 27 |
| Phase 3b | 175 | 146 | 29 |
| Phase 3c | 188 | 165 | 31 |
| Phase 3d | 188 | 179 | 32 |
| Phase 3e | 199 | 207 | 35 |
| Phase 4a | 239 | 234 | 38 |
| Phase 4b | 244 | 248 | 41 (40 per full run under load; see above) |
| Phase 4c | 244 | 280 | 44 |
| Phase 4d | 251 | 289 | 45 |

The full history is in `TEST_REPORT.md`.

**Flakiness record:** from Phase 2a the golden-path E2E occasionally timed out at "Opening visit…". **Root cause found and fixed in Phase 3a:** EF Core compiled the visit page's query shapes on the first request after the API started (7.5 s of server time in one trace, with ~100 ms of SQL). A startup warm-up removed it (first visit load 3.6 s → 0.38 s). In the same session two web tests timed out only in full parallel runs while an unrelated CPU-heavy process was running; the web runner now uses half the CPUs, with no assertion or timeout changed (`TEST_REPORT.md`, Phase 3a row).

---

## 9. Known bugs, incomplete features and external blockers

### Known issues and limits (honest)
- **Imaging (4a, 4b, 4c, 4d):**
  - Without WebGL2 (or with a texture larger than the GPU allows) the viewer falls back to Canvas 2D, where a 3000 × 1500 image redraws in a median 67–189 ms, and 339–960 ms with sharpen and gamma on.
  - Measurements are only as accurate as the calibration: DICOM pixel spacing is the detector spacing (no magnification correction), and a drawn calibration depends on the known length the doctor enters. The bone level is a radiographic measurement for the dentist to interpret, not a diagnosis or a stage. Measurements on photos and PDFs are not offered.
  - Two doctors saving at the same moment do not lose work, but the second must check the merged result and save again; there is no live co-editing.
  - Sharing (4d): the wording check is a fixed list of about 30 terms, not a reading-level check; measurement labels reach the patient as the dentist's tool draws them (for example "19% bone loss"), explained only by the note; the "before" film is not lined up in the portal (the 4c alignment is not saved with a share); no email tells the patient a share arrived.
  - Comparison (4c): lining up uses two landmarks only (no automatic registration), and two points cannot undo a different projection angle, so films taken at different angles keep differences that are geometry, not change. The difference compares pixel values after a bounded brightness match; different sensors, processing or large exposure differences show as change. It is not validated subtraction radiography, and the dentist interprets it. Without WebGL2 the difference redraws in about 0.4 s. Comparisons are not saved (the address keeps the state).
  - The mount places films by their recorded teeth; a film with wrong teeth sits in the wrong region until corrected.
  - The full E2E suite showed one load-related failure per run in older tests (13, 18); both pass alone. Under a 37-minute run the scan upload in spec 18 got a browser network error with nothing logged by the server or proxy; it was not reproduced in 9 later runs.
  - JPEG lossless, JPEG-LS and JPEG 2000 DICOM files are stored and downloadable but not shown; multi-frame files show the first frame; no CBCT volume viewer.
  - Photo cleaning removes known metadata containers (EXIF, XMP, IPTC, comments, PNG text and time chunks); it does not re-encode the pixels, and HEIC or TIFF photos must be exported as JPEG or PNG first.
  - Previews are made by the browser; if it cannot make one (e.g. an old browser), the library shows a format symbol.
  - Key rotation re-wraps nothing: older files keep their old key, which must stay configured. Losing the master key loses the files (by design).
  - The demo radiographs are synthetic and stylised.
  - The staging compose and Caddy changes have not been run (no Docker or Caddy here).
- **No confirmed open bug.** Phase 4d, 4c, 4b, 4a, 3e, 3d, 3c and 3b fixes are listed in §2. Found and fixed before the Phase 3a commit:
  - Entries of one visit could lose the doctor's order (timestamps ordered by ticks finer than PostgreSQL's microsecond precision; pre-existing).
  - Two signed visits on the same day merged into one point of the chart comparison.
  - From the screenshot review: demo seed history in the wrong order, noisy dashed highlights (now a tint), teeth too small, a duplicated legend, and the midline padding squeezing tooth 21.
- **Unsaved-change backup is per browser tab** (session storage, by design for shared workstations). Closing the tab still shows the browser's leave-page warning, but a crash of the whole browser loses changes that never reached the server.
- **Template privacy screen is a heuristic.** It catches the common identifiers and registered patient names; it cannot recognise every way a person might be described in free text.
- **Latency figures live in memory** and reset when the API restarts (no long-term metrics store yet; Phase 10).
- **Charting:**
  - The 3D anatomy is procedural (plausible, not scanned or patient-specific) and has no jaw-bone mesh yet (slice 3d).
  - A 3D click near a surface boundary may pick the neighbouring surface; the hover text shows which one will be chosen.
  - Bridges: the connector between abutments and pontics is drawn in 3D, not yet in the 2D chart.
  - The first 3D frame takes ~170 ms (shader compilation); pre-compiling is in the backlog.
  - Open planned work is mapped to a chart condition by procedure keywords; procedures that match none (for example scaling) are not drawn on the chart.
  - The 2D tooth figures are schematic per tooth type, not patient-specific shapes.
  - Perio: adult layout only (no primary-dentition grid); the graph shows −4 to 12 mm (cells show deeper values); no printed perio chart yet; voice entry waits for Phase 5; full-screen mode has no focus trap.
- **3D scans (3e):**
  - The comparison is visual. Whole-scan alignment assumes most of the surface is unchanged, so large changes (extractions, orthodontic movement) can bias it. There is no tooth-by-tooth registration, and the change map is not a validated measurement.
  - Automatic orientation is a heuristic for arch scans; unusual scans may need "Turn over" or a view button.
  - A click on a 0.9 M-triangle scan takes about 56 ms (plain raycast; a BVH is in the backlog).
  - Measurements are not saved to the record, and there are no thumbnails.
  - Limits are 100 MiB and 5 M triangles per file. There is no DICOM or CBCT yet (Phase 4).
  - The demo scans are synthetic.
  - The staging proxy limit for scan uploads was raised to 110 MB on that path only. It has not been run, because there is no Docker or Caddy on this machine.
- **Safety rules and catalogues:**
  - Rules match catalogue terms only.
  - No licensed drug-interaction or dosing data.
  - Catalogues, templates, consent wording and blood-pressure thresholds are demonstration content that **needs dentist review**.
- **Consent and verification:** the on-screen signature and the QR verification are evidence of the record, not qualified e-signatures or e-prescriptions. **No regulatory compliance is claimed.**
- **Arabic:** only the printed labels are in Arabic; the UI is English (Phase 9).
- **Audit viewer:** it filters by action and date in the UI; filtering by person is available in the API only.
- **Single instance:** rate limits and the AI queue live in memory per process.
- **Printing:** checked in print emulation, not on a physical printer. The QR code points to the address the doctor's browser uses (`localhost` in the demo).
- **Treatment plans:** no fees or insurance in plans yet (Phase 8). No remote signing from the portal, which needs stronger identity assurance.

### External blockers

| Blocker | Effect |
|---|---|
| No git remote | CI is configured but has **never run**; the code is not backed up off-machine by git |
| Docker not installed on the dev machine | The Dockerfile and staging compose are written but **never built or run** |
| SMTP relay credentials | Real email delivery is untested; a local test SMTP server is used |
| Licensed anatomical 3D tooth models | 3D anatomy stays procedural |
| Licensed drug database and coded terminologies (SNOMED CT, ICD-10, CDT) | No interaction checking or standard coding |
| Clinical review by a dentist | Catalogues and rules remain demonstration content |
| Public host (needs the owner's approval) | No deployment; the QR verification is reachable only locally |

---

## 10. Comparison with international dental systems

The products named here are benchmarked from public documentation; the sources are listed in `FEATURE_MATRIX.md`. No proprietary code, text or assets were used.

"Typical in" lists products where the capability is documented.

| Capability | Typical in | Dental Clinic today |
|---|---|---|
| Online booking with verification | Dentally, CareStack | **Completed** |
| Role-based access, audit trail | All | **Completed** (audit is append-only in the database) |
| Emergency (break-glass) access | Hospital EHRs, rarely dental | **Completed** |
| DB-enforced signed-record immutability | Regulatory expectation | **Completed** |
| Medical history, medicines, risk alerts | Dentrix, CareStack | **Completed** (rule-based; no licensed drug data) |
| Unified patient timeline | CareStack, Dentally | **Completed** |
| Structured examination, SOAP | Open Dental, Dentrix, CareStack | **Completed** |
| Note/visit templates | CareStack, Dentrix | **Completed** |
| Multi-option treatment plans, case acceptance | Dentrix, CareStack | **Completed** (no fees yet) |
| Digital consent | Dentally (online), others | **Completed chair-side**; remote is Planned (6) |
| Printable prescriptions and reports | All | **Completed**, plus QR verification (not seen in the benchmarked products) |
| Surface charting, restoration graphics | All | **Completed** (3a 2D, 3b 3D) |
| Six-site perio chart and comparison | Open Dental, Dentrix, CareStack, Dentally | **Completed** (3c); voice entry Planned (5) |
| Interactive 3D odontogram | Few PMS products | **Partial** (procedural) |
| Cross-sections and patient education from the patient's own chart | CAESY Cloud†, Consult-PRO† (generic animations) | **Completed** chair-side (3d); patient sharing Planned (6) |
| Intra-oral scans in the record, with measurement, cuts and visit-to-visit comparison | Scanner vendor software (3Shape, Medit); rarely inside the practice system | **Completed** (3e); visual comparison, not a diagnosis |
| Imaging, DICOM, CBCT | Curve, OHIF/Orthanc | Planned (4); CBCT is External (Orthanc) |
| Voice perio and AI scribe | CareStack, Overjet, Curve, Pearl | Planned (5) |
| Local, private AI documentation draft | Uncommon (most products use cloud AI) | **Completed** (CPU, 1.5B model) |
| Radiograph AI | Pearl, Overjet (FDA-cleared) | Research |
| Reminders, recalls, online forms, self-check-in | Dentally, CareStack | Planned (6) |
| Billing, insurance, inventory, labs | All | Planned (8) |
| Arabic/RTL | Regional vendors | Partial (printed labels only); Planned (9) |
| MFA, CI, monitoring | Cloud products | Planned (10) |

**Summary:**
- **Strengths:** clinical documentation, record integrity and privacy are at or above the level of the benchmarked products, notably DB-enforced immutability, break-glass access, consent integrity and verifiable printouts.
- **Gaps:** the largest are charting depth (Phase 3), imaging (Phase 4) and the whole business side (Phase 8).

---

## 11. Independent recommendations

These are ordered by value relative to risk. They are the author's own assessment.

1. **Add a git remote and run CI before Phase 3.** Every result so far is from one machine, so this is the largest engineering risk. A private remote with the existing CI workflow would give off-machine history and independent test runs.
2. **Design Phase 3 around a persistent per-tooth state model.** Use a base chart plus dated condition events (existing, planned, completed per surface). Perio, specialties, imaging links and patient education all depend on it. Plan items (2e) should reference these conditions. *Adopted:* `PHASE3_DESIGN.md` records the approaches considered and this decision; no cleanly licensed full-dentition mesh set was found, so anatomy stays procedural (own code) and the clinic's own STL/PLY/OBJ scans get a separate viewer.
3. **Arrange a clinical review session with a dentist.** It should validate the safety rules, blood-pressure thresholds, catalogues, templates and consent wording. Until then they are labelled demonstration content, which limits real-world credibility.
4. **Build an AI evaluation harness before expanding AI (Phase 5).**
   - Use a fixed set of synthetic visits with expected outputs.
   - Measure the validator's catch rate, hallucination rate and latency.
   - Try the CUDA backend on the RTX 4050 to bring generation from about 10–35 s down to a few seconds.
   - Add a provider abstraction only after the baseline is measured.
5. **Add accessibility checks (axe) to the E2E suite** and fix what they find. The UI is keyboard-tested but has not been audited.
6. **Refactor the largest files before they grow:**
   - `VisitSteps.tsx` (901 lines)
   - `ReceptionDialogs.tsx` (853 lines)
   - `ClinicalEndpoints.cs` (721 lines)
   - `endpoints.ts` (676 lines)

   Splitting them by feature module will keep Phases 3–8 manageable.
7. **Patient-facing value next to Phase 3:**
   - Patient-education mode on the chair-side screen. *Adopted:* Phase 3d.
   - Aftercare sheets per procedure, printed with the existing print and verification pipeline.
   - A "what changed since last visit" card.
8. **Add MFA (TOTP) for staff early,** before any real-data pilot. It is small and protects every other feature.
9. **Make the deployment decision explicit.** A pilot needs an approved host, real SMTP, a public URL (for the QR verification) and a privacy assessment. None of these can happen without the owner's approval.

---

## 12. Git, commits and deployment status

| Item | Value |
|---|---|
| Current branch | `platform-upgrade` |
| Latest commit | (Phase 4d commit, see git log) Phase 4d: sharing chosen images with the patient portal |
| Previous commits | `05d2da1` docs · `673a7c1` 4c · `5235ed6` docs · `791a2df` 4b · `2472560` tooling · `95cb433` docs · `d74df63` 4a · `b3a5762` docs · `87789e3` 3e · `d09af09` docs · `4ff8204` 3d · `1de325d` docs · `20a4d2d` 3c · `9cc8d5a` docs · `184e681` 3b · `500003e` docs · `c863a23` 3a · `02ff455` docs · `4817723` review fixes · `086d92c` 2f · `965f6eb` 2e · `995ad99` 2d · `f59aefc` 2c · `08b2bf6` 2b · `24a77ff` 2a · `489c64e` Phase 1 · `87dc26c` audit |
| `master` | `e98a202`: the original university demo (unchanged) |
| Remote | **None** (local repository only) |
| Deployment | **Not deployed.** Local demo only (web `localhost:5273`, API `localhost:5080`). No server, container image, domain or HTTPS in use |
| Separation | Fully separate from any other clinic system; synthetic data only |

---

## 13. How to run and test the whole system

**Requirements:**
- Windows with the .NET SDK 10 and Node 24.
- PostgreSQL 16 or newer on port 5432.
- Microsoft Edge, for the E2E tests.
- Optional: about 1.1 GB of disk for the AI model.

### Run the demo
```powershell
.\setup-ai-model.ps1        # optional, once: downloads and SHA-256-verifies the local AI model
.\start-demo.ps1 -Fresh     # creates the role and databases, migrates, seeds synthetic data, opens http://localhost:5273
.\stop-demo.ps1             # stops only the processes the demo started
```
- **Accounts:** the synthetic sign-in accounts (doctor, clinical lead, reception, patient) are listed in `README.md` under "Demo sign-in".
- **One-time codes:** in the local demo, patient codes appear in the development mailbox linked on screen. This mailbox only exists in Development.
- **Walkthrough:** a 10-minute guided sequence is in `README.md`, "Demonstration sequence". It covers booking, check-in, the doctor visit, AI, templates, plans, printing and verification, and the portal.

### Run every test suite
```powershell
dotnet test DentalClinic.slnx                        # backend, real PostgreSQL (dental_clinic_test)
cd apps/web
npm run typecheck                                    # TypeScript
npx vitest run                                       # web unit/component tests
cd ../..; dotnet build src/Clinic.Api; cd apps/web
npx playwright test                                  # browser E2E on an isolated stack (5180/5373, dental_clinic_e2e)
```

### Regenerate screenshots
```powershell
npx playwright test -c playwright.presentation.config.ts presentation/phase1.spec.ts
npx playwright test -c playwright.presentation.config.ts presentation/phase2.spec.ts
npx playwright test -c playwright.presentation.config.ts presentation/phase3-chart.spec.ts
npx playwright test -c playwright.presentation.config.ts presentation/phase3e-scans.spec.ts   # also writes docs/perf/phase3e-scans.json
npx playwright test -c playwright.presentation.config.ts presentation/phase4a-imaging.spec.ts   # also writes docs/perf/phase4a-imaging.json
```
Output goes to `docs/screenshots/phase-1/`, `docs/screenshots/phase-2/`, `docs/screenshots/phase-3/` `docs/screenshots/phase-3e/` and `docs/screenshots/phase-4a/` (the other Phase 3 slices have their own specs, listed in `TEST_REPORT.md`).

### Backup and restore
`clinic-ops backup`, `restore` and `verify` are documented in `DEPLOYMENT.md`.

---

## Related documents

| Document | Contents |
|---|---|
| `IMPLEMENTATION_STATUS.md` | Live tracker, per-slice details and known limits |
| `FEATURE_MATRIX.md` | Full international comparison with sources |
| `MASTER_ROADMAP.md` | Phases 1–10 and the Phase 1 and 2 detailed scope |
| `ARCHITECTURE.md` | Design and invariants |
| `TEST_REPORT.md` | Per-phase test history |
| `DEPLOYMENT.md` | Staging, configuration, backups |
| `INNOVATION_BACKLOG.md` | Implemented and candidate innovations |
| `PHASE4_DESIGN.md` | Imaging centre: approaches, decisions, what 4a delivered and where it differs |
| `CURRENT_SYSTEM_AUDIT.md` | Baseline audit of `e98a202` |
| `docs/ACCEPTANCE.md` | Original acceptance criteria U01–U15 |
