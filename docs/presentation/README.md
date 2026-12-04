# Presentation screenshots: fictional scenario "Leila Mansour"

Every screenshot here comes from the **real, running system** (React web app, ASP.NET Core API, PostgreSQL), not from mockups.
They were captured automatically by [`apps/web/presentation/capture.spec.ts`](../../apps/web/presentation/capture.spec.ts) on a fresh synthetic database.
All people and data are fictional. Screens 16–17 show real output from the local AI model.

To regenerate them, run `cd apps/web; npx playwright test -c playwright.presentation.config.ts`. It takes about 1–2 minutes and needs the AI model installed for screens 15–17.

| # | Screen | What it shows |
|---|---|---|
| 01 | Landing | Public site with the Book Appointment call to action |
| 02–04 | Online booking | Choose a dentist and reason → free times from the server → contact details |
| 05 | Email verification | One-time code step. The amber **"Development mode — no real email is sent"** banner appears only in the local demo |
| 06 | Development mailbox | **Development tool only.** Where the demo reads the code. It doesn't exist in production, where a real email provider is needed |
| 07 | Booking confirmed | Booking reference. No medical record is opened by booking |
| 08–09 | Reception | Today board → **identity confirmation** before checking in an online booking |
| 10 | Portal link | Reception links the patient's email after an in-person ID check |
| 11 | Calendar | Doctor-by-time board offering only genuinely bookable slots |
| 12 | Doctor queue | The patient handed over by Reception, with one-click **Start visit** |
| 13 | History & allergies | Allergy banner, conditions, history review, and the AI assistant entry point |
| 14 | Guided Diagnosis | Complaint, findings, assessment, severity and tooth, chosen by selection |
| 15–17 | **AI clinical assistant** | Inputs (no identifiers) → editable AI draft (summary, S/O/A/P, missing information, questions) → **approved by the doctor** |
| 18 | 3D odontogram | Rotatable per-tooth model, focused on tooth 46 |
| 19 | 2D chart | Keyboard-accessible adult FDI chart (same findings) |
| 20 | Primary dentition | Child FDI chart (teeth 51–85) |
| 21–22 | Treatment & prescription | Plan with per-item sharing; the allergy stays visible while prescribing |
| 23–24 | Review & sign | Required checks, confirmation, then the signed, read-only record |
| 25–28 | Patient portal | Code sign-in → overview → care plan and prescriptions showing **only shared items** |
| 29–30 | Mobile | 390px landing and booking |

## What is simulated vs real
- **Real:**
  - booking, scheduling, identity checks, clinical documentation, sign-off, portal access rules and persistence (PostgreSQL)
  - the 3D chart
  - the AI assistant, which runs a real open-weights model locally (Qwen2.5-1.5B-Instruct)
- **Development only:** email delivery. Codes appear in the local development mailbox instead of being emailed.
- **Synthetic:** all people, phone numbers and emails (reserved `.test` addresses). The clinical catalogues and the 3D tooth anatomy are demonstration content and need a dentist's review.
