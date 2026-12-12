import { expect, request as pwRequest, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, LAYLA, STAFF_PASSWORD, patientWithDoctorToday } from '../e2e/helpers';

/**
 * Phase 3d evidence from the real system: cross-sections of the seeded demo patient's teeth (decay with a planned
 * filling on 46, a planned crown on 36, a root-filled crowned 16) as labelled diagrams and 3D cut-aways, with gum
 * levels from her last periodontal chart, then education mode step by step. Measures section rebuild time while the
 * plane is moved and the frame interval while the cut-away is turned with the mouse.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase3d-section.spec.ts
 * Output: docs/screenshots/phase-3d/*.png and docs/perf/phase3d-section.json
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-3d');
const PERF = path.resolve(here, '../../../docs/perf/phase3d-section.json');
let n = 0;

async function shot(page: Page, name: string, target?: ReturnType<Page['locator']>) {
  await page.waitForTimeout(450);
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

test('Phase 3d: cross-sections, 3D cut-away and education mode', async ({ page }) => {
  test.setTimeout(240_000);
  const layla = await pwRequest.newContext();
  const H = { 'X-Requested-With': 'DentalClinic' };
  expect((await layla.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: LAYLA, password: STAFF_PASSWORD } })).ok()).toBe(true);
  const maya = (await (await layla.get(`${API}/api/doctor/patients?q=P-1001`)).json())[0].patient as { id: string; code: string; fullName: string };
  await patientWithDoctorToday(maya.fullName, 'Dr. Layla Ahmed', maya);
  await layla.dispose();

  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(LAYLA);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);
  await page.getByRole('row', { name: /Maya Hassan/ }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Dental chart/ }).click();

  // 46: decay on the mesial and occlusal surfaces, a planned composite filling; gum from the November chart.
  await page.getByLabel('Selected tooth').selectOption('46');
  const panel = page.getByRole('region', { name: 'Inside tooth 46' });
  await expect(panel.getByRole('img', { name: /Cross-section of tooth 46 \(mesio-distal\)/ })).toBeVisible();
  await expect(panel.getByText('Decay (caries)', { exact: true })).toBeVisible();
  await expect(panel.getByText('Planned filling (composite)', { exact: true })).toBeVisible();
  await expect(panel.getByText(/periodontal chart \(Nov 21, 2026\)/)).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await shot(page, 'tooth-46-section-decay-planned-filling-gum-from-perio', panel);

  // 3D cut-away of the same section; move the plane with the keyboard and time each rebuild.
  await panel.getByRole('button', { name: '3D cut-away' }).click();
  const cut = panel.getByTestId('cutaway');
  await expect(cut).toHaveAttribute('data-ready', 'true');
  await expect(cut).toHaveAttribute('data-caps', /caries/);
  await page.waitForTimeout(300);
  await shot(page, 'tooth-46-3d-cutaway', panel);
  const firstFrameMs = Number(await cut.getAttribute('data-first-frame-ms'));
  const buildMs = Number(await cut.getAttribute('data-build-ms'));
  const slider = panel.getByRole('slider', { name: 'Section position' });
  await slider.focus();
  const capTimes: number[] = [];
  const keyToFrame: number[] = [];
  for (let i = 0; i < 24; i++) {
    const t = await page.evaluate(async (key) => {
      const el = document.activeElement as HTMLInputElement;
      const t0 = performance.now();
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      // Native range inputs move on key events only from trusted input; set the value the way the browser would.
      const step = Number(el.step) || 0.05;
      const next = Math.max(Number(el.min), Math.min(Number(el.max), Number(el.value) + (key === 'ArrowRight' ? step : -step)));
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(el, String(next));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      return performance.now() - t0;
    }, i < 12 ? 'ArrowLeft' : 'ArrowRight');
    keyToFrame.push(t);
    capTimes.push(Number(await cut.getAttribute('data-cap-ms')));
  }
  // The timing loop ends where it started: move the plane towards the tongue side for the picture.
  await slider.fill('-0.45');
  await expect(slider).toHaveAttribute('aria-valuetext', '45% towards Lingual');
  await shot(page, 'tooth-46-3d-cutaway-plane-moved', panel);

  // Display refresh baseline: animation-frame intervals with nothing changing.
  const idle = await page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const out: number[] = [];
        let last = performance.now();
        const tick = () => {
          const now = performance.now();
          out.push(now - last);
          last = now;
          if (out.length < 62) requestAnimationFrame(tick);
          else resolve(out.slice(2));
        };
        requestAnimationFrame(tick);
      }),
  );

  // Turn the cut-away with a real mouse drag and record frame intervals.
  const box = (await cut.boundingBox())!;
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
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __on: boolean };
    w.__on = false;
    return w.__frames.slice(2);
  });
  await shot(page, 'tooth-46-3d-cutaway-turned', panel);

  // Cheek-to-tongue section of 46 shows the buccal and lingual pockets from the perio chart.
  await panel.getByRole('button', { name: 'Diagram' }).click();
  await panel.getByRole('button', { name: 'Cheek to tongue' }).click();
  await expect(panel.getByRole('img', { name: /bucco-lingual/ })).toBeVisible();
  await shot(page, 'tooth-46-bucco-lingual-pockets', panel);

  // 16: root-filled, metal-ceramic crown.
  await page.getByLabel('Selected tooth').selectOption('16');
  const p16 = page.getByRole('region', { name: 'Inside tooth 16' });
  await expect(p16.getByText('Crown (metal-ceramic)', { exact: true })).toBeVisible();
  await expect(p16.getByText('Root filling', { exact: true })).toBeVisible();
  await shot(page, 'tooth-16-crown-and-root-filling', p16);
  await p16.getByRole('button', { name: '3D cut-away' }).click();
  await expect(p16.getByTestId('cutaway')).toHaveAttribute('data-caps', /rootFilling/);
  await shot(page, 'tooth-16-3d-cutaway-upper-crown-down', p16);
  await p16.getByRole('button', { name: 'Diagram' }).click();

  // Education mode for 46: the planned filling step by step, then the gums.
  await page.getByLabel('Selected tooth').selectOption('46');
  await page.getByRole('region', { name: 'Inside tooth 46' }).getByRole('button', { name: 'Explain to patient' }).click();
  const explain = page.getByRole('dialog', { name: /Your lower right first molar/ });
  await expect(explain).toBeVisible();
  await expect(explain.getByRole('heading', { name: 'Today' })).toBeVisible();
  await shot(page, 'explain-46-filling-step-1');
  await explain.getByRole('button', { name: 'Next' }).click();
  await expect(explain.getByRole('heading', { name: 'Removing the decay' })).toBeVisible();
  await shot(page, 'explain-46-filling-step-2');
  await explain.getByRole('button', { name: 'Next' }).click();
  await expect(explain.getByRole('heading', { name: 'Placing the filling' })).toBeVisible();
  await shot(page, 'explain-46-filling-step-3');
  await explain.getByRole('button', { name: /Your gums/ }).click();
  await expect(explain.getByText(/Deepest reading here/)).toBeVisible();
  await shot(page, 'explain-46-gums');
  await explain.getByRole('button', { name: 'Compare with a healthy gum' }).click();
  await shot(page, 'explain-46-healthy-gum-for-comparison');
  await explain.getByRole('button', { name: 'Close' }).click();
  await expect(explain).toBeHidden();

  // 36: planned zirconia crown, shown in the 3D model.
  await page.getByLabel('Selected tooth').selectOption('36');
  await page.getByRole('region', { name: 'Inside tooth 36' }).getByRole('button', { name: 'Explain to patient' }).click();
  const ex36 = page.getByRole('dialog', { name: /Your lower left first molar/ });
  await ex36.getByRole('button', { name: 'Step 2: Shaping the tooth' }).click();
  await expect(ex36.getByRole('heading', { name: 'Shaping the tooth' })).toBeVisible();
  await shot(page, 'explain-36-crown-step-2-shaping');
  await ex36.getByRole('button', { name: 'Step 4: Fitting the crown' }).click();
  await ex36.getByRole('button', { name: '3D model' }).click();
  await expect(ex36.getByTestId('cutaway')).toHaveAttribute('data-caps', /crown/);
  await shot(page, 'explain-36-crown-fitted-3d');
  await ex36.getByRole('button', { name: 'Close' }).click();

  // Phone: the panel stacks; education mode fits the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  const p36 = page.getByRole('region', { name: 'Inside tooth 36' });
  await p36.scrollIntoViewIfNeeded();
  await shot(page, 'phone-section-panel');
  await p36.getByRole('button', { name: 'Explain to patient' }).click();
  await shot(page, 'phone-explain-mode');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  const perf = {
    measuredAt: new Date().toISOString(),
    browser: 'Microsoft Edge (Playwright), 1440×900 @1.5x, production build',
    gpu: 'default (integrated) GPU',
    cutaway: { buildMs, firstFrameMs },
    planeMoves: { count: capTimes.length, capRebuildMs: { median: pct(capTimes, 50), p95: pct(capTimes, 95), max: Math.max(...capTimes) }, inputToFrameMs: { median: pct(keyToFrame, 50), p95: pct(keyToFrame, 95) } },
    displayIdleFrameIntervalMs: { median: pct(idle, 50), p95: pct(idle, 95) },
    mouseTurn: { frames: frames.length, frameIntervalMs: { median: pct(frames, 50), p95: pct(frames, 95) } },
    note: 'capRebuildMs = cut-face caps rebuilt (triangulated) for one plane position, inside the 3D scene. inputToFrameMs = slider input → section recomputed, React render, caps rebuilt and the next animation frame. Frame interval while dragging with a real mouse, compared with the idle animation-frame interval of the same display (refresh baseline).',
  };
  fs.mkdirSync(path.dirname(PERF), { recursive: true });
  fs.writeFileSync(PERF, JSON.stringify(perf, null, 2));
  console.log(JSON.stringify(perf));
  expect(perf.planeMoves.inputToFrameMs.p95).toBeLessThan(100);
});
