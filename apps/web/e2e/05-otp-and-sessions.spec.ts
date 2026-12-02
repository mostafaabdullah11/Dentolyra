import { expect, test } from '@playwright/test';
import { API, LAYLA, STAFF_PASSWORD, latestCode, patientSignIn } from './helpers';

/** E2E 5 — OTP abuse handling and session enforcement. */
test.describe('one-time codes and sessions', () => {
  test('wrong codes fail generically and too many attempts lock the code', async ({ page, request }) => {
    const email = `otp.${Date.now()}@example.test`;
    await page.goto('/sign-in?as=patient');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Send code' }).click();
    await expect(page.getByText(/code is on its way/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Resend code in \d+s/ })).toBeDisabled();
    const real = await latestCode(request, email);
    const wrong = real === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await page.getByLabel('6-digit code').fill(wrong);
      await page.getByRole('button', { name: 'Verify and sign in' }).click();
      await expect(page.getByRole('alert')).toBeVisible();
    }
    await page.getByLabel('6-digit code').fill(real);
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page.getByRole('alert')).toContainText(/too many incorrect attempts/i);
    await expect(page).toHaveURL(/sign-in/);
  });

  test('unknown and known emails get the same answer', async ({ request }) => {
    const h = { 'X-Requested-With': 'DentalClinic' };
    const known = await request.post(`${API}/api/auth/patient/request-code`, { headers: h, data: { email: 'nour@example.test' } });
    const unknown = await request.post(`${API}/api/auth/patient/request-code`, { headers: h, data: { email: `nobody.${Date.now()}@example.test` } });
    expect(known.status()).toBe(202);
    expect(unknown.status()).toBe(202);
    expect((await known.json()).message).toBe((await unknown.json()).message);
  });

  test('staff sign-in errors are generic; sign-out ends access to protected pages', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel('Work email').fill(LAYLA);
    await page.getByLabel('Password').fill('not-the-password-1');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Email or password is incorrect, or the account is temporarily locked.');

    await page.getByLabel('Password').fill(STAFF_PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.goto('/doctor/patients');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect((await page.request.get(`${API}/api/doctor/queue`)).status()).toBe(401);
  });

  test('a patient session gives no access to staff areas', async ({ page, request }) => {
    await patientSignIn(page, request, `portal.${Date.now()}@example.test`);
    await page.goto('/reception');
    await expect(page.getByRole('heading', { name: /not available to your role/i })).toBeVisible();
  });
});
