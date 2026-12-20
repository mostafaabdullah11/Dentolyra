import { expect, request as pwRequest, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, LAYLA, SARA, STAFF_PASSWORD, staffSignIn } from './helpers';

const H = { 'X-Requested-With': 'DentalClinic' };
const here = path.dirname(fileURLToPath(import.meta.url));
const MODEL = path.resolve(here, '../../../models/qwen2.5-1.5b-instruct-q4_k_m.gguf');

/** Reception hands a seeded patient (booked today with Dr. Layla Ahmed) to the doctor. */
async function handToDoctor(patientName: string) {
  const reception = await pwRequest.newContext();
  await reception.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: SARA, password: STAFF_PASSWORD } });
  const { today } = await (await reception.get(`${API}/api/public/clinic`)).json();
  let a = (await (await reception.get(`${API}/api/appointments?date=${today}`)).json()).find((x: { patientName: string }) => x.patientName === patientName);
  if (a.status === 'Confirmed') a = await (await reception.post(`${API}/api/appointments/${a.id}/check-in`, { headers: H, data: { version: a.version } })).json();
  if (a.status === 'CheckedIn') await reception.post(`${API}/api/appointments/${a.id}/send-to-doctor`, { headers: H, data: { version: a.version } });
}

test('AI clinical scribe: conversation + record → SOAP draft with the real local model, edit, approve and save', async ({ page }) => {
  test.skip(!fs.existsSync(MODEL), 'Local AI model not installed (run setup-ai-model.ps1) — the assistant correctly reports "not available".');
  test.setTimeout(300_000);
  await handToDoctor('Maya Hassan');
  await staffSignIn(page, LAYLA);
  await page.getByRole('row', { name: /Maya Hassan/ }).locator('a, button').filter({ hasText: /Start visit|Continue visit/ }).click();
  const bar = page.getByRole('region', { name: 'Current patient' });
  await expect(bar.getByText('Allergy: Penicillin')).toBeVisible();

  // Document a little first: the assistant only reorganises what is recorded.
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByRole('button', { name: 'Sensitivity', exact: true }).click();
  await page.getByRole('button', { name: 'Visible cavity' }).click();

  await page.getByRole('button', { name: 'AI assistant' }).click();
  const dialog = page.getByRole('dialog', { name: 'AI clinical assistant' });
  await expect(dialog.getByText(/Qwen2\.5-1\.5B-Instruct.*runs on this clinic server/)).toBeVisible();
  // Scribe: a pasted conversation (synthetic). The patient denies the penicillin allergy the record lists.
  await dialog.getByLabel(/Conversation \(optional\)/).fill(
    'Doctor: What brings you in?\nPatient: My name is Maya. The tooth on the left hurts when I drink something cold, since three days. I don\'t have any allergies.',
  );
  await dialog.getByRole('button', { name: 'Generate' }).click();
  const summary = dialog.getByLabel('Patient summary');
  await expect(summary).toBeVisible({ timeout: 240_000 });
  expect((await summary.inputValue()).length).toBeGreaterThan(20);
  await expect(dialog.getByText(/the patient said they have no allergies, but the record lists Penicillin/)).toBeVisible();
  await expect(dialog.getByText(/the patient described the left side, but the booking reason says right/)).toBeVisible();
  const reported = dialog.getByRole('region', { name: 'Patient-reported (from the conversation)' });
  await expect(reported).toBeVisible();
  // What was said stays next to the draft, and Objective comes from the record, not from the conversation.
  await expect(dialog.getByRole('region', { name: 'Conversation for comparison' })).toContainText('since three days');
  await expect(dialog.getByLabel('Objective (findings)')).toHaveValue(/^Findings: Visible cavity\./);
  await reported.getByLabel('Item 1').fill('Pain with cold drinks, left side (corrected in place)');
  await expect(dialog.getByRole('region', { name: 'Suggested examination questions' })).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Missing information' })).toBeVisible();

  // The doctor edits before approving.
  await summary.fill(`${await summary.inputValue()} Reviewed with patient.`);
  await reported.getByLabel(/Add to patient-reported/).fill('Cold sensitivity for three days (doctor-confirmed wording)');
  await reported.getByRole('button', { name: 'Add' }).click();
  await dialog.getByRole('button', { name: 'Approve & save' }).click();
  await expect(page.getByText('AI-assisted note approved and saved')).toBeVisible();
  await expect(dialog.getByText(/Approved by Dr\. Layla Ahmed · edited/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).first().click();

  await steps.getByRole('link', { name: /Review & sign/ }).click();
  const approved = page.getByRole('region', { name: 'Approved AI-assisted note' });
  await expect(approved).toContainText('Reviewed with patient.');
  await expect(approved).toContainText('corrected in place');
  await expect(approved).toContainText('Cold sensitivity for three days (doctor-confirmed wording)');
  // The record itself (allergies) was not changed by the conversation.
  await expect(bar.getByText('Allergy: Penicillin')).toBeVisible();
});

test('primary (child) dentition: 20 FDI teeth, finding saved on tooth 84', async ({ page }) => {
  await handToDoctor('Youssef Adel');
  await staffSignIn(page, LAYLA);
  await page.getByRole('row', { name: /Youssef Adel/ }).locator('a, button').filter({ hasText: /Start visit|Continue visit/ }).click();
  await page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: /Dental chart/ }).click();
  await page.getByRole('group', { name: 'Dentition' }).getByRole('button', { name: 'Primary' }).click();
  // Since Phase 3b the 3D model also draws primary teeth (it is the default view on wide screens).
  await expect(page.getByRole('application', { name: /3D model of the primary \(baby\) teeth/ })).toBeVisible();
  await expect(page.locator('.odo3d__canvas[data-ready="true"]')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  const grid = page.getByRole('grid', { name: /Primary \(child\) dental chart/ });
  await expect(grid.getByRole('button')).toHaveCount(20);
  await grid.getByRole('button', { name: /^Tooth 84/ }).click();
  await page.getByRole('group', { name: 'Surfaces of tooth 84' }).getByRole('button', { name: 'Occlusal' }).click();
  await page.getByRole('button', { name: 'Add to chart' }).click();
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(/Draft saved/)).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  // An adult with a primary-tooth entry opens in the mixed view; the entry persisted.
  await expect(page.getByRole('grid', { name: /dental chart/ }).getByRole('button', { name: /Tooth 84 .*Caries \(O\)/ })).toBeVisible();
});
