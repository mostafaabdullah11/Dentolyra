# Dentolyra interface review

[Open the before and after comparison](comparison.html) · [Read the original audit](../../UI_UX_AUDIT.md)

The comparison covers 24 screens in English light mode on desktop and Arabic dark mode on mobile. Open a screenshot for its original resolution. The captures use fictional data from separate test runs. Appointment times, names in the queue, and amounts can differ. Desktop captures use the same width with heights of 900 px in the baseline and 768 px for the laptop review.

## What changed

The React application now uses the supplied Dentolyra logo and home page artwork. The public finder retains service, clinician and date selections. Workspaces share the same type, navigation, focus, field and status styles. The dashboard design gives priority to a clinical action, a person in the reception queue, the patient's confirmed appointment or the manager's outstanding work.

| Original finding | Implementation and evidence |
| --- | --- |
| F01 | Visit history wraps long values and approval attributions. [English](screens/history-en.jpg) and [Arabic](screens/history-ar.jpg) at 390 px. |
| F02 | The navigation drawer makes the underlying workspace inert, traps focus and restores it after Escape. Selecting a new route focuses its main content. All four roles have browser regression coverage. |
| F03 | Route and workspace names appear in the browser title with Dentolyra. Patient names stay out of the title. |
| F04 | The next clinical visit, queue, check-in search, patient appointment and management exceptions are easier to reach on phones. Completed and cancelled bookings remain available. |
| F05 | The question panel stays mounted. It opens by default on the timeline and collapses on a direct link to another record section. Identity, allergies and safety notices stay above it. |
| F06 | Billing, insurance, supply and settings selectors wrap within small screens. [Billing](screens/after-manager-billing-ar-dark-390.jpg) · [Settings](screens/after-manager-settings-en-1366.jpg) |
| F07 | Wide calendars, dental and periodontal grids show a cue when they can scroll. Visit selectors show a compact date, with the full comparison in the caption. [English chart](screens/chart-focus-en-1366.jpg) · [Arabic chart](screens/chart-focus-ar-dark-1366.jpg) |
| F08 | Stock links open the relevant low, expiring or expired stock filter and keep the selected branch. Unbilled work provides a labelled account action. |
| F09 | Account summaries adapt to the available space. Finance reports show the date range beside native date controls. [Profile](screens/after-patient-profile-ar-dark-390.jpg) · [Reports](screens/after-manager-reports-ar-dark-390.jpg) |
| F10 | The landing page uses the existing booking flow, a responsive hero and a floating finder. [Light](screens/public-home-en-390.jpg) · [Dark](screens/public-home-ar-dark-1366.jpg) |
| F11 | Booking validation focuses the first error or conflict and keeps entered contact data. Regression tests cover a missing time and missing patient name. |
| F12 | Simultaneous overview reads share an in-flight request for the current session. A delayed response produced one overview request. Branch-specific reads remain separate. Visit serialization is reused until the draft changes. |
| F13 | The supplied reference has named profile controls and an explicitly left-to-right chart container, including in Arabic. |
| F14 | The handoff distinguishes being sent to the doctor from an active draft and shows the file number by the next action. |
| F15 | The application module starts loading while the clinic clock is pending. In one controlled 1.5 second delay, the module download began at about 55 ms and ended at 79 ms. Mounting still waits for the clock and language setup. |
| F16 | Record navigation, the timeline, specialty history, viewer camera and motion effects respect reduced motion. |

## Shared visual system

The existing CSS entry point in `apps/web` loads `src/styles/tokens.css`, `base.css`, `components.css`, `layout.css`, `pages.css`, specialized module styles and `rtl.css`. Theme primitives flow through semantic custom properties to components. The existing locally licensed DM Sans and Noto Sans Arabic variable WOFF2 files supply the reference typefaces. Four-pixel spacing, 12 px controls, 20 px cards and 160–240 ms interaction timing keep clinical screens compact.

