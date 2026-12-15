import { expect, test, type Locator, type Page } from '@playwright/test';
import { LAYLA, expectNoHorizontalOverflow, staffSignIn } from './helpers';

/**
 * E2E 20 — Phase 4b viewer upgrade: the radiograph is drawn by WebGL2 and the Canvas 2D fallback gives the same
 * pixels; gamma and sharpening change the drawn image; measurements (calibration, length, bone level, arrow note) are
 * drawn with the mouse, edited by dragging a point, saved as numbered versions, survive a reload, and a save that
 * crosses a colleague's is merged instead of overwriting it. Earlier versions open read-only. The timeline lists saves.
 */

/** Grey levels on a 64 × 64 grid across the whole drawn image, read back from the canvas (either renderer). */
const sampleGrid = (page: Page) =>
  page.getByTestId('image-stage').locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    const ctx = copy.getContext('2d')!;
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const out: number[] = [];
    for (let gy = 0; gy < 64; gy++)
      for (let gx = 0; gx < 64; gx++) {
        const x = Math.floor(((gx + 0.5) * c.width) / 64);
        const y = Math.floor(((gy + 0.5) * c.height) / 64);
        out.push(d[(y * c.width + x) * 4]!);
      }
    return out;
  });

async function openPeriapical(page: Page, query = '') {
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  const link = page.getByTestId('image-library').getByRole('link', { name: /^Open Periapical X-ray, teeth 35–37/ });
  const href = await link.getAttribute('href');
  await link.click();
  if (query) await page.goto(`${new URL(page.url()).pathname}${query}`);
  const stage = page.getByTestId('image-stage');
  await expect(stage).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
  await expect(stage).toHaveAttribute('data-render-ms', /\d+/);
  return { stage, href: href! };
}

