# Dental Clinic | UI and UX audit

**Phase 1 · 29 December 2026 · platform-upgrade · 6c4f2bd**  
Review scope includes the React application and [Dentolyra Enhanced](design/Dentolyra-Enhanced/Dentolyra-Enhanced/README.txt). All observations use synthetic data. Changes below are proposals awaiting approval.

## 1. Executive summary

**Retain the existing design system. Fix how people reach their work on small screens.** The application already uses much of Dentolyra’s visual language. Its strongest improvements over the prototype are actionable queues, permission-aware navigation and explicit clinical status. The biggest opportunity is to give the active task the same prominence that Dentolyra gives its current-visit card.

**Implementation integrity passes with reservations.** Shared forms, tables, status indicators and theme tokens give the product a coherent identity. The shared navigation, narrow-screen summaries and nonwrapping labels also repeat problems across roles. No blocking failure was observed in the main journeys. The audit found three high-priority issues in the app and one in the design reference.

| Decision | Evidence |
|---|---|
| Fix populated records first | At 390 px the Visit details page grew to 397 px in English and 431 px in Arabic. The same view fitted a fresh database. |
| Fix shared navigation once | Keyboard focus went behind the open drawer in all four roles. The browser title also stayed “Dental Clinic” across distinct pages. |
| Give time-sensitive work more space | The first Doctor and Reception cards can be a completed appointment. The patient’s confirmed time and the manager’s exceptions sit below large summary blocks. |
| Adopt Dentolyra selectively | Bring forward the current task and compact booking form. Retain the application’s real permissions, patient identifiers, clinical controls and accessible chart fallback. |

**81 of 82 existing browser tests passed** in 7.8 minutes. The failing test was reproduced independently against the populated test database. The [coverage appendix](docs/ui-audit/coverage.md) lists all 82 results, 210 source files, page measurements and 164 prototype variants. The separate offline gallery includes 307 screenshots. The 31 images linked from this report are stored with it.

## 2. Scores and method

| Impeccable dimension | Score | Basis |
|---|---:|---|
| Accessibility | 2/4 | Good labels, keyboard patterns and automated checks. Hidden focus and indistinguishable page titles affect every workspace. |
| Performance | 2/4 | Effective route splitting. Startup waits for a network call. Several additional costs warrant measurement. |
| Theming | 3/4 | Both themes broadly consistent. Long mixed-language values and motion exceptions need work. |
| Responsive design | 2/4 | Fresh-state pages fit. Populated Visits fails and some narrow task switchers hide options. |
| Implementation integrity | 3/4 | Shared components and meaningful status language. Important exceptions recur across screens. |
| **Total** | **12/20** | **Acceptable, with significant work before release** |

Each dimension has equal weight. 0 means absent or unusable, 1 means major recurring failures, 2 means partial coverage with significant gaps, 3 means generally effective with limited gaps, and 4 requires strong evidence across states and devices. Bands are 0–5 critical, 6–9 poor, 10–13 acceptable, 14–17 good and 18–20 excellent. High-priority issues cap the rating at acceptable. These are reviewer judgments, not a certification or a percentage of satisfied users.

**Evidence key.** Observed means a screenshot, interaction or measured result. Source means the implementation establishes a pattern, with its impact still to verify where indicated. Proposal means a design hypothesis. P0 blocks completion, P1 materially impairs a task or accessibility, P2 creates avoidable friction, and P3 is polish. Counts refer to the unique findings in section 5, including the reference-only issue. Paths with line numbers below are relative to `apps/web/src` unless specified.

**Coverage.** The existing Playwright suite ran against a production Vite build, ASP.NET Core and an isolated PostgreSQL test database in Microsoft Edge. A second isolated stack covered 55 app states and 10 reference states, in English light and Arabic dark, at 1366, 820, 390 and 320 × 900 CSS pixels. That is 520 layout samples. A separate 390 × 844 sweep checked width and direction across all 41 prototype paths in each of four language/theme directories. The in-app browser was unavailable. Edge ran via the project’s test runner. Screenshots represent browser viewports, not physical devices.

### Usability review

A separate review uses ten usability heuristics scored 0–4, where 0 indicates a serious failure throughout and 4 indicates consistently strong support. **25/40** is a baseline for comparing a future design against the same journeys. Keep this separate from the technical score.

