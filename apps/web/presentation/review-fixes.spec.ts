import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYLA, STAFF_PASSWORD, patientWithDoctorToday } from '../e2e/helpers';

/**
 * Screenshots and interaction evidence for the independent-review fixes, captured from the real system.
 * Run: npx playwright test -c playwright.presentation.config.ts presentation/review-fixes.spec.ts
 * Output: docs/screenshots/review-fixes/*.png
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../docs/screenshots/review-fixes');
let n = 0;

async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForTimeout(400);
  n += 1;
  await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`), fullPage, animations: 'disabled' });
}

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(LAYLA);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/doctor/);
}

async function drawSignature(page: Page, pad: ReturnType<Page['getByRole']>) {
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 110);
  await page.mouse.down();
  for (const [dx, dy] of [[30, -50], [60, 10], [95, -45], [130, 5], [170, -30], [210, 0], [250, -35], [300, -5]] as const) await page.mouse.move(box.x + 40 + dx, box.y + 110 + dy, { steps: 6 });
  await page.mouse.up();
}

test('review fixes: visit navigation, saving safety and review prompts', async ({ page, context }) => {
  test.setTimeout(300_000);
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.rmSync(path.join(OUT, f));
  const patient = await patientWithDoctorToday('Salma Adel');
  await signIn(page);
  await page.getByRole('row', { name: new RegExp(patient.fullName) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'No known allergies' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await expect(page.getByText('Medical history updated')).toBeVisible();
  // The toast sits at the bottom centre and never covers the page actions.
  await shot(page, 'visit-stepper-full-labels-and-toast-clear-of-actions');

  // Connection lost while examining: the change is kept in this tab and retried automatically.
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Examination/ }).click();
  await context.setOffline(true);
  await page.getByLabel('Systolic (mmHg)').fill('128');
  await page.getByLabel('Diastolic (mmHg)').fill('82');
  await expect(page.getByText('Not saved · kept in this tab, retrying')).toBeVisible({ timeout: 10_000 });
  await shot(page, 'connection-lost-change-kept-and-retrying');
  const offlineAt = Date.now();
  await context.setOffline(false);
  await expect(page.getByText(/^Draft saved/)).toBeVisible({ timeout: 15_000 });
  test.info().annotations.push({ type: 'evidence', description: `Draft saved ${Date.now() - offlineAt} ms after the connection returned (online event retry).` });

  // The server stops accepting saves and the tab is reloaded: the unsaved change is offered back.
  await page.route('**/api/visits/*/draft', (route) => (route.request().method() === 'PUT' ? route.abort('connectionfailed') : route.continue()));
  await page.getByLabel('Pulse (per min)').fill('74');
  await expect(page.getByText('Not saved · kept in this tab, retrying')).toBeVisible({ timeout: 10_000 });
  await page.unroute('**/api/visits/*/draft');
  page.once('dialog', (d) => void d.accept());
  await page.reload();
  await expect(page.getByText('Unsaved changes found')).toBeVisible();
  await shot(page, 'reload-offers-unsaved-changes-back');
  await page.getByRole('button', { name: 'Restore my changes' }).click();
  await expect(page.getByLabel('Pulse (per min)')).toHaveValue('74');
  await expect(page.getByText(/^Draft saved/)).toBeVisible({ timeout: 10_000 });

  // Review step: what was not examined is listed, nothing is forced.
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('region', { name: 'Not recorded in this visit' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'review-lists-unexamined-areas-without-forcing');

  // Narrow screen: the stepper keeps the current step's label and numbered dots.
  await page.setViewportSize({ width: 390, height: 844 });
  await steps.getByRole('link', { name: /Examination/ }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'mobile-visit-stepper');
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('review fixes: template privacy, consent withdrawal and monitoring', async ({ page }) => {
  test.setTimeout(300_000);
  const patient = await patientWithDoctorToday('Omar Saeed');
  await signIn(page);

  // A reusable template refuses text that identifies a patient.
  await page.getByRole('link', { name: 'Templates' }).click();
  await page.getByRole('button', { name: 'New template' }).click();
  const tpl = page.getByRole('dialog', { name: 'New visit template' });
  await tpl.getByLabel('Template name').fill('Post-extraction review');
  await tpl.getByLabel('Clinical notes').fill('Call Mrs. Haddad on 0100 123 4567 if bleeding continues.');
  await tpl.getByRole('button', { name: 'Save template' }).click();
  await expect(tpl.getByText(/Notes: This looks like patient-specific information/)).toBeVisible();
  await shot(page, 'template-refuses-patient-specific-text');
  await tpl.getByRole('button', { name: 'Cancel' }).click();
  await expect(tpl.getByText('Discard your changes to this template?')).toBeVisible();
  await shot(page, 'template-editor-asks-before-discarding');
  await tpl.getByRole('button', { name: 'Discard changes' }).click();

  // Treatment plan accepted, then consent withdrawn by phone.
  await page.goto(`/doctor/patients/${patient.id}`);
  await page.getByRole('button', { name: 'Treatment plans' }).click();
  await page.getByLabel('New treatment plan').fill('Upper right premolar');
  await page.getByRole('button', { name: 'Create plan' }).click();
  await page.waitForURL(/\/doctor\/plans\//);
  const opt = page.getByRole('region', { name: 'Option 1' });
  await opt.getByLabel('Option title').fill('Filling and review');
  for (const [i, proc] of ['Composite restoration', 'Preventive follow-up'].entries()) {
    await opt.getByRole('button', { name: 'Add item' }).click();
    const g = opt.getByRole('group', { name: `Filling and review item ${i + 1}` });
    await g.getByLabel('Procedure').selectOption(proc);
    await g.getByLabel('Tooth', { exact: true }).selectOption('14');
  }
  await page.getByRole('button', { name: 'Present to patient' }).click();
  await page.getByRole('button', { name: 'Record patient decision' }).click();
  const consent = page.getByRole('dialog', { name: 'Patient decision' });
  for (const l of ['Benefits and risks of the proposed treatment', 'Alternatives, including no treatment', 'The patient’s questions were answered']) await consent.getByLabel(l).check();
  await drawSignature(page, consent.getByRole('img', { name: /Signature: sign here/ }));
  await consent.getByRole('button', { name: 'Record consent' }).click();
  await expect(page.getByText('Record unchanged since signing')).toBeVisible();

  await page.getByRole('button', { name: 'Record consent withdrawal' }).click();
  const w = page.getByRole('dialog', { name: 'Withdrawal of consent' });
  await w.getByRole('button', { name: 'By phone' }).click();
  await w.getByLabel(/Reason given/).fill('Wants to think about it and may continue after travelling.');
  await w.getByLabel('The consequences of stopping or delaying treatment were explained').check();
  await shot(page, 'consent-withdrawal-dialog');
  await w.getByRole('button', { name: 'Record withdrawal' }).click();
  await expect(page.getByText('Record unchanged since it was made')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'plan-after-consent-withdrawal');
  await page.getByRole('heading', { name: 'Consent withdrawn' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'consent-withdrawal-record-with-integrity');

  // Public verification shows no patient or medicine names (from the Phase 2 printing flow) — covered by e2e/14.

  // Monitoring: server time by endpoint for the clinical lead.
  await page.getByRole('link', { name: 'Audit log' }).click();
  await page.getByRole('button', { name: 'Performance' }).click();
  await expect(page.getByRole('table', { name: 'Response times by endpoint' })).toBeVisible();
  await shot(page, 'server-response-times-by-endpoint', true);
});
