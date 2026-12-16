# Phase 4 — Imaging centre: approaches and decision

Status: design note written before implementation (2026-12-14), under the owner's standing instruction to continue through Phase 10 (2026-12-12). Updated as work lands.

## Progress
| Slice | Scope | Status |
|---|---|---|
| 4a | Encrypted file vault; images and documents in the record (X-rays, photos, PDFs, DICOM) linked to visit and teeth; server checks per format; DICOM header reading with a wrong-patient check; photo location data removed; thumbnails; timeline; synthetic demo radiographs; a first viewer (contrast, zoom, pan, rotate, mirror, negative, scale bar, filmstrip) | Done `d74df63` |
| 4b | Viewer upgrade: WebGL2 rendering, gamma and sharpen; calibrated measurement (length, angle, bone level); annotations saved in versions | Done (`791a2df`) |
| 4c | Comparison (side by side with linked zoom, overlay with opacity and swipe, difference); lining up by two landmarks; full-mouth series mount; images of a tooth from the dental chart | Done `673a7c1` |
| 4d | Sharing chosen images with the patient portal, with a plain-language note; audited | Done (Phase 4d commit, see git log) |

## What 4a delivered, and where it differs from the plan
- **Vault, checks, record, timeline:** as designed below. New 3D scans are stored in the vault too; older scans still stream from their plain chunks.
- **Viewer: Canvas 2D, not yet WebGL2.** 4a ships a Canvas 2D viewer: the DICOM linear window (or brightness/contrast for photos) is applied in JavaScript into an `ImageData` only when contrast or the negative changes; zoom, pan, rotation and mirroring are a CSS transform of the canvas, so they never redraw. Measured on the seeded 1025 × 775 radiographs and a 3000 × 1500 synthetic image (see `docs/perf/phase4a-imaging.json`), this is fast enough for these sizes. WebGL2 stays the plan for 4b, where gamma, sharpen and very large panoramic or cephalometric images need it.
- **DICOM coverage in the browser:** explicit and implicit VR little endian, explicit big endian, nested sequences, 8/16/32-bit native pixels (signed or unsigned, stored-bit masking, rescale), MONOCHROME1/2, RGB (interleaved and planar), YBR_FULL and YBR_FULL_422, RLE lossless, JPEG baseline (the browser's decoder). JPEG lossless, JPEG-LS and JPEG 2000 files are stored and downloadable, and the viewer says plainly that it cannot show them. Multi-frame files show the first frame.
- **Demonstration radiographs are synthetic and stylised.** They are generated from the procedural tooth model (`apps/web/scripts/demo-radiographs.ts`), not from any person, and are labelled as such in the record. They look like radiographs but are not clinically realistic.

## What 4b delivered (2026-12-15)
- **WebGL2 rendering, as designed.**
  - One shader pass applies the unsharp mask, window, gamma and negative at the image's resolution; zoom and rotation stay CSS.
  - Measured on the laptop's integrated Intel UHD GPU in two runs (`docs/perf/phase4b-viewer.json`; the second under heavy load). On a 3000 × 1500 image the contrast redraw median was 3.7–5.2 ms with WebGL2, against 67–189 ms on Canvas 2D. With sharpening and gamma it was 7.1–8.3 ms, against 339–960 ms.
  - The Canvas 2D fallback is correct (E2E 20 compares the two pixel by pixel within one level) but slow with sharpening. It is a fallback only.
- **Measurement:**
  - Tools: calibration, length, angle, bone level, arrow note and note. Points can be dragged; a press-drag-release draws a two-point shape in one gesture.
  - Escape cancels and Delete removes the selected item. The panel lists every value with its meaning and the scale source.
- **Versions:**
  - `ImageAnnotations` is append-only. A trigger enforces consecutive numbers and refuses removed images, and a unique index decides races.
  - A crossing save is refused (409 with the newest number). The client then shows the colleague's version with the user's new items on top; edits to existing items are not carried over, and it says so.
  - Earlier versions open read-only and can be restored as a new version. Saves appear in the timeline and the library shows a count.
- **Deviation:** measurement points are placed with a pointer (mouse, pen or touch). Keyboard placement is in the backlog; keyboard users can review, remove and save from the list.

## 4b design: rendering, measurement and annotations (2026-12-15)

### Where the GPU draws
1. **Shader draws the whole stage (zoom, pan and rotation in the shader).**
   - One canvas the size of the stage, and filtering at any zoom.
   - But all the verified 4a interaction (CSS transform, pinch, keyboard, scale bar) would be rewritten.
   - The 32-bit float texture would need the optional `OES_texture_float_linear` extension to filter.
2. **Shader draws at the image's own resolution; zoom, pan and rotation stay a CSS transform.** **Chosen.**
   - Each canvas pixel is one image pixel, so the shader reads exact texels (`texelFetch`), with no filtering and no extension needed.
   - The sharpen kernel works in image pixels, where it belongs clinically: the result does not change with zoom.
   - The interaction code is unchanged.
   - Canvas 2D stays the fallback (no WebGL2, or an image larger than the GPU's texture limit) and runs the same arithmetic on the CPU.

### Where annotations live
1. SVG inside the transformed element: it stays aligned for free, but labels would turn and mirror with the image.
2. A canvas overlay: no DOM, so no hit testing, focus or accessible names.
3. **SVG over the stage in screen pixels, with points mapped through the same transform as the canvas.** **Chosen.**
   - Labels stay upright and the same size, and lines stay one width at any zoom.
   - The mapping (`viewTransform.ts`) is a pure function that is tested against the CSS transform.

### Measurement safety
- **Lengths are in millimetres only when the image is calibrated.** Otherwise they show in pixels, labelled as not calibrated.
- **Calibration source, in order:**
  1. A line the dentist draws over an object of known size (an implant, a file, a ruler).
  2. The pixel spacing in the DICOM file.
  3. None.
- A drawn calibration takes precedence because detector spacing ignores magnification (roughly 1.05–1.3 depending on the projection). The viewer says which source is in use.
- **Bone level tool (new):** three points (cemento-enamel junction, bone crest, apex) give radiographic bone loss as a percentage of root length, and which third of the root it reaches.
  - A ratio needs no calibration, so it works on magnified or uncalibrated images.
  - It is a measurement shown to the dentist, never a stage or a diagnosis.
- Measurements are data over the image and never burned into the pixels.

### Versions
- `ImageAnnotations` is append-only, one row per saved set, numbered 1, 2, 3 per image (unique index).
- A save names the version it was based on. If someone saved in between, the save is refused with the latest version number, so two dentists cannot silently overwrite each other.
- Earlier versions can be opened read-only.
- The server re-serialises a typed model (unknown fields dropped), checks that points lie on the image, and limits counts and text length.

## What 4c delivered (2026-12-16)
- **Comparison page** (`/doctor/patients/:id/images/compare?before=…&after=…`): side by side with one shared zoom, pan and rotation, overlay with an opacity slider, swipe with a divider (drag or arrow keys), and the difference of two radiographs. Each film keeps its own contrast. The pair is always shown earlier → later whatever the order in the link. Mode and alignment live in the address, so a comparison can be reopened as it was.
- **Lining up by two landmarks, as designed.** Four clicks (earlier, later, earlier, later) give scale, rotation and shift exactly. Points closer than 20 px and scale changes beyond 1.6 × are refused with a reason. The result is stated in words ("scale 1.03 × · turned −2.2° · moved 1.0 mm") and can be undone.
  - Measured on the synthetic pair, whose true geometry is known by construction (−2.2°, 1.03 ×, (−0.9, +0.5) mm): two landmarks recovered it with every film corner within 0.01 px (`docs/perf/phase4c-compare.json`). E2E 21 checks it within 2 px.
- **Difference:** one WebGL2 pass resamples the later film into the earlier film's pixels (bilinear), takes a 3 × 3 mean of both, matches brightness and colours changes above a threshold: orange (#F28C29) for lighter in the later film, blue (#2E7DE0) for darker, over the earlier film in grey (the pair stays apart for colour-blind readers: ΔE 29.0 protan, 29.7 tritan, 35.5 normal vision in OKLab, checked with a palette validator; a legend names both); the earlier film is dimmed where the later one does not reach. The Canvas 2D fallback does the same arithmetic (E2E 21 compares them pixel by pixel: mean difference under 1.5 levels).
  - Measured: the redraw median was 3.3 ms with WebGL2 against 420 ms on Canvas 2D for a 1025 × 775 pair. On the seeded pair the coloured share fell from 30.3 % before lining up to 2.7 % after, leaving the synthetic caries on 46 and 47.
- **Deviation: brightness by matching mean and spread, not a least-squares fit.** A regression of one film on the other shrinks its gain towards zero whenever the films are not yet lined up (gain 0.51 on the unaligned pair), which would hide real change. Matching the mean and standard deviation over the shared area does not depend on alignment. The gain is bounded to 0.5–2, and the correction can be switched off.
- **Full-mouth mount, as designed.** 16 regions (7 upper periapical, right and left bitewings with up to two films each, 7 lower periapical) and a panoramic band, derived from each film's kind and teeth. Primary teeth are placed by their successors. Views: "Newest of each region" or one series by date. Each slot links to its film and, when it holds earlier films, to the comparison. Films without teeth are listed under the board.
- **Images of a tooth** in the visit's chart step (opening in a new tab) and in the record's dental chart: the radiographs and photos of the selected tooth, newest first, with "Compare the newest two X-rays" and any panoramic. The viewer and each library tile have a Compare link to the best candidate (same kind, most teeth in common, the nearest earlier film).
- **Seed:** two more synthetic bitewings for Maya Hassan (left side; an earlier right bitewing "from the previous dentist", generated from the same scene, turned, scaled and moved), so the comparison and the mount can be demonstrated. No new tables or endpoints.
- **Touch:** two-finger pinch zooms both films (E2E 21 drives it through the browser's touch input on a phone viewport).

## What 4d delivered (2026-12-16)
- **Share records, as designed.** `ImageShares` (migration `ImageShares`) holds the image, an optional "before" image, an optional measurement version, the note, who and when, and later the withdrawal and the first opening. The trigger `fn_image_share_guard` refuses deletes, any change except filling the withdrawal (all three fields together, once) and the first opening (once), and inserts whose images belong to another patient, are removed, or whose measurement version does not exist. A partial unique index allows one active share per image, or per pair (an image shown alone and the same image with a "before" are two different shares).
- **Two races found while writing the tests and closed.** Two withdrawals, or two first openings, at the same moment both passed the read and the second then hit the trigger as a 500. Both are now one conditional update (`WHERE WithdrawnAt IS NULL`, `WHERE FirstViewedAt IS NULL`); the loser of a withdrawal gets 409. Tested with four requests at once.
- **Dentist side.** A "Share" action in the viewer's toolbar and in a "Shared with the patient" section of the Details panel; "Share this comparison with the patient" on the comparison page, with the earlier film preselected as "before". The dialog takes the note (10–600 characters), an optional "before" (only another X-ray for an X-ray, another photo for a photo) and, when saved measurements exist, "Include the saved measurements (version N)". Each share shows its state: "In the portal · not opened yet", "Opened Dec 16, 2026", "Withdrawn" (with who, when and the reason) or "Not shown (image removed)". Withdrawing asks for a reason. Library tiles show "Shared with patient". The record's timeline shows the sharing (with a link to the image), the opening and the withdrawal.
- **Wording check, labelled "a fixed word list, not AI".** About 30 dental terms (caries, radiolucency, periapical, restoration, mesial, distal, BW/PA/OPG and others) with everyday wording; each suggestion has a "Use" button that replaces the word, and sentences over 28 words are flagged. It never changes the note on its own.
- **Patient side.** "My images" in the portal menu: one card per active share with its preview (two for a pair, labelled Before and Now), a plain title ("Close-up X-ray of your lower left first molar" for one tooth), what that kind of image is in everyday words, the teeth by name or by side of the mouth, the dentist's note and name, and "New" until it is opened. The viewer draws the files in the browser with the same decoder and renderer as the clinic (shared `useLayer` hook): drag and wheel or pinch to zoom, keys, brightness and contrast, the dentist's measurements on or off (read-only), and for a pair a divider or side by side. A box at the side says questions belong at the next visit, with "Book a visit". No download button in the portal view.
- **Measured** (`docs/perf/phase4d-share.json`, Edge, synthetic data): the portal list from page load in 171 ms median; the before-and-now viewer with both 1025 × 775 DICOM films downloaded, decoded and drawn in 939 ms median (p95 1.43 s); `GET /api/portal/images` 8 ms median; Share to confirmation 154 ms.
- **Deviation: the opening is shown as "Opened <date>"** rather than "Seen on …", and a removed image hides its share instead of withdrawing it (the share keeps no withdrawal reason it was not given; the dentist's list says "Not shown (image removed)" and the timeline entry stays without a link).

## 4d design: sharing chosen images with the patient (2026-12-16)

### What is shared, and how it is recorded
1. **A flag on the image** ("shared with patient", like prescriptions). Simple, but it cannot say who shared what, when, with which explanation, or that it was later withdrawn, and the note would be overwritten.
2. **A share record per decision.** **Chosen.** `ImageShares` holds the image, an optional second image to show it against (before/after), an optional saved measurement version frozen at sharing, the dentist's plain-language note, who and when, and later a withdrawal (who, when, why) and the time the patient first opened it. Rows are never deleted. A trigger lets only the withdrawal (once) and the first-opened time (once) be filled in. Sharing again after a withdrawal is a new row. One active share per image (or pair) at a time.
3. **Copying the file into a portal area.** Rejected: two copies to protect, and a removed or corrected image would stay out of date.

### Rules
- Only a doctor with access to the patient shares. Radiographs and photos that the browser can draw; documents and files it cannot show are not offered.
- The note is required (10–600 characters). It is written for the patient, and the screen helps: a rule-based plain-language check (labelled as such, not AI) flags common dental terms with everyday words and long sentences. It never rewrites the note.
- Measurements are shared only if the dentist ticks them, and then as the version saved at that moment: later edits do not change what the patient sees.
- Withdrawing needs a reason (5–300 characters) and removes the image from the portal at once. An image removed from the record disappears from the portal too.
- The patient (or a linked parent or carer account) sees only active shares, reads files through share-specific URLs, and every listing and opening is audited. The first opening is shown to the dentist ("Seen on …").
- The DICOM file is the patient's own record and is served unchanged; the portal draws it in the browser like the clinic viewer (no download button is offered in the portal view; the file is the patient's to request formally).

### Patient view
- A portal page "X-rays and photos": each shared item with its picture, what the image is in plain words ("A bitewing X-ray shows the back teeth from the side, to check between them"), the date, the dentist and their note.
- Opening one: the image with zoom, move and brightness; the dentist's measurements on or off; a before/after divider when a second image was shared with it. A line under it says this is for information shared by their dentist, and questions belong at the next visit (with a link to book).

### Timeline and record
- The record's timeline gains "Image shared with the patient", "Share withdrawn" and "Opened by the patient", derived from the share rows.
- The viewer lists the image's shares with their state; library tiles show "Shared".

## 4c design: comparison, full-mouth mount, tooth → images (2026-12-15)

### Lining two films up
Two radiographs of the same teeth taken on different days never sit in the same place: the sensor is rotated, shifted and a little closer or further. Overlaying them without correcting that shows differences everywhere.
1. **No alignment, same pixel grid.** Works only for films taken with the same holder and device. Misleading otherwise. Rejected as the only option.
2. **Dragging the second film by hand** (move, turn, scale). Slow and imprecise with three degrees of freedom plus scale.
3. **Automatic registration** (intensity-based search, as subtraction-radiography software does). Best when it works. It can lock onto the wrong teeth when the films overlap only partly, and it needs a confidence measure to be safe. Backlog.
4. **Two landmarks.** The dentist clicks the same two points on each film (a cusp tip, a crown margin, an apex). Two point pairs define scale, rotation and shift exactly. It is explainable, takes four clicks and cannot silently go wrong: the result is shown with its scale, angle and shift, and implausible results are refused. **Chosen.** Until aligned, the films are matched by their pixel spacing (or by height) and centred, and the screen says so.

### Showing the difference
- **Side by side** with one shared zoom, pan and rotation: after alignment the same anatomy sits at the same place in both panes. Each film keeps its own contrast. Saved measurements of each film can be shown (read-only).
- **Overlay** with an opacity slider and **swipe** with a draggable divider: CSS layers over the earlier film, so they cost nothing to redraw.
- **Difference** (as in digital subtraction radiography): the later film is resampled into the earlier film's pixels on the GPU, brightness is matched by a least-squares fit over the shared area (exposure differs between days), and only changes above a chosen size are coloured. Colours are a colour-blind-safe pair: orange "lighter in the later film", blue "darker in the later film", over the earlier film in grey. The words describe pixels, not disease: the dentist interprets them. Greyscale radiographs only; Canvas 2D does the same arithmetic as the fallback.

### Full-mouth mount
1. **A mount the doctor arranges and saves** (a new table of slot assignments). Flexible, but it duplicates what the record already knows and goes stale when an image is corrected.
2. **A mount derived from each image's kind and teeth.** **Chosen.** An 18-film template (7 upper periapicals, 4 bitewings, 7 lower periapicals) in the usual labial mounting (patient's right on the viewer's left) and a panoramic band. Each intra-oral radiograph goes to the slot whose teeth it overlaps most (Jaccard). Changing an image's teeth or kind (already versioned and audited) moves it. Two views: "Newest of each region" (each slot shows its date, older films of the slot are counted and one click compares them) and one series by date. Radiographs without teeth are listed with a link to add them.

### Images of a tooth
- The visit's chart step and the record's chart show the radiographs and photos that include the selected tooth (and any panoramic), newest first. They open in a new tab, so the visit stays open, with "Compare the newest two" when there are two radiographs.
- The viewer has "Compare with…": the newest other image of the same kind and teeth.
- No new data or endpoints: everything comes from the image list, which is already audited per file opened.

## Goal
Every image of a patient is stored safely in one place, found quickly by visit, tooth and type, viewed with the tools a dentist uses every day, and compared over time. It is never altered, and is shared with the patient only by choice.

## Research summary (public documentation; no code, text or assets reused)
- **Practice imaging modules.** Dentrix, Dentally, Curve and Planmeca Romexis offer the same core:
  - full-mouth series (FMX) mount templates;
  - brightness / contrast / gamma, invert and sharpen filters;
  - calibrated measurements and annotations;
  - two images compared side by side;
  - tagging by tooth;
  - sharing with the patient or a referral.
  Romexis and similar products add CBCT, which needs a separate volume viewer.
- **Open source.** OHIF and Cornerstone3D (MIT) are full DICOM viewers. They are heavy for single 2D images and need a DICOMweb server (Orthanc) for studies. `dicom-parser` (MIT) parses Part 10 files. The DICOM standard itself is free to implement.
- **Common errors the literature and incident reports mention.**
  - Images filed under the wrong patient. DICOM files carry the patient's name and birth date, so this is checkable.
  - Phone photos carrying GPS location in their EXIF data.
  - Measurements on uncalibrated images.

## Approaches considered

### Storage
1. **Plain chunk table per feature (as 3e scans).** Simple, covered by the encrypted backup. But files are plaintext in the live database, so anyone with database access or a stray `pg_dump` sees every radiograph and photo.
2. **Filesystem or object storage with encryption.** Needs a second backup path, orphan handling and a storage service. Rejected (same reasons as in 3e).
3. **One encrypted vault in PostgreSQL (envelope encryption).** **Chosen.**
   - Every stored file gets its own random 256-bit data key.
   - Content is split into 1 MiB chunks, each encrypted with AES-256-GCM. The nonce is the chunk index and the associated data binds the file id, chunk index and last-chunk flag, so chunks cannot be swapped, reordered or truncated without detection.
   - The data key is wrapped with a master key that is **not** in the database. It comes from configuration or the environment, with a key id so keys can be rotated. Production refuses to start without one.
   - The existing backup, restore and row-count verification cover the vault with no extra code. A restore needs the master key as well as the backup passphrase.
   - New 3D scans move into the vault too. Earlier scans stay readable from their plaintext chunks.

### Viewing pixels
1. **Canvas 2D with a lookup table per change.** Simple, but 16-bit DICOM window / level means remapping millions of pixels in JavaScript on every mouse move, and filters such as sharpen are slow.
2. **Cornerstone3D.** Complete, but a large dependency built around DICOMweb studies, with a look we would have to fight.
3. **Own WebGL2 viewer.** **Chosen.**
   - Pixels go to the GPU once: 8-bit RGBA for photos, a float texture for 16-bit greyscale.
   - A fragment shader applies window / level or brightness / contrast, gamma, invert and an unsharp mask in one pass, and the zoom / pan / rotate / flip matrix.
   - Annotations and measurements are an SVG layer in image coordinates under the same matrix, so they stay sharp at any zoom and are stored as data, never burned into the image.
   - Canvas 2D is the fallback without WebGL2.

### DICOM decoding
1. **Server converts everything to PNG.** One format for the browser, but it loses the 16-bit range (window / level is the point of DICOM) and needs image libraries on the server. Rejected.
2. **Client decodes the Part 10 file.** **Chosen**, with two small parsers of our own:
   - TypeScript in the browser, for header and pixels.
   - C# on the server, for header only.
   - Coverage: explicit and implicit VR little endian, sequences of defined and undefined length, native pixel data (8 / 16-bit, signed or unsigned, MONOCHROME1 / 2, RGB), RLE, and JPEG baseline (decoded by the browser).
   - JPEG lossless, JPEG-LS, JPEG 2000 and multi-frame CBCT are reported honestly as not supported yet, and the file can still be stored and downloaded. A codec in WebAssembly is in the backlog.

### Safety checks at upload
- **Wrong patient.** The server compares the DICOM patient name (order and case insensitive, `^` separators) and birth date with the record. A mismatch is refused unless the doctor confirms with a reason, which is audited. The upload dialog shows the same comparison before sending.
- **Location data.** JPEG EXIF (APP1) and other application segments are removed without re-encoding. The orientation is kept as a field, so photos still display upright. The record notes that location data was removed.
- **Format by content, not by name.** JPEG, PNG, WebP, PDF and DICOM are recognised by their bytes. Dimensions are read from the headers. A thumbnail drawn by the browser is accepted only if it is a small JPEG or WebP.

### What is not built here
- CBCT volume viewing (multi-frame or series): backlog, with the 3e WebGL work as a base.
- Capture from sensors (vendor SDKs, TWAIN): External.
- Radiograph AI: Research (Phase 5 rules apply: labelled, never a diagnosis).

## Decisions (data model)
- **`StoredFiles` and `StoredFileChunks`** hold the vault.
  - `StoredFiles` holds the id, key id, wrapped data key, plaintext length, chunk count, SHA-256 of the plaintext and created-at. Both tables are append-only.
- **`PatientImages`** is one row per image or document.
  - Fields: patient, optional visit, kind, teeth (FDI list), date taken, note, file name, format, width and height, the DICOM summary (modality, pixel spacing, bits, photometric, transfer syntax, frames) and the vault file id.
  - Also: thumbnail file id, whether location data was removed, orientation, the wrong-patient confirmation reason, uploader, and the removal with its reason.
  - Content and identity never change. Kind, teeth, date, visit and note can be corrected. Each correction is audited with the old and new values, under `xmin` concurrency.
- **`ImageAnnotations`** holds annotation sets as numbered versions, append-only.
  - The latest version is shown, earlier ones stay viewable, and each version records the author and time.
  - Calibration (mm per pixel set from a known length) is part of the annotation set, not the image.
- **Timeline:** a new event type is not needed. Imaging (3e) gains "Image added / removed".
- **Access:** the Doctor role and the clinical-access policy, like scans. The portal sees only images explicitly shared (4d).
