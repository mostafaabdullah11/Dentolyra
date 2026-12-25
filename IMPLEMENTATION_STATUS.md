# Implementation Status (durable tracker)

Update this file at the end of every work session and phase. Future sessions resume from here.

| Field | Value |
|---|---|
| Baseline | `e98a202` (2026-12-04): 55 API / 45 web / 19 E2E tests passing (re-verified 2026-12-11) |
| State (2026-12-21) | **All ten phases are built; nothing is deployed.** Phases 1–7 committed (last `fa01f14`, Phase 7). Phase 8, the Phase 6 gaps, Phase 9 and Phase 10 are uncommitted and waiting for the owner. Per-phase detail: `PHASE_5.md` … `PHASE_10.md`; final results and launch blockers: `FINAL_PROJECT_REPORT.md`. The rows below up to Phase 4 are the older detailed log |
| Phase 4 entry (historical) | **Phase 4: Imaging centre done — 4a `d74df63`, 4b `791a2df`, 4c `673a7c1`, 4d (sharing chosen images with the patient portal) done `fca7f94`. Phase 5 (advanced AI) next.** Phase 3 done (3a `c863a23`, 3b `184e681`, 3c `20a4d2d`, 3d `4ff8204`, 3e `87789e3`). Phase 2 done (2a terminology, medicines, safety checks · 2b unified timeline · 2c examination, SOAP · 2d visit templates · 2e treatment plans, consent · 2f printing and verification). Independent-review fixes done (2026-12-12). Phase 3 follows `PHASE3_DESIGN.md` (approved) |
| Last verified commit | `fca7f94` Phase 4d — 251 API / 289 web / E2E 45/45 (3.1 min), plus the Phase 4d evidence run. Before that `673a7c1` Phase 4c — 244 API / 280 web / E2E 44/44 (2.8 min). Before that `791a2df` Phase 4b — 244 / 248 / E2E 40/41 per run under heavy load |

## Phase checklist

