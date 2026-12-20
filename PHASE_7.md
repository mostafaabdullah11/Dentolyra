# Phase 7: Specialties

Status: **implementation complete, 2026-12-20. Nothing is committed, pushed or deployed.** A dentist still has to review the form content before real use. Open decisions are at the end.

Baseline: commit `98bac50` (Phase 6).

## What the roadmap asks for

`MASTER_ROADMAP.md`, row 7: "Ortho, endo, implant, prostho, perio, paediatric and oral-surgery records with stages, measurements and follow-ups, built on Phases 2–4". Its listed blocker: "Clinical review of templates". Two items assigned to this phase elsewhere were added: the printed gum chart (`IMPLEMENTATION_STATUS.md`) and the side-by-side staging facts (`INNOVATION_BACKLOG.md`).

## How it works

The visit has a new optional step, **Specialist care** (step 5 of 8). The dentist starts one record per treatment, for example "Root canal treatment · 36", and continues the same record at each later visit. When the visit is signed, that day's entry is locked with it.

Every record has stages, its own form, the X-rays and photos of its teeth, earlier visits, a date to be seen again, and a status: continuing, completed or stopped (with a reason).

| Specialty | What is recorded | Where the rest of the system takes part |
|---|---|---|
| Endodontics | Tests, pulp and apical diagnosis, canals with working lengths, filling, healing | One click plans the treatment or marks it done on the chart and in the treatment list |
| Implants | Site, implant system, **lot number**, size, torque, stability, crown, yearly check | An implant cannot be signed without its lot number; stability is drawn over time |
| Orthodontics | Bite measurements, appliance, wires, aligners, retainers | No appliance is recorded before the plan is accepted; measurements are drawn over time |
| Prosthodontics | Crown, bridge, veneer, inlay, partial and complete denture; laboratory dates | Work that is not back from the laboratory appears in Follow-ups; a fitted bridge updates the chart |
| Periodontics | Diagnosis, stage, grade, treatment steps, home care | Attachment loss, pockets and bone loss on X-rays stand next to the form. **The dentist chooses stage and grade** |
| Paediatric | Who came along, guardian's agreement, behaviour, caries risk, treated primary teeth, space, injuries | Decayed, missing and filled teeth are counted from the chart; shows whether Reception has checked the guardian's identity |
| Oral surgery | Nine operations: assessment, consent, four safety checks, operation, healing | Biopsy results stay in Follow-ups until they arrive; a removed tooth updates the chart |

Also new:
- **Patient record → Specialist care:** stages, measurements over time, images, and every visit with its author.
- **Follow-ups → Specialist care:** overdue laboratory work, results and reviews first.
- **Next visit:** the date to be seen again is proposed to Reception when signing.
- **Printed gum chart:** one A4 page with a code that proves it is genuine without showing who the patient is.
- The timeline, the visit note and "Ask this record" include specialist care.

## Safety and access

- Nothing is diagnosed, staged or added to the treatment list automatically. Each needs the dentist's click and stays editable until signing. Phase 7 uses no AI.
- What is required depends on the stage. Missing items block signing, and each one links to its place in the form. Blank fields are never shown as "normal".
- Planned and performed surgery triggers the existing allergy and medicine alerts.
- Signed entries cannot be changed, even directly in the database. Corrections are amendments, as before.
- Only doctors with this patient in their care can open the records; Reception cannot. A draft is visible only to its author. Views and changes are in the audit log.
- A second open record for the same treatment and tooth is refused; the running one is offered instead.

## Decisions and reasons

- **One form engine, seven form definitions.** The server owns the forms and checks every value; the web client draws what it receives. A change by the reviewing dentist is an edit in one file, `SpecialtyForms.cs`.
- **Two tables** (`SpecialtyCases`, `SpecialtyEntries`), migration `20261220103921_SpecialtyRecords`. Charts, images, plans and amendments are reused.
- **Laboratory dates, not laboratory orders.** Orders belong to Phase 8.

## Bugs found and fixed on the way

All of these are older than Phase 7.
- **False "Changed elsewhere".** Two edits made during a slow save were sent together, and the doctor's own second save was refused as a conflict. Saves now go out one after the other.
- **A gum-chart reading could be lost** when keys arrived faster than the page could draw. This was seen with scripted typing only, at about 100 keys per second.
- **Backup check could fail while cleaning up**, when PostgreSQL was doing its own maintenance in the temporary copy. It now waits and tries again.

## Test results (2026-12-20)

| Suite | Result |
|---|---|
| Backend (`dotnet test`, real PostgreSQL) | 701 passed, 0 failed, 4 skipped (46 new) |
| Web (`vitest`), typecheck, production build | 362 passed, 0 failed (35 new); typecheck and production build clean |
| Browser end to end (Playwright on Edge, real API and database) | 64 passed, 0 failed (8 new) |
| Migration on a temporary copy of the local development database | upgrade, rollback and second upgrade work; all visits, bookings and patients kept |

The 4 skipped backend tests are the opt-in evaluations of the real local AI models, skipped before this phase too.

**The known intermittent imaging failure.** `19-imaging.spec.ts` requires an X-ray to be drawn in under 500 ms and failed 3 of 9 runs in Phase 6. In this phase it passed 9 of 9 (the full run and 8 repeats). Nothing was changed to fix it and the limit is the same, so it may come back.

## Limits

- **The forms are demonstration content.** Field lists, options, required items and value ranges were written by the developer, not by a dentist.
- **The local development database is not upgraded yet.** The migration runs by itself the next time the demo starts. The demo patients have no specialist records until you enter some.
- **Forms are in English only**, like the rest of the doctor's workspace.
- **Photos and X-rays are linked by tooth or type;** one image cannot be attached to one specific entry.
- **Fillings in a child's treatment list** must still be charted by hand, because the chart needs the surfaces.
- **Not built:** cephalometric tracing, implant planning in 3D, bookable laboratory orders, stock of implants.
- **An older backlog idea stays open:** a warning when two compared X-rays were taken at different angles. It is not part of the roadmap row.

## Owner decisions

1. A local commit of Phase 7.
2. Which dentist reviews the seven forms. This is the roadmap's own condition before real use.
3. Whether the guardian's identity check by Reception should be **required** before a child is treated. Today it is only shown.
