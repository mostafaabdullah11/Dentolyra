import { expect, test } from '@playwright/test';
import { LAYLA, SARA, patientSignIn, staffSignIn } from './helpers';

for (const [workspace, account, destination] of [
  ['Doctor', LAYLA, 'Patients'],
  ['Reception', SARA, 'Calendar'],
  ['Patient', 'maya@example.test', 'Appointments'],
  ['Management', 'mona.farid@dentalclinic.test', 'Billing'],
] as const) {
  test(`${workspace} phone drawer keeps keyboard focus and identifies the destination`, async ({ page }) => {
    if (workspace === 'Patient') await patientSignIn(page, account);
    else await staffSignIn(page, account);
    await page.setViewportSize({ width: 390, height: 844 });
    const trigger = page.getByRole('button', { name: 'Open menu' });
    const drawer = page.getByRole('dialog');
    await trigger.click();
    await expect(drawer).toHaveAttribute('aria-modal', 'true');
    await expect(page.locator('.ws__body')).toHaveAttribute('inert', '');
    for (const key of ['Shift+Tab', 'Tab']) {
      const steps = (await drawer.locator('a, button').count()) + 2;
      for (let i = 0; i < steps; i++) {
        await page.keyboard.press(key);
        expect(await drawer.evaluate((node) => node.contains(document.activeElement))).toBe(true);
      }
    }
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    const initialTitle = await page.title();
    const home = page.url();
    const brand = page.locator('.ws__topbar').getByRole('link', { name: /Dentolyra/ });
    await expect(brand.locator('.logo__name')).toBeVisible();
    await trigger.click();
    await drawer.getByRole('link', { name: destination, exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByRole('main')).toBeFocused();
    await expect(page).not.toHaveTitle(initialTitle);
    await expect(page).toHaveTitle(new RegExp(destination));

    const routes = { Doctor: '/doctor/account', Reception: '/reception/account', Patient: '/patient/profile', Management: '/manager/account' };
    await trigger.click();
    await drawer.locator('.ws__profile').click();
    await expect(page).toHaveURL(routes[workspace]);
    await expect(drawer).toHaveCount(0);
    await expect(page.getByRole('main')).toBeFocused();
    await brand.click();
    await expect(page).toHaveURL(home);

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.locator('.ws__me').click();
    await expect(page).toHaveURL(routes[workspace]);
  });
}

test('booking moves focus to the first error and keeps contact details', async ({ page }) => {
  await page.goto('/book');
  await page.getByRole('radio', { name: /Dr\. Layla Ahmed/ }).click();
  const next = page.getByRole('button', { name: 'Continue' });
  await next.click();
  const { today } = await (await page.request.get('/api/public/clinic')).json();
  await page.getByLabel('Appointment date').fill(today);
  const time = page.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio').first();
  await expect(time).toBeVisible();
  await next.click();
  await expect(time).toBeFocused();
  await time.click();
  await next.click();
  const phone = page.getByLabel('Mobile number');
  await phone.fill('01012345678');
  await next.click();
  await expect(page.getByLabel('Full name')).toBeFocused();
  await expect(phone).toHaveValue('01012345678');
});

test('management stock alerts keep the selected filter and do not mix the two tasks', async ({ page }) => {
  await staffSignIn(page, 'mona.farid@dentalclinic.test');
  for (const [name, key] of [['Low stock', 'low'], ['Expiring stock', 'expiring']] as const) {
    await page.goto('/manager');
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp('stock=' + key));
    const filter = page.getByRole('group', { name: 'Stock filter' });
    await expect(filter.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    await filter.getByRole('button', { name: 'All', exact: true }).click();
    await expect(page).not.toHaveURL(/stock=/);
  }
});
