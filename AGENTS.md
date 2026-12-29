# Dental Clinic frontend workflow

Apply these instructions to UI work in `apps/web`. Start with the user's task and the affected role. Read `PRODUCT.md` when present. Use the current implementation and tests to check older design handoffs.

## Combining the four skills

Give Doctor, Reception, Patient and Management equal priority. This supersedes the doctor-first preference in the original design brief. For a full audit, cover a complete task in each workspace and check handoffs between roles. Rank findings by impact on users, risk and frequency regardless of role.

For a full UI review, use the four skills below in order. For a focused change, use the relevant steps. Each skill lives in `.agents/skills/<name>/SKILL.md` relative to this repository root.

1. **impeccable** — Walk through the task from the user's perspective. Identify the next action, distractions and missing feedback. Use critique for usability and audit for technical checks.
2. **ui-ux-pro-max** — Look up relevant interaction patterns. On Windows, try `py -3 -B .agents/skills/ui-ux-pro-max/scripts/search.py "form errors" --domain ux`. Adapt suggestions to the existing UI and keep clinical behavior intact.
3. **web-design-guidelines** — Check the affected files against the bundled guidelines. Review keyboard navigation, focus, labels, contrast, validation, and loading and error states.
4. **vercel-react-best-practices** — Apply the React guidance that fits Vite. Check data requests, rendering and bundle costs. Measure performance before claiming an improvement.

Combine duplicate findings into one prioritized list. Include the role, task, evidence, file and line where possible, proposed fix and verification step. Distinguish observed problems from ideas. For an audit request, leave application code unchanged.

## Project constraints

- Use synthetic data. Preserve identity checks, role permissions, clinician approval, alerts, signing and audit history.
- The clinic at http://localhost:5273 (database `dental_clinic_dev`, folder `.clinic/`) is in real use. Never stop it, reset or seed its database, or try things there. Use the isolated test stack, or `dotnet run --project src/Clinic.Api` with `npm run dev` (port 5274, database `dental_clinic_demo`).
- Reuse shared components and `apps/web/src/styles/tokens.css`. Check light and dark themes, English and Arabic, and narrow layouts.
- Follow `apps/web/src/styles/rtl.css` for Arabic. Keep anatomical left and right fixed in tooth charts and imaging. Retain the accessible 2D alternative to the 3D chart.

## Verification after changes

From `apps/web`, run `npm run typecheck` and the relevant Vitest tests. Exercise changed workflows in the browser with synthetic accounts. For accessibility and language changes, run `npm run e2e -- 29-language-and-accessibility.spec.ts` with the project's isolated test stack. Report what was tested, what failed and any checks that could not run.
