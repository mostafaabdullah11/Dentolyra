import { expect, request as pwRequest, test, type Locator, type Page } from '@playwright/test';
import { API, LAYLA, SARA, STAFF_PASSWORD, expectNoHorizontalOverflow, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

/**
 * E2E 27 — Phase 7 on the real stack: every specialty from its first visit to a later one, through the visit, the dental
 * chart, the treatment list, the patient's record and the follow-up list. Each test brings its own doctor, so the tests
 * do not compete for appointment times.
 */
const H = { 'X-Requested-With': 'DentalClinic' };
const shots = process.env.SHOTS; // optional folder for review screenshots
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};
let serial = 0;
/** Different for every call, also within the same millisecond. */
const unique = () => `${Date.now().toString(36)}${(serial++).toString(36)}`;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function clinicToday() {
  const api = await pwRequest.newContext();
  const { today } = await (await api.get(`${API}/api/public/clinic`)).json();
  await api.dispose();
  return today as string;
}

/** A new doctor who works all day, created the way the clinical lead does it. */
async function newDoctor() {
  const key = unique();
  const doctor = { name: `Dr. Specialist ${key}`, email: `specialist.${key}@dentalclinic.test` };
  const lead = await pwRequest.newContext();
  expect((await lead.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: LAYLA, password: STAFF_PASSWORD } })).ok()).toBe(true);
  expect((await lead.post(`${API}/api/staff`, { headers: H, data: { fullName: doctor.name, email: doctor.email, role: 'Doctor', specialty: 'General Dentistry', temporaryPassword: 'TempPassw0rd!' } })).status()).toBe(201);
  await lead.dispose();
  const own = await pwRequest.newContext();
  await own.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: doctor.email, password: 'TempPassw0rd!' } });
  expect((await own.post(`${API}/api/auth/staff/change-password`, { headers: H, data: { currentPassword: 'TempPassw0rd!', newPassword: STAFF_PASSWORD } })).ok()).toBe(true);
  expect((await own.put(`${API}/api/doctor/availability`, { headers: H, data: { workDays: 127, workStart: '09:00', workEnd: '17:00', breakStart: '', breakEnd: '', room: 'Room 7' } })).ok()).toBe(true);
  await own.dispose();
  return doctor;
}

const go = (page: Page, step: string) => page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: new RegExp(step) }).click();
/** A record in the visit, by its title ("Crown · 16"). */
const record = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });
const choose = (box: Locator, field: RegExp, option: string) => box.getByRole('combobox', { name: field }).selectOption(option);
const tap = (box: Locator, button: string) => box.getByRole('button', { name: button, exact: true }).click();
/** One of several buttons that share their names with other questions ("Good", "Class II"). */
const pick = (box: Locator, question: string, option: string) => box.getByRole('group', { name: question, exact: true }).getByRole('button', { name: option, exact: true }).click();
const radio = (box: Locator, name: string) => box.getByRole('radio', { name, exact: true }).click();
const saved = (page: Page) => expect(page.getByRole('region', { name: 'Current patient' }).getByText(/Draft saved/)).toBeVisible({ timeout: 15_000 });

/** Opens the patient's visit of today and fills in what every visit needs, up to the Specialist care step. */
async function openVisit(page: Page, patient: { fullName: string }, { first = false, tooth = '' } = {}) {
  const start = page.getByRole('button', { name: /Start visit|Continue visit/ });
  await page.goto('/doctor');
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).filter({ has: start }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(patient.fullName)).toBeVisible();
  if (first) {
    await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
    await page.getByRole('radio', { name: 'No known allergies' }).click();
    await page.getByRole('button', { name: 'Save history' }).click();
  }
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  await go(page, 'Diagnosis');
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  if (tooth) await page.getByLabel('4. Tooth / affected area').selectOption(tooth);
  await go(page, 'Specialist care');
}

