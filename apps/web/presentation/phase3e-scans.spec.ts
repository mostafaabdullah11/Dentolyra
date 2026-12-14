import { expect, request as pwRequest, test, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { API, LAYLA, STAFF_PASSWORD, patientWithDoctorToday } from '../e2e/helpers';

/**
 * Phase 3e evidence from the real system: the demo patient's synthetic scans in the record and timeline, the viewer
 * (looks, views, measuring, a cut with its profile), two visits compared as a change map, and performance on two
 * large STL files (~0.9 million triangles each: the synthetic scans subdivided to the size of real intraoral exports,
 * no new detail). Timings come from the page itself (data attributes set by the viewer) and animation frames.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase3e-scans.spec.ts
 * Output: docs/screenshots/phase-3e/*.png and docs/perf/phase3e-scans.json
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-3e');
const PERF = path.resolve(here, '../../../docs/perf/phase3e-scans.json');
const H = { 'X-Requested-With': 'DentalClinic' };
let n = 0;

async function shot(page: Page, name: string, target?: Locator) {
  await page.waitForTimeout(500);
  n += 1;
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`);
  if (target) await target.screenshot({ path: file, animations: 'disabled' });
  else await page.screenshot({ path: file, animations: 'disabled' });
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
};
const num = async (l: Locator, attr: string) => Number(await l.getAttribute(attr));

/** Every triangle split into four at its edge midpoints (same surface, four times the triangles). */
function subdivide(soup: Float32Array) {
  const out = new Float32Array(soup.length * 4);
  let o = 0;
  const put = (...v: number[]) => {
    out.set(v, o);
    o += v.length;
  };
  for (let i = 0; i < soup.length; i += 9) {
    const a = [soup[i]!, soup[i + 1]!, soup[i + 2]!];
    const b = [soup[i + 3]!, soup[i + 4]!, soup[i + 5]!];
    const c = [soup[i + 6]!, soup[i + 7]!, soup[i + 8]!];
    const mid = (p: number[], q: number[]) => [(p[0]! + q[0]!) / 2, (p[1]! + q[1]!) / 2, (p[2]! + q[2]!) / 2];
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    put(...a, ...ab, ...ca, ...ab, ...b, ...bc, ...ca, ...bc, ...c, ...ab, ...bc, ...ca);
  }
  return out;
}

function binaryStl(soup: Float32Array) {
  const tris = soup.length / 9;
  const buf = Buffer.alloc(84 + tris * 50);
  buf.write('Synthetic demonstration scan (Dental Clinic), not a real person', 0, 'ascii');
  buf.writeUInt32LE(tris, 80);
  for (let t = 0; t < tris; t++) for (let k = 0; k < 9; k++) buf.writeFloatLE(soup[t * 9 + k]!, 84 + t * 50 + 12 + k * 4);
  return buf;
}

async function clickSurface(page: Page, stage: Locator, points: [number, number][], done: () => Promise<boolean>) {
  const box = (await stage.boundingBox())!;
  for (const [fx, fy] of points) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    if (await done()) return true;
  }
  return false;
}

async function ready(page: Page, timeout = 30_000) {
  const viewer = page.getByTestId('scan-viewer');
  await expect(viewer).toHaveAttribute('data-phase', 'ready', { timeout });
  const stage = page.getByTestId('scan-stage');
  await expect(stage).toHaveAttribute('data-ready', 'true');
  return { viewer, stage };
}

async function frameIntervals(page: Page, count: number) {
  return page.evaluate(
    (count) =>
      new Promise<number[]>((resolve) => {
        const out: number[] = [];
        let last = performance.now();
        const tick = () => {
          const now = performance.now();
          out.push(now - last);
          last = now;
          if (out.length < count + 2) requestAnimationFrame(tick);
          else resolve(out.slice(2));
        };
        requestAnimationFrame(tick);
      }),
    count,
  );
}

