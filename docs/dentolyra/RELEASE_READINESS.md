# Dentolyra private release readiness

**Decision on 30 December 2026** — Ready for a supervised deployment trial on an approved, isolated Linux x64 host. Clinical use still requires the site checks and approvals below. No server, tailnet, public service or real patient migration was provisioned.

Use **Dentolyra-merged-private.zip** and its matching **.zip.sha256** file. This package supersedes the two earlier private builds. It includes the combined clinical, reception, language, sign-in and deployment changes on the local `platform-upgrade` branch. The current source package includes the doctor and reception patient lookups, messaging and appointment changes, the private gateway and its read-only probe. It contains no clinic database, deployment secrets, demo scans or local model weights. It builds the web application, API and backup tool on the target machine.

```bash
sha256sum -c Dentolyra-merged-private.zip.sha256
unzip Dentolyra-merged-private.zip -d dentolyra-ready
cd dentolyra-ready
node deploy/private/check.mjs sample
```

Use a new directory and stop on any error. The SHA-256 of this build is `160987789552a7b3075d8903155242909f1171c08754d5ca1bb629784e484c9c`. Continue with the [private deployment guide](../../deploy/private/README.md). The staging file alone enables demo mode by default.

## Requested capabilities

| Area | Verified in the local release cycle | Remaining limit |
| --- | --- | --- |
| Decision support | The doctor's visit workflow requires a reason for high-severity overrides. Signing and role checks remain in place. | A clinician reviews decisions. The tool does not prescribe independently. |
| Operational data | A clean clinic starts without example patients. The private configuration disables seeding, resets and browser setup, rejects a demo volume and forces staff two-step enrolment. | The local development preview uses synthetic patients. Plan and approve any future record migration separately. |
| Drug search | The built-in reference works without a populated patient list. The UI discards outdated search results. | Check local products, brand names and coverage before use. |
| Interactions | Two medicines entered together now show a detected high-severity interaction. Overlong entries are rejected. The UI distinguishes an incomplete comparison from a completed check. | The reference covers a subset of products and pairs. No match cannot establish safety. |
| VPN | Private Compose publishes only the loopback gateway. The real Caddy process and API passed local host, routing and access checks. | A live VPN, HTTPS and device policy test are pending. This choice also restricts patients and online booking to approved devices. |
| Alerts | Tested warnings during prescribing and signing, alert error states and access by role. | Verify email delivery and operational alerts at the chosen site. No outgoing mail was configured for the trial. |

The [before](screens/clinical-check-before.jpg) and [after](screens/clinical-check-after.jpg) captures show the same synthetic single-line medicine check. No clinic record was used.

## Local integration preview

Use [the optional preview profile](../../README.md) with the isolated demo database. [English desktop](screens/merged-patient-start.jpg) and [Arabic mobile](screens/merged-patient-ar.jpg) show the same patient entry point. A browser requested a one-time code, read the locally captured test message, submitted the code and verified a patient session. The development profile and messages are excluded from the deployment archive. Check delivery through an approved sender separately on the deployment host. The guest booking link remains available when email is off.

The six BPE selectors keep the patient's right on the viewer's left in both languages. Numeric tooth ranges and the recorded sextant sequence retain their reading order. Changing interface language reloads the page. Wait for the visible draft confirmation before changing languages during a visit.

## Medicine reference and clinical approval

The [embedded snapshot](../../src/Clinic.Infrastructure/DrugData/drugs.json) was built on 27 December 2026 with a 25 December label date. It contains 200 medicines, 28 combinations and 2,896 label-derived interaction pairs. 187 entries have a linked label, 195 have an RxCUI and 191 have an ATC code. The remaining 13 medicines lack a linked product label. Pair counts do not measure independently confirmed clinical rules.

The [reference builder](../../tools/drug-data/build.mjs) uses openFDA and NLM terminology. Sample label checks covered [ibuprofen](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=0170876a-d8cd-4a2d-8397-db2acdf72ffb) and [warfarin](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=1244c338-9140-425a-bf2a-9da6b4ac0287). See [openFDA's limitations](https://open.fda.gov/apis/drug/label/). A dentist and pharmacist should review the local formulary, evidence, translations, dose and patient-specific limitations, escalation rules and the update process before real use. The entire dataset has not received clinical validation.

## Evidence and scope

| Verification | Result |
| --- | --- |
| Integrated web source | TypeScript passed. 530 tests passed across 42 files. A clean install and production build from the archive succeeded. Two lazy chunks for Arabic and 3D controls exceed the 500 kB warning threshold. |
| API | 209 targeted tests passed earlier in this release cycle. 52 focused tests passed on the combined patient-selection and medication changes before the preview profile was added, including scheduling, access, two-step authentication, medicines and recovery. The first isolated rerun omitted synthetic scans. Restoring the fixtures to the test copy resolved the failures. Counts overlap. |
| Browser | 15 scenarios passed across two isolated runs. They covered all four roles, language, accessibility, dark mode, medicine search and alerts, fixed BPE orientation, signing and periodontal charts. The initial signing test reloaded the page before the history review was saved. It passed after the test waited for draft confirmation before switching language. |
| Production rehearsal | 27 checks passed on disposable databases, including an empty clinic, demo rejection, medication checking, encrypted backup and recovery. Recovery took 6.6 seconds on the small trial clinic. A separate 40-user synthetic exercise made 4,319 requests with zero errors and a 37 ms p95. These are local observations. |
| Final ZIP | All 444 files matched the source snapshot. Release builds for the API, web and backup tool passed. 15 checks passed from the extracted build including first owner setup, forced password change and enrolment, secure cookie flags, demo login denial, anonymous access denial, refusal of preview mail in production and the real loopback gateway. |
| Deployment | Compose rendered the private model. Unsafe port, demo and authentication variants were rejected. Test initialization refused an invalid host and refused to overwrite existing keys. Both Caddy files validated. The loopback test substituted local bind and upstream addresses for Docker networking. |
| Dependency and secret scans | Production npm and transitive NuGet checks reported no known vulnerabilities in the scans run. Gitleaks passed on the final archive contents and repository history. Two exact historical test-only findings were reviewed and excluded. |

## Before opening access

1. Confirm the approved host, intended users and data-handling policy. This release assumes private access for everyone. A public patient portal requires a separate deployment decision.
2. Build and run both Linux images on the target host. Docker Engine and Tailscale were unavailable on the development machine. The new container CI step has not run remotely. Use a separate volume, fresh keys and a restricted, writable backup location.
3. Follow the [gateway and VPN checks](../../deploy/private/README.md). Run both probe modes, test denial from unapproved devices, check HTTPS and confirm rate limiting works for multiple users. Never expose the development server.
4. Verify the first owner, two-step recovery, least-privilege roles and SMTP one-time codes with approved test accounts. Exercise browser flows, 2D and 3D charts and any required local speech or assistant models on the target host.
5. Run the nightly backup job, test an off-host restore including encrypted files and confirm monitoring, alert delivery and rollback. Protect storage keys separately. Record clinical and operational approval before collecting real data.
