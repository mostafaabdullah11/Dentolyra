# Acceptance results: U01–U15

This report covers the automated evidence from the last local run.

| Suite | What it runs against | Result |
|---|---|---|
| Backend | `dotnet test`, real PostgreSQL | **42/42** |
| Web | `vitest` | **42/42** |
| Browser end-to-end | Playwright with Microsoft Edge, real API and PostgreSQL | **17/17** |

The demo stack was also checked by hand. Data and sessions survived a full stop and restart.

| ID | Requirement | Result | Evidence |
|---|---|---|---|
| U01 | Landing → doctor selection | Pass | E2E `01-golden-path` (landing → Book Appointment → dentist), `06 mobile` (390px, menu); web `public site` tests (dentist filter, booking deep link) |
| U02 | Verified public booking | Pass | E2E `01` (wrong code rejected, confirmed only after the code), `05` (attempt lock, generic answers); API `Public_booking_confirms_only_after_email_code_and_is_idempotent`, OTP expiry/one-use/hash/cooldown tests |
| U03 | Patient deduplication | Pass | E2E `07` (shared phone → review and explicit confirmation; exact duplicate blocked); API `Shared_phone_triggers_review_and_exact_duplicates_are_blocked` (stable opaque `PatientId` plus `P-` code) |
| U04 | Calendar, availability and concurrency | Pass | E2E `03` (parallel bookings → exactly one 200, one 409 with alternatives; browser recovers from a lost slot), `07` (reschedule and cancel with reasons, history kept); API parallel public and Reception races, working hours, stale-version 409 |
| U05 | Check-in and handoff | Pass | E2E `01` (identity confirmation → check-in → send to doctor → the same appointment appears in the doctor's queue → Completed seen by Reception); API `Online_booking_check_in_requires_identity_then_reaches_the_doctor_queue` |
| U06 | Clinical history | Pass | E2E `01` (identity bar always visible; Unknown shown as Unknown, then "No known allergies" recorded); API history versions, Known/None/Unknown validation; record views audited |
| U07 | Guided Diagnosis | Pass | E2E `01` and `04` (chip selection, assessment, autosave, reload/leave → draft recovered); no automated diagnosis anywhere |
| U08 | Odontogram | Pass | E2E `06` (3D renders, rotates, zooms, focuses and resets; without WebGL the 2D chart shows 32 FDI teeth with arrow-key navigation); E2E `01` (finding on tooth 46 persisted and shown); web FDI layout tests; API rejects non-adult FDI teeth (check constraint plus validation) |
| U09 | Treatment and prescription | Pass | E2E `01` (optional prescription with the allergy banner visible; treatment plan; doctor confirmation before signing); API sign blockers (422) |
| U10 | Referrals and follow-up | Pass | E2E `02` and `07` (Reception follow-ups show the referral destination, never the reason; mark arranged / contacted); API `Reception_follow_ups_show_referral_destination_but_never_the_clinical_reason` |
| U11 | Finalize visit | Pass | E2E `01` and `04` (sign → read-only; server refuses edits and re-signing; attributed amendment; appointment Completed in the same transaction); API `Draft_save_reload_sign_lock_and_amend` |
| U12 | Patient portal | Pass | E2E `01` (only shared items visible; private "Crown planning" hidden), `02` (family email reaches only the linked chart; other patients' IDs → 403; unlinked account sees no history); API portal isolation tests |
| U13 | Staff role policy | Pass | E2E `02` (Reception → 403 on clinical; doctor → 403 for a patient they never treated; doctor → 403 on contact lists; staff provisioning only for the primary doctor); API role matrix, CSRF, logout revocation, session expiry, lockout, rate limit |
| U14 | Layout and accessibility | Pass | E2E `06` (390px public, Reception, Doctor and Patient: no horizontal overflow, phone menu); web tests (labelled fields, focus-trapped dialogs, arrow-key radios and tooth chart, live status messages); empty, loading and error states on every data screen |
| U15 | Environment safety | Pass | Separate `dental_clinic_dev/_test/_e2e` databases; reset refused unless the database name ends in `_test`/`_e2e`; dev mailbox and dev clock refused outside Development (API tests); seed uses only reserved `.test` addresses (API test); CI workflow present |

## Honest limits
- **CI:** the workflow (`.github/workflows/ci.yml`) is configured but has not been run on GitHub from this machine. All suites were run locally.
- **3D model:** the tooth model is generated in code (per-tooth meshes with FDI mapping), not taken from a scanned anatomical model. Its anatomy is simplified and its clinical labelling needs a dentist's review.
- **Clinical content:** the catalogues (complaints, findings, procedures) are demonstration content.
- **Email:** outside Development the API sends no email until a real provider is configured, so patients can't sign in with a code there.
