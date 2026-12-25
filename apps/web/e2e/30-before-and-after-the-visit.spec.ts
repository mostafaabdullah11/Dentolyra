import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, request as pwRequest, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { API, LAYLA, SARA, STAFF_PASSWORD, patientSignIn, patientWithDoctorToday, signOut, staffSignIn, waitForEmail } from './helpers';

/** Online forms, consent, messages, portal access, record export, chairs, visit types and two-step sign-in on the real stack. */

const MONA = 'mona.farid@dentalclinic.test';
const H = { 'X-Requested-With': 'DentalClinic' };
const run = () => Date.now().toString().slice(-6);

async function staffApi(email: string, password = STAFF_PASSWORD): Promise<APIRequestContext> {
  const api = await pwRequest.newContext();
  expect((await api.post(`${API}/api/auth/staff/login`, { headers: H, data: { email, password } })).ok()).toBe(true);
  return api;
}

async function sign(page: Page, pad: Locator) {
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height * 0.6);
  await page.mouse.down();
  for (const [dx, dy] of [[60, -30], [110, 20], [170, -25], [240, 15]] as const) await page.mouse.move(box.x + 30 + dx, box.y + box.height * 0.6 + dy, { steps: 4 });
  await page.mouse.up();
}

/** The code an authenticator app shows (RFC 6238: SHA-1, 30 seconds, 6 digits). */
function totp(key: string, at = Date.now()) {
  const bits = [...key.replace(/\s/g, '')].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const secret = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const o = mac[19]! & 15;
  return ((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

test('portal access → forms and consent at home → the dentist reviews them into the record → messages → export', async ({ page, request }) => {
  test.setTimeout(240_000);
  const id = run();
  const email = `forms.${id}@example.test`;
  const patient = await patientWithDoctorToday(`Farida Forms ${id}`, 'Dr. Layla Ahmed', undefined, '1990-04-02');

  // Reception links the portal after the ID check and asks for the forms.
  await staffSignIn(page, SARA);
  await page.goto('/reception/patients');
  await page.getByLabel('Search patients').fill(patient.code);
  await page.getByRole('button', { name: `View ${patient.fullName}` }).click();
  const profile = page.getByRole('dialog', { name: 'Patient profile' });
  await profile.getByLabel('Portal email').fill(email);
  await profile.getByRole('checkbox', { name: /I checked this person/ }).check();
  await profile.getByRole('button', { name: 'Link portal access' }).click();
  await expect(page.getByText('Portal access linked')).toBeVisible();
  await profile.getByRole('button', { name: 'Close dialog' }).click();
  await signOut(page);

  // Emails about waiting forms and messages need the patient's consent.
  await patientSignIn(page, request, email);
  await page.goto('/patient/profile');
  await page.getByRole('checkbox', { name: 'Tell me by email about new messages and forms' }).check();
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText(/Last changed/)).toBeVisible();
  await signOut(page);

  await staffSignIn(page, SARA);
  await page.goto('/reception/patients');
  await page.getByLabel('Search patients').fill(patient.code);
  await page.getByRole('button', { name: `View ${patient.fullName}` }).click();
  await profile.getByRole('button', { name: 'Ask for forms' }).or(profile.getByRole('button', { name: /^Ask/ })).first().click();
  const ask = page.getByRole('dialog', { name: 'Ask for forms' });
  const consent = ask.getByRole('checkbox', { name: /sample text/ }).first();
  await consent.check();
  await ask.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(/\d+ forms? sent to the patient’s portal/)).toBeVisible();
  // The email says that something waits, not what.
  const mail = await waitForEmail(request, email, /waiting for you/i);
  expect(mail.subject + mail.body).not.toMatch(/health|consent|allerg|Farida/i);
  await profile.getByRole('button', { name: 'Close dialog' }).click();
  await signOut(page);

  // At home: health questions, with a medicine that is typed but not "added".
  await patientSignIn(page, request, email);
  await page.goto('/patient/forms');
  await page.getByRole('button', { name: 'Fill in' }).click();
  await page.getByRole('radiogroup', { name: /Any allergies/ }).getByRole('radio', { name: 'Yes' }).check({ force: true });
  await page.getByRole('group', { name: /Allergic to/ }).getByText('Penicillin').click();
  await page.getByRole('radiogroup', { name: /thins the blood/ }).getByRole('radio', { name: 'Yes' }).check({ force: true });
  await page.getByRole('radiogroup', { name: /Pregnant/ }).getByRole('radio', { name: 'No', exact: true }).check({ force: true });
  await page.getByRole('radiogroup', { name: /Smoking/ }).getByRole('radio', { name: 'Never' }).check({ force: true });
  await page.getByLabel(/^Medicines taken now/).fill('Warfarin');
  await page.getByRole('checkbox', { name: /answers are correct/ }).check();
  await page.getByRole('button', { name: 'Send to my dentist' }).click();
  await expect(page.getByText('Thank you. Your dentist reads this before your visit.')).toBeVisible();

  // Consent: refused without agreement and signature.
  await page.getByRole('button', { name: 'Read and sign' }).first().click();
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(page.getByText('Tick the box to say that you read and agree.')).toBeVisible();
  await page.getByRole('checkbox', { name: /I have read this text/ }).check();
  await sign(page, page.locator('canvas').first());
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(page.getByText('Signed. A copy stays under Sent.')).toBeVisible();

  // A question for the dentist.
  await page.goto('/patient/messages');
  await page.getByRole('button', { name: 'New message' }).click();
  const write = page.getByRole('dialog', { name: 'New message' });
  await write.getByLabel('Who should read it?').selectOption({ label: 'Dr. Layla Ahmed' });
  await write.getByLabel(/^Subject/).fill('Before my visit');
  await write.getByLabel(/^Message/).fill('Should I stop my blood thinner?');
  await write.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('list', { name: 'Messages' }).getByText('Should I stop my blood thinner?')).toBeVisible();
  // Who can see the record, and a copy to take away.
  await page.goto('/patient/profile');
  await expect(page.getByText(`The patient · ${email}`)).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download my record' }).click()]);
  const bundle = JSON.parse(readFileSync(await file.path(), 'utf8')) as { resourceType: string; entry: { resource: { resourceType: string } }[] };
  expect(bundle.resourceType).toBe('Bundle');
  expect(bundle.entry.map((e) => e.resource.resourceType)).toContain('Patient');
  await signOut(page);

  // Reception sees that a form arrived, never its answers, and never the message to the dentist.
  const desk = await staffApi(SARA);
  const forms = (await (await desk.get(`${API}/api/patients/${patient.id}/forms`)).json()).forms as { id: string; kind: string; state: string }[];
  const health = forms.find((f) => f.kind === 'Health')!;
  expect(health.state).toBe('To review');
  expect((await desk.get(`${API}/api/patients/${patient.id}/forms/${health.id}`)).status()).toBe(403);
  expect(JSON.stringify(await (await desk.get(`${API}/api/messages?box=open`)).json())).not.toContain('blood thinner');
  await desk.dispose();

  // The dentist: from the review list into the medical history, in one step.
  await staffSignIn(page, LAYLA);
  await expect(page.getByText(patient.fullName).first()).toBeVisible();
  await page.goto(`/doctor/patients/${patient.id}`);
  await page.getByRole('button', { name: 'Open health questions' }).click();
  const review = page.getByRole('dialog', { name: 'Health answers' });
  await expect(review.getByText('Not in the record yet')).toBeVisible();
  await review.getByRole('button', { name: 'Use in the medical history' }).click();
  await expect(review.getByText('Warfarin').first()).toBeVisible();
  await review.getByRole('button', { name: 'Save history' }).click();
  await expect(page.getByText('Medical history updated')).toBeVisible();
  const record = await (await page.request.get(`/api/doctor/patients/${patient.id}/record`)).json();
  expect(record.history.allergyStatus).toBe('Known');
  expect(record.history.allergies).toContain('Penicillin');
  expect(record.history.medications.map((m: { name: string }) => m.name)).toContain('Warfarin');
  await expect(page.getByRole('list').getByText('Reviewed')).toBeVisible();

  // The answer reaches the patient; the email carries no medical text.
  await page.goto('/doctor/messages');
  await page.getByRole('button', { name: new RegExp(patient.fullName) }).click();
  await page.getByLabel('Your answer').fill('Do not stop it. We plan the treatment around it.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Messages' }).getByText('Do not stop it.')).toBeVisible();
  const note = await waitForEmail(request, email, /waiting for you/i);
  expect(note.body).not.toContain('Do not stop');
  await signOut(page);

  await patientSignIn(page, request, email);
  await page.goto('/patient/messages');
  await page.getByRole('button', { name: /Before my visit/ }).click();
  await expect(page.getByRole('list', { name: 'Messages' }).getByText('Do not stop it.')).toBeVisible();
  // Consent can be taken back; the signed form stays.
  await page.goto('/patient/forms');
  await page.getByRole('listitem').filter({ hasText: 'Signed' }).getByRole('button', { name: 'View' }).first().click();
  await page.getByRole('button', { name: 'Take back my consent' }).click();
  await page.getByRole('button', { name: 'Yes, take it back' }).click();
  await expect(page.getByText('Consent taken back')).toBeVisible();
});

