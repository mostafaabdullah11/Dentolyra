import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Captures the university-presentation screenshots by playing the full fictional scenario
 * on the isolated stack (fresh synthetic database). Output: docs/presentation/*.png
 * Run: npx playwright test -c playwright.presentation.config.ts
 */
export default defineConfig({
  ...base,
  testDir: './presentation',
  timeout: 600_000,
  use: { ...base.use, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, trace: 'off', screenshot: 'off' },
  projects: undefined,
});