/** A new record. `kind` is null for a specialty with only one. Returns the record's section. */
async function startRecord(page: Page, specialty: string, kind: string | null, title: string, teeth: number[] = []) {
  await page.getByRole('button', { name: 'Start a new record' }).click();
  const picker = page.getByRole('region', { name: 'Start a record' });
  await picker.getByRole('button', { name: new RegExp(`^${specialty}`) }).click();
  if (kind) await radio(picker, kind);
  for (const t of teeth) await picker.getByRole('button', { name: new RegExp(`^Tooth ${t}\\b`) }).click();
  await tap(picker, 'Start record');
  await expect(record(page, title)).toBeVisible();
  return record(page, title);
}

async function continueRecord(page: Page, title: string) {
  await page.getByRole('button', { name: `Continue ${title}` }).click();
  await expect(record(page, title)).toBeVisible();
  return record(page, title);
}

async function sign(page: Page) {
  await saved(page);
  await go(page, 'Review & sign');
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible({ timeout: 15_000 });
}

const openRecord = (page: Page, patient: { id: string }, view = 'specialty') => page.goto(`/doctor/patients/${patient.id}?view=${view}`);
/** The tooth on the 2D chart of the record, with what is charted on it. */
async function expectCharted(page: Page, patient: { id: string }, tooth: number, finding: RegExp) {
  await openRecord(page, patient, 'chart');
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  await expect(page.getByRole('button', { name: new RegExp(`^Tooth ${tooth}\\b.*${finding.source}`) }).first()).toBeVisible();
}

