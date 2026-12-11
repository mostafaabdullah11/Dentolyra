import { expect, test } from '@playwright/test';
import { LAYLA, OMAR, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

test('a clinic template pre-fills the visit without overwriting, the visit is saved as a personal template, and personal templates stay private', async ({ page }) => {
  test.setTimeout(120_000);
  const suffix = Date.now().toString().slice(-5);
  const patient = await patientWithDoctorToday(`Template Check ${suffix}`);
  const mine = `Lower molar extraction ${suffix}`;

  await staffSignIn(page, LAYLA);
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  // The doctor has already chosen a severity and the tooth: the template must keep the one and use the other.
  await page.getByRole('radio', { name: 'Moderate' }).click();
  await page.getByLabel('4. Tooth / affected area').selectOption('46');

  await page.getByRole('button', { name: 'Templates' }).click();
  const dialog = page.getByRole('dialog', { name: 'Visit templates' });
  await dialog.getByLabel('Search templates').fill('extraction');
  await dialog.getByRole('list', { name: 'Templates' }).getByRole('button', { name: /Simple extraction with aftercare/ }).click();
  const preview = dialog.getByRole('region', { name: 'Template preview' });
  await expect(preview.getByText('Treatment: 1 step')).toBeVisible();
  await expect(preview.getByText('Severity: your choice “Moderate” is kept (template: Severe)')).toBeVisible();
  await expect(preview.getByText(/Check each prescribed medicine against this patient’s allergies/)).toBeVisible();
  await preview.getByRole('button', { name: 'Apply template' }).click();
  await expect(page.getByText('“Simple extraction with aftercare” applied — review every entry before signing')).toBeVisible();
  await expect(page.getByText(/Draft saved/)).toBeVisible({ timeout: 10_000 });

  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('button', { name: 'SOAP note' }).click();
  const soap = page.getByRole('region', { name: 'SOAP note' });
  await expect(soap.getByRole('region', { name: 'Assessment' })).toContainText('Pulpal condition');
  await expect(soap.getByRole('region', { name: 'Assessment' })).toContainText('Moderate');
  await expect(soap.getByRole('region', { name: 'Plan' })).toContainText('Performed: Simple extraction (tooth 46)');
  await expect(soap.getByRole('region', { name: 'Plan' })).toContainText('Paracetamol 500 mg');
  // The invasive step still goes through the rule-based safety checks; nothing is signed automatically.
  await expect(page.getByRole('heading', { level: 1, name: 'Patient visit' })).toBeVisible();

  // Save this visit as a personal template.
  await page.getByRole('button', { name: 'Templates' }).click();
  await dialog.getByRole('button', { name: 'Save this visit as a template' }).click();
  await dialog.getByLabel('Template name').fill(mine);
  await dialog.getByRole('group', { name: 'Who can use it' }).getByRole('button', { name: 'Only me' }).click();
  await dialog.getByRole('button', { name: 'Save template' }).click();
  await expect(page.getByText(`Template “${mine}” saved`)).toBeVisible();

  // Manage: the new template is listed with its scope; usage of the clinic template was recorded.
  await page.goto('/doctor/templates');
  const table = page.getByRole('table', { name: 'Visit templates' });
  await expect(table.getByRole('row', { name: new RegExp(mine) })).toContainText('Only me');
  await expect(table.getByRole('row', { name: /Simple extraction with aftercare/ })).toContainText('×');
  await table.getByRole('button', { name: `Archive ${mine}` }).click();
  await expect(page.getByText(`“${mine}” archived`)).toBeVisible();
  await expect(table.getByRole('row', { name: new RegExp(mine) })).toHaveCount(0);
  await page.getByRole('button', { name: /Archived \(/ }).click();
  await table.getByRole('button', { name: `Restore ${mine}` }).click();
  await expect(page.getByText(`“${mine}” restored`)).toBeVisible();
  await signOut(page);

  // Another doctor sees the clinic templates but not Layla's personal one, and cannot edit clinic templates.
  await staffSignIn(page, OMAR);
  await page.goto('/doctor/templates');
  const omarTable = page.getByRole('table', { name: 'Visit templates' });
  await expect(omarTable.getByRole('row', { name: /Simple extraction with aftercare/ })).toContainText('managed by the clinical lead');
  await expect(omarTable.getByText(mine)).toHaveCount(0);
  await signOut(page);
});
