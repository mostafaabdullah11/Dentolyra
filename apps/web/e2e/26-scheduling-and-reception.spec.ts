import { expect, request as pwRequest, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, LAYLA, OMAR, SARA, STAFF_PASSWORD, expectNoHorizontalOverflow, latestCode, patientSignIn, signOut, staffSignIn, waitForEmail } from './helpers';

/** Phase 6 on the real stack: the whole day of a patient, and everything that goes differently from plan. */

const H = { 'X-Requested-With': 'DentalClinic' };
const shots = process.env.SHOTS; // optional folder for review screenshots
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};
const run = () => Date.now().toString().slice(-6);

async function staffApi(email: string): Promise<APIRequestContext> {
  const api = await pwRequest.newContext();
  expect((await api.post(`${API}/api/auth/staff/login`, { headers: H, data: { email, password: STAFF_PASSWORD } })).ok()).toBe(true);
  return api;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Test setup through the real API as Reception. */
async function setup() {
  const api = await staffApi(SARA);
  const { today } = await (await api.get(`${API}/api/public/clinic`)).json();
  const doctors = (await (await api.get(`${API}/api/public/doctors`)).json()) as { id: string; name: string }[];
  const services = (await (await api.get(`${API}/api/public/services`)).json()) as { id: string; name: string }[];
  const doctor = (name: string) => doctors.find((d) => d.name.includes(name))!.id;
  const service = (name: string) => services.find((s) => s.name === name)!.id;
  const patient = async (fullName: string) => (await (await api.post(`${API}/api/patients`, { headers: H, data: { fullName, phone: '01255556666', confirmDistinct: true } })).json()) as { id: string; code: string };
  /** Books the first free time of a day (or the given one). */
  const book = async (patientId: string, doctorName: string, date: string, serviceName = 'Dental consultation', time?: string) => {
    const minutes = serviceName === 'Filling' ? 60 : 30;
    const free = time ? [time] : ((await (await api.get(`${API}/api/public/slots?doctorId=${doctor(doctorName)}&date=${date}&minutes=${minutes}`)).json()).times as string[]);
    const res = await api.post(`${API}/api/appointments`, { headers: H, data: { patientId, doctorId: doctor(doctorName), serviceId: service(serviceName), date, time: free[0] } });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()) as { id: string; date: string; time: string; startsAt: string; version: number };
  };
  /** A new doctor who works every day 09:00–17:00, so a test does not depend on what others booked. */
  const newDoctor = async (fullName: string) => {
    const lead = await staffApi(LAYLA);
    const email = `doctor.${run()}@dentalclinic.test`;
    expect((await lead.post(`${API}/api/staff`, { headers: H, data: { fullName, email, role: 'Doctor', specialty: 'General Dentistry', temporaryPassword: 'TempPassw0rd!' } })).status()).toBe(201);
    await lead.dispose();
    const own = await pwRequest.newContext();
    await own.post(`${API}/api/auth/staff/login`, { headers: H, data: { email, password: 'TempPassw0rd!' } });
    expect((await own.post(`${API}/api/auth/staff/change-password`, { headers: H, data: { currentPassword: 'TempPassw0rd!', newPassword: STAFF_PASSWORD } })).ok()).toBe(true);
    expect((await own.put(`${API}/api/doctor/availability`, { headers: H, data: { workDays: 127, workStart: '09:00', workEnd: '17:00', breakStart: '', breakEnd: '', room: 'Room 5' } })).ok()).toBe(true);
    await own.dispose();
    doctors.push(...((await (await api.get(`${API}/api/public/doctors`)).json()) as { id: string; name: string }[]).filter((d) => d.name === fullName));
    return email;
  };
  return { api, today: today as string, doctor, service, patient, book, newDoctor };
}

/** The clinical lead changes the length of a visit type. */
async function visitLength(page: Page, minutes: number) {
  await page.getByRole('button', { name: 'Change Implant consultation' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change Implant consultation' });
  await dialog.getByLabel('Length').selectOption(String(minutes));
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`Implant consultation saved · ${minutes} minutes`)).toBeVisible();
}

