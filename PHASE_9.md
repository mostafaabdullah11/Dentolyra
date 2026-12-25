# Phase 9: UI/UX, Arabic/English, accessibility

Roadmap: design-system refresh; role dashboards; global search; quick actions; English/Arabic with RTL; tablet layouts; accessibility audit. Done 2026-12-21, uncommitted.

## What was built

- **Arabic and English everywhere.** A build-time step (`apps/web/i18n/extract.mjs`, `plugin.mjs`) finds every interface text in the source, so no screen can be forgotten; English stays the key and `src/i18n/ar.ts` holds about 6,000 Arabic texts. Server messages, fixed values (statuses, tooth surfaces, kinds) and sentences with numbers are translated too (`src/i18n/text.ts`). Arabic code is loaded only when chosen (142 kB gzip). `i18n/not-shown.json` lists the texts deliberately left in English (100: medicine names, audit codes, units).
- **Right-to-left.** Logical CSS properties throughout, `rtl.css` for the few mirrored drawings; the tooth chart, perio chart and 3D keep the dental (patient-facing) orientation in both languages. Dates, numbers and money follow the language.
- **Language switch** on every page (public site, sign-in, all workspaces); the choice survives reload and sign-in, and the arrow keys follow the reading direction.
- **Global search (Ctrl+K, "Find" in the top bar).** Patients (only those the role may see, through the same API), invoices (with `billing.view`), pages and sub-pages, and quick actions (register patient, book, walk-in, new message, new invoice…), keyboard first. Pressing Enter before the answer has arrived opens the first result once it is there.
- **Role dashboards** were already the landing pages (doctor queue, Reception "Today", Manager overview, patient home); this phase made them fit tablets and Arabic.
- **Tablet and phone layouts.** Tables become cards in narrow containers (container queries), the action column stays visible while scrolling sideways, two-column pages fold to one column below 1240 px (Reception desk below 1560 px), the side menu becomes a drawer below 1100 px, the phone top bar shows icons only.
- **Accessibility.** axe-core (WCAG 2.1 A/AA rules) on every page of every role in both languages: no findings. Fixes: contrast of cancelled events and perio labels, names of image tiles, tooth-image and scan links, focus trapping in full-screen perio and odontogram, explicit table roles, labelled scroll regions (`ScrollBox`), no horizontal overflow at 820 and 390 px.
- **Faster start.** Code split per workspace (`src/pages/chunk.tsx`, `staffPages.ts`, `doctorPages.ts`, `portalPages.ts`, `printPages.ts`): first load 79 kB gzip instead of the whole app; a stale chunk after an upgrade reloads the page once.

## Bugs found and fixed during the audit

- A typed but not added medicine or allergy was silently lost in the patient health form and in the doctor's history editor. The patient form now sends typed text with the answers; the history editor refuses to save until it is added or cleared.
- A patient who signed out and back in within a minute got no code (the resend wait also counted a code already used). The wait now applies only while the last code is unused; the hourly limit is unchanged.
- Staff screens promised an email to the patient for every message or form; the email goes only to patients who switched on clinic updates. Reception now sees when it will not go and is told to inform the patient.
- The Arabic example question "Which teeth have been treated?" was not understood by the record rules (Modern Standard Arabic "تم علاجها"); the rule was widened and a test checks all six examples give the same facts in both languages.
- On a phone, a long staff email pushed the team page a few pixels wider than the screen (found only in the full run, where earlier specs create such accounts); names and emails now wrap on narrow screens.
- A Promise returned from an effect crashed the whole page in the new Edge (only visible in the browser); avatar initials were being translated.

## Important files

`apps/web/i18n/*`, `src/i18n/*`, `src/start.tsx`, `src/pages/chunk.tsx`, `src/features/find/*`, `src/components/ui/{LanguageSwitch,ScrollBox,useFocusTrap}.tsx`, `src/styles/rtl.css`, `e2e/29-language-and-accessibility.spec.ts`, `src/test/{language,find}.test.tsx`.

## Test results

See `FINAL_PROJECT_REPORT.md` (one complete run of every suite at the end of Phases 9 and 10).

## Limits

- **The Arabic wording was written by an AI assistant.** It needs review by a native speaker and, for clinical words, by a dentist before patients use it. Emails stay English.
- **Automatic accessibility checks are not a certification.** No screen-reader user test or manual WCAG audit was done.
- Printed documents keep their bilingual layout; audit action codes, medicine names and units stay English on purpose.

## Design system 2.0 (2026-12-23, uncommitted)

