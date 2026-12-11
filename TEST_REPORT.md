# Test Report

Each entry records a full run of all three suites. Newest first.

| Date | Commit / state | Backend (xUnit, PostgreSQL) | Web (Vitest) | Browser E2E (Playwright) | Notes |
|---|---|---|---|---|---|
| 2026-12-11 | Phase 2d (visit templates, request time limits) | 119/119 (incl. 3 template integration tests: visibility and scope permissions; validation, case-insensitive uniqueness, concurrency and audit; 8 parallel "applied" calls counted exactly, other doctor 403, signed visit 409) | 81/81 (incl. 4 merge-rule tests, 3 in-visit dialog tests, 2 management tests, 3 request-timeout tests), typecheck clean | 25/25 (1.9 min) | New E2E `12-visit-templates`; screenshots 13–16. **"Opening visit…" investigation:** not reproduced: golden path passed 4/4 with `--repeat-each 4` while all 16 CPU cores were saturated by a synthetic load (first run 35.8 s cold, others ~16 s), and in every full run since 2a. The only way found for the page to stay on "Opening visit…" indefinitely was a request with no time limit stalling in the vite-preview proxy; the client now ends such requests after 30 s with a retryable error that names the cause. The spec's own timeouts were not changed. Status: mitigated and instrumented, not proven fixed |
| 2026-12-11 | Phase 2c (structured examination, SOAP view) | 116/116 (incl. 7 exam/BP rule unit tests, 3 integration tests: validation, immutability, BP acknowledgement, history-at-signing) | 68/68, typecheck clean | 24/24 (1.7 min) | New E2E `11-examination-and-soap`; screenshots 10–12 |
| 2026-12-11 | Phase 2b (unified patient timeline) | 107/107 (incl. 3 history-diff unit tests, 2 timeline integration tests: content, order, access, drafts, emergency access, audit) | 65/65, typecheck clean | 23/23 (1.0 min) | Spec 10 extended to check the timeline in the browser; spec 06 now opens the signed visit from the timeline (the record opens on the timeline by default) |
| 2026-12-11 | Phase 2a (terminology, medicines, safety checks) | 102/102 (incl. 7 safety-rule unit tests, 5 terminology/safety integration tests) | 62/62, typecheck clean | 23/23 | New E2E `10-terminology-and-safety`. Observed: the golden-path spec timed out 3 times at "Opening visit…" in runs made straight after builds, when the whole suite took ~3 min instead of ~1 min; not reproduced in 9 standalone runs or the final full run. Recorded as load-related flakiness to keep watching, not as fixed |
| 2026-12-11 | Phase 1 (foundation repair) | 90/90 (incl. 25 foundation, 10 backup/restore) | 55/55, typecheck clean | 22/22 (1.2 min) | Plus: Production build served by the API in Edge with the strict CSP (no violations); `clinic-ops` backup → verify on `dental_clinic_test` (26 tables match); Release publish incl. linux-x64 `clinic-ops`. Docker images not built (no Docker) |
| 2026-12-11 | `e98a202` (baseline audit) | 55/55 | 45/45, typecheck clean | 19/19 (1.1 min; real AI model 13.6 s) | Isolated E2E stack: API 5180, web 5373, `dental_clinic_e2e` |

## How to run
```bash
dotnet test DentalClinic.slnx                       # API integration tests (real PostgreSQL, dental_clinic_test)
cd apps/web && npm run typecheck && npx vitest run  # web
cd apps/web && npm run e2e                          # browser E2E (Edge locally)
cd apps/web && npx playwright test -c playwright.presentation.config.ts presentation/phase1.spec.ts   # Phase 1 screenshots (phase2.spec.ts for Phase 2)
```