test('endodontics: diagnosis, canals, root filling and follow-up over three visits', async ({ page }) => {
  test.setTimeout(240_000);
  const title = 'Root canal treatment · 36';
  const doctor = await newDoctor();
  const patient = await patientWithDoctorToday(`Endo Course ${unique()}`, doctor.name);
  await staffSignIn(page, doctor.email);

  // ---- Visit 1: diagnosis. Signing waits for the two diagnoses, which only the dentist chooses. ----
  await openVisit(page, patient, { first: true });
  await page.getByRole('button', { name: 'Start a new record' }).click();
  await expect(page.getByRole('region', { name: 'Start a record' }).locator('.spec-card')).toHaveCount(7);
  await shot(page, '01-specialties');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  let rec = await startRecord(page, 'Endodontics', 'Root canal treatment', title, [36]);
  await pick(rec, 'Cold test', 'Lingering pain');
  await rec.getByLabel(/^Electric pulp test/).fill('32');
  await go(page, 'Review & sign');
  await expect(page.getByRole('link', { name: `${title}: Choose the pulp diagnosis.` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign & finalize visit' })).toBeDisabled();
  await page.getByRole('link', { name: `${title}: Choose the apical diagnosis.` }).click();
  await choose(rec, /^Pulp diagnosis/, 'Symptomatic irreversible pulpitis');
  await choose(rec, /^Apical diagnosis/, 'Symptomatic apical periodontitis');
  await expect(rec.getByText('Complete', { exact: true })).toBeVisible();
  // One click plans it on the chart and in the treatment list.
  await tap(rec, 'Plan the root canal treatment');
  await expect(rec.getByText('Added to this visit.')).toBeVisible();
  await shot(page, '02-endo-assessment');
  await go(page, 'Treatment');
  await expect(page.getByText('Tooth 36 · Planned')).toBeVisible();
  await sign(page);

  // ---- Visit 2: the record continues; the canals are measured. ----
  await patientWithDoctorToday('', doctor.name, patient);
  await openVisit(page, patient);
  rec = await continueRecord(page, title);
  await radio(rec, 'Cleaning and shaping');
  await expect(rec.getByText(/^Nothing is recorded\./)).toBeVisible();
  await pick(rec, 'Isolation', 'Rubber dam');
  await expect(rec.getByText('Record at least one canal.')).toBeVisible();
  await tap(rec, 'Add canal');
  await rec.getByLabel('Canal, row 1').selectOption('MB');
  await rec.getByLabel('Working length, row 1').fill('99');
  await expect(rec.getByText(/must be between 8 and 35 mm/)).toBeVisible();
  await expect(page.getByText('Not saved · check specialist care values')).toBeVisible();
  await rec.getByLabel('Working length, row 1').fill('20.5');
  await rec.getByLabel('File size, row 1').fill('30');
  await tap(rec, 'Add canal');
  await rec.getByLabel('Canal, row 2').selectOption('Distal');
  await rec.getByLabel('Working length, row 2').fill('21');
  await rec.getByRole('button', { name: 'Earlier visits (1)' }).click();
  await expect(rec.getByText('Symptomatic irreversible pulpitis').first()).toBeVisible();
  await saved(page);
  await shot(page, '03-endo-canals');
  // The draft survives a reload.
  await page.reload();
  await expect(rec.getByLabel('Working length, row 2')).toHaveValue('21');
  await sign(page);

  // ---- Visit 3: the canals are filled. The step planned in visit 1 is completed, not listed twice. ----
  await patientWithDoctorToday('', doctor.name, patient);
  await openVisit(page, patient);
  rec = await continueRecord(page, title);
  await radio(rec, 'Root filling');
  await rec.getByRole('button', { name: /^Copy from/ }).click();
  await expect(rec.getByLabel('Working length, row 1')).toHaveValue('20.5');
  await rec.getByLabel('Filled, row 1').check();
  await rec.getByLabel('Filled, row 2').check();
  await choose(rec, /^Filling technique/, 'Single cone with bioceramic sealer');
  await expect(rec.getByText(/marks the earlier plan as done/)).toBeVisible();
  await tap(rec, 'Root canal treatment done');
  await choose(rec, /^See again/, 'In 6 months');
  await go(page, 'Treatment');
  await expect(page.getByRole('region', { name: 'Planned in earlier visits' }).getByRole('checkbox')).toBeChecked();
  await expect(page.getByText('No treatment added')).toBeVisible();
  await go(page, 'Review & sign');
  await expect(page.getByLabel('Next visit')).toHaveValue('180');
  await sign(page);
  // Signed: readable, no longer editable.
  await go(page, 'Specialist care');
  await expect(rec.getByText('Single cone with bioceramic sealer')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start a new record' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0);

  // ---- The record, the chart, the timeline and the follow-up list all tell the same story. ----
  await openRecord(page, patient);
  const card = page.getByRole('article', { name: title });
  await expect(card.locator('.spec-track .is-done')).toHaveCount(3);
  await expect(card.getByText(/^Review due/)).toBeVisible();
  await tap(card, 'Show all 3 visits');
  await expect(card.getByRole('link', { name: 'Open visit' })).toHaveCount(3);
  await shot(page, '04-endo-record');
  await expectCharted(page, patient, 36, /Root canal treatment, done/);
  await page.goto(`/doctor/patients/${patient.id}`);
  for (const stage of ['Assessment', 'Cleaning and shaping', 'Root filling']) await expect(page.getByText(`${title}: ${stage}`).first()).toBeVisible();
  await page.goto('/doctor/follow-ups');
  await page.getByRole('listitem').filter({ hasText: title }).getByRole('link', { name: patient.fullName }).click();
  await expect(page.getByRole('article', { name: title })).toBeVisible();
});

test('implants: the plan, a traceable implant and its stability over time, next to the X-ray', async ({ page }) => {
  test.setTimeout(200_000);
  const title = 'Dental implant · 46';
  const doctor = await newDoctor();
  const patient = await patientWithDoctorToday(`Implant Course ${unique()}`, doctor.name);
  await staffSignIn(page, doctor.email);

  await openVisit(page, patient, { first: true });
  let rec = await startRecord(page, 'Implants', null, title, [46]);
  await rec.getByLabel(/^Bone width/).fill('7.5');
  await rec.getByLabel(/^Bone height/).fill('12');
  await expect(rec.getByText('Confirm that an X-ray or CBCT was reviewed.')).toBeVisible();
  await rec.getByRole('checkbox', { name: /^X-ray or CBCT reviewed/ }).check();
  await tap(rec, 'Plan the implant');
  await sign(page);

  // Between the visits an X-ray of the site is added to the record.
  await openRecord(page, patient, 'images');
  await page.getByTestId('image-library').getByRole('button', { name: 'Add images' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add X-rays, photos or documents' });
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 200;
    const g = c.getContext('2d')!;
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `rgb(${[0, 0, 0].map(() => Math.floor(Math.random() * 200)).join()})`;
      g.fillRect(Math.random() * 320, Math.random() * 200, 24, 24);
    }
    return c.toDataURL('image/png');
  });
  await dialog.locator('input[type="file"]').setInputFiles([{ name: 'site.png', mimeType: 'image/png', buffer: Buffer.from(dataUrl.split(',')[1]!, 'base64') }]);
  await dialog.getByLabel(/^What it is/).selectOption('periapical');
  await dialog.getByLabel('Teeth (FDI)').fill('46');
  await dialog.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByText(/^1 image added/)).toBeVisible({ timeout: 20_000 });

  await patientWithDoctorToday('', doctor.name, patient);
  await openVisit(page, patient);
  rec = await continueRecord(page, title);
  await expect(rec.getByRole('region', { name: 'X-rays and photos for this treatment' }).getByRole('link', { name: /^Open Periapical X-ray of 46/ })).toBeVisible();
  await radio(rec, 'Placement');
  await rec.getByLabel(/^Implant system/).fill('Demo Implant Co., line A');
  await rec.getByLabel(/^Diameter/).fill('4.1');
  await rec.getByLabel(/^Length/).fill('10');
  await rec.getByLabel(/^Insertion torque/).fill('35');
  await rec.getByRole('spinbutton', { name: /^Stability/ }).fill('68');
  // Without its lot number the implant could not be traced in a recall.
  await expect(rec.getByText('Record the lot number, so the implant can be traced.')).toBeVisible();
  await rec.getByLabel(/^Lot number/).fill('LOT-2026-118');
  await expect(rec.getByText('Complete', { exact: true })).toBeVisible();
  await tap(rec, 'Implant placed');
  await shot(page, '05-implant-placement');
  await sign(page);

  await patientWithDoctorToday('', doctor.name, patient);
  await openVisit(page, patient);
  rec = await continueRecord(page, title);
  await radio(rec, 'Healing check');
  await expect(rec.getByText(/^Last, .*: 68$/)).toBeVisible();
  await rec.getByRole('spinbutton', { name: /^Stability/ }).fill('74');
  await sign(page);

  await openRecord(page, patient);
  const card = page.getByRole('article', { name: title });
  await expect(card.getByRole('group', { name: /^Stability \(ISQ\): .* 68, .* 74$/ })).toBeVisible();
  await card.getByRole('button', { name: /^Latest value of everything recorded/ }).click();
  await expect(card.locator('.spec-latest').getByText('LOT-2026-118')).toBeVisible();
  await shot(page, '06-implant-record');
  await expectCharted(page, patient, 46, /Implant, done/);
});

test('orthodontics: braces only after the plan was accepted, measurements compared, usable on a phone', async ({ page }) => {
  test.setTimeout(200_000);
  const doctor = await newDoctor();
  const patient = await patientWithDoctorToday(`Ortho Course ${unique()}`, doctor.name);
  await staffSignIn(page, doctor.email);

  await openVisit(page, patient, { first: true });
  let rec = await startRecord(page, 'Orthodontics', 'Fixed braces', 'Fixed braces');
  await rec.getByLabel(/^Overjet/).fill('7.5');
  await rec.getByLabel(/^Overbite/).fill('4');
  await pick(rec, 'Right molar relation', 'Class II');
  await radio(rec, 'Appliance fitted');
  await expect(rec.getByText('Confirm that the treatment plan was accepted before fitting an appliance.')).toBeVisible();
  await rec.getByRole('checkbox', { name: /^Treatment plan accepted and signed/ }).check();
  await choose(rec, /^Upper wire/, '0.014 NiTi');
  await tap(rec, 'Appliance fitted');
  await expect(rec.getByText('Added to this visit.')).toBeVisible();
  await shot(page, '07-ortho-fitted');
  await sign(page);

  await patientWithDoctorToday('', doctor.name, patient);
  await openVisit(page, patient);
  rec = await continueRecord(page, 'Fixed braces');
  await radio(rec, 'Aligning');
  await rec.getByLabel(/^Overjet/).fill('5');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
  await shot(page, '08-ortho-phone');
  await page.setViewportSize({ width: 1366, height: 900 });
  // Stopping a treatment needs its reason.
  await radio(rec, 'Stopped');
  await expect(rec.getByText('Say why the treatment was stopped.')).toBeVisible();
  await radio(rec, 'Continuing');
  await choose(rec, /^See again/, 'In 1 month');
  await sign(page);

  await openRecord(page, patient);
  const card = page.getByRole('article', { name: 'Fixed braces' });
  await expect(card.getByRole('group', { name: /^Overjet \(mm\): .* 7\.5 mm, .* 5 mm$/ })).toBeVisible();
  await shot(page, '09-ortho-record');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
  await shot(page, '09-ortho-record-phone');
});

test('prosthodontics: a bridge from planning through the laboratory to fitting, overdue work in the follow-ups', async ({ page }) => {
  test.setTimeout(200_000);
  const title = 'Bridge · 16, 15, 14';
  const today = await clinicToday();
  const doctor = await newDoctor();
  const patient = await patientWithDoctorToday(`Bridge Course ${unique()}`, doctor.name);
  await staffSignIn(page, doctor.email);

  await openVisit(page, patient, { first: true });
  let rec = await startRecord(page, 'Prosthodontics', 'Bridge', title, [14, 15, 16]);
  await choose(rec, /^Material/, 'Zirconia');
  await expect(rec.getByText('List the teeth of the bridge and their role.')).toBeVisible();
  await tap(rec, 'List 16, 15, 14 below');
  await rec.getByLabel('Role, row 2').selectOption('Pontic');
  await tap(rec, 'Plan the bridge');
  // The impression is taken in the same visit and sent away.
  await radio(rec, 'Impression');
  await rec.getByRole('textbox', { name: 'Laboratory' }).fill('Demo Dental Laboratory');
  await rec.getByLabel(/^Sent on/).fill(addDays(today, -14));
  await rec.getByLabel(/^Due back on/).fill(addDays(today, -2));
  await shot(page, '10-bridge-lab');
  await sign(page);

  await page.goto('/doctor/follow-ups');
  await expect(page.getByText(/^Laboratory work: sent .*, was due/)).toBeVisible();
  await shot(page, '11-follow-ups');

  await patientWithDoctorToday('', doctor.name, patient);
  await openVisit(page, patient);
  await expect(page.getByText(/^Waiting for: laboratory work, sent .*, due/)).toBeVisible();
  rec = await continueRecord(page, title);
  await radio(rec, 'Fitted');
  await rec.getByLabel(/^Received on/).fill(today);
  await expect(rec.getByText('Record what it was fixed with.')).toBeVisible();
  await choose(rec, /^Fixed with/, 'Resin cement');
  await pick(rec, 'Fit', 'Good');
  // The units of the bridge come from the plan, so fitting it updates the chart.
  await rec.getByRole('button', { name: 'Design', exact: true }).click();
  await rec.getByRole('button', { name: /^Copy from/ }).click();
  await tap(rec, 'Bridge fitted');
  await radio(rec, 'Completed');
  await shot(page, '12-bridge-fitted');
  await sign(page);

  await page.goto('/doctor/follow-ups');
  await expect(page.getByText('No specialist treatment to follow')).toBeVisible();
  await openRecord(page, patient);
  await expect(page.getByRole('article', { name: title }).getByText('Completed', { exact: true })).toBeVisible();
  await expectCharted(page, patient, 15, /Bridge pontic.*, done/);
  await expect(page.getByRole('button', { name: /^Tooth 16\b.*Bridge abutment.*, done/ }).first()).toBeVisible();
});

test('periodontics: the dentist stages the disease beside today’s figures, and the gum chart prints with a code', async ({ page, browser }) => {
  test.setTimeout(200_000);
  const doctor = await newDoctor();
  const patient = await patientWithDoctorToday(`Perio Course ${unique()}`, doctor.name);
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await staffSignIn(page, doctor.email);

  await openVisit(page, patient, { first: true });
  await go(page, 'Examination');
  await page.getByRole('button', { name: 'Start six-point chart' }).click();
  const buccal = page.getByRole('grid', { name: 'Upper arch, buccal side' });
  await buccal.getByRole('gridcell', { name: /^18 distobuccal depth/ }).click();
  // The whole mouth: 17 has 6, 3 and a bleeding 7; 16 starts with 5.
  await page.keyboard.type(`323637b533${'323'.repeat(61)}`);
  await expect(page.getByRole('group', { name: 'Periodontal figures' })).toContainText('Sites probed192');
  expect(pageErrors).toEqual([]); // no reading is lost, however fast it is typed
  await page.getByRole('button', { name: 'Upper arch', exact: true }).click(); // the walk ended in the lower jaw
  await buccal.getByRole('gridcell', { name: /^17 mesiobuccal recession/ }).click();
  await page.keyboard.type('1');
  await expect(buccal.getByRole('gridcell', { name: '17 mesiobuccal recession: 1 mm' })).toBeVisible();
  await page.getByLabel('Periodontal note (optional)').fill('Probed with a UNC-15 probe, synthetic note. '.repeat(11).trim());

  await go(page, 'Specialist care');
  const rec = await startRecord(page, 'Periodontics', null, 'Periodontal care');
  const figures = rec.getByRole('group', { name: 'Periodontal figures' });
  await expect(figures.getByText(/^Today’s chart/)).toBeVisible();
  await expect(figures.getByText('8 mm').first()).toBeVisible(); // a 7 mm pocket and 1 mm recession
  // The figures stand next to the form; nothing is chosen for the dentist.
  await expect(rec.getByRole('combobox', { name: /^Diagnosis/ })).toHaveValue('');
  await choose(rec, /^Diagnosis/, 'Periodontitis');
  await expect(rec.getByText('Choose the stage of periodontitis.')).toBeVisible();
  await pick(rec, 'Stage', 'III');
  await pick(rec, 'Grade', 'B');
  await tap(rec, 'Plan cleaning below the gum');
  await shot(page, '13-perio-staging');
  await sign(page);

  await openRecord(page, patient, 'perio');
  await page.getByRole('link', { name: 'Print this chart' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Periodontal chart' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Upper jaw' }).getByRole('row', { name: /^Depth 3 2 3 6 3 7 5/ })).toBeVisible();
  await expect(page.getByText(/Dentist’s diagnosis and stage: .*Diagnosis: Periodontitis\. Stage: III\. Grade: B/)).toBeVisible();
  const code = (await page.locator('.print-code').textContent())!.trim();
  await shot(page, '14-perio-print');
  // One A4 page, landscape.
  const pdf = await page.pdf({ preferCSSPageSize: true, path: shots ? `${shots}/14-perio-print.pdf` : undefined });
  expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length).toBe(1);

  // Anyone holding the paper can check that it is genuine, without seeing whose it is or what it says.
  const anon = await (await browser.newContext()).newPage();
  await anon.goto(`/verify/${code}`);
  await expect(anon.getByText('Matches the clinic’s record')).toBeVisible();
  await expect(anon.getByText('Periodontal chart').first()).toBeVisible();
  await expect(anon.getByText(patient.fullName)).toHaveCount(0);
  await expect(anon.getByText(/Periodontitis/)).toHaveCount(0);
  await anon.context().close();
});

