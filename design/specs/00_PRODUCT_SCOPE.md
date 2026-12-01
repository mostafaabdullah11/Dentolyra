# 00 — Product Scope (Decision Baseline)

## Product
**Dental Clinic** (final project display name) is a **new, separate university dental clinical web app**, not a branch or deployment of DAWOOD DENTAL CLINIC.

- English, left-to-right, responsive; 3 application roles: **Doctor, Reception, Patient**.
- Stack for code reuse: **React + TypeScript**, **ASP.NET Core**, **PostgreSQL**; simple modular monolith.
- Scale target for testing: ~10 doctors, 10 reception users, ~500 visits/month; synthetic test data only.
- Phase 1: full booking/clinic/care workflow + excellent UX. **No real AI features** in Phase 1.
- Product UX principle: one clear primary action per screen; routine doctor work uses selectable choices over typing.

## Phase 1 screens
| Public / Patient | Reception | Doctor |
|---|---|---|
| Landing, services and doctors | Daily overview | Today's queue |
| Doctor availability | Patient search/registration | Visit workspace |
| Booking + OTP verification | Appointment calendar | History and allergies |
| OTP sign-in | Check-in and handoff | Diagnosis (human-facing label, not SOAP) |
| Patient overview/appointments | Cancellation/reschedule | Odontogram + tooth findings |
| Shared care plan/prescriptions | Operational follow-ups | Plan, prescription, referral |
| Profile/consent preferences | Appointment status only | Review/sign, longitudinal record |

## Locked recommendations for implementation
1. **New repo + new DB;** do not modify the old DAWOOD repository or use real patient data.
2. `PatientId` is immutable and opaque; name, email and phone are never PKs or sufficient proof of identity.
3. **Verify an email OTP before confirming a public booking.** Booking slot may be held temporarily, but a hold must expire and is not a confirmed appointment; recheck collisions atomically at confirmation.
4. Email OTP authenticates control of an inbox; **does NOT** automatically attach legacy charts. Reception/clinic must validate identity before linking any existing medical record.
5. Reception handles demographics, bookings, arrivals; **no doctor-only notes**. Doctor handles clinical documentation; Patient sees only explicitly published information.
6. Front-end calls the section **Diagnosis**, while structured underlying documentation stores chief complaint, objective findings, clinician assessment and plan for course alignment.
7. Doctor may conclude a visit with **no prescription**, no procedure, and no referral if clinically appropriate.
8. All signed clinical documents are immutable; corrections create dated attributed amendments. Drafts remain editable with appropriate concurrency checks.
9. No payment/finance/payroll/lead commission system in university V1; they belong to the separate DAWOOD commercial product.
10. No automated clinical diagnosis. Any future recommendations are advisory and require doctor confirmation.

## Open decisions to settle before go-live (defaults supplied for implementation)
- Project display name: **Dental Clinic** (final project label). Doctor names, services, and medical claims in the previews are synthetic placeholders.
- OTP provider: **local fake provider in dev; real email provider later**, using an adapter and secret management.
- Staff creation without Manager role: **designated initial Doctor with staff-provisioning permission**; no public staff signup. Needs owner approval before real use.
- Scheduling: V1 **30-minute default slots**, configured doctor working hours and breaks, single appointment per doctor per overlapping interval; make configurable.
- Patient access to medical data: **default private; only doctor-published prescriptions / care-plan items shown**.
- Pediatric dentition and tooth surface markings: **out of V1**; adult FDI 32-tooth chart and accessible 2D fallback.
- Clinical field choices: demonstrative catalog, **dentist review required before real-world use**.

## Not in V1
Automated WhatsApp/SMS, patient billing, lab accounting, multi-branch, insurance, diagnosis AI, voice recording, diagnostic image analysis, cloud deployment with real patients, unrestricted clinical data exports.
