import { expect, test, type APIRequestContext } from '@playwright/test';
import { API, LAYLA, OMAR, SARA, STAFF_PASSWORD, latestCode, signOut, staffSignIn } from './helpers';

const HEADERS = { 'X-Requested-With': 'DentalClinic' };

/** Registers a synthetic patient through the real API as Reception (setup only). */
async function registerPatient(request: APIRequestContext, fullName: string) {
  expect((await request.post(`${API}/api/auth/staff/login`, { data: { email: SARA, password: STAFF_PASSWORD }, headers: HEADERS })).ok()).toBe(true);
  const res = await request.post(`${API}/api/patients`, { data: { fullName, phone: '01277778888', confirmDistinct: true }, headers: HEADERS });
  expect(res.status()).toBe(201);
  return (await res.json()) as { id: string; code: string; fullName: string };
}

/** F6: provisioning → forced password change → recovery by emailed code → deactivation. */
test('staff account lifecycle: temporary password, recovery and deactivation', async ({ page, request }) => {
  const run = Date.now().toString().slice(-6);
  const email = `desk.${run}@dentalclinic.test`;
  const name = `Desk Assistant ${run}`;

  await staffSignIn(page, LAYLA);
  await page.getByRole('link', { name: 'Clinic team' }).click();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Temporary password').fill('TempDesk2026');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByTestId(`staff-${email}`).getByText('Temporary password')).toBeVisible();
  await signOut(page);

  // First sign-in: the workspace is blocked until the person chooses a password.
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill('TempDesk2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  await page.getByLabel('Current password').fill('TempDesk2026');
  await page.getByLabel('New password', { exact: true }).fill('OwnDesk2026pw');
  await page.getByLabel('Repeat new password').fill('OwnDesk2026pw');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('navigation', { name: 'Reception desk navigation' })).toBeVisible();
  await signOut(page);

  // Forgotten password: emailed one-time code (saved to a folder here; SMTP in staging).
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Send reset code' }).click();
  await page.getByLabel('6-digit code').fill(await latestCode(email));
  await page.getByLabel('New password').fill('Recovered2026pw');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText('Your password was changed')).toBeVisible();
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill('Recovered2026pw');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Reception desk navigation' })).toBeVisible();
  await signOut(page);

  // Deactivation: the account can no longer sign in.
  await staffSignIn(page, LAYLA);
  await page.getByRole('link', { name: 'Clinic team' }).click();
  await page.getByRole('button', { name: `Deactivate ${name}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
  await expect(page.getByTestId(`staff-${email}`).getByText('Deactivated')).toBeVisible();
  await signOut(page);
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill('Recovered2026pw');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Email or password is incorrect')).toBeVisible();
});

/** F3: a chart outside the doctor's care needs a reason; the clinical lead reviews it. */
test('emergency access is explicit, reasoned and visible to the clinical lead', async ({ page, request }) => {
  const patient = await registerPatient(request, `Break Glass ${Date.now().toString().slice(-5)}`);

  await staffSignIn(page, OMAR);
  await page.getByRole('link', { name: 'Patients' }).click();
  await page.getByLabel('Search patients').fill(patient.fullName);
  await expect(page.getByText('No matching patients')).toBeVisible();
  await page.getByLabel('Chart number').fill(patient.code);
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByText(`${patient.fullName} · ${patient.code} is not in your care`)).toBeVisible();
  await page.getByLabel('Reason for access').fill('Covering for Dr. Layla: acute swelling, need allergy list');
  await page.getByRole('button', { name: 'Open with emergency access' }).click();
  await expect(page.getByRole('heading', { name: patient.fullName })).toBeVisible();
  await signOut(page);

  await staffSignIn(page, LAYLA);
  await page.getByRole('link', { name: 'Audit log' }).click();
  await page.getByRole('button', { name: 'Emergency access' }).click();
  await expect(page.getByText('Covering for Dr. Layla: acute swelling, need allergy list')).toBeVisible();
});

/** F7: identity correction with a reason and visible history. */
test('reception corrects a misspelt name with a documented reason', async ({ page, request }) => {
  const patient = await registerPatient(request, `Identty Typo ${Date.now().toString().slice(-5)}`);
  const corrected = patient.fullName.replace('Identty', 'Identity');

  await staffSignIn(page, SARA);
  await page.getByRole('link', { name: 'Patients' }).click();
  await page.getByLabel('Search patients').fill(patient.code);
  await page.getByRole('button', { name: `View ${patient.fullName}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Patient profile' });
  // Who this is stands at the top in full, however long the window is (it was once squashed to a line on a short screen).
  await page.setViewportSize({ width: 1366, height: 640 });
  await expect(dialog.getByRole('button', { name: 'Correct name or date of birth' })).toBeVisible();
  expect((await dialog.locator('.summary').first().boundingBox())!.height).toBeGreaterThan(100);
  await page.setViewportSize({ width: 1366, height: 900 });
  await dialog.getByRole('button', { name: 'Correct name or date of birth' }).click();
  await dialog.getByLabel('Full name').fill(corrected);
  await dialog.getByLabel('Reason for correction').fill('Spelling checked against national ID card');
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(dialog.getByRole('list', { name: 'Identity correction history' })).toContainText(`${patient.fullName} → ${corrected}`);
  await expect(dialog.getByRole('list', { name: 'Identity correction history' })).toContainText('Spelling checked against national ID card');
});