test('paediatric care: primary teeth, the guardian’s agreement and the treated teeth on the chart', async ({ page }) => {
  test.setTimeout(150_000);
  const doctor = await newDoctor();
  const patient = await patientWithDoctorToday(`Child Course ${unique()}`, doctor.name, undefined, '2019-03-14');
  await staffSignIn(page, doctor.email);

  await openVisit(page, patient, { first: true });
  const rec = await startRecord(page, 'Paediatric', null, 'Child dental care');
  const facts = rec.getByRole('group', { name: 'About this child' });
  await expect(facts.getByText('7', { exact: true })).toBeVisible();
  await expect(facts.getByText('Not checked by Reception')).toBeVisible();
  await radio(rec, 'Treatment');
  await choose(rec, /^Came with/, 'Mother');
  await expect(rec.getByText('Confirm that the parent or guardian agreed to today’s care.')).toBeVisible();
  await rec.getByRole('checkbox', { name: /^Parent or guardian agreed/ }).check();
  await choose(rec, /^Behaviour/, '3 Positive');
  const treated = rec.getByRole('region', { name: 'Teeth treated' });
  await tap(treated, 'Add tooth');
  await treated.getByLabel('Tooth, row 1').selectOption('85');
  await treated.getByLabel('Treatment, row 1').selectOption('Hall crown');
  await tap(rec, 'Add the treated teeth');
  await expect(facts.getByText('1 (0 decayed, 0 missing, 1 filled)')).toBeVisible();
  await shot(page, '15-child');
  await sign(page);

  await openRecord(page, patient);
  await expect(page.getByRole('article', { name: 'Child dental care' }).getByText('3 Positive')).toBeVisible();
  await openRecord(page, patient, 'chart');
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  await expect(page.getByRole('button', { name: /^Tooth 85\b.*Crown, done/ }).first()).toBeVisible();
});