| Heuristic | Score | Evidence |
|---|---:|---|
| Visible status | 2 | F14, a handoff and an active draft can sound alike. |
| Familiar language | 3 | Recognizable appointments, treatment and billing labels. Use precise handoff wording. |
| User control | 3 | Reschedule, dismissal and recovery work. F02 interrupts keyboard navigation. |
| Consistency | 3 | Shared controls and theme tokens, with exceptions in mobile navigation. |
| Error prevention | 3 | Booking conflicts, draft protection and signing checks have test evidence. |
| Recognition | 2 | F06 hides the last choice. F08 requires finding the right stock list again. |
| Efficiency | 2 | Keyboard Find works, but F04 and F05 put common tasks behind supporting content. |
| Visual hierarchy | 2 | The same large summaries precede four different priority tasks. |
| Error recovery | 3 | Slot alternatives and draft restoration work. F11 needs keyboard validation. |
| Contextual help | 2 | Useful explanations, but search hints truncate and secondary help can precede the requested chart. |

## 3. Four workspaces, equal priority

| Workspace | Journey exercised | What worked | First design change to test |
|---|---|---|---|
| Doctor | Receive the checked-in patient, review history, save and reload a draft, chart a finding, prescribe, sign and amend | Review and signing controls persisted. Medication warnings and chart interaction passed. | Place the active visit and file number beside the queue filter. Let a chart deep link reach its chart immediately below identity and safety messages. |
| Reception | Verify an online booking, link the portal in person, check in, hand off, see completion, bill and issue a receipt | Shared status, schedule conflicts, waiting list and payment handling passed. | Start with patient lookup and actionable arrivals. Keep completed appointments available in a clearly labelled view. |
| Patient | Book a slot, sign in by code, view only shared care, complete forms, exchange messages and export | The booking and portal access boundary held. The care timeline distinguishes completed and planned items. | Put the confirmed date, clinician, status and appointment actions ahead of historical counts. |
| Management | Review overview and reports, record an expense, handle a refund or correction and revoke a permission | Manager tests passed for finance and restricted clinical access. | Place urgent exceptions beside the financial summary. Carry the chosen exception into a filtered destination. |

**Handoff evidence.** [Test 01](apps/web/e2e/01-golden-path.spec.ts) followed one booking through Reception, Doctor, completion and the Patient portal. [Test 28](apps/web/e2e/28-practice-management.spec.ts) exercised billing, receipts, adjustments, management reporting and access separately. These are connected responsibilities tested in two scenarios. There was no claim that the same invoice passed through every role.

| Doctor | Reception | Patient | Management |
|---|---|---|---|
| ![Doctor queue on a phone](docs/ui-audit/doctor-home-en-390.jpg) | ![Arabic reception desk](docs/ui-audit/reception-home-ar-dark-390.jpg) | ![Patient next visit](docs/ui-audit/patient-home-en-390.jpg) | ![Arabic management overview](docs/ui-audit/manager-home-ar-dark-390.jpg) |

## 4. Page-by-page review

The tables pair observations with proposed improvements. Each row refers to the register in section 5. Where tests passed and no specific defect was verified, the last column is a regression check or an idea to test. Page heights describe these particular records. Length by itself is not a defect.

### Doctor

| Page or flow | Evidence and design direction | Finding |
|---|---|---|
| Today | [Desktop](docs/ui-audit/doctor-home-en-1366.jpg) pairs queue and next patient well. At [820 px](docs/ui-audit/doctor-home-en-820.jpg) cards take two rows. On phones the first row is completed. Promote Start or Resume with file number. | F04 |
| Patients and record timeline | Search leads to identity and alerts. The seeded timeline was 8,137 px tall at 390. Provide a direct jump to selected record content and preserve the current filter. | F05 |
| Chart and periodontal history | Two 604 px charts and a 680 px sheet each have 298 px visible on phones. Preserve scale, label the scroll region and show which side is offscreen. | F07 |
| Visit details | Populated history spills beyond the viewport in both directions. Keep approval attribution, complaint, assessment and plan fully readable. | F01 |
| Specialty, plans and explanation | Specialty and signed treatment flows passed. Keep the active case, consent state and selected tooth together. Put the selected section before optional questions. | F05 |
| Images, comparison and 3D scans | Viewer, registration, comparison, sharing withdrawal and phone tests passed. Retain explicit side labels, source dates and keyboard methods. | F07 |
| Visit editor, diagnosis, AI, charting, prescription and signing | Reload, offline recovery, clinician approval and signing safeguards passed. Profile large drafts before changing saves. | F12 |
| Schedule, follow-ups and messages | The day schedule reached 4,217 px on mobile. Offer a jump to the next actionable slot. Retain day/week context and the selected conversation. | F04 |
| Medicines and lookup | The alert and lookup journey passed. Preserve source labels, the acknowledgement reason and distinction between a search and a patient-specific check. | F03 |
| Templates, team, terminology, consent forms and audit | Retain role-specific access. Give each route a unique title. Keep filtering reachable on long terminology and audit lists. | F03 |
| Account | Retain session and password controls. Restore visible focus after drawer navigation. | F02 |

### Reception

