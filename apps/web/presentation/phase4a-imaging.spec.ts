import { expect, test, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { SYNTAX } from '../src/features/imaging/dicom';
import { dicomFile, header } from '../src/test/dicomFixture';
import { LAYLA, patientWithDoctorToday, staffSignIn } from '../e2e/helpers';

/**
 * Phase 4a evidence from the real system: the demo patient's synthetic radiographs in the record and timeline, the
 * viewer (contrast, zoom, negative, scale bar, filmstrip), adding files to a new patient (location data removed, a
 * different patient in the DICOM file confirmed with a reason), the phone layout, and performance: decode and draw
 * times of the seeded 1025 × 775 radiographs and of a 3000 × 1500 synthetic panoramic-sized DICOM (9 MB), and redraw
 * times while the contrast is dragged. Timings come from the page itself (data attributes set by the viewer).
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase4a-imaging.spec.ts
 * Output: docs/screenshots/phase-4a/*.png and docs/perf/phase4a-imaging.json
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-4a');
const PERF = path.resolve(here, '../../../docs/perf/phase4a-imaging.json');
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
  return { n: s.length, median: p(0.5), p95: p(0.95), max: s[s.length - 1]! };
};

async function waitDrawn(page: Page) {
  const stage = page.getByTestId('image-stage');
  await expect(stage).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
  await expect(stage).toHaveAttribute('data-render-ms', /\d+/);
  return stage;
}

/** Drags the contrast in small steps and records each redraw time the viewer reports. */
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
    renders.push(Number(await stage.getAttribute('data-render-ms')));
  }
  await page.mouse.up();
  return renders;
}

function png(w: number, h: number) {
  const crc = (b: Buffer) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  // A soft pink-to-ivory field with a band of lighter "teeth" (abstract; no person).
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const band = Math.abs(y - h / 2) < h * 0.12 && Math.sin((x / w) * Math.PI * 12) > -0.7;
      const noise = (Math.random() * 10) | 0;
      raw.set(band ? [232 + (noise >> 1), 226 + (noise >> 1), 210 + noise] : [196 + noise, 112 + noise, 120 + noise], o);
    }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from('Comment\0GPS 30.0444N 31.2357E, phone camera', 'latin1')),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A DICOM file with a 12-bit synthetic pattern (smooth bands and noise), `name` in the header (null = none). */
