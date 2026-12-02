import { expect, request as pwRequest, test } from '@playwright/test';
import { API, LAYLA, SARA, STAFF_PASSWORD, staffSignIn } from './helpers';

const H = { 'X-Requested-With': 'DentalClinic' };

async function staff(email: string) {
  const ctx = await pwRequest.newContext();
  expect((await ctx.post(`${API}/api/auth/staff/login`, { headers: H, data: { email, password: STAFF_PASSWORD } })).ok()).toBeTruthy();
  return ctx;
}

/** E2E 4 — draft recovery, signing, blocked changes after signing, Reception gets no clinician-only data. */
test('draft is recovered after leaving, signed records cannot be changed', async ({ page }) => {
  // Omar Maher is seeded "With doctor" for Dr. Layla Ahmed today.
  await staffSignIn(page, LAYLA);
  const row = page.getByRole('row', { name: /Omar Maher/ });
  await row.getByRole('button', { name: /Start visit|Continue visit/ }).click();
  const bar = page.getByRole('region', { name: 'Current patient' });
  await expect(bar.getByText('Omar Maher')).toBeVisible();
  await expect(bar.getByText('No known allergies')).toBeVisible();

  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Bleeding gums' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Periodontal condition');
  await expect(bar.getByText(/Draft saved/)).toBeVisible();

  // Leave and come back later: the draft is recovered from the server.
  await page.getByRole('link', { name: 'Patients' }).click();
  await page.getByRole('link', { name: 'Today' }).click();
  await page.getByRole('row', { name: /Omar Maher/ }).getByRole('link', { name: 'Continue visit' }).click();
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await expect(page.getByRole('button', { name: 'Bleeding gums' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('2. Clinical assessment')).toHaveValue('Periodontal condition');

  // Unsaved-change guard: type and immediately navigate away.
  await page.getByRole('button', { name: 'Swelling' }).click();
  await page.getByRole('link', { name: "Today's queue" }).click();
  const leave = page.getByRole('dialog', { name: 'Save before leaving?' });
  if (await leave.isVisible().catch(() => false)) await leave.getByRole('button', { name: 'Save and leave' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Dr\. Ahmed/ })).toBeVisible();

  await page.getByRole('row', { name: /Omar Maher/ }).getByRole('link', { name: 'Continue visit' }).click();
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('checkbox', { name: /entries belong to Omar Maher/ }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();
  const visitId = page.url().split('/visits/')[1]!.split('/')[0]!;

  // Read-only in the UI: no editing controls.
  await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await expect(page.getByRole('button', { name: 'Bleeding gums' })).toBeDisabled();

  // And on the server: changes to a signed visit are refused.
  const layla = await staff(LAYLA);
  const visit = await (await layla.get(`${API}/api/visits/${visitId}`)).json();
  const tamper = await layla.put(`${API}/api/visits/${visitId}/draft`, { headers: H, data: { version: visit.version, draft: { ...visit.draft, complaints: ['Other'], tooth: null } } });
  expect(tamper.status()).toBe(409);
  const signAgain = await layla.post(`${API}/api/visits/${visitId}/sign`, { headers: H, data: { version: visit.version, confirmed: true } });
  expect(signAgain.status()).toBe(409);

  // Reception cannot open the clinical document at all.
  const reception = await staff(SARA);
  expect((await reception.get(`${API}/api/visits/${visitId}`)).status()).toBe(403);
  const appointment = await (await reception.get(`${API}/api/appointments/${visit.appointment.id}`)).json();
  expect(appointment.appointment.status).toBe('Completed');
  expect(JSON.stringify(appointment)).not.toContain('Periodontal');
});