| Phase | Status | Commit | Notes |
|---|---|---|---|
| 0 | Done | `3b9d7d6`…`e98a202` | Original university scope. See `CURRENT_SYSTEM_AUDIT.md` |
| Planning | Done | (this commit) | `FEATURE_MATRIX.md`, `MASTER_ROADMAP.md`, `ARCHITECTURE.md`, `TEST_REPORT.md`, `DEPLOYMENT.md` |
| 1 Foundation | Done (2026-12-11) | `platform-upgrade` | See below; screenshots in `docs/screenshots/phase-1/` |
| 2 Clinical information system | Done (2026-12-11) | 2a `24a77ff`, 2b `08b2bf6`, 2c `f59aefc`, 2d `995ad99`, 2e `965f6eb`, 2f `086d92c` | 2a terminology/medicines/safety, 2b timeline, 2c examination/SOAP, 2d visit templates, 2e treatment plans and consent, 2f printing and QR verification; screenshots 01–27 in `docs/screenshots/phase-2/` |
| Review fixes | Done (2026-12-12) | `4817723` | Independent-review findings; screenshots 01–11 in `docs/screenshots/review-fixes/` |
| 3 Charting and visualization | Done: 3a–3d (2026-12-12), 3e (2026-12-14) | 3a `c863a23`, 3b `184e681`, 3c `20a4d2d`, 3d `4ff8204`, 3e `87789e3` | `PHASE3_DESIGN.md` (approved); 3a unified chart model, 2D anatomical chart with surfaces, mixed dentition, chart over time; screenshots 01–09 in `docs/screenshots/phase-3/`. 3b procedural 3D anatomy with surfaces, primary/mixed, X-ray, touch, measured on two GPUs; screenshots 01–13 in `docs/screenshots/phase-3b/`, perf `docs/perf/phase3b-3d.json`. 3c six-site periodontal chart with keyboard entry, graph, exam comparison and record history; screenshots 01–10 in `docs/screenshots/phase-3c/`, perf `docs/perf/phase3c-perio.json`. 3d cross-sections (diagram and 3D cut-away) driven by the chart and the perio readings, patient-education mode; screenshots 01–16 in `docs/screenshots/phase-3d/`, perf `docs/perf/phase3d-section.json`. 3e STL / PLY / OBJ scans in the record: checked uploads stored in chunks, viewer with measurement, cuts and profiles, two scans lined up and compared side by side or as a change map; screenshots 01–14 in `docs/screenshots/phase-3e/`, perf `docs/perf/phase3e-scans.json` |
| 4 Imaging centre | Done: 4a and 4b (2026-12-15), 4c and 4d (2026-12-16) | 4a `d74df63`, 4b `791a2df`, 4c `673a7c1`, 4d `fca7f94` | `PHASE4_DESIGN.md`; 4a encrypted vault, images in the record, checked uploads with a DICOM wrong-patient check, browser DICOM decoding, first viewer; screenshots 01–11 in `docs/screenshots/phase-4a/` |
| 5 Advanced AI | Done (2026-12-19) | `669a6f6` | `PHASE_5.md`: local model (Vulkan GPU), scribe, voice, record questions, patient explanations, evaluations |
| 6 Patients and reception | Done (2026-12-20); gaps closed 2026-12-21 | `98bac50`; gaps uncommitted | `PHASE_6.md` |
| 7 Specialties | Done (2026-12-20) | `fa01f14` | `PHASE_7.md` |
| 8 Practice management | Done (2026-12-21) | uncommitted | `PHASE_8.md` |
| 9 UI/UX and i18n | Done (2026-12-21) | uncommitted | `PHASE_9.md` |
| 10 Production engineering | Done except remote CI, containers and hosting (2026-12-21) | uncommitted | `PHASE_10.md` |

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
- [x] 3c Periodontal data model (`Clinic.Domain/Periodontal.cs`, migration `PerioChart`) — one six-site chart per visit in a `Perio` jsonb column (sites DB, B, MB, DL, L, ML): pocket depth 0–15 mm, recession −10…15 mm (negative = margin coronal to the CEJ), bleeding, suppuration, plaque, mobility 0–3, furcation 0–3 only at real entrances (upper molars B/MP/DP, lower molars B/L, upper first premolars M/D), note up to 500 characters. Validation names the tooth and the problem; empty teeth are dropped and an empty chart is stored as none. Frozen with the visit by the existing signed-visit trigger
- [x] 3c Summary figures — sites probed, BOP %, plaque %, sites ≥4 / ≥6 mm, deepest pocket, mean and maximum interdental CAL (CAL = PD + recession, only where recession was recorded). C# and TypeScript implementations checked against `tests/fixtures/perio-summary.json` (same rounding: half away from zero). Figures only: no stage, grade or diagnosis is derived
- [x] 3c API — the visit draft accepts `perio`; `GET /api/visits/{id}` returns `previousPerio` (the latest signed chart before this visit); new `GET /api/doctor/patients/{id}/perio` (clinical access policy, audited `PatientPerioViewed`) lists every signed chart with its summary. The unified timeline and the SOAP note carry the summary line
- [x] 3c Chart entry (`features/perio/PerioChart.tsx`, `perioModel.ts`) — Florida-style sheet per arch: buccal/palatal (lingual) rows mirrored around the tooth numbers, every row on the same 48-site grid; type a digit and the cursor walks the usual "snake" path (upper buccal → upper palatal → lower lingual → lower buccal), skipping teeth that the dental chart shows as absent (missing, extracted, pontic, unerupted). `+` for 10–15, `-` for recession above the CEJ, B/P/S marks bleeding, pus, plaque on the last site, M cycles mobility, F the nearest furcation entrance, Backspace steps back, arrows move across rows and arches. On-screen keypad for touch; full-screen mode for chairside entry; status line (`aria-live`) describes the current site
- [x] 3c Graph — gingival margin and pocket-depth lines per side (SVG, roots up for the outer side and down for the inner), the earlier exam drawn in grey when comparing; hover a site for depth, recession, CAL and previous depth; palette checked with the dataviz validator
- [x] 3c Comparison — against the previous signed chart: sites ≥2 mm deeper / shallower and attachment ≥2 mm worse / better are flagged on the cells (with screen-reader text) and counted in one sentence; tiles show the change of every figure. Changes under 2 mm are not highlighted (probing variability)
- [x] 3c Workflow — Examination step section with BPE guidance (BSP 2019: code 3 → six-point chart of the sextant after initial therapy, code 4 → full chart), "Last chart" line, start/remove chart, note; the exam step counts as recorded with a chart; Review & sign asks for the full chart when a BPE 4 was recorded but no chart was entered. Patient record → "Periodontal": choose any chart, compare with any earlier one, read-only chart, figures over time table
- [x] 3c Seed — Maya Hassan has two synthetic exams: September (healthy baseline) and November (gingival inflammation: deeper readings from swelling with unchanged attachment, more bleeding and plaque), generated deterministically (`SeedPerio.cs`)
- [x] 3c Tests — backend 13 (fixture parity, validation, furcation anatomy, cleaning, save → sign → frozen → compared in the next visit, seeded exams, access control); web 19 (`src/test/perio.test.tsx`: model, navigation, keys, comparison, guidance, visit flows, signed read-only, SOAP, review prompt, record history); E2E 16 (2 tests: full keyboard flow across two visits; seeded record comparison, graph hover and phone layout)
- [x] 3c Evidence (`presentation/phase3c-perio.spec.ts`): a full-mouth re-evaluation typed through the real keyboard flow (186 sites, 565 keys), 10 screenshots in `docs/screenshots/phase-3c/`, timings in `docs/perf/phase3c-perio.json`
- [x] 3c Regression found and fixed before commit: a scripted edit had removed three existing lines from the visit endpoints (chart events in the visit response, examination validation and examination saving). The full E2E run caught it ("chartEvents is not iterable"); the lines were restored and every suite re-run