function syntheticDicom(cols: number, rows: number, name: string | null, birth = '19900101') {
  const pixelBytes = cols * rows * 2;
  const head = Buffer.from(
    dicomFile(SYNTAX.explicitLE, (w) => {
      header(w, { rows, cols, name, birth, extra: (x) => x.str(0x00081030, 'LO', 'Synthetic test image, not a person') });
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

test('Phase 4a evidence: imaging centre', async ({ page }) => {
  test.setTimeout(600_000);
  const perf: Record<string, unknown> = { capturedAt: new Date().toISOString(), browser: 'Microsoft Edge (Playwright), 1440 × 900 at 1.5×' };
  await staffSignIn(page, LAYLA);
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Maya Hassan' })).toBeVisible();

  // Timeline entries for the radiographs.
  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  const imageEvent = timeline.getByRole('listitem').filter({ hasText: 'Image added: Bitewing X-ray' }).first();
  await imageEvent.scrollIntoViewIfNeeded();
  await shot(page, 'timeline-image-events', imageEvent);

  // The library.
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  const library = page.getByTestId('image-library');
  await expect(library.getByRole('listitem')).toHaveCount(5);
  await expect.poll(() => library.locator('.image-tile__preview img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await library.scrollIntoViewIfNeeded();
  await shot(page, 'record-images-library');

  // Viewer: each seeded radiograph, decode and draw times (5 openings each).
  const seeded: Record<string, { decodeMs: number[]; firstDrawMs: number[] }> = {};
  // Since Phase 4c the seed also has a left bitewing and an earlier right one: the newest right bitewing is the first match.
  const names = ['Bitewing X-ray, teeth 14–17', 'Periapical X-ray, teeth 15–17', 'Periapical X-ray, teeth 35–37'];
  for (const name of names) {
    seeded[name] = { decodeMs: [], firstDrawMs: [] };
    for (let i = 0; i < 5; i++) {
      await page.goto('/doctor/patients');
      await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
      await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
      await page.getByTestId('image-library').getByRole('link', { name: new RegExp(`^Open ${name}`) }).first().click();
      const stage = await waitDrawn(page);
      seeded[name]!.decodeMs.push(Number(await stage.getAttribute('data-decode-ms')));
      seeded[name]!.firstDrawMs.push(Number(await stage.getAttribute('data-render-ms')));
    }
  }
  perf.seededRadiographs = Object.fromEntries(Object.entries(seeded).map(([k, v]) => [k, { size: '1025 × 775, 12-bit', decodeMs: stats(v.decodeMs), firstDrawMs: stats(v.firstDrawMs) }]));

  // The bitewing, as it opens, then with contrast adjusted and zoomed on the lower molars.
  // The filmstrip is newest first: the left bitewing, then the right one (the image these screenshots show).
  await page.getByRole('navigation', { name: 'Other images of this patient' }).getByRole('link').nth(1).click();
  let stage = await waitDrawn(page);
  await expect(page.getByRole('heading', { level: 1, name: /Bitewing/ })).toBeVisible();
  await shot(page, 'viewer-bitewing');
  const renders = await dragContrast(page, stage, -90, 60);
  perf.contrastDragRedrawMs = { image: '1025 × 775', ...stats(renders) };
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.66);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -240);
  await page.waitForTimeout(300);
  await shot(page, 'viewer-contrast-and-zoom');
  await stage.focus();
  await page.keyboard.press('i');
  await shot(page, 'viewer-negative', stage);
  await page.keyboard.press('Home');

  // A periapical, with the information panel.
  await stage.focus();
  await page.keyboard.press('PageDown');
  stage = await waitDrawn(page);
  await shot(page, 'viewer-periapical');

  // Adding files to a new (synthetic) patient: a photo with location text, a DICOM naming someone else, a large one.
  const patient = await patientWithDoctorToday(`Nour Saleh ${Date.now().toString(36).slice(-3)}`, 'Dr. Layla Ahmed', undefined, '1994-03-02');
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: new RegExp(`Open record for ${patient.fullName}`) }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  const lib2 = page.getByTestId('image-library');
  await lib2.getByRole('button', { name: 'Add images' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add X-rays, photos or documents' });
  const big = syntheticDicom(3000, 1500, null);
  await dialog.locator('input[type="file"]').setInputFiles([
    { name: 'IMG_2041.png', mimeType: 'image/png', buffer: png(900, 600) },
    { name: 'pa_46.dcm', mimeType: 'application/dicom', buffer: syntheticDicom(640, 480, 'Ibrahim^Omar') },
    { name: 'OPG_export', mimeType: 'application/octet-stream', buffer: big },
  ]);
  const rows = dialog.getByRole('list', { name: 'Files to add' }).getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await rows.nth(1).getByLabel('Teeth (FDI)').fill('46 47');
  await shot(page, 'add-images-mismatch-check', dialog);
  await rows.nth(1).getByLabel('Why does it belong to this patient?').fill('Name entered wrongly on the X-ray unit');
  const t0 = Date.now();
  await dialog.getByRole('button', { name: 'Add 3 files' }).click();
  await expect(page.getByText('3 images added')).toBeVisible({ timeout: 120_000 });
  perf.uploadThreeFilesMs = { files: 'PNG 900 × 600, DICOM 640 × 480, DICOM 3000 × 1500 (9 MB)', wallClockMs: Date.now() - t0, note: 'local stack: includes previews made in the browser, checks, metadata removal and encryption on the server' };
  await shot(page, 'add-images-done', dialog);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(lib2.getByText(/^3 images/)).toBeVisible();
  await shot(page, 'new-patient-library');

  // The large image: decode and draw.
  const largeDecode: number[] = [];
  const largeDraw: number[] = [];
  for (let i = 0; i < 3; i++) {
    await lib2.getByRole('link', { name: /^Open Panoramic X-ray/ }).click();
    const s = await waitDrawn(page);
    largeDecode.push(Number(await s.getAttribute('data-decode-ms')));
    largeDraw.push(Number(await s.getAttribute('data-render-ms')));
    if (i < 2) await page.getByRole('link', { name: 'Patient record' }).click();
  }
  stage = page.getByTestId('image-stage');
  const largeRenders = await dragContrast(page, stage, 80, -40, 20);
  perf.largeImage = { size: '3000 × 1500, 12-bit, 9 MB', decodeMs: stats(largeDecode), firstDrawMs: stats(largeDraw), contrastDragRedrawMs: stats(largeRenders) };
  await shot(page, 'viewer-large-synthetic');

  // Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  await page.getByTestId('image-library').getByRole('link', { name: /^Open Periapical X-ray, teeth 15–17/ }).click();
  await waitDrawn(page);
  await shot(page, 'phone-viewer');

  fs.mkdirSync(path.dirname(PERF), { recursive: true });
  fs.writeFileSync(PERF, JSON.stringify(perf, null, 2) + '\n');
});
