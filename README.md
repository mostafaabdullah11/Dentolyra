# Dental Clinic

Dental Clinic runs a dental clinic: booking, reception, the patient record, treatment, billing and supplies in one place. It has four roles: **Doctor**, **Reception**, **Manager** and **Patient**. In a small clinic the owner's Doctor account can do the Manager's work as well. Progress and evidence: [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md).
It is a separate project with its own database and shares nothing with the old DAWOOD system. Development, tests and screenshots use **synthetic data only**.

Every workflow runs end to end through the browser, an ASP.NET Core API and PostgreSQL:

1. **Booking:** a patient books online with a name and mobile number (email optional).
2. **Reception:** confirms the patient's identity, checks them in and sends them to the doctor.
3. **Doctor:**
   - reviews medical history and allergies
   - uses the **AI clinical assistant**, a local model that drafts content for the doctor to approve
   - records a Diagnosis
   - marks findings on the 3D or 2D tooth chart
   - adds a treatment plan and, if needed, a prescription or referral
   - signs the visit, after which corrections are added as amendments
4. **Patient portal:** shows only the items the doctor chose to share.

**Administration and safety (Phase 1):** the clinical lead manages staff accounts (temporary passwords that must be changed, deactivation, resets) and reviews the audit log and every emergency chart access; staff can recover a password by emailed code; reception corrects patient identity with a reason; signed records are locked by the database; encrypted backups restore with automatic verification. Screenshots: [`docs/screenshots/phase-1/`](docs/screenshots/phase-1).

**Clinical information system (Phase 2):** the clinical lead maintains the clinical terminology (with safety flags); the medical history records current medicines; rule-based safety checks (clearly labelled as not AI) warn about allergy conflicts, bleeding risk, antiresorptive therapy and more, and the doctor must record a reason before signing past a high alert. The patient record opens on a unified, filterable timeline of everything that happened to the patient. Visits include a structured examination (vital signs, extra-oral, soft tissues, oral hygiene, BPE) and can be reviewed as a SOAP note. Visit templates fill a structured visit in one step. Multi-visit treatment plans compare alternatives side by side and record the patient's decision with an on-screen signature. Signed visits print a bilingual (English · Arabic) prescription and a visit summary, and plans print with their consent; every printout carries a QR code that anyone can check at `/verify` to see whether it still matches the record. Screenshots: [`docs/screenshots/phase-2/`](docs/screenshots/phase-2).

**Medicines and alerts:** the doctor's **Medicines** page checks a combination of medicines (alone or with a patient's record) and shows what the official label says; the Prescription step runs the same check before a medicine is added. The reference covers 200 medicines and is stored in the app: official US labels from openFDA (public domain), names and classes from NLM RxNorm, and the French interaction guide of 2023 (ANSM) where no US label speaks. Brand names and Arabic names are recognised, also several medicines in one line; for a misspelled name the app asks "Did you mean…" and never guesses. Rebuild it with `node tools/drug-data/build.mjs`. It is rule-based, not AI, and its rules still need review by a dentist and a pharmacist. A bell in every workspace lists what needs attention. Details and limits: [`PHASE_9.md`](PHASE_9.md).

## Start the clinic (Windows, one computer)

1. *(Optional, one time, about 1.1 GB.)* Run `.\setup-ai-model.ps1` to download and verify the local AI model.
   *(Optional, one time, 574 MB.)* Run `.\setup-speech-model.ps1` as well for voice input.
2. Double-click **`start-clinic.cmd`** (or run `.\start-clinic.ps1`). The first time it builds the program, which takes a few minutes. After that it starts in less than half a minute and opens http://localhost:5273.
3. To stop it, run `.\stop-clinic.ps1`. After Windows restarts, start it again the same way.

| Command | What it does |
|---|---|
| `.\start-clinic.ps1 -Update` | Builds the program again from this folder and switches to it. If the new version does not start, the previous one comes back |
| `.\start-clinic.ps1 -BackupFolder "E:\Clinic backups"` | Chooses where the daily encrypted backups go. Use another disk |
| `.\start-clinic.ps1 -UseRecoveryKeys <file> -Restore <backup>` | Brings the clinic back on a new computer |

