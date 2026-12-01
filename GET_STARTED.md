# Dental Clinic — Start Here

**Project name: Dental Clinic.** No prefix, abbreviation, or alternate brand.

This is a **new university project**. The included HTML pages are design prototypes with fictional information, not a connected clinic system.

## Start on Windows
1. Create a NEW empty folder: `D:\Dental-Clinic` (do not use the old DAWOOD project folder).
2. Extract the contents of `Dental_Clinic_Claude_Starter.zip` **directly into** this folder. At the top level you should see `CLAUDE.md`, `START_CLAUDE.txt`, and `design/`.
3. Open `design/OPEN_THIS_FIRST.html` in Chrome to view the Landing, Doctor, Reception and Patient mockups.
4. Open a terminal inside `D:\Dental-Clinic` and run `claude`.
5. Copy and paste the exact contents of `START_CLAUDE.txt` into Claude Code **once**.
6. Claude will implement **Phase 0 only**, run tests, report briefly, and stop. Use `design/prompts/PHASE_PROMPTS.md` for subsequent phases.

## UX guidance for Claude
The design references are a starting point, not a pixel-perfect obligation. Claude may proactively improve typography, layout, user flows, accessibility, mobile ergonomics, feedback states and especially the Doctor experience, provided critical business rules and security remain unchanged. Keep it elegant and simple.

## Non-negotiable safety constraints
- Exactly 3 roles: Doctor, Reception, Patient.
- The existing DAWOOD system at `D:\clinical project` is **read-only** and must never be modified. Borrow only selected reusable code after careful review, if useful.
- No real patient data, no production deployment or real clinical AI in this project phase.
- Email OTP in development uses a local fake provider; real emails need a configured provider and may have usage limits or costs.
- **Dental Clinic** is the UI/project name. The name is generic and has not been checked for branding exclusivity.
