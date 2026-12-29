import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, request as pwRequest, test, type Page } from '@playwright/test';
import { API, LAYLA, SARA, STAFF_PASSWORD, expectNoHorizontalOverflow, patientSignIn, signOut, staffSignIn } from './helpers';

/**
 * Phase 9 on the real stack: every main screen of every role in English and in Arabic, checked with axe-core (WCAG 2.1
 * A and AA rules that a program can decide) and for sideways scrolling on a tablet and a phone. An automatic check finds
 * only part of the accessibility problems; it is not a certification.
 */

const MONA = 'mona.farid@dentalclinic.test';
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const H = { 'X-Requested-With': 'DentalClinic' };

async function findings(page: Page) {
  await page.evaluate(axe);
  return page.evaluate(async () => {
    const run = (window as unknown as { axe: { run: (root: Document, o: object) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } }).axe.run;
    const r = await run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(' | ')}`);
  });
}

/** Texts of the interface that are still English: whole sentences of ASCII words, outside data and other languages. */
const english = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const e of document.querySelectorAll('h1, h2, thead th, .btn, .ws__nav-link, .field__label, .segmented button')) {
      if (e.closest('[lang="en"], td') || !(e as HTMLElement).offsetParent) continue;
      const text = (e.textContent ?? '').trim();
      if (/^[A-Za-z][A-Za-z ,.'’]{7,}$/.test(text) && !/^Dr\. |Clinic|[A-Z][a-z]+ [A-Z][a-z]+$/.test(text)) out.push(text);
    }
    return out;
  });

async function walk(page: Page, pages: string[]) {
  const problems: string[] = [];
  for (const language of ['en', 'ar'] as const) {
    await page.evaluate((l) => localStorage.setItem('clinic.language', l), language);
    for (const path of pages) {
      await page.setViewportSize({ width: 1366, height: 900 });
      await page.goto(path);
      await expect(page.locator('main h1, main h2').first()).toBeVisible();
      await expect(page.locator('main .skeleton')).toHaveCount(0);
      await expect(page.locator('html')).toHaveAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');
      for (const f of await findings(page)) problems.push(`${language} ${path} ${f}`);
      if (language === 'ar') for (const t of await english(page)) problems.push(`ar ${path} not translated: ${t}`);
      for (const width of [820, 390]) {
        await page.setViewportSize({ width, height: 900 });
        // Measure the settled layout: resize observers answer in the next frame.
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 1) problems.push(`${language} ${path} is ${over}px too wide at ${width}`);
      }
    }
  }
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.evaluate(() => localStorage.setItem('clinic.language', 'en'));
  await page.reload();
  expect(problems).toEqual([]);
}

test('public website', async ({ page }) => {
  await page.goto('/');
  await walk(page, ['/', '/book', '/verify', '/sign-in', '/sign-in?as=patient', '/no-such-page']);
});

test('doctor workspace and patient record', async ({ page }) => {
  test.setTimeout(180_000);
  await staffSignIn(page, LAYLA);
  const maya = (await (await page.request.get('/api/doctor/patients?q=P-1001')).json())[0].patient.id as string;
  const views = ['timeline', 'chart', 'perio', 'specialty', 'visits', 'plans', 'images', 'scans'].map((v) => `/doctor/patients/${maya}?view=${v}`);
  await walk(page, ['/doctor', '/doctor/patients', '/doctor/schedule', '/doctor/follow-ups', '/doctor/messages', '/doctor/medicines', '/doctor/medicines?tab=lookup&drug=ibuprofen', '/doctor/templates', '/doctor/team', '/doctor/terminology', '/doctor/consent-forms', '/doctor/audit', '/doctor/system', '/doctor/account', ...views]);
});

test('reception desk', async ({ page }) => {
  test.setTimeout(120_000);
  await staffSignIn(page, SARA);
  await walk(page, ['', '/calendar', '/patients', '/check-in', '/follow-ups', '/messages', '/billing', '/insurance', '/supplies'].map((p) => `/reception${p}`));
});

test('practice management', async ({ page }) => {
  test.setTimeout(150_000);
  await staffSignIn(page, MONA);
  await walk(page, ['', '/billing', '/billing?tab=all', '/insurance', '/expenses', '/team-pay', '/team-pay?tab=payroll', '/supplies', '/supplies?tab=equipment', '/reports', '/settings', '/settings?tab=people', '/settings?tab=chairs'].map((p) => `/manager${p}`));
});

test('patient portal', async ({ page, request }) => {
  test.setTimeout(120_000);
  await patientSignIn(page, 'maya@example.test');
  await walk(page, ['', '/appointments', '/messages', '/forms', '/care-plan', '/images', '/prescriptions', '/bills', '/profile', '/book'].map((p) => `/patient${p}`));
});

/** The dark theme (the device setting, followed by default) on a sample of every role's screens: the same automatic checks. */
async function darkWalk(page: Page, pages: string[]) {
  const problems: string[] = [];
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const path of pages) {
    await page.goto(path);
    await expect(page.locator('main h1, main h2').first()).toBeVisible();
    await expect(page.locator('main .skeleton')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    for (const f of await findings(page)) problems.push(`dark ${path} ${f}`);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  expect(problems).toEqual([]);
}

test('dark theme: every role, the same WCAG checks', async ({ page, request }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await darkWalk(page, ['/', '/book', '/sign-in']);
  await staffSignIn(page, LAYLA);
  const maya = (await (await page.request.get('/api/doctor/patients?q=P-1001')).json())[0].patient.id as string;
  await darkWalk(page, ['/doctor', '/doctor/patients', '/doctor/schedule', '/doctor/system', '/doctor/medicines', '/doctor/medicines?tab=lookup&drug=ibuprofen', ...['timeline', 'chart', 'perio', 'plans', 'images'].map((v) => `/doctor/patients/${maya}?view=${v}`)]);
  await signOut(page);
  await staffSignIn(page, SARA);
  await darkWalk(page, ['/reception', '/reception/calendar', '/reception/check-in', '/reception/billing']);
  await signOut(page);
  await staffSignIn(page, MONA);
  await darkWalk(page, ['/manager', '/manager/reports', '/manager/supplies', '/manager/settings']);
  await signOut(page);
  await patientSignIn(page, 'maya@example.test');
  await darkWalk(page, ['/patient', '/patient/appointments', '/patient/care-plan', '/patient/bills']);
});

test('the language switch: Arabic stays after reload and sign-in, the arrow keys follow the reading direction', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'العربية' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  await page.goto('/sign-in');
  await page.locator('input[type=email]').fill(LAYLA);
  await page.locator('input[type=password]').fill('wrong-password');
  await page.locator('form button[type=submit]').click();
  // The refusal of the server is translated too.
  await expect(page.locator('.alert')).toContainText(/[\u0600-\u06FF]{3}/);
  await expect(page.locator('.alert')).not.toContainText(/[A-Za-z]{4}/);
  await page.locator('input[type=password]').fill(STAFF_PASSWORD);
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('.ws__sidebar')).toBeVisible();
  // The menu is on the right.
  const menu = (await page.locator('.ws__sidebar').boundingBox())!;
  expect(menu.x).toBeGreaterThan(900);

  // Teeth keep the dentist's left and right: tooth 18 (patient's right) is on the left of the screen in Arabic too.
  const maya = (await (await page.request.get('/api/doctor/patients?q=P-1001')).json())[0].patient.id as string;
  await page.goto(`/doctor/patients/${maya}?view=chart`);
  const x = async (n: number) => (await page.locator('.odo__tooth .odo__num', { hasText: new RegExp(`^${n}$`) }).first().boundingBox())!.x;
  expect(await x(18)).toBeLessThan(await x(28));

  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await signOut(page);
});

test('Find: patient, invoice, page and action with the keyboard, within the permissions of each role', async ({ page }) => {
  await staffSignIn(page, LAYLA);
  await page.keyboard.press('Control+k');
  const find = page.getByRole('dialog', { name: 'Find' });
  await page.keyboard.type('maya');
  await expect(find.getByRole('gridcell', { name: /^Maya Hassan.*Open record$/ })).toBeVisible();
  // Not a patient of Dr. Layla, so not found; and no money.
  await page.getByRole('combobox', { name: 'Search the workspace' }).fill('hana ali');
  await expect(find.getByText('Nothing found. Only patients in your care are searched.')).toBeVisible();
  await page.getByRole('combobox', { name: 'Search the workspace' }).fill('maya');
  await expect(find.getByRole('gridcell', { name: /^Maya Hassan/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/doctor\/patients\/[0-9a-f-]{36}$/);
  await signOut(page);

  await staffSignIn(page, SARA);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('walk-in');
  await expect(find.getByRole('gridcell', { name: 'Walk-in booking' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Book an appointment' })).toBeVisible();
  // While a form is open the search does not cover it.
  await page.keyboard.press('Control+k');
  await expect(find).toHaveCount(0);
  await page.keyboard.press('Escape');

  const api = await pwRequest.newContext();
  await api.post(`${API}/api/auth/staff/login`, { headers: H, data: { email: SARA, password: STAFF_PASSWORD } });
  const invoice = (await (await api.get(`${API}/api/billing/invoices?show=all`)).json()).items.find((i: { number: string | null }) => i.number) as { number: string };
  await api.dispose();
  await page.getByRole('button', { name: 'Find' }).click();
  await page.keyboard.type(invoice.number);
  await expect(find.getByRole('gridcell', { name: new RegExp(`^${invoice.number}.*Open invoice$`) })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/reception\/billing\/invoices\//);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('button', { name: 'Find' }).click();
  await expectNoHorizontalOverflow(page);
});
