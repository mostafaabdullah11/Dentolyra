import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { MAIL_PORT } from '../playwright.live.config';
import { MailServer } from './mailServer';

/**
 * The day a clinic starts real work, in one database and without a technician: its email is connected, a patient's code
 * arrives, the demo is removed after a backup, the owner creates the first account, and the first patient books.
 */
const CLINIC = 'our.clinic@gmail.com';
const APP_PASSWORD = 'abcdefghijklmnop';
const DEMO = { email: 'layla.ahmed@dentalclinic.test', password: 'Demo#Clinic2026' };
const PLACE = { address: '12 Synthetic Street, Cairo', phone: '0225550100' };
const OWNER = { name: 'Dr. First Owner', email: 'owner@clinic.eg', password: 'a-long-own-passphrase-7' };

const google = new MailServer(CLINIC, APP_PASSWORD);
test.beforeAll(() => google.start(MAIL_PORT));
test.afterAll(() => google.stop());

async function signIn(page: Page, who: { email: string; password: string }) {
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(who.email);
  await page.getByLabel('Password').fill(who.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** What a visitor of the website sees, in a browser of their own. */
async function visitor(page: Page, run: (page: Page) => Promise<void>) {
  const context = await page.context().browser()!.newContext({ baseURL: new URL(page.url()).origin });
  try {
    await run(await context.newPage());
  } finally {
    await context.close();
  }
}

test('the demo becomes a clinic in real use', async ({ page }) => {
  // The session cookie is marked Secure here: this also proves that the browser keeps it on http://localhost.
  await signIn(page, DEMO);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.getByRole('link', { name: 'System', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'This is still the demo clinic' })).toBeVisible();

  // ---- The clinic's own address: refused with a wrong app password, connected with the right one ----
  const email = page.locator('#email');
  await email.getByLabel('Gmail address').fill(CLINIC);
  await email.getByLabel('App password').fill('zzzz zzzz zzzz zzzz');
  await email.getByLabel('Your Dentolyra password').fill(DEMO.password);
  await email.getByRole('button', { name: 'Connect and send a test message' }).click();
  await expect(email.getByText(/Google did not accept this address/)).toBeVisible();
  await email.getByLabel('App password').fill('abcd efgh ijkl mnop');
  await email.getByRole('button', { name: 'Connect and send a test message' }).click();
  await expect(email.getByText('Works', { exact: true })).toBeVisible();
  expect(google.to(CLINIC)).toHaveLength(1);

  // ---- A patient signs in with the code from the email ----
  await visitor(page, async (patient) => {
    await patient.goto('/sign-in?as=patient');
    await patient.getByLabel('Email address').fill('someone@patient.eg');
    await patient.getByRole('button', { name: 'Send code' }).click();
    await expect(patient.getByLabel('6-digit code')).toBeVisible();
    await expect.poll(() => google.to('someone@patient.eg').length).toBe(1);
    const mail = google.to('someone@patient.eg')[0]!;
    expect(mail.text).toContain(CLINIC);
    await patient.getByLabel('6-digit code').fill(/code is (\d{6})\b/.exec(mail.text)![1]!);
    await patient.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(patient).toHaveURL(/\/patient/);
  });

  // ---- From the demo to real data ----
  await page.getByRole('button', { name: 'Start with real data' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start with real data' });
  await dialog.getByRole('checkbox').check();
  await dialog.getByLabel('Your password').fill(DEMO.password);
  await dialog.getByRole('button', { name: 'Delete the demo and start' }).click();
  await expect(page.getByRole('heading', { name: 'Open your clinic' })).toBeVisible({ timeout: 90_000 });

  // The website has nothing to show yet, so it leads here as well; the published demo password opens nothing any more.
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  const refused = await page.request.post('/api/auth/staff/login', { headers: { 'X-Requested-With': 'DentalClinic' }, data: DEMO });
  expect(refused.status()).toBe(401);

  // ---- The first account ----
  await page.getByLabel('Full name').fill(OWNER.name);
  await page.getByLabel('Email address').fill(OWNER.email);
  await page.getByLabel('Specialty').fill('General Dentistry');
  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByLabel('Repeat password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Create my account' }).click();
  await expect(page).toHaveURL(/\/doctor\/system$/);
  await expect(page.getByRole('heading', { name: 'Before your first patient' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This is still the demo clinic' })).toHaveCount(0);
  await expect(page.locator('#email').getByText('Works', { exact: true })).toBeVisible(); // still connected
  // The owner of a small clinic also sets the prices, without a second account.
  await expect(page.getByRole('link', { name: 'Billing', exact: true })).toBeVisible();

  // ---- The keys that open a backup elsewhere ----
  await page.getByRole('button', { name: 'Save the recovery keys' }).click();
  const keys = page.getByRole('dialog', { name: 'Save the recovery keys' });
  await keys.getByLabel('Your password').fill(OWNER.password);
  const download = page.waitForEvent('download');
  await keys.getByRole('button', { name: 'Save the file' }).click();
  expect(readFileSync(await (await download).path(), 'utf8')).toContain('backup-passphrase = synthetic-live-e2e-passphrase');
  await expect(page.getByRole('button', { name: 'Save the recovery keys again' })).toBeVisible();

  // ---- Where patients come and whom they call ----
  const place = page.getByRole('link', { name: /Address and phone/ });
  await expect(place).toContainText('Not yet');
  await place.click();
  await page.getByRole('button', { name: 'Change' }).click();
  const branch = page.getByRole('dialog', { name: /^Change/ });
  await branch.getByLabel('Address (optional)').fill(PLACE.address);
  await branch.getByLabel('Phone (optional)').fill(PLACE.phone);
  await branch.getByRole('button', { name: 'Save' }).click();
  await expect(branch).toHaveCount(0);
  await page.getByRole('link', { name: 'System', exact: true }).click();
  await expect(place).toContainText('Done');

  // ---- The first patient books online and gets the clinic's email ----
  await visitor(page, async (patient) => {
    await patient.goto('/book');
    await expect(patient.getByText(/Demonstration environment/)).toHaveCount(0);
    await patient.getByRole('radio', { name: new RegExp(OWNER.name) }).click();
    await patient.getByRole('button', { name: 'Continue' }).click();
    // The next day the dentist works, whatever day and time this runs.
    const clinic = await (await patient.request.get('/api/public/clinic')).json();
    const doctor = (await (await patient.request.get('/api/public/doctors')).json())[0];
    let day = '';
    for (let i = 1; !day; i++) {
      const date = new Date(Date.parse(`${clinic.today}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      if ((await (await patient.request.get(`/api/public/slots?doctorId=${doctor.id}&date=${date}`)).json()).times.length) day = date;
    }
    await patient.getByLabel('Appointment date').fill(day);
    await patient.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio').first().click();
    await patient.getByRole('button', { name: 'Continue' }).click();
    await patient.getByLabel('Full name').fill('First Synthetic Patient');
    await patient.getByLabel('Mobile number').fill('01012345678');
    await patient.getByLabel('Email (optional)').fill('first@patient.eg');
    await patient.getByRole('button', { name: 'Continue' }).click();
    await patient.getByRole('button', { name: 'Confirm booking' }).click();
    await expect(patient.getByRole('heading', { name: 'Your appointment is confirmed' })).toBeVisible();
    const done = patient.getByRole('status').filter({ hasText: 'Booking reference' });
    await expect(done.getByText(PLACE.address)).toBeVisible();
    await expect(done.getByRole('link', { name: PLACE.phone })).toHaveAttribute('href', `tel:${PLACE.phone}`);
  });
  await expect.poll(() => google.to('first@patient.eg').length, { timeout: 30_000 }).toBeGreaterThan(0);
  // In Arabic and in English, with the way there and nothing about the patient.
  const mail = google.to('first@patient.eg')[0]!.text;
  for (const part of ['تم تأكيد موعدك', 'رقم الحجز', 'Your appointment is confirmed.', PLACE.address, PLACE.phone]) expect(mail).toContain(part);
  expect(mail).not.toContain('Synthetic Patient');

  // ---- After signing out, only the new account opens the clinic ----
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, OWNER);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page).toHaveURL(/\/doctor$/);
});
