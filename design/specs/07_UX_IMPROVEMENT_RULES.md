# 07 — UX Improvements and Creative Freedom

## Product direction
Brand and project name: **Dental Clinic** (exactly, no prefix). English LTR. Premium Medical (white / navy / teal); subtle tooth background only on public hero. **Doctor-first UX** matters most. Keep all three roles: Doctor, Reception, Patient. Human-centered, low-friction, simple and fast; no busy gradients or card clutter.

## Claude may improve proactively
- Reduce clicks, friction, and duplicate entry; prefer guided selection/chips to free-text for routine Doctor tasks while retaining optional nuanced notes.
- Make the next action obvious on each page and show helpful contextual guidance.
- Improve accessibility (keyboard, focus, semantics, contrast, screen reader labels) and mobile/tablet responsiveness.
- Add realistic empty, loading, validation, save, retry, error, unsaved-changes, session expiry, and success states.
- Improve component sharing, performance, perceived speed, layout consistency and implementation simplicity.
- Correct obvious UI bugs or confusing labels while preserving intent; document brief reasoning if change is material.
- Suggest optional enhancements in a short `UX_IDEAS.md`; keep speculative ideas out of Phase 0–7 unless needed for acceptance criteria.

## Claude must not change without approval
- Security / role-based access; patient linkage must never rely on name and phone alone.
- Clinician approval for published notes/prescriptions; no medical records revealed to unverified or wrong patient.
- Real medical decisions, diagnosis catalog, medication safety rules; never make autonomous diagnoses.
- Visit signing/audit integrity, booking concurrency, OTP requirements or clinical data model in a way that breaks specs.
- Project scope: NO Sales/Manager/Moderator role, Finance, real AI, SMS/WhatsApp automation, or production patients in V1.
- No unapproved cloud services, API keys, paid platforms or major library/framework upgrades.

## Real 3D odontogram (Phase 5)
Use a true interactive, optimised 3D model with doctor-validated FDI tooth mapping, zoom/rotate/select and an accessible 2D fallback. Check asset license; if a suitable licensed model is unavailable, report the constraint rather than claiming a static SVG is 3D.

## Quality bar
Each phase must have usable screens, connected tested behavior where relevant, responsive checks, permission tests, and honest traceability. The four current HTML previews are **visual/interactive mockups, not a unified working system**.
