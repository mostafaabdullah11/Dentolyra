# Innovation Backlog

Ideas found while building the platform. Each one is rated for **benefit** (practical value to dentists, patients, reception or managers), **complexity**, **safety**, and **feasibility** here (free, local, no paid services). Ideas move into a phase when they are justified; implemented ones keep their entry with the commit.

Legend: ●●● high · ●● medium · ● low.

## Implemented

| Idea | Where | Notes |
|---|---|---|
| Timeline built from the record itself (no second event store that can drift) | Phase 2b | History versions show *what changed* (medicine started/stopped/dose changed) |
| "Not examined" is never shown as "normal" | Phase 2c | Blank examination items stay blank in the SOAP view and the timeline |
| History-at-signing for signed visits, with a "changed since" notice | Phase 2c | Fixes a silent record-integrity gap |
| Requests never hang forever (client time limits) | Phase 2d | A stalled connection becomes a retryable error |
| Visit templates that fill a whole structured visit, created from a real visit in one click | Phase 2d | Merge rules never overwrite what the doctor already entered; usage-ranked |
| Treatment-plan comparison with rule-based safety checks per option | Phase 2e | Each alternative shows its own alerts (e.g. bleeding risk only on the extraction option) before the patient decides |
| Consent record with a hash re-verified on every view | Phase 2e | Tampering with the stored consent becomes visible ("Integrity check failed") |
| Plan progress read from signed visits, never typed twice | Phase 2e | Ticking an accepted item in the visit is the only step; the portal updates on signing |
| Printouts verifiable by QR code with minimal disclosure | Phase 2f | Anyone can scan a prescription, summary or plan and see whether it still matches the record; a later amendment or revision shows "changed". Public check shows initials, date, doctor and (for prescriptions) medicine names only |
| Bilingual (English · Arabic) printed labels, demo printouts marked "not valid for dispensing" | Phase 2f | Arabic labels are marked `lang="ar" dir="rtl"` so they shape and order correctly |
| "Confirm a detail from the paper" verification | Review fixes | The public page discloses nothing identifying; a pharmacist types what is printed (name, birth date, a medicine) and the server only says match / no match — it proves the paper's contents without publishing them. Rate-limited per code, outcome-only audit |
| Consent withdrawal as a first-class, hashed record | Review fixes | Stops remaining work everywhere at once (visits, signing, portal) while keeping completed work and the original consent intact; a later revision starts from unfinished items |
| Privacy screen for reusable templates | Review fixes | Catches phone/ID numbers, e-mails, chart codes, dates, honorific names and registered patient names in any template text; the error names the field and never echoes the text |
| Unsaved changes survive reloads, conflicts and lost connections | Review fixes | Tab-scoped backup (nothing clinical outlives the tab), Restore / Discard offer, automatic retry when the connection returns |
| "Not recorded in this visit" prompt | Review fixes | Lists unexamined areas at review as links; never forces an entry, so nothing is falsely recorded as normal |
| Built-in latency monitor for the clinical lead | Review fixes | Per-endpoint typical / 95th-percentile / slowest times and slow-request log by route template (no identifiers); `Server-Timing` on every response for browser tools and tests |
| Chart as a replay of signed visits (no stored "current chart" that can drift) | Phase 3a | The same pure function gives today's chart, the chart after any past visit and the comparison between two visits; C# and TypeScript implementations share one golden test fixture |
| Chart time machine: compare any two signed visits, or play the history | Phase 3a | Before/after charts side by side with a plain list of what was added or resolved per tooth; playback steps through every signed visit |
| Planned work drawn on the chart from where it really lives | Phase 3a | Unfinished planned steps of earlier visits and accepted plan items appear hatched on the tooth, with their source; nothing is typed twice |
| "Add to treatment" from a chart entry | Phase 3a | A planned chart entry becomes a treatment step on the same tooth in one click (procedure suggested from the condition; the doctor can still edit it) |
| Live preview of the record line before adding | Phase 3a | "Will record: Tooth 36 · Filling (MO, Composite), planned" — the exact text the signed visit will show, so ambiguity is caught before it is written |
| Mixed-dentition default from age and charted teeth | Phase 3a | A 9-year-old opens in the mixed view, an adult in permanent; the doctor can switch at any time |
| Startup query warm-up | Phase 3a | Found the real cause of the intermittent "Opening visit…" delay (EF Core compiling ~15 query shapes on the first request) and removed it: first visit load 3.6 s → 0.38 s |
| Click a surface on the 3D model to chart it | Phase 3b | Tooth and surface go straight to the entry editor with the surface pre-selected; hover names tooth, surface and current conditions first, so the click is never a guess |
| Licence-clean procedural anatomy | Phase 3b | Crowns, roots, canals and gums generated from dimension tables, so no third-party mesh licence is needed; the same generator covers permanent, primary and mixed dentition (successors inside the jaw) |
| Planned work recognisable in 3D the same way as in 2D | Phase 3b | Stripes on planned surfaces (the 3D twin of the 2D hatch), see-through orange shells for planned crowns and implants, red stripes for planned extractions |
| Measured 3D performance on both GPUs of a hybrid laptop | Phase 3b | The evidence run measures the default integrated GPU and the discrete RTX 4050 (`--force_high_performance_gpu`); both hold the 144 Hz display rate, so the model is safe on ordinary clinic PCs |
| Perio chart that tells swelling from attachment loss | Phase 3c | Change is counted for depth and for attachment separately, and the graph draws the earlier exam's margin and pocket base in grey: deeper readings with an unchanged CAL (pseudo-pockets) look different from real attachment loss at a glance |
| Probing walk that skips absent teeth automatically | Phase 3c | The dental chart's missing, extracted, pontic and unerupted teeth are skipped by the keyboard walk and hatched in the grid, so a full-mouth chart is one uninterrupted run of digits |
| BPE-guided six-point charting | Phase 3c | Codes 3/4 show the BSP 2019 guidance and promote "Start six-point chart"; code 4 without a chart is a gentle review prompt — guidance, never a rule |
| Measured perio entry speed | Phase 3c | Evidence run types a full-mouth chart (186 sites, depths, bleeding and recession: 565 keys) and records keystroke-to-paint latency |
| Tooth numbers that never overlap | Phase 3b | Screen-space decluttering keeps the selected tooth's number, then the nearest, and hides numbers of teeth facing away |
| Cross-section computed from the 3D anatomy, gum from the perio readings | Phase 3d | One analytic geometry drives the SVG diagram and the 3D cut faces; the drawn pocket on each side is the nearest probing site's reading, so the picture and the number cannot disagree |
| The section finds what was charted | Phase 3d | The default plane follows the charted surfaces; a surface or root-tip lesion outside the plane is named with a one-click "Show it" |
| Patient-education mode from the patient's own chart | Phase 3d | Planned items become step-by-step sections of their own tooth (decay → cavity → filling; preparation → temporary → crown; …). Used chairside by the dentist with the chart of this visit; a patient-shared copy (portal or printout) waits for Phase 6 and will show signed items only |
| Scans that orient themselves | Phase 3e | Scanner exports arrive in arbitrary frames; the viewer finds the biting plane, the side the teeth face and the front of the arch (narrow end of the U), so "Front", "Biting surfaces" and the side views work on any file without manual setup |
| A cut through a real scan with a profile in millimetres | Phase 3e | The 3d section idea applied to the patient's own scan: side to side, front to back or level at any position, outline on the model and a measured profile docked beside it, both visits overlaid when comparing |
| Two visits compared on the same surface | Phase 3e | The newer scan is lined up on the older one automatically (trimmed ICP in a worker), then shown side by side with one camera or as a change map (blue in / orange out), with a clicked-point readout and the share of surface beyond ±0.2 mm; labelled a visual comparison, not a diagnosis |
| Large scans without freezing the page | Phase 3e | Parsing, welding, cuts, alignment and the change map run in a Web Worker on kept meshes; a 42.6 MB, 892 k-triangle file opens in 1.4 s and turns at 144 Hz; an area-based search grid cut its change map from 3.2 s to 0.75 s |
| Two radiographs lined up by four clicks, with a measurable result | Phase 4c | Two landmarks per film give scale, rotation and shift exactly; the result is stated in words and implausible ones are refused. On the synthetic pair with known geometry it recovers −2.2° and 1.03 × with corners within 0.01 px |
| A difference image that does not depend on how well the films are lined up to set its brightness | Phase 4c | Brightness is matched by mean and spread over the shared area, not by a regression (which shrank the gain to 0.51 on an unaligned pair). Orange/blue over the earlier film in grey; 3.3 ms per redraw on WebGL2 |
| A full-mouth mount nobody has to arrange | Phase 4c | Derived from each film's kind and teeth, so correcting a film moves it; newest of each region or one day's series; every region one click from comparing with its earlier film |
| Images shared with the patient with the dentist's own words, before/now and frozen measurements | Phase 4d | One share per decision (never edited; withdrawal with a reason); a fixed word list suggests everyday words while the dentist writes (labelled not AI, replaces only on "Use"); the patient drags a divider between the earlier and the current film; measurements appear as the version saved when sharing; the dentist sees when it was first opened |
| Race-safe "first opening" and withdrawal | Phase 4d | Both are one conditional update, so four simultaneous requests leave one result and no error (found while writing the concurrency test: the first version returned a 500 to the loser) |
| From a tooth on the chart to its X-rays in one click | Phase 4c | In the visit's chart step and the record's chart, newest first, with "Compare the newest two X-rays" |
| Scans in the record, not in a separate tool | Phase 3e | Upload checked on the server before storage, content unchangeable in the database, removal only with a reason; cards with "Compare with" the earlier scan of the same jaw; scan events in the patient timeline with an "Open 3D scan" link |
| Dark theme that follows the device, with its own validated chart colours | Phase 9 (design system 2.0) | Light / Dark / Same as this device; set before the first paint (no flash); prints and anatomical plates stay on light paper; the 3D canvas stays light on purpose |
| "Add to calendar" for a patient's visit, made on the device | Phase 9 (design system 2.0) | Standard .ics with UTC times from the clinic time zone and a 2-hour reminder; the title says only "Dental Clinic appointment" because calendars are often shared; nothing is sent |
| Today's visits as one bar on the Manager overview | Phase 9 (design system 2.0) | Finished → with the doctor → waiting → expected, one teal ramp (darker = further along), "did not come" in grey; the list under it carries the numbers in words |

