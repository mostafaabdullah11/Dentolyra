import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectNoHorizontalOverflow, LAYLA, OMAR, patientWithDoctorToday, staffSignIn } from './helpers';

/** Questions about a record with the real local model, real database and real navigation to the sources. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const installed = fs.existsSync(path.join(root, 'models/qwen2.5-1.5b-instruct-q4_k_m.gguf'));
const H = { 'X-Requested-With': 'DentalClinic' };

test('doctor asks the record, gets sourced answers, and opens the sources', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const patient = await patientWithDoctorToday('Ask Record Test', undefined, undefined, '1990-05-01');
  await staffSignIn(page, LAYLA);
  const api = page.request;
  const history = async (allergies: string[], status: string) =>
    expect((await api.put(`/api/doctor/patients/${patient.id}/history`, { headers: H, data: { allergyStatus: status, allergies, conditions: ['Asthma'], medications: [{ name: 'Salbutamol', dose: '100 mcg', frequency: 'when needed' }] } })).ok()).toBe(true);
  await history(['Penicillin'], 'Known');
  const queue = await (await api.get('/api/doctor/queue')).json();
  const appointment = queue.appointments.find((a: { patientId: string }) => a.patientId === patient.id);
  const { visitId } = await (await api.post('/api/visits', { headers: H, data: { appointmentId: appointment.id } })).json();
  const visit = await (await api.get(`/api/visits/${visitId}`)).json();
  const saved = await (await api.put(`/api/visits/${visitId}/draft`, {
    headers: H,
    data: {
      version: visit.version,
      draft: {
        historyReviewed: true, complaints: ['Tooth pain'], category: 'Dental caries', severity: 'Moderate', tooth: 36, findings: ['Visible cavity'], notes: 'Anxious about injections.',
        toothFindings: [{ tooth: 36, condition: 'caries', surfaces: 'O', status: 'existing' }], prescriptions: [], referrals: [],
        plan: [{ procedure: 'Composite restoration', tooth: 36, status: 'Completed', shared: false }, { procedure: 'Fissure sealant', tooth: 47, status: 'Completed', shared: false }, { procedure: 'Cleaning / scaling', tooth: null, status: 'Planned', shared: false }],
      },
    },
  })).json();
  expect((await api.post(`/api/visits/${visitId}/sign`, { headers: H, data: { version: saved.version, confirmed: true } })).ok()).toBe(true);

  await page.goto(`/doctor/patients/${patient.id}`);
  const panel = page.getByRole('region', { name: 'Ask this record' }).or(page.locator('.ask'));
  const result = page.getByRole('region', { name: 'Answer' });
  const entries = result.getByRole('list', { name: 'Record entries' });
  await panel.getByRole('button', { name: 'What happened during the previous visits?' }).click();
  await expect(entries).toContainText('performed: Composite restoration (tooth 36)');
  await page.getByRole('button', { name: 'Clear' }).click();

  // The local model words the answer from both entries; each sentence cites the entry that says it.
  const ask = async (q: string) => {
    await page.getByRole('textbox', { name: 'Question' }).fill(q);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
  };
  await ask('Which teeth have been treated?');
  await expect(entries).toContainText('Performed: Composite restoration (tooth 36)');
  await expect(entries).toContainText('Performed: Fissure sealant (tooth 47)');
  await expect(result).not.toHaveAttribute('aria-busy', 'true', { timeout: 120_000 });
  if (installed) {
    await expect(result).toContainText('Worded by AI');
    await expect(result.locator('a.ask__cite').first()).toHaveAttribute('href', new RegExp(`/doctor/visits/${visitId}`));
  }
  await page.screenshot({ path: 'test-results/ask-record.png', fullPage: true });
  await ask('What is recorded about tooth 36?');
  await expect(entries.getByRole('listitem').first()).toContainText('The chart still shows caries on tooth 36'); // filled, but never charted
  await ask('What treatments are planned?');
  await expect(entries).toContainText('Planned, not done: Cleaning / scaling');
  await expect(entries).not.toContainText('Composite');

  // Not documented is said, in either language; a request for advice is not answered.
  await ask('Is the patient allergic to latex?');
  await expect(result).toContainText('the record does not mention “latex”');
  await ask('عنده حساسية من ايه؟');
  await expect(entries).toContainText('Allergic to Penicillin');
  await entries.getByRole('link', { name: /Medical history of/ }).click();
  await expect(page.locator('[aria-current="true"]')).toContainText('Allergies: Penicillin'); // the exact history version, on the timeline
  await ask('Should I prescribe amoxicillin?');
  await expect(result).toContainText('does not recommend treatment');

  // A contradiction is shown first and the model is not asked to settle it.
  await history([], 'None');
  await ask('Does the patient have any allergies?');
  await expect(entries.getByRole('listitem').first()).toContainText('Entries disagree');
  await expect(entries).toContainText('Allergy to Penicillin was recorded on');
  await ask('What has changed since the last appointment?');
  await expect(entries).toContainText('Allergy removed: Penicillin');

  // The source of a treatment is the signed visit itself; coming back keeps the answer.
  await ask('Which teeth have been treated?');
  await entries.getByRole('link', { name: /Visit of/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/doctor/visits/${visitId}`));
  await page.goBack();
  await expect(entries).toContainText('Performed: Composite restoration (tooth 36)');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: 'test-results/ask-record-phone.png' });

  // A doctor without a care relationship gets nothing.
  const other = await browser.newPage();
  await staffSignIn(other, OMAR);
  expect((await other.request.post(`/api/doctor/patients/${patient.id}/ask`, { headers: H, data: { question: 'Any allergies?' } })).status()).toBe(403);
  await other.close();
});