test('Phase 3e: scans in the record, viewer, comparison and large-scan performance', async ({ page, browser }) => {
  test.setTimeout(600_000);

  // ---- Setup through the API: the demo patient's scans; two large STL files for a second synthetic patient. ----
  const api = await pwRequest.newContext();
  expect((await api.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: LAYLA, password: STAFF_PASSWORD } })).ok()).toBe(true);
  const maya = (await (await api.get(`${API}/api/doctor/patients?q=P-1001`)).json())[0].patient as { id: string };
  const { scans } = (await (await api.get(`${API}/api/doctor/patients/${maya.id}/scans`)).json()) as { scans: { id: string; kind: string; note: string }[] };
  const lowerNew = scans.find((s) => s.kind === 'lower' && s.note.includes('swollen'))!;
  const lowerOld = scans.find((s) => s.kind === 'lower' && s.id !== lowerNew.id)!;
  const upper = scans.find((s) => s.kind === 'upper')!;
  const soup = async (id: string) => {
    const bytes = await (await api.get(`${API}/api/doctor/scans/${id}/file`)).body();
    const g = new PLYLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    return g.toNonIndexed().getAttribute('position').array as Float32Array;
  };
  const both = (a: Float32Array, b: Float32Array) => {
    const out = new Float32Array(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  };
  const up2 = subdivide(subdivide(await soup(upper.id)));
  const bigOld = binaryStl(both(up2, subdivide(subdivide(await soup(lowerOld.id)))));
  const bigNew = binaryStl(both(up2, subdivide(subdivide(await soup(lowerNew.id)))));
  const bigTriangles = bigOld.readUInt32LE(80);
  const large = await patientWithDoctorToday(`Large Scan Demo ${Date.now().toString().slice(-5)}`);
  const uploads: number[] = [];
  const bigIds: string[] = [];
  for (const [buf, date, name] of [
    [bigOld, '2026-09-14', 'both-jaws-september.stl'],
    [bigNew, '2026-11-20', 'both-jaws-november.stl'],
  ] as const) {
    const t0 = Date.now();
    const res = await api.post(`${API}/api/doctor/patients/${large.id}/scans`, {
      headers: H,
      multipart: { file: { name, mimeType: 'model/stl', buffer: buf }, kind: 'both', capturedOn: date, note: 'Synthetic scans subdivided to a realistic size (performance test)' },
      timeout: 120_000,
    });
    uploads.push(Date.now() - t0);
    expect(res.status(), await res.text()).toBe(201);
    bigIds.push(((await res.json()) as { id: string }).id);
  }
  await api.dispose();

  // ---- The record ----
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(LAYLA);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);
  await page.goto(`/doctor/patients/${maya.id}?view=scans`);
  const library = page.getByTestId('scan-library');
  await expect(library.getByRole('listitem')).toHaveCount(3);
  await shot(page, 'record-scan-library');

  await library.getByRole('button', { name: 'Add scan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a 3D scan' });
  await dialog.locator('input[type=file]').setInputFiles({ name: 'upper-jaw-model.stl', mimeType: 'model/stl', buffer: binaryStl(up2.subarray(0, 9 * 2000)) });
  await expect(dialog.getByLabel('What it shows')).toHaveValue('upper');
  await dialog.getByLabel('Note (optional)').fill('Before orthodontic treatment');
  await shot(page, 'add-scan-dialog');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // ---- Viewer: the November lower scan ----
  await library.getByRole('listitem').first().getByRole('link', { name: /in 3D/ }).click();
  const { viewer, stage } = await ready(page);
  const seeded = { triangles: await num(stage, 'data-triangles'), downloadMs: await num(viewer, 'data-download-ms'), parseMs: await num(viewer, 'data-parse-ms'), firstFrameMs: await num(stage, 'data-first-frame-ms') };
  await shot(page, 'viewer-lower-overview');
  const views = page.getByRole('group', { name: 'Viewpoint' });
  await views.getByRole('button', { name: 'Biting surfaces' }).click();
  await shot(page, 'viewer-biting-surfaces', page.locator('.scan-viewer__stage-wrap'));

  // Stone look and two measurements across the arch.
  await page.getByRole('group', { name: 'Surface look' }).getByRole('button', { name: 'Stone' }).click();
  await page.getByRole('group', { name: 'Click action' }).getByRole('button', { name: 'Measure distance' }).click();
  const measures = page.getByRole('list', { name: 'Measurements' });
  const items = async () => ((await measures.count()) ? measures.getByRole('listitem').count() : 0);
  const pending = async () => (await measures.count()) > 0 && (await measures.getByText('click the second point').count()) > 0;
  const grid = (cx: number, cy: number): [number, number][] => [-0.03, 0, 0.03].flatMap((dx) => [-0.04, 0, 0.04].map((dy) => [cx + dx, cy + dy] as [number, number]));
  for (const [a, b] of [
    [grid(0.33, 0.3), grid(0.67, 0.3)],
    [grid(0.4, 0.62), grid(0.6, 0.62)],
  ]) {
    const before = await items();
    await clickSurface(page, stage, a!, async () => (await items()) > before);
    await clickSurface(page, stage, b!, async () => !(await pending()));
  }
  const raycastMs = await num(stage, 'data-raycast-ms');
  await shot(page, 'viewer-stone-measurements');
  await page.getByRole('group', { name: 'Click action' }).getByRole('button', { name: 'Turn only' }).click();
  await page.getByRole('button', { name: 'Remove measurement 2' }).click();
  await page.getByRole('button', { name: 'Remove measurement 1' }).click();

  // Cut through the left molars, with the profile.
  await page.getByRole('group', { name: 'Surface look' }).getByRole('button', { name: 'Scan colour' }).click();
  await page.getByRole('checkbox', { name: 'Show a cut and its profile' }).check();
  await page.getByRole('slider', { name: 'Position' }).fill('760');
  await views.getByRole('button', { name: 'Overview' }).click();
  await expect(page.getByTestId('scan-profile').locator('path')).toHaveCount(1);
  await shot(page, 'viewer-cut-profile');

  // ---- Compare with the September scan ----
  await page.getByLabel('Compare with').selectOption({ index: 1 });
  await expect(viewer).toHaveAttribute('data-compare', 'ready', { timeout: 30_000 });
  await expect(page.getByTestId('change-summary')).toBeVisible();
  const compareSeeded = { alignMs: await num(viewer, 'data-align-ms'), changeMs: await num(viewer, 'data-change-ms'), rmsMm: await num(viewer, 'data-align-rms'), overlap: await num(viewer, 'data-align-overlap') };
  await page.getByRole('checkbox', { name: 'Show a cut and its profile' }).uncheck();
  await views.getByRole('button', { name: 'Front' }).click();
  await page.getByRole('group', { name: 'Colour scale' }).getByRole('button', { name: '±0.25 mm' }).click();
  await shot(page, 'compare-change-map');
  await page.getByRole('checkbox', { name: 'Show a cut and its profile' }).check();
  await page.getByRole('group', { name: 'Cut direction' }).getByRole('button', { name: 'Front to back' }).click();
  await page.getByRole('slider', { name: 'Position' }).fill('880');
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Side by side' }).click();
  await views.getByRole('button', { name: 'Overview' }).click();
  await expect(page.getByTestId('scan-profile').locator('path')).toHaveCount(2);
  await shot(page, 'compare-side-by-side-profile');

  // ---- Upper jaw, surface detail ----
  await page.goto(`/doctor/patients/${maya.id}/scans/${upper.id}`);
  await ready(page);
  await page.getByRole('group', { name: 'Surface look' }).getByRole('button', { name: 'Detail' }).click();
  await page.getByRole('group', { name: 'Viewpoint' }).getByRole('button', { name: 'Biting surfaces' }).click();
  await shot(page, 'viewer-upper-detail', page.locator('.scan-viewer__stage-wrap'));

  // ---- Timeline ----
  await page.goto(`/doctor/patients/${maya.id}`);
  await page.getByRole('group', { name: 'Show event types' }).getByRole('button', { name: /3D scans/ }).click();
  await shot(page, 'timeline-scan-events');

  // ---- Large scans (~0.9 M triangles each) ----
  const t0 = Date.now();
  await page.goto(`/doctor/patients/${large.id}/scans/${bigIds[1]}`);
  const big = await ready(page, 180_000);
  const openToReadyMs = Date.now() - t0;
  const largeLoad = { triangles: await num(big.stage, 'data-triangles'), downloadMs: await num(big.viewer, 'data-download-ms'), parseMs: await num(big.viewer, 'data-parse-ms'), firstFrameMs: await num(big.stage, 'data-first-frame-ms'), openToReadyMs };
  const idle = await frameIntervals(page, 60);
  await page.getByRole('button', { name: 'Turntable' }).click();
  await page.waitForTimeout(4000);
  const spin = { frameMs: await num(big.stage, 'data-frame-ms'), fps: await num(big.stage, 'data-fps') };
  await page.getByRole('button', { name: 'Turntable' }).click();
  // Mouse turn with a real drag.
  const box = (await big.stage.boundingBox())!;
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __on: boolean };
    w.__frames = [];
    w.__on = true;
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      w.__frames.push(now - last);
      last = now;
      if (w.__on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  for (let i = 0; i < 90; i++) await page.mouse.move(box.x + box.width * (0.5 + 0.3 * Math.sin(i / 14)), box.y + box.height * (0.5 + 0.1 * Math.cos(i / 20)), { steps: 1 });
  await page.mouse.up();
  const drag = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __on: boolean };
    w.__on = false;
    return w.__frames.slice(2);
  });
  // Hit tests (clicks while measuring).
  await page.getByRole('group', { name: 'Viewpoint' }).getByRole('button', { name: 'Front' }).click();
  await page.getByRole('group', { name: 'Click action' }).getByRole('button', { name: 'Measure distance' }).click();
  const hits: number[] = [];
  for (const [fx, fy] of [[0.5, 0.42], [0.45, 0.42], [0.55, 0.42], [0.5, 0.58], [0.45, 0.58], [0.55, 0.58]] as [number, number][]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    hits.push(await num(big.stage, 'data-raycast-ms'));
  }
  await page.getByRole('button', { name: 'Clear measurements' }).click();
  await page.getByRole('group', { name: 'Click action' }).getByRole('button', { name: 'Turn only' }).click();
  // Cut moves: each new position → outline from the worker → drawn.
  await page.getByRole('checkbox', { name: 'Show a cut and its profile' }).check();
  const sectionMs: number[] = [];
  const slider = page.getByRole('slider', { name: 'Position' });
  for (let i = 0; i < 12; i++) {
    const before = await num(big.viewer, 'data-sections');
    await slider.fill(String(200 + i * 50));
    await expect.poll(async () => num(big.viewer, 'data-sections')).toBeGreaterThan(before);
    sectionMs.push(await num(big.viewer, 'data-section-ms'));
  }
  await page.getByRole('checkbox', { name: 'Show a cut and its profile' }).uncheck();
  const memoryMb = await page.evaluate(() => {
    const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return m ? Math.round(m.usedJSHeapSize / 1048576) : null;
  });
  // Compare the two large scans.
  await page.getByLabel('Compare with').selectOption({ index: 1 });
  await expect(big.viewer).toHaveAttribute('data-compare', 'ready', { timeout: 180_000 });
  await expect(page.getByTestId('change-summary')).toBeVisible({ timeout: 180_000 });
  const compareLarge = { alignMs: await num(big.viewer, 'data-align-ms'), changeMs: await num(big.viewer, 'data-change-ms'), rmsMm: await num(big.viewer, 'data-align-rms'), overlap: await num(big.viewer, 'data-align-overlap') };
  await page.getByRole('group', { name: 'Viewpoint' }).getByRole('button', { name: 'Front' }).click();
  await shot(page, 'large-scan-change-map');

  // ---- Phone ----
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, storageState: await page.context().storageState() });
  const p = await phone.newPage();
  await p.goto(`/doctor/patients/${maya.id}?view=scans`);
  await expect(p.getByTestId('scan-library').getByRole('listitem')).toHaveCount(3);
  await shot(p, 'phone-scan-library');
  await p.goto(`/doctor/patients/${maya.id}/scans/${lowerNew.id}?compare=${lowerOld.id}`);
  await expect(p.getByTestId('scan-viewer')).toHaveAttribute('data-compare', 'ready', { timeout: 30_000 });
  await expect(p.getByTestId('change-summary')).toBeVisible();
  await shot(p, 'phone-viewer-change-map');
  // On a phone the cut's profile docks under the 3D view.
  await p.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Side by side' }).click();
  await p.getByRole('checkbox', { name: 'Show a cut and its profile' }).check();
  await p.getByRole('group', { name: 'Cut direction' }).getByRole('button', { name: 'Front to back' }).click();
  await expect(p.getByTestId('scan-profile').locator('path')).toHaveCount(2);
  await p.getByTestId('scan-stage').scrollIntoViewIfNeeded();
  await p.evaluate(() => window.scrollBy(0, -70));
  await shot(p, 'phone-viewer-cut-profile');
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await phone.close();

  const perf = {
    measuredAt: new Date().toISOString(),
    browser: 'Microsoft Edge (Playwright), 1440×900 @1.5x, production build, local API + PostgreSQL',
    gpu: 'default (integrated) GPU',
    seededScan: { ...seeded, raycastMs, compare: compareSeeded },
    largeScan: {
      file: { triangles: bigTriangles, megabytes: Math.round((bigNew.length / 1048576) * 10) / 10, uploadMs: uploads },
      load: largeLoad,
      jsHeapMbAfterLoad: memoryMb,
      displayIdleFrameIntervalMs: { median: pct(idle, 50), p95: pct(idle, 95) },
      turntable: spin,
      mouseTurn: { frames: drag.length, frameIntervalMs: { median: pct(drag, 50), p95: pct(drag, 95) } },
      raycastMs: { median: pct(hits, 50), max: Math.max(...hits) },
      cutMoves: { count: sectionMs.length, outlineMs: { median: pct(sectionMs, 50), p95: pct(sectionMs, 95), max: Math.max(...sectionMs) } },
      compare: compareLarge,
    },
    note: 'downloadMs = file download (no cache); parseMs = parsing and welding in the worker; firstFrameMs = first frame with the scan (includes shader compilation); openToReadyMs = navigation to the viewer until the scan is shown. turntable = rAF frame interval while the scan turns on its own; mouseTurn = rAF intervals during a real mouse drag, compared with the idle rAF interval of the same display. raycastMs = surface hit test of one click (main thread). outlineMs = slider move → cut outline of the scan computed in the worker and returned. compare = alignment (trimmed ICP, 4000 samples) and change map (every vertex of the newer scan) in the worker. The large files are the synthetic scans subdivided twice (no new detail), upper and lower jaw in one file.',
  };
  fs.mkdirSync(path.dirname(PERF), { recursive: true });
  fs.writeFileSync(PERF, JSON.stringify(perf, null, 2));
  console.log(JSON.stringify(perf));
  expect(largeLoad.triangles).toBe(bigTriangles);
  expect(compareLarge.rmsMm).toBeLessThan(0.2);
});
