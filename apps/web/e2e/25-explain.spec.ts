import { expect, request as pwRequest, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, expectNoHorizontalOverflow, LAYLA, patientSignIn, patientWithDoctorToday, SARA, STAFF_PASSWORD, staffSignIn } from './helpers';

/** Documented entries → wording (real local model) → the dentist edits and approves → portal, print, withdraw. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const installed = fs.existsSync(path.join(root, 'models/qwen2.5-1.5b-instruct-q4_k_m.gguf'));
const H = { 'X-Requested-With': 'DentalClinic' };

test('doctor explains a finding and a plan in English and Arabic, and the patient reads them in the portal', async ({ page, browser, request }) => {
  test.setTimeout(240_000);
  const patient = await patientWithDoctorToday('Explain Test', undefined, undefined, '1988-02-03');
  const email = `explain-${Date.now()}@example.test`;
  const reception = await pwRequest.newContext();
  await reception.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: SARA, password: STAFF_PASSWORD } });
  expect((await reception.post(`${API}/api/patients/${patient.id}/portal-links`, { headers: H, data: { email, relationship: 'Self', identityConfirmed: true } })).status()).toBe(201);
  await reception.dispose();

  await staffSignIn(page, LAYLA);
  const api = page.request;
  const queue = await (await api.get('/api/doctor/queue')).json();
  const appointment = queue.appointments.find((a: { patientId: string }) => a.patientId === patient.id);
  const { visitId } = await (await api.post('/api/visits', { headers: H, data: { appointmentId: appointment.id } })).json();
  const visit = await (await api.get(`/api/visits/${visitId}`)).json();
  const saved = await (await api.put(`/api/visits/${visitId}/draft`, {
    headers: H,
    data: {
      version: visit.version,
      draft: {
        historyReviewed: true, complaints: ['Tooth pain'], category: 'Dental caries', severity: 'Moderate', tooth: 36, findings: [], notes: '',
        toothFindings: [{ tooth: 36, condition: 'caries', surfaces: 'O', status: 'existing' }], prescriptions: [], referrals: [],
        plan: [{ procedure: 'Composite restoration', tooth: 36, status: 'Planned', shared: false }, { procedure: 'Cleaning / scaling', tooth: null, status: 'Completed', shared: false }],
      },
    },
  })).json();
  expect((await api.post(`/api/visits/${visitId}/sign`, { headers: H, data: { version: saved.version, confirmed: true } })).ok()).toBe(true);

  await page.goto(`/doctor/patients/${patient.id}`);
  await page.getByRole('link', { name: 'Explain to the patient' }).click();
  await page.getByRole('checkbox', { name: 'Caries (O) (tooth 36)' }).check();
  await page.getByRole('checkbox', { name: 'Composite restoration (tooth 36)' }).check();
  await page.screenshot({ path: 'test-results/explain-choose.png', fullPage: true });
  await page.getByRole('button', { name: 'Write explanation' }).click();
  const text = page.getByRole('textbox', { name: 'Explanation (English)' });
  await expect(text).toBeVisible({ timeout: 120_000 });
  if (installed) await expect(page.getByText(/worded by Qwen.* and checked against the record/)).toBeVisible();
  const draft = await text.inputValue();
  expect(draft).toMatch(/cavity[^\n]*tooth 36/i);
  expect(draft).toMatch(/filling[^\n]*tooth 36[^\n]*not/i); // planned, not done
  expect(draft).toContain('In general: A cavity is a part of the tooth');
  await page.screenshot({ path: 'test-results/explain-review.png', fullPage: true });

  // Nothing exists before approval.
  const url = `/api/doctor/patients/${patient.id}/explanations`;
  expect((await (await api.get(url)).json()).saved).toHaveLength(0);
  await text.fill(`${draft}\nCall us if it starts to hurt.`);
  await page.getByRole('button', { name: 'Approve and save' }).click();
  const list = page.getByRole('list', { name: 'Approved explanations' });
  await expect(list).toContainText('Call us if it starts to hurt.');
  await expect(list).toContainText('edited by the dentist');
  await list.getByRole('button', { name: 'Show in patient portal' }).click();
  await expect(list.getByText('In the portal')).toBeVisible();

  // Egyptian Arabic: fixed wording, right to left, labelled as not AI.
  await page.getByRole('checkbox', { name: 'Composite restoration (tooth 36)' }).check();
  await page.getByRole('checkbox', { name: 'Cleaning / scaling' }).check();
  await page.getByRole('button', { name: 'العربية (مصري)' }).click();
  await page.getByRole('button', { name: 'Write explanation' }).click();
  const arabic = page.getByRole('textbox', { name: 'Explanation (Egyptian Arabic)' });
  await expect(arabic).toHaveValue(/في خطة علاجك: حشو بلون السنة \(كومبوزيت\) في الضرس الكبير اللي تحت على الشمال \(رقم 36\)\. الخطوة دي لسه ما اتعملتش\./);
  await expect(page.getByText(/wording, not AI: the local AI does not write Arabic reliably/)).toBeVisible();
  await page.screenshot({ path: 'test-results/explain-arabic.png', fullPage: true });
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await list.getByRole('button', { name: 'Show in patient portal' }).click();
  await expect(list.getByText('In the portal')).toHaveCount(2);

  // Print.
  await list.getByRole('link', { name: 'Print' }).first().click();
  await expect(page.locator('.print-doc')).toContainText('في خطة علاجك');
  await page.screenshot({ path: 'test-results/explain-print.png', fullPage: true });
  await page.getByRole('link', { name: 'Back' }).click();

  // The patient, on a phone.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const portal = await phone.newPage();
  await patientSignIn(portal, request, email);
  await portal.goto('/patient/care-plan');
  const mine = portal.getByRole('list', { name: 'Explanations from your dentist' });
  await expect(mine.getByRole('listitem')).toHaveCount(2);
  await expect(mine).toContainText('Call us if it starts to hurt.');
  await expect(mine.locator('[lang="ar"]')).toHaveCSS('direction', 'rtl');
  await expectNoHorizontalOverflow(portal);
  await portal.screenshot({ path: 'test-results/explain-portal-phone.png', fullPage: true });

  await page.getByRole('button', { name: 'Withdraw from the portal' }).first().click();
  await expect(list.getByText('Withdrawn')).toBeVisible();
  await portal.reload();
  await expect(mine.getByRole('listitem')).toHaveCount(1);
  await phone.close();

  // The clinical lead sees which AI is used; by default nothing leaves this computer.
  await page.goto('/doctor/audit');
  await page.getByRole('button', { name: 'AI', exact: true }).click();
  await expect(page.getByText('Nothing leaves this computer')).toBeVisible();
  if (installed) await expect(page.getByText('Ready', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/ai-provider.png' });
  await page.goto(`/doctor/patients/${patient.id}/explain`);
  await expect(list).toBeVisible();

  // The doctor's page on a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});
