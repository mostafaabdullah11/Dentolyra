import { expect, request as pwRequest, test } from '@playwright/test';
import { API, SARA, STAFF_PASSWORD, latestCode } from './helpers';

const H = { 'X-Requested-With': 'DentalClinic' };

async function doctorsAndService() {
  const ctx = await pwRequest.newContext();
  const doctors = await (await ctx.get(`${API}/api/public/doctors`)).json();
  const services = await (await ctx.get(`${API}/api/public/services`)).json();
  const clinic = await (await ctx.get(`${API}/api/public/clinic`)).json();
  return { doctors, service: services[0].id as string, today: clinic.today as string };
}

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** E2E 3 — two clients race for the same doctor/time: exactly one wins; the other gets alternatives. */
test('parallel public bookings for one slot confirm exactly once', async ({ request }) => {
  const { doctors, service, today } = await doctorsAndService();
  const omar = doctors.find((d: { name: string }) => d.name === 'Dr. Omar Ali');
  let date = addDays(today, 3);
  let times: string[] = [];
  for (let i = 3; i < 20 && !times.length; i++) {
    date = addDays(today, i);
    times = (await (await request.get(`${API}/api/public/slots?doctorId=${omar.id}&date=${date}`)).json()).times;
  }
  const time = times[0]!;
  const start = async (n: number) => {
    const ctx = await pwRequest.newContext();
    const email = `race${n}.${Date.now()}@example.test`;
    const res = await ctx.post(`${API}/api/public/booking/start`, { headers: H, data: { doctorId: omar.id, serviceId: service, date, time, fullName: `Racer ${n}`, phone: '01012340000', email } });
    expect(res.ok()).toBeTruthy();
    return { ctx, email, id: (await res.json()).bookingRequestId as string };
  };
  const [a, b] = await Promise.all([start(1), start(2)]);
  const [codeA, codeB] = await Promise.all([latestCode(request, a.email), latestCode(request, b.email)]);
  const [ra, rb] = await Promise.all([
    a.ctx.post(`${API}/api/public/booking/confirm`, { headers: H, data: { bookingRequestId: a.id, code: codeA } }),
    b.ctx.post(`${API}/api/public/booking/confirm`, { headers: H, data: { bookingRequestId: b.id, code: codeB } }),
  ]);
  const statuses = [ra.status(), rb.status()].sort();
  expect(statuses).toEqual([200, 409]);
  const loser = ra.status() === 409 ? ra : rb;
  const body = await loser.json();
  expect(body.alternatives.length).toBeGreaterThan(0);
  expect(body.verified).toBe(true);
});

test('the browser booking recovers from a lost slot by offering alternatives', async ({ page, request }) => {
  const { doctors, service, today } = await doctorsAndService();
  const nada = doctors.find((d: { name: string }) => d.name === 'Dr. Nada Karim');
  // Find a day Nada works with free slots.
  let date = addDays(today, 1);
  for (let i = 1; i < 14; i++) {
    date = addDays(today, i);
    if ((await (await request.get(`${API}/api/public/slots?doctorId=${nada.id}&date=${date}`)).json()).times.length) break;
  }
  const email = `lost.${Date.now()}@example.test`;
  await page.goto(`/book?doctor=${nada.id}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Appointment date').fill(date);
  const first = page.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio').first();
  await first.click();
  const label = (await first.textContent())!.trim();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Full name').fill('Lost Slot Person');
  await page.getByLabel('Mobile number').fill('01098765432');
  await page.getByLabel('Email for verification').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();

  // Meanwhile Reception books the same slot for someone else.
  const reception = await pwRequest.newContext();
  await reception.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: SARA, password: STAFF_PASSWORD } });
  const someone = (await (await reception.get(`${API}/api/patients?q=Nour`)).json())[0].patient.id;
  const [h, m] = label.replace(/ (AM|PM)$/, '').split(':').map(Number);
  const hh = (label.endsWith('PM') && h !== 12 ? h! + 12 : label.endsWith('AM') && h === 12 ? 0 : h!).toString().padStart(2, '0');
  const taken = await reception.post(`${API}/api/appointments`, { headers: H, data: { patientId: someone, doctorId: nada.id, serviceId: service, date, time: `${hh}:${String(m).padStart(2, '0')}` } });
  expect(taken.status()).toBe(201);

  await page.getByLabel('6-digit code from your email').fill(await latestCode(request, email));
  await page.getByRole('button', { name: 'Verify & confirm booking' }).click();
  await expect(page.getByText('This time is no longer available')).toBeVisible();
  await page.getByRole('group', { name: 'Alternative times' }).getByRole('button').first().click();
  await expect(page.getByRole('heading', { name: 'Your appointment is confirmed' })).toBeVisible();
});
