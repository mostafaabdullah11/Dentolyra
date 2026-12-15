import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoHorizontalOverflow, LAYLA, staffSignIn } from './helpers';

/**
 * Phase 4c: comparing two films. The seeded pair is synthetic and its true geometry is known: the earlier right
 * bitewing was generated from the same scene as the later one, turned −2.2°, scaled 1.03 × and moved (−0.9, +0.5) mm
 * about the film centre (scripts/demo-radiographs.ts). Lining up by two landmarks must recover that transform.
 */
const W = 1025;
const H = 775;
const SPACING = 0.04;
const TRUE = { s: 1.03, angle: (-2.2 * Math.PI) / 180, dx: -0.9 / SPACING, dy: 0.5 / SPACING };
type Pt = [number, number];
/** Later-film point → earlier-film point (continuous pixel coordinates). */
const truth = (q: Pt): Pt => {
  const c = Math.cos(TRUE.angle);
  const s = Math.sin(TRUE.angle);
  const x = q[0] - W / 2;
  const y = q[1] - H / 2;
  return [W / 2 + TRUE.dx + TRUE.s * (c * x - s * y), H / 2 + TRUE.dy + TRUE.s * (s * x + c * y)];
};

async function openMayaImages(page: Page) {
  await staffSignIn(page, LAYLA);
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  await expect(page.getByTestId('image-library')).toBeVisible();
}

async function bothReady(page: Page) {
  for (const id of ['compare-pane-before', 'compare-pane-after']) await expect(page.getByTestId(id)).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
}

/** Clicks an image point on a pane: the canvas box is the image as displayed (no rotation in these tests). */
async function clickImagePoint(page: Page, pane: Locator, p: Pt) {
  const box = (await pane.locator('canvas').first().boundingBox())!;
  await page.mouse.click(box.x + (p[0] / W) * box.width, box.y + (p[1] / H) * box.height);
}

/** Share of coloured (changed) pixels in the difference image, and of orange vs blue, read back from the canvas. */
const differenceStats = (page: Page) =>
  page.getByTestId('compare-stage').locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    const ctx = copy.getContext('2d')!;
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let orange = 0;
    let blue = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i]! - d[i + 2]! > 30) orange++;
      else if (d[i + 2]! - d[i]! > 30) blue++;
    }
    const n = d.length / 4;
    return { orange: orange / n, blue: blue / n, coloured: (orange + blue) / n, width: c.width, height: c.height };
  });

/** The difference image's RGBA pixels (sent as base64: 3 MB of numbers would be slow as JSON). */
async function differencePixels(page: Page) {
  const b64 = await page.getByTestId('compare-stage').locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    const ctx = copy.getContext('2d')!;
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let s = '';
    for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
    return btoa(s);
  });
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

