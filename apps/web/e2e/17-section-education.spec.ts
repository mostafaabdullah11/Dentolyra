import { expect, test, type Page } from '@playwright/test';
import { LAYLA, expectNoHorizontalOverflow, patientWithDoctorToday, staffSignIn } from './helpers';

/**
 * E2E 17 — Phase 3d "inside the tooth": the cross-section follows what is charted in this visit (decay, a planned
 * filling) and this visit's periodontal readings (a 5 mm bleeding buccal pocket), as a labelled diagram and a 3D
 * cut-away; education mode explains the planned filling step by step; everything fits a phone screen.
 */
async function openVisit(page: Page, fullName: string) {
  await page.goto('/doctor');
  await page.getByRole('row', { name: new RegExp(fullName) }).filter({ has: page.getByRole('button', { name: /Start visit|Continue visit/ }) }).getByRole('button', { name: /Start visit|Continue visit/ }).click();
  await expect(page.getByRole('region', { name: 'Current patient' }).getByText(fullName)).toBeVisible();
  await page.getByRole('button', { name: 'Update allergies, conditions & medicines' }).click();
  await page.getByRole('radio', { name: 'No known allergies' }).click();
  await page.getByRole('button', { name: 'Save history' }).click();
  await page.getByRole('checkbox', { name: /reviewed the medical history/ }).check();
  return page.getByRole('navigation', { name: 'Visit steps' });
}

async function openChart(page: Page, steps: ReturnType<Page['getByRole']>) {
  await steps.getByRole('link', { name: /Dental chart/ }).click();
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: '2D chart' }).click();
  await page.getByLabel('Selected tooth').selectOption('46');
}

async function addEntry(page: Page, condition: string, surfaces: string[], status?: string, material?: string) {
  await page.getByRole('button', { name: condition, exact: true }).click();
  for (const s of surfaces) await page.getByRole('group', { name: 'Surfaces of tooth 46' }).getByRole('button', { name: s }).click();
  if (status) await page.getByRole('group', { name: 'Status' }).getByRole('button', { name: status }).click();
  if (material) await page.getByLabel('Material (optional)').selectOption(material);
  await page.getByRole('button', { name: 'Add to chart' }).click();
}

test('inside the tooth: section from the chart and this visit’s perio readings, 3D cut-away, explained to the patient', async ({ page }) => {
  test.setTimeout(180_000);
  const patient = await patientWithDoctorToday(`Section Flow ${Date.now().toString().slice(-5)}`);
  await staffSignIn(page, LAYLA);
  const steps = await openVisit(page, patient.fullName);

  // ---- Chart 46: decay MO and a planned composite filling MO --------------------------------------------------------
  await openChart(page, steps);
  const panel = page.getByRole('region', { name: 'Inside tooth 46' });
  await expect(panel.getByText(/no periodontal readings for this tooth/)).toBeVisible();
  await addEntry(page, 'Caries', ['Mesial', 'Occlusal']);
  await addEntry(page, 'Filling', ['Mesial', 'Occlusal'], 'Planned', 'Composite');
  // Mesial surfaces: the section turns front-to-back on its own and labels both.
  await expect(panel.getByRole('img', { name: 'Cross-section of tooth 46 (mesio-distal)' })).toBeVisible();
  await expect(panel.getByText('Decay (caries)', { exact: true })).toBeVisible();
  await expect(panel.getByText('Planned filling (composite)', { exact: true })).toBeVisible();

  // ---- This visit's perio chart: 46 buccal 5 mm with bleeding -------------------------------------------------------
  await steps.getByRole('link', { name: /Examination/ }).click();
  await page.getByRole('region', { name: 'Periodontal chart' }).getByRole('button', { name: 'Start six-point chart' }).click();
  await page.getByRole('group', { name: 'Arch' }).getByRole('button', { name: 'Lower arch' }).click();
  const lowerBuccal = page.getByRole('grid', { name: 'Lower arch, buccal side' });
  // The lower buccal walk runs from the patient's left to right: 46 mesiobuccal, buccal (bleeding), distobuccal.
  await lowerBuccal.getByRole('gridcell', { name: /^46 mesiobuccal depth/ }).click();
  await page.keyboard.type('25b3');
  await expect(lowerBuccal.getByRole('gridcell', { name: '46 buccal depth: 5 mm' })).toBeVisible();
  await expect(lowerBuccal.getByRole('button', { name: 'Bleeding at 46 buccal' })).toHaveAttribute('aria-pressed', 'true');

  await openChart(page, steps);
  await expect(panel.getByText(/Gum and pocket from the periodontal chart \(this visit\)/)).toBeVisible();
  await panel.getByRole('button', { name: 'Cheek to tongue' }).click();
  const bl = panel.getByRole('img', { name: 'Cross-section of tooth 46 (bucco-lingual)' });
  await expect(bl).toBeVisible();
  await expect(panel.getByText('Pocket 5 mm', { exact: true })).toBeVisible();
  await expect(bl).toHaveAccessibleDescription(/Pocket at the buccal site: 5 mm, bleeding when measured\./);
  // The mesial decay is not in a cheek-to-tongue plane: the panel says so and offers the plane that shows it.
  await expect(panel.getByText(/Charted on the mesial surface, not visible in this section/)).toBeVisible();
  await panel.getByRole('button', { name: 'Show it' }).click();
  await expect(panel.getByRole('img', { name: 'Cross-section of tooth 46 (mesio-distal)' })).toBeVisible();

  // ---- 3D cut-away: real WebGL caps of the same section; plane slider and keyboard turning ---------------------------
  await panel.getByRole('button', { name: '3D cut-away' }).click();
  const cut = panel.getByTestId('cutaway');
  await expect(cut).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
  await expect(cut).toHaveAttribute('data-caps', /caries/);
  await expect(cut).toHaveAttribute('data-caps', /filling/);
  expect(Number(await cut.getAttribute('data-triangles'))).toBeGreaterThan(1000);
  const slider = panel.getByRole('slider', { name: 'Section position' });
  await slider.fill('-0.5');
  await expect(slider).toHaveAttribute('aria-valuetext', '50% towards Lingual');
  await expect(cut).toHaveAttribute('data-caps', /dentin/);
  await cut.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Home');
  await panel.getByRole('checkbox', { name: 'Show the removed half' }).uncheck();
  await expect(panel.getByText(/Showing the diagram/)).toHaveCount(0); // no WebGL failure fallback
  await panel.getByRole('button', { name: 'Diagram' }).click();

  // ---- Education mode: the planned filling step by step, then the gums ----------------------------------------------
  const explainButton = panel.getByRole('button', { name: 'Explain to patient' });
  await explainButton.click();
  const dialog = page.getByRole('dialog', { name: 'Your lower right first molar' });
  await expect(dialog.getByRole('heading', { name: 'Today' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByRole('heading', { name: 'Removing the decay' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('heading', { name: 'Placing the filling' })).toBeVisible();
  await expect(dialog.getByText('Step 3 of 3')).toBeVisible();
  await dialog.getByRole('button', { name: /Your gums/ }).click();
  await expect(dialog.getByText(/Deepest reading here: 5 mm \(buccal\)\. Bleeding when measured at 1 of 6 sites\./)).toBeVisible();
  await expect(dialog.getByText(/not a diagnostic image/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(explainButton).toBeFocused();

  // ---- Phone: the panel stacks and education mode fits the screen ---------------------------------------------------
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.scrollIntoViewIfNeeded();
  await expect(panel.getByRole('img', { name: /tooth 46/ })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await explainButton.click();
  await expect(dialog).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await dialog.getByRole('button', { name: 'Close' }).click();
});
