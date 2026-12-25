import { expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test';

export const API = `http://localhost:${5180 + Number(process.env.E2E_STACK ?? 0)}`;
export const STAFF_PASSWORD = 'Demo#Clinic2026';
export const LAYLA = 'layla.ahmed@dentalclinic.test';
export const OMAR = 'omar.ali@dentalclinic.test';
export const SARA = 'sara.ahmed@dentalclinic.test';

/** Reads the newest one-time code sent to an address from the development mailbox. */
export async function latestCode(request: APIRequestContext, email: string, codesBefore = 0): Promise<string> {
  let code = '';
  await expect
    .poll(
      async () => {
        const res = await request.get(`${API}/api/dev/mailbox?to=${encodeURIComponent(email)}`);
        const messages = (await res.json()) as { body: string }[];
        // Appointment emails reach the same mailbox, so look for the newest message with a code.
        const codes = messages.map((m) => m.body.match(/code is (\d{6})\b/)?.[1]).filter(Boolean) as string[];
        // A second sign-in waits for its own code, not the one of the previous sign-in.
        code = codes.length > codesBefore ? codes[0]! : '';
        return code;
      },
      { timeout: 10_000 },
    )
    .toMatch(/^\d{6}$/);
  return code;
}

/** Waits for an email (newest first) whose subject matches. */
export async function waitForEmail(request: APIRequestContext, email: string, subject: RegExp): Promise<{ subject: string; body: string }> {
  let mail: { subject: string; body: string } | undefined;
  await expect
    .poll(
      async () => {
        const res = await request.get(`${API}/api/dev/mailbox?to=${encodeURIComponent(email)}`);
        mail = ((await res.json()) as { subject: string; body: string }[]).find((m) => subject.test(m.subject));
        return !!mail;
      },
      { timeout: 15_000, message: `an email to ${email} with subject ${subject}` },
    )
    .toBe(true);
  return mail!;
}

export async function staffSignIn(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

export async function patientSignIn(page: Page, request: APIRequestContext, email: string) {
  await page.goto('/sign-in?as=patient');
  await page.getByLabel('Email address').fill(email);
  const before = (await (await request.get(`${API}/api/dev/mailbox?to=${encodeURIComponent(email)}`)).json() as { body: string }[]).filter((m) => /code is \d{6}\b/.test(m.body)).length;
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  await page.getByLabel('6-digit code').fill(await latestCode(request, email, before));
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible(); // nav may be inside the closed phone drawer
  await expect(page).toHaveURL(/\/patient/);
}

export async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
}

/** No horizontal page overflow (U14). */
export async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll, 'page must not scroll horizontally').toBeLessThanOrEqual(client + 1);
}

/** Setup through the real API as Reception: a new synthetic patient booked with a doctor today and handed to them. */
/** Pass `existing` to book an existing patient again (e.g. a second visit the same day). */
export async function patientWithDoctorToday(fullName: string, doctorName = 'Dr. Layla Ahmed', existing?: { id: string; code: string; fullName: string }, dateOfBirth?: string) {
  const H = { 'X-Requested-With': 'DentalClinic' };
  const reception = await pwRequest.newContext();
  expect((await reception.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: SARA, password: STAFF_PASSWORD } })).ok()).toBe(true);
  const { today } = await (await reception.get(`${API}/api/public/clinic`)).json();
  const doctor = (await (await reception.get(`${API}/api/public/doctors`)).json()).find((d: { name: string }) => d.name === doctorName);
  const service = (await (await reception.get(`${API}/api/public/services`)).json())[0].id;
  const patient = existing ?? (await (await reception.post(`${API}/api/patients`, { headers: H, data: { fullName, phone: '01233334444', dateOfBirth, confirmDistinct: true } })).json());
  const { times } = await (await reception.get(`${API}/api/public/slots?doctorId=${doctor.id}&date=${today}`)).json();
  let appt: { id: string; version: number } | undefined;
  for (const time of times as string[]) {
    const res = await reception.post(`${API}/api/appointments`, { headers: H, data: { patientId: patient.id, doctorId: doctor.id, serviceId: service, date: today, time } });
    if (res.status() === 201) {
      appt = await res.json();
      break;
    }
  }
  expect(appt, `a free slot with ${doctorName} today`).toBeTruthy();
  const checkedIn = await (await reception.post(`${API}/api/appointments/${appt!.id}/check-in`, { headers: H, data: { version: appt!.version } })).json();
  expect((await reception.post(`${API}/api/appointments/${appt!.id}/send-to-doctor`, { headers: H, data: { version: checkedIn.version } })).ok()).toBe(true);
  await reception.dispose();
  return patient as { id: string; code: string; fullName: string };
}
