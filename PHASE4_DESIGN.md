# Phase 4 — Imaging centre: approaches and decision

Status: design note written before implementation (2026-12-14), under the owner's standing instruction to continue through Phase 10 (2026-12-12). Updated as work lands.

## Progress
| Slice | Scope | Status |
|---|---|---|
| 4a | Encrypted file vault; images and documents in the record (X-rays, photos, PDFs, DICOM) linked to visit and teeth; server checks per format; DICOM header reading with a wrong-patient check; photo location data removed; thumbnails; timeline; synthetic demo radiographs; a first viewer (contrast, zoom, pan, rotate, mirror, negative, scale bar, filmstrip) | Done `d74df63` |
| 4b | Viewer upgrade: WebGL2 rendering, gamma and sharpen; calibrated measurement (length, angle, bone level); annotations saved in versions | Done (Phase 4b commit, see git log) |
| 4c | Comparison (side by side with linked zoom, overlay with opacity and swipe); full-mouth series mount; images of a tooth from the dental chart | Planned |
| 4d | Sharing chosen images with the patient portal, with a plain-language note; audited | Planned |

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
