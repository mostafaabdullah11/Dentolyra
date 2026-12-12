import { expect, test, type Locator, type Page } from '@playwright/test';
import { LAYLA, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

/** Draws a signature-like stroke with the real mouse on the canvas. */
async function sign(page: Page, pad: Locator) {
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height * 0.6);
  await page.mouse.down();
  for (const [dx, dy] of [[60, -30], [110, 20], [170, -25], [240, 15], [300, -10]] as const) await page.mouse.move(box.x + 30 + dx, box.y + box.height * 0.6 + dy, { steps: 4 });
  await page.mouse.up();
}

test('a phased plan with two options is presented, signed by the patient on screen and carried out in a visit', async ({ page }) => {
  test.setTimeout(150_000);
  const patient = await patientWithDoctorToday(`Plan Check ${Date.now().toString().slice(-5)}`);
  await staffSignIn(page, LAYLA);

  // Create the plan from the patient record.
  await page.goto(`/doctor/patients/${patient.id}`);
  await page.getByRole('button', { name: 'Treatment plans' }).click();
  await page.getByLabel('New treatment plan').fill('Lower left molar');
  await page.getByRole('button', { name: 'Create plan' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Lower left molar' })).toBeVisible();

  const first = page.getByRole('region', { name: 'Option 1' });
  await first.getByLabel('Option title').fill('Save the tooth');
  await first.getByLabel('Benefits').fill('Keeps the natural tooth.');
  await first.getByRole('button', { name: 'Add item' }).click();
  const rct = first.getByRole('group', { name: 'Save the tooth item 1' });
  await rct.getByLabel('Procedure').selectOption('Root canal evaluation');
  await rct.getByLabel('Tooth', { exact: true }).selectOption('36');
  await rct.getByLabel('Phase').selectOption('2');
  await rct.getByLabel('Priority').selectOption('High');
  await first.getByRole('button', { name: 'Add item' }).click();
  await first.getByRole('group', { name: 'Save the tooth item 2' }).getByLabel('Procedure').selectOption('Crown planning');

  await page.getByRole('button', { name: 'Add an alternative' }).click();
  const second = page.getByRole('region', { name: 'Option 2' });
  await second.getByLabel('Option title').fill('Remove the tooth');
  await second.getByRole('button', { name: 'Add item' }).click();
  const ext = second.getByRole('group', { name: 'Remove the tooth item 1' });
  await ext.getByLabel('Procedure').selectOption('Simple extraction');
  await ext.getByLabel('Tooth', { exact: true }).selectOption('36');
  await page.getByRole('button', { name: 'Present to patient' }).click();

  // Presented: side-by-side comparison, frozen.
  await expect(page.getByText('Awaiting decision')).toBeVisible();
  const removeCard = page.getByRole('region', { name: 'Option: Remove the tooth' });
  await expect(removeCard.getByText(/Includes invasive or surgical care: Simple extraction/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Option: Save the tooth' }).getByText('Disease control')).toBeVisible();

  // The patient decides and signs on the screen.
  await page.getByRole('button', { name: 'Record patient decision' }).click();
  const dialog = page.getByRole('dialog', { name: 'Patient decision' });
  await dialog.getByText('Save the tooth', { exact: true }).click();
  await expect(dialog.getByLabel('Consent statement')).toContainText(`I accept "Save the tooth"`);
  await dialog.getByLabel('Benefits and risks of the proposed treatment').check();
  await dialog.getByLabel('Alternatives, including no treatment').check();
  await dialog.getByLabel('The patient’s questions were answered').check();
  await expect(dialog.getByRole('button', { name: 'Record consent' })).toBeDisabled();
  await sign(page, dialog.getByRole('img', { name: /Signature: sign here/ }));
  await dialog.getByRole('button', { name: 'Record consent' }).click();
  await expect(page.getByText('Record unchanged since signing')).toBeVisible();
  await expect(page.getByRole('img', { name: `Signature of ${patient.fullName}` })).toBeVisible();
  await expect(page.getByText('0 of 2 items done')).toBeVisible();

  // Carry out the first item in today's visit.
  await page.goto('/doctor');
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'No known allergies' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  await steps.getByRole('link', { name: /Treatment/ }).click();
  const fromPlan = page.getByRole('region', { name: 'Accepted treatment plan' });
  await fromPlan.getByRole('checkbox', { name: /Root canal evaluation/ }).check();
  await expect(page.getByText('from the accepted treatment plan')).toBeVisible();
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();

  // Progress comes from the signed visit; the timeline records the decision.
  await page.goto(`/doctor/patients/${patient.id}`);
  const timeline = page.getByRole('list', { name: 'Patient timeline' });
  await expect(timeline.getByText('Treatment plan accepted: Save the tooth')).toBeVisible();
  await page.getByRole('button', { name: 'Treatment plans' }).click();
  await expect(page.getByRole('list', { name: 'Treatment plans' }).getByText('1 of 2 items done')).toBeVisible();
  await page.getByRole('link', { name: 'Lower left molar' }).click();
  await expect(page.getByRole('region', { name: 'Option: Save the tooth' }).getByText(/^Done/)).toBeVisible();

  // The patient later phones to withdraw consent: recorded permanently, remaining work stops, done work stays.
  await page.getByRole('button', { name: 'Record consent withdrawal' }).click();
  const withdraw = page.getByRole('dialog', { name: 'Withdrawal of consent' });
  await expect(withdraw.getByText(/1 of 2 items are done\. The remaining item will stop appearing in visits/)).toBeVisible();
  await withdraw.getByRole('button', { name: 'By phone' }).click();
  await withdraw.getByLabel(/Reason given/).fill('Prefers to continue care closer to home.');
  await withdraw.getByLabel('The consequences of stopping or delaying treatment were explained').check();
  await withdraw.getByRole('button', { name: 'Record withdrawal' }).click();
  await expect(page.getByText('Consent withdrawal recorded. The remaining items no longer appear in visits.')).toBeVisible();
  await expect(page.getByText('Consent was withdrawn', { exact: true })).toBeVisible();
  await expect(page.getByText('Record unchanged since it was made')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record consent withdrawal' })).toHaveCount(0);
  await page.goto(`/doctor/patients/${patient.id}`);
  await expect(page.getByRole('list', { name: 'Patient timeline' }).getByText('Consent withdrawn: Lower left molar')).toBeVisible();
  await signOut(page);
});
