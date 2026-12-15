import { expect, test, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYLA, staffSignIn } from '../e2e/helpers';

/**
 * Phase 4c evidence from the real system: the full-mouth mount, a comparison of the seeded right bitewings (side by
 * side, lining up by two landmarks, overlay, swipe, difference before and after lining up), the images of a tooth on
 * the record's chart, and the phone layout. Measured: time until both films are drawn, the difference redraw on
 * WebGL2 and on Canvas 2D, and how exactly two landmarks recover the synthetic pair's known geometry.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase4c-compare.spec.ts
 * Output: docs/screenshots/phase-4c/*.png and docs/perf/phase4c-compare.json
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-4c');
const PERF = path.resolve(here, '../../../docs/perf/phase4c-compare.json');
let n = 0;

async function shot(page: Page, name: string, target?: Locator) {
  await page.waitForTimeout(500);
  n += 1;
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`);
  if (target) await target.screenshot({ path: file, animations: 'disabled' });
  else await page.screenshot({ path: file, animations: 'disabled' });
}

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const p = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  const r = (v: number) => Math.round(v * 100) / 100;
  return { n: s.length, median: r(p(0.5)), p95: r(p(0.95)), max: r(s[s.length - 1]!) };
};

// The synthetic pair's true geometry (scripts/demo-radiographs.ts): earlier = later turned −2.2°, scaled 1.03 ×, moved (−0.9, +0.5) mm.
const W = 1025;
const H = 775;
const TRUE = { s: 1.03, angle: (-2.2 * Math.PI) / 180, dx: -0.9 / 0.04, dy: 0.5 / 0.04 };
type Pt = [number, number];
const truth = (q: Pt): Pt => {
  const c = Math.cos(TRUE.angle);
  const s = Math.sin(TRUE.angle);
  const x = q[0] - W / 2;
  const y = q[1] - H / 2;
  return [W / 2 + TRUE.dx + TRUE.s * (c * x - s * y), H / 2 + TRUE.dy + TRUE.s * (s * x + c * y)];
};

async function openMaya(page: Page) {
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  await expect(page.getByTestId('image-library')).toBeVisible();
}

async function bothReady(page: Page) {
  for (const id of ['compare-pane-before', 'compare-pane-after']) await expect(page.getByTestId(id)).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
}

async function clickImagePoint(page: Page, pane: Locator, p: Pt) {
  const box = (await pane.locator('canvas').first().boundingBox())!;
  await page.mouse.click(box.x + (p[0] / W) * box.width, box.y + (p[1] / H) * box.height);
}

const colouredShare = (page: Page) =>
  page.getByTestId('compare-stage').locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    const ctx = copy.getContext('2d')!;
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let k = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - d[i + 2]!) > 30) k++;
    return k / (d.length / 4);
  });

/** Moves the threshold slider step by step; each step redraws the difference, timed by the page. */
async function thresholdSweep(page: Page, steps = 30) {
  const stage = page.getByTestId('compare-stage');
  const slider = page.getByRole('slider', { name: 'Smallest change shown' });
  const times: number[] = [];
  for (let i = 0; i < steps; i++) {
    await slider.fill(String(((i % 2 === 0 ? 8 : 12) + (i % 5)) / 100));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    times.push(Number(await stage.getAttribute('data-render-us')) / 1000);
  }
  return times;
}

