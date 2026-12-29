# Phase 6: Scheduling & Reception

Status: **complete, 2026-12-20. Nothing is committed, pushed or deployed.** Open decisions for the owner are at the end.

Baseline: commit `669a6f6` (Phase 5). The journey Booking → Confirmation → Check-in → Waiting → Doctor → Clinical visit → Completed already worked for the simple case. Phase 6 adds what happens when the day does not go to plan, and closes the gaps the audit found.

## Workflows

**Already there and kept (audit):** online booking with an email code, portal booking, reception booking, reschedule and cancel with a reason, working hours and breaks, patient search and registration with duplicate checks, identity check for online bookings, the doctor's queue, opening and signing a visit, roles.

| Area | What was added |
|---|---|
| Booking | Visit lengths per service (30–240 minutes). The times offered always fit the whole visit. A full day offers the next free times instead of a dead end. |
| Double bookings | The database refuses any overlap, for a doctor **and** for a patient. The answer says why (time taken, doctor away, patient already booked) and offers other times. |
| Reschedule | To another doctor as well as another day. A waiting patient moved to another day is no longer "checked in". |
| Time off | Doctors block their own days or hours. Reception does it for any doctor or closes the whole clinic. Booked patients are never moved automatically: they appear as "Appointments that need a new time". Changed working hours do the same. |
| Late and no-show | Minutes late are shown. No-show is offered after 15 minutes. A no-show who comes after all is checked in with "Arrived late", unless the time was given away. |
| Check-in desk | Find a booking by name, phone, patient ID or reference. Undo a wrong check-in (also undoes the patient record chosen with it). Refreshes every 20 seconds. |
| Waiting queue | One order for Reception and the doctor: the moment a patient is both due and here. "See first" for urgent patients. Waiting time and place in line are shown. |
| Send to doctor | Can be undone ("Back to waiting room") until the doctor has written something in the visit. |
| Visit handoff | The doctor can ask for a next visit when signing. Reception sees "Ready to leave", books it in one step and closes the visit. Whoever leaves without booking stays on the call list. |
| Doctor | Day and week view, waiting and late times, who is next, time off, room, visit lengths (clinical lead only). |
| Waiting list | For patients who want a time or an earlier one. The list shows the soonest free time that suits; booking it moves the existing appointment instead of adding a second one. |
| Follow-ups | One call list: new time needed, earlier days not closed, waiting list, next visits to book. Empty lists are hidden. |
| Patient portal | "I'm here" from two hours before a visit of today. Reception sees it and still checks the patient in, in person. |
| Emails | Confirmed, moved, cancelled, reminder the day before, and an invitation when a requested next visit is due. Only to people who booked online or agreed to reminders. No patient name, service or clinical detail in the text. |

## Decisions and reasons

- **Overlap rule in PostgreSQL** (exclusion constraints), because a check in code alone cannot stop two bookings at the same moment. Bookings and time off of one doctor also wait for each other (advisory lock), so a booking cannot slip unseen into blocked time.
- **Nothing moves by itself.** Time off and new hours only list the affected patients; a person decides and calls.
- **Emails go through an outbox table** saved with the booking. If the mail server is down, the booking still succeeds and the email is tried again, up to 5 times. Delivery is "at least once".
- **Check-in only on the day of the appointment.** Before, a booking of any day could be checked in.
- **Statuses were not extended.** Arrival, urgency, times and checkout are separate fields, so existing rules and reports keep their meaning.
- **Room is a label on the doctor**, not a bookable resource. Real chair scheduling only pays off when doctors share chairs.
- **Who may do what is unchanged:** Reception runs the desk and sees no clinical content; a doctor sees only their own schedule.

## Important files

- API: `Services/Scheduling.cs` (free times, conflicts, allowed status steps), `Services/Notices.cs` (emails), `Endpoints/SchedulingEndpoints.cs` (time off, visit lengths, waiting list, departures), `Endpoints/StaffEndpoints.cs` (appointment steps).
- Database: migration `20261220093809_SchedulingAndReception` (new tables `TimeOff`, `Waitlist`, `AppointmentNotices`).
- Web: `features/reception/queue.ts` (order and waiting times), `TimeOffPanel.tsx`, `ReceptionDialogs.tsx`, `pages/reception/ReceptionPages.tsx`, `pages/doctor/DoctorPages.tsx`.
- Tests: `ReceptionFlowTests.cs`, `src/test/reception.test.tsx`, `e2e/26-scheduling-and-reception.spec.ts`.

