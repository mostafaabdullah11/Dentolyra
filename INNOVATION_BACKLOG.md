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
| Printable, QR-verified prescriptions (QR resolves to a public verification page that shows only validity, not content) | ●● | ●● | No clinical data in the QR | Local | 2f |
| Arabic/English bilingual printouts and patient explanations | ●●● | ●● | Translations reviewed | Phase 9 i18n | 2f/9 |
| Chair-side tablet layout with large touch targets | ●● | ●● | — | CSS | 9 |
