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

## Candidates

| Idea | Benefit | Complexity | Safety | Feasibility | Target |
|---|---|---|---|---|---|
| Fees, insurance share and payment plan per option in the comparison | ●●● | ●● | Prices set by the Manager role; never shown as a clinical recommendation | Needs Phase 8 finance rules | 8 |
| Remote consent from the patient portal (read, ask questions, sign) | ●● | ●● | Needs stronger identity assurance than an email code, and a cooling-off option | Portal plan view exists (2e) | 6 |
| "Convert open planned steps into a plan" in one click | ●● | ● | Clinician confirms each item | Avoid double tracking of steps and items | 3 |
| Voice charting ("tooth 36, mesial caries, composite planned") with local speech-to-text (whisper.cpp) and confirmation before anything is written | ●●● | ●●● | Doctor confirms every parsed entry | Local CPU model; Arabic + English | 5 |
| Patient-education mode of the 3D chart: big, plain-language view of the patient's own teeth and planned treatment, for the chair-side screen | ●●● | ●● | Shows only signed/shared items | Three.js already in use | 3 |
| Smart recall: next check-up date suggested from the risk profile (caries, perio, BPE ≥3) and booked by reception in one click | ●●● | ●● | Suggestion only, editable | Rules + scheduling | 6 |
| Perio chart with voice entry and automatic comparison to the previous chart (pocket change ≥2 mm highlighted) | ●●● | ●●● | Measurements entered by clinician | Builds on BPE in 2c | 3 |
| "What changed since last visit" card when opening a visit (new medicines, new alerts, plan progress) | ●● | ● | Read-only summary | Timeline data exists | 2e/3 |
| Pre-visit patient questionnaire (medical history update online, confirmed by the dentist) | ●●● | ●● | Patient input never overwrites the record without review | Portal exists | 6 |
| Arabic/English patient explanations (plain-language plan and aftercare sheets in both languages) | ●●● | ●● | Translations reviewed by a dentist | Phase 9 i18n; printed labels already bilingual (2f) | 9 |
| Print-and-hand-over aftercare instructions per procedure (extraction, RCT, whitening), linked from the visit | ●●● | ● | Wording reviewed by a dentist; editable by the clinical lead | Template mechanism from 2d | 6 |
| Pharmacy-side "dispensed" mark on the verification page (pharmacist confirms once; later scans show it was already dispensed) | ●● | ●● | Needs pharmacist identity, otherwise anyone could mark it | Verification page exists (2f) | 6 |
| Chair-side tablet layout with large touch targets | ●● | ●● | — | CSS | 9 |
