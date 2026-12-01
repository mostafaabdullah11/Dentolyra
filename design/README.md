# DENTAL CLINIC — University Clinical System Design Handoff (v1)

**Status:** Implementation-ready *design baseline*, not an implemented app or an approved clinical product. The chosen UI/project name is **Dental Clinic**; commercial trademark/domain clearance has not been checked. All prototypes use synthetic data. **Do not copy real DAWOOD patient records into this project.**

## Open it
1. Extract the ZIP completely.
2. Double-click **`OPEN_THIS_FIRST.html`** in Chrome or Edge.
3. Choose Landing, Doctor, Reception, or Patient. Use **← All previews** to return.
4. The four prototype data stores are **independent and temporary**. The shared flow is specified in `specs/02_CONNECTED_FLOWS.md`, **not yet synchronized in the HTML demos**.

## Read these before Claude Code
- `specs/00_PRODUCT_SCOPE.md`: scope and decisions
- `specs/01_DESIGN_SYSTEM.md`: common look/feel
- `specs/02_CONNECTED_FLOWS.md`: patient-to-reception-to-doctor lifecycle
- `specs/03_ROLES_AND_SECURITY.md`: access boundaries
- `specs/04_DATA_AND_API_CONTRACTS.md`: implementation interface and entities
- `specs/05_ACCEPTANCE_TRACEABILITY.md`: Definition of Done and flow tests
- `specs/06_IMPLEMENTATION_PLAN.md`: smallest, safest implementation batches
- `prompts/CLAUDE_START_HERE.txt`: copy/paste once, then phase-specific requests.

`references/` stores the four detailed design specs for exact page behaviors. `previews/` contains the interactive design examples. Previous branded screenshots have been omitted to avoid confusing Claude or wasting quota; open the HTML previews instead.

## Never interpret prototype behavior as proof of production security
Patient OTP, staff login, appointment conflicts, notes, and 3D teeth in these demos are visual or local-only interactions. Real login, data persistence, doctor-reception queue integration, true rotatable 3D assets, clinical safety, and end-to-end tests still need engineering.

## Keep Claude quota low
Don't upload chat transcripts, patient spreadsheets, old ZIPs or repeated screenshots to Claude. Give it this handoff folder inside a **new repository**, plus read-only access to the old repository's relevant modules when needed. One phase = one goal = one test gate. The original DAWOOD repo is untouched.

## Safe creative improvements
Claude may refine navigation, Doctor UX, responsiveness, accessibility, validation and clarity without redesigning agreed workflows. Read `specs/07_UX_IMPROVEMENT_RULES.md` before implementation. Material changes should have a brief reason and test evidence.