- [x] 3d Section geometry (`features/section/sectionGeometry.ts`) — the section is computed analytically from the same parameters the 3D teeth are built from: the superellipse crown outline cut by the plane (closed form), lofted roots cut ring by ring, the enamel–dentin junction as an inset outline with flattened relief, a pulp chamber with horns, canals along the root midlines, ligament, gum, pocket and a schematic bone block; Sutherland–Hodgman clipping and polygon offsetting in millimetres. Two orientations (bucco-lingual, mesio-distal) at any position across the tooth; upper teeth are drawn crown down. Every permanent and primary tooth is covered (52)
- [x] 3d Conditions in the section — decay under the charted surfaces (only where the plane shows that surface), fillings and sealants by surface and material, worn edges, cracks, veneers, crowns (prepared stump, metal coping for metal-ceramic), root canal treatment (access cavity, core, root filling; inflamed / cleaned / filled pulp for the steps), implants (fixture with bone on the thread, no ligament), pontics over a healed ridge, healing sockets, unerupted teeth in their follicle, periapical lesions (an ellipsoid at each root tip cut by the plane). Planned work in the chart's planned orange with a hatch
- [x] 3d Gum from the periodontal chart — margin and pocket base on each side of the section from the nearest of the six probing sites (this visit's chart if probed, else the last signed one), so the drawn pocket equals the labelled reading; bleeding sites marked; bone 1 mm below the pocket base, labelled schematic; healthy default and a note when there are no readings
- [x] 3d Diagram (`ToothSection.tsx`) — SVG in millimetres with labels placed per side without overlap (dynamic margins), pocket readings, side names and a 5 mm scale bar; title plus a description listing every label and pocket reading for screen readers
- [x] 3d 3D cut-away (`cutawayScene.ts`, `Cutaway3D.tsx`, lazy-loaded with three.js) — the tooth, gum and bone block clipped by the section plane, the cut faces filled with the section polygons (triangulated, same colours as the diagram), the removed half as an optional ghost; drag, wheel, arrows, + / −, Home; render on demand; legend of the layers present (planned work listed separately); build, first-frame and cap-rebuild timings as data attributes
- [x] 3d Panel in the visit (`SectionPanel.tsx` in the Dental chart step) — "Inside tooth N" follows the selected tooth: orientation switch, position slider with anatomical end labels, Diagram / 3D cut-away (3D only where WebGL works; failure falls back to the diagram), default plane chosen from what is charted, "Charted on the mesial surface, not visible in this section — Show it", the same for a root-tip lesion an off-centre plane misses
- [x] 3d Education mode (`ExplainMode.tsx`, `sectionModel.ts`) — "Explain to patient" opens a full-screen dialog titled with the tooth's plain name ("Your lower right first molar"). Each planned item is a short story of section states (filling 3 steps, crown 4, root canal treatment 4, extraction 3, implant 4, veneer 3, sealant 2, pontic 2) with plain text, step dots, Back / Next, Play (6 s per step), arrow keys and a Diagram / 3D model toggle; findings explained in general terms with the relevant layer emphasised; a gum page with the deepest reading and bleeding sites against the usual 1–3 mm and a healthy comparison. Never a stage, grade or diagnosis; every page says it is a simplified drawing, not a diagnostic image, with demonstration wording to be reviewed by the dentist. Focus trap, Escape, focus return, body scroll lock; stacks on phones
- [x] 3d Tests — web 14 (`src/test/section.test.tsx`: every tooth × both orientations × five positions finite and layered; nesting of enamel, dentin and pulp; side names and upper flip; drawn pocket = reading, nearest vs smooth levels; polygon helpers; conditions only where the plane shows them; restorations and tooth states; root-tip lesion in the default planes; chart → state; plane choice; stories and their states; gum text without diagnosis; patient names; diagram accessibility; the panel in a visit with orientation, hint, education mode and keyboard; the lesion hint on a primary molar). E2E 17 (chart decay and a planned filling, enter this visit's perio readings, section labels and pocket, hint, 3D cut-away caps, slider and keyboard, education steps, Escape and focus, phone without overflow)
- [x] 3d Evidence (`presentation/phase3d-section.spec.ts`): 16 screenshots in `docs/screenshots/phase-3d/` (Maya Hassan's 46 with decay and a planned filling, the 3D cut-away moved and turned, the bucco-lingual pockets, the root-filled crowned 16 in both views, education mode for the filling, the gums and a planned crown in 3D, phone layouts) and `docs/perf/phase3d-section.json`
- [x] 3d Fixes found while testing: the diagram's accessible name included its whole description (now title as name, description separately); the periapical lesion disappeared from off-centre planes (now an ellipsoid cut by the plane, plus the "Show it" hint where a plane still misses it); the 3D legend showed a planned filling in the existing material's colour; the first-frame timing measured an empty scene; on phones the disclaimer took a fixed slice of the screen (now scrolls with the content under a sticky title bar)

- [x] 3e Storage (`Clinic.Domain/Scans.cs`, migration `PatientScans`): table `Scans` holds the metadata. It records kind (upper, lower, bite, both, other), date taken, optional visit, note, file name, format, encoding, triangles, vertices, colour, size in mm, SHA-256, uploader, and the removal with its reason. Table `ScanChunks` holds the content in 1 MiB `bytea` chunks. `ScanChunks` is append-only (`fn_append_only`). `fn_protect_scan` allows exactly one change to a scan, a removal with a reason, and refuses an undo. Backup and restore cover both tables like the rest of the record
- [x] 3e Server checks (`Scans.Inspect`): binary and ASCII STL, ASCII and binary PLY (little and big endian), and OBJ are parsed before anything is stored. Checked: exact binary sizes, indices in range, finite coordinates, at least one triangle, at most 5 M triangles and 100 MiB. Each failure has its own message. File names are cleaned (path, reserved characters, 120 characters)
- [x] 3e API (`Endpoints/ScanEndpoints.cs`, Doctor role and clinical-access policy, CSRF header, audited): `POST /api/doctor/patients/{id}/scans` streams the upload into chunks. `GET /api/doctor/patients/{id}/scans` returns the patient header without contact details, the scans newest first and the removed count. `GET /api/doctor/scans/{id}/file` streams the file back with exact length, `no-store`, and inline or `?download=1` as an attachment. `POST /api/doctor/scans/{id}/remove` takes a reason of at least 5 characters; a second removal returns 409
- [x] 3e Demo data (`SeedScans.cs`, `SeedData/scans/*.ply`, generated by `npm run demo-scans` from the 3b procedural anatomy): Maya Hassan has three synthetic binary PLY scans with colour: upper and lower jaw in September, and a November lower jaw with the marginal gum swollen by up to 0.45 mm. This matches her seeded November perio exam. Each scan is linked to its visit. No real anatomy is used
- [x] 3e Worker pipeline (`scanWorker.ts`, `scanWorkerClient.ts`, `scanGeometry.ts`): three.js loaders in a Web Worker; STL and OBJ welded into an indexed mesh (hash on the float bits, −0 = +0) with smooth normals; PLY colours kept as normalized bytes. Cut outlines, alignment, change map and orientation run on the kept meshes; results come back as transferables
- [x] 3e Orientation (`orientationOf`, `displayRotation`): height is the smallest extent; the side the teeth face comes from the area-weighted net normal; the front is the narrow end of the U. The result is a proper rotation with upper jaws shown teeth-down, and "Turn over" corrects a wrong guess. Five views follow from it: Overview, Front, Biting surfaces, Right side, Left side
- [x] 3e Viewer (`ScanViewer.tsx`, `scanScene.ts`, route `/doctor/patients/{id}/scans/{scanId}`, lazy-loaded):
  - Rendering and viewing: render on demand; looks are Scan colour / Natural, Stone and Detail; turntable; save image (rendered on white); full screen; drag, right-drag, wheel and touch; arrow keys, + / − and Home.
  - Measure distance: click to click in mm, several measurements, each removable.
  - Cut: side to side, front to back or level, position slider, "Show the other side". The outline is drawn on the model, and a profile in mm with a 12 px scale label docks beside the 3D view (below it on narrow stages).
  - Details: file facts, fingerprint and download. Timings are exposed as data attributes.
- [x] 3e Comparison:
  - "Compare with" lists the same kind first. The newer scan is lined up on the older one by trimmed ICP, and the panel reports the average gap before and after and the overlap.
  - Show options: either scan alone, side by side (one camera, two halves, dated labels), or a change map (blue in / grey / orange out at ±0.25, ±0.5 or ±1 mm). "Read change" gives the value at a clicked point, and the summary gives the share beyond ±0.2 mm.
  - Labelled "A visual comparison of two scans, not a diagnosis".
- [x] 3e In the record (`ScanLibrary.tsx`, `DoctorPages.tsx`):
  - The record has a "3D scans" view (`?view=scans`). Each scan card has an arch glyph and links to "Open in 3D", "Compare with {earlier scan of the same jaw}", "Download" and "Remove".
  - "Add scan" takes a dropped or chosen file, checks it in the browser first, and guesses the jaw from the file name (whole words for short codes such as OK/UK). A linked visit supplies its date. Upload progress is shown and the upload can be cancelled.
  - "Remove" asks for a reason. Removed scans are counted and kept in the audit trail.
- [x] 3e Timeline: new Imaging type. A scan added appears as "3D scan added: lower jaw" with the date taken, note, uploader and visit, and an "Open 3D scan" link while the scan is in the record. A removal appears with its reason, in the warning tone. Switching back to the timeline view reloads it
- [x] 3e Without WebGL: "3D is not available on this device", with a link to download the file
- [x] 3e Tests:
  - API 6 (`ScanTests.cs`): upload, chunking, byte-identical download, headers and audit; validation messages for every field; access by role and care relationship and CSRF; removal, immutability triggers and no undo; timeline events and the patient header; seeded scans pass the upload checks. Plus 5 format tests (STL/PLY/OBJ parsing, errors, names).
  - Web 28 (`scanGeometry.test.ts` 22: parsing and welding of each format, PLY colours, section outlines, nearest-point grid, rigid fit and ICP from offset starts, signed change, orientation of an arch in any frame; `scans.test.tsx` 6: library actions, add with checks, kind guess, visit date, progress and reload, server refusal shown, removal with a reason, file helpers).
  - E2E 18 (3 tests): seeded flow through timeline, library, viewer, measure, cut, compare and probe; upload of a bad and a valid file, open, remove and timeline; phone layout and the no-WebGL fallback.
- [x] 3e Evidence (`presentation/phase3e-scans.spec.ts`): 14 screenshots in `docs/screenshots/phase-3e/` and `docs/perf/phase3e-scans.json`. The run builds two 42.6 MB binary STL files (892,416 triangles each, the seeded scans subdivided twice). It uploads them through the API for a separate synthetic patient, then measures loading, turning, picking, cutting and comparing
- [x] 3e Fixes found while testing:
  - Faceted, memory-heavy STL. Fixed by welding.
  - A change map of 3.2 s on the large scan. Fixed with a grid sized from the surface area, now 0.75 s.
  - An overlay mode with z-fighting. Replaced by side by side.
  - A profile that covered the model. Now docked beside it.
  - A scale label crossing its bar. Now in its own strip.
  - A stale timeline after removing a scan.
  - Kind detection that matched "up" inside other words.
  - A PLY colour range that came back as 0–255.
  - An orientation test fixture that was a mirror.

- [x] 4a Vault (`FileVault.cs`, migration `ImagingVault`): `StoredFiles` (key id, wrapped data key, length, chunk count, SHA-256) and `StoredFileChunks` (AES-256-GCM, 1 MiB, nonce = index, AAD = file id + index + last flag), both append-only. Master keys from `Storage:Keys:{id}` / `Storage:CurrentKey`; required outside Development; blank slots ignored (rotation pairs). New 3D scans use it; older scans keep streaming from `ScanChunks`.
- [x] 4a Images (`Clinic.Domain/Imaging.cs`, `Endpoints/ImageEndpoints.cs`): `Images` and `ImageCorrections` (before/after JSON, append-only). Routes: upload (multipart with preview), list, detail with corrections, file (inline or download, ETag, no-store, audited), thumbnail, correct (version check), remove (reason 5–300, uploader or clinical lead). Content recognised by bytes; JPEG/PNG/WebP metadata stripped; DICOM header read (patient, study date, modality, syntax, photometric, bits, frames, spacing); wrong-patient check with a 10–300 character reason; duplicates by SHA-256 of the cleaned content; integrity failures never served.
- [x] 4a Web: `ImageLibrary.tsx` (record "Images" view, filters, multi-file add dialog with per-file kind, teeth, date and DICOM check, correction and removal dialogs), `ImageViewer.tsx` (route `/doctor/patients/{id}/images/{imageId}`, lazy-loaded, Canvas 2D with CSS transforms), `dicom.ts` (parser and decoder), `imagingApi.ts`, `lib/transfer.ts` (upload with progress and checked download, shared with scans), `styles/imaging.css`.
- [x] 4a Timeline: "Image added" / "Image removed" (Imaging type), confirmed mismatches shown as warnings.
- [x] 4a Demo data: three synthetic radiographs for Maya Hassan (`npm run demo-radiographs`, `SeedImages.cs`, `SeedData/images/`).
- [x] 4a App-wide: router scroll restoration (each new page opens at the top; Back restores the position; query-only changes keep it).
- [x] 4a Staging: vault keys in `compose.yaml` / `.env.example`, 66 MB proxy limit on the image-upload path (not run: no Docker or Caddy here); `DEPLOYMENT.md` documents key generation, rotation and that a restore needs the key.
- [x] 4a Tests: API 40 new cases (`ImagingTests.cs`: formats, vault tamper and rotation, uploads, DICOM check, validation, duplicates, access, corrections, removal, integrity, legacy scans, seed). Web 27 (`dicom.test.ts` 15 incl. the seeded files from disk, `imaging.test.tsx` 12). E2E 19 (3 tests, pixels read back from the canvas).
- [x] 4a Evidence (`presentation/phase4a-imaging.spec.ts`): 11 screenshots, `docs/perf/phase4a-imaging.json`.

- [x] 4b Rendering (`renderer.ts`): WebGL2, with greyscale as an `R32F` texture and colour as `RGBA8`. One shader applies the 3 × 3 unsharp mask, window, gamma and negative with `texelFetch` at the image's resolution. Canvas 2D fallback (`renderAdjusted`) with the same arithmetic, used when WebGL2 is missing, the image is too large or the context is lost (canvas remounted), or with `?renderer=canvas2d`. Adjust tab: sharpen 0–100 %, gamma 0.4–2.5, the renderer named with its last draw time; key S cycles sharpening.
- [x] 4b Measurement (`annotations.ts`, `AnnotationLayer.tsx`, `viewTransform.ts`, `ImagePanels.tsx`):
  - Tools: calibration from a drawn line of known length, length, angle, bone level (CEJ, crest, apex → % of root length and the third it reaches; tooth chosen from the image's teeth), arrow note and note.
  - Interaction: click point by point, or press-drag-release for two points. Points can be dragged; Escape cancels; Delete removes the selection.
  - Display: an SVG layer in screen pixels, mapped through the same transform as the canvas (tested against all rotations and the mirror).
  - Scale: millimetres only when calibrated, with the source shown; otherwise pixels, labelled.
- [x] 4b Versions (migration `ImageAnnotations`, `Clinic.Domain/ImageAnnotations.cs`, `Endpoints/ImageAnnotationEndpoints.cs`):
  - Storage: `ImageAnnotations` holds numbered sets, append-only. A trigger enforces the next number and refuses removed images; a unique (ImageId, Number) index settles races.
  - Routes: `GET /api/doctor/images/{id}/annotations` (newest and list), `GET …/annotations/{n}`, `POST …/annotations` (`baseVersion` + content).
  - Validation: typed model, unknown fields dropped, points on the image, at most 100 items, text up to 120 characters, FDI tooth, calibration 0.1–300 mm over at least 10 px. The server computes mm per pixel.
  - Saving: an identical save is a no-op; a stale or racing save returns 409 with `latestVersion`. The client merges (newest version + the user's new items) and asks to check and save.
  - History: earlier versions open read-only and can be restored. Saves are audited (`ImageAnnotationsSaved`) and shown in the timeline ("Measurements saved", link back to the image). The library tile shows a count and unsaved changes are guarded on leaving.
- [x] 4b Tests:
  - API: 5 new (`ImageAnnotationTests.cs`: versions and stale save, validation of every rule, three racing saves → one wins, triggers and access, description).
  - Web: 14 new (`measure.test.ts` 9: transform, CPU renderer equals the 4a window, gamma, sharpen, measurement geometry, merge; `imaging.test.tsx` +5: saved version shown and saved, crossing save merged, earlier version read-only, leaving with unsaved measurements asks first, tools and Adjust).
  - E2E 20 (3 tests): WebGL2 vs Canvas 2D pixels within one level, the full measure → save → reload → crossing save → read-only → timeline flow, and the phone layout. E2E 19 now reads pixels through a 2D copy, so it works with either renderer.
- [x] 4b Evidence (`presentation/phase4b-viewer.spec.ts`): 13 screenshots in `docs/screenshots/phase-4b/`, `docs/perf/phase4b-viewer.json` (two runs, GPU named).
- [x] Tooling (`2472560`): C# Dev Kit 11.12 needs .NET SDK 10.0.400 or later. SDK 10.0.405 was installed side by side (the C# Doctor install had failed because its administrator prompt was not accepted); `README.md` explains. The new SDK's EF1002 warning was fixed in `DocumentTests` (the value is now a parameter).

- [x] 4c Comparison (`compare.ts`, `ImageCompare.tsx`, route `/doctor/patients/{id}/images/compare?before=…&after=…`): side by side with one shared view, overlay (opacity), swipe (divider, arrow keys), difference of two radiographs. Each film keeps its own contrast; saved measurements of each film can be shown read-only side by side. Mode and alignment kept in the address; a fitted view stays fitted when the stage changes size; two-finger pinch zooms.
- [x] 4c Lining up: two landmarks per film (earlier, later, earlier, later) → scale, rotation, shift, stated in words and undoable. Refused: points under 20 px apart, a scale change beyond 1.6 ×. Starting point: same size by pixel spacing (else height), centred, turned by the EXIF difference, labelled "Not lined up yet".
- [x] 4c Difference (`renderer.ts`): WebGL2 pass over two `R32F` textures (later film resampled by the inverse transform with a manual bilinear, 3 × 3 means, both windows, brightness match, threshold 3–30 %); orange lighter / blue darker in the later film over the earlier film in grey, dimmed where the later film does not reach; legend, threshold slider, brightness match switch with the applied gain shown, a warning until lined up. Canvas 2D twin `renderDifference`.
- [x] 4c Mount (`mount.ts`, `ImageMount.tsx`): derived from kind and teeth (Jaccard over 14 periapical regions, bitewings by side with up to two films, panoramic band, primary teeth by successor); "Newest of each region" or one series by date; per-region compare link to the earlier film; films without teeth listed. Library layout switch "By date" / "Full-mouth mount".
- [x] 4c Images of a tooth (`ToothImages.tsx`): in the visit's chart step (opens in a new tab) and the record's dental chart (select a tooth); "Compare the newest two X-rays", panoramic link. Compare links in the viewer toolbar and on library tiles (`compareCandidate`: same group, same kind first, most shared teeth, nearest earlier).
- [x] 4c Seed: `bw-left` and `bw-right-earlier` (same scene as `bw-right` with 46/47 still healthy, turned −2.2°, scaled 1.03 ×, moved (−0.9, +0.5) mm, "from the patient's previous dentist"); Maya Hassan now has five synthetic radiographs. Generator: `move` option and `ONLY=` filter; the three existing files regenerate byte-identical.
- [x] 4c Tests:
  - API: the seed test now checks five radiographs (kinds, teeth, dates, syntaxes, the earlier film's note and missing visit).
  - Web: 32 new. `compare.test.ts` 17: exact recovery from landmarks, inverse, angle wrap, refusals, starting alignment (spacing, height, EXIF turn), wording, address round trip, the CSS transform checked against the math under two views, windowing and sampling, brightness match (and its independence from alignment), the CPU difference (grey when equal, orange and blue patches, threshold, exposure difference cancelled, dimmed outside, follows the alignment). `mount.test.ts` 10. `imaging.test.tsx` +4 (comparison page, alignment from the address and undo, cannot compare, mount and tile links). `chart.test.tsx` +1 (tooth images from the record's chart).
  - E2E 21 (3 tests): mount and series; landmarks clicked at known anatomy recover the synthetic geometry (corners within 2 px); coloured share at least halved after lining up; WebGL2 and Canvas 2D difference pixel by pixel (mean under 1.5 levels); overlay, swipe by keyboard, viewer Compare, chart tooth 46 → comparison; phone layout with a real two-finger pinch. Specs 19 and the 4a/4b evidence specs updated for five seeded images.
- [x] 4c Evidence (`presentation/phase4c-compare.spec.ts`): 11 screenshots in `docs/screenshots/phase-4c/`, `docs/perf/phase4c-compare.json`.

- [x] 4d Share records (`ImageShares`, migration `ImageShares`): image, optional "before", optional measurement version, note, who/when; withdrawal (who, when, reason) and first opening filled in once each. Trigger `fn_image_share_guard` (no delete, no other change, images of the patient and not removed, measurement version exists), check constraints, one active share per image or pair (partial unique index).
- [x] 4d API (`ImageShareEndpoints.cs`): share (DoctorOnly + clinical access; 404 missing or removed, 409 not shareable or already shared, field errors for note, "before" and measurement version), list, withdraw with a reason (conditional update: one winner, others 409); portal list, file, preview and measurements only through an active share of a linked patient (404 otherwise); first opening as a conditional update; audit `ImageShared`, `ImageShareWithdrawn`, `PortalImagesViewed`, `PortalImageOpened`. Image list fields `sharedWithPatient`, `shareable`; timeline events for sharing, opening and withdrawal.
- [x] 4d Dentist UI (`ImageShare.tsx`): Share in the viewer toolbar and Details panel, "Share this comparison with the patient" on the comparison page, the dialog (note with counter, wording check from a fixed word list with "Use" buttons and a long-sentence flag, "Show it with" limited to the same group, "Include the saved measurements (version N)"), shares with their state and Withdraw (reason dialog), "Shared with patient" on library tiles, timeline "Open image" link.
- [x] 4d Portal UI: "My images" menu item and page (`PatientImages.tsx`), viewer `/patient/images/:shareId` (`PortalImageViewer.tsx`, lazy): divider or side by side for a pair, zoom (wheel, pinch, keys, buttons), move, brightness and contrast, measurements on or off, plain explanations, teeth by name or side, "Book a visit"; "This image is no longer shared" after withdrawal.
- [x] 4d Tests:
  - API: 7 new (`ImageShareTests`): the whole flow (library counts, portal list without internal fields, first opening only on the shared image, duplicate 409, withdraw, re-share, timeline, audit counts); every validation and role (note length, "before" self / photo / other patient / unknown / removed, missing measurement version, document 409, unknown and removed 404, Omar and reception 403); removing the "before" or the image hides only the shares that show it; the frozen measurement version; portal isolation (another linked patient 404/403, signed out 401, staff 403); four concurrent shares, openings and withdrawals; the trigger and constraints by direct SQL.
  - Web: 8 new (`share.test.tsx`): wording check and replacement, tooth and title wording, the dentist's share and withdraw flow with a server conflict, library badge, the portal list, empty list, the viewer (both files fetched through the share, divider by keyboard, measurements toggle, zoom, brightness, side by side), a share that is gone.
  - E2E 22 (1 test): the dentist shares the seeded bitewing pair from the comparison page using the wording check; Maya, in her own browser session, sees only that share with the note, opens it, drags the divider and zooms; phone layout without sideways scrolling; the dentist sees "Opened", withdraws with a reason; the timeline keeps all three events; Maya's list is empty and the old link says the image is no longer shared.
- [x] 4d Evidence (`presentation/phase4d-share.spec.ts`): 17 screenshots in `docs/screenshots/phase-4d/`, `docs/perf/phase4d-share.json`.

### Phase 4d measured performance (Edge, 1440×900 at 1.5×, synthetic data, `docs/perf/phase4d-share.json`)
| Measure | Result |
|---|---|
| Portal "My images" from page load to the list shown, 5 runs | median 171 ms, max 180 ms |
| Portal viewer, page load to both 1025 × 775 DICOM films downloaded, decoded and drawn, 5 runs | median 939 ms, p95 1.43 s |
| `GET /api/portal/images` (2 shares, audited), 10 calls | median 8 ms, p95 43 ms |
| Share: click to confirmation, 2 shares | 154 ms |

### Phase 4d known limits (honest)
- The wording check is a fixed list of about 30 terms. It does not judge reading level or meaning, and it can suggest a replacement that needs the sentence reworded (it only replaces the word when the dentist clicks "Use").
- The patient sees the measurement labels as the dentist's tool draws them (for example "19% bone loss"). The note is where the dentist explains them; there is no separate patient wording for measurements.
- The "before" image is not lined up with the later one in the portal (each is fitted to the stage); the 4c alignment is not saved with the share.
- Shares are not notified by email yet; the patient finds them under "My images" (a "New" badge until opened).
- Sharing a photo or X-ray that shows another person is the dentist's responsibility; nothing checks the picture itself.

### Phase 4c measured performance (Edge, 1440×900 at 1.5×, integrated Intel UHD GPU, `docs/perf/phase4c-compare.json`)
| Measure | Result |
|---|---|
| Open a comparison: page load to both 1025 × 775 films drawn (wall clock, download and decode included), 5 runs | median 937 ms, max 978 ms |
| Difference redraw (threshold changes, 30 each) | WebGL2 median 3.3 ms, p95 5.6 ms · Canvas 2D median 420 ms, p95 451 ms (fallback only: not smooth) |
| Two landmarks vs the synthetic pair's known geometry | scale 1.03 and −2.2° recovered; largest corner error 0.01 px |
| Coloured share of the difference (threshold 10 %) | 30.3 % before lining up → 2.7 % after (the synthetic caries on 46 and 47) |

### Phase 4c known limits (honest)
- Lining up is by two landmarks only; automatic registration is in the backlog. Two points cannot correct a different projection angle (foreshortening), so films taken at different angles keep differences that are geometry, not change.
- The difference compares pixel values. Exposure differences beyond the bounded brightness match, different sensors or processing will show as change; the dentist interprets it. It is not validated subtraction radiography.
- The Canvas 2D difference is slow (about 0.4 s per redraw for a 1025 × 775 pair); WebGL2 was available on every browser tested here, which is one machine.
- The mount places films by their recorded teeth; a film with wrong teeth is mounted wrongly until corrected (corrections move it). Comparisons are not saved; the address keeps the alignment.

### Phase 4b measured performance (Edge, 1440×900 at 1.5×, integrated Intel UHD GPU through ANGLE/D3D11, `docs/perf/phase4b-viewer.json`; two runs, the second under heavy load)
| Redraw while dragging contrast (median, p95) | Seeded bitewing 1025 × 775 | Synthetic 3000 × 1500 |
|---|---|---|
| WebGL2 | 2.8–4.0 ms, p95 4.4–14.2 ms | 3.7–5.2 ms, p95 7.1 ms |
| WebGL2 with sharpen 50 % and gamma 1.4 | 3.0–3.3 ms | 7.1–8.3 ms |
| Canvas 2D fallback | 31.2–31.7 ms | 66.6–188.9 ms |
| Canvas 2D with sharpen and gamma | 177–182 ms | 339–960 ms (fallback only: not smooth) |

### Phase 4b known limits (honest)
- Measurement points are placed with a pointer; keyboard placement is in the backlog (the list allows review, removal and saving by keyboard).
- The Canvas 2D fallback is slow with sharpening on large images. WebGL2 was available in every browser tested here, but that is one machine.
- A merge after a crossing save keeps the colleague's version plus the user's new items; the user's edits to existing items are not carried over (the alert says so).
- Bone level is a radiographic ratio from points the dentist places. It is not a periodontal stage and is not validated against clinical attachment loss.

### Phase 4a measured performance (Edge, 1440×900 at 1.5×, local stack, `docs/perf/phase4a-imaging.json`; ranges over four runs on a shared PC, up to ~3× apart with background load)
| Measure | Seeded radiographs (1025 × 775, 12-bit) | Synthetic 3000 × 1500 (9 MB) |
|---|---|---|
| Decode in the browser (median of 5 / 3 openings) | 8–30 ms (uncompressed), 21–65 ms (RLE) | 84–220 ms |
| First draw | 7–24 ms | 35–122 ms |
| Redraw while dragging contrast | median 7–20 ms, p95 9–23 ms | median 35–119 ms, p95 48–185 ms (not smooth: WebGL2 in 4b) |
| Upload of three files (PNG, small DICOM, the 9 MB DICOM), checked, cleaned and encrypted | 1.1–3.2 s in total | |

### Phase 4a known limits (honest)
- Canvas 2D redraws are too slow for smooth contrast dragging on large images (above); no sharpen, gamma, measurement or annotations yet (4b); no comparison or FMX mount (4c); no portal sharing (4d).
- Compressed DICOM beyond RLE and JPEG baseline is stored but not shown; multi-frame shows the first frame; no CBCT viewer.
- Metadata removal covers EXIF, XMP, IPTC, comments and PNG text/time chunks without re-encoding; HEIC and TIFF must be exported first.
- Key rotation does not re-wrap older files; their key must stay configured. Without the master key, stored files cannot be read (by design).
- Demo radiographs are synthetic and stylised.

### Phase 3e measured performance (Edge, 1440×900 at 1.5×, integrated GPU, production build, local API and PostgreSQL, `docs/perf/phase3e-scans.json`)
| Measure | Seeded scan (27,860 triangles, 0.58 MB PLY) | Large scan (892,416 triangles, 42.6 MB STL) |
|---|---|---|
| Upload through the API (checked, stored in chunks) | — | 2.3 s each |
| Download / parse and weld in the worker | 29 ms / 30 ms | 208 ms / 336 ms |
| First frame with the scan (incl. shader compilation) | 74.5 ms | 25.8 ms |
| Open the viewer → scan shown | — | 1.42 s |
| JS heap after loading and 12 cuts | — | 38–85 MB across runs (V8 heap; depends on when garbage collection ran) |
| Turntable / turning with a real mouse (frame interval) | — | 6.9 ms (144 fps) / median 6.9 ms, p95 7.7 ms: the display's own rate (144 Hz) |
| Click → surface point (raycast, main thread) | 2.1 ms | median 55.5 ms |
| Cut moved → outline from the worker | — | median 47 ms, p95 51 ms (12 moves) |
| Line up two scans (trimmed ICP) / change map | 45 ms / 15 ms (gap 0.04 mm, overlap 100 %) | 122 ms / 753 ms (gap 0.006 mm) |
One earlier run on the same machine while it was busy took 3.1 s to open the large scan and 1.0 s for its change map. The table is the clean re-run.

### Phase 3e known limits (honest)
- Comparison is visual. ICP alignment of whole scans assumes most of the surface is unchanged. Large changes, such as extractions or orthodontic movement, can bias the fit, and there is no tooth-by-tooth or landmark registration. The change map is not a validated measurement.
- Orientation is a heuristic for arch scans; unusual scans (single tooth, edentulous, model bases) may need "Turn over" or a view button.
- Picking is a plain raycast. On a 0.9 M-triangle scan a click takes about 56 ms, which is acceptable for clicks but not for hover tools. A BVH is in the backlog.
- Measurements are not saved to the record. No thumbnails in the library (an arch glyph instead). Files are limited to 100 MiB and 5 M triangles. No DICOM or CBCT here (Phase 4).
- The demo scans are synthetic (procedural crowns and gums), not intra-oral captures.
- The staging proxy (Caddy) now allows 110 MB on the scan-upload path only (it was 25 MB for every route, which would have refused large scans). This was written without Docker or Caddy on this machine and has not been run (`DEPLOYMENT.md`).

### Phase 3d measured performance (Edge, 1440×900 at 1.5×, integrated GPU, production build, `docs/perf/phase3d-section.json`)
| Measure | Result |
|---|---|
| 3D cut-away model build (tooth, gum and bone lofts) | 2.9 ms |
| First frame after opening the cut-away (includes shader compilation) | 192.7 ms |
| Cut faces rebuilt per plane position (24 moves) | median 0.8 ms, p95 1.7 ms, max 2.0 ms |
| Slider input → section recomputed, React render, caps rebuilt, next frame | median 18.1 ms, p95 26.9 ms |
| Frame interval while turning with a real mouse drag (100 frames) | median 8.3 ms, p95 9.3 ms — the same as the display's idle interval (8.3 ms, 120 Hz): no dropped frames |
The evidence run asserts the input-to-frame p95 stays under 100 ms.

### Phase 3d known limits (honest)
- Procedural anatomy: the sections are credible simplified anatomy from tooth-type parameters, not the patient's tooth; nothing is derived from radiographs.
- Bone level is schematic (1 mm below the recorded pocket base); there is no bone in the full-arch 3D model yet.
- Two section orientations only (bucco-lingual, mesio-distal); no oblique planes.
- Caries depth is not recorded in the chart, so decay is drawn at an illustrative depth under the charted surfaces.
- Education wording is general demonstration text in English; it needs review by the clinic's dentists, and Arabic arrives with Phase 9.
- Education mode is used chairside; sharing it with the patient (portal or printout) belongs to Phase 6.

### Phase 3c measured performance (Edge, 1440×900 at 1.5×, production build, `docs/perf/phase3c-perio.json`)
| Measure | Result |
|---|---|
| Full mouth typed (31 teeth, 186 sites) | 565 keys: depths and bleeding 206 keys in 1.10 s, recession 359 keys in 1.60 s |
| Key → paint (keydown → frame after the React commit) | median 13.1 ms, p95 29.5 ms, max 106.7 ms |
| Chart DOM size (one arch, both sides, graph) | 959 nodes |
Playwright types as fast as the page accepts keys, so these are worst-case bursts; a clinician types far slower. The p95 stays well under the 100 ms threshold for "instant" feedback (the evidence run asserts it).

### Phase 3c known limits (honest)
- Adult (permanent) layout only; a primary-dentition perio grid is not provided (a BPE with child codes remains the tool for children).
- The graph shows −4 to 12 mm; deeper readings are clipped in the graph (the cells show the true value).
- No printed perio chart yet (backlog for Phase 7, together with a patient-friendly report in Phase 6).
- Voice entry for perio is planned with local speech in Phase 5.
- Full-screen mode has no focus trap (Escape and the button exit it; focus stays in the chart).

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