test('Phase 4c evidence: mount, comparison, lining up, difference, tooth images', async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(45_000);
  const perf: Record<string, unknown> = { capturedAt: new Date().toISOString(), browser: 'Microsoft Edge (Playwright), 1440 × 900 at 1.5×' };
  await staffSignIn(page, LAYLA);
  await openMaya(page);

  // The mount.
  await page.getByTestId('image-library').getByRole('button', { name: 'Full-mouth mount' }).click();
  const mount = page.getByTestId('image-mount');
  await expect.poll(() => mount.locator('img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await mount.scrollIntoViewIfNeeded();
  await shot(page, 'full-mouth-mount');

  // Opening a comparison: time until both films are drawn (download, decode, first draw), five times.
  await mount.getByRole('figure', { name: 'Right bitewings' }).getByRole('link', { name: /^Compare Bitewing X-ray of/ }).click();
  await bothReady(page);
  const compareUrl = page.url();
  const opens: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    await page.goto(compareUrl);
    await bothReady(page);
    opens.push(Date.now() - t0);
  }
  perf.openComparison = { what: 'page load to both 1025 × 775 films drawn (wall clock, includes download and decode)', ms: stats(opens) };
  await shot(page, 'side-by-side');

  // The difference before lining up.
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Difference' }).click();
  await expect(page.getByTestId('compare-stage')).toHaveAttribute('data-render-us', /\d+/);
  const unaligned = await colouredShare(page);
  await shot(page, 'difference-not-lined-up');

  // Lining up by two landmarks: the first pair placed, then the second.
  await page.getByRole('button', { name: 'Line up by two landmarks' }).click();
  const q1: Pt = [230, 250];
  const q2: Pt = [820, 560];
  const before = page.getByTestId('compare-pane-before');
  const after = page.getByTestId('compare-pane-after');
  await clickImagePoint(page, before, truth(q1));
  await clickImagePoint(page, after, q1);
  await clickImagePoint(page, before, truth(q2));
  await shot(page, 'lining-up-landmarks');
  await clickImagePoint(page, after, q2);
  await expect(page.getByTestId('compare-stage')).toHaveAttribute('data-alignment', 'landmarks');
  const [s, angle, tx, ty] = new URL(page.url()).searchParams.get('align')!.split(',').map(Number) as [number, number, number, number];
  const corners = ([[0, 0], [W, 0], [0, H], [W, H]] as Pt[]).map((q) => {
    const p: Pt = [s * (Math.cos(angle) * q[0] - Math.sin(angle) * q[1]) + tx, s * (Math.sin(angle) * q[0] + Math.cos(angle) * q[1]) + ty];
    const t = truth(q);
    return Math.hypot(p[0] - t[0], p[1] - t[1]);
  });
  perf.landmarkAlignment = {
    truth: { scale: TRUE.s, degrees: -2.2, shiftPx: [TRUE.dx, TRUE.dy] },
    recovered: { scale: Math.round(s * 10000) / 10000, degrees: Math.round(((angle * 180) / Math.PI) * 100) / 100 },
    cornerErrorPx: { max: Math.round(Math.max(...corners) * 100) / 100 },
    note: 'Landmarks clicked at the screen positions of known anatomy (two points ~650 px apart); errors come from screen-pixel rounding at the fitted zoom.',
  };
  await expect(page.getByTestId('alignment-status')).toContainText('Lined up on two landmarks');
  await page.getByRole('slider', { name: 'Later image opacity' }).fill('0.5');
  await shot(page, 'overlay-lined-up');

  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Swipe' }).click();
  await shot(page, 'swipe');

  // The difference once lined up: the remaining colour is the change between the visits (46/47 in the synthetic films).
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Difference' }).click();
  await expect(page.getByTestId('compare-stage')).toHaveAttribute('data-renderer', 'webgl2');
  await expect(page.getByTestId('compare-stage')).toHaveAttribute('data-render-us', /\d+/);
  const aligned = await colouredShare(page);
  perf.differenceColouredShare = { beforeLiningUp: Math.round(unaligned * 10000) / 100, afterLiningUp: Math.round(aligned * 10000) / 100, unit: '% of pixels, threshold 10%' };
  await shot(page, 'difference-lined-up');
  const box = (await page.getByTestId('compare-stage').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.7);
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -240);
  await shot(page, 'difference-zoomed', page.getByTestId('compare-stage'));

  // Redraw of the difference on each renderer.
  await page.mouse.wheel(0, 720);
  const gpu = await thresholdSweep(page);
  const cpuUrl = new URL(page.url());
  cpuUrl.searchParams.set('renderer', 'canvas2d');
  cpuUrl.searchParams.set('mode', 'difference');
  await page.goto(cpuUrl.toString());
  await expect(page.getByTestId('compare-stage')).toHaveAttribute('data-renderer', 'canvas2d', { timeout: 60_000 });
  await expect(page.getByTestId('compare-stage')).toHaveAttribute('data-render-us', /\d+/);
  const cpu = await thresholdSweep(page);
  perf.differenceRedraw = { size: '1025 × 775 earlier film, later film sampled bilinearly, 3 × 3 mean', webgl2Ms: stats(gpu), canvas2dMs: stats(cpu) };
  perf.gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'no WebGL2';
  });

  // The viewer's Compare button.
  await openMaya(page);
  await page.getByTestId('image-library').getByRole('link', { name: /^Open Bitewing X-ray, teeth 14–17/ }).first().click();
  await expect(page.getByTestId('image-stage')).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
  await shot(page, 'viewer-compare-button', page.getByRole('toolbar').first());

  // The record's chart: the images of the selected tooth.
  await page.getByRole('link', { name: 'Patient record' }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Dental chart' }).click();
  const tooth = page.getByTestId('tooth-images');
  await expect(tooth.locator('img')).toHaveCount(2);
  await expect.poll(() => tooth.locator('img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await tooth.scrollIntoViewIfNeeded();
  await shot(page, 'chart-tooth-images', page.locator('.chart-tooth-images'));

  // Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl);
  await bothReady(page);
  await shot(page, 'phone-side-by-side');

  fs.mkdirSync(path.dirname(PERF), { recursive: true });
  fs.writeFileSync(PERF, JSON.stringify(perf, null, 2) + '\n');
});