| Role | Light | Dark |
| --- | --- | --- |
| Workspace / sidebar | `#F6F7FC` / `#FFFFFF` | `#0D1018` / `#111520` |
| Surface / elevated / hover | `#FFFFFF` / `#F8F8FC` / `#F1F2FA` | `#161B27` / `#1D2332` / `#232B3C` |
| Primary / hover / focus | `#6045E9` / `#4930C7` / `#836AFF` | `#7455E8` / `#6546DB` / `#A594FF` |
| Action gradient at 115° | `#7254F4` → `#563BE2` | `#7656E8` → `#6045D8` |
| Heading / body | `#191A3C` / `#33344F` | `#F3F5FC` / `#DDE3F2` |
| Secondary / muted text | `#555773` / `#5C5D78` | `#B6BFD3` / `#99A5BD` |
| Border / input outline | `#E5E6F1` / `#8689A1` | `#2B3345` / `#697790` |
| Success / warning | `#107455` / `#8A5300` | `#5EDCB0` / `#F4C56B` |
| Danger / information | `#B93249` / `#1F6FC9` | `#FF879D` / `#80B5FF` |

Input outlines are stronger than decorative borders. White text over the light action gradient has 4.90–6.73 to 1 contrast at the endpoints. The dark action gradient gives 4.92–6.29 to 1. The hero and featured panels use the requested layered gradients. Dark service cards use six low-saturation tints with isolated illustration backgrounds. [Light services](screens/services-en-1366.jpg) · [Dark services](screens/services-ar-dark-1366.jpg) Diagnostic images, printed documents and clinical chart overlays retain separate palettes.

The primary website illustration and the dark tooth artwork come from the supplied Dentolyra reference. They are local WebP assets. No runtime dependency or external font service was added.

Updated controls include the logo, theme and language controls, sidebar, profile shortcut, alerts, search, page headings, statistics, cards, buttons, fields, radio choices, date controls, wizard steps, section selectors, dialogs, tables, overflow cues, calendar cells and chart tools. Shared tokens also style the states for alerts, skeletons, badges, tables, toasts and forms.

## Screens reviewed

This list separates the rendered screen inventory from the components changed for individual workflows. Each listed screen inherits the shared styles. There is no separate product frontend.

| Area | Rendered screens and record sections |
| --- | --- |
| Public | Home, booking, staff sign-in, patient sign-in, document verification, missing page |
| Doctor | Today, patients, schedule, follow-ups, messages, medicines, templates, team, terminology, consent forms, audit log, system, account, patient timeline, dental chart, periodontal chart, specialty care, visits, treatment plans, images, scans |
| Reception | Today, calendar, patients, check-in, follow-ups, messages, billing, insurance, supplies, account |
| Patient | Overview, appointments, messages, forms, care plan, images, prescriptions, bills, profile, booking |
| Management | Overview, reports, billing, insurance, expenses, team pay, supplies, settings, account |

The chart uses the existing FDI model and programmatic geometry. Labels scale in screen space and avoid overlapping each other. The camera adapts to a resized viewer. [Desktop 3D](screens/3d-en-1366.jpg) · [Mobile 3D](screens/3d-ar-390.jpg) · [Radiograph controls](screens/tiles-en-430.jpg)

## Verification

All captures and transactional browser checks used synthetic data and isolated development databases. The existing clinic environment was excluded.

| Check | Result |
| --- | --- |
| TypeScript, production build | Passed. Vite flagged the on-demand Arabic dictionary (562.13 kB) and 3D controls bundle (581.78 kB) before compression. No standalone lint script is defined. |
| React and unit tests | 522 passed across 41 files. Tests include duplicate tooth proposals, late responses after text edits, booking, patient access, printing and navigation. |
| Edge end-to-end suite | 87 of 88 passed together. The exception was a spoken tooth number. See the retest below. |
| Focused Edge checks after final styling | 11 passed. These include opening the correct account in each workspace, phone keyboard handling, form validation, stock links, header navigation, the chart, radiograph controls and profile names in the reference. |
| API integration tests | 51 passed in the reception, document, two-step authentication and operations suites. No skipped cases in this subset. |
| [Viewport results](viewport-checks.json) | 56 screens × 4 language and theme combinations × 12 widths. No page-level horizontal overflow in 2,688 measurements. Intentionally scrollable calendars and dental charts were checked separately. |
| Automated accessibility | 244 axe checks across app screens at 390 px plus the five home pages at 1366 px. Zero reported violations for the selected WCAG A and AA rules. The supplied reference had separate checks and profile name fixes. |
| Visual comparisons | 48 before-and-after pairs across 24 screens. Both sizes, the comparison switch and the detail images were opened in Edge. |

