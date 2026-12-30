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

## Design 3.0 and the medicines check (2026-12-27, uncommitted)

Owner request: the look of `design/Dentolyra-Enhanced` on the whole real app with every feature kept, a better dark mode, a finish that looks made by a person, decision support with real drug data, drug search, drug interactions and alerts.

**Look**
- **Same structure, new skin.** Every page, route and workflow stays; the tokens (`tokens.css`), shared parts and all style sheets follow the new design: white cards on a cool ground, violet for action only, DM Sans with Noto Sans Arabic. Both fonts are stored in the app (SIL Open Font Licence, licence files beside them), so nothing is loaded from the internet. The product name stays Dental Clinic.
- **Dark mode is new.** Neutral graphite instead of the violet-tinted panels of the design; the violet is lighter only where it is text or an icon. The 3D tooth chart, scans and their floating notes are dark too (in 2.0 they stayed white).
- **Rebuilt pages:** home (find a time by service, dentist and date; service pictures; dentists), booking (opens with that choice), sign-in and the other account pages, treatment plan, consent forms, record facts, terminology and the audit log (each entry in plain words).
- **Workspace bar:** find, theme, language, alerts, who is signed in with their role; a patient is greeted by name, not by email address.
- **Phones:** the top bar keeps the tools used most and moves the rest into the drawer; tables become cards, calendars and charts scroll inside their own frame, no page is wider than the screen.
- **Human finish:** no label above every title, no gradients or glow behind text, one accent, real pictures from the supplied design, sentence case, figures aligned, readable dates and times everywhere (also inside server messages).

