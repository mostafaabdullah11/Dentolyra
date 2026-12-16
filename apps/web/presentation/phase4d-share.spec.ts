import { expect, test, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, LAYLA, patientSignIn, staffSignIn } from '../e2e/helpers';

/**
 * Phase 4d evidence from the real system: the dentist shares the seeded right-bitewing pair and a periapical with its
 * measurements, each with a note checked against the plain-language word list; Maya sees them in her portal (desktop
 * and phone), opens them, and the dentist sees the opening and withdraws one. Measured: the portal list and the
 * viewer (both films downloaded, decoded and drawn) from page load, and the share and portal list API calls.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase4d-share.spec.ts
 * Output: docs/screenshots/phase-4d/*.png and docs/perf/phase4d-share.json
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-4d');
const PERF = path.resolve(here, '../../../docs/perf/phase4d-share.json');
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

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const p = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  const r = (v: number) => Math.round(v * 100) / 100;
  return { n: s.length, median: r(p(0.5)), p95: r(p(0.95)), max: r(s[s.length - 1]!) };
};

async function openMayaImages(page: Page) {
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  await expect(page.getByTestId('image-library')).toBeVisible();
}

async function openImage(page: Page, name: RegExp) {
  await openMayaImages(page);
  await page.getByTestId('image-library').getByRole('link', { name }).first().click();
  await expect(page.getByTestId('image-stage')).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
}

test('Phase 4d evidence: sharing images with the patient', async ({ page, browser, request }) => {
  const perf: Record<string, unknown> = { capturedAt: new Date().toISOString(), browser: 'Microsoft Edge (Playwright), 1440 × 900 at 1.5×' };
  await staffSignIn(page, LAYLA);

  // 1. The later right bitewing: the Share action and the empty "Shared with the patient" section.
  await openImage(page, /^Open Bitewing X-ray, teeth 14–17 · 44–47/);
  await expect(page.getByRole('region', { name: 'Shared with the patient' }).getByText(/^Not shared\./)).toBeVisible();
  await shot(page, 'viewer-share-action');

  // 2. Comparison page → share the pair; the note first uses clinical words, the word list offers everyday ones.
  await page.getByRole('link', { name: /^Compare with the bitewing x-ray of / }).click();
  for (const id of ['compare-pane-before', 'compare-pane-after']) await expect(page.getByTestId(id)).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Share this comparison with the patient' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share with the patient' });
  const note = dialog.getByLabel(/Note for the patient/);
  await note.fill('Crestal bone stable since the earlier BW. No new caries on the distal of 16; the restoration margins are sealed.');
  await expect(dialog.getByTestId('wording-check')).toBeVisible();
  await shot(page, 'share-dialog-wording-check');
  for (const word of ['caries', 'restoration']) await dialog.getByTestId('wording-check').getByRole('button', { name: new RegExp(`instead of “${word}”`) }).click();
  await note.fill('The bone between your back teeth is at the same level as last time, and there is no new decay. Your fillings are sealed well. Move the divider to compare the two X-rays.');
  await expect(dialog.getByTestId('wording-check')).toHaveCount(0);
  await shot(page, 'share-dialog-ready', dialog);
  const shareTimes: number[] = [];
  const t0 = Date.now();
  await dialog.getByRole('button', { name: 'Share' }).click();
  await expect(page.getByText('Shared with the patient. It is in their portal now.')).toBeVisible();
  shareTimes.push(Date.now() - t0);

  // 3. A periapical with measurements saved first (through the API, as the measure tools would), then shared with them.
  await openImage(page, /^Open Periapical X-ray, teeth 35–37/);
  const imageId = page.url().split('/images/')[1]!.split(/[?#]/)[0]!;
  const saved = await page.request.post(`${API}/api/doctor/images/${imageId}/annotations`, {
    headers: H,
    data: {
      baseVersion: 0,
      content: {
        items: [
          { id: 'len1', type: 'length', points: [[318, 214], [330, 512]] },
          { id: 'bone1', type: 'boneLevel', tooth: 36, points: [[520, 240], [524, 300], [540, 560]] },
        ],
      },
    },
  });
  expect(saved.status()).toBe(201);
  await openImage(page, /^Open Periapical X-ray, teeth 35–37/);
  await page.getByRole('button', { name: 'Share with the patient' }).click();
  await dialog.getByLabel(/Note for the patient/).fill('This X-ray shows your lower left first molar. The root canal filling reaches the tip of the root, and the bone around it is healthy. The lines show the measurements I took.');
  await dialog.getByLabel(/Include the saved measurements/).check();
  await shot(page, 'share-with-measurements', dialog);
  const t1 = Date.now();
  await dialog.getByRole('button', { name: 'Share' }).click();
  await expect(page.getByRole('region', { name: 'Shared with the patient' }).getByText('In the portal · not opened yet')).toBeVisible();
  shareTimes.push(Date.now() - t1);
  await shot(page, 'viewer-shared-state', page.getByRole('complementary', { name: 'About this image' }));
  await page.getByRole('link', { name: 'Patient record' }).click();
  await expect(page.getByTestId('image-library').getByText('Shared with patient')).toHaveCount(3);
  await shot(page, 'library-shared-badges', page.getByTestId('image-library'));

  // 4. Maya's portal, on her own device.
  const mayaContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  const maya = await mayaContext.newPage();
  await patientSignIn(maya, request, 'maya@example.test');
  await maya.getByRole('link', { name: 'My images' }).click();
  await expect(maya.getByRole('list', { name: /^Images shared with/ }).getByRole('listitem')).toHaveCount(2);
  for (const img of await maya.locator('.portal-images img').all()) await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await shot(maya, 'portal-my-images');

  const listTimes: number[] = [];
  for (let i = 0; i < 5; i++) {
    const s = Date.now();
    await maya.goto('/patient/images');
    await expect(maya.getByRole('list', { name: /^Images shared with/ }).getByRole('listitem')).toHaveCount(2);
    listTimes.push(Date.now() - s);
  }
  perf.portalList = { what: 'page load to the list of shared images shown (wall clock)', ms: stats(listTimes) };

  const card = (name: string) => maya.getByRole('list', { name: /^Images shared with/ }).getByRole('listitem').filter({ has: maya.getByRole('heading', { name }) });
  await card('Bite X-ray').getByRole('link', { name: 'View before and now' }).click();
  const viewerUrl = maya.url();
  const stage = maya.getByTestId('portal-stage');
  await expect(stage).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
  await shot(maya, 'portal-before-and-now');
  const opens: number[] = [];
  for (let i = 0; i < 5; i++) {
    const s = Date.now();
    await maya.goto(viewerUrl);
    await expect(maya.getByTestId('portal-stage')).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
    opens.push(Date.now() - s);
  }
  perf.portalViewerPair = { what: 'page load to both 1025 × 775 films downloaded, decoded and drawn (wall clock)', ms: stats(opens) };
  const box = (await stage.boundingBox())!;
  const handle = (await stage.getByRole('slider', { name: 'Divider between before and now' }).boundingBox())!;
  await maya.mouse.move(handle.x + handle.width / 2, box.y + box.height / 2);
  await maya.mouse.down();
  await maya.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 6 });
  await maya.mouse.up();
  await maya.getByRole('slider', { name: 'Brightness' }).fill('15');
  await shot(maya, 'portal-divider-moved');
  await maya.getByRole('button', { name: 'Side by side' }).click();
  await expect(maya.getByTestId('portal-stage-before')).toBeVisible();
  await shot(maya, 'portal-side-by-side');

  await maya.goto('/patient/images');
  await card('Close-up X-ray').getByRole('link', { name: 'View image' }).click();
  await expect(maya.getByTestId('portal-stage')).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
  await expect(maya.getByTestId('annotation-layer')).toBeVisible();
  await shot(maya, 'portal-measurements');

  // 5. The same portal on a phone (the session carried over).
  const phoneContext = await browser.newContext({ storageState: await mayaContext.storageState(), viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const phone = await phoneContext.newPage();
  await phone.goto('/patient/images');
  await expect(phone.getByRole('list', { name: /^Images shared with/ }).getByRole('listitem')).toHaveCount(2);
  await shot(phone, 'phone-my-images');
  await phone.goto(viewerUrl);
  await expect(phone.getByTestId('portal-stage')).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
  await shot(phone, 'phone-before-and-now');
  await phone.getByRole('complementary', { name: 'About this image' }).scrollIntoViewIfNeeded();
  await shot(phone, 'phone-note-and-questions', phone.getByRole('complementary', { name: 'About this image' }));
  await phoneContext.close();

  // 6. API timings: the portal list (Maya) and a share plus its withdrawal (dentist).
  const api: number[] = [];
  for (let i = 0; i < 10; i++) {
    const s = performance.now();
    const res = await maya.request.get(`${API}/api/portal/images?patientId=${await maya.evaluate(() => new URL(location.href).searchParams.get('patient'))}`, { headers: H });
    expect(res.ok()).toBe(true);
    api.push(performance.now() - s);
  }
  perf.portalListApi = { what: 'GET /api/portal/images (2 shares, audited), from the test runner', ms: stats(api) };
  perf.shareFromDialog = { what: 'click Share to the confirmation shown (wall clock)', ms: stats(shareTimes) };
  await mayaContext.close();

  // 7. The dentist sees the opening, withdraws the pair with a reason; the timeline keeps all of it.
  await openImage(page, /^Open Bitewing X-ray, teeth 14–17 · 44–47/);
  const section = page.getByRole('region', { name: 'Shared with the patient' });
  await expect(section.getByText(/^Opened /)).toBeVisible();
  await section.getByRole('button', { name: /^Withdraw the share of/ }).click();
  const withdraw = page.getByRole('dialog', { name: 'Withdraw from the portal' });
  await withdraw.getByLabel('Reason').fill('A new bitewing will be taken at the next visit');
  await shot(page, 'withdraw-dialog');
  await withdraw.getByRole('button', { name: 'Withdraw' }).click();
  await expect(section.getByText('Withdrawn', { exact: true })).toBeVisible();
  await shot(page, 'viewer-withdrawn', page.getByRole('complementary', { name: 'About this image' }));
  await page.getByRole('link', { name: 'Patient record' }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Timeline' }).click();
  await expect(page.getByText('Share withdrawn: Bitewing X-ray')).toBeVisible();
  await shot(page, 'timeline-share-events');

  fs.mkdirSync(path.dirname(PERF), { recursive: true });
  fs.writeFileSync(PERF, JSON.stringify(perf, null, 2) + '\n');
});