The scripts never empty, reset or delete a clinic's data. How it works, its limits and what to do when the computer is lost: [`DEPLOYMENT.md`](DEPLOYMENT.md#one-computer-start-clinic).

Requirements: .NET SDK 10, Node 24, and a local PostgreSQL 18 on port 5432. The script creates its own role and database using your saved `psql` credentials. The build needs any .NET 10 SDK (`global.json` rolls forward from 10.0.100), but VS Code's C# Dev Kit 11.12+ needs SDK **10.0.400 or newer** for its workspace tooling. If C# Doctor reports "Install exited with code 1", its SDK installer was not allowed to elevate: run the installer again and accept the Windows administrator prompt. It installs side by side and keeps your existing SDKs.

### The first days
Everything is done in the app by the clinical lead, under **System**:

1. **Clinic email.** Turn on 2-Step Verification for the clinic's Google account, create an app password at https://myaccount.google.com/apppasswords, and enter both in the app. A test message is sent before anything is saved. From then on patients get their sign-in codes, and appointment emails go out in Arabic and English.
2. **Start with real data.** Only while the invented demo clinic is in the database. It makes a verified backup, deletes the demo and opens the page where the owner creates the first account.
3. **Before your first patient.** Working hours, address and phone (patients see them on the website, in emails and on prints), prices, consent forms and the team.
4. **Recovery keys.** Save them once and keep them away from this computer. Without them no backup can be opened.

### Development and demonstrations
The clinic in real use is never a place to try things. The API refuses to start with development settings on a database that is in real use, and nothing invented can be loaded into a clinic that has a patient.

- **Show the clinic at work.** A clinic that is still empty can be filled with two invented months: about 490 patients in every situation, all specialties, X-rays, money, stock, pay and messages. A program plays them day by day through the clinic's own API, so every rule of the real clinic applies:
  ```powershell
  $env:DEMO_PASSWORD = '...'    # the password of all invented staff accounts
  .\demo-today.ps1 -Fill        # once, about ten minutes; the owner's account and bookings stay
  ```
  Before every later demonstration, double-click **`demo-today.cmd`**: it plays the days since the last time. The website, every page and every print say that the data is invented, and *System → Start with real data* removes all of it.
- The browser tests start their own server, database and web build (see *Tests*).
- To work on the program, or to show it with invented patients:
  ```powershell
  dotnet run --project src/Clinic.Api      # http://localhost:5080, its own database dental_clinic_demo with synthetic data
  cd apps/web; npm run dev                 # http://localhost:5274
  ```
- To try patient sign-in on the same synthetic demo, start the API with `dotnet run --project src/Clinic.Api --launch-profile preview` in place of the default API command above. Keep the web app on port 5274. Select **Patient** and request a code for `maya@example.test`. Open the newest matching JSON message under `.demo/preview-mail` on the computer running the API. Enter the code in the sign-in form. The preview does not send email externally. Treat this folder as private. Never share it or include it in a deployment. The production app refuses this delivery method.
- The clinic's own database is `dental_clinic_dev` and its address is http://localhost:5273. Only `start-clinic.ps1` uses them.

Demo accounts (synthetic, published password, never in a clinic in real use):

| Role | Email | Password |
|---|---|---|
| Doctor (clinical lead) | layla.ahmed@dentalclinic.test | Demo#Clinic2026 |
| Doctor | omar.ali@dentalclinic.test / nada.karim@dentalclinic.test | Demo#Clinic2026 |
| Reception | sara.ahmed@dentalclinic.test | Demo#Clinic2026 |
| Manager | mona.farid@dentalclinic.test | Demo#Clinic2026 |
| Patient | maya@example.test, or the email used when booking | one-time code by email |

## Demonstration sequence (about 10 minutes)
Screenshots of every step are in [`docs/presentation/`](docs/presentation). To regenerate them, run `cd apps/web; npx playwright test -c playwright.presentation.config.ts`.

1. **Online booking:** Book Appointment → Dr. Layla Ahmed → a time today → name and mobile number (email is optional) → **Continue**.
2. **Review:** check the details, then **Confirm booking**. You get a booking reference.
3. **Reception (Sara):**
   - **Check in** the online booking and confirm identity by registering the patient.
   - Open **Patients → View**, then link the patient's portal email after checking their ID.
   - Go back to Today and click **Send to doctor**.
