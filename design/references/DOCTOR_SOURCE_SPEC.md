# Dental Clinic — Doctor Workspace UX Specification

**Status:** Design v1 for review, not approved for production.  
**Language:** English / LTR.  
**Priority:** Doctor experience first.  
**Design rule:** The doctor should spend time with patients, not fighting the software.

## 1. Design principles

1. **One patient, one visit, one clear next action.** Do not mix different patient records.
2. **Recognition over recall.** Offer selectable options (complaint chips, assessment categories, tooth chart, procedure dropdown) before free text.
3. **Progressive disclosure.** Display only the information required at the current step. Keep medical history and allergies visible.
4. **Never silently diagnose.** The clinician confirms all findings, diagnoses and prescriptions. Future AI is assistive only.
5. **Recoverable drafts.** Real implementation must support save, edit, revision history, meaningful errors and conflict handling.
6. **Accessible to humans.** Plain English, consistent buttons, keyboard navigation, readable mobile layout and focus styles.
7. **Accurate documentation.** Real clinical entries need author, timestamp, origin, amendment and late-entry labels. Preserve earlier entries.

## 2. Navigation / information architecture

```text
Doctor sign-in (real implementation)
  ├── Overview
  │   ├── Today’s patients
  │   ├── Clinical reminders
  │   └── Continue visit
  ├── Today's patients
  │   └── Select patient
  ├── Visit workspace
  │   ├── 1. Medical history
  │   ├── 2. Diagnosis
  │   ├── 3. Odontogram
  │   ├── 4. Treatment plan
  │   ├── 5. Prescription
  │   └── 6. Review & finalize
  ├── Patient records / chronological timeline
  ├── Appointments
  └── Follow-ups
```

## 3. Main visit workflow (required)

`Today's queue → Open correct patient → Review allergy/medical history → Document chief complaint → Select assessment, findings and tooth → Inspect odontogram → Add relevant treatment → Add prescription only if required → Optionally refer → Review → Finalize`.

**Before finalization:** medical history reviewed, complaint selected, assessment category selected, clinician confirmation checked. The doctor may legitimately have **zero prescriptions or no treatment procedure**. Avoid forcing unnecessary medical actions.

## 4. Screens and interactions in the prototype

| Screen | Key interactions | Empty/error/safety considerations |
|---|---|---|
| Overview | See queue and sample alerts, continue patient visit | Synthetic data, no automated diagnosis |
| Today's patients | Search by name/ID/reason, status filter, open visit | No results, waiting/checked-in distinction |
| Patient medical history | Allergy warning, timeline, confirm review | Unknown vs negative histories; verify with patient |
| Diagnosis | Multiple chief-complaint chips, category, severity, tooth dropdown, finding chips, optional notes | Selection required before saving; no suggestion masquerades as a diagnosis |
| Odontogram | Select from 32 FDI-numbered teeth using keyboard/touch/mouse, record finding, remove finding | Selection/recorded/not recorded distinctions; no diagnosis from picture |
| Treatment plan | Add/remove procedure and target tooth | No mandatory treatment; doctor confirms |
| Prescription | Enter medication and reviewed instructions, add/remove drafts | Allergy visible, no unsafe automatic dosage or clinical interaction claims |
| Review & finalize | Patient identity, summary of work, optional referral, doctor confirmation, finalize | Required-check blocking, no silent overwrites or accidental cross-patient saves |
| Patient records | List records and chronological context | Proper access control in final system |
| Appointments / follow-ups | View queue and sample care reminders | Alert fatigue management in final implementation |

**Prototype limitations:** All patient and clinical examples are fictional. The HTML prototype is front-end only; no real authentication, medical diagnosis, prescriptions, email messages, backend database or encrypted storage. Data is kept in current browser memory and disappears after refresh.

## 5. Odontogram requirements

### Design prototype now
- Uses **32 FDI tooth IDs**: upper `18..11, 21..28`; lower `48..41, 31..38`.
- Each tooth has 3D-inspired enamel shading, keyboard-accessible selection, visible focus and selected state.
- Tooth details are entered in the adjacent panel with explicit save.
- A text-based alternative is available through the Diagnosis tooth dropdown.

