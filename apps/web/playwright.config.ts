import { defineConfig, devices } from '@playwright/test';

/**
 * Browser end-to-end tests against the REAL system: ASP.NET Core API + PostgreSQL + React.
 * Isolated stack: API :5180, web :5373, database dental_clinic_e2e (reset + seeded each run),
 * clinic clock starting 09:05 so same-day slots exist whatever time the suite runs.
 * Uses the locally installed Microsoft Edge (no browser download).
 */
const API = 'http://localhost:5180';
const WEB = 'http://localhost:5373';

export default defineConfig({
  testDir: './e2e',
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
      command: 'dotnet run --project ../../src/Clinic.Api --no-build --no-launch-profile',
      url: `${API}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ASPNETCORE_ENVIRONMENT: 'Development',
        ASPNETCORE_URLS: API,
        ConnectionStrings__Clinic: 'Host=localhost;Port=5432;Database=dental_clinic_e2e;Username=dental_clinic;Password=dental_clinic_dev_only',
        Database__ResetOnStartup: 'true',
        Dev__ClockStartsAt: '09:05',
        RateLimits__AuthPerMinute: '200',
        RateLimits__OtpPerMinute: '200',
        // Every simulated user shares 127.0.0.1, so the per-IP public limit (production default 120/min) would
        // throttle the suite itself; same override as the backend TestHost. Production settings are unchanged.
        RateLimits__PublicPerMinute: '1000',
      },
    },
    {
      // Production build: realistic, and no dev-server dependency re-optimisation reloads mid-test.
      // Own output folder + lock bypass so a running demo (port 5273, dist/) is never touched.
      command: 'npx vite build --logLevel error --outDir dist-e2e && npx vite preview --outDir dist-e2e --bypass-lock',
      url: WEB,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { WEB_PORT: '5373', API_URL: API },
    },
  ],
});

export { API, WEB };
