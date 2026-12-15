# Phase 4 — Imaging centre: approaches and decision

Status: design note written before implementation (2026-12-14), under the owner's standing instruction to continue through Phase 10 (2026-12-12). Updated as work lands.

## Progress
| Slice | Scope | Status |
|---|---|---|
| 4a | Encrypted file vault; images and documents in the record (X-rays, photos, PDFs, DICOM) linked to visit and teeth; server checks per format; DICOM header reading with a wrong-patient check; photo location data removed; thumbnails; timeline; synthetic demo radiographs; a first viewer (contrast, zoom, pan, rotate, mirror, negative, scale bar, filmstrip) | Done (Phase 4a commit, see git log) |
| 4b | Viewer upgrade: WebGL2 rendering, gamma and sharpen; calibrated measurement; annotations saved in versions | Next |
| 4c | Comparison (side by side with linked zoom, overlay with opacity and swipe); full-mouth series mount; images of a tooth from the dental chart | Planned |
| 4d | Sharing chosen images with the patient portal, with a plain-language note; audited | Planned |

## What 4a delivered, and where it differs from the plan
- **Vault, checks, record, timeline:** as designed below. New 3D scans are stored in the vault too; older scans still stream from their plain chunks.
- **Viewer: Canvas 2D, not yet WebGL2.** 4a ships a Canvas 2D viewer: the DICOM linear window (or brightness/contrast for photos) is applied in JavaScript into an `ImageData` only when contrast or the negative changes; zoom, pan, rotation and mirroring are a CSS transform of the canvas, so they never redraw. Measured on the seeded 1025 × 775 radiographs and a 3000 × 1500 synthetic image (see `docs/perf/phase4a-imaging.json`), this is fast enough for these sizes. WebGL2 stays the plan for 4b, where gamma, sharpen and very large panoramic or cephalometric images need it.
- **DICOM coverage in the browser:** explicit and implicit VR little endian, explicit big endian, nested sequences, 8/16/32-bit native pixels (signed or unsigned, stored-bit masking, rescale), MONOCHROME1/2, RGB (interleaved and planar), YBR_FULL and YBR_FULL_422, RLE lossless, JPEG baseline (the browser's decoder). JPEG lossless, JPEG-LS and JPEG 2000 files are stored and downloadable, and the viewer says plainly that it cannot show them. Multi-frame files show the first frame.
- **Demonstration radiographs are synthetic and stylised.** They are generated from the procedural tooth model (`apps/web/scripts/demo-radiographs.ts`), not from any person, and are labelled as such in the record. They look like radiographs but are not clinically realistic.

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
