import { chromium, expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYLA, STAFF_PASSWORD, patientWithDoctorToday } from '../e2e/helpers';

/**
 * Phase 3b evidence from the real system: procedural 3D anatomy with chart conditions on surfaces, roots / X-ray mode,
 * occlusal and side views, surface picking, mixed and primary dentition, full screen, phone with touch, and measured
 * load time, frame rate and render cost.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase3b-3d.spec.ts
 * Output: docs/screenshots/phase-3b/*.png and docs/perf/phase3b-3d.json
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-3b');
const PERF = path.resolve(here, '../../../docs/perf/phase3b-3d.json');
let n = 0;

async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForTimeout(500);
  n += 1;
  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`), fullPage, animations: 'disabled' });
}

async function signIn(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);
}

async function addEntry(page: Page, tooth: number, condition: string, surfaces: string[] = [], status?: string, material?: string) {
  await page.getByLabel('Selected tooth').selectOption(String(tooth));
  await page.getByRole('button', { name: condition, exact: true }).click();
  for (const s of surfaces) await page.getByRole('group', { name: `Surfaces of tooth ${tooth}` }).getByRole('button', { name: s }).click();
  if (status) await page.getByRole('group', { name: 'Status' }).getByRole('button', { name: status }).click();
  if (material) await page.getByLabel('Material (optional)').selectOption(material);
  await page.getByRole('button', { name: 'Add to chart' }).click();
}

async function openChart(page: Page, fullName: string) {
  await page.goto('/doctor');
  await page.getByRole('row', { name: new RegExp(fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: /Dental chart/ }).click();
}

async function stats(page: Page) {
  return page.locator('.odo3d__canvas').evaluate((el) => ({ ...(el as HTMLElement).dataset }));
}

/** Turntable on for 6 s: frames per second each second (the first includes start-up), then the render stats. */
async function turntable(page: Page) {
  await page.getByRole('button', { name: 'Turntable' }).click();
  const fps: number[] = [];
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(1000);
    fps.push(Number((await stats(page)).fps));
  }
  const after = await stats(page);
  await page.getByRole('button', { name: 'Turntable' }).click();
  return {
    turntableFps: fps.slice(1),
    medianRenderCpuMs: Number(after.frameMs),
    firstFrameMs: Number(after.firstFrameMs),
    triangles: Number(after.triangles),
    drawCalls: Number(after.calls),
    gpu: after.gpu,
  };
}

async function choose3d(page: Page) {
  const started = Date.now();
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '3D model' }).click();
  await expect(page.locator('.odo3d__canvas[data-ready="true"]')).toBeVisible({ timeout: 30_000 });
  return Date.now() - started;
}

