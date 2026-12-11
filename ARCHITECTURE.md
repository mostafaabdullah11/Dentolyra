# Architecture

## Overview
Dental Clinic is a **modular monolith**:

```text
Browser (React 19 SPA, three.js)
   │  same-origin HTTPS; cookie session + X-Requested-With header
   ▼
ASP.NET Core 10 API (single deployable)
   ├─ Auth & sessions (cookie + server-side session rows, CSRF header, rate limits)
   ├─ Modules: Public booking · Reception · Doctor/Clinical · Portal · AI assistant · Admin (staff, audit)
   ├─ Services: Scheduling, OTP, Email (SMTP | DevMailbox | None), ClinicalAccess, AI model host
   ├─ Background jobs (IHostedService): housekeeping (expired booking requests, OTP challenges, sessions)
   └─ Static hosting of the built SPA in production (wwwroot + SPA fallback)
   ▼
PostgreSQL (EF Core migrations; constraints and triggers enforce invariants)
```

## Why a monolith
The clinic has one team, one database and strong transactional needs: booking races, sign-and-complete in one transaction, and audited financial records later. A monolith keeps those transactions simple and the deployment small.

Separate processes are used only where a mature external tool is clearly better, and these are planned, not yet built:
- an optional Orthanc DICOM server, for CBCT and PACS needs
- an optional speech-to-text runtime

## Invariants enforced in the database (not only in code)

| Invariant | Mechanism |
|---|---|
| No double booking | Partial unique index `ux_appointments_active_slot` |
| Valid FDI teeth | Check constraint `ck_tooth_fdi` |
| Staff roles | Check constraint `ck_staff_role` |
| One visit per appointment | Unique index |
| Lost updates | `xmin` row versions on appointments and visits |
| Patient chart codes unique and race-free | Sequence `patient_code_seq` (Phase 1) |
| Signed visits and their children are immutable | Triggers (Phase 1) |
| Append-only medical history, amendments, audit, appointment events | Triggers (Phase 1) |

## Security model
- **Sessions:** HttpOnly SameSite=Strict cookie containing a session ID. Each request is validated against `Sessions` (revocable, expiring). The CSRF header is required on unsafe methods. No CORS.
- **Authorization:** named policies. Resource checks (clinical access, visit authorship, portal links) live in the endpoint layer and are covered by tests.
- **Secrets:** environment variables only. The production configuration ships with empty secrets, and the API refuses to start without the required ones.
- **Data protection keys:** stored in PostgreSQL (Phase 1), so cookies survive restarts and work across instances.

## AI
- `IAssistantModel` hosts a local GGUF model in-process with LLamaSharp (CPU). Phase 5 turns this into a provider abstraction: local (CPU/GPU) plus an optional OpenAI-compatible endpoint, off by default.
- Every output is a draft. Approval, attribution and raw-output audit are stored, and nothing is written to the clinical record without the doctor.

## Frontend
- **Folders:** `pages/` (role areas), `features/` (booking, visit, odontogram, reception), `components/` (ui, domain, layout), `data/` (typed API client).
- **Server is the source of truth:** UI permissions only mirror the server.
- **Lazy-loaded heavy modules:** the 3D chart now, imaging later.
