# Deployment

## Status
- **Not deployed anywhere.** The system runs as a local demo (`start-demo.ps1`).
- A **staging stack** (synthetic data only) is prepared in `Dockerfile` and `deploy/staging/`.
- The pieces of that stack have been verified separately on the development machine:
  - Release publish of the API.
  - The API serving the built web app in Production mode.
  - The strict CSP, checked in Edge with no violations.
  - Encrypted backup with a verified restore.
- The first production day is rehearsed end to end by `node deploy/rehearse.mjs` (21 checks; see *Rehearsal* below).
- **The container images themselves have not been built or run on this machine**, because Docker is not installed here. The `containers` job in `.github/workflows/ci.yml` builds them and validates the compose file and Caddyfile as soon as the project has a private repository.

Nothing is deployed publicly, and no service is purchased, without the project owner's approval. Staging uses synthetic data only.

## Local demo
See `README.md`:
- `start-demo.cmd` starts the demo; `start-demo.ps1 -Fresh` starts it with fresh synthetic data.
- `stop-demo.ps1` stops it.
- Ports: web 5273, API 5080.

## Single deployable unit
`dotnet publish src/Clinic.Api -c Release` produces the API. Copy the built web app (`apps/web/dist`) into its `wwwroot/`.

When `wwwroot/index.html` exists, the API:
- serves the SPA and its assets;
- answers unknown paths with `index.html`, so deep links work;
- keeps `/api/*` and `/dev/*` as real 404s.

No separate web server is needed behind the TLS proxy. The Dockerfile `api` target does exactly this.

## Staging stack (`deploy/staging/compose.yaml`)

| Service | Image | Role |
|---|---|---|
| `caddy` | `caddy:2` | The only service with published ports (80/443). Terminates TLS automatically and proxies to the API |
| `api` | Dockerfile target `api` | ASP.NET Core API and web app; runs as a non-root user; health check on `/api/health/db` |
| `db` | `postgres:18-bookworm` | PostgreSQL; stays on the private network |
| `nightly` | Dockerfile target `ops` (profile `nightly`) | Verified backup every night at 02:00 UTC, with retention |
| `prometheus` | `prom/prometheus` (profile `monitoring`) | Metrics and alert rules; reachable from the host only |
| `ops` | Dockerfile target `ops` (profile `ops`) | One-shot `clinic-ops` backup/restore tool, built on the PostgreSQL 18 image so `pg_dump` matches the server |

### Starting staging
```bash
cp deploy/staging/.env.example deploy/staging/.env           # fill in every secret
docker compose -f deploy/staging/compose.yaml --env-file deploy/staging/.env up -d --build
```

### TLS
- `CADDY_TLS=internal` uses Caddy's own certificate authority. Use this on a private staging host; browsers will ask you to trust its root.
- For a public DNS name, set `CADDY_TLS` to an ACME contact email to get Let's Encrypt certificates. A public deployment needs the owner's approval.

### Proxy trust
`Proxy__TrustForwardedHeaders=true` makes the API trust `X-Forwarded-For`/`-Proto` from any peer. This is safe only because the API port is not published. **Never expose port 8080 directly** with this setting on.

## First production day
1. Set `SEED_SYNTHETIC_DATA=false`, `REQUIRE_TWO_STEP=true` and every secret. In Production the API **refuses to start** with demo data unless `Clinic__DemoMode=true` is set as well (a staging or demo server without real patients).
2. Start the stack. The tables are created; there are no accounts, visit types, chairs or prices.
3. Create the clinical lead's account. It works only while no staff account exists, and prints a temporary password once:
   ```bash
   clinic-ops first-account --name "Dr. …" --email … --specialty "…"
   ```
4. The clinical lead signs in, chooses a password, sets up the authenticator app, then adds staff, visit types and working hours. The Manager adds branches, chairs and prices.
5. Check *Clinic administration → System*: database, last verified backup and waiting emails.

## Rehearsal
`node deploy/rehearse.mjs` (about two minutes, no Docker) builds the release and runs it in Production mode against throw-away databases on this computer: demo guard, first account, forced password change, cookies, headers, metrics token, nightly backup, restore into a new database, sign-in on the restored copy, then 40 simulated people for 30 seconds on a synthetic copy (limits: p95 500 ms, p99 1.5 s, no errors). It uses port 5190 and drops its databases.

## Upgrades and going back
1. Make a verified backup (`clinic-ops nightly`). 2. Start the new version; it applies its migrations. 3. Check *System* and sign in. To go back, restore that backup into a new database and start the old version on it; do not run migrations backwards on real data.

