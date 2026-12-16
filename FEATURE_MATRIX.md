# Dental Clinic — International Feature Matrix

This matrix compares Dental Clinic with the capabilities of established dental platforms and states where each feature stands in this codebase.
The baseline is commit `e98a202` (see `CURRENT_SYSTEM_AUDIT.md`); Phase 1 (foundation repair) rows were updated on 2026-12-11. Rows are updated as phases land, and `IMPLEMENTATION_STATUS.md` is the live tracker.

## How to read it
**Status** of the feature in *this* project:

| Status | Meaning |
|---|---|
| **Implemented** | Works end to end in UI, API and database, with automated tests |
| **Partial** | Works, with a stated gap |
| **Missing** | No code yet |
| **External** | Can be built here, but real use depends on something outside the code: credentials, licensed assets, hardware or a paid service |
| **Research** | Needs validated models, datasets or clinical validation. Built, if at all, only as a clearly labelled research module |

- **Seen in** lists the products where the capability is documented. Evidence links are in *Sources*.
- Products marked † are described from listing sites or general product knowledge rather than vendor documentation opened in this review.
- Product names are used only for comparison. No proprietary code, text or assets were copied.

## Benchmarked products (what each is known for)

| Product | Type | Strength relevant to us |
|---|---|---|
| Dentrix / Dentrix Ascend | Practice management (desktop and cloud) | Treatment cases with recommended and alternate plans, case acceptance tracking, perio chart |
| Open Dental | Open-source practice management | Perio chart with keyboard entry and exam history (up to 6 exams compared), broad administration |
| CareStack | Cloud practice management | Voice perio, AI voice clinical notes with templates, perio comparison and trends, treatment planning |
| Curve Dental | Cloud practice management | Browser-only, native cloud imaging, voice-activated charting and notes |
| Dentally | Cloud practice management (UK/AU) | Patient portal: online forms, signing, check-in, recall booking links |
| iDentalSoft† | Cloud practice management | Scheduling, charting, billing, claims, multi-practice |
| Dental4Windows† | On-premise practice management (AU) | Insurance billing, reporting, e-prescribing |
| Dentolize† | Practice management (Egypt-based vendor) | Insurance companies, suppliers, lab orders, inventory |
| 3Shape (TRIOS / Unite) | Intraoral scanning and CAD | STL, PLY and DCM scan export; Smile Design; patient-specific motion |
| Pearl (Second Opinion) | Radiograph AI | FDA 510(k)-cleared detection on 2D intraoral and panoramic images and CBCT |
| Overjet | Radiograph AI | FDA-cleared bone-level measurement and caries outlining; CBCT Assist; natural-voice perio |
| OHIF Viewer | Open-source DICOM viewer (MIT) | Zero-footprint web viewer on Cornerstone3D; DICOMweb; Orthanc plugin (GPL) |
| CAESY Cloud† / Consult-PRO† | Chair-side patient-education libraries | Narrated procedure animations and cross-section illustrations (generic anatomy, not the patient's chart) |

---

## 1. Foundation, security and administration

| Feature | Seen in | Status | Phase |
|---|---|---|---|
| Role-based access (Doctor, Reception, Patient) | All | Implemented | — |
| Configurable permissions, Manager role | Dentrix, Open Dental, CareStack | Missing | 8 |
| Staff account lifecycle (edit, deactivate, reset) | All | Implemented (Phase 1: edit, deactivate/reactivate with session revocation, admin reset, last-lead guard) | 1 |
| Password change and recovery | All | Implemented (forced change on temporary passwords, self-service change, emailed-code recovery) | 1 |
| MFA (TOTP) for staff | CareStack, Curve, Dentally | Missing | 10 |
| Audit trail | All | Implemented: append-only (DB trigger), clinical-lead viewer with action/date filters and paging; actor filter is API-only | 1 |
| Clinical access policy with emergency ("break-glass") access | Hospital EHRs; not a standard dental PMS feature | Implemented (care relationship or booking within 7 days; 4-hour reasoned emergency access reviewed by the clinical lead) | 1 |
| Signed-record immutability enforced in the database | Regulatory expectation | Implemented (PostgreSQL triggers on signed visits, their children and append-only tables) | 1 |
| Production email delivery | All | Implemented (any SMTP relay via MailKit; honest 503 when not configured). Real delivery is **External** (needs relay credentials) | 1 |
| Backups with verified restore | All (cloud products manage this) | Implemented (`clinic-ops`: AES-256-GCM encrypted snapshot backup, restore into a new DB with row-count verification). Scheduling is left to the host | 1 |
| Docker / HTTPS deployment | n/a | Partial: Dockerfile + staging compose with Caddy TLS written; Release publish and API-served SPA verified; images **not built here** (Docker not installed) | 1, 10 |
| Multi-branch | Dentrix Enterprise, CareStack, iDentalSoft† | Missing | 8 |
| English and Arabic with RTL | Dentolize† (regional) | Missing | 9 |

## 2. Patient records and clinical workflow

| Feature | Seen in | Status | Phase |
|---|---|---|---|
| Patient registration and duplicate review | All | Implemented | — |
| Safe concurrent chart-number generation | All | Implemented (PostgreSQL sequence; concurrent-registration test) | 1 |
| Identity corrections with history | All | Implemented (name/DOB with mandatory reason and history) | 1 |
| Medical history with allergy Known/None/Unknown, versioned | All | Implemented | — |
| Current medications list | All | Implemented (name, dose, frequency in the versioned medical history; catalogue suggestions; free text allowed) | 2 |
| Medical risk alerts (anticoagulants, pregnancy, bisphosphonates, etc.) | Dentrix, CareStack | Implemented (rule-based, labelled "not AI"): allergy-group conflicts, unknown allergies, bleeding, antiresorptive/MRONJ, radiotherapy, healing, cardiac, pregnancy, NSAID-asthma; high alerts need a reason at signing, frozen with the visit and audited. Catalogue needs dentist review; no licensed drug-interaction data | 2 |
| Unified patient timeline | CareStack, Dentally | Implemented: one newest-first timeline built from the record itself (signed visits and their plan, prescriptions, referrals, safety overrides, amendments, approved AI notes; medical-history versions with what changed; appointment events; identity corrections; emergency access), filter by type, word search, paging; same access rules as the record, audited | 2 |
| Structured examination (extra-oral, intra-oral, soft tissue) | Open Dental, Dentrix | Implemented: vital signs, extra-oral (symmetry, TMJ, lymph nodes, opening), 7 soft-tissue sites (abnormal needs a description), oral hygiene, BPE per sextant; server-validated, frozen with the signed visit; blank = "not examined", never "normal"; rule-based blood-pressure prompt (≥180/110 high, ≥160/100 caution; thresholds need dentist review) | 2 |
| Diagnosis-first workflow, SOAP notes | CareStack | Implemented: guided diagnosis plus a SOAP view of the same structured entries in review and in signed visits (nothing generated) | 2 |
| Configurable terminology and note templates | CareStack, Dentrix | Implemented: terminology (9 lists managed by the clinical lead in the database, with safety flags, drug groups and invasive procedures; audited, optimistic concurrency). Visit templates implemented (personal and clinic-wide, merge-never-overwrite with a preview, save-from-visit, builder, archive/restore, usage ranking, audited); every template text field is screened on the server for patient-specific content (phone/ID numbers, e-mail, chart codes, dates, "Mr./Mrs. Name", registered patient names) | 2, review |
| Multi-visit treatment plans: phases, priorities, alternatives | Dentrix, CareStack | Implemented: patient-level plans with up to 3 alternatives, each with items in 4 phases (urgent care, disease control, definitive treatment, maintenance) and 4 priorities; side-by-side comparison with estimated visits, teeth, invasive-procedure flag and rule-based safety checks per option. Presenting freezes the content (also in the database); changes after a decision are made by revising, which supersedes the plan and carries over only unfinished work. No fees yet (Phase 8) | 2 |
| Case acceptance and digital informed consent | Dentrix, Dentally (online signing) | Implemented (chair-side): acceptance of one option or informed refusal, signed on screen by the patient, parent, guardian or representative after confirming benefits/risks, alternatives incl. no treatment, and questions; the exact consent text, a snapshot of the plan and the signature are stored append-only with a SHA-256 hash that is re-verified on every view. **Withdrawal of consent** recorded the same way (in person with signature, by phone or in writing; reason; consequences explained; items done and not done; append-only, hashed): remaining items stop, done work stays, a revision carries over only unfinished items. Remote (portal) signing not yet: needs stronger identity assurance | 2, review |
| Unsaved-work protection | All (varies) | Implemented: visit drafts autosave, retry after failures and when the connection returns, keep unsaved changes in the tab and offer Restore / Discard after a reload or conflict; signing waits for the save; plan and template editors ask before discarding. The Review step lists unexamined areas as a prompt, never a requirement | 2, review |
| Treatment completion across visits | All | Implemented: later visits complete earlier planned steps, and accepted plan items are ticked in the visit; progress is read from signed visits (one visit per item, enforced by a unique index), shown on the plan, the record and in the patient portal | 1, 2 |
| Printable prescriptions and clinical reports | All | Implemented (2f): A5 bilingual prescription, A4 visit summary, treatment plan with consent; QR verification page with minimal disclosure (no patient or medicine names) that separates "matches the clinic's record" from checking the paper, plus a rate-limited "confirm a detail from the paper" check | 2, review |
| Referrals and follow-ups | All | Implemented | — |
| Amendments to signed notes | All | Implemented (signing author or clinical lead only) | 1 |
| Drug database and interaction checking | Dental4Windows† (e-prescribing) | **External** (licensed drug data) | — |
| Coded terminology (SNOMED CT, ICD-10, CDT) | US/UK products | **External** (licences; CDT is ADA-licensed) | 10 |

## 3. Charting and visualization

| Feature | Seen in | Status | Phase |
|---|---|---|---|
| FDI permanent and primary numbering | All | Implemented | — |
| Mixed dentition | Open Dental, Dentrix | Implemented in 2D (permanent, primary and mixed views; default chosen from age and charted teeth; arrow keys move between aligned rows). In 3D too (3b): primary teeth with the successors inside the jaw, shown in X-ray mode | 3a, 3b |
| Surface-level charting (M/O/D/B/L/I) | All | Implemented (M, O/I, D, B/F, L/P and cervical; clickable surface diagram per tooth; anterior teeth show I/F/P names) | 3a |
| Multiple conditions per tooth; existing / planned / completed states | All | Implemented (17 conditions with materials; validated in client, server and database) | 3a |
| Persistent per-tooth condition history | All | Implemented (chart replayed from signed visits; "since" date and visit per condition; open planned work from earlier visits and accepted plans) | 3a |
| Restoration, crown, bridge, implant, RCT and missing-tooth graphics | All | Implemented in 2D (per-type crown/root profiles; fillings and caries on surfaces; crown cap, root filling, implant screw, pontic, periapical lesion, missing and planned extraction marks; planned work hatched). In 3D (3b): conditions painted on the crown surfaces, crown / abutment / pontic / implant-crown shells (full metal as gold), bridge connectors, root canals, implant fixture, apical lesion, ghosts for absent teeth, planned work striped or see-through | 3a, 3b |
| Interactive 3D odontogram | Few PMS products; 3Shape for scans | Implemented (3b): procedural anatomy (lofted crowns with cusps, usual root counts per tooth, canals, gums), permanent / primary / mixed, click a surface to chart it, keyboard navigation, five camera views, roots (X-ray) mode, open-mouth hinge, full screen, touch, label decluttering; same chart state as 2D. Measured: 144 fps (display limit) on Intel UHD and RTX 4050, median render 0.7 ms CPU, 0.6 s to open (`docs/perf/phase3b-3d.json`) | 3b |
| Anatomically accurate licensed tooth models | — | **External** (needs CC-BY/CC0 assets or a commissioned model). The procedural model (3b) is licence-clean and dimensionally plausible, but not a scanned anatomy | 3 |
| Six-site periodontal chart (PD, recession, CAL, BOP, mobility, furcation, plaque) | Open Dental, Dentrix, CareStack, Dentally | Implemented: six sites per tooth incl. suppuration, furcation per entrance by tooth anatomy; keyboard entry along the probing walk with an on-screen keypad and full-screen mode; absent teeth skipped from the dental chart; SVG margin/pocket graph; frozen at signing; factual summary (no staging) in the SOAP note and timeline | 3c |
| Perio exam comparison and trends | Open Dental (6 exams), CareStack | Implemented: previous chart shown while charting (sites ≥2 mm deeper/shallower marked, earlier margin and depth on the graph); record view compares any chart with any other, figures with change, and a table of every exam over time | 3c |
| Tooth cross-section ("inside the tooth") from the patient's chart | CAESY Cloud†, Consult-PRO† (generic illustrations) | Implemented (3d): the selected tooth's section computed from the same anatomy as the 3D model, cheek-to-tongue or front-to-back at any position; enamel, dentin, pulp, canals, ligament, gum and schematic bone; the charted decay, fillings, crowns, root fillings, implants, sockets and root-tip lesions in place; gum margin and pocket from the six-site readings (drawn pocket = reading). Labelled SVG diagram and a clipped 3D cut-away with filled cut faces; plane chosen from what is charted, with a hint when the charted surface is not in view | 3d |
| Patient education of planned treatment | CAESY Cloud†, Consult-PRO† | Implemented (3d), chair-side: "Explain to patient" turns each planned item into step-by-step sections of the patient's own tooth (filling, crown, root canal treatment, extraction, implant, veneer, sealant, bridge pontic) with plain text, autoplay and a 3D toggle; findings and gum readings explained without any diagnosis or staging. Wording is demonstration text for dentist review; English only until Phase 9; sharing with the patient is Phase 6 | 3d |
| Voice perio charting | CareStack, Overjet, Curve | Missing; needs local speech-to-text | 5 |
| STL/PLY/OBJ scan import and 3D viewing | Scanner vendor software (3Shape, Medit); rarely inside the practice system | Implemented (3e): scans stored in the patient record (checked on upload, content unchangeable, removal only with a reason, audited); viewer with automatic orientation, five views, colour / stone / detail looks, distance measurement, cut side to side, front to back or level with a profile in mm, turntable, image export, full screen, touch and keyboard; scans listed in the timeline. Measured: a 42.6 MB, 892 k-triangle scan opens in 1.4 s and turns at the display's full 144 Hz (`docs/perf/phase3e-scans.json`) | 3e |
| Before/after comparison | 3Shape Smile Design (photo-based); scanner software (scan monitoring) | Chart: implemented (any two signed visits side by side with a list of changes, and a history playback). Scans: implemented (3e): two scans of the same patient lined up automatically (trimmed ICP) and shown side by side or as a colour change map (±0.25 / 0.5 / 1 mm) with both profiles overlaid in the cut; labelled a visual comparison, not a diagnosis. Radiographs and photos: implemented (4c), see Imaging | 3a, 3e, 4c |

## 4. Imaging

| Feature | Seen in | Status | Phase |
|---|---|---|---|
| Secure image and document storage | Curve (native cloud imaging), all | Implemented (4a): one encrypted vault in PostgreSQL for X-rays, photos, documents and new 3D scans (per-file AES-256-GCM data key wrapped by a master key outside the database, chunks bound to file and position, append-only, covered by the verified backup); uploads checked by content, location data removed from photos, duplicates refused | 3e, 4a |
| X-rays (PA, BW, pano) and photos linked to tooth and visit | Curve, Dentrix | Implemented (4a): kind, teeth (FDI), date and visit per image, corrected with a kept history; filters and grouping by date; timeline events. Wrong-patient check against the name and birth date in DICOM files, with a reason required to override | 4a |
| Viewer: zoom, pan, rotate, brightness/contrast, annotation | Curve, OHIF | Implemented (4a, 4b). Display: contrast (window) with presets, negative, sharpen and gamma, drawn by WebGL2 (contrast redraw median 3.7 ms on a 3000 × 1500 image), with a Canvas 2D fallback producing the same pixels. Navigation: zoom, pan, rotate, mirror, scale bar, filmstrip, keyboard and touch. Annotation: arrows and notes over the image, saved as numbered versions that never change, with a merge when two saves cross | 4a, 4b |
| Calibrated measurement | Dentrix, Romexis | Implemented (4b): length and angle. Millimetres only when calibrated, from a drawn line over an object of known size or the DICOM pixel spacing; the source is always shown, and uncalibrated lengths stay in pixels | 4b |
| Radiographic bone level (share of root length) | Few practice viewers offer it as a dedicated tool (our observation, not a survey) | Implemented (4b): three points (CEJ, crest, apex) give bone loss as a % of root length and the third it reaches. Needs no calibration; a measurement only, never a stage or diagnosis | 4b |
| Comparing two images over time | Dentrix, Romexis (side by side); subtraction radiography in research and specialist software | Implemented (4c): side by side with one shared zoom, overlay with opacity, swipe, and for radiographs a difference image (orange lighter, blue darker in the later film, over the earlier film in grey). The later film is lined up by two landmarks the dentist clicks (scale, rotation and shift, stated in words and undoable; implausible results refused); brightness matched over the shared area. Measured: difference redraw median 3.3 ms (WebGL2) on a 1025 × 775 pair. Describes pixels, not disease | 4c |
| Full-mouth series (FMX) mount | Dentrix, Dentally, Romexis | Implemented (4c): derived from each film's kind and teeth (no manual arranging; a correction moves the film), labial mounting with 7 upper and 7 lower periapical regions, bitewings by side and a panoramic band; newest of each region or one series by date; each region links to its earlier films' comparison | 4c |
| Sharing images with the patient | Patient portals of practice systems (documents and treatment plans); image sharing apps for patient education (our observation: rarely with the dentist's own note, measurements and before/after) | Implemented (4d): the dentist chooses an X-ray or photo, writes a note for the patient (helped by a fixed word list that suggests everyday words, labelled not AI), can add an earlier image as "before" and the saved measurements frozen at that version. The patient sees it under "My images" with plain explanations and a viewer (zoom, brightness, a before/now divider, measurements on or off). Withdrawal with a reason; the dentist sees when it was first opened; every listing and opening audited; nothing else in the record is visible | 4d |
| Images of a tooth from the chart | Some practice systems link images to teeth; one click from the chart is less common (our observation) | Implemented (4c): the visit's chart step and the record's chart list the selected tooth's X-rays and photos, newest first, with "Compare the newest two X-rays" | 4c |
| DICOM viewing | OHIF / Cornerstone3D (MIT) | Implemented for single 2D images (4a): own browser decoder for uncompressed (LE/BE, explicit/implicit), RLE and JPEG baseline; JPEG lossless / JPEG-LS / JPEG 2000 stored and downloadable but not shown | 4a |
| CBCT viewing | OHIF, Orthanc (+ GPL plugin) | Missing; **External** (needs Orthanc server) | 4 |
| Capture directly from sensors (TWAIN/vendor SDK) | Dentrix, Curve | **External** (hardware SDKs) | — |
| Radiograph AI (caries, bone level) | Pearl, Overjet (FDA-cleared) | **Research** | 5 |

## 5. AI

| Feature | Seen in | Status | Phase |
|---|---|---|---|
| Local AI documentation draft with doctor approval | — | Implemented | — |
| Provider abstraction (local plus optional external) | — | Missing | 5 |
| AI clinical scribe (conversation → notes) | CareStack Voice Notes, Pearl Voice | Missing | 5 |
| Speech-to-text (local) | CareStack, Curve | Missing | 5 |
| Patient record Q&A with source references | — | Missing | 5 |
| Contradiction and missing-information detection | — | Partial (missing information only) | 5 |
| Patient-friendly explanations, Arabic and English | — | Missing | 5 |
| Evaluation dataset, latency metrics, hallucination checks | — | Missing | 5 |
| Radiograph detection and segmentation | Pearl, Overjet | **Research** (no validated model or dataset; regulated) | 5 |

## 6. Scheduling, patients and communication

| Feature | Seen in | Status | Phase |
|---|---|---|---|
| Online booking with verification | Dentally, CareStack | Implemented | — |
| Double-booking prevention | All | Implemented | — |
| Variable durations per service | All | Missing | 6 |
| Chair and room scheduling | Dentrix, Open Dental | Missing | 6 |
| Availability exceptions and holidays | All | Missing | 6 |
| Waiting list and cancellation fill | CareStack, Dentally | Missing | 6 |
| Reminders and recalls | Dentally (recall links), all | Missing; delivery is **External** (email/SMS provider) | 6 |
| Online medical history and consent forms | Dentally | Missing | 6 |
| Patient self-check-in | Dentally | Missing | 6 |
| Secure messaging | CareStack, Dentally | Missing | 6 |
| Family and guardian management | Dentally (parent login) | Partial (guardian links) | 6 |

## 7. Specialties

| Feature | Seen in | Status | Phase |
|---|---|---|---|
| Orthodontics (stages, appliances, measurements, photos) | Dentrix, Open Dental (ortho charts) | Missing | 7 |
| Endodontics (canals, working lengths) | Dentrix | Missing | 7 |
| Implantology (implant record, stages) | Dentrix, 3Shape | Missing | 7 |
| Prosthodontics (crown/bridge/denture stages, lab) | Dentrix, Dentolize† (lab) | Missing | 7 |
| Periodontics (perio chart, staging/grading) | All | Partial: six-site chart and comparison done (3c); staging/grading support is Phase 7 and will stay clinician-decided | 7 |
| Pediatric (primary/mixed dentition, guardians) | Open Dental | Partial (primary chart, guardians) | 7 |
| Oral surgery (procedures, post-op follow-up) | Dentrix | Missing | 7 |

## 8. Practice management

| Feature | Seen in | Status | Phase |
|---|---|---|---|
| Invoices, payments, receipts, balances, installments | All | Missing | 8 |
| Insurance tracking and claims | Dentrix, Dental4Windows†, iDentalSoft†, Dentolize† | Missing. Electronic claims are **External** (clearing houses) | 8 |
| Commissions and payroll | Dentrix, Open Dental | Missing | 8 |
| Expenses and financial reports | All | Missing | 8 |
| Inventory with batches and expiry | Dentolize† | Missing | 8 |
| Lab orders and case tracking | Dentolize† | Missing | 8 |
| Sterilization and equipment maintenance | Specialist tools | Missing | 8 |
| Operational and financial analytics | All | Missing | 8 |

## 9. Production engineering

| Feature | Status | Phase |
|---|---|---|
| CI pipeline | Partial (configured, never run: no remote) | 10 |
| Background jobs | Implemented (housekeeping hosted service: expired OTP challenges, booking requests, sessions) | 1, 10 |
| Encrypted backups and verified restore | Implemented (`clinic-ops`: AES-256-GCM backup, restore into a scratch DB with row-count verification) | 1 |
| Dependency and security scanning | Missing | 10 |
| Performance and accessibility testing | Partial (manual keyboard and layout tests; request latency measured on every API call — see next row) | 10 |
| Application performance monitoring | Partial: `Server-Timing` header on every API response; per-endpoint typical / 95th-percentile / slowest times and the latest requests over 1 s (route templates only, no identifiers), logged and shown to the clinical lead. In memory only (resets on restart); no long-term store or alerting yet | Review, 10 |
| FHIR export foundations | Missing | 10 |

---

## Regulatory note
Pearl and Overjet market radiograph AI under FDA 510(k) clearances. Dental Clinic has no regulatory clearance, and none is claimed. Any radiograph AI added here will be a labelled research module that is not for clinical decisions.

## Sources (opened via search in this review, 2026-12-11)
- **Open Dental:** [Perio Chart manual](https://opendental.com/manual/perio.html), [Perio Chart overview](https://opendental.com/site/0_periochart.html)
- **Dentrix:** [Multiple treatment plans (PracticeNumbers)](https://support.practicenumbers.com/knowledge/dentrix-and-multiple-treatment-plans), [Dentrix Ascend: plan presentation](https://learn.dentrixascend.com/enhanced-treatment-plan-presentation/), [Dentrix Ideas: procedure-level acceptance](https://dentrix.ideas.aha.io/ideas/DTX-I-10166)
- **CareStack:** [Voice Perio](https://carestack.com/en-GB/dental-software/features/voice-perio), [Voice Notes](https://carestack.com/en-GB/dental-software/features/voice-notes), [Perio charting](https://carestack.com/en-GB/dental-software/features/perio-charting), [Treatment planning](https://carestack.com/dental-software/features/treatment-planning)
- **Dentally:** [Dentally Portal](https://www.dentally.com/en-gb/dentally-portal), [Online signing](https://help.dentally.com/en/collections/9404965-online-signing), [Recall booking links](https://help.dentally.com/en/articles/6791631-how-to-use-online-booking-for-recall-appointments), [Perio exam](https://help.dentally.com/en/articles/3565934-charting-a-perio-exam-periodontal-charting)
- **Curve Dental:** [Feature overview](https://www.curvedental.com/feature-overview)
- **Pearl:** [FDA clearance (BusinessWire)](https://www.businesswire.com/news/home/20220308005862/en/FDA-Clears-World%E2%80%99s-First-AI-Software-to-Read-Dental-X-Rays), [Pearl Voice](https://hellopearl.com/voice)
- **Overjet:** [Bone-level FDA clearance](https://www.dentistrytoday.com/ai-bone-level-measuring-system-gets-fda-clearance/), [CBCT clearance](https://www.healthcaredive.com/press-release/20251215-overjet-announces-new-fda-clearance-for-cbct-3d-imaging-1/), [Natural voice perio](https://www.drbicuspid.com/clinical/treatment-software/ai/article/15832604/overjet-adds-handsfree-hardtissue-and-natural-voice-perio-charting)
- **OHIF / Orthanc:** [OHIF docs](https://docs.ohif.org/), [OHIF repository](https://github.com/OHIF/Viewers), [Orthanc OHIF plugin](https://orthanc.uclouvain.be/book/plugins/ohif.html)
- **3Shape:** [Export STL/DCM/PLY from Unite](https://support.3shape.com/products-unite-software-how-to/how-export-stldcmply-files-dental-desktop), [TRIOS Smile Design](https://www.3shape.com/software/trios-smile-design)
- **Listing sites (†):** [Dental4Windows (SourceForge)](https://sourceforge.net/software/product/Dental4Windows), [iDentalSoft (Capterra)](https://www.capterra.com/p/148958/iDentalSoft/), [Dentolize (Capterra)](https://www.capterra.com/p/10006711/Dentolize/)
