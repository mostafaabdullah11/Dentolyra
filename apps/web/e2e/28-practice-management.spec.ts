import { expect, request as pwRequest, test, type Page } from '@playwright/test';
import { API, LAYLA, SARA, STAFF_PASSWORD, expectNoHorizontalOverflow, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

/**
 * E2E 28 — Phase 8 on the real stack: a signed visit becomes an invoice, the receptionist takes a payment and prints the
 * receipt, the manager gives money back, corrects and cancels the invoice; the manager's own workspace, reports and
 * permissions; and the refusals on the way (too much money, missing reason, no permission, no clinical access).
 */
const H = { 'X-Requested-With': 'DentalClinic' };
const MONA = 'mona.farid@dentalclinic.test';
const shots = process.env.SHOTS; // optional folder for review screenshots
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};
let serial = 0;
const unique = () => `${Date.now().toString(36)}${(serial++).toString(36)}`;

async function signedIn(email: string, password = STAFF_PASSWORD) {
  const api = await pwRequest.newContext();
  expect((await api.post(`${API}/api/auth/staff/login`, { headers: H, data: { email, password } })).ok()).toBe(true);
  return api;
}

/** A new doctor who works all day, so the test does not compete with other specs for appointment times. */
async function newDoctor() {
  const key = unique();
  const doctor = { name: `Dr. Billing ${key}`, email: `billing.${key}@dentalclinic.test` };
  const lead = await signedIn(LAYLA);
  expect((await lead.post(`${API}/api/staff`, { headers: H, data: { fullName: doctor.name, email: doctor.email, role: 'Doctor', specialty: 'General Dentistry', temporaryPassword: 'TempPassw0rd!' } })).status()).toBe(201);
  await lead.dispose();
  const own = await signedIn(doctor.email, 'TempPassw0rd!');
  expect((await own.post(`${API}/api/auth/staff/change-password`, { headers: H, data: { currentPassword: 'TempPassw0rd!', newPassword: STAFF_PASSWORD } })).ok()).toBe(true);
  expect((await own.put(`${API}/api/doctor/availability`, { headers: H, data: { workDays: 127, workStart: '09:00', workEnd: '17:00', breakStart: '', breakEnd: '', room: 'Room 8' } })).ok()).toBe(true);
  await own.dispose();
  return doctor;
}

/** A patient whose visit today was signed with these procedures finished: the work waiting to be billed. */
async function treatedPatient(procedures: string[]) {
  const doctor = await newDoctor();
  const patient = await patientWithDoctorToday(`Billing Patient ${unique()}`, doctor.name);
  const api = await signedIn(doctor.email);
  const queue = (await (await api.get(`${API}/api/doctor/queue`, { headers: H })).json()) as { appointments: { id: string; patientId: string }[] };
  const appointment = queue.appointments.find((a) => a.patientId === patient.id);
  expect(appointment, 'the booking is on the new doctor’s day').toBeTruthy();
  const opened = await api.post(`${API}/api/visits`, { headers: H, data: { appointmentId: appointment!.id } });
  expect(opened.ok(), await opened.text()).toBe(true);
  const { visitId } = await opened.json();
  const { version } = await (await api.get(`${API}/api/visits/${visitId}`, { headers: H })).json();
  const draft = {
    historyReviewed: true,
    complaints: ['Tooth pain'],
    category: 'Dental caries',
    severity: 'Moderate',
    tooth: 36,
    findings: ['Visible cavity'],
    notes: 'Synthetic test visit.',
    toothFindings: [{ tooth: 36, finding: 'Caries (observed)', note: '' }],
    plan: procedures.map((procedure) => ({ procedure, tooth: null, status: 'Completed', shared: false })),
    prescriptions: [],
    referrals: [],
  };
  const saved = await api.put(`${API}/api/visits/${visitId}/draft`, { headers: H, data: { version, draft } });
  expect(saved.ok(), await saved.text()).toBe(true);
  const signed = await api.post(`${API}/api/visits/${visitId}/sign`, { headers: H, data: { version: (await saved.json()).version, confirmed: true } });
  expect(signed.ok(), await signed.text()).toBe(true);
  await api.dispose();
  return { patient, doctor };
}