| Page or flow | Evidence and design direction | Finding |
|---|---|---|
| Today | [Tablet](docs/ui-audit/reception-home-en-820.jpg) shows the handoff button in context. The English phone page reached 3,337 px. Lead with waiting and expected patients, preserving chronological access. | F04 |
| Check-in and walk-in | [Phone search](docs/ui-audit/reception-check-in-en-390.jpg) starts below four counters. The placeholder cuts off the booking-reference hint. Move search up and display supported identifiers outside the field. | F04 |
| Calendar, reschedule and time off | The [daily board](docs/ui-audit/reception-calendar-en-390.jpg) is 640 px wide in a 346 px region. Keep the comparison grid and offer a visible single-clinician alternative. | F07 |
| Patients, registration and portal linking | Preserve the in-person identity check and explicit status of unverified bookings. Keep the record and booking identifiers visible after navigation. | F03 |
| Follow-ups, waiting list and messages | Cancellation reassignment passed. Preserve the selected date or conversation when returning from a detail view. | F03 |
| Billing, patient account, invoice and receipt | The last billing list falls outside the phone viewport. Preserve payment history, confirmation and receipt actions. | F06 |
| Insurance, supplies and account | Keep permission-specific actions and make all sections reachable from a narrow screen without guessing a swipe. | F02, F06 |

### Patient

| Page or flow | Evidence and design direction | Finding |
|---|---|---|
| Overview | Three count cards occupy two rows. A person with an upcoming appointment sees Book a visit before their confirmed time. Put the confirmation first when present. | F04 |
| Appointments and authenticated booking | [Arabic appointments](docs/ui-audit/patient-appointments-ar-dark-390.jpg) distinguishes reschedule, calendar and cancellation. Keep the appointment reference and cancellation confirmation. | F04 |
| Messages and forms | Intake, review, communication and consent tests passed. Keep the recipient or linked patient visible during submission and failure recovery. | F03 |
| Care plan and prescriptions | [Care milestones](docs/ui-audit/patient-care-plan-en-390.jpg) use words and status markers. Keep the sharing boundary explicit when adding a next action. | F04 |
| Images and shared comparisons | Withdrawal of sharing passed. Preserve read-only context, side labels and the route back to all shared images. | F07 |
| Bills | Keep balances, credits and receipts distinct. Verify full currency strings and long identifiers in both directions. | F09 |
| Profile, guardian access, preferences and export | The [320 px Arabic profile](docs/ui-audit/patient-profile320.jpg) leaves very little padding on personal details. Test longer emails and linked names. | F09 |

### Management

| Page or flow | Evidence and design direction | Finding |
|---|---|---|
| Overview | [Desktop](docs/ui-audit/manager-home-en-1366.jpg) separates money and work well. On phones, raise urgent actions. Low and expiring stock lead to the same destination. | F04, F08 |
| Billing, invoices, accounts, receipts and corrections | [Day’s money is offscreen](docs/ui-audit/manager-billing-en-390.jpg) with no visible continuation label. Retain the audit trail and refund reasons. | F06 |
| Insurance and expenses | Review claim state and amount together. Keep date, category and receipt data in context when cancelling an expense. Verify focus after save. | F02, F03 |
| Team, attendance, payroll and payslips | Preserve permission filtering and pay period context across sections and print views. Test keyboard access to every section. | F06 |
| Lab, stock, sterilisation and equipment | Link each overview warning to the corresponding filtered list. Keep batch, expiry, due date and equipment status explicit. | F08 |
| Reports | [Arabic dark report](docs/ui-audit/manager-reports-ar-dark-390.jpg) displays EGP, negative values and native date boxes. Confirm the selected date range in localized text. | F09 |
| Settings, branches, chairs, people and prices | The [section selector](docs/ui-audit/manager-settings-en-390.jpg) cuts a label. Keep the unpriced-treatment warning above the list. | F06 |
| Account | Use the same drawer, Escape and route-focus acceptance checks as the other three roles. | F02, F03 |

### Public and cross-role surfaces

| Surface | Observation and proposed check | Finding |
|---|---|---|
| Landing and finder | The primary booking link is visible. Only the top of the finder fits at 390 × 900. Borrow the prototype’s compact form placement. | F10 |
| [Booking](docs/ui-audit/public-book-en-390.jpg), sign-in, OTP and verification | Staff and patient sign-in have distinct controls. Test first-error focus and retained input through each step. Use route-specific page titles. | F03, F11 |
| Error, forbidden and unknown routes | The unknown route was rendered. Check permission-denied and exception recovery separately. Keep a safe route back to the correct workspace. | F03 |
| Print views | Prescription, visit summary, periodontal and receipt workflows have test evidence. Review all nine print routes separately for bilingual wrapping and page breaks before print changes. | F09 |


