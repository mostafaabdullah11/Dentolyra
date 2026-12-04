# Acceptance results: U01–U15 and the AI clinical assistant

This report covers the automated evidence from the last local run.

| Suite | What it runs against | Result |
|---|---|---|
| Backend | `dotnet test`, real PostgreSQL | **55/55** |
| Web | `vitest` | **45/45** |
| Browser end-to-end | Playwright with Microsoft Edge, real API, PostgreSQL and the real local AI model | **19/19** |

The demo stack was also checked by hand. Data and sessions survived a full stop and restart, and the launcher applied the new migration and reported the AI model as installed.

| ID | Requirement | Result | Evidence |
|---|---|---|---|
| U01 | Landing → doctor selection | Pass | E2E `01-golden-path` (landing → Book Appointment → dentist), `06 mobile` (390px, menu); web `public site` tests (dentist filter, booking deep link) |
| U02 | Verified public booking | Pass | E2E `01` (wrong code rejected, confirmed only after the code), `05` (attempt lock, generic answers); API booking idempotency and OTP expiry/one-use/hash/cooldown tests |
| U03 | Patient deduplication | Pass | E2E `07` (shared phone → review and explicit confirmation; exact duplicate blocked); API dedup test (stable opaque `PatientId` plus `P-` code) |
| U04 | Calendar, availability and concurrency | Pass | E2E `03` (parallel bookings → exactly one 200, one 409 with alternatives; browser recovers from a lost slot), `07` (reschedule and cancel with reasons, history kept); API parallel public and Reception races, working hours, stale-version 409 |
| U05 | Check-in and handoff | Pass | E2E `01` (identity confirmation → check-in → send to doctor → the same appointment appears in the doctor's queue → Completed seen by Reception); API handoff test |
| U06 | Clinical history | Pass | E2E `01` (identity bar always visible; Unknown shown as Unknown, then "No known allergies" recorded); API history versions, Known/None/Unknown validation; record views audited |
| U07 | Guided Diagnosis | Pass | E2E `01` and `04` (chip selection, assessment, autosave, reload/leave → draft recovered); no automated diagnosis |
| U08 | Odontogram | Pass | E2E `06` (3D renders, rotates, zooms, focuses and resets; without WebGL the 2D chart shows 32 FDI teeth with arrow keys); E2E `08` (**primary dentition**: 20 FDI teeth 51–85, finding on 84 persisted); web FDI layout tests (permanent and primary); API accepts only valid FDI permanent and primary teeth (check constraint plus validation) |
| U09 | Treatment and prescription | Pass | E2E `01` (optional prescription with the allergy banner visible; treatment plan; doctor confirmation before signing); API sign blockers (422) |
| U10 | Referrals and follow-up | Pass | E2E `02` and `07` (Reception sees the referral destination, never the reason; mark arranged / contacted); API test |
| U11 | Finalize visit | Pass | E2E `01` and `04` (sign → read-only; server refuses edits and re-signing; attributed amendment; appointment Completed in the same transaction); API draft/sign/amend test |
| U12 | Patient portal | Pass | E2E `01` (only shared items visible), `02` (family email reaches only the linked chart; other patients' IDs → 403; unlinked account sees no history); API portal isolation tests |
| U13 | Staff role policy | Pass | E2E `02` (Reception → 403 on clinical; doctor → 403 for a patient they never treated; provisioning only for the primary doctor); API role matrix, CSRF, logout revocation, session expiry, lockout, rate limit; AI endpoints are author-only |
| U14 | Layout and accessibility | Pass | E2E `06` (390px public, Reception, Doctor and Patient: no horizontal overflow, phone menu); web tests (labelled fields, focus-trapped dialogs, arrow-key radios and tooth charts, live status messages) |
| U15 | Environment safety | Pass | Separate `_dev/_test/_e2e` databases; reset refused for other names; dev mailbox and dev clock refused outside Development; seed uses only `.test` addresses (API tests); the AI runs locally with no external calls |

## AI clinical assistant
| Requirement | Result | Evidence |
|---|---|---|
| Inputs: history, symptoms, previous visits, doctor's notes | Pass | API test checks the prompt contains documented facts and **no** name, phone or date of birth |
| Outputs: summary, structured S/O/A/P notes, missing information, suggested questions | Pass | E2E `08` with the **real local model** (Qwen2.5-1.5B-Instruct, about 10–35 s on this laptop CPU) |
| Generate, Edit, Approve & save, plus Discard | Pass | API tests (approval with edits is attributed; the original answer is kept for audit); web test |
| No invented findings, diagnosis or prescribing | Pass, with limits | Constrained JSON decoding; documented and not-yet-documented facts kept separate; validation against visit data; medication, diagnosis and unentered-plan wording flagged (API tests). The doctor approves everything |
| No simulated AI | Pass | Without the model file the API returns 503 "not available" and the UI says so (API and web tests). Model test doubles exist only inside tests |
| Permissions | Pass | Visit author only; Reception, other doctors and patients → 403; signed visit → 409 |

## Honest limits
- **AI quality:** a 1.5B model is small. In testing it once copied prompt headings as "missing information", once wrote a plan that hadn't been entered, and once repeated a question. Each led to a fix: grounding, validation, and removing duplicates. Its wording can still be imprecise, which is why every output is an editable draft that must be approved. It is a documentation aid, not clinical decision support.
- **E2E stability:** one full browser run hit a single test timeout under heavy CPU load right after the backend suite. Two consecutive full reruns passed 19/19.
- **CI:** the workflow (`.github/workflows/ci.yml`) is configured but has not been run on GitHub from this machine. CI has no AI model, so the real-model E2E test is skipped there with an explicit reason.
- **3D model:** generated in code (per-tooth meshes, FDI mapping, permanent teeth only). Primary teeth use the 2D chart. The anatomy is simplified and needs a dentist's review.
- **Clinical content:** the catalogues are demonstration content.
- **Email:** outside Development no email is sent until a real provider is configured.