test('oral surgery: consent, the four safety checks, the removed tooth and healing; a biopsy waits for its result', async ({ page }) => {
  test.setTimeout(220_000);
  const title = 'Impacted tooth removal · 38';
  const today = await clinicToday();
  const doctor = await newDoctor();
  const patient = await patientWithDoctorToday(`Surgery Course ${unique()}`, doctor.name);
  await staffSignIn(page, doctor.email);

  await openVisit(page, patient, { first: true });
  let rec = await startRecord(page, 'Oral surgery', 'Impacted tooth removal', title, [38]);
  await pick(rec, 'Consent', 'Signed');
  await expect(rec.getByText('Record which risks were explained.')).toBeVisible();
  await pick(rec, 'Risks explained', 'Bleeding');
  await pick(rec, 'Risks explained', 'Numb lip or tongue');
  await tap(rec, 'Plan the extraction');
  // A second record in the same visit: a biopsy without a tooth.
  rec = await startRecord(page, 'Oral surgery', 'Biopsy', 'Biopsy');
  await radio(rec, 'Operation');
  for (const check of ['Right patient', 'Right site', 'Allergies checked']) await tap(rec, check);
  await expect(rec.getByText('Tick all four safety checks.')).toBeVisible();
  await tap(rec, 'X-ray on screen');
  await expect(rec.getByText('Tick all four safety checks.')).toHaveCount(0);
  await choose(rec, /^Bleeding/, 'Controlled');
  await rec.getByRole('checkbox', { name: /^Aftercare explained/ }).check();
  await rec.getByLabel(/^Sent to the laboratory on/).fill(today);
  await tap(rec, 'Operation done');
  await shot(page, '16-surgery-checks');
  await sign(page);
  await page.goto('/doctor/follow-ups');
  await expect(page.getByText(/^Biopsy result: sent .*, not back yet$/)).toBeVisible();

  await patientWithDoctorToday('', doctor.name, patient);
  await openVisit(page, patient);
  rec = await continueRecord(page, title);
  await radio(rec, 'Operation');
  for (const check of ['Right patient', 'Right site', 'Allergies checked', 'X-ray on screen']) await tap(rec, check);
  await choose(rec, /^Bleeding/, 'Controlled');
  await rec.getByRole('checkbox', { name: /^Aftercare explained/ }).check();
  await tap(rec, 'Tooth removed');
  await choose(rec, /^See again/, 'In 1 week');
  rec = await continueRecord(page, 'Biopsy');
  await radio(rec, 'Review');
  await choose(rec, /^Wound/, 'Healing well');
  await rec.getByLabel(/^Result received on/).fill(today);
  await rec.getByRole('textbox', { name: 'Result', exact: true }).fill('Fibroma, no further treatment (synthetic).');
  await radio(rec, 'Completed');
  await shot(page, '17-surgery-result');
  await sign(page);

  await page.goto('/doctor/follow-ups');
  await expect(page.getByText(/^Review due/)).toBeVisible();
  await expect(page.getByText(/^Biopsy result/)).toHaveCount(0);
  await expectCharted(page, patient, 38, /Extraction, done/);
});

