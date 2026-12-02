import { expect, request as pwRequest, test, type APIRequestContext } from '@playwright/test';
import { API, LAYLA, OMAR, SARA, STAFF_PASSWORD, patientSignIn } from './helpers';

const H = { 'X-Requested-With': 'DentalClinic' };

async function staffContext(email: string) {
  const ctx = await pwRequest.newContext();
  expect((await ctx.post(`${API}/api/auth/staff/login`, { headers: H, data: { email, password: STAFF_PASSWORD } })).ok()).toBeTruthy();
  return ctx;
}


async function patientId(reception: APIRequestContext, name: string) {
  const rows = await (await reception.get(`${API}/api/patients?q=${encodeURIComponent(name)}`)).json();
  return rows[0].patient.id as string;
}

/** E2E 2 (family sharing threat), U12 portal isolation, U13 staff role policy. */
test.describe('privacy and role boundaries', () => {
  test('shared family email reaches only the staff-verified chart', async ({ page, request }) => {
    // Maya and her daughter Hana share the same phone AND email; only Maya is linked to the account.
    await patientSignIn(page, request, 'maya@example.test');
    await page.getByRole('link', { name: 'Profile' }).click();
    await expect(page.getByText('Maya Hassan (P-1001)')).toBeVisible();
    await expect(page.getByText(/Hana Ali/)).toHaveCount(0);
    await page.getByRole('link', { name: 'Care plan' }).click();
    await expect(page.getByText('Composite restoration').first()).toBeVisible();
    await expect(page.getByText('Crown planning')).toHaveCount(0); // signed but never shared

    const reception = await staffContext(SARA);
    const hana = await patientId(reception, 'Hana Ali');
    const karim = await patientId(reception, 'Karim Fawzi');
    // Same browser session as the signed-in patient above.
    const maya = page.request;
    for (const url of [`/api/portal/care?patientId=${hana}`, `/api/portal/prescriptions?patientId=${hana}`, `/api/portal/profile?patientId=${karim}`]) {
      expect((await maya.get(`${API}${url}`)).status(), url).toBe(403);
    }
  });

  test('a fresh email login sees no clinical history', async ({ page, request }) => {
    await patientSignIn(page, request, `stranger.${Date.now()}@example.test`);
    await expect(page.getByText('Account not linked to a patient record')).toBeVisible();
    await page.getByRole('link', { name: 'Care plan' }).click();
    await expect(page.getByRole('heading', { name: 'Your records are not linked yet' })).toBeVisible();
  });

  test('server enforces role boundaries on every protected API', async ({ request }) => {
    const reception = await staffContext(SARA);
    const omar = await staffContext(OMAR);
    const layla = await staffContext(LAYLA);
    const karim = await patientId(reception, 'Karim Fawzi');

    expect((await reception.get(`${API}/api/doctor/patients/${karim}/record`)).status()).toBe(403); // Reception: no diagnosis
    expect((await reception.get(`${API}/api/doctor/queue`)).status()).toBe(403);
    expect((await omar.get(`${API}/api/doctor/patients/${karim}/record`)).status()).toBe(403); // not Omar's patient
    expect((await layla.get(`${API}/api/doctor/patients/${karim}/record`)).status()).toBe(200);
    expect((await layla.get(`${API}/api/patients`)).status()).toBe(403); // doctors don't browse contact lists
    expect((await omar.post(`${API}/api/staff`, { headers: H, data: { fullName: 'X Y', email: 'x@y.test', role: 'Reception', temporaryPassword: 'Passw0rd123' } })).status()).toBe(403);
    expect((await request.get(`${API}/api/appointments`)).status()).toBe(401);

    // Reception's operational view never carries the clinical reason of a referral.
    const followUps = await (await reception.get(`${API}/api/reception/follow-ups`)).text();
    expect(followUps).toContain('Orthodontics');
    expect(followUps).not.toContain('private clinical note');
  });
});
