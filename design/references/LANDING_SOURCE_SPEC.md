# DENTAL CLINIC — Merged Landing & Clinical UX Specification

**Status:** UI/UX prototype for review, not an approved production design  
**Language:** English · LTR · Desktop and mobile  
**Audience:** Patients, Doctors, Receptionists  
**Primary focus:** human-centered UX and efficient dentist workflows  
**Source design references:** `landing_preview (1).html` and `landing_preview (2).html`

## 1. Design decision: what we merged

| From first reference | From second reference | Final UX choice |
|---|---|---|
| Dental branding and soft blue 3D-tooth imagery | Clear white navigation and legible content | **One muted 3D tooth in the hero background**; no floating cards or neon effects |
| Doctor, Reception, Patient role visibility | Simple booking wizard, doctor directory, patient login, FAQ | Public website with obvious entry points to all three role experiences |
| Premium, modern visual direction | Accessible fields, errors, loading/empty conventions | Soft gradients, restrained teal, clean typography and plain labels |
| Future AI concepts | Privacy-oriented patient email verification | AI is explicitly a **future roadmap**, not functioning in the prototype |

### Design principle
**The landing page introduces the clinic. The Doctor Workspace carries the clinical complexity.** Don't put medical forms, financial dashboards, or a full 3D tooth chart inside the public hero.

## 2. Identity and tokens

- **Project display name:** Dental Clinic (`DENTAL CLINIC` wordmark). Name is selected for the project; commercial trademark/domain clearance is pending.
- **Brand personality:** friendly, professional, reassuring, simple, confident.
- **Colors:** Navy `#153347`, Teal `#087E83`, lighter Teal `#07666A`, Hero Sky `#DFF1F8`, Mint `#E7F5F1`, Background `#F8FBFC`, Text `#223846`, Muted `#627784`, Border `#E1EAED`.
- **Type:** Inter / Segoe UI / system sans. High-contrast headings; regular sentence-case labels.
- **Grid:** max public content width 1160 px, workspace up to 1360 px.
- **Radii:** 10–13 px controls; 17–20 px cards; 27 px feature panel.
- **Motion:** subtle hover only; respect `prefers-reduced-motion`.
- **Hero asset:** `assets/tooth-3d.webp` (transparent static illustration). Treat it as decorative, avoid animated spinning and intrusive glow.

## 3. Public landing information architecture

1. Top banner: clearly marked design demo (remove for real release).
2. Sticky navbar: brand, Services, For Doctors, Our Dentists, How to Book, Portals, **Doctor Workspace**, Reception Login, Book a Visit. Mobile collapses navigation into a menu.
3. Hero: concise heading "Better dental care. A simpler experience." + Book an Appointment primary CTA + Meet Our Dentists secondary CTA. Tooth art on the right, behind the layout.
4. Three small benefit statements: easy booking, personalized care, team access.
5. Services: show three categories by default; **View all services** expands to six. Replace demo offerings with confirmed clinic services later.
6. **Doctor feature**: dedicated dark section prominently summarizing Today's Queue, Diagnosis, Medical History, Odontogram, Prescriptions, Treatment Plans; **Explore Doctor Workspace** opens an interactive doctor demo.
7. Dentist directory: sample cards, specialty filtering, book with chosen doctor.
8. Booking explanation: Choose dentist → Select time → Verify details.
9. Portals: Doctor (prominent), Reception, Patient. Buttons open role-specific preview flows.
10. FAQ and footer: basic privacy and booking answers.

**Don't publish fictional doctors, achievements, success claims, phone numbers, or services as real clinic facts.** All profiles/data are demo placeholders.

## 4. Patient booking flow

`Book Appointment → Select Doctor → Select Date & Slot → Contact Details → Email OTP → Confirmation`

- Form fields: full name, Egyptian mobile phone, email.
- Validations: required doctor and slot; full name; 11-digit Egyptian mobile; syntactically valid email.
- No backend call; OTP step is **simulated** and **does not send mail**.
- Real implementation: email code expiry, throttling, abuse protection, no email enumeration, verified patient identity. `PatientId` internal immutable key; **name and phone alone never grant account access**.
- Existing patient identity is never auto-merged on name or phone alone.
- Prevent booking a stale or occupied slot on the backend with a server-side reservation check.
- Show actionable messages on slot conflict, unavailable doctor, invalid email, expired OTP, retry, and final confirmation.

## 5. Doctor workspace UX — highest priority

### Entry
A clear **Doctor Workspace** button on navigation and a prominent Doctor section. The prototype opens directly to synthetic demo data, with no real login. Production requires authenticated and authorized staff access.

### Navigation
`Today → Diagnosis → Odontogram → Medical History → Prescriptions → Treatment Plan → Referrals`

### Expected end-to-end journey
`Today’s queue → Open patient → Review allergies/history → Choose chief complaints → Select assessment category/severity/affected tooth → Save Diagnosis → Add tooth findings → Add treatments/referral/prescription if needed → Complete documentation.`

### Clinical UX guidelines
- **Use "Diagnosis" as the screen title**, not SOAP. Preserve structured clinical data under the hood where appropriate, but don't force jargon on the clinician.
- Choose complaint(s), category, severity, and tooth with chips/dropdowns, not repetitive typing.
- Keep a concise **patient summary** visible: ID, age, reason for visit, allergy warning, timeline.
- Make optional notes an optional field; don't force long SOAP forms.
- Review, edit, and confirm findings before finalizing. Autocomplete/templates may speed entry, but the doctor remains responsible for medical decisions.
- Show explicit save confirmation and unsaved-change warnings in real implementation.
- Prevent accidentally creating clinical records for the wrong patient. Display active patient identity prominently.
- Separate private clinical notes from patient-shared summaries; use role-based access.