**Medicines (rule-based decision support, never called AI)**
- **Real data.** 200 medicines (47 that dentists prescribe, the rest what patients already take) and 28 combined brands. 187 carry the sentences of their official US label (openFDA, public domain) and their class (NLM RxNorm/ATC); 13 are not on the US market and say so. 2,896 pairs in which one label names the other: 74 contraindicated, 518 to avoid, 2,304 with a caution. Labels as published on 2026-12-25.
- **Second source.** The last edition of the French national interaction guide (ANSM, September 2023), where no US label speaks or where the guide is stricter: in short, in our own words, with the page of the PDF. It is not updated any more, and the agency keeps the file online until 15 June 2027.
- **57 dental rules** give the usual clinical answer in one line for the pairs that matter at the chair (NSAID + anticoagulant, metronidazole + warfarin, miconazole gel + sulfonylurea, clarithromycin + simvastatin, adrenaline + non-selective beta blocker…). Tests prove that a label sentence or a statement of the guide supports each of them.
- **Checked against the guide.** All its 41 contraindicated and 145 "not recommended" pairs between a dental medicine and another one of the reference were compared with the app: every contraindicated pair gives at least *Caution* (27 *High*); of the others 77 are *High*, 60 *Caution* and 8 a *Note*; none is silent.
- **Read by eye:** all 74 contraindicated pairs with their sentences, and the product behind every label (route and form), because the same name can be a cream or an injection.
- **Same medicine or same group twice** (two NSAIDs, two penicillins, a combined brand and one of its parts), and **calcium, iron, zinc and antacids** with tetracyclines and quinolones, are found too.
- **Names as people write them.** Brand names of Egypt and Europe (Marevan, Brufen, Augmentin, Panadol, Rodogyl…) and 678 Arabic spellings, with or without the strength, also several medicines in one line. Other Arabic spellings of the same consonants are understood ("بنادول", "كالسيميت"). A misspelled name is a question, "Did you mean…", and counts as unknown until the doctor answers: two different medicines can look alike ("نيورل": Neuril or Neoral).
- **Allergies** are compared in the patient's own words, Arabic included ("بنج", "بنسلين"), also between penicillins and cephalosporins, with sulfites in anaesthetics with adrenaline, and with the clinic's own list. An allergy that the reference cannot place is named as *not compared*, never passed over.
- **Everything stays in the clinic.** The reference is a file inside the API: no internet, no account, no patient detail or medicine name leaves the server.
- **Where:** page **Medicines** (check up to 15 medicines, alone or with a patient's record; look up a label), the **Prescription** step (checked the moment a medicine is chosen, before it is added), **Check medicines** on the patient record, the medical history (current medicines are searched in the same list) and Ctrl+K.
- **Honest answers on screen:** a list with an unknown name never gets the green answer but "Not everything was checked"; a failed check never looks like a clear one; "nothing found" says it is no proof of safety; the source's own words are one click away. What the patient already takes together is shown apart from what the new medicine does.
- **Levels:** *High* (a reason is required to sign) only for the curated serious pairs, two NSAIDs, and labels that say "contraindicated" or "do not use"; *Caution* for "avoid" and manageable pairs; *Note* for a mention. Advice about aspirin always adds that heart aspirin is not stopped without the patient's doctor.
- A check with a patient's record is written to the audit log and is possible only for the doctor's own patients.

**Alerts:** a bell on every workspace page. Doctor: safety prompts of today's patients who are still to be seen, unsigned visits, health answers to read. Manager: the overview's list. Reception and patients: messages and forms waiting. A line goes away when its cause is dealt with; nothing is only "marked as read".

**Defects found and fixed in the screen review** (every role, both themes, both languages; 1440, 820, 390 and 360 px; about 120 screens by eye, all pages by two checkers that look for cut, squeezed or overflowing text and for English left in Arabic pages)
- *Dark mode:* the active view button and the hint on the 3D chart could not be read.
- *Arabic:* dots covered the text of "Recent history", icons and ornaments lay on names; one-sided spacing now follows the reading direction. Untranslated: single words in lists and tables, printed plan, invoice and receipt, record facts, AI and voice messages. "<" and ">" are written as words, commas are Arabic. A test now covers the texts.
- *Layout:* amounts broke over two lines ("EGP / 29,350.50"), cards touched, the footer floated on short pages, the gum chart was cut at laptop width, report tables made the phone page 72 px too wide, groups of fields had the browser's old frame. On phones the assistant card and the manager's list were squeezed beside their buttons, and the chosen tab of a long row was out of sight; on tablets four figures stood three and one.
- *Meaning:* "Checked in" and "With doctor" had the same colour; the manager's bell said "nothing" while the overview listed items; an entry date was shown twice; the manager's activity list did not say whose permissions were changed; the patient record offered "Start visit" for a visit that was already open, and to other doctors too; "Not Found" and "Forbidden" are now sentences that say what happened.

**Decisions**
- Interaction titles read "Ibuprofen + Warfarin: serious bleeding": the same in both languages, and a name that contains "with" (lidocaine with adrenaline) cannot be split wrongly.
- US labels were chosen because they are complete, free and machine-readable; licensed references (BNF, Lexicomp, Micromedex) are not copied.
- Interactions between two medicines that the patient already takes are not in the visit's prompts: they are not the dentist's prescription and would hide the ones that are. The Medicines page shows them, apart.
- Arabic spelling is corrected only for one long vowel. With two, "سبيركس" (Spirex) would have become "سيبوركس" (Ceporex), another antibiotic.

**Files:** API `Endpoints/{DrugEndpoints,ClinicalEndpoints,Business/ManageEndpoints}.cs`, `Services/{DrugInteractions,ClinicalSafety}.cs`, `Clinic.Infrastructure/{DrugReference.cs,DrugSpelling.cs,DrugData/{drugs,arabic-names}.json}`, `tools/drug-data/*` (rebuild the reference: `node tools/drug-data/build.mjs`, then run the backend tests). Web `features/{drugs,alerts}/*`, `features/business/{attention.ts,FiguresTable.tsx}`, `components/domain/{MedicineField,DidYouMean,LabelQuotes}.tsx`, `components/ui/Avatar.tsx`, `components/layout/AuthFrame.tsx`, `data/drugs.ts`, `lib/serviceArt.ts`, `assets/*`, `styles/{tokens,fonts,medicines,components,layout,pages}.css`.

**Tests** (final code): one run of everything, one suite after the other, nothing failed: build without warnings; backend 984 passed (4 skipped: the evaluations with the real AI model); web 500 in 39 files, type check and production build clean; browser tests 82 (30 + 38, language, accessibility and dark mode 8, local AI 6).
- *New:* `DrugReferenceTests.cs`, `FrenchGuide.cs`, `DrugApiTests.cs`, `medicines.test.tsx`, `audit.test.ts`, `e2e/31-medicines-and-alerts.spec.ts`.
- *Changed to follow the design, not weakened:* on a phone "Sign out" is in the drawer (`e2e/helpers.ts`, 06); the activity list is checked for who changed what for whom (28).
- *Speed:* the manager's activity report answers in 0.13 s the first time, then in about 0.02 s.

**Limits**
- **The 57 rules, their levels and the Arabic medicine names need review by a dentist and a pharmacist** before real use; the new Arabic (824 texts added, 52 changed) needs a native speaker and a dentist.
- The labels are American and the guide is French, of 2023: names, strengths and advice can differ in Egypt. Doses, kidney and liver function, pregnancy and children's doses are not checked (the label text is shown to read).
- 200 medicines are the common ones, not all; everything else is reported as not checked. The 13 without a US label (etoricoxib, lornoxicam, tenoxicam, aceclofenac, nimesulide, flucloxacillin, cefradine, spiramycin, acenocoumarol, gliclazide, vildagliptin, bromazepam, zinc) are compared by their group, the other labels and the guide, and the screen says so.
- The pictures of dentists and the smiling patient come from the supplied design and are examples, not staff; the public page says so. `public/tooth-3d.webp` is no longer used and was left in place.

## Prescribing without typing (2026-12-30)

- **Usual prescriptions as cards:** what the doctor signed for at least two patients in the last year fills in medicine and instructions with one press. A doctor with fewer than three such lines sees what the clinic writes for three patients or more. Typing a medicine narrows the cards to it.
- **Instructions with buttons:** strength, amount, times, food or sleep, days. The text appears at once and stays open to change; words added behind it are kept, and a text typed by hand is never overwritten. Enter adds the line. The record stays English, the buttons are translated.
- **Safety:** only lines from patients of the same age group (under 12, 12–17, adults), and none with a body weight in them. A usual medicine that would raise a serious alert for this patient is named as "Not offered". The check before adding and at signing is unchanged. Nothing is suggested that no doctor of the clinic signed before.
- **Files:** `Prescribing.tsx`, `directions.ts`, `VisitSteps.tsx`, `GET /api/doctor/prescriptions/usual` in `DrugEndpoints.cs`.
- **Tests:** `UsualPrescriptionTests.cs`, `medicines.test.tsx`, E2E 33. Backend 1004 passed, 4 skipped; web 533 passed; the browser tests that prescribe (01, 10, 14, 31, 33) passed.
- **Limits:** a dentist still has to review doses; the reference does not check them. The Arabic words of the buttons need a native reader.
