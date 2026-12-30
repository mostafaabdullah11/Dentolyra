# Phase 10: Production engineering

Roadmap: CI on a remote; dependency/security scanning; MFA (TOTP); performance and accessibility tests; monitoring; FHIR export foundations; staging environment. Done 2026-12-21 as far as possible without a remote or a host; uncommitted, nothing deployed.

## What was built

- **Two-step sign-in for staff (TOTP, RFC 6238).** Set up with any authenticator app (QR and key), 8 one-time recovery codes (hashed), a code cannot be used twice, switching off needs the password and a code, the clinical lead can reset it for a person who lost the phone (audited). The secret is encrypted with the file-vault key. `TwoStepEndpoints.cs`, account page.
- **CI, ready for a private remote** (`.github/workflows/ci.yml`): API build + integration tests on PostgreSQL, web typecheck + unit tests + build + `npm audit`, NuGet vulnerability check, gitleaks secret scan, container build that starts the staging stack and checks it answers, full Playwright run. `codeql.yml` (C# and TypeScript), `dependabot.yml`, `.gitleaks.toml`. **Not run yet: there is no remote.**
- **Monitoring.** `/metrics` (Prometheus text; off until `Ops:MetricsToken` is set, then only with that token; counts only, no patient data): requests and their duration by route, database up and size, active sessions, waiting and failed emails, time of the last verified backup, staff without two-step sign-in. `deploy/monitoring/prometheus.yml` and `alerts.yml` (clinic down, database down, no verified backup, server errors above 1 %, slow requests, emails stuck, many refused sign-ins). `/api/ops/status` and a **System** tab for the clinical lead (version, database, email, backups, AI, pending emails).
- **Nightly operations** (`src/Clinic.Ops/Nightly.cs`): encrypted backup, restore into a scratch database with row-count verification, retention; the result feeds the backup-age metric.
- **FHIR export foundations** (`FhirExport.cs`): a FHIR R4 JSON bundle of one patient (Patient, Practitioner, AllergyIntolerance, Condition, MedicationStatement, MedicationRequest, Encounter, ClinicalImpression, Procedure, Observation, ServiceRequest, Appointment, DocumentReference) for the doctor and for the patient in the portal ("download my record"), audited. Not validated against an official FHIR validator.
- **Staging environment** (`Dockerfile`, `deploy/staging/compose.yaml`, `Caddyfile`, `.env.example`): API + PostgreSQL + Caddy TLS, secrets required from the environment, demo data refused in Production. Images not built here (no Docker).
- **Rehearsal of the first production day** (`node deploy/rehearse.mjs`): release build as in the Dockerfile, Production mode on an empty database, first account, security headers, health, metrics, demo guard, nightly backup, restore into a new database and start on it, then a load check (`deploy/load.mjs`). Its own databases only, dropped at the end.
- **Performance and accessibility tests** in the normal suites: load check, imaging/3D timings (`19-imaging`, `06-mobile-and-3d`), axe accessibility and overflow per role and language (`29`).
- `DEPLOYMENT.md` covers configuration, TLS, proxy trust, first day, upgrades and going back, backups and restore, monitoring.

## Test results

See `FINAL_PROJECT_REPORT.md`.

## Real use on one computer (2026-12-29)

The owner ended the demo: the same project, the same database and the same address (http://localhost:5273) become the real clinic, with the clinic's own Gmail address.

**Switched on 2026-12-29 at 13:15**, 22 seconds after the old demo was stopped: a verified backup, then both migrations; all 8 patients, 18 appointments and 5 accounts are still there. Every page of the clinical lead opens without an error, and a restart works. The owner connected the clinic's Gmail address at 13:51: Google accepted it, and the test message and a waiting booking confirmation went out. At 13:55 the owner removed the invented data (*System → Start with real data*): a verified backup first, then no patients, appointments or accounts were left, and the email stayed connected. The owner created their own account the same afternoon. The list *Before your first patient* on the System page is for the day real work starts.

**What was built**
- **`start-clinic.ps1` / `stop-clinic.ps1`** replace the demo scripts, one of which could empty the database. Release build in Production mode, one program for website and API, own keys sealed for the Windows account, updates that go back by themselves, restore on a new computer. See `DEPLOYMENT.md`.
- **System page** for the clinical lead (`/doctor/system`): clinic email, backup now, recovery keys, from the demo to real data, and what a new clinic still has to decide.
- **Clinic email** (`ClinicMail.cs`): a Gmail address with an app password, tried before it is saved, stored encrypted, changed without a restart. When Google refuses it, the lead sees why; messages wait and one bad address never stops the others.
- **Emails** (`Letters.cs`) in Arabic and English, as text and HTML, with the clinic's address and phone. Never the patient's name, the service or anything clinical.
- **Bookings made by Reception** now reach the patient by email when the patient agreed at the desk (a tick next to the address). Until now only online bookings and portal accounts got emails.
- **Address and phone** of the clinic on the website, after a booking, in the portal and on every print. Many texts said "call the clinic", and the number was nowhere.
- **From demo to real** (`GoLive.cs`): only the clinical lead, with password and confirmation. A verified backup first, then everything invented is deleted in one transaction, everyone is signed out, and the owner creates the first account in the browser. It cannot be undone or repeated, and the demo can never be loaded into that database again.
- **Backups by the clinic itself** (`ClinicBackups.cs`): daily, before a database update and on request, each restored and compared.

**Decisions**
- The database keeps its name `dental_clinic_dev`: renaming it would add a risk and no benefit.
- The agreement to emails is never ticked in advance: an appointment with a clinic is health information.
- Development settings are refused on a database in real use. By default `dotnet run` uses `dental_clinic_demo`, `dotnet ef` the test database and `npm run dev` port 5274, so none of them reaches the clinic.

**Bugs found on the way**
- Two backups in the same second used the same scratch database; one failed.
- The restore tool in a published build could not start (missing library).
- Google hangs up after a refused sign-in. The first attempt with a real account therefore said "check the internet connection" instead of naming the address and the app password. Fixed the same day; the mail servers inside the tests now hang up in the same way.
- The browser wrote the saved sign-in address into the Gmail field. The form now names the address that belongs to the password, and an address that cannot exist is refused at its own field. Not checked in a browser with a saved password.
- In tall windows the summary was squashed to a line. In Reception's patient profile this hid the patient's name, number and date of birth.

**Tests** (final code, nothing failed)
- Build without warnings. Backend 997 passed, 4 skipped (the evaluations with the real AI model). Web 517 passed, typecheck clean.
- Browser: 88 passed in Edge, with the real AI and speech models, Arabic, the dark theme, phones and the WCAG checks.
- **The first real day** (`npx playwright test -c playwright.live.config.ts`), against the server as `start-clinic.ps1` runs it: a wrong app password is refused and the right one connects, a patient signs in with the emailed code, the demo is removed, the owner creates the first account, saves the recovery keys and enters address and phone, the first patient books and gets the email in both languages.
- **Rehearsed with `start-clinic.ps1`** on copies that were deleted afterwards: first start on an exact copy of the clinic's database (verified backup, then both migrations; every patient, appointment and account still there), update of a running clinic (22 s), an update that does not start (the previous version came back by itself), another backup folder, lost keys, restore on an empty computer. In the published build the AI assistant and speech recognition work on the graphics card.

**Limits**
- The clinic opens only on this computer. See *Limits* in `DEPLOYMENT.md`.
- Clinical texts still need their review before they are relied on: 57 medicine rules, Arabic medicine names, consent texts and patient explanations. Consent forms stay switched off until the clinic approves its own text.
- Which duties the Egyptian data protection law (151 of 2020) brings for this clinic is a question for a lawyer. No compliance is claimed.

## The clinic shown at work (2026-12-29)

The owner asked for the same clinic, filled as if it had been open for weeks, to show it to others: every specialty, every kind of patient, every role, with accounts to sign in. The clinic was still empty (no patient, visit or invoice; the owner's account and one booking of their own). No other database was made. A verified backup from before the filling is in `%LOCALAPPDATA%\Dental Clinic\Before the demonstration data`.

**What was built**
- **`tools/demo-month`** plays a calendar that begins with an opening on 1 November 2026 through the clinic's own API, in the same process, with a clock that can be set. Every step is done by the right person at the right minute: booking, moving, cancelling, checking in, the visit with its chart and signature, payment, insurance claims, laboratory work, stock, sterilisation, attendance, leave, pay, messages, forms and consent. Nothing is written around the rules of the clinic, and a refused step stops the filling.
- **Two months, not one:** a finished payroll, reports that compare two months, and treatments that take several visits (root canal and crown, implants, braces, dentures, gum treatment) need that long.
- **Ten dentists, each with another specialty** (the owner included), three people at the desk, a manager and somebody who has left. 472 patients, 850 visits, 697 invoices, 270 X-rays until today, and bookings for the weeks after. Seven patients have long stories worth showing; six mailboxes sign in to the portal with real emailed codes when `DEMO_MAILBOX` names a mailbox that can be opened.
- **X-rays drawn from each patient's own tooth chart** (JPEG and DICOM) and coloured 3D scans of both jaws, so chart, image and text of a visit agree.
- **`demo-today.cmd`** (double-click) plays the days since the last time, `demo-today.ps1 -Fill` fills an empty clinic once. The keys of the clinic go only to the tool. What happened is in `%LOCALAPPDATA%\Dental Clinic\demo\last-run.log`.

**Decisions**
- Filling works only in a clinic without a single patient, visit or invoice, and going on only in a clinic that this program filled. A clinic in real use is refused.
- The clinic goes back to the stage *Demo*: every page, print and letter says that the data is invented, and *System → Start with real data* removes all of it. The owner's own account goes with it, as before.
- The owner's account and bookings are never changed. The calendar leaves the time of existing bookings free. What somebody does by hand wins: that patient is left alone afterwards, and any other step that was already done is skipped.
- No password and no address of the owner is in the repository. Invented addresses end in `.test`, and the clinic never sends mail to such names. Letters of the played days are marked as handled and never sent.

**Flaws that only a full clinic shows** (fixed in the app)
- The patient's timeline said "Appointment status:" with nothing behind it when somebody arrived, was called in or changed the chair. Every step has its own words now.
- The portal greeted a parent with the child's name, and with several records nobody could tell whose next visit it was.
- An accepted treatment plan stayed "In progress" after its last step.
- The state of an insurance claim was cut off on a laptop screen, and long labels squeezed the values in summaries.
- The same planned step on several teeth filled a doctor's follow-up list line by line. It is one line now, with a number.
- The booking window and a new message at the desk know the first 50 names only. In a clinic with more patients the chosen one could be missing from the list, and nobody could see whom the booking was for. The chosen patient is now asked for by id and always stays in the list (`usePatientList.ts`).

**Mistakes in the tool that only rehearsals with the real script showed** (on a copy that was deleted afterwards)
- The script took finished drawing programs for failed ones, and the tool looked for the API's files next to itself.
- A cancelled visit put a receptionist at the desk after midnight. Their sign-in then ended in the middle of the next day, and the run stopped. Nobody works or writes at night any more (a test checks every step until March), and a sign-in is renewed after twelve hours.
- A step that somebody had already done by hand (a clock-in, a wage payment) would have stopped every later run.
- After a pause of weeks, so many reminders became due at once that the tool took them for letters it could not close. It stopped, and the script opened the clinic all the same. Letters are now closed after a refusal too, and with open ones the clinic stays closed.
- One patient, booked late in the evening, was to fill in a form before the booking existed. A test now checks the order of every patient's steps.
- The place in the calendar is also kept on the way, so that closing the window does not make the next run register people twice.

**Tests** (final code)
- Backend 1002 passed, 4 skipped (the evaluations with the real AI model). Two tests with a time limit failed while everything ran at once and passed alone. Web 522 passed, typecheck clean. Browser 89 passed in Edge; the first X-ray draw (limit 500 ms) failed once under load and passed alone.
- After the repair of the patient list (same evening): backend 1002 passed, 4 skipped; web 529 passed; browser 83 passed. Two browser tests ran out of time while everything ran at once and passed alone. The AI browser tests were not repeated.
- `DemoMonthTests.cs` plays days of the calendar against a real database: the rules hold, nobody works at night, an existing booking stays as it was, work done by hand wins, eighty reminders at once are closed, and a clinic that is not empty, was not filled by the tool or is in real use is refused.
- **Rehearsed with `demo-today.ps1`** on a copy of the clinic that was deleted afterwards: the filling (8,554 steps, none refused), changes by hand, then on to 10 January (1,811 steps) and 31 March (15,473 steps; the mistakes above were found here and corrected, and the end was played again). At last *Start with real data* on that copy with 1,253 patients and 2,796 visits: a verified backup, then nothing invented was left, in 78 seconds.
- **The clinic itself:** 8,562 steps, none refused, closed for eight minutes. All 13 staff accounts sign in, the one of somebody who left is refused, the owner's account, booking and mailbox are unchanged, no letter was sent, and pages answer in 10–160 ms.

**Limits**
- Everything is invented, the numbers of the reports too. The X-rays are drawings that show the viewer; they are not for diagnosis or teaching.
- The clinic's day stands still until `demo-today.cmd` runs again (the clinic is closed for some minutes). The calendar ends on 31 March 2027.
- The clinic's address and phone are empty on purpose. No results of the AI assistant are stored; it works live.

## Ready for Railway (2026-12-30)

- `deploy/railway/copy-clinic.ps1` and `variables.ps1`, steps in DEPLOYMENT.md.
- **Bugs in the never-built Dockerfile:** the type check of the web app needs test files outside the image, so the build would have failed; and hosts that build the last stage would have got the backup tool instead of the clinic.
- **Rehearsed on this computer:** the same build steps in a clean copy of the source, the data copied into a throwaway database (473 patients, 274 images, equal counts), then the program with Railway's settings: health, sign-in with a secure cookie behind a proxy, an X-ray opened with the moved key, about 200 MB of memory. The container itself is built for the first time on Railway.

## Limits and blockers

- CI, CodeQL and Dependabot are prepared. The owner created the remote repository on 2026-12-29; their results have not been checked here.
- **No Docker on this computer:** the images and the staging stack are written and rehearsed piece by piece, not run as containers.
- Single API instance assumed (rate limits and the AI queue are per process).
- Off-site backup copies and their schedule belong to the host.
- No penetration test or external security review; no compliance claim (HIPAA, GDPR or Egyptian law) is made.
