import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * The first real day of a clinic, against the system as start-clinic.ps1 runs it: Production settings, one program that serves
 * the web app as well, its own keys, backups switched on, and mail through the address connected in the app. A small mail
 * server inside the test stands in for Google. Own port and database (dental_clinic_live_e2e, reset on every run).
 */
export const LIVE = 'http://localhost:5182';
export const MAIL_PORT = 5183;
const DIST = 'dist-e2e-live';

export default defineConfig({
  testDir: './e2e-live',
  outputDir: 'test-results-live',
  workers: 1,
  timeout: 180_000, // two backups are made, restored and compared on the way
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { baseURL: LIVE, channel: process.env.PW_CHANNEL ?? 'msedge', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Edge'], viewport: { width: 1366, height: 900 } } }],
  webServer: {
    command: `npx vite build --logLevel error --outDir ${DIST} --bypass-lock && dotnet run --project ../../src/Clinic.Api --no-build --no-launch-profile`,
    url: `${LIVE}/api/health/db`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      ASPNETCORE_ENVIRONMENT: 'Production',
      ASPNETCORE_URLS: LIVE,
      ASPNETCORE_WEBROOT: resolve(DIST),
      AllowedHosts: 'localhost;127.0.0.1',
      ConnectionStrings__Clinic: 'Host=localhost;Port=5432;Database=dental_clinic_live_e2e;Username=dental_clinic;Password=dental_clinic_dev_only',
      Otp__HashKey: 'synthetic-otp-key-of-the-live-e2e-run-0001',
      Storage__CurrentKey: 'k1',
      Storage__Keys__k1: Buffer.alloc(32, 7).toString('base64'),
      Database__MigrateOnStartup: 'true',
      Database__ResetOnStartup: 'true',
      Database__SeedDemoData: 'true',
      Clinic__DemoMode: 'true',
      Clinic__SetupInBrowser: 'true',
      Backup__Folder: join(tmpdir(), 'dental-clinic-live-e2e-backups'),
      Backup__Passphrase: 'synthetic-live-e2e-passphrase',
      Email__Gmail__Host: '127.0.0.1',
      Email__Gmail__Port: String(MAIL_PORT),
      Email__Gmail__Security: 'None',
      Notices__IntervalSeconds: '2',
      RateLimits__AuthPerMinute: '100',
    },
  },
});
