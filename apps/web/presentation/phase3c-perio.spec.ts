import { expect, request as pwRequest, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, LAYLA, STAFF_PASSWORD, patientWithDoctorToday } from '../e2e/helpers';
import { snake, type PerioChart } from '../src/features/perio/perioModel';

/**
 * Phase 3c evidence from the real system: the seeded demo patient's re-evaluation after scaling, charted by keyboard
 * over the full mouth (depths, bleeding and recession), compared with the November chart, signed, and shown in the
 * record. Measures keystroke-to-paint latency and full-mouth entry time.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase3c-perio.spec.ts
 * Output: docs/screenshots/phase-3c/*.png and docs/perf/phase3c-perio.json
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-3c');
const PERF = path.resolve(here, '../../../docs/perf/phase3c-perio.json');
let n = 0;

async function shot(page: Page, name: string, target?: ReturnType<Page['locator']>) {
  await page.waitForTimeout(400);
  n += 1;
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`);
  if (target) await target.screenshot({ path: file, animations: 'disabled' });
  else await page.screenshot({ path: file, animations: 'disabled' });
}

async function signIn(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);
}

/** Records, for every keydown, the time until the frame after React's commit has been painted. */
async function instrument(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __keyLatency: number[] };
    w.__keyLatency = [];
    document.addEventListener(
      'keydown',
      () => {
        const t0 = performance.now();
        requestAnimationFrame(() => setTimeout(() => w.__keyLatency.push(performance.now() - t0), 0));
      },
      true,
    );
  });
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
};

/** A deterministic 0–99 per site, so the typed chart is the same on every run. */
const r = (tooth: number, site: number, salt: number) => ((tooth * 37 + site * 101 + salt * 53) * 2654435761) % 100;

