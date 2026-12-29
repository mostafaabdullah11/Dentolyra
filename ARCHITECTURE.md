# Architecture

## Overview
Dental Clinic is a **modular monolith**:

```text
Browser (React 19 SPA, three.js)
   │  same-origin HTTPS; cookie session + X-Requested-With header
   ▼
ASP.NET Core 10 API (single deployable)
   ├─ Auth & sessions (cookie + server-side session rows, CSRF header, rate limits)
   ├─ Modules: Public booking · Reception · Doctor/Clinical · Portal · AI assistant · Admin (staff, audit)
   ├─ Services: Scheduling, OTP, Email (SMTP | None; Folder for automated tests only), ClinicalAccess, AI model host
   ├─ Background jobs (IHostedService): housekeeping (expired booking requests, OTP challenges, sessions)
   └─ Static hosting of the built SPA in production (wwwroot + SPA fallback)
   ▼
PostgreSQL (EF Core migrations; constraints and triggers enforce invariants)
   ▲
clinic-ops CLI (src/Clinic.Ops): pg_dump → AES-256-GCM archive; restore into a new DB + row-count verification
```

## Why a monolith
The clinic has one team, one database and strong transactional needs: booking races, sign-and-complete in one transaction, and audited financial records later. A monolith keeps those transactions simple and the deployment small.

Separate processes are used only where a mature external tool is clearly better, and these are planned, not yet built:
- an optional Orthanc DICOM server, for CBCT and PACS needs
- an optional speech-to-text runtime

## Invariants enforced in the database (not only in code)

| Invariant | Mechanism |
|---|---|
| No double booking | Partial unique index `ux_appointments_active_slot` |
| Valid FDI teeth | Check constraint `ck_tooth_fdi` |
| Chart entries use a known status and canonical surfaces | Check constraints `ck_chart_status`, `ck_chart_surfaces` (`^M?O?D?B?L?C?$`) |
| Staff roles | Check constraint `ck_staff_role` |
| One visit per appointment | Unique index |
| Lost updates | `xmin` row versions on appointments and visits |
| Patient chart codes unique and race-free | Sequence `patient_code_seq` |
| Signed visits and their children are immutable | Triggers `fn_protect_signed_visit*` (SQLSTATE P0001 "immutable:" → HTTP 409); writes in the signing transaction itself are allowed |
| Append-only medical history, amendments, audit, appointment events, identity changes | Triggers |
| A planned step is completed at most once | Unique index on `TreatmentCompletions.StepId` |

## Clinical terminology and safety checks (Phase 2)
- **Terminology:** `clinic."Catalog"` holds the lists used in visits (complaints, findings, assessments, tooth findings, procedures, referrals, allergies, conditions, medications). Each entry can carry risk flags (bleeding, antiresorptive, immunosuppression, diabetes, cardiac, pregnancy, asthma, radiotherapy), a drug/allergy group, and an invasive marker for procedures. Labels are unique per kind, case-insensitive (expression index). Entries are hidden, never deleted, so signed records keep their text.
- **Safety rules** (`Services/ClinicalSafety.cs`) are deterministic code, not AI. They evaluate the latest medical history against the catalogue and the visit's procedures and prescriptions. High alerts must be acknowledged with a reason when signing; acknowledgements are stored as jsonb on the visit and become immutable with it.

## Examination and history-at-signing (Phase 2)
The structured examination is a jsonb column on `Visits`, so the signed-visit trigger makes it immutable with the rest of the visit. Its vocabularies (`ExamOptions`) are fixed in code and validated on the server; the web client mirrors the checks only to avoid autosaving half-typed values. `Clinical.HistoryForVisit` returns the medical-history version in effect when a visit was signed; signed visits display and evaluate alerts against it and flag later changes.

