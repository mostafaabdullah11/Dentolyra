# Deployment

## Status
**Not deployed.** The system runs as a local demo (`start-demo.ps1`). This document grows with Phase 1 (container build, staging compose, backups) and Phase 10 (CI/CD, monitoring).

Nothing is deployed publicly without the project owner's approval, and staging uses synthetic data only.

## Local demo
See `README.md`. In short:
- `start-demo.cmd` starts the demo, and `start-demo.ps1 -Fresh` gives fresh synthetic data.
- `stop-demo.ps1` stops it.
- Ports: web 5273, API 5080.

## Required configuration (production/staging)

| Setting | Purpose |
|---|---|
| `ConnectionStrings__Clinic` | PostgreSQL connection |
| `Otp__HashKey` | ≥32 random characters. The API refuses to start without it |
| `ASPNETCORE_ENVIRONMENT=Production` | Disables the dev mailbox and the dev clock |
