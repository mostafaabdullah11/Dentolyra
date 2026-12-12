import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, LAYLA, SARA, STAFF_PASSWORD, latestCode } from '../e2e/helpers';

/**
 * University demonstration scenario (fictional patient "Leila Mansour").
 * Online booking → OTP → Reception check-in → Doctor consultation → AI assistance → Diagnosis →
 * Odontogram → Treatment → Prescription → sign → Patient Portal. Saves numbered screenshots.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/presentation');
const MODEL = path.resolve(here, '../../../models/qwen2.5-1.5b-instruct-q4_k_m.gguf');
let n = 0;

async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForTimeout(400); // let transitions settle
  n += 1;
  await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`), fullPage, animations: 'disabled' });
}

async function signIn(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

test('presentation scenario', async ({ page, request, browser }) => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.rmSync(path.join(OUT, f));
  const patient = 'Leila Mansour';
  const email = 'leila.mansour@example.test';

  // ---- 1. Public site & online booking ----
  await page.goto('/');
  await shot(page, 'landing');
  await page.getByRole('link', { name: 'Book Appointment' }).first().click();
  await page.getByRole('radio', { name: /Dr\. Layla Ahmed/ }).click();
  await page.getByLabel('Anything we should know? (optional)').fill('Pain in a lower right tooth when drinking cold water');
  await shot(page, 'booking-dentist');
  await page.getByRole('button', { name: 'Continue' }).click();
  const { today } = await (await request.get(`${API}/api/public/clinic`)).json();
  await page.getByLabel('Appointment date').fill(today);
  await page.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio').first().click();
  await shot(page, 'booking-time');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Full name').fill(patient);
  await page.getByLabel('Mobile number').fill('01098761234');
  await page.getByLabel('Email for verification').fill(email);
  await shot(page, 'booking-details');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByLabel('6-digit code from your email')).toBeVisible();
  await shot(page, 'booking-verify-email-dev-mailbox-hint');
  const mailbox = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor: 1.5 });
  await latestCode(request, email);
  await mailbox.goto(`${API}/dev/mailbox`);
  await shot(mailbox, 'dev-mailbox-development-only');
  await mailbox.close();
  await page.getByLabel('6-digit code from your email').fill(await latestCode(request, email));
  await page.getByRole('button', { name: 'Verify & confirm booking' }).click();
  await expect(page.getByRole('heading', { name: 'Your appointment is confirmed' })).toBeVisible();
  await shot(page, 'booking-confirmed');

  // ---- 2. Reception ----
  await signIn(page, SARA);
  const row = page.getByRole('row', { name: new RegExp(patient) });
  await expect(row).toBeVisible();
  await shot(page, 'reception-today');
  await row.getByRole('button', { name: 'Check in' }).click();
  await expect(page.getByRole('dialog', { name: 'Confirm identity' })).toBeVisible();
  await shot(page, 'reception-confirm-identity');
  await page.getByRole('button', { name: 'Register as new patient' }).click();
  const reg = page.getByRole('dialog', { name: 'Register a patient' });
  await reg.getByLabel('Date of birth (optional)').fill('1994-09-21');
  await reg.getByRole('button', { name: 'Register patient' }).click();
  await expect(row.getByText('Checked in')).toBeVisible();
  // Link portal access after the in-person ID check.
  await page.getByRole('link', { name: 'Patients' }).click();
  await page.getByLabel('Search patients').fill(patient);
  await page.getByRole('button', { name: `View ${patient}` }).click();
  const profile = page.getByRole('dialog', { name: 'Patient profile' });
  await profile.getByLabel('Portal email').fill(email);
  await profile.getByRole('checkbox', { name: /checked this person’s ID/ }).check();
  await profile.getByRole('button', { name: 'Link portal access' }).click();
  await expect(profile.getByText(email)).toBeVisible();
  await shot(page, 'reception-patient-profile-portal-link');
  await profile.getByRole('button', { name: 'Close' }).first().click();
  await page.getByRole('link', { name: 'Today' }).click();
  await row.getByRole('button', { name: 'Send to doctor' }).click();
  await expect(row.getByText('With doctor')).toBeVisible();
  await page.getByRole('link', { name: 'Calendar' }).click();
  await expect(page.getByRole('region', { name: 'Day schedule by doctor' })).toBeVisible();
  await shot(page, 'reception-calendar');
  await page.getByRole('button', { name: 'Sign out' }).click();

  // ---- 3. Doctor consultation ----
  await signIn(page, LAYLA);
  await expect(page.getByRole('row', { name: new RegExp(patient) })).toBeVisible();
  await shot(page, 'doctor-today-queue');
  await page.getByRole('row', { name: new RegExp(patient) }).getByRole('button', { name: 'Start visit' }).click();
  const bar = page.getByRole('region', { name: 'Current patient' });
  await expect(bar.getByText(patient)).toBeVisible();
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'Has allergies' }).click();
  await page.getByRole('button', { name: 'Penicillin' }).click();
  await page.getByRole('button', { name: 'Asthma' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  await shot(page, 'doctor-history-and-allergies');

  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByRole('button', { name: 'Sensitivity', exact: true }).click();
  await page.getByRole('button', { name: 'Visible cavity' }).click();
  await page.getByRole('button', { name: 'Sensitivity to cold' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  await page.getByRole('radio', { name: 'Moderate' }).click();
  await page.getByLabel('4. Tooth / affected area').selectOption('46');
  await expect(bar.getByText(/Draft saved/)).toBeVisible();
  await shot(page, 'doctor-diagnosis-guided');

  // AI assistance (real local model if installed; otherwise the honest "not available" state).
  await page.getByRole('button', { name: 'AI assistant' }).click();
  const ai = page.getByRole('dialog', { name: 'AI clinical assistant' });
  if (fs.existsSync(MODEL)) {
    await shot(page, 'ai-assistant-inputs');
    await ai.getByRole('button', { name: 'Generate' }).click();
    await expect(ai.getByLabel('Patient summary')).toBeVisible({ timeout: 240_000 });
    await shot(page, 'ai-assistant-generated-editable');
    const summary = ai.getByLabel('Patient summary');
    await summary.fill(`${await summary.inputValue()} Reviewed with the patient.`);
    await ai.getByRole('button', { name: 'Approve & save' }).click();
    await expect(ai.getByText(/Approved by Dr\. Layla Ahmed/)).toBeVisible();
    await shot(page, 'ai-assistant-approved');
  } else {
    await expect(ai.getByText('AI assistant not available')).toBeVisible();
    await shot(page, 'ai-assistant-not-installed');
  }
  await ai.getByRole('button', { name: 'Close' }).first().click();

  await steps.getByRole('link', { name: /Dental chart/ }).click();
  await page.getByLabel('Selected tooth').selectOption('46');
  const surfaces = page.getByRole('group', { name: 'Surfaces of tooth 46' });
  await surfaces.getByRole('button', { name: 'Mesial' }).click();
  await surfaces.getByRole('button', { name: 'Occlusal' }).click();
  await page.getByRole('button', { name: 'Add to chart' }).click();
  await expect(page.locator('.odo3d__canvas canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Focus tooth 46' }).click();
  await page.locator('.odo3d').scrollIntoViewIfNeeded();
  await shot(page, 'odontogram-3d');
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  await shot(page, 'odontogram-2d-fdi');
  await page.getByRole('group', { name: 'Dentition' }).getByRole('button', { name: 'Primary', exact: true }).click();
  await shot(page, 'odontogram-primary-dentition');
  await page.getByRole('group', { name: 'Dentition' }).getByRole('button', { name: 'Permanent (adult)' }).click();

  await steps.getByRole('link', { name: /Treatment/ }).click();
  await page.getByLabel('Treatment / next step').selectOption('Composite restoration');
  await page.getByLabel('Tooth (if applicable)').selectOption('46');
  await page.getByRole('button', { name: 'Add to plan' }).click();
  await page.getByRole('checkbox', { name: 'Share Composite restoration with patient' }).check();
  await page.getByLabel('Treatment / next step').selectOption('Preventive follow-up');
  await page.getByRole('button', { name: 'Add to plan' }).click();
  await shot(page, 'doctor-treatment-plan');

  await steps.getByRole('link', { name: /Prescription/ }).click();
  await page.getByLabel('Medication').fill('Chlorhexidine 0.12% mouthwash (sample)');
  await page.getByLabel('Instructions').fill('Rinse 15 ml twice daily for 7 days');
  await page.getByRole('button', { name: 'Add to prescription' }).click();
  await shot(page, 'doctor-prescription-allergy-visible');

  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('checkbox', { name: new RegExp(`entries belong to ${patient}`) }).check();
  await shot(page, 'doctor-review-and-sign', true);
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();
  await shot(page, 'doctor-signed-visit');
  await page.getByRole('button', { name: 'Sign out' }).click();

  // ---- 4. Patient portal ----
  await page.goto('/sign-in?as=patient');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  await page.getByLabel('6-digit code').fill(await latestCode(request, email));
  await shot(page, 'patient-sign-in-code');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await shot(page, 'patient-portal-overview');
  await page.getByRole('link', { name: 'Care plan' }).click();
  await expect(page.getByText('Composite restoration')).toBeVisible();
  await shot(page, 'patient-portal-care-plan-shared-only');
  await page.getByRole('link', { name: 'Prescriptions' }).click();
  await shot(page, 'patient-portal-prescriptions');

  // ---- 5. Phone views ----
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await phone.goto('/');
  await shot(phone, 'mobile-landing');
  await phone.goto('/book');
  await phone.getByRole('radio', { name: /Dr\. Layla Ahmed/ }).click();
  await phone.getByRole('button', { name: 'Continue' }).click();
  await shot(phone, 'mobile-booking-times');
  await phone.close();
});
