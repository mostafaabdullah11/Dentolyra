import { expect, test } from '@playwright/test';
import { API, LAYLA, SARA, latestCode, patientSignIn, signOut, staffSignIn } from './helpers';

/**
 * E2E 1 — Patient → Reception → Doctor → Patient on the real stack (U01, U02, U05–U12).
 * Booking → email OTP → confirmed → identity + check-in → send to doctor → doctor queue → visit
 * (history, Diagnosis, chart, treatment, prescription) → draft reload → sign → Reception sees Completed
 * → patient portal shows ONLY what the doctor shared.
 */
test('complete clinic lifecycle across all three roles', async ({ page, request }) => {
  const run = Date.now().toString().slice(-6);
  const patientName = `Rana Golden ${run}`;
  const patientEmail = `rana.${run}@example.test`;
  const phone = `0101${run}0`.slice(0, 11);

  // ---- Public booking with email verification ------------------------------------------------
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /better dental care/i })).toBeVisible();
  await page.getByRole('link', { name: 'Book Appointment' }).first().click();
  await page.getByRole('radio', { name: /Dr\. Layla Ahmed/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  // Same-day booking (clinic clock starts 09:05 in the E2E stack).
  const today = await (await request.get(`${API}/api/public/clinic`)).json();
  await page.getByLabel('Appointment date').fill(today.today);
  const slot = page.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio').first();
  await expect(slot).toBeVisible();
  const slotLabel = (await slot.textContent())!.trim();
  await slot.click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Full name').fill(patientName);
  await page.getByLabel('Mobile number').fill(phone);
  await page.getByLabel('Email for verification').fill(patientEmail);
  await page.getByRole('button', { name: 'Send code' }).click();

  // A wrong code is rejected without booking anything.
  await page.getByLabel('6-digit code from your email').fill('000000');
  await page.getByRole('button', { name: 'Verify & confirm booking' }).click();
  await expect(page.getByText(/incorrect or has expired/i)).toBeVisible();

  await page.getByLabel('6-digit code from your email').fill(await latestCode(request, patientEmail));
  await page.getByRole('button', { name: 'Verify & confirm booking' }).click();
  await expect(page.getByRole('heading', { name: 'Your appointment is confirmed' })).toBeVisible();
  const reference = (await page.locator('.booking-done__ref strong').textContent())!.trim();
  expect(reference).toMatch(/^A-[A-Z0-9]{6}$/);

  // ---- Reception: identity, registration, portal link, check-in, handoff ---------------------
  await staffSignIn(page, SARA);
  const row = page.getByRole('row', { name: new RegExp(patientName) });
  await expect(row).toBeVisible();
  await expect(row.getByText('Online booking · identity to confirm')).toBeVisible();
  await row.getByRole('button', { name: 'Check in' }).click();
  const identity = page.getByRole('dialog', { name: 'Confirm identity' });
  await expect(identity.getByText(/no existing records match/i)).toBeVisible();
  await identity.getByRole('button', { name: 'Register as new patient' }).click();
  const register = page.getByRole('dialog', { name: 'Register a patient' });
  await expect(register.getByLabel('Full name')).toHaveValue(patientName);
  await register.getByLabel('Date of birth (optional)').fill('1992-04-12');
  await register.getByRole('button', { name: 'Register patient' }).click();
  await expect(page.getByText(/identity confirmed and patient checked in/i)).toBeVisible();
  await expect(row.getByText('Checked in')).toBeVisible();

  // Link the portal account (identity checked in person).
  await page.getByRole('link', { name: 'Patients' }).click();
  await page.getByLabel('Search patients').fill(patientName);
  await page.getByRole('button', { name: `View ${patientName}` }).click();
  const profile = page.getByRole('dialog', { name: 'Patient profile' });
  await profile.getByLabel('Portal email').fill(patientEmail);
  await profile.getByRole('checkbox', { name: /checked this person’s ID/ }).check();
  await profile.getByRole('button', { name: 'Link portal access' }).click();
  await expect(profile.getByText(patientEmail)).toBeVisible();
  await profile.getByRole('button', { name: 'Close' }).first().click();

  await page.getByRole('link', { name: 'Today' }).click();
  await row.getByRole('button', { name: 'Send to doctor' }).click();
  await expect(row.getByText('With doctor')).toBeVisible();
  await signOut(page);

  // ---- Doctor: queue → visit ------------------------------------------------------------------
  await staffSignIn(page, LAYLA);
  const queueRow = page.getByRole('row', { name: new RegExp(patientName) });
  await expect(queueRow).toBeVisible();
  await expect(queueRow.getByText(slotLabel)).toBeVisible();
  await queueRow.getByRole('button', { name: 'Start visit' }).click();
  const bar = page.getByRole('region', { name: 'Current patient' });
  await expect(bar.getByText(patientName)).toBeVisible();
  await expect(bar.getByText('Allergies unknown')).toBeVisible(); // Unknown, never "None"

  // History: record "no known allergies" and confirm the review.
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'No known allergies' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await expect(bar.getByText('No known allergies')).toBeVisible();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();

  // Diagnosis by selection, then prove the draft survives a reload.
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  await page.getByRole('radio', { name: 'Moderate' }).click();
  await expect(bar.getByText(/Draft saved/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Tooth pain' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('2. Clinical assessment')).toHaveValue('Dental caries');

  // Dental chart: 2D (keyboard-accessible) records a persistent finding.
  await steps.getByRole('link', { name: /Dental chart/ }).click();
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  await page.getByRole('button', { name: /^Tooth 46 · lower right molar/ }).click();
  // Caries is the default condition: pick its surfaces and add it.
  const surfaces = page.getByRole('group', { name: 'Surfaces of tooth 46' });
  await surfaces.getByRole('button', { name: 'Mesial' }).click();
  await surfaces.getByRole('button', { name: 'Occlusal' }).click();
  await page.getByRole('button', { name: 'Add to chart' }).click();
  await expect(page.getByRole('button', { name: /Tooth 46 .*Caries \(MO\) \(today\)/ })).toBeVisible();

  // Treatment shared with the patient; one private step.
  await steps.getByRole('link', { name: /Treatment/ }).click();
  await page.getByLabel('Treatment / next step').selectOption('Composite restoration');
  await page.getByLabel('Tooth (if applicable)').selectOption('46');
  await page.getByRole('button', { name: 'Add to plan' }).click();
  await page.getByRole('checkbox', { name: 'Share Composite restoration with patient' }).check();
  await page.getByLabel('Treatment / next step').selectOption('Crown planning');
  await page.getByRole('button', { name: 'Add to plan' }).click(); // stays private

  // Optional prescription (allergy status visible while prescribing).
  await steps.getByRole('link', { name: /Prescription/ }).click();
  await expect(page.getByRole('note', { name: 'No known allergies' }).first()).toBeVisible();
  await page.getByLabel('Medication').fill('Ibuprofen 400 mg (sample)');
  await page.getByLabel('Instructions').fill('One tablet after meals if needed');
  await page.getByRole('button', { name: 'Add to prescription' }).click();

  // Review & sign.
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await expect(page.getByText('Required documentation is complete.')).toBeVisible();
  await page.getByRole('checkbox', { name: new RegExp(`entries belong to ${patientName}`) }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();
  await expect(bar.getByText('Signed · locked')).toBeVisible();

  // Signed record is immutable; a reasoned amendment is attributed.
  await page.getByLabel('Reason for amendment').fill('Late entry');
  await page.getByLabel('Amendment', { exact: true }).fill('Patient also mentioned mild sensitivity on 45.');
  await page.getByRole('button', { name: 'Add dated amendment' }).click();
  await expect(page.getByText(/Late entry — Patient also mentioned/)).toBeVisible();
  await expect(page.getByText(/Dr\. Layla Ahmed · /).first()).toBeVisible();
  await signOut(page);

  // ---- Reception sees the same appointment Completed -----------------------------------------
  await staffSignIn(page, SARA);
  await expect(page.getByRole('row', { name: new RegExp(patientName) }).getByText('Completed')).toBeVisible();
  await signOut(page);

  // ---- Patient portal: only explicitly shared information ------------------------------------
  await patientSignIn(page, request, patientEmail);
  await page.getByRole('link', { name: 'Care plan' }).click();
  await expect(page.getByText('Composite restoration')).toBeVisible();
  await expect(page.getByText('Crown planning')).toHaveCount(0);
  await page.getByRole('link', { name: 'Prescriptions' }).click();
  await expect(page.getByText('Ibuprofen 400 mg (sample)')).toBeVisible();
  await page.getByRole('link', { name: 'Appointments' }).click();
  await page.getByRole('group', { name: 'Show appointments' }).getByRole('button', { name: 'Past' }).click();
  await expect(page.getByText(`Ref ${reference}`, { exact: false })).toBeVisible();
  // No clinical notes or private reasons anywhere in the portal.
  await expect(page.getByText('Dental caries')).toHaveCount(0);
});