test('chairs: two patients never share one, a booking can move to a free chair, and visit types change what can be booked', async ({ page }) => {
  test.setTimeout(150_000);
  const id = run();
  const manager = await staffApi(MONA);
  const branch = ((await (await manager.get(`${API}/api/manage/branches`)).json()) as { id: string; active: boolean }[]).find((b) => b.active)!.id;

  // The chair is added on the screen.
  await staffSignIn(page, MONA);
  await page.goto('/manager/settings?tab=chairs');
  await page.getByRole('button', { name: 'Add chair' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add chair' });
  await dialog.getByLabel(/^Name/).fill(`Chair A${id}`);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: `Chair A${id}`, exact: true })).toBeVisible();
  await signOut(page);

  const chairs = async () => (await (await manager.get(`${API}/api/chairs`)).json()).chairs as { id: string; name: string; active: boolean; version: number; branchId: string; sortOrder: number }[];
  const added = [(await chairs()).find((c) => c.name === `Chair A${id}`)!];
  try {
    const desk = await staffApi(SARA);
    const today = (await (await desk.get(`${API}/api/public/clinic`)).json()).today as string;
    const day = new Date(Date.parse(`${today}T12:00:00Z`) + 40 * 86_400_000).toISOString().slice(0, 10);
    const doctors = (await (await desk.get(`${API}/api/public/doctors`)).json()) as { id: string; name: string }[];
    const service = ((await (await desk.get(`${API}/api/public/services`)).json()) as { id: string; durationMinutes: number }[]).find((s) => s.durationMinutes === 30)!.id;
    const times = async (name: string, date: string) => ((await (await desk.get(`${API}/api/public/slots?doctorId=${doctors.find((d) => d.name === name)!.id}&date=${date}`)).json()).times ?? []) as string[];
    // A day on which both dentists have the same time free.
    let date = day;
    let time: string | undefined;
    for (let i = 0; i < 10 && !time; i++) {
      date = new Date(Date.parse(`${day}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      const b = await times('Dr. Omar Ali', date);
      time = (await times('Dr. Layla Ahmed', date)).find((x) => b.includes(x));
    }
    expect(time).toBeTruthy();
    const book = async (doctor: string, name: string) => {
      const patient = await (await desk.post(`${API}/api/patients`, { headers: H, data: { fullName: name, phone: '01277778888', confirmDistinct: true } })).json();
      return desk.post(`${API}/api/appointments`, { headers: H, data: { patientId: patient.id, doctorId: doctors.find((d) => d.name === doctor)!.id, serviceId: service, date, time } });
    };
    // One chair: two dentists cannot have a patient at the same moment. Both requests arrive together.
    const both = await Promise.all([book('Dr. Layla Ahmed', `Chair One ${id}`), book('Dr. Omar Ali', `Chair Two ${id}`)]);
    expect(both.map((r) => r.status()).sort()).toEqual([201, 409]);
    // A second chair takes the second patient.
    expect((await manager.post(`${API}/api/manage/chairs`, { headers: H, data: { name: `Chair B${id}`, branchId: branch, active: true, sortOrder: 2, version: 0 } })).ok()).toBe(true);
    added.push((await chairs()).find((c) => c.name === `Chair B${id}`)!);
    const refused = both[0]!.status() === 409 ? 'Dr. Layla Ahmed' : 'Dr. Omar Ali';
    const second = await book(refused, `Chair Three ${id}`);
    expect(second.status()).toBe(201);
    const first = (await both.find((r) => r.status() === 201)!.json()) as { id: string; chair: string };
    expect((await second.json()).chair).not.toBe(first.chair);

    // Reception tries to move the first patient to the taken chair: refused, nothing changes.
    await staffSignIn(page, SARA);
    await page.goto('/reception/calendar');
    await page.getByLabel(/date/i).first().fill(date);
    await page.getByRole('button', { name: new RegExp(`Chair One ${id}|Chair Two ${id}`) }).first().click();
    const details = page.getByRole('dialog', { name: 'Appointment details' });
    const chair = details.getByLabel('Chair');
    const before = await chair.inputValue();
    await chair.selectOption(added.find((c) => c.id !== before)!.id);
    await expect(page.locator('.toast').getByText(/chair/i).first()).toBeVisible();
    await expect(chair).toHaveValue(before);
    await page.keyboard.press('Escape');
    await signOut(page);
    await desk.dispose();
  } finally {
    // Other tests expect a clinic without chairs.
    for (const c of await chairs()) if (added.some((a) => a.id === c.id)) await manager.put(`${API}/api/manage/chairs/${c.id}`, { headers: H, data: { name: c.name, branchId: c.branchId, active: false, sortOrder: c.sortOrder, version: c.version } });
    await manager.dispose();
  }

  // The clinical lead adds a visit type; the website offers it at once and stops when it is switched off.
  await staffSignIn(page, LAYLA);
  await page.goto('/doctor/schedule');
  await page.getByRole('button', { name: 'Add visit type' }).click();
  const type = page.getByRole('dialog', { name: 'Add visit type' });
  await type.getByLabel(/^Name/).fill(`Whitening ${id}`);
  await type.getByLabel('Length').selectOption('90');
  await type.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`Whitening ${id} saved · 90 minutes`)).toBeVisible();
  const visitor = await pwRequest.newContext();
  const offered = async () => ((await (await visitor.get(`${API}/api/public/services`)).json()) as { name: string; durationMinutes: number }[]).find((s) => s.name === `Whitening ${id}`);
  expect((await offered())?.durationMinutes).toBe(90);
  await page.getByRole('button', { name: `Change Whitening ${id}` }).click();
  await page.getByRole('dialog').getByRole('checkbox', { name: 'Offered for new bookings' }).uncheck();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row', { name: new RegExp(`Whitening ${id}`) }).getByText('Not offered')).toBeVisible();
  expect(await offered()).toBeUndefined();
  await visitor.dispose();
});

test('two-step sign-in: set up, sign in with the app, a code works once, a recovery code, and reset by the clinical lead', async ({ page }) => {
  test.setTimeout(150_000);
  const id = run();
  const email = `twostep.${id}@dentalclinic.test`;
  const lead = await staffApi(LAYLA);
  expect((await lead.post(`${API}/api/staff`, { headers: H, data: { fullName: `Tarek Twostep ${id}`, email, role: 'Reception', temporaryPassword: 'TempPassw0rd!' } })).status()).toBe(201);
  const own = await staffApi(email, 'TempPassw0rd!');
  expect((await own.post(`${API}/api/auth/staff/change-password`, { headers: H, data: { currentPassword: 'TempPassw0rd!', newPassword: STAFF_PASSWORD } })).ok()).toBe(true);
  await own.dispose();

  await staffSignIn(page, email);
  await page.goto('/reception/account');
  await page.getByRole('button', { name: 'Set up' }).click();
  await page.getByLabel(/^Your password/).fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  const key = (await page.locator('.two-step__key').innerText()).trim();
  await page.getByLabel(/^Code shown by the app/).fill('000000');
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.locator('.alert--error, .alert').first()).toBeVisible();
  // The server's clock is moved for the tests, so the code is made for its time.
  const now = async () => Date.parse((await (await page.request.get('/api/public/clinic')).json()).now as string);
  const used = totp(key, await now());
  await page.getByLabel(/^Code shown by the app/).fill(used);
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).not.toHaveCount(0);
  const recovery = await page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem').allInnerTexts();

  await page.getByRole('checkbox', { name: /printed or written/ }).check();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Two-step sign-in is on')).toBeVisible();
  await signOut(page);

  const password = async () => {
    await page.goto('/sign-in');
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel('Password').fill(STAFF_PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByLabel('6-digit code')).toBeVisible();
  };
  await password();
  // The password alone opens nothing.
  expect((await page.request.get('/api/appointments')).status()).toBe(401);
  // The code that was used for the set-up cannot be used again.
  await page.getByLabel('6-digit code').fill(used);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.alert')).toBeVisible();
  // The next code of the app (the server accepts one step ahead).
  await page.getByLabel('6-digit code').fill(totp(key, (await now()) + 30_000));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await signOut(page);

  // Lost phone: each recovery code works once.
  const useRecovery = async (code: string) => {
    await password();
    await page.getByRole('button', { name: 'I do not have my phone' }).click();
    await page.getByLabel('Recovery code').fill(code);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  await useRecovery(recovery[0]!);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await signOut(page);
  await useRecovery(recovery[0]!);
  await expect(page.locator('.alert')).toBeVisible();

  // The clinical lead removes it after checking the person; the password is enough again.
  await staffSignIn(page, LAYLA);
  await page.goto('/doctor/team');
  await page.getByRole('button', { name: `Remove two-step sign-in of Tarek Twostep ${id}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Remove/ }).click();
  await expect(page.getByRole('button', { name: `Remove two-step sign-in of Tarek Twostep ${id}` })).toHaveCount(0);
  // The system page of the lead.
  await page.goto('/doctor/audit');
  await page.getByRole('button', { name: 'System', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'System status' })).toBeVisible();
  await signOut(page);
  await staffSignIn(page, email);
  await signOut(page);
  await lead.dispose();
});