test('full-mouth mount places the seeded films; landmarks recover the true alignment; the difference shrinks to the real change', async ({ page }) => {
  test.setTimeout(180_000);
  await openMayaImages(page);
  const library = page.getByTestId('image-library');
  await library.getByRole('button', { name: 'Full-mouth mount' }).click();
  const mount = page.getByTestId('image-mount');
  await expect(mount.getByText(/^4 of 16 regions · each film shows its own date/)).toBeVisible();
  const board = mount.getByRole('group', { name: 'Full-mouth series, mounted as if facing the patient' });
  await expect(board.getByRole('figure', { name: 'Upper right molars' }).getByRole('link', { name: /^Open Periapical X-ray, teeth 15–17/ })).toBeVisible();
  await expect(board.getByRole('figure', { name: 'Lower left molars' }).getByRole('link', { name: /^Open Periapical X-ray, teeth 35–37/ })).toBeVisible();
  await expect(board.getByRole('figure', { name: 'Left bitewings' }).getByRole('link', { name: /^Open Bitewing X-ray, teeth 24–27 · 34–37/ })).toBeVisible();
  const right = board.getByRole('figure', { name: 'Right bitewings' });
  await expect(right.getByRole('link', { name: /^Open Bitewing X-ray/ })).toHaveCount(1); // the newest; the earlier one is a compare away
  // A series by date: last year's film alone.
  const options = await mount.getByLabel('Series', { exact: true }).locator('option').allTextContents();
  expect(options).toHaveLength(4); // newest of each + three dates
  await mount.getByLabel('Series', { exact: true }).selectOption({ index: 3 });
  await expect(mount.getByText(/^1 of 16 regions/)).toBeVisible();
  await mount.getByLabel('Series', { exact: true }).selectOption({ index: 0 });

  await right.getByRole('link', { name: /^Compare Bitewing X-ray of .* with / }).click();
  await expect(page).toHaveURL(/\/images\/compare\?before=.+&after=.+/);
  await expect(page.getByRole('heading', { level: 1, name: 'Comparing Bitewing X-ray · teeth 14–17 · 44–47' })).toBeVisible();
  await expect(page.getByText(/^Earlier .* · later .* · 12 months apart$/)).toBeVisible();
  await bothReady(page);
  await expect(page.getByTestId('alignment-status')).toHaveText(/^Not lined up yet: the later image is shown at the same size/);

  // Before lining up: the difference is mostly placement.
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Difference' }).click();
  const stage = page.getByTestId('compare-stage');
  await expect(stage).toHaveAttribute('data-renderer', 'webgl2');
  await expect(stage).toHaveAttribute('data-render-us', /\d+/);
  const unaligned = await differenceStats(page);
  expect(unaligned.width).toBe(W);

  // Two landmarks, alternating panes (they return the view to side by side). Later-film points, and where the same
  // anatomy lies on the earlier film by construction.
  await page.getByRole('button', { name: 'Line up by two landmarks' }).click();
  const hint = page.getByTestId('landmark-hint');
  await expect(hint).toContainText('Click a landmark on the earlier image');
  const q1: Pt = [230, 250];
  const q2: Pt = [820, 560];
  const beforePane = page.getByTestId('compare-pane-before');
  const afterPane = page.getByTestId('compare-pane-after');
  await clickImagePoint(page, beforePane, truth(q1));
  await expect(hint).toContainText('Click the same point on the later image (1 of 2)');
  // The later pane shows the later film through the starting alignment, which for two films of the same size and
  // spacing is the identity: its canvas box is the later film as displayed.
  await clickImagePoint(page, afterPane, q1);
  await expect(hint).toContainText('Click a second landmark on the earlier image');
  await clickImagePoint(page, beforePane, truth(q2));
  await clickImagePoint(page, afterPane, q2);

  await expect(stage).toHaveAttribute('data-mode', 'overlay');
  await expect(stage).toHaveAttribute('data-alignment', 'landmarks');
  await expect(page.getByTestId('alignment-status')).toHaveText(/^Lined up on two landmarks: scale 1\.0[234] × · turned -2\.[123]° · moved 1\.0 mm\.$/);
  const align = new URL(page.url()).searchParams.get('align')!.split(',').map(Number) as [number, number, number, number];
  expect(Math.abs(align[0] - TRUE.s)).toBeLessThan(0.006);
  expect(Math.abs(align[1] - TRUE.angle)).toBeLessThan(0.003);
  // Every corner of the later film lands within 2 px of where it truly belongs.
  for (const q of [[0, 0], [W, 0], [0, H], [W, H]] as Pt[]) {
    const c = Math.cos(align[1]);
    const s = Math.sin(align[1]);
    const p: Pt = [align[0] * (c * q[0] - s * q[1]) + align[2], align[0] * (s * q[0] + c * q[1]) + align[3]];
    const t = truth(q);
    expect(Math.hypot(p[0] - t[0], p[1] - t[1])).toBeLessThan(2);
  }

  // Lined up, the difference keeps only what changed between the visits (synthetic caries and a filling on 46/47).
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Difference' }).click();
  await expect(stage).toHaveAttribute('data-renderer', 'webgl2');
  await expect(page.getByText('Line the images up first')).toHaveCount(0);
  await expect(page.getByTestId('exposure-info')).toHaveText(/^Later image adjusted by × [\d.]+ [+−] [\d.]+% over the \d+% of the area both cover\.$/);
  const aligned = await differenceStats(page);
  expect(aligned.coloured).toBeLessThan(unaligned.coloured * 0.5);
  expect(aligned.coloured).toBeGreaterThan(0.0005); // the real change is still shown
  // A higher threshold shows less.
  await page.getByRole('slider', { name: 'Smallest change shown' }).fill('0.25');
  await expect.poll(async () => (await differenceStats(page)).coloured).toBeLessThan(aligned.coloured);

  // The same comparison on the processor gives the same picture.
  const url = new URL(page.url());
  url.searchParams.set('mode', 'difference');
  await page.goto(url.toString());
  await expect(stage).toHaveAttribute('data-renderer', 'webgl2');
  await expect(stage).toHaveAttribute('data-render-us', /\d+/);
  const gpu = await differencePixels(page);
  url.searchParams.set('renderer', 'canvas2d');
  await page.goto(url.toString());
  await expect(stage).toHaveAttribute('data-renderer', 'canvas2d');
  await expect(stage).toHaveAttribute('data-render-us', /\d+/);
  await expect(stage).toHaveAttribute('data-alignment', 'landmarks');
  const cpu = await differencePixels(page);
  expect(cpu.length).toBe(gpu.length);
  let total = 0;
  let large = 0;
  for (let i = 0; i < cpu.length; i++) {
    if (i % 4 === 3) continue;
    const d = Math.abs(cpu[i]! - gpu[i]!);
    total += d;
    if (d > 24) large++;
  }
  expect(total / ((cpu.length / 4) * 3)).toBeLessThan(1.5); // mean difference in 0–255 levels
  expect(large / (cpu.length / 4)).toBeLessThan(0.003); // only rare pixels right at the threshold differ
});