### Actual 3D model during implementation
- Load a lightweight anatomical model (e.g. glTF/GLB; dentist-reviewed FDI mapping) rather than faking 3D with a flat screenshot.
- Rotate, zoom and pan; select individual tooth meshes; zoom to selected tooth; return to default view.
- Provide 2D fallback for slow devices and keyboard/screen-reader interactions.
- Support adult dentition first; add deciduous teeth and surface-level annotations only after requirements are confirmed.
- Maintain anatomical orientation and labeling in every mode. Avoid inaccurate caries visualizations or AI-generated diagnosis graphics.
- Compress geometry, lazy load model only in odontogram screen and cap mobile resource use.

## 6. Diagnosis rather than SOAP labels

The visible page is **Diagnosis** (not “SOAP Notes”). For clinical completeness the structured record may internally map to:

- **Subjective:** chief complaint, patient-reported symptoms.
- **Objective:** selected and typed findings, examination, imaging observations (if truly recorded).
- **Assessment:** clinician-selected category, severity and clinical interpretation.
- **Plan:** selected treatment steps, referrals and follow-up.

Keep the clinical UI human-friendly while retaining well-organized documentation and reliable audit metadata.

## 7. AI readiness (later phases only)

| Phase | Planned feature | Mandatory UX / safety constraints |
|---|---|---|
| Next phase | Voice-to-text | Ask consent before recording; no automatic saving; transcript editable and clinician-confirmed; safe handling of medical audio |
| Later | Assisted clinical note draft | Label AI-generated content; allow corrections; do not automatically amend signed records |
| Later | Clinical decision support alerts | Contextual allergy/history reminders only from vetted data; acknowledge, dismiss with reason if needed; audit critical alerts |
| Later | Diagnosis considerations | Clinical support, not autonomous diagnosis; provenance/evidence and clinician decision required; evaluate clinically before real-world use |

Do **not** place AI features in public navigation as if active. Reserve a small contextual area inside the visit workflow. No patient data sent to external AI vendors without a lawful, secure and approved workflow.

## 8. State matrix before engineering

- Patient queue: loading, waiting, checked in, completed, cancelled, no results, unavailable.
- History: no record, incomplete, reviewed, updated, conflicting update.
- Diagnosis: empty, selected, invalid, dirty, draft saved, save failed, finalized/read-only.
- Odontogram: 3D loading, model available, failed -> 2D fallback, tooth selected, finding saved, keyboard focus.
- Treatment / prescription: empty valid state, added, edited, deleted, validation error, allergy review required.
- Finalization: required fields missing, identity mismatch, review confirmation missing, stale record, submitted, success, locked.
- Global: slow connection, server unavailable, expired session, permission denied, offline, mobile, reduced motion.

## 9. Permissions

- **Doctor:** assigned/authorized patients, own clinical entries and prescriptions, appropriate records history; no reception-wide patient contact exports or managerial reporting.
- **Reception:** demographic/contact details, registration, scheduling, check-in, administrative handoff; not free access to private doctor notes.
- **Patient:** own appointments and explicitly shareable care information after identity verification; never unrestricted clinical drafts.
- Staff account provisioning must be controlled by authorized clinic operations even if there is no Manager role in the new app.

Authorization must be enforced on the server, not merely by hiding controls.

## 10. Accessibility and user testing targets

- A doctor can open a checked-in patient in one action from the queue.
- Allergy is visible when creating a prescription.
- Most routine documentation is by selections rather than typing.
- Tooth selection works via mouse, touch and keyboard.
- The selected patient name/ID remains in context throughout the visit.
- No horizontal page overflow at 390px width; step tabs may scroll horizontally within their own container.
- All controls have visible focus, labels, actionable errors and sufficient touch targets.
- Conduct at least one actual walkthrough with a practicing dentist before considering clinical workflow final.

## 11. Course linkage

- **Medical Record Documentation (Lec 3)**: medical history, clinician author, timing, SOAP structure behind human-friendly Diagnosis labels.
- **Health Record Documentation (Lec 4)**: integrated patient timeline, data validation and structured capture, clinical communication.
- **Ontology (Lec 5)**: reusable concepts for tooth findings, disorders, conditions and procedures; full knowledge ontology is a separate phase.
- **Medical Decision Support (Lec 6)**: patient-specific safety alerts at the correct point of clinical work, with the clinician deciding.

This aligns to the lecture topics but does not claim an ontology engine or a clinically validated CDSS has been built.

## 12. Current review decision

- **Visual theme:** Dental Clinic / Premium Medical (provisional).
- **Doctor flow:** end-to-end first draft is clickable.
- **3D model:** currently stylized preview; actual rotatable clinical model remains an implementation requirement.
- **Next review:** validate layout/labels and clinical flow with the user and clinician, then lock before Claude Code implementation.
