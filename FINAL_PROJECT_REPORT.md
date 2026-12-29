# Dental Clinic: final project report (2026-12-21)

**In one sentence:** all ten roadmap phases are built and pass their automated tests on this computer; the system is **not** ready for real patients, because clinical review, legal review, real email, hosting and a remote repository are still open, and none of those can be closed by code.

Test-passing software is not clinically validated software. Every clinical list, template, consent text, rule and AI output in this system has been checked by tests written by the developer (an AI assistant), not by a dentist.

## 1. Phases 1–10

| Phase | State | Commit | Report |
|---|---|---|---|
| 1 Foundation repair (F1–F12) | Done | `platform-upgrade` history | `IMPLEMENTATION_STATUS.md` |
| 2 Clinical information system | Done | `24a77ff`…`086d92c` | `IMPLEMENTATION_STATUS.md` |
| 3 Charting and 3D | Done | `c863a23`…`87789e3` | `PHASE3_DESIGN.md`, `IMPLEMENTATION_STATUS.md` |
| 4 Imaging centre | Done | `d74df63`…`fca7f94` | `PHASE4_DESIGN.md`, `IMPLEMENTATION_STATUS.md` |
| 5 Advanced AI (local models only) | Done | `669a6f6` | `PHASE_5.md` |
| 6 Patients and reception | Done; the four missing items (online forms and consent, messaging, portal/guardian access, chairs) were added in this mission | `98bac50` + uncommitted | `PHASE_6.md` |
| 7 Specialties | Done | `fa01f14` | `PHASE_7.md` |
| 8 Practice management (Manager) | Done | uncommitted | `PHASE_8.md` |
| 9 UI/UX, Arabic/RTL, accessibility | Done | uncommitted | `PHASE_9.md` |
| 10 Production engineering | Done except what needs a remote repository or a host | uncommitted | `PHASE_10.md` |

**Blocked externally (not code):** CI/CodeQL/Dependabot need a remote; container images and staging need Docker or a host; real email needs an SMTP provider; SMS needs a paid provider; electronic insurance claims need a clearing house; CBCT viewing needs a separate Orthanc/OHIF server (documented, optional).

## 2. Workflows verified end to end (browser → API → authorization → validation → PostgreSQL → audit → screen)

Each line is covered by at least one Playwright spec on the real API and an isolated database (spec numbers in brackets), plus backend integration tests for authorization, validation and concurrency.

- **Public site → booking → confirmation:** booking with an emailed code, double-booking race, cancel and move from the email link (01, 03, 26).
- **Patient:** portal sign-in, appointments, "I'm here", bills and receipts, shared images and explanations, forms and consent at home, consent withdrawal, messages, record download (01, 05, 22, 25, 26, 28, 30).
- **Reception:** identification, registration, walk-in, check-in, waiting room, hand-off to the doctor, checkout and payment, waiting list, reminders, portal access after an ID check, asking for forms, chairs (07, 26, 28, 30).
- **Doctor:** record, timeline, medical history, examination and SOAP, 2D/3D chart, perio chart, cross-sections, scans, imaging with measurement, comparison and sharing, treatment plans with signed consent, specialty records, signed visit, amendments, follow-ups, templates, printing with QR verification (04, 06, 10–22, 27).
- **AI (local model, never sent outside):** scribe from text, voice with recorded consent, review and approval by the dentist, record questions with sources, patient explanations; nothing is saved to the record without the dentist (08, 23, 24, 25).
- **Manager:** permissions, invoices, payments, refunds, insurance claims, payroll, expenses, inventory with batches and expiry, lab orders, sterilisation and equipment logs, reports, branches (28).
- **Staff administration and security:** staff lifecycle, password change and recovery, two-step sign-in with an authenticator app and recovery codes, role separation, emergency access with a reason, audit viewer (02, 05, 09, 30).
- **Language and accessibility:** every page of every role in English and Arabic: axe WCAG 2.1 A/AA, no horizontal overflow at 820 and 390 px, no untranslated interface text, language switch, global search (29).

## 3. Test results (final runs, 2026-12-21)

| Suite | Result |
|---|---|
| Backend (`dotnet test`, real PostgreSQL) | **781 passed, 0 failed, 4 skipped** (785). The 4 skipped are the opt-in real-model evaluations, run separately below |
| Web unit tests (Vitest) | **432 passed, 0 failed** (34 files) |
| Typecheck, production build | Clean; start chunk 79 kB gzip |
| Browser end to end (Playwright on Edge, real API, isolated PostgreSQL) | **78 passed, 0 failed**: 30 on stack 0 and 42 on stack 1 side by side, then the 6 local-AI tests alone |
| Real local model, record questions (GPU, Qwen2.5-1.5B) | **47 of 47** passed, 0 false statements shown |
| Production rehearsal (`node deploy/rehearse.mjs`) | **21 of 21 checks**; load 40 people, 4,459 requests, 149/s, p50 10 ms, p95 28 ms, p99 170 ms, 0 errors |
| Migration on copies | Upgrade through 22 migrations, two rollbacks, second upgrade: no rows lost; rollback refused when patient data exists |
| `npm audit`, NuGet vulnerable packages | 0, 0 |