test('shared care, access, changes before signing and a lost connection', async ({ page, context }) => {
  test.setTimeout(220_000);
  const title = 'Root canal treatment · 46';
  const first = await newDoctor();
  const second = await newDoctor();
  const patient = await patientWithDoctorToday(`Shared Care ${unique()}`, first.name);
  await staffSignIn(page, first.email);
  await openVisit(page, patient, { first: true, tooth: '46' });

  // The tooth from the diagnosis is already chosen; a record can still be changed before signing.
  let rec = await startRecord(page, 'Endodontics', 'Vital pulp therapy', 'Vital pulp therapy · 46');
  await rec.getByLabel('Note').fill('Deep caries on the X-ray.');
  await saved(page);
  await rec.getByRole('button', { name: 'Change treatment or teeth of Vital pulp therapy · 46' }).click();
  const change = page.getByRole('region', { name: 'Change the record' });
  await radio(change, 'Root canal treatment');
  await tap(change, 'Use this');
  rec = record(page, title);
  await expect(rec.getByLabel('Note')).toHaveValue('Deep caries on the X-ray.');

  // The connection drops: nothing is lost, and saving resumes by itself.
  await context.setOffline(true);
  await choose(rec, /^Pulp diagnosis/, 'Pulp necrosis');
  await expect(page.getByText('Not saved · kept in this tab, retrying')).toBeVisible({ timeout: 15_000 });
  await context.setOffline(false);
  await saved(page);
  await choose(rec, /^Apical diagnosis/, 'Chronic apical abscess');

  // A second record is started by mistake and removed again.
  const extra = await startRecord(page, 'Oral surgery', 'Frenectomy', 'Frenectomy');
  await extra.getByLabel('Note').fill('Started by mistake.');
  await extra.getByRole('button', { name: 'Remove Frenectomy from this visit' }).click();
  await tap(page.getByRole('dialog'), 'Keep it');
  await expect(extra.getByLabel('Note')).toHaveValue('Started by mistake.');
  await extra.getByRole('button', { name: 'Remove Frenectomy from this visit' }).click();
  await tap(page.getByRole('dialog'), 'Remove');
  await expect(extra).toHaveCount(0);
  await sign(page);
  await signOut(page);

  // A colleague without this patient sees nothing; Reception has no clinical access at all.
  await staffSignIn(page, second.email);
  await openRecord(page, patient);
  await expect(page.getByRole('heading', { name: 'This patient is not in your care' })).toBeVisible();
  expect((await page.request.get(`${API}/api/doctor/patients/${patient.id}/specialties`)).status()).toBe(403);
  const reception = await pwRequest.newContext();
  await reception.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: SARA, password: STAFF_PASSWORD } });
  expect((await reception.get(`${API}/api/doctor/patients/${patient.id}/specialties`)).status()).toBe(403);
  await reception.dispose();
  const nobody = await pwRequest.newContext();
  expect((await nobody.get(`${API}/api/doctor/patients/${patient.id}/specialties`)).status()).toBe(401);
  await nobody.dispose();

  // Once the patient is booked with the colleague, the same record goes on instead of a second one starting.
  await patientWithDoctorToday('', second.name, patient);
  await openVisit(page, patient);
  await page.getByRole('button', { name: 'Start a new record' }).click();
  const picker = page.getByRole('region', { name: 'Start a record' });
  await picker.getByRole('button', { name: /^Endodontics/ }).click();
  await radio(picker, 'Root canal treatment');
  await picker.getByRole('button', { name: /^Tooth 46\b/ }).click();
  await expect(picker.getByText('This treatment is already running')).toBeVisible();
  await tap(picker, `Continue ${title}`);
  rec = record(page, title);
  await radio(rec, 'Cleaning and shaping');
  await tap(rec, 'Add canal');
  await rec.getByLabel('Canal, row 1').selectOption('MB');
  await sign(page);
  // Each entry keeps its author.
  await openRecord(page, patient);
  const card = page.getByRole('article', { name: title });
  await expect(card.getByText(first.name)).toBeVisible();
  await expect(card.getByText(second.name)).toBeVisible();
  await expect(card.getByRole('link', { name: 'Open visit' })).toHaveCount(2);
});
