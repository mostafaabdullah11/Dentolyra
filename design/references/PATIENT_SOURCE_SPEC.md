# Dental Clinic — Patient Portal & Online Booking UX Specification

**Design milestone:** Patient Experience v1 | **Language:** English, LTR | **Status:** Proposed UX prototype, not a real clinic deployment.

## 1. Goal

A patient can find a dentist, book a visit, verify an email, and—after properly verified identity—view a limited personal portal. Make every screen simple, reassuring, and mobile-friendly. No login should require a password for patients in the proposed design.

**User roles:** Patient, Reception, Doctor. Staff use their own login. There is no Manager or Moderator role in this university project.

## 2. Navigation and screens

| Area | Content | Main action |
|---|---|---|
| Public homepage | Premium Medical hero, calm tooth background, brief benefits, booking CTA | Book appointment |
| Booking wizard | Doctor/service → date/time → contact details → email OTP → review → confirmation | Confirm a booking |
| Patient sign-in | Email → temporary verification code | Verify identity |
| Overview | Next appointment, recent activity, care progress, quick actions | View booking |
| Appointments | Upcoming / past / cancelled, simple reschedule/cancel demo | Manage visit |
| My care plan | Timeline of doctor-shared milestones only | View next step |
| Prescriptions | Read-only doctor-shared records and general instructions | View document |
| My profile | ID, contact details, communication preferences | Edit preferences |

## 3. Critical privacy and identity rules

- Use a **separate immutable PatientId** as internal identity. **Never use name, mobile, or email as the primary key.**
- Email OTP proves access to an email inbox, **not ownership of an existing medical record**. Linking an old patient chart requires additional identity verification or in-person matching by authorized staff.
- A shared family phone/email must not automatically merge people. Provide patient/guardian relationship workflow later if required.
- Doctor's confidential notes, diagnostic reasoning and internal alerts are not automatically visible in Patient Portal.
- Prescriptions and treatment progress must be **explicitly shared** by the doctor/clinic before display.
- Every visit read and private-data change requires server-side authorization and audit in the eventual implementation.
- The HTML prototype is **not secure authentication** and must never receive real patient data.

## 4. Booking journey

1. Patient selects doctor and service with choice cards rather than long forms.
2. Patient chooses a date (from tomorrow to 90 days ahead in the mock) and a free time slot.
3. Patient enters name, Egyptian mobile number and email; form checks required fields and phone format.
4. Unauthenticated user verifies email. **In prototype**, code `246810` is displayed on the page and expires after 90 seconds, with 3 attempts and a regenerate action. **In production** use a real provider, code hashing, rate-limits, short expiration, resend cooldown, one-time consumption and abuse protection.
5. Patient reviews all selected details and submits. In production, check doctor schedule and booking collisions in one atomic server-side transaction.
6. Show success with booking reference and clear next action; do not silently create a medical history or allow access to an older patient record.

### Booking states
Default, selected doctor, selected time, unavailable time, invalid date, invalid contact, OTP error, OTP expiration, too many attempts, review, success, conflict and backend failure/retry. The prototype covers the common happy and several error paths. Real server/network failure states remain for implementation.

## 5. Patient workspace journeys

### Appointments
- Grouped into Upcoming / Past / Cancelled.
- Allow reschedule to another available slot; reject collisions.
- Cancellation explicitly asks for a reason and is recoverable only through new booking.
- Production scheduling policies, approvals and race conditions must be enforced server-side.

### Care plan
- Show simple, human-readable stages: completed, upcoming, and recommended review.
- Avoid alarming colors or implying treatment has been completed when it has not.

### Prescriptions
- Read-only, doctor-shared items only.
- The prototype deliberately uses no real medication dosing or real prescription PDFs.
- Real prescription detail must come from authorized doctor-entered data.

### Profile
- Read-only ID, name, email and phone in this prototype.
- Communication preferences can be toggled; no messages are actually sent.
- Changes to identity/contact information require reliable re-verification and audit in production.

## 6. Design system / UX principles

- Keep the same design language as Doctor and Reception: navy `#132e43`, teal `#0b8487`, pale mint `#e7f7f3`, off-white background `#f5f8fa`, hairline `#dce7ed`.
- Calm white dashboard cards and concise labels; reserve gradient / 3D tooth for the public hero.
- One dominant primary CTA per section; secondary actions in neutral outline buttons.
- Make tap targets ~44px or larger, focus visible, clear form errors, readable status labels and keyboard-reachable dialogs.
- Mobile: responsive header, stacked cards, scrollable patient navigation. Never squeeze wide desktop tables onto phones.
- Announce errors close to fields and success through unobtrusive status/toast text.
- Preserve draft form values between booking steps, and never claim success before the server confirms in production.

## 7. Integration with the rest of the system

**Patient books → Reception appointment list → Reception check-in → Doctor queue → Diagnosis / Odontogram / treatment / prescription → Doctor finalization → Shared summary appears in patient portal.**

These will share the same PatientId and AppointmentId in the real application. This separate HTML preview is not yet connected to the Reception and Doctor prototypes.

## 8. Future AI (not Phase 1)

- Voice-to-text for clinicians, producing a **draft for dentist approval**.
- AI suggestions for diagnosis, **never autonomous final diagnosis**.
- Clinical decision support alerts for allergies, medical history and follow-up needs with clinician confirmation and evidence.
- Patient-friendly plain-language explanation of doctor-approved care instructions (with clinical review and privacy controls).

### Architecture consideration
Reserve clear extension points for future AI, but do **not** build AI infrastructure or advertise live clinical AI features in Phase 1.

## 9. Prototype validation & limitations

- A single standalone HTML with inline CSS and JavaScript; embedded tooth asset; works offline after download.
- Synthetic fictional doctors, appointments and shared records only.
- Email code is intentionally fake, shown in the interface, and **must not be reused in production**.
- No real backend, email, data storage, real authentication, real booking confirmation, payments, clinical decisions or network connections.
- All edits are in browser memory and reset after refresh. Open the included file locally in Chrome or Edge.

## 10. Next milestone

1. Review/approve the Patient Portal + booking UX.
2. Freeze cross-role workflow contracts and a consistent design system.
3. Design a true 3D odontogram interaction specification (selection, rotation, performance and accessible 2D fallback).
4. Produce implementation-ready artifacts: page map, role matrix, API contracts, database mapping, UI tokens, acceptance tests and traceability.
5. Give Claude Code the approved package in focused, testable batches; do not change the original DAWOOD repository.
