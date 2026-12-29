import { defineConfig, devices } from '@playwright/test';
import { MAIL_FOLDER } from './e2e/mailFolder';

/**
 * Browser end-to-end tests against the REAL system: ASP.NET Core API + PostgreSQL + React.
 * Isolated stack: API :5180, web :5373, database dental_clinic_e2e (reset + seeded each run),
 * or with E2E_STACK=1 a second one (:5181, :5374, dental_clinic_1_e2e) to run two halves of the suite side by side,
 * clinic clock starting 09:05 so same-day slots exist whatever time the suite runs.
 * Uses the locally installed Microsoft Edge (no browser download).
 */
const STACK = Number(process.env.E2E_STACK ?? 0);
const suffix = (separator: string) => (STACK ? `${separator}${STACK}` : '');
const API = `http://localhost:${5180 + STACK}`;
const WEB = `http://localhost:${5373 + STACK}`;
const DIST = `dist-e2e${suffix('-')}`;

export default defineConfig({
  testDir: './e2e',
  outputDir: `test-results${suffix('-')}`,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: WEB,
    channel: process.env.PW_CHANNEL ?? 'msedge',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Edge'], viewport: { width: 1366, height: 900 } } }],
  webServer: [
    {
      // Empties the stack's email folder first, so codes from an earlier run are never read.
      command: `node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" "${MAIL_FOLDER}" && dotnet run --project ../../src/Clinic.Api --no-build --no-launch-profile`,
      url: `${API}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ASPNETCORE_ENVIRONMENT: 'Development',
        ASPNETCORE_URLS: API,
        ConnectionStrings__Clinic: `Host=localhost;Port=5432;Database=dental_clinic${suffix('_')}_e2e;Username=dental_clinic;Password=dental_clinic_dev_only`,
        Database__ResetOnStartup: 'true',
        Dev__ClockStartsAt: '09:05',
        Notices__IntervalSeconds: '2',
        Email__Provider: 'Folder',
        Email__Folder: MAIL_FOLDER,
        RateLimits__AuthPerMinute: '200',
        RateLimits__OtpPerMinute: '200',
        RateLimits__BookingPerMinute: '200',
        // Every simulated user shares 127.0.0.1, so the per-IP public limit (production default 120/min) would
        // throttle the suite itself; same override as the backend TestHost. Production settings are unchanged.
        RateLimits__PublicPerMinute: '1000',
      },
    },
    {
      // Production build: realistic, and no dev-server dependency re-optimisation reloads mid-test.
      // Own output folder + lock bypass so a running demo (port 5273, dist/) is never touched.
      command: `npx vite build --logLevel error --outDir ${DIST} --bypass-lock && npx vite preview --outDir ${DIST} --bypass-lock`,
      url: WEB,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { WEB_PORT: String(5373 + STACK), API_URL: API },
    },
  ],
});

export { API, WEB };