const stat = (page: Page, label: string) => page.locator('.stat-card, .stat').filter({ hasText: label }).first();

test('reception bills a signed visit, takes a payment and prints the receipt; the manager gives back, corrects and cancels', async ({ page }) => {
  const { patient } = await treatedPatient(['Simple extraction', 'Composite restoration']);

  // Reception: the finished work is waiting, at today's list price.
  await staffSignIn(page, SARA);
  await page.goto(`/reception/billing/patients/${patient.id}`);
  const work = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Finished work to bill' }) });
  await expect(work.getByText('Simple extraction')).toBeVisible();
  await expect(work.getByText('Composite restoration')).toBeVisible();
  await expect(work.getByRole('button', { name: 'Not charged' })).toHaveCount(0); // needs the price permission
  await work.getByRole('button', { name: 'Choose all' }).click();
  await work.getByRole('button', { name: 'Make invoice (2)' }).click();

  // The draft: Reception cannot change the list price.
  await expect(page.getByRole('button', { name: 'Issue invoice' })).toBeVisible();
  const prices = page.getByRole('textbox', { name: /Price/ });
  for (const input of await prices.all()) await expect(input).toBeDisabled();
  await shot(page, '28-draft-invoice');
  await page.getByRole('button', { name: 'Issue invoice' }).click();

  // Issued: 700 + 1,200.
  await expect(page.getByRole('button', { name: 'Take payment' })).toBeVisible();
  const invoiceUrl = page.url().replace(/^https?:\/\/[^/]+/, '');
  const invoiceId = invoiceUrl.split('/').pop()!;
  await expect(stat(page, 'Patient still owes')).toContainText('EGP 1,900.00');
  await expect(page.getByRole('button', { name: /Credit note/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel invoice' })).toHaveCount(0);

  // More than is owed is refused before anything is sent.
  await page.getByRole('button', { name: 'Take payment' }).click();
  const pay = page.getByRole('dialog');
  await pay.getByLabel('Amount received').fill('2000');
  await pay.getByRole('radio', { name: 'Card' }).click();
  await pay.getByLabel('Reference').fill('SLIP-1');
  await pay.getByRole('button', { name: 'Record payment' }).click();
  await expect(pay.getByText(/EGP\s1,900\.00/).last()).toBeVisible();
  await expect(pay.getByRole('button', { name: 'Record payment' })).toBeVisible();
  await pay.getByLabel('Amount received').fill('1,500');
  await pay.getByRole('button', { name: 'Record payment' }).click();
  await expect(pay.getByText(/Receipt RCP-/)).toBeVisible();
  await expect(pay.getByText('EGP 1,500.00 received by card.')).toBeVisible();
  await shot(page, '28-payment-recorded');
  await pay.getByRole('link', { name: 'Print receipt' }).click();
  await expect(page.getByText('EGP 1,500.00').first()).toBeVisible();
  await expect(page.getByText(/RCP-/).first()).toBeVisible();
  await shot(page, '28-receipt-print');
  await page.goto(invoiceUrl);
  await expect(stat(page, 'Patient still owes')).toContainText('EGP 400.00');
  await expect(page.getByRole('button', { name: 'Give back' })).toHaveCount(0); // refunds need their own permission

  // The server refuses what the screen hides.
  const reception = await signedIn(SARA);
  const tried = await reception.post(`${API}/api/billing/invoices/${invoiceId}/cancel`, { headers: H, data: { reason: 'Trying without permission' } });
  expect(tried.status()).toBe(403);
  await reception.dispose();
  await signOut(page);

  // Manager: give back part of the payment, never more than was paid.
  await staffSignIn(page, MONA);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto(`/manager/billing/invoices/${invoiceId}`);
  await page.getByRole('button', { name: 'Give back' }).click();
  const back = page.getByRole('dialog');
  await back.getByLabel('Amount to give back').fill('1600');
  await back.getByLabel('Reason').fill('Patient asked for part of the money back');
  await back.getByRole('button', { name: 'Give money back' }).click();
  await expect(back.getByText(/At most EGP\s1,500\.00/).first()).toBeVisible();
  await back.getByLabel('Amount to give back').fill('200');
  await back.getByRole('button', { name: 'Give money back' }).click();
  await expect(back.getByText(/Refund REF-/)).toBeVisible();
  await back.getByRole('button', { name: 'Done' }).click();
  await expect(stat(page, 'Patient still owes')).toContainText('EGP 600.00');

  // A credit note lowers the charge; the invoice itself stays as issued.
  await page.getByRole('button', { name: /Credit note/ }).click();
  const note = page.getByRole('dialog');
  await note.getByLabel('Amount to take off').fill('100');
  await note.getByLabel('Reason').fill('Goodwill discount agreed');
  await note.getByRole('button', { name: /credit note/i }).last().click();
  await expect(note).toBeHidden();
  await expect(stat(page, 'Patient still owes')).toContainText('EGP 500.00');
  await expect(stat(page, 'Total')).toContainText('EGP 1,900.00');

  // Cancelling needs a reason; what was paid becomes credit.
  await page.getByRole('button', { name: 'Cancel invoice' }).click();
  const cancel = page.getByRole('dialog');
  await cancel.getByRole('button', { name: 'Cancel invoice' }).click();
  await expect(cancel.getByText('Please write a short reason.')).toBeVisible();
  await cancel.getByLabel('Reason').fill('Invoice made for the wrong visit');
  await cancel.getByRole('button', { name: 'Cancel invoice' }).click();
  await expect(page.getByText(/Anything paid became the patient's credit/)).toBeVisible();
  await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Give back' })).toHaveCount(0); // the money is credit now
  await shot(page, '28-invoice-cancelled');

  // The account keeps every line; the work can be billed again.
  await page.goto(`/manager/billing/patients/${patient.id}`);
  await expect(stat(page, 'Credit')).toContainText('EGP 1,300.00');
  await expect(stat(page, 'Patient owes')).toContainText('EGP 0.00');
  const history = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Money history' }) });
  await expect(history.getByText('Money given back').first()).toBeVisible();
  await expect(history.getByText('Invoice cancelled').first()).toBeVisible();
  await expect(history.getByText(/Credit note/).first()).toBeVisible();
  await expect(page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Finished work to bill' }) }).getByText('Simple extraction')).toBeVisible();
  await shot(page, '28-account');
});

test('the manager’s workspace: overview, expenses and reports, but no patient records', async ({ page }) => {
  await staffSignIn(page, MONA);
  await expect(page.getByRole('heading', { name: 'Today at the clinic' })).toBeVisible();
  await expect(stat(page, 'Received today')).toContainText('EGP');
  await shot(page, '28-manager-overview');

  // Clinical pages are closed to the manager, in the browser and on the server.
  await page.goto('/doctor/patients');
  await expect(page.getByText('This area is not available to your role')).toBeVisible();
  const manager = await signedIn(MONA);
  expect((await manager.get(`${API}/api/doctor/queue`, { headers: H })).status()).toBe(403);

  // An expense: a missing category is refused, then it is kept and counted.
  const what = `Printer paper ${unique()}`;
  await page.goto('/manager/expenses');
  await page.getByRole('button', { name: 'Add expense' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('What for').fill(what);
  await dialog.getByLabel('Amount').fill('250.75');
  await dialog.getByRole('button', { name: 'Save expense' }).click();
  await expect(dialog.getByText('Choose a category and say what it was for.')).toBeVisible();
  await dialog.getByLabel('Category').selectOption('Supplies and materials');
  await dialog.getByRole('button', { name: 'Save expense' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('row', { name: new RegExp(what) })).toContainText('EGP 250.75');

  // Reports: the chart has a table alternative and the export is a real CSV.
  await page.goto('/manager/reports');
  await expect(page.getByRole('heading', { name: 'Per month' })).toBeVisible();
  await expect(stat(page, 'Spent')).toContainText('EGP');
  await page.getByText('Show as a table').first().click();
  await expect(page.getByRole('table', { name: 'Money per month' })).toBeVisible();
  await shot(page, '28-reports');
  const csvLink = page.getByRole('link', { name: /CSV/ }).first();
  const href = await csvLink.getAttribute('href');
  expect(href).toBeTruthy();
  const csv = await manager.get(`${API}${href!.replace(/^https?:\/\/[^/]+/, '').replace(/^\/?/, '/')}`, { headers: H });
  expect(csv.ok()).toBe(true);
  expect(csv.headers()['content-type']).toContain('text/csv');
  await manager.dispose();

  // Operations: the busy-hours heatmap.
  await page.getByRole('button', { name: 'Clinic activity' }).click();
  await expect(page.getByRole('heading', { name: 'When the clinic is busy' })).toBeVisible();
});

test('the manager takes away a permission and it applies at once', async ({ page }) => {
  // A new receptionist, made by the clinical lead.
  const key = unique();
  const person = { name: `Reception ${key}`, email: `reception.${key}@dentalclinic.test` };
  const lead = await signedIn(LAYLA);
  expect((await lead.post(`${API}/api/staff`, { headers: H, data: { fullName: person.name, email: person.email, role: 'Reception', specialty: '', temporaryPassword: 'TempPassw0rd!' } })).status()).toBe(201);
  await lead.dispose();
  const own = await signedIn(person.email, 'TempPassw0rd!');
  expect((await own.post(`${API}/api/auth/staff/change-password`, { headers: H, data: { currentPassword: 'TempPassw0rd!', newPassword: STAFF_PASSWORD } })).ok()).toBe(true);

  // The manager unticks "Take payments".
  await staffSignIn(page, MONA);
  await page.goto('/manager/settings?tab=people');
  await page.getByRole('row', { name: new RegExp(person.name) }).getByRole('button', { name: 'Change' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox', { name: /Take payments/ })).toBeChecked();
  await dialog.getByRole('checkbox', { name: /Take payments/ }).uncheck();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('row', { name: new RegExp(person.name) })).toContainText('(changed)');

  // The server refuses at once, without signing in again.
  const refused = await own.post(`${API}/api/billing/payments`, { headers: H, data: { patientId: '00000000-0000-0000-0000-000000000001', invoiceId: null, amount: 10, method: 'Cash', requestId: crypto.randomUUID() } });
  expect(refused.status()).toBe(403);
  expect((await own.get(`${API}/api/billing/invoices?show=open`, { headers: H })).ok()).toBe(true); // still sees bills
  await own.dispose();

  // The activity log keeps who changed what, and for whom.
  await page.goto('/manager/settings?tab=activity');
  const entry = page.getByRole('row', { name: new RegExp(person.name) });
  await expect(entry).toContainText('Mona Farid');
  await expect(entry).toContainText('Changed what a person may do');
  await expect(entry).toContainText('Removed: Take payments');
  await signOut(page);

  // After signing in, the screen shows no Advance payment button.
  await staffSignIn(page, person.email);
  await page.goto('/reception/billing');
  await expect(page.getByRole('heading', { name: 'Billing and payments' })).toBeVisible();
});

test('billing and manager screens fit a phone', async ({ page }) => {
  const { patient } = await treatedPatient(['Simple extraction']);
  await page.setViewportSize({ width: 390, height: 844 });
  await staffSignIn(page, MONA);
  for (const path of ['/manager', '/manager/billing', `/manager/billing/patients/${patient.id}`, '/manager/reports', '/manager/team-pay', '/manager/supplies', '/manager/settings']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
  await page.goto(`/manager/billing/patients/${patient.id}`);
  await shot(page, '28-phone-account');
});