test('booking → confirmation → check-in → waiting → doctor → visit → completed → next visit booked', async ({ page, request, browser }) => {
  const id = run();
  const name = `Salma Journey ${id}`;
  const email = `salma.${id}@example.test`;

  // Booking and confirmation, by the patient, for a one-hour visit.
  const { today } = await (await request.get(`${API}/api/public/clinic`)).json();
  await page.goto('/book');
  await page.getByLabel('What is the visit for?').selectOption({ label: 'Filling · 60 min' });
  await page.getByRole('radio', { name: /Dr\. Omar Ali/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Appointment date').fill(today);
  await page.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio').first().click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Mobile number').fill(`0109${id}0`.slice(0, 11).padEnd(11, '1'));
  await page.getByLabel('Email for verification').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code from your email').fill(await latestCode(request, email));
  await page.getByRole('button', { name: 'Verify & confirm booking' }).click();
  await expect(page.getByRole('heading', { name: 'Your appointment is confirmed' })).toBeVisible();
  const reference = (await page.locator('.booking-done__ref strong').textContent())!.trim();
  const mail = await waitForEmail(request, email, /is confirmed/);
  expect(mail.body).toContain(reference);
  expect(mail.body).not.toContain(name);
  expect(mail.body).not.toContain('Filling');

  // The patient arrives and says so in the portal.
  const patient = await (await browser.newContext()).newPage(); // their own phone, signed in all day
  await patientSignIn(patient, request, email);
  await patient.goto('/patient/appointments');
  const mine = patient.getByRole('listitem').filter({ hasText: reference });
  await expect(mine).toBeVisible();
  const canSay = mine.getByRole('button', { name: 'I’m here' });
  const said = await canSay.isVisible().catch(() => false); // only offered from two hours before
  if (said) {
    await canSay.click();
    await expect(mine.getByText(/Reception knows you are here/)).toBeVisible();
    await shot(patient, 'portal-arrived');
  }

  // Reception: find the booking by its reference, confirm identity, check in → waiting.
  await staffSignIn(page, SARA);
  await page.getByRole('link', { name: 'Check-in' }).click();
  await page.getByLabel('Find a booking').fill(reference);
  const row = page.getByRole('row', { name: new RegExp(name) });
  if (said) await expect(row.getByText(/Says they are here/)).toBeVisible();
  await shot(page, 'checkin-arrived');
  await row.getByRole('button', { name: 'Check in' }).click();
  await page.getByRole('dialog', { name: 'Confirm identity' }).getByRole('button', { name: 'Register as new patient' }).click();
  await page.getByRole('dialog', { name: 'Register a patient' }).getByRole('button', { name: 'Register patient' }).click();
  await expect(row.getByText('Checked in')).toBeVisible();
  await expect(row.getByText(/waiting under 1 min/)).toBeVisible();

  // Waiting → doctor. The doctor sees who is waiting before and after the handoff.
  await row.getByRole('button', { name: 'Send to doctor' }).click();
  await expect(row.getByText('With doctor')).toBeVisible();
  await signOut(page);
  await staffSignIn(page, OMAR);
  const queued = page.getByRole('row', { name: new RegExp(name) });
  await queued.getByRole('button', { name: 'Start visit' }).click();
  const bar = page.getByRole('region', { name: 'Current patient' });
  await expect(bar.getByText(name)).toBeVisible();

  // Clinical visit, signed with a request for the next one.
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'No known allergies' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  await page.getByRole('radio', { name: 'Moderate' }).click();
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByLabel('Next visit').selectOption('In 2 weeks');
  await page.getByRole('checkbox', { name: new RegExp(`entries belong to ${name}`) }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();
  await signOut(page);

  // Completed → Reception books the requested next visit and says goodbye.
  await staffSignIn(page, SARA);
  await page.getByRole('link', { name: 'Check-in' }).click();
  const leaving = page.getByRole('list', { name: 'Ready to leave' }).getByRole('listitem').filter({ hasText: name });
  await expect(leaving.getByText(/wants to see the patient again in 2 weeks/)).toBeVisible();
  await shot(page, 'ready-to-leave');
  await leaving.getByRole('button', { name: 'Book next visit' }).click();
  const book = page.getByRole('dialog', { name: 'Book an appointment' });
  await expect(book.getByLabel('Date')).toHaveValue(addDays(today, 14));
  const times = book.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio');
  const next = book.getByRole('group', { name: 'Next free times' }).getByRole('button');
  await times.or(next).first().click(); // (a day off offers the next free times instead)
  await book.getByRole('button', { name: 'Confirm appointment' }).click();
  await expect(page.getByText(new RegExp(`${name} is done for today`))).toBeVisible();
  await expect(leaving).toHaveCount(0);

  // The patient sees one completed and one coming visit.
  await patient.reload();
  await patient.getByRole('button', { name: 'Past' }).click();
  await expect(mine.getByText('Completed')).toBeVisible();
  await patient.context().close();
});

test('late arrival, no-show, mistakes and the order of the waiting room', async ({ page }) => {
  const s = await setup();
  const id = run();
  const doctor = `Dr. Dina ${id}`;
  const doctorEmail = await s.newDoctor(doctor);
  const late = `Late Lina ${id}`;
  const urgent = `Urgent Adel ${id}`;
  // Reception may still book the time that is running now, so this patient's time has already begun.
  const first = await s.book((await s.patient(late)).id, doctor, s.today);
  const { now } = await (await s.api.get(`${API}/api/public/clinic`)).json();
  const minutesLate = (Date.parse(now) - Date.parse(first.startsAt)) / 60_000;
  expect(minutesLate).toBeGreaterThan(0);
  await s.book((await s.patient(urgent)).id, doctor, s.today);

  await staffSignIn(page, SARA);
  await page.getByRole('link', { name: 'Check-in' }).click();
  const row = page.getByRole('row', { name: new RegExp(late) });
  if (minutesLate >= 5) await expect(row.getByText(/min late/)).toBeVisible();

  // Marked as no-show from the details, then the patient walks in after all.
  await row.getByRole('button', { name: /^Details/ }).click();
  const details = page.getByRole('dialog', { name: 'Appointment details' });
  await details.getByRole('button', { name: 'Mark no-show' }).click();
  await expect(row.getByText('No-show', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Arrived late' }).click();
  await expect(row.getByText('Checked in')).toBeVisible();
  await expect(row.getByText(/Next · waiting/)).toBeVisible();

  // Wrong patient checked in: undo, then check in again.
  const other = page.getByRole('row', { name: new RegExp(urgent) });
  await other.getByRole('button', { name: 'Check in' }).click();
  await expect(other.getByText(/2 in line/)).toBeVisible();
  await other.getByRole('button', { name: /^Details/ }).click();
  await details.getByRole('button', { name: 'Undo check-in' }).click();
  await expect(other.getByText('Confirmed')).toBeVisible();
  await other.getByRole('button', { name: 'Check in' }).click();

  // In pain: goes first.
  await other.getByRole('button', { name: /^Details/ }).click();
  await details.getByRole('button', { name: 'See first' }).click();
  await expect(other.getByText(/First in line/)).toBeVisible();
  await expect(row.getByText(/2 in line/)).toBeVisible();
  await shot(page, 'waiting-room');

  // Sent too early: back to the waiting room. The same queue is what the doctor sees.
  await row.getByRole('button', { name: 'Send to doctor' }).click();
  await expect(row.getByText('With doctor')).toBeVisible();
  await row.getByRole('button', { name: /^Details/ }).click();
  await details.getByRole('button', { name: 'Back to waiting room' }).click();
  await expect(row.getByText('Checked in')).toBeVisible();
  await signOut(page);
  await staffSignIn(page, doctorEmail);
  await expect(page.getByRole('heading', { name: `${urgent} is next` })).toBeVisible();
  await shot(page, 'doctor-today-waiting');
  await s.api.dispose();
});

test('time off blocks booking, Reception moves the affected patient to another doctor', async ({ page }) => {
  const s = await setup();
  const name = `Moved Mona ${run()}`;
  // A day on which both doctors work.
  const doctorSlots = async (doctor: string, date: string) => (await (await s.api.get(`${API}/api/public/slots?doctorId=${s.doctor(doctor)}&date=${date}`)).json()).times as string[];
  let day = addDays(s.today, 3);
  while (!(await doctorSlots('Omar', day)).length || !(await doctorSlots('Layla', day)).length) day = addDays(day, 1);
  await s.book((await s.patient(name)).id, 'Omar', day);

  await staffSignIn(page, OMAR);
  await page.getByRole('link', { name: 'Schedule' }).click();
  await page.getByLabel('First day').fill(day);
  await page.getByLabel(/^Reason/).fill('Course');
  await page.getByRole('button', { name: 'Block this time' }).click();
  await expect(page.getByText(/booked appointments? needs? a new time/)).toBeVisible();
  const planned = page.getByRole('list', { name: 'Planned time off' }).getByRole('listitem').filter({ hasText: 'Course' });
  await expect(planned).toBeVisible();
  await shot(page, 'doctor-time-off');
  expect(await doctorSlots('Omar', day)).toEqual([]);
  await signOut(page);

  // Public booking of that day offers the next free times instead of a dead end.
  await page.goto('/book');
  await page.getByRole('radio', { name: /Dr\. Omar Ali/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Appointment date').fill(day);
  await page.getByRole('group', { name: 'Next free times' }).getByRole('button').first().click();
  await expect(page.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio', { checked: true })).toHaveCount(1);
  expect(await page.getByLabel('Appointment date').inputValue()).not.toBe(day);

  await staffSignIn(page, SARA);
  await expect(page.getByText('Calls to make')).toBeVisible();
  await page.getByRole('link', { name: 'Open follow-ups' }).click();
  const item = page.getByRole('list', { name: 'Appointments that need a new time' }).getByRole('listitem').filter({ hasText: name });
  await expect(item.getByText(/The doctor is away/)).toBeVisible();
  await shot(page, 'follow-ups');
  await item.getByRole('button', { name: 'Reschedule' }).click();
  const move = page.getByRole('dialog', { name: 'Reschedule appointment' });
  await move.getByRole('combobox', { name: 'Doctor' }).selectOption({ label: 'Dr. Layla Ahmed' });
  await move.getByRole('radiogroup', { name: 'Available times' }).getByRole('radio').first().click();
  await move.getByRole('radio', { name: 'Doctor unavailable' }).click();
  await move.getByRole('button', { name: 'Save new time' }).click();
  await expect(page.getByText(/^Rescheduled to/)).toBeVisible();
  await expect(item).toHaveCount(0);

  // The whole clinic can be closed and opened again from the calendar.
  await page.getByRole('link', { name: 'Calendar' }).click();
  await page.getByRole('button', { name: 'Time off' }).click();
  const off = page.getByRole('dialog', { name: 'Time off & closures' });
  await off.getByLabel(/Who is away/).selectOption('clinic');
  await off.getByLabel('First day').fill(addDays(s.today, 120));
  await off.getByLabel(/^Reason/).fill('Holiday');
  await off.getByRole('button', { name: 'Block this time' }).click();
  const closure = off.getByRole('listitem').filter({ hasText: 'Holiday' });
  await expect(closure.getByText(/Clinic closed/)).toBeVisible();
  await shot(page, 'time-off-dialog');
  await closure.getByRole('button', { name: /^Remove/ }).click();
  await expect(closure).toHaveCount(0);
  await s.api.dispose();
});

test('waiting list: a cancelled time goes to the patient who wants to come earlier', async ({ page }) => {
  const s = await setup();
  const name = `Earlier Eman ${run()}`;
  const booked = await s.book((await s.patient(name)).id, 'Nada', addDays(s.today, 21));

  await staffSignIn(page, SARA);
  await page.getByRole('link', { name: 'Calendar' }).click();
  await page.getByLabel(/date/i).first().fill(booked.date);
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await page.getByRole('dialog', { name: 'Appointment details' }).getByRole('button', { name: 'Wants an earlier time' }).click();
  await page.getByRole('link', { name: 'Follow-ups' }).click();
  const item = page.getByRole('list', { name: 'Waiting list' }).getByRole('listitem').filter({ hasText: name });
  await expect(item.getByText(/Free:/)).toBeVisible();
  await item.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.getByText(new RegExp(`${name} booked for`))).toBeVisible();
  await expect(item).toHaveCount(0);

  // Moved, not booked twice.
  const now = (await (await s.api.get(`${API}/api/appointments/${booked.id}`)).json()).appointment as { date: string; status: string };
  expect(now.status).toBe('Confirmed');
  expect(now.date < booked.date).toBe(true);
  await s.api.dispose();
});

test('the doctor reads the week, the lead sets visit lengths, and long visits block their whole time', async ({ page }) => {
  const s = await setup();
  const name = `Weekly Wael ${run()}`;
  let day = addDays(s.today, 1);
  let booked: Awaited<ReturnType<typeof s.book>> | undefined;
  const patient = await s.patient(name);
  for (; !booked; day = addDays(day, 1)) {
    const { times } = await (await s.api.get(`${API}/api/public/slots?doctorId=${s.doctor('Layla')}&date=${day}&minutes=60`)).json();
    if (times.length) booked = await s.book(patient.id, 'Layla', day, 'Filling');
  }

  await staffSignIn(page, LAYLA);
  await page.getByRole('link', { name: 'Schedule' }).click();
  await page.getByLabel(/date/i).first().fill(booked.date);
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  const board = page.getByRole('region', { name: 'My week' });
  await expect(board.getByRole('link', { name: new RegExp(name) })).toBeVisible();
  await shot(page, 'doctor-week');
  await board.getByRole('link', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { name: new RegExp(name) }).first()).toBeVisible();

  await page.getByRole('link', { name: 'Schedule' }).click();
  await visitLength(page, 90);
  await page.getByLabel(/^Room/).fill('Room 7');
  await page.getByRole('button', { name: 'Save working hours' }).click();
  await expect(page.getByText(/Working hours saved|Availability saved/i).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('row', { name: /Implant consultation/ })).toContainText('90 minutes');
  await expect(page.getByLabel(/^Room/)).toHaveValue('Room 7');
  await visitLength(page, 30);
  await signOut(page);

  // Reception's calendar shows the hour as taken; nothing can start in its second half.
  await staffSignIn(page, SARA);
  await page.getByRole('link', { name: 'Calendar' }).click();
  await page.getByLabel(/date/i).first().fill(booked.date);
  await expect(page.getByRole('button', { name: new RegExp(name) })).toContainText('60 min');
  await expect(page.locator('.board__event--more').first()).toBeVisible();
  await shot(page, 'calendar-long-visit');
  const half = `${booked.time.slice(0, 2)}:30`;
  const second = booked.time.endsWith(':00') ? half : `${String(Number(booked.time.slice(0, 2)) + 1).padStart(2, '0')}:00`;
  const refused = await s.api.post(`${API}/api/appointments`, { headers: H, data: { patientId: (await s.patient(`Second ${run()}`)).id, doctorId: s.doctor('Layla'), serviceId: s.service('Dental consultation'), date: booked.date, time: second } });
  expect(refused.status()).toBe(409);
  await s.api.dispose();
});

test('two receptionists: the second one is told, and the screen shows the truth', async ({ browser }) => {
  const s = await setup();
  const name = `Shared Sherif ${run()}`;
  await s.book((await s.patient(name)).id, 'Nada', s.today);
  const [one, two] = await Promise.all([browser.newPage(), browser.newPage()]);
  for (const p of [one, two]) {
    await staffSignIn(p, SARA);
    await p.getByRole('link', { name: 'Check-in' }).click();
    await expect(p.getByRole('row', { name: new RegExp(name) })).toBeVisible();
  }
  // The second screen still offers "Check in" while the first has already cancelled.
  await one.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: /^Details/ }).click();
  await one.getByRole('dialog', { name: 'Appointment details' }).getByRole('button', { name: 'Cancel appointment' }).click();
  const cancel = one.getByRole('dialog', { name: 'Cancel appointment' });
  await cancel.getByRole('radio', { name: 'Patient requested cancellation' }).click();
  await cancel.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(one.getByText('Appointment cancelled. The time is free again.')).toBeVisible();
  await two.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: 'Check in' }).click();
  await expect(two.getByText(/cannot become CheckedIn|Someone else changed this appointment/)).toBeVisible();
  await expect(two.getByRole('row', { name: new RegExp(name) })).toHaveCount(0);
  await Promise.all([one.close(), two.close()]);
  await s.api.dispose();
});

test('reception and schedule screens fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await staffSignIn(page, SARA);
  for (const path of ['/reception', '/reception/check-in', '/reception/calendar', '/reception/follow-ups']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoHorizontalOverflow(page);
    await shot(page, `phone${path.replaceAll('/', '-')}`);
  }
  await page.goto('/reception/calendar');
  await page.getByRole('button', { name: 'Time off' }).click();
  await expect(page.getByRole('dialog', { name: 'Time off & closures' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.goto('/reception');
  await signOut(page);
  await staffSignIn(page, LAYLA);
  await page.goto('/doctor/schedule');
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page.getByRole('region', { name: 'My week' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot(page, 'phone-doctor-week');
});