Widths were 320, 375, 390, 430, 768, 820, 1024, 1280, 1366, 1440, 1536 and 1920 px. The main sweep found clipping inside radiograph cards at 430 px even though the page width was correct. The revised controls passed checks across 15 widths and all four modes. The public header was also checked at 1151 and 1190 px. The final 3D captures loaded WebGL at 390 and 1366 px in English light and Arabic dark modes. The 2D chart retained left-to-right anatomical order and could scroll to both ends in all four modes.

### Integration with ongoing development

The same working tree contains the interface changes and the concurrent application work. The shared Arabic dictionary keeps the additional claim and invoice label. The reception appointment summary omits separators for missing contact information. The integration build and React suite used this combined tree. The backend for local development was compiled in a separate directory from the matching source, including the demo-month project, so the process does not lock the normal backend build output.

The running development instance returned HTTP 200 from its home page and database health check. Edge opened the doctor patient list, the reception and management insurance pages and each staff account. The patient signed in with a test code delivered to a local folder. The [home page](screens/current-development.jpg) and [patient care plan](screens/current-patient.jpg) were captured on that instance. The patient care plan was checked in Arabic dark mode at 390 px. No uncaught browser exception was recorded in this check. An Entity Framework warning during this check mentioned a first-row query without ordering or filtering. The warning did not identify a query, and the cause remains unconfirmed.

### Mobile navigation follow-up

When the sidebar is closed on a phone or tablet, the home screen displays the Dentolyra mark and the signed-in role. On other pages, the mark links back to that workspace and leaves room for the current page name. The profile row in the drawer opens the role's account or patient profile. The desktop account shortcut uses the same route.

All 14 browser tests in the language, accessibility and workspace navigation suites passed. The updated navigation passed the full 522-test frontend suite. The final adjustment shortened the role under the logo to leave more space at 320 px. A new build and the 49 app tests passed after that change. The running instance was checked again with four synthetic accounts. All four home screens were measured at 13 widths in both languages and both themes. The 19 mobile workspace comparisons use the updated header.

[Doctor](screens/doctor-home-ar-dark-320.jpg) · [Reception](screens/reception-home-ar-320.jpg) · [Patient](screens/patient-home-en-dark-320.jpg) · [Management](screens/manager-home-en-320.jpg)

### Workflows exercised

- Public booking with service selection, validation, authentication, verification and role permissions.
- Doctor queue, starting a visit, clinical alerts, charting, periodontal measurements, imaging, prescriptions, signing and the consent-based voice note review.
- Reception search, arrivals, handoff, appointment scheduling, billing and receipts.
- Patient appointments, treatment plan, portal records and messages.
- Management billing adjustments, expenses, reports, stock filters, account access and role restrictions.

### Speech review and remaining limits

The first full run transcribed the opening “36” in the synthetic WAV as “46”, so the assertion stopped at the preview, before confirmation. The same end-to-end test then passed in isolation, with the original recording, expected numbers and assertions. The dentist confirmed the selected proposals, and the test checked the saved draft again after reloading. This was one successful repeat. The cause of the recognition difference remains unresolved.

The UI warns when selected entries repeat a tooth number. It also discards late previews after edits. The warning does not detect a single plausible but incorrect number. The clinician still reviews the transcription and proposals before explicitly adding anything. No model or automatic number correction was introduced.

The viewport sweep and browser regression tests covered different revisions during this pass. Focused checks followed the final changes. Automated checks do not certify WCAG compliance. Physical phones, screen reader sessions and full cross-browser coverage were outside this run. The checks cover development data and do not validate clinical accuracy.

## Running locally

Use the existing project prerequisites and the synthetic development configuration in the [project README](../../README.md). From the repository root start the development API with `dotnet run --project src/Clinic.Api`. From `apps/web` run `npm.cmd run dev` and open [the development site](http://localhost:5274). Leave the live clinic on port 5273 untouched.

The visible brand is Dentolyra. The private package name, existing database and service identifiers, calendar event UIDs, account IDs, storage keys and API paths are preserved. Existing authenticator entries can retain the previous display label. Only new QR enrollment labels use the updated name.
