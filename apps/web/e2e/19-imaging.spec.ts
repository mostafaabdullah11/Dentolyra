import { expect, test, type Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { SYNTAX } from '../src/features/imaging/dicom';
import { dicomFile, header, pixels16 } from '../src/test/dicomFixture';
import { LAYLA, expectNoHorizontalOverflow, patientWithDoctorToday, staffSignIn } from './helpers';

/**
 * E2E 19 — Phase 4a imaging centre: the seeded (synthetic) radiographs are in Maya's record and timeline; one opens
 * in the viewer, which really draws it (pixels read back from the canvas change with contrast and the negative),
 * zooms, rotates and moves between images; photos and DICOM files are added to a new patient (location data removed,
 * a different patient in the file needs a reason, duplicates refused), corrected and removed with a reason; the
 * viewer fits a phone.
 */

function crc32(bytes: Uint8Array) {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** A real 64 × 48 RGB PNG with random pixels (unique each run) and a text chunk the server must strip. */
function png() {
  const w = 64;
  const h = 48;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw.set([180 + ((x * 3) % 60), 90 + (Math.random() * 40) | 0, 80 + y], o);
    }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from('Comment\0Phone camera, location 30.04N 31.23E', 'latin1')),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A small 12-bit DICOM radiograph naming someone else (synthetic). */
function dicomOfSomeoneElse() {
  const cols = 64;
  const rows = 48;
  const values = Array.from({ length: rows * cols }, (_, i) => ((i % cols) * 60 + Math.floor(i / cols) * 10 + ((Math.random() * 30) | 0)) & 0xfff);
  return Buffer.from(
    dicomFile(SYNTAX.explicitLE, (w) => {
      header(w, { rows, cols, name: 'Ibrahim^Omar', birth: '19900101' });
      pixels16(w, values);
    }),
  );
}

async function openMayaImages(page: Page) {
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Maya Hassan' })).toBeVisible();
}

/** The mean grey level of the canvas centre (16 × 16 pixels), read back from what was drawn. */
const centreLevel = (page: Page) =>
  page.getByTestId('image-stage').locator('canvas').evaluate((c: HTMLCanvasElement) => {
    // Copied through a 2D canvas so it works for either renderer (a WebGL2 canvas has no 2D context).
    const copy = document.createElement('canvas');
    copy.width = 16;
    copy.height = 16;
    const ctx = copy.getContext('2d')!;
    ctx.drawImage(c, Math.floor(c.width / 2) - 8, Math.floor(c.height / 2) - 8, 16, 16, 0, 0, 16, 16);
    const d = ctx.getImageData(0, 0, 16, 16).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i]!;
    return s / (d.length / 4);
  });

async function waitDrawn(page: Page) {
  const stage = page.getByTestId('image-stage');
  await expect(stage).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
  await expect(stage).toHaveAttribute('data-render-ms', /\d+/);
  return stage;
}

