import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { LAYLA, SARA, patientSignIn, patientWithDoctorToday, staffSignIn } from '../e2e/helpers';

/**
 * Design review tour: one screenshot of every main screen of every role, on a desktop, a phone and in Arabic.
 * It checks nothing; it is for looking at the whole product at once after a design change.
 * Run: TOUR_OUT=<folder> [TOUR_THEME=dark] npx playwright test -c playwright.presentation.config.ts presentation/ui-tour.spec.ts
 */
const OUT = process.env.TOUR_OUT ?? path.resolve('test-results/ui-tour');
const MONA = 'mona.farid@dentalclinic.test';
const SCHEME = process.env.TOUR_THEME === 'dark' ? 'dark' : 'light'; // the app follows the device theme by default
const ONLY = process.env.TOUR_ONLY; // e.g. "doctor" to capture one part only

test.use({ deviceScaleFactor: 1, viewport: { width: 1440, height: 900 }, colorScheme: SCHEME });

async function settle(page: Page) {
  // The page chunk and its data arrive one after the other: wait for a heading, then for every placeholder to go.
  await expect(page.locator('main h1, main h2').first()).toBeVisible({ timeout: 15_000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await expect(page.locator('.skeleton')).toHaveCount(0, { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}

async function shot(page: Page, name: string, fullPage = true) {
  await settle(page);
  await page.screenshot({ path: path.join(OUT, `${name.replace(/[^\w.-]+/g, '_')}.png`), fullPage, animations: 'disabled' });
}

async function tour(page: Page, prefix: string, paths: string[]) {
  for (const p of paths) {
    try {
      await page.goto(p);
      await shot(page, `${prefix}${p.replaceAll('/', '_') || '_home'}`);
    } catch (e) {
      console.log(`skipped ${p}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
}

const part = (name: string) => !ONLY || ONLY.split(',').includes(name);

test('design tour', async ({ page, request, browser }) => {
  test.setTimeout(900_000);
  fs.mkdirSync(OUT, { recursive: true });

  if (part('public')) {
    await tour(page, 'public', ['/', '/book', '/verify', '/sign-in', '/sign-in?as=patient']);
  }

  if (part('doctor')) {
    const patient = await patientWithDoctorToday('Tour Patient');
    await staffSignIn(page, LAYLA);
    await shot(page, 'doctor_today');
    const row = page.getByRole('row', { name: new RegExp(patient.fullName) });
    await row.getByRole('button', { name: 'Start visit' }).click();
    await expect(page.getByRole('region', { name: 'Current patient' })).toBeVisible();
    await shot(page, 'doctor_visit_1');
    const steps = page.getByRole('navigation', { name: 'Visit steps' });
    const count = await steps.getByRole('link').count();
    for (let i = 1; i < count; i++) {
      await steps.getByRole('link').nth(i).click();
      await shot(page, `doctor_visit_${i + 1}`);
    }
    await page.goto('/doctor/patients');
    await shot(page, 'doctor_patients');
    await page.getByRole('link', { name: /Maya Hassan/ }).first().click();
    await expect(page.getByRole('heading', { name: /Maya Hassan/ }).first()).toBeVisible();
    await shot(page, 'doctor_record_maya');
    // Every view of the record: the clinical drawings (2D chart, perio sheet, sections, images) must work in both themes.
    const record = page.url().split('?')[0];
    for (const view of ['chart', 'perio', 'specialty', 'visits', 'plans', 'images', 'scans']) {
      await page.goto(`${record}?view=${view}`);
      await shot(page, `doctor_record_${view}`);
      const flat = page.getByRole('button', { name: '2D chart' });
      if (view === 'chart' && (await flat.count())) {
        await flat.first().click();
        await shot(page, 'doctor_record_chart_2d');
      }
    }
    await tour(page, 'doctor', [
      '/doctor/schedule', '/doctor/follow-ups', '/doctor/messages', '/doctor/consent-forms', '/doctor/templates',
      '/doctor/team', '/doctor/audit', '/doctor/terminology', '/doctor/account',
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await tour(page, 'phone_doctor', ['/doctor']);
    await page.evaluate(() => localStorage.setItem('clinic.language', 'ar'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await tour(page, 'ar_doctor', ['/doctor']);
    await page.evaluate(() => localStorage.setItem('clinic.language', 'en'));
    await page.getByRole('button', { name: /Sign out|خروج/ }).first().click().catch(() => undefined);
  }

  if (part('reception')) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: SCHEME });
    const p = await ctx.newPage();
    await staffSignIn(p, SARA);
    await tour(p, 'reception', ['/reception', '/reception/calendar', '/reception/patients', '/reception/check-in', '/reception/follow-ups', '/reception/messages']);
    await p.setViewportSize({ width: 390, height: 844 });
    await tour(p, 'phone_reception', ['/reception']);
    await ctx.close();
  }

  if (part('manager')) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: SCHEME });
    const p = await ctx.newPage();
    await staffSignIn(p, MONA);
    await tour(p, 'manager', ['/manager', '/manager/billing', '/manager/insurance', '/manager/expenses', '/manager/team-pay', '/manager/supplies', '/manager/reports', '/manager/settings']);
    await p.setViewportSize({ width: 390, height: 844 });
    await tour(p, 'phone_manager', ['/manager']);
    await ctx.close();
  }

  if (part('patient')) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: SCHEME });
    const p = await ctx.newPage();
    await patientSignIn(p, request, 'maya@example.test');
    await tour(p, 'patient', ['/patient', '/patient/appointments', '/patient/messages', '/patient/forms', '/patient/care-plan', '/patient/prescriptions', '/patient/images', '/patient/bills', '/patient/profile', '/patient/book']);
    await p.setViewportSize({ width: 390, height: 844 });
    await tour(p, 'phone_patient', ['/patient', '/patient/appointments']);
    await p.evaluate(() => localStorage.setItem('clinic.language', 'ar'));
    await tour(p, 'phone_ar_patient', ['/patient']);
    await ctx.close();
  }

  if (part('phone')) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: SCHEME });
    const p = await ctx.newPage();
    await tour(p, 'phone_public', ['/', '/book', '/sign-in']);
    await p.evaluate(() => localStorage.setItem('clinic.language', 'ar'));
    await p.setViewportSize({ width: 1440, height: 900 });
    await tour(p, 'ar_public', ['/']);
    await ctx.close();
  }
});