## 5. Prioritized findings and design-system decisions

**16 findings across both artifacts** · P0 **0** · P1 **4** · P2 **9** · P3 **3**. F13 applies only to the prototype. Each ID is counted once even if the pattern affects many pages. An observed symptom can have a proposed cause. No style changes were made to prove a remedy.

### High priority

**F01 · P1 · Observed · Doctor Visit details lose horizontal space when populated.**  
`pages/doctor/DoctorPages.tsx:312,424–485`, `styles/pages.css:327–329,408`, `styles/components.css:150–153`. With an approved note and longer visit content, the draft status and part of the attribution sit beyond the card. On the Arabic screenshot the edges of several values disappear. The timeline grid, label/value pairs and nonwrapping approval badge are likely contributors. Allow the attribution to wrap, bound grid tracks to available width, stack labels over long values on phones and keep the clinician’s full name available. Never hide overflow as the fix. Require a populated fixture with both draft and signed entries.

| English · 397 px content in 390 px | Arabic · 431 px content in 390 px |
|---|---|
| ![Visit card extends beyond its right edge](docs/ui-audit/history-en.jpg) | ![Draft status and attribution cut off at the left edge](docs/ui-audit/history-ar.jpg) |

**F02 · P1 · Observed · Keyboard focus escapes the open workspace drawer.**  
`components/layout/WorkspaceLayout.tsx:84–106,165–178,216` and `styles/layout.css:134–141`. At 390 × 844, open the menu and Tab from its first link. Focus reached the covered Open menu button after 17 presses in Doctor, 14 in Reception, 13 in Patient and 13 in Management. The drawer was still open. Escape restored focus correctly. After selecting a link the active element became the document body in all four samples. [Patient drawer](docs/ui-audit/patient-focus.jpg) · [Manager drawer](docs/ui-audit/manager-focus.jpg). Use the existing focus containment approach, make the covered region inert while open, provide a visible close control, return focus on dismissal and move focus to the destination heading or main after navigation. Test forward and reverse tab order, Escape and resize.

**F03 · P1 · Observed · Different tasks share one browser title.**  
`apps/web/index.html:10` and `App.tsx:90–110`. Booking, the four workspace homes, Appointments, Billing, Patients and Appointment calendar all reported “Dental Clinic”. A user looking through open tabs or browser history cannot distinguish tasks. Set a localized title from route metadata, for example “Appointments · Patient portal · Dental Clinic”. Exclude names, record numbers and diagnoses. Check direct links, language changes and browser history.

**F13 · P1 · Observed in Dentolyra only · Profile links lose their accessible names.**  
`design/Dentolyra-Enhanced/Dentolyra-Enhanced/assets/css/portal.css:81` hides the account text below 1240 px. At 390 the initials are hidden from assistive technology as well. Axe flagged `a.me` on Reception dashboard and queue plus Patient dashboard and appointments in both tested variants. Give the link a stable localized name such as “Profile and settings”, independent of avatar text. Do not import this markup into the app.

### Medium priority

