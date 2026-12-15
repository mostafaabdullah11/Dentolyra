import { expect, test, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYNTAX } from '../src/features/imaging/dicom';
import { dicomFile, header } from '../src/test/dicomFixture';
import { LAYLA, patientWithDoctorToday, staffSignIn } from '../e2e/helpers';

/**
 * Phase 4b evidence from the real system: the WebGL2 viewer next to the Canvas 2D fallback (redraw times while the
 * contrast is dragged, with and without sharpening and gamma, on the seeded 1025 × 775 radiographs and a 3000 × 1500
 * synthetic panoramic-sized DICOM), plus screenshots of measuring (calibration, length, bone level, notes), saved
 * versions, a merged crossing save, the timeline and the phone layout. Timings come from the page itself.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase4b-viewer.spec.ts
 * Output: docs/screenshots/phase-4b/*.png and docs/perf/phase4b-viewer.json
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-4b');
const PERF = path.resolve(here, '../../../docs/perf/phase4b-viewer.json');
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

async function waitDrawn(page: Page) {
  const stage = page.getByTestId('image-stage');
  await expect(stage).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
  await expect(stage).toHaveAttribute('data-render-us', /\d+/);
  return stage;
}

/** Drags the contrast in small steps and records each redraw time (ms, from microseconds) the viewer reports. */
async function dragContrast(page: Page, stage: Locator, dx: number, dy: number, steps = 30) {
  const box = (await stage.boundingBox())!;
  const x0 = box.x + box.width / 2;
  const y0 = box.y + box.height / 2;
  const renders: number[] = [];
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x0 + (dx * i) / steps, y0 + (dy * i) / steps);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    renders.push(Number(await stage.getAttribute('data-render-us')) / 1000);
  }
  await page.mouse.up();
  return renders;
}

/** A 12-bit synthetic pattern (smooth bands and noise); no person. */
function syntheticDicom(cols: number, rows: number) {
  const pixelBytes = cols * rows * 2;
  const head = Buffer.from(
    dicomFile(SYNTAX.explicitLE, (w) => {
      header(w, { rows, cols, name: null, extra: (x) => x.str(0x00081030, 'LO', 'Synthetic test image, not a person') });
      w.head(0x7fe00010, 'OW', pixelBytes);
    }),
  );
  const px = Buffer.alloc(pixelBytes);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const arch = Math.exp(-(((y - rows * (0.5 + 0.18 * Math.cos(((x / cols) * 2 - 1) * 1.3))) / (rows * 0.09)) ** 2));
      const teeth = 0.5 + 0.5 * Math.sin((x / cols) * Math.PI * 32) ** 8;
      const v = 700 + 2600 * arch * teeth + 400 * Math.sin(y / 37) + Math.random() * 140;
      px.writeUInt16LE(Math.max(0, Math.min(4095, Math.round(v))), (y * cols + x) * 2);
    }
  return Buffer.concat([head, px]);
}

async function openImage(page: Page, patientName: RegExp, image: RegExp, query = '') {
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: patientName }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  const link = page.getByTestId('image-library').getByRole('link', { name: image }).first(); // newest first
  const href = (await link.getAttribute('href'))!;
  await page.goto(href + query);
  return waitDrawn(page);
}

/** Redraw times for one image: plain contrast drag, then with sharpening 50% and gamma 1.4, for one renderer. */
async function measureRenderer(page: Page, patientName: RegExp, image: RegExp, query: string, steps: number) {
  let stage = await openImage(page, patientName, image, query);
  const kind = await stage.getAttribute('data-renderer');
  const firstDraw = Number(await stage.getAttribute('data-render-us')) / 1000;
  const plain = await dragContrast(page, stage, -90, 60, steps);
  await page.getByRole('tab', { name: 'Adjust' }).click();
  await page.getByRole('slider', { name: 'Sharpen' }).fill('0.5');
  await page.getByRole('slider', { name: 'Gamma' }).fill('1.4');
  stage = page.getByTestId('image-stage');
  const adjusted = await dragContrast(page, stage, 90, -60, steps);
  return { renderer: kind, firstDrawMs: Math.round(firstDraw * 100) / 100, contrastDragMs: stats(plain), withSharpenAndGammaMs: stats(adjusted) };
}

