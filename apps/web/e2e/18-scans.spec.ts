import { expect, test, type Locator, type Page } from '@playwright/test';
import { LAYLA, expectNoHorizontalOverflow, patientWithDoctorToday, staffSignIn } from './helpers';

/**
 * E2E 18 — Phase 3e 3D scans: the seeded (synthetic) scans are in the record and its timeline; one opens in the
 * viewer, is measured and cut; two visits are lined up and compared as a change map; an STL is uploaded (bad files
 * are refused with a clear message), opened and removed with a reason; the layout fits a phone; no WebGL ⇒ download.
 */

/** A binary STL of a wavy surface (`nx` × `ny` grid, 30 × 20 mm), like a small piece of a scan. */
function stl(nx = 60, ny = 40) {
  const z = (x: number, y: number) => 2 * Math.sin(x / 4) + 1.5 * Math.cos(y / 3);
  const tris: number[][] = [];
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const p = (a: number, b: number) => [(a / (nx - 1)) * 30, (b / (ny - 1)) * 20, z((a / (nx - 1)) * 30, (b / (ny - 1)) * 20)];
      tris.push([...p(i, j), ...p(i + 1, j), ...p(i, j + 1)], [...p(i + 1, j), ...p(i + 1, j + 1), ...p(i, j + 1)]);
    }
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, k) => t.forEach((v, c) => buf.writeFloatLE(v, 84 + k * 50 + 12 + c * 4)));
  return { buf, triangles: tris.length };
}

async function openMayaScans(page: Page) {
  await page.goto('/doctor/patients'); // direct: on phones the navigation sits in a drawer
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Maya Hassan' })).toBeVisible();
}

async function waitReady(page: Page) {
  const viewer = page.getByTestId('scan-viewer');
  await expect(viewer).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
  const stage = page.getByTestId('scan-stage');
  await expect(stage).toHaveAttribute('data-ready', 'true');
  return { viewer, stage };
}

/** Clicks points of the canvas (fractions of its size) until `done` holds; the first hits on the surface count. */
async function clickSurface(page: Page, stage: Locator, points: [number, number][], done: () => Promise<boolean>) {
  const box = (await stage.boundingBox())!;
  for (const [fx, fy] of points) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    if (await done()) return true;
  }
  return false;
}

