import { expect, test } from '@playwright/test';
import { LAYLA, SARA, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

/** The drug reference, the interaction check, the check while prescribing and the alerts bell, on the real stack. */

const H = { 'X-Requested-With': 'DentalClinic' };
const run = () => Date.now().toString().slice(-6);

test('one line containing two medicines still displays the serious warning', async ({ page }) => {
  await staffSignIn(page, LAYLA);
  await page.goto('/doctor/medicines');
  const field = page.getByRole('combobox', { name: 'Add a medicine' });
  await field.fill('Ibuprofen and warfarin');
  await field.press('Enter');
  await expect(page.getByText('One serious warning')).toBeVisible();
  await expect(page.getByRole('region', { name: 'What was found' })).toContainText(/bleeding/i);
  await expect(page.getByText('Add one more medicine')).toHaveCount(0);
});

test('a doctor checks a combination by brand names, reads the words of the label and looks a medicine up', async ({ page }) => {
  await staffSignIn(page, LAYLA);
  await page.getByRole('link', { name: 'Medicines' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Medicines' })).toBeVisible();

  // Two brands: one taken from the suggestions with the arrow keys, one typed and confirmed with Enter.
  const field = page.getByRole('combobox', { name: 'Add a medicine' });
  await field.fill('bruf');
  await expect(page.getByRole('option', { name: /Brufen \(Ibuprofen\)/ })).toBeVisible();
  await field.press('ArrowDown');
  await field.press('Enter');
  await field.fill('Marevan');
  await field.press('Enter');
  await expect(page.getByText('One serious warning')).toBeVisible();
  const found = page.getByRole('region', { name: 'What was found' });
  await expect(found.getByText(/Brufen \(Ibuprofen\) \+ Marevan: serious bleeding/)).toBeVisible();
  await found.getByText('What the label says').first().click();
  await expect(found.locator('blockquote').first()).toContainText(/warfarin/i);
  await expect(found.getByRole('link', { name: /Label of/ }).first()).toHaveAttribute('href', /^https:\/\/dailymed\.nlm\.nih\.gov\//);

  // A name that the reference does not have is reported, never passed over.
  await field.fill('Herbal tea extract');
  await field.press('Enter');
  await expect(page.getByText(/The reference does not know: Herbal tea extract\./)).toBeVisible();

  // A misspelled one is a question: it counts as unknown until the doctor answers.
  await field.fill('Augmantin');
  await field.press('Enter');
  await expect(page.getByText(/does not know: Herbal tea extract, Augmantin\./)).toBeVisible();
  await page.getByRole('button', { name: 'Use Augmentin (Amoxicillin + clavulanic acid) instead of Augmantin' }).click();
  await expect(page.getByText(/The reference does not know: Herbal tea extract\./)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Medicines to check' })).toContainText('Augmentin (Amoxicillin + clavulanic acid)');

  // The label of one of them, its interactions, and back to the check with one more medicine.
  await page.getByRole('button', { name: 'Label of Marevan' }).click();
  await expect(page.getByRole('heading', { level: 2, name: /Warfarin/ })).toBeVisible();
  await page.getByLabel('Find in the interactions').fill('metron');
  await page.locator('.interaction-list').getByRole('button', { name: 'Metronidazole' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Metronidazole' })).toBeVisible();

  // The same page in Arabic: the rule's words are translated, the names stay as they were written.
  await page.goto('/doctor/medicines');
  await page.getByRole('button', { name: 'العربية' }).click();
  const arabic = page.getByRole('combobox').first();
  await arabic.fill('Brufen');
  await arabic.press('Enter');
  await arabic.fill('Marevan');
  await arabic.press('Enter');
  await expect(page.getByText('Brufen + Marevan: نزيف خطير')).toBeVisible();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Medicines' })).toBeVisible();
});

test('while prescribing: the warning comes before the medicine is added, the bell shows it, and signing asks for a reason', async ({ page }) => {
  test.setTimeout(150_000);
  const patient = await patientWithDoctorToday(`Interaction Check ${run()}`);
  await staffSignIn(page, LAYLA);
  expect((await page.request.put(`/api/doctor/patients/${patient.id}/history`, { headers: H, data: { allergyStatus: 'None', medications: [{ name: 'Marevan 5 mg' }] } })).ok()).toBe(true);
  await page.goto('/doctor');
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');

  await steps.getByRole('link', { name: /Prescription/ }).click();
  const medication = page.getByRole('combobox', { name: 'Medication' });
  await medication.fill('ibup');
  await page.getByRole('option', { name: /^Ibuprofen/ }).first().click();
  const before = page.getByRole('region', { name: 'Before you add Ibuprofen' });
  await expect(before.getByText('Ibuprofen + Marevan 5 mg: serious bleeding')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Prescription (0)' })).toBeVisible();

  // Paracetamol instead: a note, not a warning.
  await medication.fill('Panadol');
  await page.getByLabel('Instructions').click();
  await expect(page.getByRole('region', { name: 'Before you add Panadol' }).getByText('Note', { exact: true })).toBeVisible();
  await expect(before).toHaveCount(0);

  // The dentist decides for ibuprofen all the same: the reason is asked at signing.
  await medication.fill('Ibuprofen 400 mg');
  await page.getByLabel('Instructions').fill('After food, three times daily for 2 days');
  await page.getByRole('button', { name: 'Add to prescription' }).click();
  await expect(page.getByRole('region', { name: 'Safety checks' }).getByText('Ibuprofen 400 mg + Marevan 5 mg: serious bleeding')).toBeVisible();

  await page.goto('/doctor');
  await page.getByRole('button', { name: /^Alerts: \d+$/ }).click();
  const bell = page.getByRole('dialog', { name: 'Alerts' });
  const line = bell.getByRole('link', { name: new RegExp(patient.fullName) });
  await expect(line).toContainText('Ibuprofen 400 mg + Marevan 5 mg: serious bleeding');
  await line.click();
  await expect(page).toHaveURL(/\/doctor\/visits\//);

  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  const sign = page.getByRole('button', { name: 'Sign & finalize visit' });
  await expect(sign).toBeDisabled();
  await page.getByLabel(/Reason for proceeding: Ibuprofen 400 mg \+ Marevan/).fill('Agreed with the cardiologist, INR check tomorrow (synthetic)');
  await sign.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();

  // Signed: it leaves the bell.
  await page.goto('/doctor');
  await page.getByRole('button', { name: /^Alerts/ }).click();
  await expect(page.getByRole('dialog', { name: 'Alerts' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Alerts' }).getByText(patient.fullName)).toHaveCount(0);
});

test('reception has no drug reference; the home page carries the choice into the booking', async ({ page }) => {
  await staffSignIn(page, SARA);
  await expect(page.getByRole('link', { name: 'Medicines' })).toHaveCount(0);
  expect((await page.request.get('/api/doctor/drugs?q=ibuprofen')).status()).toBe(403);
  expect((await page.request.get('/api/doctor/alerts')).status()).toBe(403);
  await signOut(page);

  await page.goto('/');
  const finder = page.getByRole('form', { name: 'Find a time' });
  await finder.getByLabel('Service').selectOption({ label: 'Filling' });
  await finder.getByLabel('Dentist').selectOption({ label: 'Dr. Omar Ali' });
  await finder.getByRole('button', { name: 'Find a time' }).click();
  await expect(page.getByRole('radio', { name: /Dr\. Omar Ali/ })).toBeChecked();
  await expect(page.getByLabel('What is the visit for?').locator('option:checked')).toHaveText(/Filling/);
});
