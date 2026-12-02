import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const API = 'http://localhost:5180';
export const STAFF_PASSWORD = 'Demo#Clinic2026';
export const LAYLA = 'layla.ahmed@dentalclinic.test';
export const OMAR = 'omar.ali@dentalclinic.test';
export const SARA = 'sara.ahmed@dentalclinic.test';

/** Reads the newest one-time code sent to an address from the development mailbox. */
export async function latestCode(request: APIRequestContext, email: string): Promise<string> {
  let code = '';
  await expect
    .poll(
      async () => {
        const res = await request.get(`${API}/api/dev/mailbox?to=${encodeURIComponent(email)}`);
        const messages = (await res.json()) as { body: string }[];
        code = messages[0]?.body.match(/\b(\d{6})\b/)?.[1] ?? '';
        return code;
      },
      { timeout: 10_000 },
    )
    .toMatch(/^\d{6}$/);
  return code;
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
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  await page.getByLabel('6-digit code').fill(await latestCode(request, email));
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
