import { expect, request as pwRequest, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, LAYLA, OMAR, SARA, STAFF_PASSWORD, latestCode } from '../e2e/helpers';

/**
 * Phase 1 (foundation repair) screenshots, captured from the real system on the isolated stack.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase1.spec.ts
 * Output: docs/screenshots/phase-1/*.png
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-1');
const H = { 'X-Requested-With': 'DentalClinic' };
let n = 0;

async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForTimeout(400);
  n += 1;
  await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`), fullPage, animations: 'disabled' });
}

async function signIn(page: Page, email: string, password = STAFF_PASSWORD) {
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Work email')).toBeVisible();
}

test('phase 1 screenshots', async ({ page, request }) => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.rmSync(path.join(OUT, f));

  // ---- Staff account lifecycle (F6) ----
  await signIn(page, LAYLA);
  await page.getByRole('link', { name: 'Clinic team' }).click();
  await page.getByLabel('Full name').fill('Hana Mostafa');
  await page.getByLabel('Work email').fill('hana.mostafa@dentalclinic.test');
  await page.getByLabel('Temporary password').fill('TempDesk2026');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByTestId('staff-hana.mostafa@dentalclinic.test')).toBeVisible();
  await shot(page, 'clinic-team-accounts', true);
  await page.getByRole('button', { name: 'Edit Dr. Omar Ali' }).click();
  await shot(page, 'clinic-team-edit-account');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await signOut(page);

  await signIn(page, 'hana.mostafa@dentalclinic.test', 'TempDesk2026');
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  await shot(page, 'forced-password-change');
  await page.getByLabel('Current password').fill('TempDesk2026');
  await page.getByLabel('New password', { exact: true }).fill('HanaOwn2026pw');
  await page.getByLabel('Repeat new password').fill('HanaOwn2026pw');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('navigation', { name: 'Reception desk navigation' })).toBeVisible();
  await signOut(page);

  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Work email').fill('hana.mostafa@dentalclinic.test');
  await page.getByRole('button', { name: 'Send reset code' }).click();
  await page.getByLabel('6-digit code').fill(await latestCode(request, 'hana.mostafa@dentalclinic.test'));
  await page.getByLabel('New password').fill('HanaReset2026pw');
  await shot(page, 'staff-password-reset-by-email-code');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText('Your password was changed')).toBeVisible();

  // ---- Patient identity correction (F7) ----
  await signIn(page, SARA);
  await page.getByRole('link', { name: 'Patients' }).click();
  await page.getByLabel('Search patients').fill('Karim');
  await page.getByRole('button', { name: /^View Karim/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Patient profile' });
  await dialog.getByRole('button', { name: 'Correct name or date of birth' }).click();
  await dialog.getByLabel('Full name').fill('Karim Fawzy');
  await dialog.getByLabel('Reason for correction').fill('Spelling checked against national ID card');
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(dialog.getByRole('list', { name: 'Identity correction history' })).toBeVisible();
  await shot(page, 'reception-identity-correction-history');
  await page.keyboard.press('Escape');
  await signOut(page);

  // ---- Emergency access (F3) ----
  const reception = await pwRequest.newContext();
  await reception.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: SARA, password: STAFF_PASSWORD } });
  const outsider = await (await reception.post(`${API}/api/patients`, { headers: H, data: { fullName: 'Tamer Nabil', phone: '01255554444', confirmDistinct: true } })).json();
  await signIn(page, OMAR);
  await page.getByRole('link', { name: 'Patients' }).click();
  await page.getByLabel('Chart number').fill(outsider.code);
  await page.getByRole('button', { name: 'Look up' }).click();
  await page.getByLabel('Reason for access').fill('On-call: patient phoned with facial swelling, need allergy list');
  await shot(page, 'doctor-emergency-access-request');
  await page.getByRole('button', { name: 'Open with emergency access' }).click();
  await expect(page.getByRole('heading', { name: 'Tamer Nabil' })).toBeVisible();
  await signOut(page);

  // ---- Clinical lead oversight: audit log ----
  await signIn(page, LAYLA);
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await shot(page, 'audit-log');
  await page.getByRole('button', { name: 'Emergency access' }).click();
  await expect(page.getByText('On-call: patient phoned with facial swelling')).toBeVisible();
  await shot(page, 'audit-emergency-access-review');

  // ---- Cross-visit treatment completion (F5) ----
  const { today } = await (await reception.get(`${API}/api/public/clinic`)).json();
  let a = (await (await reception.get(`${API}/api/appointments?date=${today}`)).json()).find((x: { patientName: string }) => x.patientName === 'Maya Hassan');
  if (a.status === 'Confirmed') a = await (await reception.post(`${API}/api/appointments/${a.id}/check-in`, { headers: H, data: { version: a.version } })).json();
  if (a.status === 'CheckedIn') await reception.post(`${API}/api/appointments/${a.id}/send-to-doctor`, { headers: H, data: { version: a.version } });
  await page.goto('/doctor');
  await page.getByRole('row', { name: /Maya Hassan/ }).locator('a, button').filter({ hasText: /Start visit|Continue visit/ }).click();
  await page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: /Treatment/ }).click();
  const earlier = page.getByRole('region', { name: 'Planned in earlier visits' });
  await expect(earlier).toBeVisible();
  await earlier.getByRole('checkbox').first().check();
  await shot(page, 'visit-complete-step-from-earlier-plan');
  await reception.dispose();
});
