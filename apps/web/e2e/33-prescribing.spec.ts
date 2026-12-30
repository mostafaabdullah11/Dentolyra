import { expect, test, request as pwRequest, type Page } from '@playwright/test';
import { API, LAYLA, STAFF_PASSWORD, expectNoHorizontalOverflow, patientWithDoctorToday, staffSignIn } from './helpers';

/**
 * E2E 33 — a prescription without typing, on the real stack: what the doctor signed for two patients is offered for the third,
 * is checked before it is added, and instructions are written with buttons. `SHOTS=<folder>` also saves pictures.
 */
const H = { 'X-Requested-With': 'DentalClinic' };
let serial = 0;
const unique = () => `${Date.now().toString(36)}${(serial++).toString(36)}`;
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true, animations: 'disabled' });
};

async function signedIn(email: string, password = STAFF_PASSWORD) {
  const api = await pwRequest.newContext();
  expect((await api.post(`${API}/api/auth/staff/login`, { headers: H, data: { email, password } })).ok()).toBe(true);
  return api;
}

async function newDoctor() {
  const key = unique();
  const doctor = { name: `Dr. Prescribing ${key}`, email: `prescribing.${key}@dentalclinic.test` };
  const lead = await signedIn(LAYLA);
  expect((await lead.post(`${API}/api/staff`, { headers: H, data: { fullName: doctor.name, email: doctor.email, role: 'Doctor', specialty: 'General Dentistry', temporaryPassword: 'TempPassw0rd!' } })).status()).toBe(201);
  await lead.dispose();
  const own = await signedIn(doctor.email, 'TempPassw0rd!');
  expect((await own.post(`${API}/api/auth/staff/change-password`, { headers: H, data: { currentPassword: 'TempPassw0rd!', newPassword: STAFF_PASSWORD } })).ok()).toBe(true);
  expect((await own.put(`${API}/api/doctor/availability`, { headers: H, data: { workDays: 127, workStart: '09:00', workEnd: '17:00', breakStart: '', breakEnd: '', room: 'Room 7' } })).ok()).toBe(true);
  await own.dispose();
  return doctor;
}

const HABITS = [
  { medication: 'Paracetamol', instructions: '500 mg, 2 tablets every 6 hours if needed, for 3 days. No more than 8 tablets in a day.' },
  { medication: 'Ibuprofen', instructions: '400 mg, 1 tablet every 8 hours after food, for 3 days.' },
  { medication: 'Chlorhexidine 0.12% mouthwash', instructions: 'Rinse with 15 ml twice a day for 7 days.' },
  { medication: 'Amoxicillin', instructions: '500 mg, 1 capsule every 8 hours for 5 days. Finish the course.' },
];

async function signedVisit(doctor: { name: string; email: string }) {
  const patient = await patientWithDoctorToday(`Habit ${unique()}`, doctor.name, undefined, '1985-05-05');
  const api = await signedIn(doctor.email);
  expect((await api.put(`${API}/api/doctor/patients/${patient.id}/history`, { headers: H, data: { allergyStatus: 'None' } })).ok()).toBe(true);
  const queue = (await (await api.get(`${API}/api/doctor/queue`, { headers: H })).json()) as { appointments: { id: string; patientId: string }[] };
  const { visitId } = await (await api.post(`${API}/api/visits`, { headers: H, data: { appointmentId: queue.appointments.find((a) => a.patientId === patient.id)!.id } })).json();
  const { version } = await (await api.get(`${API}/api/visits/${visitId}`, { headers: H })).json();
  const draft = {
    historyReviewed: true, complaints: ['Tooth pain'], category: 'Dental caries', severity: 'Moderate', tooth: 36, findings: [], notes: '', toothFindings: [], plan: [], referrals: [],
    prescriptions: HABITS.map((p) => ({ ...p, shared: false })),
  };
  const saved = await api.put(`${API}/api/visits/${visitId}/draft`, { headers: H, data: { version, draft } });
  expect(saved.ok(), await saved.text()).toBe(true);
  const signed = await api.post(`${API}/api/visits/${visitId}/sign`, { headers: H, data: { version: (await saved.json()).version, confirmed: true } });
  expect(signed.ok(), await signed.text()).toBe(true);
  await api.dispose();
}

test('a doctor prescribes with a few presses: a usual line, then instructions written with buttons', async ({ page }) => {
  test.setTimeout(120_000);
  const doctor = await newDoctor();
  await signedVisit(doctor);
  await signedVisit(doctor);
  const patient = await patientWithDoctorToday(`Easy ${unique()}`, doctor.name, undefined, '1990-02-02');

  await staffSignIn(page, doctor.email);
  expect((await page.request.put(`/api/doctor/patients/${patient.id}/history`, { headers: H, data: { allergyStatus: 'Known', allergies: ['Penicillin'] } })).ok()).toBe(true);
  await page.goto('/doctor');
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: 'Start visit' }).click();
  await page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: /Prescription/ }).click();

  // What was signed twice is offered. The penicillin is not: this patient is allergic to it.
  const usual = page.getByRole('region', { name: 'Your usual prescriptions' });
  await expect(usual.getByRole('button')).toHaveCount(3);
  await expect(usual).toContainText("Not offered because of this patient's record: Amoxicillin");
  await shot(page, 'cards');

  await usual.getByRole('button', { name: /Ibuprofen/ }).click();
  await expect(page.getByText(/adds no new prompt for this patient's recorded history/)).toBeVisible();
  await shot(page, 'chosen');
  await page.getByRole('button', { name: 'Add to prescription' }).click();
  await expect(page.getByRole('heading', { name: 'Prescription (1)' })).toBeVisible();

  // Another medicine with buttons only.
  await page.getByRole('combobox', { name: 'Medication' }).fill('metron');
  await page.getByRole('option', { name: /^Metronidazole/ }).first().click();
  const buttons = page.getByRole('region', { name: 'Write with buttons' });
  await buttons.getByLabel('Strength').fill('400 mg');
  await buttons.getByRole('radio', { name: '1 tablet', exact: true }).click();
  await buttons.getByRole('radio', { name: 'every 8 hours' }).click();
  await buttons.getByRole('button', { name: 'after food' }).click();
  await buttons.getByRole('radio', { name: '5 days' }).click();
  await expect(page.getByLabel('Instructions')).toHaveValue('400 mg, 1 tablet every 8 hours after food, for 5 days.');
  await shot(page, 'buttons');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
  await shot(page, 'phone');
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.getByRole('button', { name: 'Add to prescription' }).click();
  await expect(page.getByRole('heading', { name: 'Prescription (2)' })).toBeVisible();

  // Both are in the saved draft. In Arabic the choices are translated, the record stays in English.
  await expect(page.getByText(/^Draft saved/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Prescription (2)' })).toBeVisible();
  await page.getByRole('button', { name: 'العربية' }).click();
  await page.getByRole('combobox', { name: 'الدواء' }).fill('Panadol');
  await page.getByRole('radio', { name: 'كل 6 ساعات' }).click();
  await page.getByRole('button', { name: 'عند اللزوم' }).click();
  await expect(page.getByLabel('التعليمات')).toHaveValue('Every 6 hours if needed.');
  await shot(page, 'arabic');
  await page.getByRole('button', { name: 'English' }).click();
});
