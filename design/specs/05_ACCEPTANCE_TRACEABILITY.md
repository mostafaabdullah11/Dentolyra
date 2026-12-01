# 05 — Acceptance Criteria & Traceability

**Done means:** usable UI + API + database + permissions + automated tests + verified cross-role behavior. A clickable HTML demo alone is not Done.

| ID | User flow / requirement | Main screen(s) | Acceptance gate |
|---|---|---|---|
| U01 | Landing → doctor selection | Landing, Doctors | Responsive; booking CTA visible; fictional copy labeled in prototype |
| U02 | Verified public booking | Booking wizard, OTP | OTP errors/expiry/resend, confirm only after success, no double booking, no medical account takeover |
| U03 | Patient deduplication | Reception search/register | Shared phone triggers review, not merge; stable PatientId |
| U04 | Calendar & availability | Reception calendar | overlapping doctor/time rejected under parallel requests; reasoned reschedule/cancel |
| U05 | Check-in and handoff | Reception queue → Doctor queue | One appointment changes state in both roles immediately, permissions enforced |
| U06 | Clinical history | Doctor visit | Correct patient always visible; allergies known/unknown distinct; review logged |
| U07 | Guided Diagnosis | Doctor visit | Select options + free notes, doctor confirms; save draft and reload, no false automated diagnosis |
| U08 | Odontogram | Doctor visit | 32 validated adult FDI IDs; 3D rotation/select + keyboard 2D fallback; findings persistent |
| U09 | Treatment & prescription | Doctor visit | Optional treatment/prescription; allergy banner; required clinician confirmation |
| U10 | Referrals & follow-up | Doctor visit, Reception operational view | Only permissible fields reach Reception/Patient; no clinical notes leaked |
| U11 | Finalize visit | Review/sign → timeline | Signed immutable, attributed time/author, status sync, amendments audited |
| U12 | Patient portal | Patient overview | Verified identity link; only own published information; other patient's ID denied |
| U13 | Staff role policy | All protected endpoints | Reception cannot read diagnosis; Doctor limited to authorized patients; Patient isolated |
| U14 | Layout/accessibility | All role screens | Desktop + 390px mobile, focus visible, keyboard flow, labeled fields, empty/loading/error states |
| U15 | Environment safety | App/tests/CI | Synthetic data only, no real patient secrets, separate DB, green tests |

## Mandatory end-to-end test scripts

### E2E 1 — Patient to doctor to patient
1. Patient selects slot, completes verified booking.
2. Reception opens the **same** AppointmentId, checks in, sends to Doctor.
3. Doctor receives **same** PatientId/AppointmentId, reviews history, records diagnosis + tooth, optionally signs prescription, finalizes.
4. Reception sees Completed; Patient sees appointment and **only explicitly shared** care information.
5. Assert no unintended charge, commission, or other patient's data.

### E2E 2 — Identity and family-sharing threat
Two different patients share mobile/email. Booking OTP for that address must **not** allow access to both records. Staff reviews identity; only the approved linked patient is accessible.

### E2E 3 — Double booking race
Two clients request same doctor/time concurrently; exactly one receives confirmed appointment; the other receives a usable conflict response and alternatives.

### E2E 4 — Clinical document safety
Save draft, reload, finalize, attempt unauthorized change: blocked; make a reasoned amendment and preserve original author/time. Reception endpoint returns no clinician-only data.

### E2E 5 — OTP abuse and account privacy
Expired/used/incorrect OTP is rejected; generic messages for unknown emails; request and verification throttling, logout and expired session enforced.

### E2E 6 — Mobile and 3D failure
At 390px every core action is reachable with touch and keyboard; disable/failed 3D loads a usable 2D FDI chart with same saved findings.

## Project-to-course mapping
- **Lec 1 — Clinical Informatics:** connected patient-data workflow and clinical information system.
- **Lec 2 — Healthcare Organization:** roles, referral, continuity of care.
- **Lec 3 — Medical Record Documentation:** history, author and time, clinically structured documentation, late-entry/amendment audit.
- **Lec 4 — Electronic Health Records:** integrated patient timeline, validation, physician-entered data, communication and display.
- **Lec 5 — Ontology:** controlled vocabularies linking symptoms, findings, conditions, treatments and tooth IDs; full OWL engine optional future research.
- **Lec 6 — Medical Decision Support:** clinician-controlled contextual alerts; evidence-based clinical decision support future phase.

## Release gate
All U01–U15 satisfied for V1 in a **new** repo with synthetic data; technical tests, clinical workflow review, security and accessibility checks must pass. Don't call the app medically validated or production-safe solely because tests pass.