## Monitoring
- `GET /api/health` (process) and `/api/health/db` (process and database) are anonymous and carry no details.
- `GET /metrics` (Prometheus format) exists only when `Ops__MetricsToken` is set and needs that bearer token. Caddy answers 404 for it from outside. It holds counts, times, route patterns and backup age; never names or record contents.
- `deploy/monitoring/alerts.yml` covers: system down, database down, no verified backup for 36 hours, more than 1% errors, slow requests, stuck emails, many refused sign-ins. **Sending alerts to a phone or mailbox needs an Alertmanager with the clinic's own account** (owner decision).
- Logs: `Logging__Console__FormatterName=json` gives structured logs. Request logs hold route patterns, status and time, never names, search words or bodies.

## Configuration (environment variables)

| Setting | Purpose |
|---|---|
| `ConnectionStrings__Clinic` | PostgreSQL connection |
| `Otp__HashKey` | 32 or more random characters. The API refuses to start without it |
| `Storage__CurrentKey`, `Storage__Keys__<id>` | File vault master keys (Phase 4): each key is base64 of 32 random bytes; `CurrentKey` names the one used for new files. Outside Development the API refuses to start without one. Staging maps them from `STORAGE_CURRENT_KEY`, `STORAGE_KEY_K1` and the optional rotation slot `STORAGE_KEY_K2` (a blank slot is ignored) |
| `ASPNETCORE_ENVIRONMENT=Production` | Refuses the dev clock and the test-only `Folder` email provider |
| `Database__MigrateOnStartup` | Apply EF migrations (including the integrity triggers) at startup |
| `Database__SeedDemoData` / `Clinic__DemoMode` | Synthetic demo data and demo notices. **Must be false wherever real records are kept** |
| `Proxy__TrustForwardedHeaders` | See *Proxy trust* above |
| `Sessions__CookieSecure` | `Always` behind TLS (default) |
| `Email__Provider` | `None` or `Smtp`. With `None`, features that need email (patient sign-in codes, staff password recovery) answer 503 with a clear message and the pages say email is not set up; online booking works without email. (`Folder` saves messages as files for the automated tests and is refused in Production) |
| `Email__FromAddress`, `Email__Smtp__Host/Port/Security/Username/Password` | Any SMTP relay. Invalid settings stop startup |
| `Notices__Enabled`, `Notices__IntervalSeconds` | Appointment emails: confirmed, moved, cancelled, reminder, next visit due (enabled by default, every 30 s). Nothing is sent while `Email__Provider` is `None` |
| `Housekeeping__Enabled`, `Housekeeping__IntervalMinutes` | Background cleanup of expired OTP challenges, unconfirmed booking requests and old sessions (enabled by default) |
| `Auth__RequireTwoStep` | `true`: staff cannot work until two-step sign-in is set up. Every staff member can turn it on themselves in any case |
| `Ops__MetricsToken` | Turns on `/metrics` (32 or more random characters) |
| `Assistant__ModelPath`, `Assistant__MaxConcurrent`, `Assistant__QueueTimeoutSeconds` | Local AI model (optional; mounted read-only at `/models`) |

**Printed QR codes (Phase 2f).** The QR code on a printout points to `/verify/{code}` at the address the doctor's browser used to open the app. Doctors must therefore use the clinic's real address (not `localhost` or an internal IP) when printing, or patients and pharmacists can't open the check. The `/verify` page and `GET /api/public/verify/{code}` are anonymous and use the `public` rate limit. No extra setting is needed.

**3D scan uploads (Phase 3e).** A scan file may be up to 100 MiB (5 M triangles), and the scan-upload route `POST /api/doctor/patients/{id}/scans` accepts a body of up to 101 MiB; every other route keeps Kestrel's default limit. The staging Caddyfile therefore allows 110 MB on that path only and keeps 25 MB elsewhere. Any other proxy in front of the API needs the same exception (for nginx, `client_max_body_size 110m` in a `location` for that path). The Caddyfile change was written without a Caddy binary on this machine, so it has **not been run**; check it with `caddy validate` on the staging host. Scans are stored in the database (`ScanChunks`, 1 MiB rows), so database size and backup size grow with them: plan disk space accordingly. The encrypted backup and the verified restore include them with no extra step.

