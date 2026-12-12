import { expect, test } from '@playwright/test';
import { LAYLA, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

test('a signed visit prints a QR-verifiable prescription and summary; an amendment marks the old printout as changed', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const patient = await patientWithDoctorToday(`Print Check ${Date.now().toString().slice(-5)}`);
  await staffSignIn(page, LAYLA);

  // Document and sign a visit with a prescription.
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
  await steps.getByRole('link', { name: /Prescription/ }).click();
  await page.getByLabel('Medication').fill('Paracetamol 500 mg (sample)');
  await page.getByLabel('Instructions').fill('One tablet every 6 hours if needed, at most 4 a day');
  await page.getByRole('button', { name: 'Add to prescription' }).click();
  await expect(page.getByRole('link', { name: 'Print prescription' })).toHaveCount(0); // not before signing
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();

  // Print the prescription: bilingual, with a verification code and QR.
  await page.getByRole('link', { name: 'Print prescription' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Prescription · وصفة طبية');
  await expect(page.getByRole('list', { name: 'Prescribed medicines' })).toContainText('Paracetamol 500 mg (sample)');
  await expect(page.getByText('Not valid for dispensing or treatment', { exact: false })).toBeVisible();
  const rxCode = (await page.locator('.print-code').textContent())!.trim();
  expect(rxCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await expect(page.getByRole('img', { name: `Verification QR code for ${rxCode}` })).toBeVisible();

  // Printing the same content again reuses the same code.
  await page.reload();
  await expect(page.locator('.print-code')).toHaveText(rxCode);

  // In print media the toolbar disappears; only the paper remains.
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.print-toolbar')).toBeHidden();
  await expect(page.locator('article.print-doc')).toBeVisible();
  await page.emulateMedia({ media: 'screen' });

  // The visit summary gets its own code.
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('link', { name: 'Print summary' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Visit summary');
  await expect(page.getByRole('region', { name: 'SOAP note' })).toBeVisible();
  const summaryCode = (await page.locator('.print-code').textContent())!.trim();
  expect(summaryCode).not.toBe(rxCode);

  // Anyone (for example a pharmacist) can check the code without signing in, and sees initials only.
  const anon = await browser.newContext();
  const pharmacy = await anon.newPage();
  await pharmacy.goto(`/verify/${rxCode}`);
  await expect(pharmacy.getByText('Matches the clinic’s record')).toBeVisible();
  // Nothing about the patient or the medicines is shown; details from the paper can be confirmed.
  await expect(pharmacy.getByText('Paracetamol', { exact: false })).toHaveCount(0);
  await expect(pharmacy.getByText(patient.fullName)).toHaveCount(0);
  await pharmacy.getByLabel('A medicine').fill('Paracetamol 500 mg');
  await pharmacy.getByRole('button', { name: 'Confirm' }).click();
  await expect(pharmacy.getByText('Matches', { exact: true })).toBeVisible();
  await pharmacy.getByLabel('Detail', { exact: true }).selectOption('patient');
  await pharmacy.getByLabel('Patient’s full name').fill(patient.fullName);
  await pharmacy.getByRole('button', { name: 'Confirm' }).click();
  await expect(pharmacy.getByText(`“${patient.fullName}” matches the printed record.`)).toBeVisible();

  // An amendment changes the summary: the old printout now reads as changed; a reprint gets a new code.
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByLabel('Reason for amendment').fill('Late entry');
  await page.getByLabel('Amendment', { exact: true }).fill('Patient reported the pain started two days ago.');
  await page.getByRole('button', { name: 'Add dated amendment' }).click();
  await expect(page.getByText(/Late entry — Patient reported/)).toBeVisible();

  await pharmacy.goto(`/verify/${summaryCode}`);
  await expect(pharmacy.getByText('The record has changed since printing')).toBeVisible();
  await pharmacy.goto(`/verify/${rxCode}`);
  await expect(pharmacy.getByText('Matches the clinic’s record')).toBeVisible(); // the medicines did not change

  await page.getByRole('link', { name: 'Print summary' }).click();
  await expect(page.getByText(/Patient reported the pain started two days ago/)).toBeVisible();
  await expect(page.locator('.print-code')).not.toHaveText(summaryCode);

  // A mistyped code is reported, and the reader can type the right one.
  await pharmacy.goto('/verify/ZZZZZZZZZZZZ');
  await expect(pharmacy.getByText('Unknown code')).toBeVisible();
  await pharmacy.getByLabel('Document code').fill(rxCode.toLowerCase());
  await pharmacy.getByRole('button', { name: 'Check' }).click();
  await expect(pharmacy.getByText('Matches the clinic’s record')).toBeVisible();
  await anon.close();
  await page.goto("/doctor");
  await signOut(page);
});
