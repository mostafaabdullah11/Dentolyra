import { expect, test, type Page } from '@playwright/test';
import { LAYLA, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

/**
 * E2E 15 — Phase 3 unified chart: several surface conditions per tooth, one-click treatment step, signed history
 * replayed in the next visit (a filling covers the caries it treats), and the chart compared between two visits.
 */
async function startVisit(page: Page, fullName: string) {
  await page.goto('/doctor');
  await page.getByRole('row', { name: new RegExp(fullName) }).filter({ has: page.getByRole('button', { name: /Start visit|Continue visit/ }) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(fullName)).toBeVisible();
}

async function prepareAndOpenChart(page: Page, firstVisit: boolean) {
  if (firstVisit) {
    await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
    await page.getByRole('radio', { name: 'No known allergies' }).click();
    await page.getByRole('button', { name: 'Save history' }).click();
  }
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  await steps.getByRole('link', { name: /Dental chart/ }).click();
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  return steps;
}

async function addEntry(page: Page, tooth: number, condition: string, surfaces: string[], status?: string, material?: string) {
  await page.getByLabel('Selected tooth').selectOption(String(tooth));
  await page.getByRole('button', { name: condition, exact: true }).click();
  for (const s of surfaces) await page.getByRole('group', { name: `Surfaces of tooth ${tooth}` }).getByRole('button', { name: s }).click();
  if (status) await page.getByRole('group', { name: 'Status' }).getByRole('button', { name: status }).click();
  if (material) await page.getByLabel('Material (optional)').selectOption(material);
  await page.getByRole('button', { name: 'Add to chart' }).click();
}

async function sign(page: Page, steps: ReturnType<Page['getByRole']>) {
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(/Draft saved/)).toBeVisible({ timeout: 15_000 });
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();
}

test('several conditions per tooth, replayed in the next visit and compared over time', async ({ page }) => {
  test.setTimeout(180_000);
  const patient = await patientWithDoctorToday(`Chart Flow ${Date.now().toString().slice(-5)}`);
  await staffSignIn(page, LAYLA);

  // ---- Visit 1: baseline chart -------------------------------------------------------------------
  await startVisit(page, patient.fullName);
  let steps = await prepareAndOpenChart(page, true);
  await addEntry(page, 46, 'Caries', ['Mesial', 'Occlusal', 'Distal']);
  await addEntry(page, 46, 'Filling', ['Mesial', 'Occlusal'], 'Planned', 'Composite');
  await addEntry(page, 36, 'Crown', [], 'Planned', 'Zirconia');
  const grid = page.getByRole('grid', { name: /Adult dental chart/ });
  await expect(grid.getByRole('button', { name: /^Tooth 46 .*Caries \(MOD\) \(today\); Filling \(MO, Composite\), planned \(today\)/ })).toBeVisible();
  // One click turns the planned filling into a treatment step (no double entry).
  await page.getByRole('button', { name: 'Add Composite restoration on tooth 46 to treatment' }).click();
  await steps.getByRole('link', { name: /Treatment/ }).click();
  await expect(page.getByRole('checkbox', { name: 'Share Composite restoration with patient' })).toBeVisible();
  await sign(page, steps);

  // ---- Visit 2 (same day): the signed chart is the starting point ---------------------------------
  await patientWithDoctorToday(patient.fullName, 'Dr. Layla Ahmed', patient);
  await startVisit(page, patient.fullName);
  steps = await prepareAndOpenChart(page, false);
  await page.getByLabel('Selected tooth').selectOption('46');
  const tooth46 = page.getByRole('region', { name: 'Chart of tooth 46' });
  await expect(tooth46.getByText('Caries (MOD)')).toBeVisible();
  await expect(tooth46.getByText('Filling (MO, Composite), planned')).toBeVisible();
  await addEntry(page, 46, 'Filling', ['Mesial', 'Occlusal'], 'Done today', 'Composite');
  // The filling fulfils the plan and covers the caries on M and O; distal caries remains.
  await expect(tooth46.getByText('Filling (MO, Composite), done')).toBeVisible();
  await expect(tooth46.getByText('Caries (D)')).toBeVisible();
  await expect(tooth46.getByText('Filling (MO, Composite), planned')).toHaveCount(0);
  await sign(page, steps);

  // ---- Record: compare the chart after visit 1 and after visit 2 ----------------------------------
  await page.getByRole('link', { name: 'Full patient record' }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Dental chart' }).click();
  await expect(page.getByLabel('Chart after')).toHaveValue('1');
  const changes = page.getByRole('region', { name: 'Changes between the two visits' });
  await expect(changes.getByText('Tooth 46')).toBeVisible();
  await expect(changes.getByText('+ Filling (MO, Composite), done')).toBeVisible();
  await expect(changes.getByText('+ Caries (D)')).toBeVisible();
  await expect(changes.getByText('− Caries (MOD)')).toBeVisible();
  await expect(changes.getByText('− Filling (MO, Composite), planned')).toBeVisible();
  await expect(page.getByRole('grid', { name: /dental chart/ })).toHaveCount(2);
  await page.getByLabel('Compare with').selectOption('');
  await expect(page.getByRole('grid', { name: /dental chart/ })).toHaveCount(1);
  await signOut(page);
});