**How the earlier failures were handled, not hidden:**
- The Phase 8 timeout of `01-golden-path` came from running it beside the local-AI specs. The AI specs now run alone after the two halves; `01` passed in every run of this mission. No time limit was raised.
- `19-imaging` (first X-ray draw under 500 ms) passed in every full run of this mission; nothing was changed for it. It has failed now and then in earlier phases on this laptop.
- During this mission the full runs found real bugs that single runs had missed (a team page too wide on phones, review dates one day late after 23:00); both were fixed and the whole suite was run again.
- The real-model evaluations for the scribe, explanations and speech were not rerun: their code did not change in this mission (results in `PHASE_5.md`).

## 4. Security and financial integrity

- Cookie sessions stored in the database, CSRF header, strict CSP (`script-src 'self'`), security headers, rate limits, one-time codes hashed with a server key, staff two-step sign-in, every role checked on the server (tests per endpoint group), patient data scoped to linked records only.
- Signed visits, history, consent, audit and ledger rows are protected by PostgreSQL triggers (update/delete refused, HTTP 409); money is decimal, every posting is double-checked in one transaction; concurrent payments and refunds are tested; a refund can never exceed what was paid.
- No NuGet package with a known vulnerability; `npm audit` 0. No secrets in the repository (`.gitleaks.toml` prepared; gitleaks itself runs in CI only).
- No penetration test or external review was done. No compliance or certification is claimed.

## 5. Migrations, backup and restore

- **Upgrade path on a throwaway copy of the local development database** (still on the 4 December schema, 88 rows): all 22 migrations applied, no row lost, patients identical; rolled back to Phase 8 and to Phase 7 without loss; upgraded again. The copy was dropped.
- **Rollback refusal:** on a copy holding patient forms, messages and ledger entries, rolling back is refused with a clear reason and nothing changes. Found and fixed: the rollback script of the new migration had a SQL syntax error (`DO $` instead of `DO $$`).
- **Backup and restore:** `clinic-ops` encrypted backup, restore into a scratch database, every table compared; in the rehearsal the release then started on the restored copy and the same account signed in (recovery 6.9 s on an empty clinic).
- The local development database itself was **not** upgraded; it upgrades when the demo is next started.

## 6. Bugs found and fixed in this final mission

Lost typed medicines/allergies (patient form and doctor's history editor); no sign-in code for a patient who signs out and back in within a minute; staff told an email would go when it would not; Arabic record question not understood; review and recall dates one day late after a visit signed after 23:00 (summer-time change in Cairo); broken rollback SQL; Enter in global search swallowed while loading; a page crash from an effect returning a Promise in the new Edge; translated avatar initials; plus accessibility, contrast, overflow and table-layout fixes (`PHASE_9.md`).

## 7. Remaining limits

- Arabic interface text was written by an AI assistant: needs a native speaker and, for clinical words, a dentist. Emails are English only.
- Automatic accessibility checks only; no screen-reader user testing.
- Single API instance assumed; Today/queue refresh every 20 s, not live.
- Local AI is slow on a busy computer; voice and record questions can take minutes when other heavy work runs.
- The X-ray first-draw timing test (`19-imaging`) has failed now and then on this laptop in earlier phases; it passed in every run of this mission.
- FHIR export is not validated by an official validator.
- See the "Limits" sections of `PHASE_5.md` … `PHASE_10.md` for feature-level limits.

## 8. Owner approvals needed before real patients

1. **Git:** review and commit Phase 8, the Phase 6 additions, Phase 9 and Phase 10 (all uncommitted).
2. **Clinical validation:** a dentist reviews terminology, medicine and allergy lists, safety rules, templates, the seven specialty forms, consent wording (the demo consent texts say "sample text") and the AI behaviour; decides whether the AI features are used at all with real patients.
3. **Legal and privacy:** review under Egyptian data-protection law (Law 151/2020) and the university's rules: consent texts, retention, who may export records, breach procedure.
4. **Money:** billing start date (`BillingFrom`), real prices, salaries, commission rates, whether VAT applies, opening balances (none were imported).
5. **Email and SMS:** an SMTP provider and sender domain (SPF/DKIM); whether SMS is wanted.
6. **Hosting:** host, domain, TLS, off-site backup storage, who receives alerts; then a staging run with synthetic data before any real data.
7. **Repository:** a private remote so CI, CodeQL, Dependabot and gitleaks can run.
8. **Live data:** whether and how existing records are migrated (never done here).
9. Open product decisions already listed in `PHASE_6.md`–`PHASE_8.md` (doctor may call patients in; leave blocks bookings; guardian ID check required).

## 9. Deployment readiness checklist

| Item | State |
|---|---|
| Release build, API serves the web app, Production mode | Verified (rehearsal) |
| Secrets only from the environment; demo data refused in Production | Verified (rehearsal) |
| Security headers, CSRF, metrics token | Verified (rehearsal) |
| Nightly encrypted backup, verified restore, start on the restored copy | Verified (rehearsal) |
| Load: 40 people at once | Verified: 4,459 requests, p95 28 ms, 0 errors |
| Migration up/down and refusal on copies | Verified |
| Container images and staging stack | Written, not built (no Docker here) |
| CI pipeline | Written, never run (no remote) |
| Real email delivery | Not tested (no provider) |
| TLS certificate, domain, host, off-site backups, alert receivers | Owner |
| Clinical, legal and language review | Owner |
| Production deployment | **Not done; needs the owner's approval** |

## 10. Git state

Branch `platform-upgrade`, no remote, HEAD `fa01f14` (Phase 7). 118 tracked files modified and 72 new paths, all unstaged (Phase 8, the Phase 6 additions, Phase 9, Phase 10 and these reports). Nothing was staged, committed, pushed, merged or deployed in this mission.
