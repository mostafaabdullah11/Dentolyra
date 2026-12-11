import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYLA, STAFF_PASSWORD, patientWithDoctorToday } from '../e2e/helpers';

/**
 * Phase 2 (clinical information system) screenshots, captured from the real system on the isolated stack.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase2.spec.ts
 * Output: docs/screenshots/phase-2/*.png
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-2');
let n = 0;

async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForTimeout(400);
  n += 1;
  await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`), fullPage, animations: 'disabled' });
}

test('phase 2 screenshots', async ({ page }) => {
  test.setTimeout(300_000);
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.rmSync(path.join(OUT, f));
  const patient = await patientWithDoctorToday('Nadia Farouk');

  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(LAYLA);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);

  // ---- Configurable terminology ----
  await page.getByRole('link', { name: 'Terminology' }).click();
  await page.getByLabel('List').selectOption('Medication');
  await expect(page.getByRole('cell', { name: 'Warfarin', exact: true })).toBeVisible();
  await shot(page, 'terminology-medicines-with-safety-flags', true);

  // ---- Medical history with current medicines, and rule-based safety checks ----
  await page.goto('/doctor');
  await page.getByRole('row', { name: /Nadia Farouk/ }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'Has allergies' }).click();
  await page.getByRole('button', { name: 'Penicillin' }).click();
  await page.getByRole('button', { name: 'Hypertension' }).click();
  for (const [name, dose, often] of [['Warfarin', '3 mg', 'Once daily'], ['Amlodipine', '5 mg', 'Once daily']]) {
    await page.getByLabel('Medicine', { exact: true }).fill(name);
    await page.getByLabel('Dose', { exact: true }).fill(dose);
    await page.getByLabel('How often').fill(often);
    await page.getByRole('button', { name: 'Add medicine' }).click();
  }
  await shot(page, 'medical-history-current-medicines');
  await page.getByRole('button', { name: 'Save history' }).click();
  await expect(page.getByRole('region', { name: 'Safety checks' }).getByText('Bleeding risk')).toBeVisible();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  await shot(page, 'visit-safety-checks-rule-based');

  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  await steps.getByRole('link', { name: /Treatment/ }).click();
  await page.getByLabel('Treatment / next step').selectOption('Simple extraction');
  await page.getByLabel('Tooth (if applicable)').selectOption('38');
  await page.getByRole('checkbox', { name: /Performed during this visit/ }).check();
  await page.getByRole('button', { name: 'Add to plan' }).click();
  await steps.getByRole('link', { name: /Prescription/ }).click();
  await page.getByLabel('Medication').fill('Amoxicillin 500 mg');
  await page.getByLabel('Instructions').fill('One capsule three times daily for 5 days');
  await page.getByRole('button', { name: 'Add to prescription' }).click();
  await expect(page.getByRole('region', { name: 'Safety checks' }).getByText(/conflicts with a recorded allergy/)).toBeVisible({ timeout: 10_000 });
  await shot(page, 'prescription-allergy-conflict-alert');

  await steps.getByRole('link', { name: /Review & sign/ }).click();
  const acks = page.getByRole('region', { name: 'Safety acknowledgements' });
  await acks.getByLabel(/Reason for proceeding: Amoxicillin/).fill('Penicillin label removed after allergy testing (synthetic)');
  await acks.getByLabel(/Reason for proceeding: Bleeding risk/).fill('INR 2.1 today; sutures and haemostatic agent used (synthetic)');
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  await acks.scrollIntoViewIfNeeded();
  await shot(page, 'sign-requires-safety-acknowledgement');
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('region', { name: 'Safety alerts acknowledged at signing' })).toBeVisible();
  await shot(page, 'signed-visit-acknowledged-alerts');

  await page.goto(`/doctor/patients/${patient.id}`);
  await expect(page.getByRole('region', { name: 'Medical safety checks' })).toBeVisible();
  await shot(page, 'patient-record-medicines-and-safety', true);

  // Unified timeline: everything in one place, then filtered to medical-history changes.
  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  await expect(timeline.getByText('Safety alert acknowledged: Bleeding risk')).toBeVisible();
  await page.getByRole('heading', { name: 'Patient timeline' }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot(page, 'unified-patient-timeline');
  const filters = page.getByRole('group', { name: 'Show event types' });
  await filters.getByRole('button', { name: /Medical history/ }).click();
  await filters.getByRole('button', { name: /Safety/ }).click();
  await page.getByRole('heading', { name: 'Patient timeline' }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot(page, 'timeline-filtered-history-and-safety');
});

test('phase 2 examination and SOAP screenshots', async ({ page }) => {
  test.setTimeout(300_000);
  const patient = await patientWithDoctorToday('Karim Mansour');
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(LAYLA);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'No known allergies' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();

  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Examination/ }).click();
  await page.getByLabel('Systolic (mmHg)').fill('184');
  await page.getByLabel('Diastolic (mmHg)').fill('112');
  await page.getByLabel('Pulse (per min)').fill('88');
  await page.getByLabel('Facial symmetry').selectOption('Normal');
  await page.getByLabel('TMJ').selectOption('Clicking');
  await page.getByLabel('Lymph nodes').selectOption('Normal');
  await page.getByLabel('Maximum opening (mm)').fill('44');
  await page.getByRole('group', { name: 'Tongue finding' }).getByRole('button', { name: 'Abnormal' }).click();
  await page.getByLabel('Describe tongue finding').fill('Non-healing ulcer 4 mm, left lateral border (synthetic)');
  await page.getByRole('button', { name: 'Mark remaining sites normal' }).click();
  await page.getByRole('group', { name: 'Oral hygiene' }).getByRole('button', { name: 'Fair' }).click();
  for (const [label, code] of [['Upper right (18–14)', '3*'], ['Upper anterior (13–23)', '1'], ['Upper left (24–28)', '2'], ['Lower right (44–48)', '2'], ['Lower anterior (33–43)', '1'], ['Lower left (38–34)', '3']] as const)
    await page.getByLabel(label).selectOption(code);
  await expect(page.getByRole('region', { name: 'Blood pressure check' }).getByText(/Very high blood pressure/)).toBeVisible({ timeout: 10_000 });
  await page.getByRole('heading', { name: 'Examination', exact: true }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot(page, 'structured-examination-with-bp-check');
  await page.getByRole('region', { name: 'Intra-oral soft tissues' }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot(page, 'examination-soft-tissues-and-bpe');

  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  await page.getByRole('radio', { name: 'Moderate' }).click();
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('button', { name: 'SOAP note' }).click();
  await expect(page.getByRole('region', { name: 'SOAP note' })).toBeVisible();
  await page.getByRole('region', { name: 'SOAP note' }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot(page, 'review-as-soap-note');
});

test('phase 2 visit template screenshots', async ({ page }) => {
  test.setTimeout(300_000);
  const patient = await patientWithDoctorToday('Hana Saleh');
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(LAYLA);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('radio', { name: 'Moderate' }).click();
  await page.getByLabel('4. Tooth / affected area').selectOption('46');

  await page.getByRole('button', { name: 'Templates' }).click();
  const dialog = page.getByRole('dialog', { name: 'Visit templates' });
  await dialog.getByRole('list', { name: 'Templates' }).getByRole('button', { name: /Simple extraction with aftercare/ }).click();
  await expect(dialog.getByRole('region', { name: 'Template preview' }).getByText('Treatment: 1 step')).toBeVisible();
  await shot(page, 'template-preview-adds-and-keeps');
  await dialog.getByRole('button', { name: 'Apply template' }).click();
  await expect(page.getByText(/Draft saved/)).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Templates' }).click();
  await dialog.getByRole('button', { name: 'Save this visit as a template' }).click();
  await dialog.getByLabel('Template name').fill('Lower molar extraction');
  await shot(page, 'save-visit-as-template');
  await page.keyboard.press('Escape');

  await page.goto('/doctor/templates');
  await expect(page.getByRole('table', { name: 'Visit templates' })).toBeVisible();
  await shot(page, 'visit-templates-management', true);
  await page.getByRole('button', { name: 'Edit Periodontal review' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit “Periodontal review”' })).toBeVisible();
  await shot(page, 'template-builder');
});
