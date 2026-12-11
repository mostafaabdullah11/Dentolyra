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
let planUrl = "";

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

test('phase 2 treatment plan screenshots', async ({ page }) => {
  test.setTimeout(300_000);
  const patient = await patientWithDoctorToday('Yara Nabil');
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(LAYLA);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);
  await page.goto(`/doctor/patients/${patient.id}`);
  await page.getByRole('button', { name: 'Treatment plans' }).click();
  await page.getByLabel('New treatment plan').fill('Lower left first molar');
  await page.getByRole('button', { name: 'Create plan' }).click();
  await page.waitForURL(/\/doctor\/plans\//);
  planUrl = new URL(page.url()).pathname;
  await page.getByLabel('Explanation for the patient (optional)').fill('The lower left first molar has deep decay close to the nerve. There are two reasonable ways to treat it.');

  const fill = async (region: string, title: string, benefits: string, risks: string, items: [string, string, string, string][]) => {
    const r = page.getByRole('region', { name: region });
    await r.getByLabel('Option title').fill(title);
    await r.getByLabel('Benefits').fill(benefits);
    await r.getByLabel('Risks and considerations').fill(risks);
    for (const [i, [procedure, tooth, phase, priority]] of items.entries()) {
      await r.getByRole('button', { name: 'Add item' }).click();
      const g = r.getByRole('group', { name: `${title} item ${i + 1}` });
      await g.getByLabel('Procedure').selectOption(procedure);
      await g.getByLabel('Tooth', { exact: true }).selectOption(tooth);
      await g.getByLabel('Phase').selectOption(phase);
      await g.getByLabel('Priority').selectOption(priority);
    }
  };
  await fill('Option 1', 'Save the tooth', 'Keeps the natural tooth and chewing on that side.', 'Several visits; a small chance the root canal needs retreatment.', [
    ['Cleaning / scaling', '36', '2', 'High'],
    ['Root canal evaluation', '36', '2', 'High'],
    ['Crown planning', '36', '3', 'Routine'],
    ['Preventive follow-up', '36', '4', 'Elective'],
  ]);
  await page.getByRole('button', { name: 'Add an alternative' }).click();
  await fill('Option 2', 'Remove the tooth', 'Fewer visits; removes the source of pain quickly.', 'Leaves a gap; neighbouring teeth may drift without a replacement.', [
    ['Simple extraction', '36', '1', 'Urgent'],
    ['Preventive follow-up', '36', '4', 'Routine'],
  ]);
  await page.getByRole('region', { name: 'Option 1' }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot(page, 'treatment-plan-editor-two-options');
  await page.getByRole('button', { name: 'Present to patient' }).click();
  await expect(page.getByText('Awaiting decision')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'treatment-plan-options-compared');

  await page.getByRole('button', { name: 'Record patient decision' }).click();
  const dialog = page.getByRole('dialog', { name: 'Patient decision' });
  for (const l of ['Benefits and risks of the proposed treatment', 'Alternatives, including no treatment', 'The patient’s questions were answered']) await dialog.getByLabel(l).check();
  const pad = dialog.getByRole('img', { name: /Signature: sign here/ });
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 110);
  await page.mouse.down();
  for (const [dx, dy] of [[30, -50], [60, 10], [95, -45], [130, 5], [170, -30], [210, 0], [250, -35], [300, -5]] as const) await page.mouse.move(box.x + 40 + dx, box.y + 110 + dy, { steps: 6 });
  await page.mouse.up();
  await shot(page, 'consent-signed-on-screen');
  await dialog.getByRole('button', { name: 'Record consent' }).click();
  await expect(page.getByText('Record unchanged since signing')).toBeVisible();
  await page.getByRole('heading', { name: 'Consent to treatment' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'consent-record-with-integrity-check');

  await page.goto('/doctor');
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: /Treatment/ }).click();
  await page.getByRole('region', { name: 'Accepted treatment plan' }).getByRole('checkbox', { name: /Cleaning \/ scaling/ }).check();
  await expect(page.getByText('from the accepted treatment plan')).toBeVisible();
  await shot(page, 'visit-carries-out-accepted-plan-items');
});

test('phase 2 printing and verification screenshots', async ({ page, browser }) => {
  test.setTimeout(300_000);
  // Finishes Yara's visit from the plan scenario (it already carries out an accepted plan item).
  const patient = { fullName: 'Yara Nabil' };
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(LAYLA);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);

  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('link', { name: 'Continue visit' }).click();
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'No known allergies' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Pulpal condition');
  await steps.getByRole('link', { name: /Treatment/ }).click();
  await page.getByRole('region', { name: 'Accepted treatment plan' }).getByRole('checkbox', { name: /Cleaning \/ scaling/ }).check();
  await steps.getByRole('link', { name: /Prescription/ }).click();
  for (const [med, how] of [
    ['Ibuprofen 400 mg (sample)', 'One tablet after meals three times a day for 3 days'],
    ['Paracetamol 500 mg (sample)', 'One or two tablets every 6 hours if needed, at most 8 a day'],
  ]) {
    await page.getByLabel('Medication').fill(med);
    await page.getByLabel('Instructions').fill(how);
    await page.getByRole('button', { name: 'Add to prescription' }).click();
  }
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();
  await shot(page, 'signed-visit-print-actions');

  await page.getByRole('link', { name: 'Print prescription' }).click();
  await expect(page.getByRole('img', { name: /Verification QR code/ })).toBeVisible();
  const rxCode = (await page.locator('.print-code').textContent())!.trim();
  await shot(page, 'printable-bilingual-prescription-with-qr', true);

  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('link', { name: 'Print summary' }).click();
  await expect(page.getByRole('region', { name: 'SOAP note' })).toBeVisible();
  const summaryCode = (await page.locator('.print-code').textContent())!.trim();
  await shot(page, 'printable-visit-summary', true);

  const anon = await browser.newContext({ viewport: page.viewportSize()! });
  const pharmacy = await anon.newPage();
  await pharmacy.goto(`/verify/${rxCode}`);
  await expect(pharmacy.getByText('Matches the clinic’s record')).toBeVisible();
  await shot(pharmacy, 'public-check-matches-record');

  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByLabel('Reason for amendment').fill('Late entry');
  await page.getByLabel('Amendment', { exact: true }).fill('Pain wakes the patient at night; reassess pulp vitality at review.');
  await page.getByRole('button', { name: 'Add dated amendment' }).click();
  await expect(page.getByText(/Late entry — Pain wakes/)).toBeVisible();
  await pharmacy.goto(`/verify/${summaryCode}`);
  await expect(pharmacy.getByText('The record has changed since printing')).toBeVisible();
  await shot(pharmacy, 'public-check-record-changed');
  await anon.close();

  if (planUrl) {
    await page.goto(planUrl);
    await page.getByRole('link', { name: 'Print plan' }).click();
    await expect(page.getByRole('img', { name: /Signature of/ })).toBeVisible();
    await shot(page, 'printable-treatment-plan-with-consent', true);
  }
});