### Screen-specific behavior in this prototype

| Screen | Current interactive demo | Production expectations |
|---|---|---|
| Today | Synthetic queue; Open patient enters diagnosis | Appointments synced with scheduling, appropriate doctor scope |
| Diagnosis | Toggle complaint chips, select category/severity/tooth, edit notes, save to browser memory | Persist structured diagnosis with time, author, patient, version/audit |
| Odontogram | Select one of 32 FDI-numbered teeth; save sample condition | **True interactive 3D** with validated dental model and clinical notation; support keyboard alternative |
| Medical History | Show allergy warning, history summary, optional update | Audit changes; author attribution; avoid silent overwrites |
| Prescriptions | Choose fake placeholder medication, enter reviewed instructions, add/remove draft, preview | Authenticated prescriber, validation, policy, printable Rx; real medication safety checks |
| Treatment Plan | Add/remove simple procedure steps | Link conditions/teeth, statuses, milestones, clinician notes |
| Referrals | Add/remove referral drafts | Refer to actual specialists and track status |

**3D clarification:** The current odontogram is **3D-style SVG shading**, not a rotatable 3D model. It demonstrates tooth selection, which is the critical UX behavior. For the future real project, a lightweight glTF/Three.js model can support orbit, zoom, selection, tooltips, and keyboard fallback. Validate FDI 11–48 labeling and top/bottom orientation with a dental clinician.

**Medical safety:** Example diagnosis labels and medications are UI placeholders, not medical advice. No AI-generated diagnosis, prescription dosage, or clinical risk score is produced.

## 6. Reception desk

`Today → Register Patient → Patient Search → Check-in → Appointments`

- Prioritize quick search and patient identity before adding a duplicate.
- Registration captures minimum essential information; medical history remains restricted.
- Reception can view administrative details, check patients in, and hand off the visit to the doctor.
- The prototype can check in a sample patient or register a sample patient in memory only; production must enforce authorization, validation, duplicate review, and write audit records.

## 7. Patient portal

`Email verification → My Overview → My Appointments → Shared Records`

- OTP email login, not name+phone lookup.
- Only clinician-approved records and prescriptions are shared.
- Patient should never see other patients' details, internal clinical drafts, or unauthorized medical content.
- Prototype shows fictional data only.

## 8. Future AI roadmap — don't implement as if live now

1. **Voice-to-text drafting** during consultation, opt-in audio recording, editable transcript, explicit clinician confirmation; protect patient privacy and handle consent.
2. **AI-assisted clinical documentation** and diagnosis considerations only after human review; surface evidence, confidence limits, and provenance rather than auto-diagnosing.
3. **Smart alerts** for allergy/history gaps, incomplete documentation, and follow-up reminders. Control alert fatigue; avoid duplicate notifications.
4. Future intelligent scheduling or summarization may be considered later.

Design the Doctor Workspace so these can be inserted in **small contextual panels**, not a noisy AI chatbot dominating the experience.

## 9. States to design before coding

- **Navigation:** desktop, mobile expanded, focus, selected state.
- **Doctor queue:** loading, empty, arrived, waiting, cancelled, failed to load, wrong/locked patient.
- **Diagnosis:** untouched, edited, validation error, unsaved changes, saved, save failed, stale record conflict.
- **Odontogram:** no tooth selected, hover/focus, selected, tooth-status legend, loading 3D model, model unavailable (fallback 2D).
- **Prescription:** blank, incomplete, draft, removed, saved, print preview, invalid medicine warning.
- **Booking:** doctor unavailable, no slots, slot taken, invalid contact, OTP pending/expired/wrong/rate-limited, success.
- **Reception:** patient found, multiple identity matches, not found, check-in complete, action restricted.
- **Patient:** verified/unverified, no appointments, approved shared records only.
- **Global:** accessible toast, error banner, responsive tables, readable empty state, keyboard navigation.

## 10. UX acceptance checklist

- A first-time patient sees **Book Appointment** immediately, without understanding medical software.
- A doctor can reach **Diagnosis** from Today's Queue with **one patient open action**.
- The active patient and allergy warning are visible during prescribing.
- Most chief complaint and condition entry is via selections, not long free-text fields.
- Reception actions are administrative only.
- Mobile has no horizontal overflow; tap targets are comfortable; no horizontal-scrolling forms.
- All prototype demos explain that no data is transmitted or saved persistently.
- Distinguish **mock UX implementation** from actual secure authentication, EHR persistence, 3D visualization, or AI.

## 11. Files and next implementation handoff

- `landing_preview.html`: working single-page interactive UX concept; no external libraries.
- `assets/tooth-3d.webp`: local 3D tooth illustration.
- `LANDING_DESIGN_SPEC.md`: this file.
- Preview screenshots for reference.

**Project separation:** New university project/repository, no real DAWOOD patient data, no edits to the real clinic production repository. Reuse suitable code only after UX sign-off and an explicit integration plan.

**Before Claude Code:** review the merged landing page and the Doctor Workspace, lock names/copy/style, and finalize remaining detailed doctor/reception/patient screens. Then provide Claude with one small source-of-truth package, plus acceptance tests, to reduce token usage and redesign loops.

## Added in the Doctor-focused UX review package

This version of `landing_preview.html` retains the merged public UI and its existing Reception and Patient concept demos. All **Doctor Workspace** CTAs now open the dedicated `doctor_workspace.html` design for deeper, practical clinical workflow evaluation.

The new Doctor experience is specified in `DOCTOR_WORKSPACE_SPEC.md` and `PROJECT_UX_PLAN.md`. The public landing intentionally stays light and human-centered; the clinical functions live behind the Doctor entry.