## Candidates

| Idea | Benefit | Complexity | Safety | Feasibility | Target |
|---|---|---|---|---|---|
| Fees, insurance share and payment plan per option in the comparison | ●●● | ●● | Prices set by the Manager role; never shown as a clinical recommendation | Needs Phase 8 finance rules | 8 |
| Email the patient when an image is shared (a link to sign in, never the image) | ●● | ● | No clinical content in the email; respects the clinic-updates preference | Mail sender and preferences exist | 6 |
| Save the 4c alignment with a shared pair, so the patient's divider shows the films lined up | ●● | ● | The alignment is the dentist's, shown as is | Alignment is a 4-number value in the address (4c) | 6 |
| Patient wording for measurements ("bone level: about a fifth of the root") chosen by the dentist when sharing | ●● | ●● | The dentist picks or edits the wording; no automatic interpretation | Bone level and length are computed (4b) | 6 |
| Wording check graded by a local model (reading level, missing next step), shown as suggestions | ●● | ●● | Research feature, labelled AI, never rewrites the note | Local model integration exists (2a assistant) | 5 |
| Remote consent from the patient portal (read, ask questions, sign) | ●● | ●● | Needs stronger identity assurance than an email code, and a cooling-off option | Portal plan view exists (2e) | 6 |
| "Convert open planned steps into a plan" in one click | ●● | ● | Clinician confirms each item | Avoid double tracking of steps and items | 3 |
| Voice charting ("tooth 36, mesial caries, composite planned") with local speech-to-text (whisper.cpp) and confirmation before anything is written | ●●● | ●●● | Doctor confirms every parsed entry | Local CPU model; Arabic + English | 5 |
| Smart recall: next check-up date suggested from the risk profile (caries, perio, BPE ≥3) and booked by reception in one click | ●●● | ●● | Suggestion only, editable | Rules + scheduling | 6 |
| Voice perio entry ("three two four, bleeding") into the 3c chart, local speech-to-text, every number shown before it is kept | ●●● | ●●● | Clinician sees and confirms the values; nothing is inferred | Chart, walk and key handling exist (3c); needs the Phase 5 local speech model | 5 |
| Pocket-depth heat map on the 3D gums (sites coloured by depth, change since the last chart) for the chair-side explanation | ●●● | ●● | Shows recorded values only | 3D gums (3b) and perio data (3c) exist | 3d |
| Plain-language perio report for the patient (bleeding score over time, their own chart in simple colours), printable with the 2f QR check | ●●● | ●● | Factual, no stage or diagnosis unless the dentist writes one | Print + verification exist (2f) | 6 |
| Printable six-point chart for referral letters (same grid and graph, print styles) | ●● | ● | Signed charts only | Print pages exist (2f) | 7 |
| "What changed since last visit" card when opening a visit (new medicines, new alerts, plan progress) | ●● | ● | Read-only summary | Timeline data exists | 2e/3 |
| Pre-visit patient questionnaire (medical history update online, confirmed by the dentist) | ●●● | ●● | Patient input never overwrites the record without review | Portal exists | 6 |
| Arabic/English patient explanations (plain-language plan and aftercare sheets in both languages) | ●●● | ●● | Translations reviewed by a dentist | Phase 9 i18n; printed labels already bilingual (2f) | 9 |
| Print-and-hand-over aftercare instructions per procedure (extraction, RCT, whitening), linked from the visit | ●●● | ● | Wording reviewed by a dentist; editable by the clinical lead | Template mechanism from 2d | 6 |
| Pharmacy-side "dispensed" mark on the verification page (pharmacist confirms once; later scans show it was already dispensed) | ●● | ●● | Needs pharmacist identity, otherwise anyone could mark it | Verification page exists (2f) | 6 |
| Chair-side tablet layout with large touch targets | ●● | ●● | — | CSS | 9 |
| Pre-compile the 3D shaders while the chart loads (`renderer.compileAsync`) | ● | ● | — | Removes the ~170–190 ms first-frame stall measured in 3b and in the 3d cut-away | 3 |
| Record caries depth (enamel / outer dentin / deep dentin, ICDAS-style) so the section draws the real extent instead of an illustrative depth | ●● | ●● | Recorded by the clinician; drawing follows the record | Chart detail field exists (3a); section geometry takes a depth (3d) | 7 |
| Education story as a patient handout or portal page (the same steps, printed with the 2f QR check) | ●●● | ●● | Signed and shared items only; wording reviewed by a dentist | Story builder and print pages exist (3d, 2f) | 6 |
| Free (oblique) section planes by dragging a handle in the 3D view | ● | ●● | — | Analytic section supports any vertical plane with a rotation | 3 |
| Accessible list of the phone "Today" table (keep row semantics when rows become cards) | ●● | ● | — | Add explicit ARIA roles to the collapsed table | 9 |
| BVH-accelerated picking for large scans (three-mesh-bvh, MIT) so hover tools (live distance, hover readout of change) work on million-triangle files | ●● | ● | — | Plain raycast measured at ~56 ms on 0.9 M triangles (3e); a BVH should bring it to about a millisecond (to be measured) | 4 |
| Save measurements and cut positions with the scan (who, when, value), shown in the record and printable | ●●● | ●● | Measured values only; signed with the visit when linked | Measurement model exists in the viewer (3e) | 4 |
| Server-side scan thumbnails for the library cards (rendered once at upload, headless) | ● | ●● | — | Needs an off-screen renderer on the server or a client-side render saved back | 4 |
| Tooth-by-tooth comparison (segment teeth, align each separately) to measure movement and wear per tooth | ●●● | ●●● | **Research**: segmentation quality must be validated; results shown as measurements, never a diagnosis | Global alignment and change map exist (3e) | 7 |
| Show a scan to the patient on the chair-side screen in education mode (their own teeth, the change map explained in plain words) | ●●● | ● | No diagnosis; the dentist explains | Viewer and education patterns exist (3d, 3e) | 6 |
| ~~WebGL2 image rendering with a 16-bit float texture (window, gamma, sharpen in one shader pass)~~ | ●●● | ●● | — | **Done in 4b**: 32-bit float texture, one shader pass, Canvas 2D fallback with the same arithmetic (measured in `docs/perf/phase4b-viewer.json`) | 4b |
| Bone level as a share of root length from three points (CEJ, crest, apex), calibration-free | ●●● | ● | A measurement shown to the dentist, never a stage or diagnosis | **Done in 4b** (`annotations.ts`) | 4b |
| ~~Periodontal staging helper: put the radiographic bone levels next to the perio chart's attachment loss for the same tooth~~ | ●●● | ●● | Shows both measurements side by side; the dentist assigns any stage | **Done in 7** (`SpecialtyFacts.tsx`, `/perio-evidence`) | 7 |
| Magnification hint per projection (periapical, panoramic) when only detector spacing is known | ●● | ● | Suggests calibrating; never silently corrects a length | Scale source is shown (4b) | 4 |
| Keyboard placement of measurement points (move a crosshair with the arrow keys, Enter to place) | ●● | ●● | — | Today points are placed with a pointer; the list allows keyboard removal | 9 |
| Measurements on 3D scans saved in versions like image measurements | ●●● | ●● | Measured values only | Version model exists for images (4b), scan measurement in the viewer (3e) | 4 |
| Re-wrap older vault files under the current master key (background job, audited) so an old key can be retired | ●● | ●● | Never decrypts to disk; verified per file before the old key is dropped | Vault stores the key id per file (4a) | 10 |
| JPEG lossless / JPEG-LS / JPEG 2000 DICOM decoding in WebAssembly (e.g. OpenJPEG, CharLS; BSD licences) | ●● | ●● | — | Files are already stored and downloadable (4a) | 4 |
| ~~Images of a tooth from the chart (click a tooth → its radiographs and photos, newest first)~~ | ●●● | ● | — | **Done in 4c** (`ToothImages.tsx`) | 4c |
| Automatic registration of two radiographs (intensity-based, started from the landmark or spacing alignment), with a confidence shown and the landmarks as the fallback | ●●● | ●●● | Must show its confidence and never replace the dentist's check; refuses partial overlaps it cannot trust | Landmark alignment, resampling and the difference shader exist (4c) | 7 |
| Projection-angle warning in the comparison (films taken at different vertical angles foreshorten roots differently; detect a strong anisotropic mismatch after lining up) | ●● | ●● | A warning only | Two-landmark fit residuals are available once a third landmark is allowed | 7 |
| Save a comparison (pair, alignment, threshold) to the record with a note, and print it | ●● | ●● | Saved as the dentist's view, not a finding | The address already holds the whole state (4c) | 4/6 |
| Faster Canvas 2D difference (precomputed windowed box means, a Web Worker) | ● | ● | — | Only matters without WebGL2 (0.4 s per redraw today) | 10 |
| Photo comparison with colour kept (shade change, gingival recession over time) | ●● | ●● | Colour depends on lighting; shown as a visual comparison | Overlay and swipe already work for photos (4c) | 7 |
| Phone photo capture straight into the record (camera input, location removed on the server, kind and teeth chosen on the phone) | ●●● | ● | Same server checks; no photo kept on the phone by the app | Upload pipeline exists (4a) | 4/6 |
| Auto-rotate and crop intra-oral mirror photos (detect the mirror flip, straighten the occlusal plane) | ●● | ●● | Display only; the original stays unchanged | Orientation field exists (4a) | 4 |
| Doctor calls the next waiting patient in with one click (Reception and the patient's portal see it) | ●●● | ● | Changes who may move a patient to "with doctor": needs the owner's approval | Queue order and "Back to waiting room" exist (6) | 6 |
| Waiting-room screen: booking references and rooms only, never names | ●● | ● | No names or reasons on a public screen | Queue, rooms and arrival times exist (6) | 9 |
| Calendar file (.ics) attached to the confirmation email, updated when the visit moves | ●● | ● | Same neutral text as the email | Outbox exists (6); the mail sender needs attachments | 6 |
| Expected waiting time from real visit lengths (time with the doctor is recorded since Phase 6) | ●● | ●● | An estimate, labelled as such | Needs a few weeks of recorded visits | 8 |
| End-of-day cash count: the receptionist counts the drawer, the difference to the day sheet is kept with a reason | ●●● | ● | A count is a new record; payments are never changed | Day sheet by method exists (8) | 8+ |
| Link each sterilised pack to the visit it was opened in, so a failed spore test lists the patients concerned | ●●● | ●● | Traceability only; the dentist decides what to tell patients | Cycles, loads and failed-test recall exist (8) | 8+ |
| Lab costs and stock received turned into expenses with one click (supplier, amount, number) | ●● | ● | The manager confirms each one; nothing is booked by itself | Lab orders have a cost, batches a supplier (8) | 8+ |
| Leave approved in Team & pay blocks the person's booking calendar | ●● | ●● | Needs the owner's decision (today leave is informational) | Time off blocking exists for doctors (6) | 8+ |
| Live updates (server-sent events) for Today, Check-in, the doctor's queue and messages instead of the 20-second refresh | ●●● | ●● | — | One open connection per screen; works behind Caddy; needs a shared bus once there is more than one API instance |
| Arabic emails and SMS in the patient's chosen language | ●●● | ● | Wording needs the same native-speaker review as the interface | The chosen language is kept only in the browser today, so the server needs to store it first; emails are English |
| Screen-reader walk-through with real users (NVDA in Arabic and English) on the booking, portal and Reception flows | ●●● | ● | — | Automatic axe checks pass; only people can confirm the flows make sense when heard |
| Validate the FHIR export against the official validator and an IPS-style profile | ●● | ●● | — | The bundle is R4 JSON today, checked by our own tests only |
| Theme, text size and "reduce motion" kept per account (same look on every device) | ●● | ● | No clinical effect | Preference store exists for language and contact settings | 9 |
| High-contrast theme and a larger-text setting for patients with low vision | ●●● | ●● | Must keep every clinical colour meaning; re-run the palette validator and axe in each mode | Tokens make it a values-only change | 9 |
| Calendar subscription (webcal) of a patient's own visits, updated when Reception moves them | ●● | ●● | Needs a revocable per-patient secret link; no treatment names in the feed | .ics writer exists | 6 |
| Pin favourite pages to the top of the side menu (per user) | ●● | ● | None | Menu sections and rail exist | 9 |