## Bugs fixed on the way

- A booking could be checked in on the wrong day.
- The same patient could be booked with two doctors at the same time.
- A cancellation in the portal at the same moment as a change by Reception ended in a server error.
- Confirming an online booking twice at the same moment could show "wrong code" although the booking existed. One booking request now always becomes exactly one appointment.
- Days on which the clock changes at midnight (Egypt, April) could not be opened.
- History and follow-up times used the device's time zone instead of the clinic's.
- Old unverified online bookings stayed in the follow-up list for ever.
- The profile page said that no messages are sent; it now says which emails are sent and when.

## Test results (2026-12-20)

| Suite | Result |
|---|---|
| Backend (`dotnet test`, real PostgreSQL) | 655 passed, 0 failed, 4 skipped (30 new) |
| Web (`vitest`), typecheck, production build | 327 passed, 0 failed (17 new); typecheck and production build clean |
| Browser end to end (Playwright on Edge, real API and database) | 55 passed, 1 failed in the last full run; all 7 new tests passed. The failed test (imaging speed) passed when re-run but fails now and then, see below |
| Migration on a temporary copy of the local development database | upgrade and rollback work; all 16 bookings kept |

The 4 skipped backend tests are the opt-in evaluations of the real local AI models; they were skipped before this phase too. Concurrency is tested with parallel requests: overlapping bookings, one patient with two doctors, booking against time off, the waiting list, and the same portal booking sent twice.

**The intermittent failure.** `19-imaging.spec.ts` requires an X-ray to be drawn in under 500 ms; in the last full run it took 517 ms. Over all runs of this test in this phase, 3 of 9 failed (517, 1074 and 504 ms), two of them with no other suite running; the latest run passed. A normal draw takes about 10 ms, with occasional stalls on this laptop's integrated graphics. Phase 6 did not change the image viewer, and the committed Phase 5 version stalls too (590 ms in 1 of 10 loads, measured side by side). The limit was left as it is, and the stall is not fixed.

To run the browser suite faster, set `E2E_STACK=1` for a second, separate stack (ports 5181 and 5374, database `dental_clinic_1_e2e`) and give each stack half of the specs.

## Limits

- **The local development database is not upgraded yet.** The migration runs by itself the next time the demo starts.
- **Emails were only tested with the development mailbox.** Appointment emails have not been sent through a real mail server.
- **The upgrade stops if active bookings already overlap.** That is deliberate, but such bookings must be moved first. The local development database has none.
- **No SMS or WhatsApp.** Both need a paid provider.
- **Times are in steps of 30 minutes.**
- **The waiting list looks two weeks ahead** and does not contact patients; Reception calls them.
- **Today, Check-in and the doctor’s queue refresh every 20 seconds**, not instantly.
- **"Clinic updates" in the portal profile is only a stored preference;** no such messages exist yet.
- **The first drawing of an X-ray sometimes stalls** for about half a second, once for a full second, on this laptop. This is older than Phase 6 and makes one imaging test fail now and then.

## Remaining work and owner decisions

Roadmap items for patients and reception that were outside this request and are **not** built: online forms and consent signing, secure messaging, more guardian management, and bookable chairs.

Needs your decision:
1. A local commit of Phase 6. `CLAUDE.md` and `MASTER_ROADMAP.md` still carry your own earlier uncommitted workflow rules.
2. Whether the doctor may call a waiting patient in directly. Today only Reception sends patients in, so this would change a role permission.
3. A mail server for real emails, and whether SMS is wanted at all.

## Gaps closed later (final mission, 2026-12-21, uncommitted)

