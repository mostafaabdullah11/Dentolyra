import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalOverflow, LAYLA, patientSignIn, staffSignIn } from './helpers';

/**
 * Phase 4d: a dentist shares a before-and-after pair of Maya's synthetic bitewings with a note; Maya sees only that
 * share in her portal, opens it (the dentist then sees it was opened), and it disappears when the dentist withdraws it.
 */
const MAYA = 'maya@example.test';
const NOTE = 'Your bone level between the back teeth is stable since last year. No new decay is visible.';

async function openLaterBitewing(page: Page) {
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Images' }).click();
  await page.getByTestId('image-library').getByRole('link', { name: /^Open Bitewing X-ray, teeth 14–17 · 44–47/ }).first().click();
  await expect(page.getByTestId('image-stage')).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
}

test('a shared comparison reaches the patient portal, is seen as opened and disappears when withdrawn', async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  await staffSignIn(page, LAYLA);
  await openLaterBitewing(page);
  await page.getByRole('link', { name: /^Compare with the bitewing x-ray of / }).click();
  for (const id of ['compare-pane-before', 'compare-pane-after']) await expect(page.getByTestId(id)).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });

  await page.getByRole('button', { name: 'Share this comparison with the patient' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share with the patient' });
  await expect(dialog.getByLabel(/Show it with/)).toHaveValue(/.+/); // the earlier film is preselected as "before"
  await dialog.getByLabel(/Note for the patient/).fill('Stable crestal bone; no new caries.');
  const check = dialog.getByTestId('wording-check');
  await expect(check).toContainText('a fixed word list, not AI');
  await check.getByRole('button', { name: 'Use “decay” instead of “caries”' }).click();
  await expect(dialog.getByLabel(/Note for the patient/)).toHaveValue('Stable crestal bone; no new decay.');
  await dialog.getByLabel(/Note for the patient/).fill(NOTE);
  await expect(dialog.getByTestId('wording-check')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Share' }).click();
  await expect(page.getByText('Shared with the patient. It is in their portal now.')).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // The viewer of the later film lists the share; the library marks both films.
  await openLaterBitewing(page);
  const shares = page.getByRole('region', { name: 'Shared with the patient' });
  await expect(shares.getByText('In the portal · not opened yet')).toBeVisible();
  await expect(shares.getByText(NOTE)).toBeVisible();
  await page.getByRole('link', { name: 'Patient record' }).click();
  await expect(page.getByTestId('image-library').getByText('Shared with patient')).toHaveCount(2);

  // Maya, on her own device, sees the share with her dentist's note and opens it.
  const mayaContext = await browser.newContext();
  const maya = await mayaContext.newPage();
  await patientSignIn(maya, request, MAYA);
  await maya.getByRole('link', { name: 'My images' }).click();
  const card = maya.getByRole('list', { name: /^Images shared with Maya Hassan/ }).getByRole('listitem');
  await expect(card).toHaveCount(1);
  await expect(card.getByRole('heading', { name: 'Bite X-ray' })).toBeVisible();
  await expect(card.getByText('New', { exact: true })).toBeVisible();
  await expect(card.getByText(NOTE)).toBeVisible();
  await expect(card.getByText(/^Dr\. Layla Ahmed · shared /)).toBeVisible();
  // Both previews load through the share.
  for (const img of await card.locator('img').all()) await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await card.getByRole('link', { name: 'View before and now' }).click();
  const viewerUrl = maya.url();
  const stage = maya.getByTestId('portal-stage');
  await expect(stage).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
  await expect(stage.getByText(/^Before · /)).toBeVisible();
  await expect(stage.getByText(/^Now · /)).toBeVisible();
  await expect(maya.getByLabel('Show my dentist’s measurements')).toHaveCount(0);

  // Drag the divider to the left: more of "now" is shown.
  const divider = stage.getByRole('slider', { name: 'Divider between before and now' });
  const box = (await stage.boundingBox())!;
  const handle = (await divider.boundingBox())!;
  await maya.mouse.move(handle.x + handle.width / 2, box.y + box.height / 2);
  await maya.mouse.down();
  await maya.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 6 });
  await maya.mouse.up();
  expect(Number(await divider.getAttribute('aria-valuenow'))).toBeLessThanOrEqual(22);
  // Wheel zoom about the pointer.
  await maya.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await maya.mouse.wheel(0, -400);
  await expect.poll(async () => parseInt((await maya.getByLabel('Zoom', { exact: true }).textContent()) ?? '0', 10)).toBeGreaterThan(150);

  // On a phone the viewer and its notes stack without sideways scrolling.
  await maya.setViewportSize({ width: 390, height: 844 });
  await expect(stage).toBeVisible();
  await expectNoHorizontalOverflow(maya);

  // The dentist sees it was opened, then withdraws it with a reason.
  await openLaterBitewing(page);
  const after = page.getByRole('region', { name: 'Shared with the patient' });
  await expect(after.getByText(/^Opened /)).toBeVisible();
  await after.getByRole('button', { name: /^Withdraw the share of/ }).click();
  const withdraw = page.getByRole('dialog', { name: 'Withdraw from the portal' });
  await withdraw.getByLabel('Reason').fill('A newer bitewing will replace this pair');
  await withdraw.getByRole('button', { name: 'Withdraw' }).click();
  await expect(after.getByText('Withdrawn', { exact: true })).toBeVisible();
  await expect(after.getByText(/A newer bitewing will replace this pair/)).toBeVisible();
  // The record's timeline keeps the sharing, the opening and the withdrawal.
  await page.getByRole('link', { name: 'Patient record' }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Timeline' }).click();
  await expect(page.getByText('Share withdrawn: Bitewing X-ray')).toBeVisible();
  await expect(page.getByText('Opened by the patient: Bitewing X-ray')).toBeVisible();
  await expect(page.getByText('Image shared with the patient: Bitewing X-ray')).toBeVisible();

  // Withdrawn: gone from Maya's portal at once, and the open viewer link no longer works.
  await maya.goto('/patient/images');
  await expect(maya.getByText('No images shared yet')).toBeVisible();
  await maya.goto(viewerUrl);
  await expect(maya.getByText('This image is no longer shared')).toBeVisible();
  await mayaContext.close();
});
