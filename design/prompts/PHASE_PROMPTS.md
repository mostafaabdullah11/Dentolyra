# Bounded follow-up instructions for Claude Code

Use one phase at a time. After every phase, require build/tests and ≤12-line result. Always keep the original DAWOOD repo read-only. Only synthetic data.

| Phase | Ask Claude to read (only new docs for this task) | Deliver |
|---|---|---|
| 1 — UI shell | `specs/01_DESIGN_SYSTEM.md`, relevant `previews/*.html` | Shared components + four routes, accessible responsive layout, no business backend yet |
| 2 — Auth & identity | `specs/03_ROLES_AND_SECURITY.md`, `specs/04_DATA_AND_API_CONTRACTS.md` | Staff login, local dev OTP adapter, role policies, identity linking boundaries and tests |
| 3 — Booking & Reception | `specs/02_CONNECTED_FLOWS.md`, `references/RECEPTION_SOURCE_SPEC.md`, `previews/reception_workspace.html` | Booking/doctor slots, patient registration, check-in, doctor queue handoff and tests |
| 4 — Doctor clinic flow | `references/DOCTOR_SOURCE_SPEC.md`, `previews/doctor_workspace.html`, `specs/02_CONNECTED_FLOWS.md` | Clinical drafts, history, Diagnosis, treatments, prescription, sign/amend and tests |
| 5 — Odontogram | Doctor spec's section 5 + `specs/04_DATA_AND_API_CONTRACTS.md` | Real interactive 3D tooth model + accurate FDI mapping + 2D fallback; verify asset license |
| 6 — Patient portal | `references/PATIENT_SOURCE_SPEC.md`, `previews/patient_portal.html`, `specs/03_ROLES_AND_SECURITY.md` | Verified own portal, published care only, manage own appointments and privacy tests |
| 7 — Integration & polish | `specs/05_ACCEPTANCE_TRACEABILITY.md`, `specs/01_DESIGN_SYSTEM.md` | End-to-end tests, responsive and accessibility audit, traceability results |

Suggested one-line request: **"Implement Phase N from `design/specs/06_IMPLEMENTATION_PLAN.md`; read only the Phase N sources listed in `design/prompts/PHASE_PROMPTS.md`. Keep all other code unchanged. Run relevant tests, report failures honestly, and stop."**