test('seeded radiographs: listed and in the timeline; the viewer draws, adjusts contrast, inverts, zooms, rotates and moves on', async ({ page }) => {
  test.setTimeout(120_000);
  await staffSignIn(page, LAYLA);
  await openMayaImages(page);

  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  await expect(timeline.getByText('Image added: Bitewing X-ray').first()).toBeVisible();

  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  await expect(page).toHaveURL(/view=images/);
  const library = page.getByTestId('image-library');
  await expect(library.getByText(/^5 images/)).toBeVisible();
  await expect(library.getByRole('listitem')).toHaveCount(5);
  // Previews come from the server (made from the files, not the browser's copy).
  const thumbs = library.locator('.image-tile__preview img');
  await expect(thumbs).toHaveCount(5);
  await expect.poll(() => thumbs.evaluateAll((imgs) => (imgs as HTMLImageElement[]).every((i) => i.complete && i.naturalWidth > 100))).toBe(true);

  await library.getByRole('link', { name: /^Open Bitewing X-ray, teeth 14–17 · 44–47/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: /Bitewing X-ray · teeth 14–17 · 44–47/ })).toBeVisible();
  await expect(page.getByText('Maya Hassan').first()).toBeVisible(); // the right patient stays on screen
  const stage = await waitDrawn(page);
  const decodeMs = Number(await stage.getAttribute('data-decode-ms'));
  const renderMs = Number(await stage.getAttribute('data-render-ms'));
  expect(decodeMs).toBeGreaterThanOrEqual(0);
  expect(decodeMs).toBeLessThan(3000);
  expect(renderMs).toBeLessThan(500);
  await expect(page.getByTestId('image-perf')).toHaveText(/1025 × 775 px|775 × 1025 px/);
  const info = page.getByRole('complementary', { name: 'About this image' });
  await expect(info.getByText('Matches this patient')).toBeVisible();
  await expect(info.getByText(/Pixel spacing 0.04 × 0.04 mm/)).toBeVisible();
  await expect(stage.getByLabel(/^Scale: the bar is/)).toBeVisible();

  // Contrast by dragging: the readout and the drawn pixels change.
  const readout = stage.locator('.image-stage__readout');
  const before = await readout.textContent();
  const level0 = await centreLevel(page);
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2 + 80, { steps: 6 });
  await page.mouse.up();
  await expect(readout).not.toHaveText(before!);
  await expect.poll(() => centreLevel(page)).not.toBeCloseTo(level0, 0);

  // Negative: the centre becomes its opposite.
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect.poll(() => centreLevel(page)).toBeCloseTo(level0, 0);
  await page.getByRole('button', { name: 'Negative' }).click();
  await expect(readout).toContainText('negative');
  await expect.poll(async () => Math.abs((await centreLevel(page)) + level0 - 255)).toBeLessThan(2);

  // Zoom (wheel and keys), rotate, fit.
  const zoom = page.locator('.image-toolbar__zoom');
  const fit = await zoom.textContent();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -400);
  await expect(zoom).not.toHaveText(fit!);
  await stage.focus();
  await page.keyboard.press('r');
  await expect(stage.locator('canvas')).toHaveAttribute('style', /rotate\(90deg\)/);
  await page.keyboard.press('0');
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(zoom).toHaveText(fit!);

  // Contrast presets.
  await page.getByLabel('Contrast preset').selectOption('full');
  await expect(readout).toHaveText(/^W \d+ · C \d+$/);

  // Page Down: the next image of the patient (filmstrip order).
  const strip = page.getByRole('navigation', { name: 'Other images of this patient' });
  await expect(strip.getByRole('link')).toHaveCount(5);
  await stage.focus();
  await page.keyboard.press('PageDown');
  await expect(page.getByRole('heading', { level: 1, name: /Periapical X-ray/ })).toBeVisible();
  await waitDrawn(page);
});

