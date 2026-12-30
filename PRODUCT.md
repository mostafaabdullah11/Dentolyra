# Dental Clinic

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

All four workspaces have equal priority in product design and review.

- **Doctor** reviews history and alerts, charts findings, plans treatment and signs visits.
- **Reception** manages appointments, verifies patient identity, checks patients in and coordinates the queue.
- **Patient** books appointments and uses the portal to view shared information, communicate and follow treatment.
- **Management** monitors practice operations, including billing, inventory and reporting, within the manager's permissions.

## Product Purpose

Dental Clinic is a university dental practice system. It connects booking, reception, clinical care, follow-up and practice management. A successful handoff lets the next person see the correct status and take the next authorized action.

## Operating Context

Review whole tasks as well as individual screens. For example, follow a booking from the patient's confirmation through reception check-in to the doctor's queue. Verify what each role can see at each step. Include independent management tasks such as reviewing an invoice and its payment history.

## Capabilities and Constraints

- Use synthetic data only. This project has not been clinically validated for real patient care.
- Preserve identity verification, role permissions, patient sharing choices, safety alerts, clinician approval, visit signing and audit history. AI-generated drafts require clinician review.
- Keep anatomical orientation fixed for tooth charts and imaging in both languages. Retain the accessible 2D alternative to the 3D chart.

## Product Principles

1. Give all four workspaces comparable review coverage. Prioritize problems by severity and frequency across roles.
2. Make the current patient or transaction, status and next action clear.
3. Make unsaved changes, failures and recovery options visible. Keep deliberate confirmations for consequential actions.

## Accessibility & Inclusion

Support English and Arabic, including right-to-left navigation, in light and dark themes. Check keyboard operation, visible focus, accessible names, contrast and narrow layouts. Combine automated checks with hands-on task reviews.

## Evidence on Hand

See `README.md` for the synthetic demo, `PHASE_8.md` for practice management, `FINAL_PROJECT_REPORT.md` for validation limits and `apps/web/e2e/29-language-and-accessibility.spec.ts` for cross-role browser checks.