4. **Doctor consultation (Layla):** Today → **Start visit** → record allergies and conditions → tick the history review.
5. **AI assistance:**
   - Click **AI assistant → Generate**. The local model drafts a summary, S/O/A/P notes, missing-information alerts and examination questions.
   - Edit the draft, then **Approve & save**.
6. **Diagnosis:** select complaints, findings, an assessment, a severity and a tooth (chips and dropdowns, minimal typing). Or click **Templates** → *Simple extraction with aftercare* to see what a template would add, then **Apply template**; it never overwrites your entries. Manage templates under **Templates** in the sidebar.
7. **Dental chart:**
   - Rotate and zoom the 3D model, and record a finding on tooth 46.
   - Show the 2D chart and the primary (child) teeth.
8. **Treatment:** add a composite restoration on 46 and turn on **Shared with patient**. Add a second step and leave it private.
8b. **Treatment plan** (optional): on the patient record choose **Treatment plans → Create plan**, add two options, **Present to patient**, then **Record patient decision** and let the patient sign on screen. Accepted items then appear in the visit's Treatment step to tick when done.
9. **Prescription** (optional): the allergy banner stays visible. Then go to **Review & sign** → confirm → **Sign & finalize**. Optionally add an amendment.
9b. **Print** (optional): on the signed visit choose **Print prescription** or **Print summary**, then **Print** (or save as PDF). Open `/verify` in a private window and type the code under the QR code: it reads "Matches the clinic's record". After an amendment, the old summary's code reads "The record has changed since printing".
10. **Patient portal** (needs the clinic email for the sign-in code): sign in with the booking email and code. The Care plan and Prescriptions show only the shared items.

## AI clinical assistant
- **Model:** Qwen2.5-1.5B-Instruct, a free open-weights model (Apache-2.0, GGUF Q4_K_M quantisation). It runs **inside the API on this computer** using llama.cpp (LLamaSharp): on the graphics card through Vulkan when there is one, otherwise on the CPU (`Assistant__Gpu=Off` forces the CPU). There's no API key, no paid service and no internet access at run time.
- **Inputs:** documented facts only, with no identifiers:
  - medical history and allergy status
  - reason for visit and complaints
  - findings, tooth chart, planned steps and the doctor's notes
  - previous signed visits

  Names, phone numbers, emails, dates of birth and patient codes are never sent to the model.
- **Outputs:** a concise summary, structured S/O/A/P notes, missing-information alerts and suggested examination questions.
- **Workflow:** Generate → **Edit** → **Approve & save**, or Discard. Nothing enters the record without approval, and the model's original answer is kept for audit. For a draft from a conversation, only the checked note is kept.
- **Guardrails:**
  - The instructions forbid inventing findings, diagnosing or prescribing.
  - Decoding is grammar-constrained, so the answer is always the expected JSON shape. If it can't be read, nothing is saved.
  - The prompt separates **documented** from **not yet documented** facts.
  - The answer is then checked against the visit's own data. These checks are transparent, rule-based and labelled as such, not AI:
    - Missing-information items that refer to documented fields are dropped.
    - Plan or assessment text the doctor never entered is flagged.
    - Medication or diagnostic wording is flagged.
    - Flags are shown to the doctor. Nothing else is changed silently.
  - The assistant is available only to the visit's author and only on drafts. Reception and patients never see it.
- **If the model file is not installed**, the assistant says "not available" and generates nothing. There is no simulated output.
- **Limits:** a 1.5B model is small. Expect occasional imprecise wording, and generation takes about 2 seconds on the tested laptop GPU and 8 seconds on its CPU. It is a documentation aid, not clinical decision support, and the doctor remains responsible for every word.