test('add a photo and a DICOM naming someone else to a new patient; duplicates refused; correct; remove with a reason', async ({ page }) => {
  test.setTimeout(120_000);
  // Booked with Dr. Layla today: doctors open only the records of patients in their care.
  const patient = await patientWithDoctorToday(`Imaging Test ${Date.now().toString(36)}`, 'Dr. Layla Ahmed', undefined, '1994-03-02');
  await staffSignIn(page, LAYLA);
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: new RegExp(`Open record for ${patient.fullName}`) }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  const library = page.getByTestId('image-library');
  await expect(library.getByText('No X-rays or photos yet')).toBeVisible();

  const photo = png();
  await library.getByRole('button', { name: 'Add images' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add X-rays, photos or documents' });
  await dialog.locator('input[type="file"]').setInputFiles([
    { name: 'IMG_2041.png', mimeType: 'image/png', buffer: photo },
    { name: 'pa_46', mimeType: 'application/octet-stream', buffer: dicomOfSomeoneElse() }, // no extension: recognised by content
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') },
  ]);
  const rows = dialog.getByRole('list', { name: 'Files to add' }).getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2).getByRole('alert')).toContainText('Choose a JPEG, PNG, WebP, PDF or DICOM file.');
  await rows.nth(2).getByRole('button', { name: 'Remove notes.txt from the list' }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByLabel(/^What it is/)).toHaveValue('intraoral-photo');
  await expect(rows.nth(1).getByLabel(/^What it is/)).toHaveValue('periapical');
  await expect(rows.nth(1).getByRole('alert')).toContainText('Different patient in the file: Omar Ibrahim, born Jan 1, 1990');

  await dialog.getByRole('button', { name: 'Add 2 files' }).click();
  await expect(rows.nth(1).getByText(/Explain why this file belongs to this patient/)).toBeVisible();
  await rows.nth(1).getByLabel('Teeth (FDI)').fill('46');
  await rows.nth(1).getByLabel('Why does it belong to this patient?').fill('Name entered wrongly on the X-ray unit');
  await dialog.getByRole('button', { name: 'Add 2 files' }).click();
  await expect(page.getByText('2 images added')).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Done' }).click();

  await expect(library.getByText(/^2 images/)).toBeVisible();
  const photoTile = library.getByRole('listitem').filter({ hasText: 'Intra-oral photo' });
  await expect(photoTile.getByText('Location removed')).toBeVisible();
  const xrayTile = library.getByRole('listitem').filter({ hasText: 'Periapical X-ray' });
  await expect(xrayTile.getByText('Name in file differed · confirmed')).toBeVisible();

  // The same photo again is refused, with the reason.
  await library.getByRole('button', { name: 'Add images' }).click();
  await dialog.locator('input[type="file"]').setInputFiles([{ name: 'copy.png', mimeType: 'image/png', buffer: photo }]);
  await dialog.getByRole('button', { name: 'Add file' }).click();
  await expect(dialog.getByText(/This file is already in the record \(Intra-oral photo, taken/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // The DICOM opens in the viewer and is drawn; the confirmed reason is shown.
  await xrayTile.getByRole('link', { name: /^Open Periapical X-ray/ }).click();
  await waitDrawn(page);
  const info = page.getByRole('complementary', { name: 'About this image' });
  await expect(info.getByText('Reason given: Name entered wrongly on the X-ray unit')).toBeVisible();
  await page.getByRole('link', { name: 'Patient record' }).click();

  // Correct how the photo is filed: the history keeps the change.
  await photoTile.getByRole('button', { name: /^Correct how Intra-oral photo/ }).click();
  const correct = page.getByRole('dialog', { name: 'Correct how this image is filed' });
  await correct.getByLabel('Teeth (FDI)').fill('11 21');
  await correct.getByRole('button', { name: 'Save correction' }).click();
  await expect(page.getByText('Image details corrected')).toBeVisible();
  await expect(photoTile.getByText('11 · 21')).toBeVisible();

  // Remove with a reason (too short first).
  await photoTile.getByRole('button', { name: /^Remove Intra-oral photo/ }).click();
  const remove = page.getByRole('dialog', { name: 'Remove this image?' });
  await remove.getByLabel(/^Reason/).fill('oops');
  await remove.getByRole('button', { name: 'Remove image' }).click();
  await expect(remove.getByText('Give a reason of at least 5 characters.')).toBeVisible();
  await remove.getByLabel(/^Reason/).fill('Photo of the wrong patient');
  await remove.getByRole('button', { name: 'Remove image' }).click();
  await expect(library.getByText('1 image · 1 removed (kept in the audit trail)')).toBeVisible();
});

test('the viewer fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await staffSignIn(page, LAYLA);
  await openMayaImages(page);
  await page.goto(`${page.url().split('?')[0]}?view=images`);
  await page.getByTestId('image-library').getByRole('link', { name: /^Open Periapical X-ray/ }).first().click();
  await waitDrawn(page);
  await expectNoHorizontalOverflow(page);
  const stage = (await page.getByTestId('image-stage').boundingBox())!;
  expect(stage.width).toBeGreaterThan(300);
  expect(stage.height).toBeGreaterThan(300);
});
