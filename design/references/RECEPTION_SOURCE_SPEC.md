# Dental Clinic — Reception Workspace UX Specification

**Version:** v1 design prototype (30 November 2026)  
**Language:** English, left-to-right  
**Status:** Proposed design for review, **not a production application**  
**Role:** Receptionist only. Separate from Doctor and Patient permissions.

## 1. Product intent

Reception staff should be able to do the everyday job quickly, confidently, and with as little typing as possible. Most common tasks must be reachable in one or two clicks. The workflow is:

**Patient arrives → Reception searches or registers → Booking is found or created → Check in → Doctor receives the patient → Doctor documents care → Reception sees the operational status.**

The receptionist is **not** an alternative medical record editor. No diagnosis, medication, detailed history, or prescription creation is exposed in Reception.

## 2. Screens in the prototype

| Area | User goal | Prototype interactions |
|---|---|---|
| Overview | Know what needs attention now | Today's appointment table, next arrivals, live operational queue, action buttons, recent activity |
| Appointment calendar | Locate or edit a booking | Change date, filter by doctor/status, open appointment, book an empty time slot |
| Patients | Find or register a patient | Search by name/phone/ID/email, register, duplicate warning, open profile, book follow-up |
| Check-in & queue | Get patients to the correct doctor | Check in, send to doctor, view doctor queue |
| Follow-ups | Keep track of callbacks | Mark contacted, undo, reset sample tasks |
| Booking dialog | Make or change a booking | Choose patient, doctor, service, date/time, see conflicts, confirm, cancel, reschedule |
| Patient details dialog | Confirm identity and contact info | Patient ID, name, phone/email/DOB, operational appointment history only |

All navigation works within one self-contained HTML file. It does not rely on third-party JavaScript or CSS CDNs.

## 3. Task flows and rules

### A. Register a patient
1. Click **Register patient**.
2. Enter full name and Egyptian mobile phone; email and date of birth are optional in this design preview.
3. Verify name and phone formatting.
4. If a phone is already used, show the existing patient(s). **Never auto-merge on phone alone**; different family members may share a phone.
5. If name **and** phone exactly match an existing patient, block accidental duplicate registration and instruct staff to open the existing record.
6. If a distinct patient shares the phone, require explicit confirmation before creating the profile.
7. Generate a separate stable `PatientId` in the prototype. Do not use phone or name as a primary key.

**Production needs:** stronger normalization, duplicate review logic, full audit history, concurrency controls, validation of guardian/family relationships, informed privacy processing, and a backend-generated patient identifier.

### B. Book an appointment
1. Choose an existing patient or register a new patient.
2. Choose doctor and service.
3. Pick a day and slot from the visible calendar.
4. Unavailable slots are disabled when a **non-cancelled** appointment for that doctor and time already exists.
5. Validate the selected time again at submission. Saving rejects empty fields, past dates, and collisions.
6. Create a **Confirmed** appointment without creating any clinical treatment, charges, or payment.

**Production needs:** enforce no double booking **server-side in the database**, duration-aware scheduling, timezone and working-hour rules, holidays, notifications with consent, and transaction-safe booking.

### C. Check in and hand off to doctor

- `Scheduled / Confirmed → Checked in`: reception verifies the correct person and marks arrival.
- `Checked in → With doctor`: reception sends patient to the doctor queue.
- `With doctor → Completed`: **doctor-controlled clinical flow**; reception cannot fake clinical completion.
- Cancellation is available only before handoff in this prototype.
- A completed visit cannot be silently converted back to an active arrival.

### D. Reschedule / cancel
- Reschedule to another available doctor/time and re-check collision.
- Cancel requires choosing a reason. The cancelled slot becomes available for another booking.
- Maintain original appointment history and a reasoned audit trail in production.

### E. Follow-ups
- Manual call tasks only. `Mark contacted` and `Undo` are interactive.
- Do **not** pretend that messages, WhatsApp, or email were sent.

