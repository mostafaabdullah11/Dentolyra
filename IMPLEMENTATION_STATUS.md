# Implementation Status (durable tracker)

Update this file at the end of every work session and phase. Future sessions resume from here.

| Field | Value |
|---|---|
| Baseline | `e98a202` (2026-12-04): 55 API / 45 web / 19 E2E tests passing (re-verified 2026-12-11) |
| Current phase | **Phase 1: Foundation repair**, in progress |
| Last verified commit | `e98a202` |

## Phase checklist

| Phase | Status | Commit | Notes |
|---|---|---|---|
| 0 | Done | `3b9d7d6`…`e98a202` | Original university scope. See `CURRENT_SYSTEM_AUDIT.md` |
| Planning | Done | (this commit) | `FEATURE_MATRIX.md`, `MASTER_ROADMAP.md`, `ARCHITECTURE.md`, `TEST_REPORT.md`, `DEPLOYMENT.md` |
| 1 Foundation | In progress | — | See below |
| 2 Clinical information system | Not started | — | |
| 3 Charting and visualization | Not started | — | |
| 4 Imaging centre | Not started | — | |
| 5 Advanced AI | Not started | — | |
| 6 Patients and reception | Not started | — | |
| 7 Specialties | Not started | — | |
| 8 Practice management | Not started | — | |
| 9 UI/UX and i18n | Not started | — | |
| 10 Production engineering | Not started | — | |

## Phase 1 items

- [ ] F1 Patient code sequence
- [ ] F2 SMTP email and an honest "not configured" state
- [ ] F3 Clinical access policy and emergency access
- [ ] F4 Amendment policy and DB immutability triggers
- [ ] F5 Cross-visit treatment completion
- [ ] F6 Staff lifecycle and password change/reset/recovery
- [ ] F7 Identity corrections
- [ ] F8 Environment-aware demo footer
- [ ] F9 `CLAUDE.md`
- [ ] F10 Approved AI note in the record
- [ ] F11 Data-protection keys in the DB, AI concurrency option
- [ ] F12 Backup/restore CLI, SPA hosting, Dockerfile/compose, background job
- [ ] Audit viewer

## Known blockers (external)
- **Docker** is not installed on the development machine. Container files can be written, but building and running them can't be verified here.
- **Real email** needs SMTP credentials. Without them the code is tested against a local test SMTP server.
- **Git remote:** none, so CI has never run.
- **Licensed anatomical 3D assets:** none sourced yet.
- **Clinical review** of catalogues and templates by a dentist.