test('phase 3b: 3D anatomy, surfaces, x-ray, dentitions, performance', async ({ page, browser }) => {
  test.setTimeout(600_000);
  const perf: Record<string, unknown> = { date: new Date().toISOString(), viewport: '1440x900 @1.5x', browser: browser.version() };
  const suffix = Date.now().toString().slice(-4);
  const adult = await patientWithDoctorToday(`Model Demo ${suffix}`);
  await signIn(page, LAYLA);
  await openChart(page, adult.fullName);
  const adultChartUrl = page.url(); // the phone reopens this visit by URL: at 390px the table collapses to cards and loses its row role
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();

  // A realistic picture: pathology, restorations, a bridge, an implant, root canals, planned work, an impacted tooth.
  await addEntry(page, 18, 'Missing');
  await addEntry(page, 16, 'Root canal treatment');
  await addEntry(page, 16, 'Crown', [], 'Existing', 'Metal-ceramic');
  await addEntry(page, 14, 'Filling', ['Mesial', 'Occlusal'], 'Existing', 'Amalgam');
  await addEntry(page, 11, 'Caries', ['Mesial', 'Labial']);
  await addEntry(page, 12, 'Veneer', [], 'Planned', 'Ceramic');
  await addEntry(page, 21, 'Periapical lesion');
  await addEntry(page, 21, 'Root canal treatment', [], 'Planned');
  await addEntry(page, 26, 'Implant', [], 'Existing');
  await addEntry(page, 26, 'Crown', [], 'Existing', 'Zirconia');
  await addEntry(page, 33, 'Bridge abutment', [], 'Existing', 'Metal-ceramic');
  await addEntry(page, 34, 'Bridge pontic', [], 'Existing', 'Metal-ceramic');
  await addEntry(page, 35, 'Bridge abutment', [], 'Existing', 'Metal-ceramic');
  await addEntry(page, 36, 'Crown', [], 'Planned', 'Zirconia');
  await addEntry(page, 37, 'Fissure sealant', ['Occlusal'], 'Done today');
  await addEntry(page, 38, 'Unerupted / impacted');
  await addEntry(page, 46, 'Caries', ['Mesial', 'Occlusal', 'Distal']);
  await addEntry(page, 46, 'Filling', ['Mesial', 'Occlusal'], 'Planned', 'Composite');
  await addEntry(page, 47, 'Crown', [], 'Existing', 'Full metal');
  await addEntry(page, 48, 'Extraction', [], 'Planned');
  await addEntry(page, 45, 'Caries', ['Cervical']);
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(/Draft saved/)).toBeVisible({ timeout: 15_000 });

  perf.load3dMs = await choose3d(page);
  Object.assign(perf, { scene: await stats(page) });
  const stage = page.locator('.odo3d');
  await stage.scrollIntoViewIfNeeded();
  await shot(page, '3d-front-conditions-on-surfaces');

  await page.getByRole('button', { name: 'Show roots' }).click();
  await shot(page, '3d-show-roots-rct-implant-impacted-lesion');
  perf.xray = await stats(page);

  await page.getByRole('group', { name: 'Camera view' }).getByRole('button', { name: 'Lower arch' }).click();
  await shot(page, '3d-lower-arch-occlusal-roots');
  await page.getByRole('button', { name: 'Show roots' }).click();
  await shot(page, '3d-lower-arch-occlusal-surfaces');
  await page.getByRole('group', { name: 'Camera view' }).getByRole('button', { name: 'Upper arch' }).click();
  await shot(page, '3d-upper-arch-occlusal');
  await page.getByRole('group', { name: 'Camera view' }).getByRole('button', { name: 'Right' }).click();
  await page.getByLabel('Open mouth').fill('70');
  await shot(page, '3d-right-side-mouth-open');
  await page.getByLabel('Open mouth').fill('0');

  // Click a surface on the model: tooth and surface go to the editor.
  await page.getByRole('group', { name: 'Camera view' }).getByRole('button', { name: 'Front' }).click();
  await page.getByLabel('Selected tooth').selectOption('11');
  await page.getByRole('button', { name: 'Focus tooth 11' }).click();
  await page.waitForTimeout(700);
  await page.getByLabel('Selected tooth').selectOption('41');
  await page.getByRole('button', { name: 'Fissure sealant', exact: true }).click();
  const canvas = page.locator('.odo3d__canvas canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('.odo3d__hint')).toContainText('Tooth 11'); // the camera is centred on tooth 11
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByLabel('Selected tooth')).toHaveValue('11');
  const picked = page.getByRole('group', { name: 'Surfaces of tooth 11' }).locator('button[aria-pressed="true"]');
  await expect(picked).toHaveCount(1);
  perf.surfacePick = { tooth: 11, surface: await picked.textContent() };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 4);
  await shot(page, '3d-click-surface-picks-it-in-editor');

  // Keyboard: arrow keys move along the arch.
  await page.locator('.odo3d__canvas').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByLabel('Selected tooth')).toHaveValue('21');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByLabel('Selected tooth')).toHaveValue(/3[12]/);
  await page.getByRole('button', { name: 'Reset view' }).click();

  // Frame rate while the turntable runs (continuous rendering), sampled every second for 6 s.
  Object.assign(perf, await turntable(page));

  // Frame cadence while the user drags (real mouse input, 3 s).
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    let last = performance.now();
    const tick = (t: number) => {
      w.__frames.push(t - last);
      last = t;
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  const t0 = Date.now();
  let moves = 0;
  while (Date.now() - t0 < 3000) {
    await page.mouse.move(cx + 160 * Math.sin(moves / 18), cy + 50 * Math.cos(moves / 25));
    moves++;
  }
  await page.mouse.up();
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__stop = true;
    return w.__frames.slice(1);
  });
  const sorted = [...frames].sort((a, b) => a - b);
  perf.drag = {
    seconds: 3,
    pointerMoves: moves,
    frames: frames.length,
    fps: Math.round((frames.length / frames.reduce((s, x) => s + x, 0)) * 1000),
    medianFrameMs: Math.round(sorted[Math.floor(sorted.length / 2)]! * 10) / 10,
    p95FrameMs: Math.round(sorted[Math.floor(sorted.length * 0.95)]! * 10) / 10,
    medianRenderCpuMs: Number((await stats(page)).frameMs),
  };
  await page.getByRole('button', { name: 'Reset view' }).click();

  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
  await shot(page, '3d-full-screen-with-tooth-info');
  await page.getByRole('button', { name: 'Exit full screen' }).click();

  // A child of 8: mixed dentition, successors visible inside the jaw.
  const dob = new Date();
  dob.setFullYear(dob.getFullYear() - 8, dob.getMonth() - 4);
  const child = await patientWithDoctorToday(`Child Demo ${suffix}`, 'Dr. Layla Ahmed', undefined, dob.toISOString().slice(0, 10));
  await openChart(page, child.fullName);
  await expect(page.getByRole('group', { name: 'Dentition' }).getByRole('button', { name: 'Mixed' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  await addEntry(page, 85, 'Extraction', [], 'Done today');
  await addEntry(page, 75, 'Caries', ['Occlusal']);
  await addEntry(page, 54, 'Filling', ['Occlusal'], 'Existing', 'Glass ionomer');
  await addEntry(page, 36, 'Fissure sealant', ['Occlusal'], 'Done today');
  perf.load3dMixedMs = await choose3d(page);
  await page.locator('.odo3d').scrollIntoViewIfNeeded();
  await shot(page, '3d-mixed-dentition-age-8');
  await page.getByRole('button', { name: 'Show roots' }).click();
  await shot(page, '3d-mixed-dentition-successors-in-the-jaw');
  await page.getByRole('group', { name: 'Dentition' }).getByRole('button', { name: 'Primary' }).click();
  await page.getByRole('button', { name: 'Show roots' }).click();
  await shot(page, '3d-primary-dentition');

  // The patient's chart over time, in 3D.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'nada.karim@dentalclinic.test');
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Maya Hassan/ }).first().click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Dental chart' }).click();
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '3D model' }).click();
  await expect(page.locator('.odo3d__canvas[data-ready="true"]')).toBeVisible({ timeout: 30_000 });
  await page.locator('.odo3d').scrollIntoViewIfNeeded();
  await shot(page, 'record-chart-over-time-3d');

  // Phone with touch: tap to select, pinch-free controls with large targets.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, baseURL: test.info().project.use.baseURL });
  const mobile = await phone.newPage();
  await signIn(mobile, LAYLA);
  await mobile.goto(adultChartUrl);
  perf.load3dPhoneMs = await choose3d(mobile);
  await mobile.locator('.odo3d').scrollIntoViewIfNeeded();
  await mobile.getByLabel('Selected tooth').selectOption('16');
  await mobile.getByRole('button', { name: 'Focus tooth 16' }).click();
  await mobile.waitForTimeout(700);
  await mobile.getByLabel('Selected tooth').selectOption('46');
  const mbox = (await mobile.locator('.odo3d__canvas canvas').boundingBox())!;
  await mobile.touchscreen.tap(mbox.x + mbox.width / 2, mbox.y + mbox.height / 2);
  await expect(mobile.getByLabel('Selected tooth')).toHaveValue('16');
  await shot(mobile, 'phone-3d-touch');
  await phone.close();

  // The same scene on the discrete GPU. Edge on a hybrid laptop renders on the integrated GPU unless asked;
  // Chromium's --force_high_performance_gpu switch asks Windows for the high-performance adapter.
  const dgpu = await chromium.launch({ channel: test.info().project.use.channel, args: ['--force_high_performance_gpu'] });
  const dctx = await dgpu.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, baseURL: test.info().project.use.baseURL });
  const dpage = await dctx.newPage();
  await signIn(dpage, LAYLA);
  await dpage.goto(adultChartUrl);
  const dLoad = await choose3d(dpage);
  await dpage.locator('.odo3d').scrollIntoViewIfNeeded();
  perf.discreteGpu = { load3dMs: dLoad, ...(await turntable(dpage)) };
  await dgpu.close();

  fs.mkdirSync(path.dirname(PERF), { recursive: true });
  fs.writeFileSync(PERF, JSON.stringify(perf, null, 2) + '\n');
  console.log(JSON.stringify(perf, null, 2));
});