test('Phase 3c: six-point chart re-evaluation, compared, signed and in the record', async ({ page }) => {
  test.setTimeout(240_000);
  // Book the seeded demo patient (synthetic) with Dr. Layla today.
  const layla = await pwRequest.newContext();
  const H = { 'X-Requested-With': 'DentalClinic' };
  expect((await layla.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: LAYLA, password: STAFF_PASSWORD } })).ok()).toBe(true);
  const maya = (await (await layla.get(`${API}/api/doctor/patients?q=P-1001`)).json())[0].patient as { id: string; code: string; fullName: string };
  await patientWithDoctorToday(maya.fullName, 'Dr. Layla Ahmed', maya);
  await layla.dispose();

  await signIn(page, LAYLA);
  await page.getByRole('row', { name: /Maya Hassan/ }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Bleeding gums' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Periodontal condition');
  await steps.getByRole('link', { name: /Examination/ }).click();
  for (const [label, code] of [['Upper right (18–14)', '2'], ['Upper anterior (13–23)', '1'], ['Upper left (24–28)', '2'], ['Lower right (44–48)', '3'], ['Lower anterior (33–43)', '3'], ['Lower left (38–34)', '3']] as const)
    await page.getByLabel(label).selectOption(code);
  const section = page.getByRole('region', { name: 'Periodontal chart' });
  await expect(section.getByText(/BPE code 3 recorded/)).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await shot(page, 'exam-step-bpe-guidance-and-last-chart', section);

  // The November chart (the comparison) comes with the visit.
  const visitId = page.url().match(/visits\/([^/]+)/)![1]!;
  const previous = (await (await page.request.get(`${API}/api/visits/${visitId}`)).json()).previousPerio as { chart: PerioChart };
  const nov = new Map(previous.chart.teeth.map((t) => [t.tooth, t]));
  const absent = new Set([28]);
  const walk = snake(absent);

  // Re-evaluation 3 weeks after scaling: swelling has gone down (depth back by the swelling, the margin back with it,
  // so attachment is unchanged), bleeding at a few sites only.
  const today = walk.map(({ tooth, site }) => {
    const t = nov.get(tooth)!;
    const pd = t.pd[site]!;
    const rec = t.recession[site]!;
    const down = pd >= 4 ? (r(tooth, site, 1) < 70 ? 2 : 1) : pd === 3 && r(tooth, site, 2) < 40 ? 1 : 0;
    return { tooth, site, pd: pd - down, rec: rec + down, bleed: r(tooth, site, 3) < (pd - down >= 3 ? 25 : 6) };
  });

  await section.getByRole('button', { name: 'Start six-point chart' }).click();
  const grid = page.getByRole('grid', { name: 'Upper arch, buccal side' });
  await grid.getByRole('gridcell', { name: /^18 distobuccal depth/ }).click();
  await instrument(page);
  const depthKeys = today.map((s) => `${s.pd}${s.bleed ? 'b' : ''}`).join('');
  const t0 = Date.now();
  await page.keyboard.type(depthKeys);
  const depthMs = Date.now() - t0;
  await expect(page.getByRole('grid', { name: 'Lower arch, buccal side' }).getByRole('gridcell', { name: /^48 distobuccal depth: \d mm/ })).toBeVisible();

  // Recession pass: the same walk on the recession row ("-" before a digit = margin above the CEJ).
  await page.getByRole('button', { name: 'Upper arch' }).click();
  await page.getByRole('grid', { name: 'Upper arch, buccal side' }).getByRole('gridcell', { name: /^18 distobuccal recession/ }).click();
  const recKeys = today.map((s) => (s.rec < 0 ? `-${-s.rec}` : `${s.rec}`)).join('');
  const t1 = Date.now();
  await page.keyboard.type(recKeys);
  const recMs = Date.now() - t1;
  const latency = await page.evaluate(() => (window as unknown as { __keyLatency: number[] }).__keyLatency);

  await page.getByLabel('Periodontal note (optional)').fill('Re-evaluation 3 weeks after scaling: less bleeding; readings back near the September baseline (synthetic).');
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(/Draft saved/)).toBeVisible({ timeout: 15_000 });

  const chart = page.getByRole('region', { name: 'Periodontal chart entry' });
  await page.getByRole('button', { name: 'Upper arch' }).click();
  await grid.getByRole('gridcell', { name: /^14 distobuccal depth/ }).click();
  await chart.scrollIntoViewIfNeeded();
  await shot(page, 'upper-arch-entered-and-compared', chart);
  await page.getByRole('button', { name: 'Lower arch' }).click();
  const svg = page.locator('.perio-graph svg').nth(1);
  await svg.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await svg.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.13, box.y + box.height * 0.45);
  await expect(page.locator('.perio-tip')).toContainText('depth');
  await shot(page, 'lower-arch-graph-with-site-readout'); // page shot: the pointer stays over the graph
  await page.getByRole('button', { name: 'Full screen' }).click();
  await shot(page, 'full-screen-chairside-entry');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await shot(page, 'figures-and-change-since-november', page.getByRole('group', { name: 'Periodontal figures' }));

  // Sign, then the patient record.
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('button', { name: 'SOAP note' }).click();
  await expect(page.getByRole('region', { name: 'Objective' })).toContainText('Periodontal chart31 teeth, 186 sites probed');
  await shot(page, 'soap-note-perio-line', page.getByRole('region', { name: 'Objective' }));
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();
  // The "Visit signed" toast would otherwise sit over the record screenshots.
  await page.getByRole('button', { name: 'Dismiss message' }).click();

  await page.getByRole('link', { name: 'Full patient record' }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Periodontal' }).click();
  await expect(page.getByRole('table', { name: 'Periodontal charts over time' }).getByRole('row')).toHaveCount(4);
  await shot(page, 'record-three-charts-compared');
  await page.getByRole('table', { name: 'Periodontal charts over time' }).scrollIntoViewIfNeeded();
  await shot(page, 'record-chart-and-trend-table');
  // November against September: deeper readings, unchanged attachment.
  await page.getByLabel('Chart', { exact: true }).selectOption({ index: 1 });
  await expect(page.getByRole('group', { name: 'Periodontal figures' })).toContainText('Change since');
  await page.getByRole('region', { name: /Periodontal chart of/ }).getByRole('button', { name: 'Lower arch' }).click();
  await page.getByRole('group', { name: 'Periodontal figures' }).scrollIntoViewIfNeeded();
  await shot(page, 'record-november-pseudo-pockets-vs-september');

  // Phone: the chart scrolls inside its box; the page does not.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('region', { name: /Periodontal chart of/ }).scrollIntoViewIfNeeded();
  await shot(page, 'phone-record-chart');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  const nodes = await page.locator('.perio__sheet *').count();
  fs.mkdirSync(path.dirname(PERF), { recursive: true });
  const perf = {
    measuredAt: new Date().toISOString(),
    browser: 'Microsoft Edge (Playwright), 1440×900 @1.5x, production build',
    sitesCharted: today.length,
    keystrokes: latency.length,
    depthPass: { keys: depthKeys.length, ms: depthMs },
    recessionPass: { keys: recKeys.length, ms: recMs },
    keyToPaintMs: { median: pct(latency, 50), p95: pct(latency, 95), max: Math.round(Math.max(...latency) * 10) / 10 },
    chartDomNodes: nodes,
    note: 'keyToPaintMs = keydown → next animation frame after React commit → next task (approximates time to paint). Playwright types as fast as the page accepts keys.',
  };
  fs.writeFileSync(PERF, `${JSON.stringify(perf, null, 2)}\n`);
  console.log(JSON.stringify(perf));
  expect(perf.keyToPaintMs.p95).toBeLessThan(100);
});