The roadmap items listed above as not built are now built, with migration `20261221191143_PatientServices`:
- **Online forms and consent:** Reception asks for the health questions and chosen consent forms; the patient fills and signs them at home; the dentist reviews the answers into the medical history (nothing enters the record without that review); consent can be taken back, the signed copy stays. Consent wording is versioned and frozen once used.
- **Secure messaging:** patient ↔ desk or the dentist who saw them; never the Manager; passing on between desk and doctor; the email says only that something is waiting, and only to patients who switched on clinic updates (so "Clinic updates" is no longer just a stored preference).
- **Guardian and portal access:** Reception links a portal account after an identity check, with an optional end date; the patient sees who can open the record and can download it (FHIR R4).
- **Bookable chairs:** chairs per branch, a usual chair per dentist, two bookings never share a chair (database constraint), moving a booking to a free chair. Visit types (service durations) are editable.

Self check-in was already built in Phase 6 as "I'm here" in the portal; Reception still confirms the person and checks them in.

## Change (2026-12-25, uncommitted): optional patient email, no development mailbox
Owner request: remove the mailbox option and make the patient's email optional.

- **Online booking:** Dentist & visit → Date & time → Your details (name, mobile, **Email (optional)**) → **Review** → Confirm booking. No code step. A given email is checked for format, gets the confirmation and reminder emails when the server can send email, and still lets that address manage the booking in the portal.
- **Instead of the code, against filling the calendar:** at most 3 upcoming online bookings per mobile number (checked when the request starts and again at confirmation), and a per-address limit on starting bookings (`RateLimits:BookingPerMinute`, default 10). Confirmation stays idempotent and atomic.
- **Development mailbox removed:** `DevMailbox`, `/dev/mailbox`, `/api/dev/mailbox`, `Dev:Mailbox`, the on-screen hint, the launcher line and the `/dev` proxy.
- **Server without email** (the demo default now): patient sign-in and staff "Forgot password" say that email is not set up (`emailEnabled` of `/api/public/clinic`) instead of offering a code that cannot arrive. Booking works.
- **Automated tests:** `Email:Provider=Folder` saves each message as a JSON file. Only the E2E stack uses it (its folder is emptied at each run), and Production refuses it at startup (tested).

Decisions and reasons
- An unverified email is accepted risk, as the owner asked: a mistyped address gets the confirmation (no name or treatment in it) and could manage that booking in the portal. The email says the same.
- No migration: `BookingRequest.VerifiedAt` and `OtpChallenge.BookingRequestId` stay as legacy columns, so no data is deleted.
- The patient portal now needs an SMTP server even in the demo, because its sign-in code goes by email.

Files: `PublicEndpoints.cs`, `Program.cs`, `Email.cs` (`FolderEmailSender`), `CoreServices.cs`, `PortalEndpoints.cs`, `Entities.cs`, `appsettings*.json`; web `BookingWizard.tsx`, `SignInPage.tsx`, `AccountPages.tsx`, `LandingPage.tsx`, `BookPage.tsx`, `clinicClock.ts` (`useEmailEnabled`), `endpoints.ts`, `vite.config.ts`; `e2e/mailFolder.ts`, `e2e/helpers.ts`, `playwright.config.ts`; README, DEPLOYMENT, ARCHITECTURE, `start-demo.ps1`.

Tests: backend 785 passed, 4 skipped (new: no email or code needed, email kept, three-per-number cap incl. two requests side by side, folder provider, Production refusal). Web 438 passed (new `emailOff.test.tsx`), typecheck clean. E2E 2026-12-25 (a Friday): half A 30/30, half B 40/43, AI specs 6/6. The 3 failures are all in spec 26 and come from the date, not this change: they book Dr. Omar (off on Fridays) or Dr. Nada (off Fridays and Saturdays). A temporary copy of the main spec-26 journey with Dr. Layla passed, covering booking, the confirmation email, the portal and check-in. Demo restarted and checked: booking without email reaches Review, patient sign-in shows the notice, `/dev/mailbox` serves nothing.

Limits: the presentation shots `docs/presentation/05-…dev-mailbox-hint.png` and `06-dev-mailbox…png` still show the old mailbox until the presentation script is run again; older reports describe the mailbox as it was. Spec 26 fails on Fridays and Saturdays (seeded doctors off); not fixed here.
