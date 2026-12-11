# Test Report

Each entry records a full run of all three suites. Newest first.

| Date | Commit / state | Backend (xUnit, PostgreSQL) | Web (Vitest) | Browser E2E (Playwright) | Notes |
|---|---|---|---|---|---|
| 2026-12-11 | `e98a202` (baseline audit) | 55/55 | 45/45, typecheck clean | 19/19 (1.1 min; real AI model 13.6 s) | Isolated E2E stack: API 5180, web 5373, `dental_clinic_e2e` |

## How to run
```bash
dotnet test DentalClinic.slnx                       # API integration tests (real PostgreSQL, dental_clinic_test)
cd apps/web && npm run typecheck && npx vitest run  # web
cd apps/web && npm run e2e                          # browser E2E (Edge locally)
```
