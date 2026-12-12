import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYLA, STAFF_PASSWORD, patientWithDoctorToday } from '../e2e/helpers';

/**
 * Phase 3a screenshots from the real system: the unified chart in a visit (surfaces, several conditions per tooth,
 * restorations), mixed dentition, phone layout, and the chart compared between two signed visits.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/phase3-chart.spec.ts
 * Output: docs/screenshots/phase-3/*.png
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/phase-3');
let n = 0;

async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForTimeout(400);
  n += 1;
  await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`), fullPage, animations: 'disabled' });
}

async function signIn(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);
}

async function addEntry(page: Page, tooth: number, condition: string, surfaces: string[] = [], status?: string, material?: string) {
  await page.getByLabel('Selected tooth').selectOption(String(tooth));
  await page.getByRole('button', { name: condition, exact: true }).click();
  for (const s of surfaces) await page.getByRole('group', { name: `Surfaces of tooth ${tooth}` }).getByRole('button', { name: s }).click();
  if (status) await page.getByRole('group', { name: 'Status' }).getByRole('button', { name: status }).click();
  if (material) await page.getByLabel('Material (optional)').selectOption(material);
  await page.getByRole('button', { name: 'Add to chart' }).click();
}

test('phase 3a: unified dental chart', async ({ page }) => {
  test.setTimeout(300_000);
  const patient = await patientWithDoctorToday(`Chart Demo ${Date.now().toString().slice(-4)}`);
  await signIn(page, LAYLA);
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Dental chart/ }).click();
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();

  // A realistic mixed picture: pathology, existing work, planned and completed treatment, missing teeth.
  await addEntry(page, 18, 'Missing');
  await addEntry(page, 16, 'Root canal treatment');
  await addEntry(page, 16, 'Crown', [], 'Existing', 'Metal-ceramic');
  await addEntry(page, 14, 'Filling', ['Mesial', 'Occlusal'], 'Existing', 'Amalgam');
  await addEntry(page, 11, 'Caries', ['Mesial']);
  await addEntry(page, 21, 'Periapical lesion');
  await addEntry(page, 21, 'Root canal treatment', [], 'Planned');
  await addEntry(page, 26, 'Implant', [], 'Existing');
  await addEntry(page, 26, 'Crown', [], 'Existing', 'Zirconia');
  await addEntry(page, 37, 'Fissure sealant', ['Occlusal'], 'Done today');
  await addEntry(page, 36, 'Crown', [], 'Planned', 'Zirconia');
  await addEntry(page, 48, 'Extraction', [], 'Planned');
  await addEntry(page, 46, 'Caries', ['Mesial', 'Occlusal', 'Distal']);
  await addEntry(page, 46, 'Filling', ['Mesial', 'Occlusal'], 'Planned', 'Composite');
  await page.getByLabel('Selected tooth').selectOption('46');
  await page.getByRole('button', { name: 'Filling', exact: true }).click();
  await page.getByRole('group', { name: 'Surfaces of tooth 46' }).getByRole('button', { name: 'Distal' }).click();
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(/Draft saved/)).toBeVisible({ timeout: 15_000 });
  await page.locator('.odo').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'visit-chart-2d-surfaces-and-restorations');
  await page.locator('.chart-editor').scrollIntoViewIfNeeded();
  await shot(page, 'visit-chart-editor-surface-picker');
  await page.getByRole('heading', { name: /Recorded this visit/ }).scrollIntoViewIfNeeded();
  await shot(page, 'visit-chart-recorded-today-add-to-treatment');

  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '3D model' }).click();
  await expect(page.locator('.odo3d__canvas canvas')).toBeVisible({ timeout: 20_000 });
  await page.locator('.odo3d').scrollIntoViewIfNeeded();
  await shot(page, 'visit-chart-3d-same-state');

  await page.getByRole('group', { name: 'Dentition' }).getByRole('button', { name: 'Mixed' }).click();
  await page.locator('.odo').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'visit-chart-mixed-dentition');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('group', { name: 'Dentition' }).getByRole('button', { name: 'Permanent' }).click();
  await page.locator('.chart-layout').scrollIntoViewIfNeeded();
  await shot(page, 'phone-chart');
  await page.locator('.chart-editor').scrollIntoViewIfNeeded();
  await shot(page, 'phone-chart-editor');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Seeded patient (synthetic): two signed visits by different doctors, compared in the record.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'nada.karim@dentalclinic.test');
  await page.goto('/doctor/patients');
  await page.getByRole('link', { name: /Maya Hassan/ }).first().click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Dental chart' }).click();
  await expect(page.getByRole('region', { name: 'Changes between the two visits' })).toBeVisible();
  await shot(page, 'record-chart-compare-two-visits', true);
  await page.getByLabel('Compare with').selectOption('');
  await shot(page, 'record-chart-latest-with-open-plan-work');
});