### Other AI features (Phase 5)
Details, measurements and limits are in [`PHASE_5.md`](PHASE_5.md).
- **Voice input:** in the assistant dialog, record the conversation (with the patient's consent), correct the text, then generate the note. In the Dental chart step, dictate findings such as "tooth 36 occlusal caries" or "سن 36 تسوس إطباقي"; nothing is charted until you confirm the preview. Speech is recognised on this computer by Whisper large-v3-turbo (MIT licence), and recordings are never saved.
- **Ask this record:** on the patient record, ask in English or Arabic, for example "What was done to tooth 36?". The answer lists the documented entries with links to their sources and says when something is not documented.
- **Patient explanations:** on the patient record, **Explain to the patient** prepares a plain English or Egyptian Arabic text from signed entries. The doctor edits and approves it, then shares it to the portal or prints it. The standard texts still need review by a dentist and a native Arabic speaker.

### Optional: another AI server
The local model is the default, and no setting is needed for it. To use a server with an OpenAI-compatible API instead, set these for the API and restart it:
```text
Assistant__Provider=OpenAiCompatible
Assistant__Server__BaseUrl=http://localhost:8000/v1
Assistant__Server__Model=<model name>
Assistant__Server__ApiKey=<only if the server needs one; set it in the environment, never in a file in this repository>
```
A server on another computer receives clinical text. Names, contact details and chart codes are removed first, but this removal cannot catch every case. Such a server is therefore refused unless it uses HTTPS **and** both `Assistant__Server__AllowExternalPatientData=true` and `Assistant__Server__PrivacyApproval="<who approved it, when, on what basis>"` are set. The clinical lead sees the active provider and its state under **Audit log → AI**. Voice always stays on this computer.

## Development (demo) features vs production
| Feature | In development | In real use |
|---|---|---|
| Email | Optional. The preview profile writes messages to a local test inbox. The default profile allows booking without email and explains when sign-in is unavailable. | The clinic's Gmail address, connected in the app, or an SMTP relay (`Email__Provider=Smtp`). Patient sign-in requires working delivery. |
| Data | Synthetic people with reserved `.test` addresses, never written to by the clinic's mailbox | The clinic's own patients. Which privacy duties apply is the clinic's decision; the system claims no certification |
| Keys | Published in `appsettings.Development.json` | Made on the clinic's computer, sealed for its Windows account, never in the repository |
| Backups | None | Every day, encrypted, restored and compared |
| AI assistant | Real local model (optional download) | Same local model, or a configured server after a privacy approval; its output always needs doctor approval |
| E2E clock (`Dev:ClockStartsAt`) | Used only by the automated test stack | Refused outside Development |
| Cookies | HTTP on localhost | `Secure`: HTTPS, or `localhost` on the clinic's own computer |

## Tests
```bash
dotnet test DentalClinic.slnx                                  # API integration tests on PostgreSQL (incl. AI workflow)
cd apps/web && npm run typecheck && npm test && npm run build  # web unit/component tests
cd apps/web && npm run e2e                                      # browser E2E (Edge) on an isolated stack :5180/:5373
cd apps/web && npx playwright test -c playwright.live.config.ts # the first real day, in Production mode, about a minute
```
Deployment, staging and backups: [`DEPLOYMENT.md`](DEPLOYMENT.md).
[`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md) maps the results to U01–U15.

## Architecture
```text
apps/web/                  React 19 + TypeScript (Vite), three.js (3D chart, lazy-loaded)
src/Clinic.Api/            ASP.NET Core 10 minimal API: cookie sessions, policies, AI assistant (LLamaSharp)
src/Clinic.Domain/         Entities and rules (roles, appointment states, FDI permanent + primary teeth)
src/Clinic.Infrastructure/ EF Core + PostgreSQL (migrations, integrity triggers, synthetic seed)
src/Clinic.Ops/            clinic-ops: encrypted backup and verified restore (see DEPLOYMENT.md)
tests/Clinic.Api.Tests/    xUnit integration tests (real PostgreSQL)
models/                    Local AI model files (downloaded by setup-ai-model.ps1 and setup-speech-model.ps1; not committed)
```

## Security in brief
- **Sessions:** HttpOnly, SameSite=Strict cookies backed by a server session row, plus a CSRF header check and rate limits.
- **One-time codes:** stored hashed, single-use, expiring and limited to a few attempts.
- **Roles:** enforced by server policies. Reception never receives clinical data, and patients see only staff-verified charts and shared items.
- **Records:** signed visits can't be changed (amendments only, by the signing doctor or the clinical lead), enforced by PostgreSQL triggers. Doctors open charts only for patients in their care, or through reasoned, time-limited emergency access that the clinical lead reviews. A partial unique index prevents double booking.

The clinical catalogues and the procedural 3D tooth model are demonstration content and need review by a dentist before real use.