## Visit templates (Phase 2)
`clinic."VisitTemplates"` stores template content as jsonb with an owner (`null` = clinic-wide). Names are unique per scope, case-insensitively (expression index on `coalesce(owner)`, `lower(name)`). Templates never store patient data or a tooth number; steps are marked "on the visit tooth" instead. Applying is done in the client by a pure merge function (`features/templates/applyTemplate.ts`) that only fills empty fields and adds missing list items, so the result goes through the normal draft autosave, validation and safety rules; the server only records usage (`POST /api/visits/{id}/templates/{tid}/applied`, atomic `UPDATE … SET UsageCount = UsageCount + 1`, author's unsigned draft only).

## Treatment plans and consent (Phase 2)
A plan belongs to the patient, not to a visit. It has 1–3 options (alternatives) with items (phase 1–4, priority, procedure, tooth, estimated visits). `PlanIntegrityTriggers` (database) allow option and item writes only while the plan is a Draft; a presented or decided plan can only move along the allowed status path, and `TreatmentConsents` is append-only. The consent row stores the exact wording (filled from server-side templates that the client fills the same way for display), a JSON snapshot of the plan as presented and the signature PNG, plus a SHA-256 hash over all fields that is recomputed on every view. Progress is not stored: a visit's completed `TreatmentStep` carries `PlanItemId` (unique when set), so progress is read from signed visits and cannot disagree with the record. Revising supersedes the plan and copies only unfinished items into a new draft. Withdrawal of consent is a separate append-only, hashed `TreatmentConsentWithdrawals` row; the plan moves Accepted → ConsentWithdrawn (trigger-enforced path), so its items leave `OpenItems` and signing refuses visit drafts still linked to them.

## Printable documents and verification (Phase 2)
Print pages (`/print/prescription/:visitId`, `/print/visit/:visitId`, `/print/plan/:planId`; Doctor only, outside the workspace layout) are ordinary React pages styled for paper (`@page` A5 for prescriptions, A4 otherwise; the toolbar disappears in print media). The browser prints or saves as PDF, so no PDF engine is needed. Opening one calls `POST /api/documents/issue`, which rebuilds the document's canonical content on the server (a signed visit, its prescriptions, or a presented/decided plan snapshot plus the consent hash), hashes it (SHA-256) and stores an `IssuedDocuments` row (append-only by trigger) with a random 12-character code. The same content always gets the same code (unique kind + entity + hash). The QR code is drawn as SVG by `qrcode-generator` (MIT) and points to `/verify/{code}`. `GET /api/public/verify/{code}` (anonymous, rate-limited, audited) recomputes the hash from the live record: `valid` if it matches, `changed` after an amendment or a plan revision. Since the review fixes it discloses no patient or medicine names: only issuer, document type and date, doctor and counts. `POST /api/public/verify/{code}/confirm` compares one detail typed from the paper (patient name, birth date or a medicine, normalised) with the issued content and answers match / no match; at most 10 checks per code per hour, counted from audit rows that record only the outcome.

## Dental chart model (Phase 3)
- **Entry:** `ToothFindings` rows now carry `Condition` (one of 17 codes in `Clinic.Domain/DentalChart.cs`: caries, fracture, wear, periapical, watch, other, filling, sealant, crown, veneer, rct, implant, abutment, pontic, extraction, missing, unerupted), `Surfaces` (canonical subset of `MODBLC`; incisal is stored as O, facial as B, palatal as L), `Status` (`existing | planned | completed`), an optional `Material` from a per-condition list and an optional `Detail` (the label of an "Other" finding). Check constraints `ck_chart_status` and `ck_chart_surfaces` back the server validation (`DentalChart.Validate`, mirrored in `features/chart/chartModel.ts`). The legacy `Finding` text is kept and still filled with a readable description.
- **Replay:** the chart on a date is `Replay(events of signed visits up to that visit, in signing order)`. `GET /api/visits/{id}` returns `chartEvents` (signed visits before this one; for a signed visit, those signed before it), and `GET /api/doctor/patients/{id}/chart` returns all events, the current teeth and **open work** (unfinished planned steps of earlier visits and accepted plan items with a tooth, mapped to a condition by procedure keywords). The web client replays the same events plus the draft to draw the chart, the "since" history of each tooth and the visit-to-visit comparison. C# and TypeScript replays are tested against one golden fixture.
- Signed entries stay immutable through the existing signed-child trigger; the `ChartModel` migration disables it only for the one deterministic classification `UPDATE` of legacy rows.

## 3D dental model (Phase 3b)
Client-only, lazy-loaded chunk (three.js 0.187, MIT); the server is not involved beyond the chart events it already returns.
- **`features/odontogram/anatomy.ts`** (pure, unit-tested): `toothSpec(tooth)` gives dimensions (crown width/depth/height, root length; permanent and primary tables), outline shape, occlusal relief and roots for any FDI number. `buildCrown` lofts the crown and labels every triangle with its chart surface (M, O, D, B, L, C); `buildRoots` / `buildCanals` loft the roots and canals; `implantProfile` gives the fixture. One canonical frame: +x mesial, +y occlusal (CEJ at y = 0), +z buccal.
- **`layout.ts`**: `arrange(dentition, eruption)` places teeth on superellipse arches by arc length; for mixed dentition each position is primary or permanent from age (eruption tables) or from what is charted; unerupted successors get a position inside the jaw. The placement chain is root group (position, arch rotation) → mirror group (scale ±1 per side and arch) → tilt group, so 26 cached geometries serve all 52 teeth.
- **`gingiva.ts`**: gums swept along each arch (scalloped margin, healed ridge over gaps), outward orientation verified by signed volume.
- **`scene3d.ts` (`DentalScene`)**: owns renderer, camera, controls and meshes; `setArrangement` rebuilds only when the layout or the set of gaps changes; `paint(state, selected, hover)` writes per-vertex colours from `ChartState` (the same replayed state the 2D chart draws), shells for crowns / abutments / pontics / implant crowns, bridge connectors, canals for RCT, a lesion at the apex, ghosts for absent teeth. Picking is a raycast whose triangle index maps straight to the surface label. It renders on demand (camera change, paint, resize); a turntable mode renders continuously for measurement. Stats go to data attributes on `.odo3d__canvas` (build ms, triangles, draw calls, first-frame and median render CPU ms, fps, GPU string).
- **`Odontogram3D.tsx`**: React shell (views, roots / numbers / turntable toggles, open-mouth slider, zoom, focus, full screen with an info panel, keyboard: arrows choose a tooth, Enter focuses, +/− zoom, Home resets). A click on a surface calls `onSelect(tooth, surface)`; `ChartStep` passes the surface to the entry editor, which pre-selects it once. WebGL failure or context loss falls back to the 2D chart with a message; the detection lives in the tiny `webgl.ts` so three.js is not pulled into the visit chunk.

## Periodontal chart (Phase 3c)
- **Storage:** `Visits.Perio` (jsonb, nullable; `Clinic.Domain/Periodontal.cs`): teeth with six sites each (DB, B, MB, DL, L, ML) of probing depth, recession (negative = margin coronal to the CEJ), bleeding, suppuration and plaque, plus mobility and furcation grades per entrance (upper molars B/MP/DP, lower molars B/L, upper first premolars M/D). Signed visits are immutable through the existing trigger, so a signed chart cannot change.
- **API:** the draft payload carries `perio` (null = unchanged; an empty chart clears it). `Perio.Validate` checks FDI numbers, duplicates, six sites, ranges (depth 0–15, recession −10–15, grades 0–3), furcation entrances per tooth and the note length; `Perio.Clean` drops empty teeth and sorts by chart order. `GET /api/visits/{id}` adds `previousPerio` (the latest chart signed before this visit); `GET /api/doctor/patients/{id}/perio` lists signed charts newest first with their summaries (same access rule as the record, audited as `PatientPerioViewed`). The timeline and SOAP note carry the factual summary line.
- **Web:** `features/perio/perioModel.ts` (summary mirroring C#, comparison, BPE guidance, absent teeth from the replayed dental chart, probing walk, key handling), `PerioChart.tsx` (grid + SVG graph + keypad + summary tiles; read-only and editable), `PerioSection.tsx` (Examination step), `PerioHistory.tsx` (record view: any chart compared with any other, figures over time).

## Cross-sections and patient education (Phase 3d)
Client-only; it reads the replayed chart (3a) and the perio chart of this visit or the last signed one (3c). Nothing new is stored.
- **`features/section/sectionGeometry.ts`** (pure, unit-tested): `computeSection(tooth, plane, state)` returns the section as 2D polygons in millimetres. Plane = orientation (`bl`: x = c, horizontal axis −z, buccal on the left; `md`: z = c, horizontal axis x, mesial on the right) and a position −1…1 across the cervical outline. It cuts the same parameters the 3D teeth use (`odontogram/anatomy.ts`): the superellipse crown outline in closed form, the lofted roots ring by ring; inner layers are inset outlines (enamel–dentin junction, pulp chamber, canals from the root midlines). Gum and pocket on each side come from `levelsAt(perio, angle)`: the nearest probing site for the drawing (drawn pocket = reading), interpolated between sites for the 3D gum surface. Conditions come from a `SectionState` and are clipped (Sutherland–Hodgman) to the tooth. Output: ordered layers (bone → lesion → socket/follicle → gum, pocket → ligament → crown/coping → enamel or prepared stump → dentin → pulp, core, root filling → conditions), labels, pocket measures, bounds, side names and the surfaces this plane shows.
- **`sectionModel.ts`**: `stateFromChart` (replayed conditions → `SectionState`), `defaultPlane` / `axisPlane` / `planeFor` (plane from the charted surfaces), `storiesFor` (each planned item → steps, each step a `SectionState` and plain text; surface-less duplicates of charted items dropped), `gumStory` (deepest reading, bleeding sites; no diagnosis) and `patientToothName`.
- **`ToothSection.tsx`**: the SVG diagram (shared colours in `sectionColors.ts`; labels placed per side, pocket readings, scale bar; `<title>` as name and `<desc>` listing labels and readings). **`cutawayScene.ts` / `Cutaway3D.tsx`** (lazy chunk with three.js): the tooth, gum and bone lofts clipped by a local clipping plane, the cut faces filled with the same polygons (`ShapeUtils.triangulateShape`, drawn just in front of the plane), an optional ghost of the removed half with the opposite plane; the model rebuilds only when the tooth or state changes, the caps on every plane move; render on demand; timings on data attributes.
- **`SectionPanel.tsx`** ("Inside tooth N" in the Dental chart step) and **`ExplainMode.tsx`** (full-screen modal dialog; focus trap, Escape, focus return, scroll lock; diagram or 3D per step).

## 3D scans (Phase 3e)
The clinic's own intra-oral or model scans (STL, PLY, OBJ) belong to the patient record.
- **Storage** (`Clinic.Domain/Scans.cs`, migration `PatientScans`):
  - `Scans` holds the metadata: kind, date taken, optional visit, note, file facts, size in mm, SHA-256, uploader, and the removal with its reason.
  - `ScanChunks` holds the content as `(ScanId, Index, Data bytea)` rows of 1 MiB.
  - `ScanChunks` is append-only (`fn_append_only`). `fn_protect_scan` refuses every update or delete of a scan except setting the removal fields once, with a reason. An undo or any other change raises `immutable:`.
  - Because the content is ordinary rows, `clinic-ops` backup, restore and row-count verification include scans unchanged.
- **Upload** (`POST /api/doctor/patients/{id}/scans`; DoctorOnly, clinical access, CSRF header):
  1. ASP.NET's form reader spools the multipart file to a temporary file, so it is never held whole in memory.
  2. `Scans.Inspect` parses it: binary and ASCII STL, ASCII and binary PLY in both byte orders, and OBJ. It checks exact sizes, index ranges, finite coordinates, at least 1 and at most 5 M triangles, and at most 100 MiB.
  3. Only then is the file copied into chunks in one transaction, with the hash and size.
  4. Validation errors are field-keyed problem details.
- **Download** (`GET /api/doctor/scans/{id}/file`): streams the chunks in order. It sends the exact `Content-Length` and `Cache-Control: no-store` (shared clinic computers), inline by default or as an attachment with `?download=1`. Removed scans answer 404. Both the list and the file are audited.
- **Viewer** (web, lazy chunk with three.js):
  - `scanWorker.ts` runs the three.js loaders. It welds STL/OBJ triangle soups into indexed meshes, computes normals and the orientation, and keeps the meshes. It answers `section`, `align`, `deviation` and `drop` requests by id, with results as transferables.
  - `scanGeometry.ts` is pure and unit-tested. It holds the parsing helpers, welding, plane–mesh section outlines, a uniform-grid nearest-point index sized from the surface area, the rigid fit (Horn) and trimmed ICP, signed point-to-surface deviation, and the orientation heuristic with its proper display rotation.
  - `scanScene.ts` (`ScanScene`) renders on demand:
    - Model groups carry orientation × centring, and the newer scan also carries the ICP matrix.
    - Clipping uses a world-space plane, and cut outlines are line segments drawn on top.
    - Side by side is one camera rendered twice into scissored halves.
    - Measurement markers and labels are DOM tags.
    - A turntable loop measures frame intervals.
    - Stats go to data attributes.
  - `ScanViewer.tsx` holds the page state (look, tool, cut, comparison, measurements). The cut's profile docks in a grid column beside the canvas, so the canvas resizes instead of being covered.
- **Record and timeline:** `ScanLibrary.tsx` is the record's "3D scans" view. It handles the upload with `XMLHttpRequest`, the only browser API with upload progress, with the same CSRF header and error mapping as the API client. `PatientTimeline` derives Imaging events from `Scans`: added (`scan-` id while openable, `scanx-` after removal) and removed (`scanr-`, with the reason).

## Imaging and the file vault (Phase 4a, viewer upgrade 4b, comparison 4c, portal sharing 4d)
- **Vault (`Clinic.Infrastructure/FileVault.cs`):** envelope encryption inside PostgreSQL. Each file gets a random 256-bit data key; content is written as 1 MiB AES-256-GCM chunks (`StoredFileChunks`), nonce = chunk index, associated data = file id + index + last-chunk flag, so a swapped, reordered, truncated or edited chunk fails authentication. The data key is wrapped (AES-GCM) by a master key named by id; keys come from configuration (`Storage__Keys__<id>`, `Storage__CurrentKey`), never the database. Both tables are append-only (triggers). Reading streams chunk by chunk and stops with `VaultIntegrityException` on the first bad chunk; the endpoint returns a 500 problem if nothing was sent yet, otherwise aborts the response. The backup tool needs no change (the vault is ordinary tables); a restore needs the master key.
- **Upload pipeline (`ImageEndpoints.cs`):** multipart → recognise by bytes (`Imaging.Inspect`) → strip metadata into a delete-on-close temp file → inspect the clean copy again → SHA-256 duplicate check → DICOM patient check (409 `patient-mismatch` until a reason is given) → check and strip the browser-made preview → one transaction: vault writes, `Images` row, audit. Corrections are stored as before/after JSON (`ImageCorrections`) under a version check.
- **Browser side:** `dicom.ts` parses Part 10 files and decodes pixels to modality values (Float32) or RGBA; `renderWindow` applies the DICOM linear window into an `ImageData` only when contrast or the negative changes; zoom, pan, rotation and mirroring are a CSS transform of the canvas (GPU-composited, no redraw). Previews are made in the browser (320 px JPEG) and checked by the server. Since 4b the pixels are drawn by `renderer.ts` (below); `renderWindow` remains the reference for the arithmetic.
- **Rendering (4b, `renderer.ts`):** one renderer per decoded image. WebGL2 uploads greyscale once as an `R32F` texture (the full 16-bit range stays exact) or colour as `RGBA8`. One fragment shader then applies, per pixel and at the image's own resolution: a 3 × 3 unsharp mask, the DICOM linear window, gamma and the negative. It reads exact texels with `texelFetch`, so no float-filtering extension is needed. The canvas keeps the size of the image and zoom, pan, rotation and mirror stay the CSS transform. The Canvas 2D fallback (`renderAdjusted`) runs the same arithmetic on the CPU. It is chosen when WebGL2 is missing, the image exceeds `MAX_TEXTURE_SIZE`, the context is lost (the canvas is remounted, because a canvas keeps its first context type) or `?renderer=canvas2d` is set. E2E 20 checks that the two produce the same levels (within 1). Draw time, including a GPU flush, is reported on the stage as `data-render-us`.
- **Measurements (4b):**
  - `viewTransform.ts` maps image pixels to stage pixels and back. It is the CSS transform written as math, and `cssTransform` builds the CSS string from the same function.
  - `AnnotationLayer.tsx` draws an SVG in screen pixels over the stage. Labels stay upright and one size, lines stay one width, and handles are draggable. A wide transparent stroke makes thin lines easy to select.
  - `annotations.ts` holds the model and geometry: scale resolution (drawn calibration, else file spacing, else pixels), length, angle, bone level as a projection onto the CEJ→apex axis, comparison and merge.
  - The server stores numbered versions in `ImageAnnotations` (append-only; a trigger requires the next number and refuses removed images; unique index on (ImageId, Number)). `ImageAnnotationEndpoints.cs` validates through `Annotations.Normalise`: typed model, unknown fields dropped, points within the image, mm/px computed on the server. A stale `baseVersion`, or losing a race on the unique index, returns 409 with `latestVersion`. The client then loads that version and puts the user's new items on top.
  - The image list carries `annotationVersion` and `measurements`. `PatientTimeline` adds "Measurements saved" events (`imagem-<image>.<n>`, or `imagemx-` after removal).
- **Comparison (4c), browser only, no new tables or endpoints:**
  - `compare.ts`: the similarity transform p = s · R(θ) · q + t that carries a point of the later film onto the earlier one; `alignFromLandmarks` (two point pairs, with refusals for points under 20 px apart or a scale change beyond 1.6 ×); the starting alignment from pixel spacing (else height) and the EXIF turn; `alignedCss`, the later canvas's CSS transform written from the same math; bilinear sampling; brightness matching by mean and spread.
  - `ImageCompare.tsx`: every view is drawn in the earlier film's frame. Side by side, overlay and swipe are two canvases (each its own 4b renderer) with CSS transforms, so moving or fading costs no redraw. The difference is one more renderer (`createDifferenceRenderer` in `renderer.ts`). It holds both films as `R32F` textures and one shader resamples the later film by the inverse transform, with a manual bilinear because float textures are not filterable without an extension. It takes 3 × 3 means, applies both windows and the brightness match, and mixes orange or blue into the grey earlier film above a threshold. `renderDifference` is the CPU twin. Mode and alignment are kept in the address (`mode`, `align`); `?renderer=canvas2d` forces the CPU.
  - `mount.ts`: places radiographs in a full-mouth mount by kind and teeth (Jaccard overlap with 14 periapical regions, bitewings by side, primary teeth through their successors), chooses a comparison candidate, and lists the images of a tooth. `ImageMount.tsx` and `ToothImages.tsx` render them; the chart step and the record's chart include `ToothImages`.
  - Shared with the viewer: `decode.ts` (download and decode with a phase) and `stage.ts` (EXIF orientation table, stage size hook), moved out of `ImageViewer.tsx`.
- **Sharing with the patient portal (4d):**
  - `ImageShares` table (`Clinic.Domain/ImageShares.cs`): one row per decision to share, never deleted. The trigger `clinic.fn_image_share_guard()` allows only the withdrawal (once, all three fields) and `FirstViewedAt` (once) to be filled in, and on insert checks that both images belong to the patient and are not removed and that the measurement version exists. Check constraints keep the withdrawal fields together and the "before" different from the image; a partial unique index `ux_image_share_active` on (ImageId, coalesce(CompareImageId)) WHERE WithdrawnAt IS NULL allows one active share per image or pair.
  - `ImageShareEndpoints.cs`: doctor side `GET /api/doctor/patients/{id}/image-shares`, `POST /api/doctor/images/{id}/shares` (DoctorOnly + clinical access; 409 when not shareable or on the unique index), `POST /api/doctor/image-shares/{id}/withdraw` (one conditional `ExecuteUpdate` in a transaction with the audit row, so two withdrawals cannot both succeed). Portal side (PatientOnly + a verified identity link): `GET /api/portal/images?patientId=`, `/api/portal/images/{shareId}/file|thumb?which=image|compare` and `/measurements`. A file is served only through an active share whose images are all still in the record; the portal DTO carries no file name, hash or uploader. The first opening of the shared image is a conditional update; listings and openings are audited (`PortalImagesViewed`, `PortalImageOpened`).
  - The image list carries `sharedWithPatient` (active shares that show the image) and `shareable`. `PatientTimeline` adds `imageshare-<image>.<share>` (`imagesharex-` once the image is removed), `imagesharew-` (withdrawn) and `imageshareo-` (opened) events.
  - Web: `ImageShare.tsx` (share dialog, the fixed-word-list wording check, the shares list and withdrawal), `portalImages.ts` (portal client, plain-language kind texts, tooth names), `pages/patient/PatientImages.tsx` (the list, in the main bundle) and `PortalImageViewer.tsx` (lazy chunk). The viewer reuses `decodeFile` (now typed on format and media type only) and the `useLayer` hook moved out of `ImageCompare.tsx` into `useLayer.ts`.
- **Shared transfer helpers (`lib/transfer.ts`):** upload with progress (XHR, CSRF header, problem body kept on the error) and download with progress and a length check; used by scans and images.
- **Navigation:** the root route renders React Router's `ScrollRestoration` keyed by path.

## Query warm-up (startup)
EF Core compiles each LINQ query shape the first time it runs. The visit page issues about fifteen distinct queries, and compiling them on the first request after a restart took several seconds (measured 3.6 s server time for the first `GET /api/visits/{id}`; the SQL itself was ~100 ms). `Services/QueryWarmup.cs` is a hosted service that runs those query shapes once with an empty id after migrations and before Kestrel accepts requests (~0.7 s at startup), so the first doctor no longer pays for it (first request 0.38 s). Disable with `Performance:WarmUpQueries=false`. This was the root cause of the intermittent "Opening visit…" E2E timeouts recorded since Phase 2a.

## Request time limits
Every API call from the web client has a time limit (30 s reads, 60 s writes; local-AI generation is exempt). A request that stalls anywhere between the browser and the API becomes a retryable error instead of an endless loading state.

## Request timing (monitoring)
`RequestTimingMiddleware` (outermost API middleware after security headers) times every `/api` request, adds a `Server-Timing: app;dur=…` header, and records the duration in the `RequestTimings` singleton by **route template** (for example `GET /api/visits/{id:guid}`), never the raw path or query. It keeps the last 200 samples per route (typical and 95th percentile), counts slow (≥1 s) and 5xx responses, keeps the latest 50 slow requests and logs them as warnings. `GET /api/ops/performance` (clinical lead) returns the snapshot. In memory per process; resets on restart.

## Unsaved-work protection (web)
Visit drafts autosave 1.5 s after a change; after a failure the retry interval becomes 10 s and a browser `online` event retries at once. While a draft has unsaved changes it is mirrored to `sessionStorage` under the doctor's id and the visit id (`features/visit/draftBackup.ts`), and removed when the server confirms the save, at signing and on explicit sign-out. On opening a visit a backup that differs from the server draft is offered back (Restore / Discard), with a warning if the server version moved on. Session storage is deliberate: nothing clinical outlives the tab on a shared workstation. Other editors use `LeaveGuard` (router blocker plus `beforeunload`) or a discard confirmation.

## Template privacy screen
Reusable templates are screened on create and edit (`Services/TemplatePrivacy.cs`): regexes for e-mail, chart codes, calendar dates, 8+ digit numbers and honorific + capitalised name, then one SQL query for any registered patient's full name contained in the text. Errors name the field and never include the matched text.

## Patient timeline (Phase 2)
`Services/PatientTimeline.cs` builds the timeline on request from the source tables (visits and their children, completions, medical-history versions, appointment events, follow-up contacts, identity changes, emergency-access grants, approved AI notes, 3D scans added and removed). There is no separate event table to keep in sync. Visibility mirrors the record: signed content from every doctor and only the viewer's own drafts. Events sharing a timestamp are ordered so a signed visit precedes what it contains. Capped at 1,000 events per response.

## Security model
- **Sessions:** HttpOnly SameSite=Strict cookie containing a session ID. Each request is validated against `Sessions` (revocable, expiring). The CSRF header is required on unsafe methods. No CORS.
- **Authorization:** named policies (DoctorOnly, ReceptionOnly, PatientOnly, Staff, StaffProvisioning). Resource checks live in the endpoint layer and are covered by tests:
  - *Clinical access*: a doctor sees a chart only with a care relationship (a visit, or an appointment checked in or later), a confirmed booking from 12 h ago to 7 days ahead, or an unexpired **emergency access** grant (reason required, 4 hours, audited, reviewed by the clinical lead).
  - *Amendments*: only the signing doctor or the clinical lead (the doctor holding `CanProvisionStaff`).
- **Accounts:** temporary passwords set `MustChangePassword`; a middleware blocks every API call except session, logout and change-password until it is changed. Deactivation, permission changes and resets revoke all sessions.
- **Secrets:** environment variables only. The production configuration ships with empty secrets, and the API refuses to start without the required ones.
- **Data protection keys:** stored in PostgreSQL, so cookies survive restarts and restores and work across instances.
- **Headers:** strict CSP (`script-src 'self'`), `nosniff`, `DENY` framing, `no-referrer`, HSTS outside Development, `no-store` on the API, no `Server` header.
- **Errors:** a central exception handler maps immutability violations to 409 and email-delivery failures to 503 (problem details, no stack traces).

## AI
- `IAssistantModel` hosts a local GGUF model in-process with LLamaSharp (CPU). Phase 5 turns this into a provider abstraction: local (CPU/GPU) plus an optional OpenAI-compatible endpoint, off by default.
- Every output is a draft. Approval, attribution and raw-output audit are stored, and nothing is written to the clinical record without the doctor.

## Frontend
- **Folders:** `pages/` (role areas), `features/` (booking, visit, odontogram, reception), `components/` (ui, domain, layout), `data/` (typed API client).
- **Server is the source of truth:** UI permissions only mirror the server.
- **Lazy-loaded heavy modules:** the 3D chart, the 3D cut-away, the scan viewer and the image viewer (three.js stays out of the visit and record chunks; WebGL detection lives in the tiny `webgl.ts`; scan parsing runs in a Web Worker), imaging later.