test('seeded scans: open in 3D, measure, cut with a profile, compare two visits as a change map', async ({ page }) => {
  test.setTimeout(150_000);
  await staffSignIn(page, LAYLA);
  await openMayaScans(page);

  // The timeline shows the scans among the record's events, with a link to each.
  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  await expect(timeline.getByText('3D scan added: lower jaw').first()).toBeVisible();
  await expect(timeline.getByRole('link', { name: 'Open 3D scan' }).first()).toBeVisible();

  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: '3D scans' }).click();
  await expect(page).toHaveURL(/view=scans/);
  const library = page.getByTestId('scan-library');
  await expect(library.getByText('3 scans')).toBeVisible();
  const cards = library.getByRole('listitem');
  await expect(cards).toHaveCount(3);
  // Newest first: the lower jaw at the visit with swollen gums, comparable with the earlier lower scan.
  const newest = cards.first();
  await expect(newest.getByText('Lower jaw')).toBeVisible();
  await expect(newest.getByText(/Gums looked swollen/)).toBeVisible();
  await expect(newest.getByRole('link', { name: /Compare with/ })).toBeVisible();

  // ---- Viewer ----
  await newest.getByRole('link', { name: /Open the lower jaw scan .* in 3D/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /3D scan · lower jaw/ })).toBeVisible();
  await expect(page.getByText('Maya Hassan')).toBeVisible(); // the right patient is always on screen
  const { viewer, stage } = await waitReady(page);
  expect(Number(await stage.getAttribute('data-triangles'))).toBeGreaterThan(20_000);
  expect(Number(await viewer.getAttribute('data-parse-ms'))).toBeGreaterThan(0);
  expect(Number(await stage.getAttribute('data-first-frame-ms'))).toBeGreaterThan(0);

  // Views and keyboard turning re-render the scene.
  const renders = async () => Number(await stage.getAttribute('data-renders'));
  const r0 = await renders();
  await page.getByRole('group', { name: 'Viewpoint' }).getByRole('button', { name: 'Biting surfaces' }).click();
  await stage.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('+');
  expect(await renders()).toBeGreaterThan(r0 + 2);
  await page.getByRole('group', { name: 'Surface look' }).getByRole('button', { name: 'Stone' }).click();
  await page.getByRole('group', { name: 'Surface look' }).getByRole('button', { name: 'Scan colour' }).click();

  // ---- Measure: two clicks on the front teeth give a distance in millimetres. ----
  await page.getByRole('group', { name: 'Viewpoint' }).getByRole('button', { name: 'Front' }).click();
  await page.getByRole('group', { name: 'Click action' }).getByRole('button', { name: 'Measure distance' }).click();
  const measures = page.getByRole('list', { name: 'Measurements' });
  const count = async () => ((await measures.count()) ? await measures.getByRole('listitem').count() : 0);
  const near: [number, number][] = [
    [0.5, 0.5], [0.5, 0.45], [0.5, 0.55], [0.47, 0.5], [0.53, 0.5],
  ];
  expect(await clickSurface(page, stage, near, async () => (await count()) === 1)).toBe(true);
  const side: [number, number][] = [
    [0.62, 0.5], [0.62, 0.45], [0.62, 0.55], [0.66, 0.5], [0.58, 0.5],
  ];
  expect(await clickSurface(page, stage, side, async () => !(await measures.getByText('click the second point').count()))).toBe(true);
  const text = (await measures.getByRole('listitem').first().textContent()) ?? '';
  const mm = Number(/([\d.]+) mm/.exec(text)?.[1]);
  expect(mm).toBeGreaterThan(1);
  expect(mm).toBeLessThan(40);
  expect(Number(await stage.getAttribute('data-raycast-ms'))).toBeGreaterThan(0);
  await page.getByRole('group', { name: 'Click action' }).getByRole('button', { name: 'Turn only' }).click();

  // ---- Cut: the plane clips the scan, the outline is drawn, the profile appears in millimetres. ----
  await page.getByRole('checkbox', { name: 'Show a cut and its profile' }).check();
  await expect(stage).toHaveAttribute('data-cut', 'on');
  const profile = page.getByTestId('scan-profile');
  await expect(profile.getByRole('img', { name: /Profile of the cut/ })).toBeVisible();
  expect(((await profile.locator('path').first().getAttribute('d')) ?? '').length).toBeGreaterThan(100);
  await page.getByRole('group', { name: 'Cut direction' }).getByRole('button', { name: 'Front to back' }).click();
  await page.getByRole('slider', { name: 'Position' }).fill('350');
  await expect(profile).toContainText('Profile: front-to-back cut');
  await expect(viewer).toHaveAttribute('data-section-ms', /\d+/);

  // ---- Compare with the earlier lower scan: lined up, then the change map. ----
  // The first choice is the other scan of the same jaw.
  await page.getByLabel('Compare with').selectOption({ index: 1 });
  await expect(page.getByLabel('Compare with').locator('option:checked')).toHaveText(/^Lower jaw · /);
  await expect(viewer).toHaveAttribute('data-compare', 'ready', { timeout: 30_000 });
  await expect(page.getByTestId('alignment')).toContainText('Lined up automatically');
  const change = page.getByTestId('change-summary');
  await expect(change).toContainText('lies more than 0.2 mm further out');
  // The two synthetic scans share one frame; only the gum margin differs, so they line up closely.
  expect(Number(await viewer.getAttribute('data-align-rms'))).toBeLessThan(0.2);
  expect(Number(await viewer.getAttribute('data-align-overlap'))).toBeGreaterThan(0.9);
  const outward = Number(/(\d+)% lies more than 0.2 mm further out/.exec((await change.textContent()) ?? '')?.[1]);
  expect(outward).toBeGreaterThan(0); // the swollen gum lies outside the earlier surface
  await expect(page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Change map' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('A visual comparison of two scans, not a diagnosis.', { exact: false })).toBeVisible();
  // Both outlines in the profile, one per visit.
  await expect(profile.locator('path')).toHaveCount(2);

  // Reading the change at a point (without the cut, so the whole arch can be clicked).
  await page.getByRole('checkbox', { name: 'Show a cut and its profile' }).uncheck();
  await page.getByRole('group', { name: 'Viewpoint' }).getByRole('button', { name: 'Front' }).click();
  const probe = page.locator('.scan-panel__probe');
  expect(await clickSurface(page, stage, [...near, ...side], async () => (await probe.count()) > 0)).toBe(true);
  await expect(probe).toContainText(/mm|No matching surface/);

  // Back to the record lands on the scans tab.
  await page.getByRole('link', { name: 'Patient record' }).click();
  await expect(page).toHaveURL(/view=scans/);
  await expect(page.getByTestId('scan-library')).toBeVisible();
});