test('Phase 4b evidence: WebGL2 viewer, measurement and versions', async ({ page, context }) => {
  test.setTimeout(900_000);
  page.setDefaultTimeout(45_000); // a wrong locator fails fast instead of waiting out the whole test
  const perf: Record<string, unknown> = { capturedAt: new Date().toISOString(), browser: 'Microsoft Edge (Playwright), 1440 × 900 at 1.5×' };
  await staffSignIn(page, LAYLA);
  const maya = /Open record for Maya Hassan/;

  // Which GPU the browser used (reported by the browser; for reading the numbers, not a requirement).
  await openImage(page, maya, /^Open Bitewing X-ray, teeth 14–17/);
  perf.gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'no WebGL2';
  });

  // Seeded 1025 × 775 bitewing, both renderers.
  perf.seededBitewing = {
    size: '1025 × 775, 12-bit',
    webgl2: await measureRenderer(page, maya, /^Open Bitewing X-ray, teeth 14–17/, '', 30),
    canvas2d: await measureRenderer(page, maya, /^Open Bitewing X-ray, teeth 14–17/, '?renderer=canvas2d', 30),
  };

  // Large synthetic image on a new synthetic patient.
  const patient = await patientWithDoctorToday(`Karim Fawzy ${Date.now().toString(36).slice(-3)}`, 'Dr. Layla Ahmed', undefined, '1988-05-12');
  const record = new RegExp(`Open record for ${patient.fullName}`);
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: record }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  await page.getByTestId('image-library').getByRole('button', { name: 'Add images' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add X-rays, photos or documents' });
  await dialog.locator('input[type="file"]').setInputFiles([{ name: 'OPG_export', mimeType: 'application/octet-stream', buffer: syntheticDicom(3000, 1500) }]);
  await dialog.getByRole('button', { name: 'Add file', exact: true }).click();
  await expect(page.getByText('1 image added')).toBeVisible({ timeout: 120_000 });
  await dialog.getByRole('button', { name: 'Done' }).click();
  perf.largeSynthetic = {
    size: '3000 × 1500, 12-bit, 9 MB',
    webgl2: await measureRenderer(page, record, /^Open Panoramic X-ray/, '', 20),
    canvas2d: await measureRenderer(page, record, /^Open Panoramic X-ray/, '?renderer=canvas2d', 20),
  };
  await page.getByRole('slider', { name: 'Sharpen' }).fill('0');
  await page.getByRole('slider', { name: 'Gamma' }).fill('1');
  await page.goto(page.url().replace('?renderer=canvas2d', ''));
  await waitDrawn(page);
  await page.getByRole('tab', { name: 'Adjust' }).click();
  await page.getByRole('slider', { name: 'Sharpen' }).fill('0.6');
  await page.getByRole('slider', { name: 'Gamma' }).fill('1.3');
  await shot(page, 'adjust-sharpen-gamma-webgl2');

  // Measuring on Maya's periapical of 35–37.
  const stage = await openImage(page, maya, /^Open Periapical X-ray, teeth 35–37/);
  await shot(page, 'periapical-before-measuring');
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  const panel = page.getByRole('tabpanel');
  // Positions are read again for every click: focusing the stage can scroll the page.
  const at = async (fx: number, fy: number) => {
    const box = (await stage.boundingBox())!;
    return [box.x + box.width * fx, box.y + box.height * fy] as const;
  };
  const click = async (fx: number, fy: number) => page.mouse.click(...(await at(fx, fy)));

  // Calibrate along 10 mm (illustrative: a synthetic image has no real object of known size).
  await panel.getByRole('button', { name: 'Calibrate' }).click();
  await click(0.3, 0.88);
  await click(0.48, 0.88);
  await page.getByRole('dialog', { name: 'Calibrate the image' }).getByLabel('True length (mm)').fill('10');
  await shot(page, 'calibrate-dialog', page.getByRole('dialog', { name: 'Calibrate the image' }));
  await page.getByRole('dialog', { name: 'Calibrate the image' }).getByRole('button', { name: 'Calibrate' }).click();

  await panel.getByRole('button', { name: 'Length' }).click();
  await click(0.52, 0.28);
  await click(0.55, 0.72);
  await panel.getByRole('button', { name: 'Bone level' }).click();
  await click(0.44, 0.33);
  await expect(page.getByTestId('measure-hint')).toContainText('bone crest');
  await shot(page, 'bone-level-drawing', stage);
  await click(0.445, 0.42);
  await click(0.455, 0.7);
  await panel.getByRole('list', { name: 'Measurements and notes' }).getByLabel('Tooth for this bone level').selectOption('36');
  await panel.getByRole('button', { name: 'Angle' }).click();
  await click(0.62, 0.3);
  await click(0.62, 0.62);
  await click(0.72, 0.5);
  await panel.getByRole('button', { name: 'Arrow note' }).click();
  await click(0.22, 0.2);
  await click(0.36, 0.38);
  await page.getByRole('dialog', { name: 'Add a note' }).getByLabel('Note').fill('Check the distal margin (synthetic)');
  await page.getByRole('dialog', { name: 'Add a note' }).getByRole('button', { name: 'Add note' }).click();
  await page.mouse.move(...(await at(0.9, 0.9)));
  await shot(page, 'measurements-unsaved');
  await panel.getByRole('button', { name: 'Save measurements' }).click();
  await expect(panel.getByTestId('measure-status')).toContainText('Saved as version 1');
  await shot(page, 'measurements-saved-v1');
  await stage.focus();
  await page.keyboard.press('r');
  await page.keyboard.press('h');
  await shot(page, 'measurements-follow-rotation-and-mirror', stage);
  await page.keyboard.press('Home');

  // A second window saves first; this window's save is merged instead of overwriting.
  const href = page.url();
  const other = await context.newPage();
  await other.setViewportSize({ width: 1440, height: 900 });
  await other.goto(href);
  await expect(other.getByTestId('image-stage')).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
  await other.getByRole('tab', { name: /^Measure/ }).click();
  await other.getByRole('tabpanel').getByRole('button', { name: /^Remove angle/ }).click();
  await other.getByRole('tabpanel').getByRole('button', { name: 'Save as version 2' }).click();
  await expect(other.getByText('Measurements saved as version 2')).toBeVisible();
  await other.close();
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  await panel.getByRole('button', { name: 'Note', exact: true }).click();
  await click(0.75, 0.8);
  await page.getByRole('dialog', { name: 'Add a note' }).getByLabel('Note').fill('Recall in 6 months');
  await page.getByRole('dialog', { name: 'Add a note' }).getByRole('button', { name: 'Add note' }).click();
  await panel.getByRole('button', { name: 'Save as version 2' }).click();
  await expect(panel.getByText(/saved version 2 while you were working/)).toBeVisible();
  await shot(page, 'crossing-save-merged', page.getByRole('complementary', { name: 'About this image' }));
  await panel.getByRole('button', { name: 'Save as version 3' }).click();
  await expect(panel.getByTestId('measure-status')).toContainText('Saved as version 3');
  await panel.getByText('Earlier versions (2)').click();
  await panel.getByRole('button', { name: 'View version 1' }).click();
  await expect(panel.getByText('Version 1, read-only')).toBeVisible();
  await shot(page, 'earlier-version-read-only');
  await panel.getByRole('button', { name: 'Back to the newest' }).click();

  // Library badge and timeline.
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: maya }).click();
  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  const ev = timeline.getByRole('listitem').filter({ hasText: 'Measurements saved: Periapical X-ray' }).first();
  await ev.scrollIntoViewIfNeeded();
  await shot(page, 'timeline-measurements-saved', ev);
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  const tile = page.getByTestId('image-library').getByRole('listitem').filter({ hasText: 'measurements' });
  await tile.scrollIntoViewIfNeeded();
  await shot(page, 'library-tile-measurements', tile);

  // Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await openImage(page, maya, /^Open Periapical X-ray, teeth 35–37/);
  await page.getByRole('tab', { name: /^Measure/ }).click();
  await shot(page, 'phone-viewer-measurements');
  await page.getByRole('tab', { name: /^Measure/ }).scrollIntoViewIfNeeded();
  await shot(page, 'phone-measure-panel');

  fs.mkdirSync(path.dirname(PERF), { recursive: true });
  fs.writeFileSync(PERF, JSON.stringify(perf, null, 2) + '\n');
});