/** Clicks at offsets (CSS pixels) from the stage centre. */
async function clickAt(page: Page, stage: Locator, dx: number, dy: number) {
  const box = (await stage.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
}

test('WebGL2 draws the radiograph; the Canvas 2D fallback gives the same pixels; gamma and sharpening change it', async ({ page }) => {
  test.setTimeout(120_000);
  await staffSignIn(page, LAYLA);
  const { stage } = await openPeriapical(page);
  await expect(stage).toHaveAttribute('data-renderer', 'webgl2');
  const plain = await sampleGrid(page);

  await page.getByRole('tab', { name: 'Adjust' }).click();
  await expect(page.getByTestId('renderer-info')).toContainText('Drawn by the graphics card (WebGL2)');
  await page.getByRole('slider', { name: 'Gamma' }).fill('1.6');
  await expect(stage.locator('.image-stage__readout')).toContainText('γ 1.60');
  await page.getByRole('slider', { name: 'Sharpen' }).fill('0.5');
  await expect(stage.locator('.image-stage__readout')).toContainText('sharpened');
  await expect.poll(async () => (await sampleGrid(page)).reduce((a, b) => a + b, 0)).toBeGreaterThan(plain.reduce((a, b) => a + b, 0)); // gamma above 1 lightens
  const gpu = await sampleGrid(page);

  // The same image and settings drawn on the processor.
  const { stage: cpuStage } = await openPeriapical(page, '?renderer=canvas2d');
  await expect(cpuStage).toHaveAttribute('data-renderer', 'canvas2d');
  await page.getByRole('tab', { name: 'Adjust' }).click();
  await expect(page.getByTestId('renderer-info')).toContainText('Drawn by the processor');
  await page.getByRole('slider', { name: 'Gamma' }).fill('1.6');
  await page.getByRole('slider', { name: 'Sharpen' }).fill('0.5');
  await expect(cpuStage.locator('.image-stage__readout')).toContainText('sharpened');
  await expect.poll(async () => {
    const cpu = await sampleGrid(page);
    const diffs = cpu.map((v, i) => Math.abs(v - gpu[i]!));
    return { far: diffs.filter((d) => d > 1).length, mean: diffs.reduce((a, b) => a + b, 0) / diffs.length < 0.25 };
  }).toEqual({ far: 0, mean: true }); // float32 on the card vs float64 here may round a level differently, never more
});

test('measure: calibrate, length, bone level and a note; drag a point; save versions; reload; merge a crossing save', async ({ page, context }) => {
  test.setTimeout(150_000);
  await staffSignIn(page, LAYLA);
  const { stage, href } = await openPeriapical(page);

  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  const panel = page.getByRole('tabpanel');
  await expect(page.getByRole('tab', { name: /^Measure/ })).toHaveAttribute('aria-selected', 'true');
  // The file has pixel spacing, so lengths start in millimetres (detector spacing, stated as such).
  await expect(panel.getByTestId('measure-scale')).toContainText('Pixel spacing from the file');
  await expect(page.getByTestId('measure-hint')).toHaveText('Length: click the start (1 of 2) · Esc cancels');

  // Calibrate by press-drag-release over 100 px of screen, declared 5 mm long.
  await panel.getByRole('button', { name: 'Calibrate' }).click();
  const box = (await stage.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx - 150, cy + 120);
  await page.mouse.down();
  await page.mouse.move(cx - 50, cy + 120, { steps: 5 });
  await page.mouse.up();
  const dialog = page.getByRole('dialog', { name: 'Calibrate the image' });
  await dialog.getByLabel('True length (mm)').fill('0');
  await dialog.getByRole('button', { name: 'Calibrate' }).click();
  await expect(dialog.getByText('between 0.1 and 300')).toBeVisible();
  await dialog.getByLabel('True length (mm)').fill('5');
  await dialog.getByRole('button', { name: 'Calibrate' }).click();
  await expect(panel.getByTestId('measure-scale')).toContainText('Calibrated on a known length of 5 mm');

  // A length over 200 px of screen is twice the calibration: 10 mm, whatever the zoom.
  await panel.getByRole('button', { name: 'Length' }).click();
  await clickAt(page, stage, -100, -60);
  await expect(page.getByTestId('measure-hint')).toHaveText('Length: click the end (2 of 2) · Esc cancels');
  await clickAt(page, stage, 100, -60);
  const list = panel.getByRole('list', { name: 'Measurements and notes' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('10 mm');
  await expect(page.getByTestId('annotation-layer')).toContainText('10 mm');

  // Bone level: junction, crest 30 px further, apex 100 px from the junction: 30% of the root, coronal third.
  await panel.getByRole('button', { name: 'Bone level' }).click();
  await clickAt(page, stage, 40, -40);
  await expect(page.getByTestId('measure-hint')).toContainText('click the bone crest (2 of 3)');
  await clickAt(page, stage, 40, -10);
  await clickAt(page, stage, 40, 60);
  await expect(list).toContainText('Bone loss 30% of the root length, coronal third');
  await expect(page.getByTestId('annotation-layer')).toContainText('30% bone loss');
  await list.getByLabel('Tooth for this bone level').selectOption('36');
  await expect(list).toContainText('Bone level · tooth 36');

  // Escape abandons a half-drawn shape.
  await panel.getByRole('button', { name: 'Angle' }).click();
  await clickAt(page, stage, -60, 40);
  await stage.focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('measure-hint')).toContainText('(1 of 3)');

  // An arrow note.
  await panel.getByRole('button', { name: 'Arrow note' }).click();
  await clickAt(page, stage, -160, 20);
  await clickAt(page, stage, -110, -20);
  const note = page.getByRole('dialog', { name: 'Add a note' });
  await note.getByLabel('Note').fill('Widened ligament space');
  await note.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByTestId('annotation-layer')).toContainText('Widened ligament space');
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('tab', { name: /^Measure \(3\)/ })).toBeVisible();

  // Drag the end of the length 100 px further: 15 mm.
  const lengthId = await page.locator('[data-item]').first().getAttribute('data-item');
  const end = page.locator(`[data-point="${lengthId}:1"]`);
  const eb = (await end.boundingBox())!;
  await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2);
  await page.mouse.down();
  await page.mouse.move(eb.x + eb.width / 2 + 100, eb.y + eb.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(list).toContainText('15 mm');

  await expect(panel.getByTestId('measure-status')).toHaveText('Changes not saved yet.');
  await panel.getByRole('button', { name: 'Save measurements' }).click();
  await expect(page.getByText('Measurements saved as version 1')).toBeVisible();
  await expect(panel.getByTestId('measure-status')).toContainText('Saved as version 1 by Dr. Layla Ahmed');

  // Rotating moves the marks with the anatomy; the values do not change.
  await stage.focus();
  await page.keyboard.press('r');
  await expect(list).toContainText('15 mm');
  await expect(page.getByTestId('annotation-layer')).toContainText('15 mm');
  await page.keyboard.press('Home');

  // A reload brings the saved set back.
  await page.reload();
  await expect(stage).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
  await page.getByRole('tab', { name: /^Measure \(3\)/ }).click();
  await expect(list).toContainText('15 mm');
  await expect(list).toContainText('“Widened ligament space”');

  // A colleague's window (same doctor, second tab) saves version 2 while this one is still on version 1.
  const other = await context.newPage();
  await other.goto(href);
  await expect(other.getByTestId('image-stage')).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
  await other.getByRole('tab', { name: /^Measure/ }).click();
  await other.getByRole('tabpanel').getByRole('list', { name: 'Measurements and notes' }).getByRole('button', { name: /^Remove arrow note/ }).click();
  await other.getByRole('tabpanel').getByRole('button', { name: 'Save as version 2' }).click();
  await expect(other.getByText('Measurements saved as version 2')).toBeVisible();
  await other.close();

  // This window adds a note and saves from version 1: refused, merged onto version 2, then saved as 3.
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  await panel.getByRole('button', { name: 'Note', exact: true }).click();
  await clickAt(page, stage, 120, 80);
  await page.getByRole('dialog', { name: 'Add a note' }).getByLabel('Note').fill('Review in 6 months');
  await page.getByRole('dialog', { name: 'Add a note' }).getByRole('button', { name: 'Add note' }).click();
  await panel.getByRole('button', { name: 'Save as version 2' }).click();
  await expect(panel.getByText('Dr. Layla Ahmed saved version 2 while you were working')).toBeVisible();
  await expect(list).not.toContainText('Widened ligament space'); // the colleague's removal stands
  await expect(list).toContainText('Review in 6 months'); // this window's addition is kept
  await panel.getByRole('button', { name: 'Save as version 3' }).click();
  await expect(panel.getByTestId('measure-status')).toContainText('Saved as version 3');

  // Earlier versions open read-only.
  await panel.getByText('Earlier versions (2)').click();
  await panel.getByRole('button', { name: 'View version 1' }).click();
  await expect(panel.getByText('Version 1, read-only')).toBeVisible();
  await expect(list).toContainText('Widened ligament space');
  await expect(panel.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Back to the newest' }).click();
  await expect(list).toContainText('Review in 6 months');

  // The record's timeline lists each save and links back to the image.
  await page.goto(`/doctor/patients/${new URL(page.url()).pathname.split('/')[3]}`);
  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  await expect(timeline.getByText('Measurements saved: Periapical X-ray').first()).toBeVisible();
  await expect(timeline.getByText(/Version 3 · 1 bone level, 1 length, 1 note, calibrated/)).toBeVisible();
  await expect(timeline.getByRole('link', { name: 'Open measurements' }).first()).toBeVisible();
});

test('the measure tools fit a phone', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await staffSignIn(page, LAYLA);
  await openPeriapical(page);
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Measurement tool' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
