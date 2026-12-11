import { expect, test } from '@playwright/test';
import { LAYLA, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

test('structured examination with a blood-pressure check, shown as a SOAP note and frozen at signing', async ({ page }) => {
  test.setTimeout(120_000);
  const patient = await patientWithDoctorToday(`Exam Check ${Date.now().toString().slice(-5)}`);

  await staffSignIn(page, LAYLA);
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'No known allergies' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();

  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Examination/ }).click();
  await expect(page.getByText('Step 2 of 7')).toBeVisible();
  await page.getByLabel('Systolic (mmHg)').fill('188');
  await page.getByLabel('Diastolic (mmHg)').fill('114');
  await page.getByLabel('Pulse (per min)').fill('92');
  await page.getByLabel('TMJ').selectOption('Clicking');
  await page.getByRole('group', { name: 'Tongue finding' }).getByRole('button', { name: 'Abnormal' }).click();
  await page.getByLabel('Describe tongue finding').fill('Non-healing ulcer 4 mm, left lateral border');
  await page.getByRole('button', { name: 'Mark remaining sites normal' }).click();
  await page.getByRole('group', { name: 'Oral hygiene' }).getByRole('button', { name: 'Fair' }).click();
  await page.getByLabel('Upper right (18–14)').selectOption('3*');
  // The server evaluates the rule after the autosave.
  await expect(page.getByRole('region', { name: 'Blood pressure check' }).getByText('Very high blood pressure (188/114 mmHg)')).toBeVisible({ timeout: 10_000 });

  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');

  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('button', { name: 'SOAP note' }).click();
  const soap = page.getByRole('region', { name: 'SOAP note' });
  await expect(soap.getByRole('region', { name: 'Objective' })).toContainText('BP 188/114 mmHg, pulse 92/min');
  await expect(soap.getByRole('region', { name: 'Objective' })).toContainText('Tongue: Non-healing ulcer 4 mm, left lateral border');
  await expect(soap.getByRole('region', { name: 'Assessment' })).toContainText('Dental caries');

  const acks = page.getByRole('region', { name: 'Safety acknowledgements' });
  await acks.getByLabel(/Reason for proceeding: Very high blood pressure/).fill('Rechecked 150/92 after rest; emergency pain relief only (synthetic)');
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();

  // Signed: the examination is read-only and appears in the timeline summary of the visit.
  await steps.getByRole('link', { name: /Examination/ }).click();
  await expect(page.getByLabel('Systolic (mmHg)')).toBeDisabled();
  await page.getByRole('link', { name: 'Full patient record' }).click();
  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  await expect(timeline.getByText('Vital signs: BP 188/114 mmHg, pulse 92/min')).toBeVisible();
  await expect(timeline.getByText('BPE: 3* – – / – – –')).toBeVisible();
  await signOut(page);
});