test('overlay, swipe by keyboard, the viewer Compare button and a tooth on the chart lead to the same comparison', async ({ page }) => {
  test.setTimeout(120_000);
  await openMayaImages(page);
  await page.getByTestId('image-library').getByRole('link', { name: /^Open Bitewing X-ray, teeth 14–17 · 44–47/ }).first().click();
  await expect(page.getByTestId('image-stage')).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
  await page.getByRole('link', { name: /^Compare with the bitewing x-ray of / }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Comparing Bitewing X-ray · teeth 14–17 · 44–47' })).toBeVisible();
  await bothReady(page);

  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Overlay' }).click();
  await expect(page).toHaveURL(/mode=overlay/);
  const opacity = page.getByRole('slider', { name: 'Later image opacity' });
  await opacity.fill('0.8');
  await expect(page.getByTestId('compare-stage').locator('.compare-top')).toHaveAttribute('style', /opacity: 0\.8/);

  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Swipe' }).click();
  const divider = page.getByRole('slider', { name: 'Divider between the earlier and later image' });
  await divider.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '40');
  await expect(page.getByTestId('compare-stage').locator('.compare-top')).toHaveAttribute('style', /inset\(0(px)? 0(px)? 0(px)? 40(\.\d+)?%\)/);

  // Swapping the later image for another film of the same teeth.
  const later = page.getByLabel('Later image');
  const choices = await later.locator('option').allTextContents();
  expect(choices.length).toBeGreaterThanOrEqual(2);

  // From the record's dental chart: tooth 46 is selected first; its two bitewings are one click from comparison.
  await page.getByRole('link', { name: 'Patient record' }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Dental chart' }).click();
  const tooth = page.getByTestId('tooth-images');
  await expect(tooth.getByRole('heading', { name: 'X-rays and photos of 46 (2)' })).toBeVisible();
  await expect(tooth.locator('img')).toHaveCount(2);
  await tooth.getByRole('link', { name: 'Compare the newest two X-rays' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Comparing Bitewing X-ray · teeth 14–17 · 44–47' })).toBeVisible();
  await bothReady(page);
});

test('the comparison fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMayaImages(page);
  await page.getByTestId('image-library').getByRole('link', { name: /^Compare Bitewing X-ray, teeth 14–17 · 44–47/ }).first().click();
  await bothReady(page);
  await expectNoHorizontalOverflow(page);
  for (const id of ['compare-pane-before', 'compare-pane-after']) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.width).toBeGreaterThan(300);
    expect(box.height).toBeGreaterThan(200);
  }
  // Two-finger pinch (real touch input through the browser) zooms both films.
  const zoom = page.locator('.image-toolbar__zoom');
  const fit = Number((await zoom.textContent())!.replace('%', ''));
  const pane = (await page.getByTestId('compare-pane-before').boundingBox())!;
  const cx = pane.x + pane.width / 2;
  const cy = pane.y + pane.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, spread: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [
        { x: cx - spread, y: cy, id: 1 },
        { x: cx + spread, y: cy, id: 2 },
      ],
    });
  await touch('touchStart', 30);
  for (let s = 40; s <= 110; s += 10) await touch('touchMove', s);
  await touch('touchEnd', 0);
  await expect.poll(async () => Number((await zoom.textContent())!.replace('%', ''))).toBeGreaterThan(fit * 2);

  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Difference' }).click();
  await expect(page.getByTestId('compare-stage')).toHaveAttribute('data-render-us', /\d+/);
  await expectNoHorizontalOverflow(page);
});