| ID | Evidence and location | Proposed remedy and acceptance |
|---|---|---|
| **F04 · P2** | **Observed, all roles.** Four summary cards precede the Doctor and Reception queues. Reception search begins around y=684 and the first action falls below the viewport. The Patient appointment starts around y=569. Management’s exceptions follow four monetary totals. `DoctorToday.tsx:62–71`, `ReceptionPages.tsx:124–135,423–434`, `PatientPages.tsx:157–168`, `ManagerPages.tsx:60–81`. | Use a compact summary and one relevant next task. At 390 × 844 show the next eligible task or lookup in the first viewport. Preserve access to all totals and completed items. Keep search hints visible outside short fields. |
| **F05 · P2** | **Observed, Doctor.** On the [Arabic chart deep link](docs/ui-audit/doctor-chart-ar-dark-390.jpg), the question panel fills the remaining first viewport after patient identity and allergy status. `pages/doctor/DoctorPages.tsx:239–300`. | Move optional questions into a disclosure or secondary area. Keep identity and safety above the chosen view. A chart link should expose its heading and first control without traversing the entire question list. |
| **F06 · P2** | **Observed, Management and Reception.** Billing has 437 px of English or 406 px of Arabic options inside 348 px. “Day’s money” is offscreen. Settings uses 492 or 479 px. `features/business/BillingPages.tsx:72–83`, `styles/business.css:7–9`. | Provide a labelled compact selector or wrapping navigation. Keep the current section and all available options discoverable with touch and keyboard. Retain URL state and permission checks. |
| **F07 · P2** | **Observed, Reception and Doctor.** The calendar cuts into the next clinician’s column. At 820 the chart comparison selects truncate clinicians in both languages. The [prototype](docs/ui-audit/design-doctor-dental-chart-ar-dark-820.jpg) partially hides tooth 18 at the leading edge. `ReceptionPages.tsx:240`, `features/chart/PatientChartView.tsx:91–112`, `components/domain/ToothChart.tsx:118–162`. | Keep genuine two-dimensional structures scrollable. Show a clear scroll cue and labelled alternative, allow full comparison captions to wrap and keep orientation labels visible. Verify access to both ends. |
| **F08 · P2** | **Observed and source, Management.** Low stock and upcoming expiry both say Stock and navigate to the same unfiltered location. The To bill list uses the patient name as the account link. `features/business/attention.ts:23–24` and `BillingPages.tsx:98–115`. | Deep-link to the matching stock filter with branch context. Give invoice work an explicit Open account action beside the patient identifier and amount. Verify targets for both permissions and both languages. |
| **F10 · P2** | **Observed, public entry.** At 390 × 900, the app shows only the first finder field. The reference fits service, dentist, date and Find a time. The current primary booking link still works. `pages/public/LandingPage.tsx:38–74`. | Move the finder higher by shortening the illustration area on phones. Preserve service and clinician preselection, the booking shortcut, and readable labels. Compare first-time completion with the existing flow. |
| **F11 · P2** | **Source, booking.** The step validator sets errors and returns. The shared field associates its hint and error, but there is no explicit focus transfer in this path. `features/booking/BookingWizard.tsx:90–101`, `components/ui/Field.tsx:19–26,52–60`. Screen reader impact remains untested. | Move focus to the first invalid control or a linked summary after submission. Preserve typed values, identify the correction and announce slot conflicts once. Verify keyboard and screen-reader behavior. |
| **F14 · P2** | **Observed, Doctor and Reception.** The same synthetic appointment reads “With doctor” and “Just started” while Doctor offers “Next patient” and “Start visit”. This is ambiguous copy. The handoff itself passed. `features/reception/queue.ts:51`, `components/domain/AppointmentState.tsx:14`, `pages/doctor/DoctorToday.tsx:47–50,108–116`. | Distinguish sent to doctor, draft started and signed using existing states. Show the file number by the next action. Confirm wording with both roles and verify reloads and amended visits. |
| **F15 · P2** | **Measured startup dependency, all roles.** The entry module fetch waits for the clinic clock. `main.tsx:25–27`, `data/clinicClock.ts:23–38`. Section 8 gives the timing experiment. | Start downloading required assets earlier. Preserve dictionary initialization, trusted clinic time and role checks. Show a localized loading state while prerequisites resolve. |

### Polish and measurement opportunities

| ID | Evidence and location | Proposal |
|---|---|---|
| **F09 · P3** | **Observed, Arabic.** The 320 px profile summary used 240 px inside 226 px. The sample email was legible with about 3 px of edge clearance. Reports showed native US-style dates alongside Arabic labels on this host. `styles/components.css:385–390`, `pages/patient/PatientPages.tsx:641`. | Stack labels when values are long, isolate codes, and add a human-readable range alongside native date inputs. Test a longer synthetic email. There is no confirmed loss of the seeded value. |
| **F12 · P3** | **Source, React.** There are overlapping management overview requests and repeated visit serialization. The audit did not establish user-visible lag from either. See section 8. | Instrument requests and commits before optimizing. Keep fresh permission, branch and draft boundaries. |
| **F16 · P3** | **Source, motion.** `styles/tokens.css:208–211` reduces CSS durations globally. Explicit smooth scrolling remains in `DoctorPages.tsx:206`, `PatientTimeline.tsx:128` and `SpecialtyHistory.tsx:42`. | Route these calls through the motion preference. Keep the destination highlighted and focused without forced animation. Verify with reduced motion enabled. |

### Design system and component review

- **Keep the existing tokens.** `styles/tokens.css:37–66,111–138,159–168` supplies dark and light semantic colors, DM Sans and Noto Sans Arabic. Keep violet for selection and action, text plus shape for status and the existing dark surfaces. Avoid a competing medical palette. Small secondary copy starts at 12.5 px. Test 14 px for operational hints where readability matters, especially on dark backgrounds.
- **Navigation and feedback.** Standardize route focus, drawer containment, skip links and return focus across `WorkspaceLayout`, `PublicLayout`, `AuthFrame`, `Dialog` and `useFocusTrap`. Keep accessible names on icon-only controls. Use existing Button, Choice, DateNav, Field, Toast and States feedback patterns. Preserve text alongside badge color.
- **Data density.** `Table.tsx` preserves table roles when rows become mobile cards. `ScrollBox.tsx` adds keyboard focus for scrollable regions. Apply the same visible affordance to wide selectors. Preserve the patient code, status and action in each card. Keep the same icon for the same action in all roles.
- **Clinical components.** Retain AppointmentState, Clinical, ToothChart, medicine suggestions, evidence labels, private drafts and LeaveGuard. Preserve the distinction between a recommendation, a confirmed finding and a signed record.
- **Detector triage.** Impeccable flagged three decorative side borders. `styles/imaging.css:334` identifies an image note, `styles/pages.css:268` a scheduled event and `styles/section.css:93` a pressed explanation item. They have meaningful context. No extra defect was counted. UI UX Pro Max’s dental and form guidance was filtered through these components. Its generic palette suggestions and page-level scroll suppression would conflict with the existing identity and chart use.