**Images and the file vault (Phase 4a).** X-rays, photos, documents and new 3D scans are stored encrypted in the database (`StoredFiles`, `StoredFileChunks`): each file has its own random data key (AES-256-GCM, 1 MiB chunks) wrapped by a master key that is never stored in the database.
- **Generate a key:** `openssl rand -base64 32` (PowerShell: `[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))`). Keep a copy offline, apart from the backups and from the backup passphrase.
- **Rotate:** put the new key in the free slot (`STORAGE_KEY_K2`), set `STORAGE_CURRENT_KEY=k2`, restart. New files use the new key; older files still open with the old one, so keep it configured. (Re-wrapping older files under the new key is not automated yet.)
- **Losing the key loses the files.** A database backup holds the encrypted files but not the key: a restore needs the backup passphrase **and** the vault master key(s). Without them the images cannot be read, by design.
- **Upload size:** an image may be up to 60 MiB plus a small preview; `POST /api/doctor/patients/{id}/images` accepts up to 62 MiB. The staging Caddyfile allows 66 MB on that path (110 MB for scans, 25 MB elsewhere). Like the scan rule, this Caddyfile change and the compose change have **not been run** on this machine (no Docker or Caddy installed); check with `caddy validate` and `docker compose config` on the staging host.

**Scheduling upgrade (Phase 6).** Migration `SchedulingAndReception` creates the PostgreSQL extension `btree_gist` (trusted since version 13, so the database owner may create it) and constraints that forbid overlapping active appointments of one doctor or one patient. If such overlaps already exist, the migration stops and changes nothing: move or cancel them, then start again. Take a verified backup first.

**Single instance.** Rate limits and the AI model queue are held in memory per process. Data-protection keys (cookie encryption) are stored in PostgreSQL, so restarts and restored backups keep sessions valid. Run one API instance until Phase 10 adds distributed rate limiting.

## Backups (`clinic-ops`)
`clinic-ops` (in `src/Clinic.Ops`) works as follows:
- `pg_dump` streams **directly into an AES-256-GCM archive**, so no plaintext copy touches the disk.
- The key comes from a passphrase via PBKDF2-SHA256 with 600,000 iterations.
- Chunks are authenticated individually, so tampering, truncation and reordering are all detected.
- Row counts are recorded inside **the same database snapshot** the dump uses, so they match exactly even on a busy system.

Secrets come only from the environment:
- `ConnectionStrings__Clinic`
- `DENTAL_BACKUP_PASSPHRASE` (16 characters or more; store it apart from the backups)
- optional `PG_BIN`

```bash
clinic-ops backup  --out clinic-2026-12-11.dcbak      # never overwrites an existing file
clinic-ops inspect --in  clinic-2026-12-11.dcbak      # decrypts the manifest only: tables, row counts, migration
clinic-ops verify  --in  clinic-2026-12-11.dcbak      # restore into a scratch DB, compare every table, drop it
clinic-ops restore --in  clinic-2026-12-11.dcbak --target-db dental_clinic_restored
```

With Docker:
```bash
docker compose -f deploy/staging/compose.yaml --env-file deploy/staging/.env run --rm ops backup --out /backups/clinic-$(date +%F).dcbak
```

### Restore procedure
1. A restore always creates a **new** database and never overwrites one. If anything fails, the half-restored copy is dropped.
2. After it reports `every row count matches`, stop the API.
   The restored API needs the same `Storage__Keys__*` as the original (Phase 4a): images and scans in the backup are encrypted with them.
3. Point `ConnectionStrings__Clinic` at the restored database and start the API again.
4. Keep the old database until the clinic has confirmed the restored data.

### Every night
```bash
clinic-ops nightly --dir /backups --keep-daily 14 --keep-monthly 12
```
One command makes the backup, restores it into a scratch database, compares every table, drops the copy, writes `BackupVerified` to the audit log (this is what *System* and the alerts read) and only then removes archives past their time. An archive is never removed after a failed night. Exit code 1 means the night failed.
- **Docker:** `--profile nightly` runs it at 02:00 UTC.
- **Linux:** cron, `0 2 * * * clinic-ops nightly --dir /backups`, with the two secrets in a root-only environment file.
- **Windows:** Task Scheduler, daily, "Run whether user is logged on or not", program `clinic-ops.exe`, arguments `nightly --dir D:\Backups`, with the secrets as machine environment variables readable by that account only.

### Still on the host (needs the clinic's own storage)
- Copy archives to another place every night. A backup on the same machine does not survive the machine.
- Keep the backup passphrase and the file vault keys offline, apart from the archives.

## Security headers (all responses)
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: no-referrer`
- `Permissions-Policy`
- A strict `Content-Security-Policy` (`script-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`)
- `Cache-Control: no-store` on `/api`
- HSTS outside Development
- No `Server` header
