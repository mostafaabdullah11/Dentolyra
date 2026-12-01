# Dental Clinic — Claude Project Context

**Product name (exact): Dental Clinic.** English LTR. New isolated university project, exactly **Doctor / Reception / Patient** roles. Never change old DAWOOD repo `D:\clinical project`, its database, or its running processes. Never use real patient data.

Design references live under `design/` (specs, acceptance criteria U01–U15, prototypes). The HTML prototypes are fictional mockups, not the app.

## Current mandate
Phases 0–1 are done. The current instruction is to **complete all remaining phases (2–7) in one continuous task** without stopping between phases. Commit locally after each verified phase and continue. This replaces the earlier "one phase then stop" rule.

Stack: React + TypeScript (apps/web) / ASP.NET Core 10 (src/Clinic.Api) / PostgreSQL (EF Core, src/Clinic.Infrastructure). Simple modular monolith. Ports: web **5273**, API **5080**. Separate databases `dental_clinic_dev`, `dental_clinic_test`, `dental_clinic_e2e` (role `dental_clinic`).

Doctor-first UX: guided Diagnosis, medical history/allergy visibility, odontogram, safe draft/sign/amend flows. Enforce permissions on the server. Never weaken security or tests to make them pass. No Finance/Manager/Sales roles, paid services or real AI. Report honestly; never claim untested features work.