Owner request: "enhance the UI/UX, make it the best, easy and right design". Approach: one token system, a dark theme, a calmer navigation, polish of the shared parts, and the defects found in a screenshot review of all 59 screens (every role, desktop, phone, Arabic).

**What changed**
- **Tokens v2** (`styles/tokens.css`): components use meanings (canvas, surface 1–3, ink, text, muted, primary, mint/sky/success/warning/error tints, shadows, focus ring, radii, control height, motion), never raw colours; 257 raw colours in 11 style sheets were converted. System fonts only (Segoe UI Variable), no download.
- **Dark theme**: Light / Dark / "Same as this device" (default) in the top bar, public header and sign-in pages (`ThemeSwitch.tsx`, `lib/theme.ts`, `public/theme.js` sets it before the first paint because the CSP forbids inline scripts). Every text colour was checked at ≥ 4.5:1 in both themes. Printed documents and the tooth cross-section stay on light paper; the 3D chart canvas stays light on purpose.
- **Charts per theme**: report series, the busy-hours heat map, the perio sheet and the new day bar have their own dark steps, each checked with the dataviz palette validator against its own surface. The month chart now fills its card.
- **Navigation**: the side menu is grouped (Workspace · Practice · Clinic administration · Explore) and folds to an icon rail on desktop (remembered per device; names as tooltips).
- **Shared parts**: buttons, inputs, cards, stat tiles, badges, tables (sentence-case headers; row headers become card titles on narrow screens), segmented controls, dialogs (blurred backdrop, sheet on phones), toasts, empty states.
- **Screens**: Manager "Appointments today" is one bar (finished → with the doctor → waiting → expected, did not come) with the numbers in words under it; the calendar shows free times only on hover or keyboard focus and stripes unavailable cells; the patient overview has icon quick links; upcoming visits have **Add to calendar** (a standard .ics made on the device: UTC times from the clinic time zone, 2-hour reminder, the title says only "Dental Clinic appointment" so a shared calendar shows no treatment).

**Defects fixed (screenshot review)**
- Report tables in narrow cards showed the row name as a grey upper-case box with orphaned values.
- "For 0 min" / "waiting 0 min" in the queue: now "Just started" / "waiting under 1 min" (a first wording, "just checked in", clashed with the "Checked in" status in E2E text searches and was changed).
- 34 "item(s)" texts (Manager alerts, prints, forms, search…) are real English plurals ("1 stock item expires", "2 coming bookings have no free chair. Move them…"); Arabic kept.
- The patient's "2 of 3" care-plan tile was not translated ("of 3 2" in Arabic).
- The record timeline filter called all images "3D scans": now "Images & scans".
- Header and footer gave the brand two different subtitles.

**Decisions**: no page-transition animations and no smooth scrolling (they hide content from axe and make every off-screen click wait for an animation); no web fonts (the registry is unreachable and system fonts render Arabic well); clinical drawing colours unchanged in light mode.

**Files**: `src/styles/{tokens,base,components,layout}.css` (rewritten), `pages/business/perio/section/scans/specialty.css`, `src/lib/{theme,calendarFile}.ts`, `src/components/ui/ThemeSwitch.tsx`, `public/theme.js`, `src/components/layout/{WorkspaceLayout,PublicLayout,navigation}.tsx`, `src/features/business/{ManagerPages,Charts}.tsx`, `src/features/reception/queue.ts`, `src/pages/patient/PatientPages.tsx`, `presentation/ui-tour.spec.ts` (screenshot tour, `TOUR_THEME=dark`), tests `src/test/{theme,calendarFile}.test.ts(x)`, `e2e/29` (dark-theme axe walk).

**Tests** (final code): typecheck clean; Vitest 436/436 (36 files); production build OK (also rebuilt by every E2E run); E2E 79/79: a clean run on mains power gave half A 30/30 (7.7 min) and half B 43/43 (13.6 min, incl. the new dark-theme axe walk), the AI specs 08/23/24/25 6/6 (24 re-run alone after the laptop slept mid-run). Earlier runs on battery were 3–4× slower and failed on timeouts and a suspended network (Windows "critical battery" sleep, in the system log), not on the code. Test changes: wording assertions follow the new plurals and wait line (`e2e/26`, `e2e/30`, `business`/`care`/`reception` unit tests), same strength; new: `theme.test.tsx`, `calendarFile.test.ts`, dark-theme walk in `e2e/29`.

**Limits**: the new Arabic texts (about 50) need native review like the rest; the dark theme is checked by axe on a sample of every role's screens and by the palette validator, not by a manual audit; screenshots were reviewed at 1440 px and 390 px only.
