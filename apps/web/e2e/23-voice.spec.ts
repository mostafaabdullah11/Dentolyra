import { expect, test as base, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYLA, patientWithDoctorToday, staffSignIn } from './helpers';

/**
 * Voice input with nothing mocked: the browser's microphone plays a recorded WAV (synthetic speech), MediaRecorder
 * records it, the real local Whisper model turns it into text and, for the scribe, the real local language model drafts.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const installed = fs.existsSync(path.join(root, 'models/ggml-large-v3-turbo-q5_0.bin'));
/** The file the microphone "hears" is a start-up option of the browser, so each test gets a browser of its own. */
const test = base.extend<{ microphone: string }>({
  microphone: ['', { option: true }],
  page: async ({ microphone, playwright, baseURL, viewport }, use, info) => {
    const browser = await playwright.chromium.launch({
      channel: process.env.PW_CHANNEL ?? 'msedge',
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(root, 'tests/fixtures/speech', microphone)}%noloop`],
    });
    const page = await (await browser.newContext({ baseURL, viewport, permissions: ['microphone'] })).newPage();
    await use(page);
    if (info.status !== info.expectedStatus) await page.screenshot({ path: info.outputPath('failed.png'), fullPage: true });
    await browser.close();
  },
});

async function openVisit(page: Page, name: string) {
  const patient = await patientWithDoctorToday(name);
  await staffSignIn(page, LAYLA);
  await page.getByRole('row', { name: new RegExp(name) }).locator('a, button').filter({ hasText: /Start visit|Continue visit/ }).click();
  await expect(page.getByRole('region', { name: 'Current patient' })).toContainText(name);
  return patient;
}

test.describe('charting by voice', () => {
  test.use({ microphone: 'en-chart.wav' });
  test('dentist dictates, previews, confirms and the entries are stored', async ({ page }) => {
    test.skip(!installed, 'Speech model not installed (run setup-speech-model.ps1).');
    test.setTimeout(240_000);
    await openVisit(page, 'Voice Chart Test');
    await page.getByRole('navigation', { name: 'Visit steps' }).getByRole('link', { name: /Dental chart/ }).click();
    await page.getByRole('button', { name: 'Chart by voice' }).click();
    const panel = page.getByRole('region', { name: 'Voice charting' });
    await panel.getByRole('button', { name: 'Start recording' }).click();
    await expect(panel.getByText('Recording', { exact: true })).toBeVisible();
    await page.waitForTimeout(23_500); // the length of the recording
    await panel.getByRole('button', { name: 'Stop' }).click();
    const playback = panel.getByLabel('Your recording');
    await expect(playback).toBeVisible();
    await panel.getByRole('button', { name: 'Turn into text' }).click();

    const preview = panel.getByRole('region', { name: 'Proposed chart entries' });
    await expect(preview).toBeVisible({ timeout: 150_000 });
    for (const entry of ['Tooth 36 · Caries (O)', 'Tooth 46 · Filling (MO, Composite)', 'Tooth 48 · Missing', 'Tooth 11 · Crown (Zirconia), planned'])
      await expect(preview.getByText(entry, { exact: true })).toBeVisible();
    await expect(page.getByText('Recorded this visit (0)')).toBeVisible(); // a preview records nothing
    await preview.getByRole('checkbox', { name: /Tooth 48/ }).uncheck();
    await preview.getByRole('button', { name: 'Confirm and add 3 to the chart' }).click();
    await expect(page.getByText('Recorded this visit (3)')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Current patient' }).getByText(/Draft saved/)).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await expect(page.getByText('Recorded this visit (3)')).toBeVisible(); // it came back from the database
    const visit = await (await page.request.get(`/api/visits/${page.url().match(/visits\/([0-9a-f-]+)/)![1]}`)).json();
    expect(visit.draft.toothFindings.map((f: { tooth: number; finding: string }) => `${f.tooth} ${f.finding}`)).toEqual(['36 Caries (O)', '46 Filling (MO, Composite)', '11 Crown (Zirconia), planned']);
    expect(visit.draft.plan).toEqual([]);
  });
});

test.describe('a recorded conversation', () => {
  test.use({ microphone: 'en-conversation.wav' });
  test('consent → recording → corrected text → SOAP draft → approval, and neither audio nor words are kept', async ({ page }) => {
    test.skip(!installed || !fs.existsSync(path.join(root, 'models/qwen2.5-1.5b-instruct-q4_k_m.gguf')), 'Local models not installed.');
    test.setTimeout(300_000);
    await openVisit(page, 'Voice Scribe Test');
    await page.getByRole('button', { name: 'AI assistant' }).click();
    const dialog = page.getByRole('dialog', { name: 'AI clinical assistant' });
    await dialog.getByRole('button', { name: 'Record the conversation' }).click();
    await expect(dialog.getByRole('button', { name: 'Start recording' })).toBeDisabled();
    await dialog.getByRole('checkbox', { name: /patient agreed to be recorded/ }).check();
    await dialog.getByRole('button', { name: 'Start recording' }).click();
    await expect(dialog.getByText('Recording', { exact: true })).toBeVisible();
    await page.waitForTimeout(29_500);
    await dialog.getByRole('button', { name: 'Stop' }).click();
    await dialog.getByRole('button', { name: 'Turn into text' }).click();
    const review = dialog.getByRole('region', { name: 'Check the recognised conversation' });
    await expect(review).toBeVisible({ timeout: 150_000 });
    await expect(review.getByRole('button', { name: /^Line 1 speaker: Doctor/ })).toBeVisible();
    await review.getByRole('button', { name: 'Use this conversation' }).click();
    await expect(dialog.getByLabel(/Conversation \(optional\)/)).toHaveValue(/Patient: .*lower left.*three days/i);
    await dialog.getByRole('button', { name: 'Generate' }).click();
    const summary = dialog.getByLabel('Patient summary');
    await expect(summary).toBeVisible({ timeout: 200_000 });
    const reported = dialog.getByRole('region', { name: 'Patient-reported (from the conversation)' });
    const items = (await reported.locator('textarea').evaluateAll((all) => all.map((t) => (t as HTMLTextAreaElement).value))).join(' | ');
    expect(items).toMatch(/penicillin/i);
    expect(items).toMatch(/three days|3 days/i);
    await dialog.getByRole('button', { name: 'Approve & save' }).click();
    await expect(dialog.getByText(/Approved by Dr\. Layla Ahmed/)).toBeVisible();

    const id = page.url().match(/visits\/([0-9a-f-]+)/)![1];
    const stored = JSON.stringify(await (await page.request.get(`/api/visits/${id}`)).json()) + JSON.stringify(await (await page.request.get(`/api/visits/${id}/assistant`)).json());
    expect(stored).not.toContain('What brings you in today');
  });
});