## 6. Accessibility against WCAG 2.1 AA

[WCAG 2.1](https://www.w3.org/TR/WCAG21/) is the evaluation baseline. The automated checks selected WCAG 2.0 and 2.1 A and AA axe rules. The 110 fresh app scans at 390 px returned **zero reported violations**. The 20 reference scans at that width returned eight link-name hits across four paths. Desktop checks in the existing suite also sampled light and dark screens. A clean axe result cannot establish conformance.

| Criterion | Result and follow-up |
|---|---|
| [1.4.10 Reflow](https://www.w3.org/WAI/WCAG21/Understanding/reflow.html) | F01 is a confirmed layout defect at 390. Retest that populated fixture at the criterion’s 320 CSS px equivalent and at 400% zoom. Actual 2D data grids can need two dimensions. Text history should reflow. |
| [2.4.3 Focus order](https://www.w3.org/TR/WCAG21/#focus-order) and [2.4.7 Focus visible](https://www.w3.org/TR/WCAG21/#focus-visible) | F02 demonstrates hidden keyboard focus. The visible focus outline in `styles/base.css:35` cannot help when covered by an overlay. Test reverse traversal and route changes. |
| [2.4.2 Page titled](https://www.w3.org/TR/WCAG21/#page-titled) | F03 is a strong failure candidate. Use unique task titles including for direct links and print views. |
| [2.4.4 Link purpose](https://www.w3.org/TR/WCAG21/#link-purpose-in-context) and [4.1.2 Name, role, value](https://www.w3.org/TR/WCAG21/#name-role-value) | F13 reproduced on the prototype. Require a nonempty accessible name for every account link when text is hidden. |
| 1.4.3 Contrast and 1.4.11 Non-text contrast | No automated contrast error surfaced in the stated fresh app sample. Manually check image overlays, chart markings, focus, muted text and disabled versus active controls in both themes. |
| 3.3.1 Error identification and 4.1.3 Status messages | F11 needs assistive-technology testing. Exercise invalid submissions, slot loss, autosave failures and restored drafts. Confirm the announcement and the visible error agree. |

A 44 px touch target is a useful design goal. [Target Size in WCAG 2.1](https://www.w3.org/TR/WCAG21/#target-size) is AAA. Small controls were not automatically counted as AA failures.


## 7. Arabic, dark mode and anatomical orientation

| English light · 820 px | Arabic dark · 820 px |
|---|---|
| ![English chart with patient’s right on the left](docs/ui-audit/teeth-en.jpg) | ![Arabic chart with the same dental positions](docs/ui-audit/teeth-ar.jpg) |

**Measured.** The first upper row kept all sixteen tooth numbers in the same sequence and x positions. Tooth 18 began at x=41, 11 at 361.25, 21 at 407 and 28 at 727.25 CSS px in both captures. The charts remained left-to-right while Arabic controls and labels followed the page. The chart controls allowed long clinician names to truncate, while full captions underneath helped disambiguate them.

**Preserve.** Keep `styles/rtl.css:9–20` and the fixed left/right convention in tooth surfaces, periodontal sheets, imaging, mounts and scans. Keep text labels selectable and readable, with bidirectional isolation around identifiers, dates and amounts. At 390, verify that the next control and selected tooth are reachable without mirroring. The observed 2D match does not independently validate every radiograph, scan or 3D camera angle.

**Theme checks.** Arabic dark and English light were paired in the extended sweep. The existing suite separately checked Arabic under its standard theme and dark mode on a sample of each role. The Arabic Visit defect also occurred outside the dark-mode sample. Do not attribute it to color tokens. Verify all four combinations with identical content before accepting a change.

## 8. React and loading performance

### Startup experiment · F15

`main.tsx:25–27` waits for clinic configuration and, in Arabic, the dictionary before dynamically importing `start`. On a local English booking page, the audit delayed the clinic response in the test browser. Timings below are milliseconds since navigation, one sample per condition.

| Condition | Clinic response ended | Start chunk requested | Heading observed by test |
|---|---:|---:|---:|
| Local baseline | 90 | 100 | 265 |
| Added 1,500 ms delay | 1,568 | 1,570 | 1,889 |

This confirms a request dependency. It does not establish a field latency distribution or a Core Web Vitals score. Preload the entry bytes while waiting for configuration. Defer module evaluation where localized constants depend on dictionary readiness. Do not let appointment logic use an unconfirmed local time. Check slow startup with a visible accessible pending state and safe failure handling.

### Production bundle sample

The build emitted 58 JavaScript files totaling 2,774,739 bytes across all routes. The table gives selected raw bytes and local gzip estimates. The browser loads different subsets on different routes.

| File group | Raw bytes | Gzip bytes | Decision |
|---|---:|---:|---|
| OrbitControls chunk and shared 3D code | 581,788 | 141,545 | Preserve viewer boundaries. Verify the network waterfall before changing chunk layout. |
| Arabic dictionary | 540,681 | 165,791 | Measure Arabic cold loads. Test caching and correct translations before considering splitting by role. |
| Doctor pages | 286,395 | 80,997 | Inspect the visit editor and specialty dependencies before further splitting. |
| Start | 261,853 | 79,749 | Prioritize earlier download in the slow-clock experiment. |
| Shared CSS | 198,160 | 37,890 | Measure unused CSS on public routes before moving viewer-specific rules. |
| Staff pages | 179,988 | 43,495 | Check whether Doctor needs this entire preload on first entry. |

### Rendering and fetching · F12

- **Overview requests.** `features/alerts/AlertsBell.tsx:30–41` requests the management overview on mount and when the bell opens **or closes**. `features/business/ManagerPages.tsx:41–46` also requests the overview. Count requests on initial entry and open/close. Deduplicate only equal requests with matching branch, role, identity and freshness. Keep cross-branch alerts distinct when required.
- **Visit drafts.** `features/visit/VisitWorkspace.tsx:83–104,119,149–162` serializes draft content in render and again at save. A full history and active chart can change the cost. Record a typing profile before changing serialization. Preserve recovery, conflict handling, offline retry and the confirmation reset. No keystroke latency was measured.
- **Lists and async work.** `lib/useAsync.ts` ignores stale results. That does not abort a request. Inspect high-frequency searches in the network panel. On long timelines measure React commits and keyboard navigation before introducing windowing. Keep `lib/useInterval.ts` visibility gating, role-level lazy imports and the existing 3D and DICOM boundaries.
- **Measurement gate.** Collect at least five matched cold and warm runs per language and role. Report median and range, bytes per route and request counts. Profile typing, search and chart selection with the same fixture. Treat any claimed gain as provisional until baseline and candidate are measured under the same conditions.

## 9. Dentolyra Enhanced comparison and screenshot guide

**Design direction.** Use the [supplied reference](design/Dentolyra-Enhanced/Dentolyra-Enhanced/index.html) for layout, hierarchy, typography and interaction ideas. Keep the current Dental Clinic name pending an explicit branding decision. The prototype’s demonstration codes, sample identities, role-switch grid and storage behavior are outside the implementation proposal.

| Surface | Reference | Live application | Proposed enhancement |
|---|---|---|---|
| Doctor | [Current visit at desktop](docs/ui-audit/design-doctor-dashboard-en-1366.jpg) | [Actionable queue](docs/ui-audit/doctor-home-en-1366.jpg) | Combine the reference’s prominent patient identifier with the app’s Start or Resume action. Replace the duplicate profile panel with patient-specific safety and queue context. Keep reminders for other patients clearly separated. |
| Reception | [Mobile queue](docs/ui-audit/design-reception-dashboard-ar-dark-390.jpg) | [Today](docs/ui-audit/reception-home-ar-dark-390.jpg) | Put lookup above totals. Show the next waiting patient, verified identity state, doctor and one handoff action. Keep walk-in and appointment booking separate. |
| Patient | [Appointment and billing tiles](docs/ui-audit/design-patient-dashboard-en-390.jpg) | [Confirmed appointment](docs/ui-audit/patient-home-en-390.jpg) | Reuse the actual appointment card once, with time and status together. Place reschedule and calendar access nearby. Prioritize Book when there is no upcoming appointment. |
| Management | No corresponding role in the prototype | [Tablet overview](docs/ui-audit/manager-home-en-820.jpg) | Extend the same spacing and icon system to urgent exceptions, due amounts, branches and dates. Prioritize resolving an exception over adding decorative charts. |
| Public | [Compact finder](docs/ui-audit/design-index-en-390.jpg) | [Larger illustration](docs/ui-audit/public-home-en-390.jpg) | Use the reference’s compact finder and visible language control. Keep the app’s real availability, identity boundaries and conflict recovery. |

The reference is sometimes longer on phones. Its English Doctor, Reception and Patient dashboards measured 3,610, 3,918 and 3,265 px respectively at 390 px wide. App equivalents were 2,404, 3,337 and 1,568 px. Sample content differs. Use those measurements to choose what to prototype, without treating height as a speed benchmark.

[Coverage, sources and results](docs/ui-audit/coverage.md) provide the underlying inventory. In the offline gallery, choose **Focused checks** for the failing records, menu focus and matched chart images. Choose a workspace and screen for desktop, tablet where captured, or phone. The closest available reference appears alongside the app for matched views. The 320 px pass primarily recorded measurements.

## 10. Recommended improvements

Start with a shared route title and focus policy, a record layout that accommodates long bilingual values, and a compact pattern for secondary navigation. These changes address the broadest verified risks. Preserve the existing data model and route permissions. Apply the shared components to one representative screen from **each** workspace before extending them to related pages.

Use the following content order for a design review with representative users. These are proposals, not approved layouts.

| Workspace | First thing visible | Primary action | Secondary information |
|---|---|---|---|
| Doctor | Active patient, file number, state and alerts | Start or resume the correct visit | Queue totals and later patients |
| Reception | Search, identity verification state and waiting order | Check in or send to doctor when eligible | Completed appointments and daily totals |
| Patient | Next appointment or a clear empty state | Manage the appointment or book | Care progress, messages and shared documents |
| Management | Highest priority exception and current scope | Open the affected invoice, claim or batch | Period totals and charts |

## 11. Implementation roadmap after approval

| Order | Scope | Exit check |
|---|---|---|
| 1 · P1 | F01–F03 and prototype F13. Use `$impeccable harden` and `$impeccable adapt`. | The full journey suite passes with populated visits. Focus stays visible and titles and profile links identify their destination. |
| 2 · P2 | F04, F05, F14. Test one coordinated task-first layout per role with `$impeccable layout` and `$impeccable clarify`. | Users can identify the correct next action and the status before and after handoff. No authorization or safety checks move out of the workflow. |
| 3 · P2 | F06–F08, F10–F11. Refine sections, filters, error handling and the public finder. | Every section is reachable and discoverable. Preserve booking selections and payment history. |
| 4 · P2/P3 | F15, F12, F09 and F16. Measure with `$impeccable optimize`, then run `$impeccable audit` and `$impeccable polish`. | Repeat performance, bilingual, keyboard, motion and clinical regression checks. Publish before/after results and remaining limits. |

## 12. Acceptance tests and limitations

1. **Populated visits.** In the dedicated synthetic test environment run the full suite in order. Retain at least one approved assistant note with a long clinician name, signed and draft visits, long chart values and mixed scripts. Test `?view=visits` at 320, 390, 820 and 1366 px. Assert document width no more than 1 px wider than the client, and inspect values inside their cards. Browser zoom to 400% is a separate check.
2. **Keyboard.** At phone width, open each drawer, Tab and Shift+Tab through all actions twice, then Escape. Confirm visible focus inside while open and on the trigger after closing. Navigate to a different page, verify title and focus and use Back. Validate field errors, toasts and saved draft announcements with NVDA and Edge.
3. **Roles.** Repeat the public booking, Reception verification, Doctor charting and signing, patient sharing and Management receipt/adjustment journeys. Verify denied routes, stale sessions and revoked access. Use synthetic data exclusively.
4. **Clinical orientation.** Compare English and Arabic with the same chart in both themes. Check adult, mixed and primary dentitions, tooth selection and surfaces, rotation, 2D fallback, mounted images and side markers. Only surrounding layout and reading order may mirror.
5. **Responsive and visual.** Check all six billing sections, lengthy staff and patient names, date range, negative EGP totals, large text, reduced motion, coarse pointers and chart edge controls. Verify color contrast over actual backgrounds, including focus and selected states. Test 4.5:1 for normal text and 3:1 for large text and applicable non-text indicators.
6. **Engineering.** From `apps/web` use `npm run typecheck`, `npm test`, `npm run build` and `npm run e2e` after approved changes. The E2E configuration resets the selected isolated test database. Keep it separate from demonstration and production data. The focused accessibility file alone misses the history-dependent failure.

**What was not established.** This was a source inventory, targeted code review and rendered workflow audit. The source inventory covers the non-test TS, TSX and CSS under `apps/web/src`. It does not certify every line or every possible combination of permissions, records, dialogs, failures and printed pages. The extra probes recorded observations, so a passing probe means it collected evidence. The main suite supplies the 81/82 result. A synthetic tap reached a read-only tooth control but exposed no pressed state. Editing by touch remains unverified. No physical-device, Safari, Firefox, screen-reader, forced-colors, real-user, production load or clinical validation was performed. No application or prototype source was changed.