## 4. UX choices

- Clean white surfaces and Navy + Teal hierarchy, matching the preliminary DENTAL CLINIC Premium Medical visual identity.
- One primary action per screen; short, predictable labels.
- Readable patient name **with patient ID** before changing bookings.
- Explicit badges for appointment status, rather than color alone.
- Concise empty, error, confirmation and duplicate-warning states.
- Minimal typing: selects, date field, visible slots, single-click operational transitions.
- Calendar is horizontal-scrollable on narrow devices; **daily operational lists become full-width cards on mobile**.
- Keyboard-accessible buttons and semantic labels; Escape closes dialogs, `/` opens global search, Enter in global search opens patient results.
- Prevent accidental action where appropriate: cancellation reason, duplicate confirmation, rejected schedule conflicts.
- In production, track loading/error/retry and unsaved changes, preserve draft data during valid navigation and prevent double submits.

## 5. Design tokens

| Token | Value |
|---|---|
| Deep navy | `#132E43` |
| Teal primary | `#0B8487` |
| Teal deep | `#07696F` |
| Soft mint | `#E7F7F3` |
| Background | `#F5F8FA` |
| Text | `#173449` |
| Muted text | `#667F8D` |
| Hairline | `#DFE9EE` |
| Border radius | `10–18px` for interactive elements/cards |
| Typography | Inter / Segoe UI / system sans-serif |

Use these with the Doctor Workspace's shared design system; do not create a second visual language for Reception.

## 6. Access and privacy boundaries

| Data/action | Reception |
|---|---|
| Patient identity, contacts, booking history | Yes |
| Register, search, book, reschedule, cancel | Yes |
| Check in and send to the doctor | Yes |
| Doctor queue status | Yes, operational only |
| Detailed medical history and allergies | **No** in Reception preview |
| Diagnosis, prescriptions, treatment plan editing | **No** |
| Access patient portal by typing name and phone | **Never** |

Real authentication and role-based authorization must be enforced by the backend; hiding a screen in HTML is not security.

## 7. States and edge cases to implement later

- First-ever patient, existing patient, possible same-phone family member, duplicate name and phone, invalid phone and missing optional email.
- No appointments on date, fully booked doctor, conflicting simultaneous booking attempts, cancelled slot available again, doctor working-hours limits and unavailable days.
- Arrival of a patient with no appointment, rescheduled visit, no-show and late arrival, lost connection and retry.
- Locked clinical records, multi-receptionist edits, doctor reassignment, timezone/date boundaries.
- Input validation, loading and empty states, focus return after modal close, screen reader labels.

## 8. Prototype limitations

This version is a **browser-only UX prototype**. All names, appointments, emails and phone numbers are fictional examples. It uses browser memory only and resets when refreshed; no real data, OTP, database, networking, financial transactions, notifications, or clinical records. The Reception queue is a visual UX concept, not yet synchronized with the separate Doctor Workspace file.

## 9. Acceptance checklist

- [x] Overview, calendar, patients, check-in/queue and follow-up navigation
- [x] Patient search, registration, shared-phone warning and duplicate block
- [x] New booking, doctor/day slot selection and collision warning
- [x] Appointment rescheduling and cancellation with reason
- [x] Check-in and send to doctor's operational queue
- [x] Appointment status and per-patient operational history
- [x] Mobile card layout and responsive navigation
- [x] No clinical history or prescription editor in Reception
- [x] No external dependencies or personal data transfer
- [ ] Backend integration, real auth and permissions
- [ ] Real shared queue with Doctor Workspace
- [ ] Persistent data, booking transactions and real doctor schedules
- [ ] Real E2E testing with API and database

## 10. Next design stage

After review and approval: **Patient Portal → Email OTP & booking experience → shared design system + workflow traceability → implementation package for Claude Code**.

The eventual implementation should reuse backend infrastructure from the old clinic repository **selectively**, only after requirements are frozen. Do not alter the original DAWOOD project.