test('upload an STL (bad files refused), open it, remove it with a reason', async ({ page }) => {
  test.setTimeout(120_000);
  const patient = await patientWithDoctorToday(`Scan Upload ${Date.now().toString().slice(-5)}`);
  await staffSignIn(page, LAYLA);
  await page.goto('/doctor');
  await page.getByRole('link', { name: 'Patients' }).click();
  await page.getByRole('link', { name: new RegExp(`Open record for ${patient.fullName}`) }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: '3D scans' }).click();
  const library = page.getByTestId('scan-library');
  await expect(library.getByText('No 3D scans yet')).toBeVisible();

  await library.getByRole('button', { name: 'Add scan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a 3D scan' });
  const input = dialog.locator('input[type=file]');
  // Wrong type: refused before uploading.
  await input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(dialog.getByRole('alert')).toHaveText('Choose an STL, PLY or OBJ file.');
  // Right extension, wrong content: the server reads the file and refuses it.
  await input.setInputFiles({ name: 'lower-broken.stl', mimeType: 'model/stl', buffer: Buffer.from('this is not a mesh at all, just some words in a file') });
  await expect(dialog.getByLabel('What it shows')).toHaveValue('lower'); // guessed from the file name
  await dialog.getByRole('button', { name: 'Add scan' }).click();
  await expect(dialog.getByText('The scan was not added')).toBeVisible();
  await expect(dialog).toContainText(/not a valid STL|three vertices|no triangles/);

  const { buf, triangles } = stl();
  await input.setInputFiles({ name: 'lower-arch.stl', mimeType: 'model/stl', buffer: buf });
  await dialog.getByLabel('Note (optional)').fill('Before the scaling appointment');
  await dialog.getByRole('button', { name: 'Add scan' }).click();
  await expect(page.getByText('Lower jaw scan added')).toBeVisible();
  await expect(dialog).toBeHidden();
  const card = library.getByRole('listitem').first();
  await expect(card).toContainText(`STL · ${triangles.toLocaleString('en-US')} triangles`);
  await expect(card).toContainText('Before the scaling appointment');
  await expect(card).toContainText('30 × 20');

  // Open it: the viewer shows the same triangle count.
  await card.getByRole('link', { name: /in 3D/ }).click();
  const { stage } = await waitReady(page);
  expect(Number(await stage.getAttribute('data-triangles'))).toBe(triangles);
  await expect(page.getByText('Add another scan of this patient to compare visits.')).toBeVisible();
  await page.getByRole('link', { name: 'Patient record' }).click();

  // Remove with a reason (too short first).
  await page.getByTestId('scan-library').getByRole('button', { name: /Remove the lower jaw scan/ }).click();
  const remove = page.getByRole('dialog', { name: 'Remove this scan?' });
  await remove.getByLabel('Reason').fill('oops');
  await remove.getByRole('button', { name: 'Remove scan' }).click();
  await expect(remove.getByText('Give a reason of at least 5 characters.')).toBeVisible();
  await remove.getByLabel('Reason').fill('Uploaded to the wrong patient');
  await remove.getByRole('button', { name: 'Remove scan' }).click();
  await expect(page.getByText('Scan removed from the record')).toBeVisible();
  await expect(page.getByTestId('scan-library').getByText(/1 removed \(kept in the audit trail\)/)).toBeVisible();
  await expect(page.getByTestId('scan-library').getByText('No 3D scans yet')).toBeVisible();

  // The timeline keeps both events, with the reason.
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Timeline' }).click();
  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  await expect(timeline.getByText('3D scan removed: lower jaw')).toBeVisible();
  await expect(timeline.getByText('Reason: Uploaded to the wrong patient')).toBeVisible();
  await expect(timeline.getByRole('link', { name: 'Open 3D scan' })).toHaveCount(0);
});

test('scan viewer fits a phone; without WebGL the file can still be downloaded', async ({ browser }) => {
  test.setTimeout(120_000);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  const page = await phone.newPage();
  await staffSignIn(page, LAYLA);
  await openMayaScans(page);
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: '3D scans' }).click();
  await expectNoHorizontalOverflow(page);
  await page.getByTestId('scan-library').getByRole('link', { name: /in 3D/ }).first().click();
  const { stage } = await waitReady(page);
  const box = (await stage.boundingBox())!;
  expect(box.width).toBeGreaterThan(340);
  expect(box.height).toBeGreaterThan(300);
  await expectNoHorizontalOverflow(page);
  await phone.close();

  const noGl = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page2 = await noGl.newPage();
  await page2.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error test override
    HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
      return type.startsWith('webgl') ? null : original.call(this, type as '2d', ...(rest as []));
    };
  });
  await staffSignIn(page2, LAYLA);
  await openMayaScans(page2);
  await page2.getByRole('group', { name: 'Record view' }).getByRole('button', { name: '3D scans' }).click();
  await page2.getByTestId('scan-library').getByRole('link', { name: /in 3D/ }).first().click();
  await expect(page2.getByText('3D is not available on this device')).toBeVisible();
  const download = page2.getByRole('link', { name: 'download the file' });
  await expect(download).toHaveAttribute('href', /\/api\/doctor\/scans\/.+\/file\?download=1/);
  await noGl.close();
});
