import { expect, test } from '@playwright/test';
import { LAYLA, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

test('terminology edits reach the visit, and high safety alerts need a documented reason to sign', async ({ page }) => {
  test.setTimeout(120_000);
  const patient = await patientWithDoctorToday(`Safety Check ${Date.now().toString().slice(-5)}`);
  const procedure = `Pulpotomy ${Date.now().toString().slice(-4)}`;

  // The clinical lead adds a procedure to the configurable terminology.
  await staffSignIn(page, LAYLA);
  await page.getByRole('link', { name: 'Terminology' }).click();
  await expect(page.getByRole('heading', { name: 'Clinical terminology' })).toBeVisible();
  await page.getByLabel('New term').fill(procedure);
  await page.getByRole('button', { name: 'Add term' }).click();
  await expect(page.getByRole('cell', { name: procedure, exact: true })).toBeVisible();

  // Visit: record a penicillin allergy and a current anticoagulant.
  await page.getByRole('link', { name: 'Today' }).first().click();
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'Has allergies' }).click();
  await page.getByRole('button', { name: 'Penicillin' }).click();
  await page.getByLabel('Medicine', { exact: true }).fill('Warfarin');
  await page.getByLabel('Dose', { exact: true }).fill('3 mg');
  await page.getByLabel('How often').fill('Once daily');
  await page.getByRole('button', { name: 'Add medicine' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await expect(page.getByRole('region', { name: 'Safety checks' }).getByText('Bleeding risk')).toBeVisible();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();

  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');

  // The new term is offered; an invasive procedure performed today raises the bleeding alert to high.
  await steps.getByRole('link', { name: /Treatment/ }).click();
  await expect(page.getByLabel('Treatment / next step').getByRole('option', { name: procedure })).toBeAttached();
  await page.getByLabel('Treatment / next step').selectOption('Simple extraction');
  await page.getByLabel('Tooth (if applicable)').selectOption('48');
  await page.getByRole('checkbox', { name: /Performed during this visit/ }).check();
  await page.getByRole('button', { name: 'Add to plan' }).click();

  await steps.getByRole('link', { name: /Prescription/ }).click();
  await page.getByLabel('Medication').fill('Amoxicillin 500 mg');
  await page.getByLabel('Instructions').fill('One capsule three times daily for 5 days');
  await page.getByRole('button', { name: 'Add to prescription' }).click();
  await expect(page.getByRole('region', { name: 'Safety checks' }).getByText(/conflicts with a recorded allergy \(Penicillin\)/)).toBeVisible({ timeout: 10_000 });

  // Review & sign: both high alerts need a reason before the sign button works.
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  const acks = page.getByRole('region', { name: 'Safety acknowledgements' });
  await expect(acks.getByText('Bleeding risk', { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  const sign = page.getByRole('button', { name: 'Sign & finalize visit' });
  await expect(sign).toBeDisabled();
  await acks.getByLabel(/Reason for proceeding: Amoxicillin/).fill('Allergy label disproved by specialist testing (synthetic)');
  await acks.getByLabel(/Reason for proceeding: Bleeding risk/).fill('INR 2.1 checked today; local haemostasis used (synthetic)');
  await sign.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();
  const kept = page.getByRole('region', { name: 'Safety alerts acknowledged at signing' });
  await expect(kept.getByText('Reason: INR 2.1 checked today; local haemostasis used (synthetic)')).toBeVisible();

  // The unified timeline on the record shows the visit, what it contained, the override and the history change.
  await page.getByRole('link', { name: 'Full patient record' }).click();
  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  await expect(timeline.getByText('Prescribed: Amoxicillin 500 mg')).toBeVisible();
  await expect(timeline.getByText('Performed: Simple extraction (tooth 48)')).toBeVisible();
  await expect(timeline.getByText('Safety alert acknowledged: Bleeding risk')).toBeVisible();
  await expect(timeline.getByText('Medicines: Warfarin · 3 mg · Once daily')).toBeVisible();
  await page.getByRole('group', { name: 'Show event types' }).getByRole('button', { name: /Appointments/ }).click();
  await expect(timeline.getByText('Checked in')).toBeVisible();
  await expect(timeline.getByText('Prescribed: Amoxicillin 500 mg')).toHaveCount(0);
  await signOut(page);
});
