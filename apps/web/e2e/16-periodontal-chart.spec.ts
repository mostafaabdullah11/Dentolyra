import { expect, test, type Page } from '@playwright/test';
import { LAYLA, expectNoHorizontalOverflow, patientWithDoctorToday, signOut, staffSignIn } from './helpers';

/**
 * E2E 16 — Phase 3c six-point periodontal chart: BPE-guided start, keyboard entry along the probing walk, absent
 * teeth skipped, signing freezes it, the next visit compares with it, and the record lists both charts.
 */
async function startVisit(page: Page, fullName: string, firstVisit: boolean) {
  await page.goto('/doctor');
  await page.getByRole('row', { name: new RegExp(fullName) }).filter({ has: page.getByRole('button', { name: /Start visit|Continue visit/ }) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(fullName)).toBeVisible();
  if (firstVisit) {
    await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
    await page.getByRole('radio', { name: 'No known allergies' }).click();
    await page.getByRole('button', { name: 'Save history' }).click();
  }
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  const steps = page.getByRole('navigation', { name: 'Visit steps' });
  await steps.getByRole('link', { name: /Diagnosis/ }).click();
  await page.getByRole('button', { name: 'Tooth pain' }).click();
  await page.getByLabel('2. Clinical assessment').selectOption('Dental caries');
  await steps.getByRole('link', { name: /Examination/ }).click();
  return steps;
}

async function sign(page: Page, steps: ReturnType<Page['getByRole']>) {
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(/Draft saved/)).toBeVisible({ timeout: 15_000 });
  await steps.getByRole('link', { name: /Review & sign/ }).click();
  await page.getByRole('checkbox', { name: /I confirm these entries belong to/ }).check();
  await page.getByRole('button', { name: 'Sign & finalize visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed visit' })).toBeVisible();
}

test('perio chart: keyboard entry, frozen at signing, compared in the next visit, listed in the record', async ({ page }) => {
  test.setTimeout(180_000);
  const patient = await patientWithDoctorToday(`Perio Flow ${Date.now().toString().slice(-5)}`);
  await staffSignIn(page, LAYLA);

  // ---- Visit 1: tooth 18 charted missing, BPE 4 → guidance → keyboard entry --------------------------------------
  let steps = await startVisit(page, patient.fullName, true);
  await steps.getByRole('link', { name: /Dental chart/ }).click();
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  await page.getByLabel('Selected tooth').selectOption('18');
  await page.getByRole('button', { name: 'Missing', exact: true }).click();
  await page.getByRole('button', { name: 'Add to chart' }).click();
  await steps.getByRole('link', { name: /Examination/ }).click();
  await page.getByLabel('Upper right (18–14)').selectOption('4');
  const section = page.getByRole('region', { name: 'Periodontal chart' });
  await expect(section.getByText(/BPE code 4 recorded\. BSP guidance \(2019\)/)).toBeVisible();
  await expect(section.getByText(/1 absent tooth is skipped/)).toBeVisible();
  await section.getByRole('button', { name: 'Start six-point chart' }).click();

  const upperBuccal = page.getByRole('grid', { name: 'Upper arch, buccal side' });
  await expect(upperBuccal.getByRole('gridcell', { name: /^18 / })).toHaveCount(0); // missing: no cells to probe
  await upperBuccal.getByRole('gridcell', { name: /^17 distobuccal depth/ }).click();
  // 17: 3 2 4 with bleeding at the mesiobuccal site (B marks the site just entered), then 16 distobuccal 5.
  await page.keyboard.type('324b5');
  await expect(upperBuccal.getByRole('gridcell', { name: '17 mesiobuccal depth: 4 mm' })).toBeVisible();
  await expect(upperBuccal.getByRole('button', { name: 'Bleeding at 17 mesiobuccal' })).toHaveAttribute('aria-pressed', 'true');
  await expect(upperBuccal.getByRole('gridcell', { name: '16 distobuccal depth: 5 mm' })).toBeVisible();
  await expect(upperBuccal.getByRole('gridcell', { name: /^16 buccal depth/ })).toBeFocused();
  // Recession: click the cell, "-" then a digit = margin above the CEJ; CAL appears where both are known.
  await upperBuccal.getByRole('gridcell', { name: /^16 distobuccal recession/ }).click();
  await page.keyboard.type('1');
  await expect(upperBuccal.getByRole('gridcell', { name: '16 distobuccal recession: 1 mm' })).toBeVisible();
  await page.getByRole('group', { name: 'Periodontal keypad' }).getByRole('button', { name: /^Next digit is negative/ }).click();
  await page.getByRole('group', { name: 'Periodontal keypad' }).getByRole('button', { name: 'Enter -1' }).click();
  await expect(upperBuccal.getByRole('gridcell', { name: '16 buccal recession: -1 mm' })).toBeVisible();
  // The graph is drawn from the same values.
  await expect(page.locator('.perio-graph__base').first()).toHaveAttribute('d', /M/);
  const figures = page.getByRole('group', { name: 'Periodontal figures' });
  await expect(figures).toContainText('Sites probed4');
  await expect(figures).toContainText('Bleeding (BOP)25%');
  await page.getByLabel('Periodontal note (optional)').fill('Probed with a UNC-15 probe (synthetic).');
  await sign(page, steps);

  // Signed: read-only chart, no keypad; a direct edit is impossible from the UI.
  await steps.getByRole('link', { name: /Examination/ }).click();
  await expect(page.getByRole('region', { name: 'Periodontal chart entry' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Periodontal keypad' })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Upper arch, buccal side' })).toBeVisible();

  // ---- Visit 2 (same day): the previous chart is offered for comparison ---------------------------------------------
  await patientWithDoctorToday(patient.fullName, 'Dr. Layla Ahmed', patient);
  steps = await startVisit(page, patient.fullName, false);
  await expect(page.getByText(/Last chart .* \(Dr\. Layla Ahmed\): 2 teeth, 4 sites probed; bleeding on probing 25%; pockets ≥4 mm at 2 sites; deepest 5 mm/)).toBeVisible();
  await page.getByRole('region', { name: 'Periodontal chart' }).getByRole('button', { name: 'Start six-point chart' }).click();
  await expect(page.getByRole('button', { name: /^Compare with/ })).toHaveAttribute('aria-pressed', 'true');
  const grid = page.getByRole('grid', { name: 'Upper arch, buccal side' });
  await grid.getByRole('gridcell', { name: /^17 distobuccal depth/ }).click();
  await page.keyboard.type('522'); // 17: DB 3→5 (deeper), B 2→2, MB 4→2 (shallower)
  await expect(grid.getByRole('gridcell', { name: '17 distobuccal depth: 5 mm, 2 mm deeper than before' })).toBeVisible();
  await expect(grid.getByRole('gridcell', { name: '17 mesiobuccal depth: 2 mm, 2 mm shallower than before' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Periodontal figures' })).toContainText('1 site ≥2 mm deeper, 1 ≥2 mm shallower');
  await sign(page, steps);

  // ---- Record: both charts, newest first, compared; the timeline carries the factual line --------------------------
  await page.getByRole('link', { name: 'Full patient record' }).click();
  await expect(page.getByRole('list', { name: 'Patient timeline' }).getByText(/Periodontal chart: 2 teeth, 4 sites probed; bleeding on probing 25%/)).toBeVisible();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Periodontal' }).click();
  await expect(page.getByRole('heading', { name: 'Periodontal charts' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Periodontal charts over time' }).getByRole('row')).toHaveCount(3);
  await expect(page.getByRole('group', { name: 'Periodontal figures' })).toContainText('1 site ≥2 mm deeper');
  await expect(page.getByText('Probed with a UNC-15 probe (synthetic).')).toHaveCount(0); // the latest chart has no note
  await page.getByLabel('Chart', { exact: true }).selectOption({ index: 1 });
  await expect(page.getByText('Probed with a UNC-15 probe (synthetic).')).toBeVisible();
  await signOut(page);
});

test('seeded demo: Maya’s November chart shows deeper readings with unchanged attachment, on a phone too', async ({ page }) => {
  await staffSignIn(page, LAYLA);
  await page.getByRole('link', { name: 'Patients' }).click();
  await page.getByRole('link', { name: /Open record for Maya Hassan/ }).click();
  await page.getByRole('group', { name: 'Record view' }).getByRole('button', { name: 'Periodontal' }).click();
  const figures = page.getByRole('group', { name: 'Periodontal figures' });
  await expect(figures).toContainText(/≥2 mm deeper/);
  await expect(figures.locator('.perio-stat', { hasText: 'Mean CAL' })).toContainText(/No change|▲ 0\.\d mm higher|▼ 0\.\d mm lower/);
  await expect(page.getByRole('table', { name: 'Lower arch, lingual side' })).toHaveCount(0);
  await page.getByRole('region', { name: /Periodontal chart of/ }).getByRole('button', { name: 'Lower arch' }).click();
  await expect(page.getByRole('table', { name: 'Lower arch, lingual side' })).toBeVisible();
  // Hovering the graph shows a site's values.
  const graph = page.locator('.perio-graph svg').first();
  const box = (await graph.boundingBox())!;
  await graph.hover({ position: { x: box.width * 0.2, y: box.height / 2 } });
  await expect(page.locator('.perio-tip')).toContainText(/depth/);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page); // the chart scrolls inside its own box
  await expect(page.locator('.perio__scroll')).toBeVisible();
  await signOut(page);
});
