import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftPayload } from '../data/endpoints';
import { encodeWav } from '../features/voice/audio';
import { mockApi, visitDetail } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

vi.mock('../features/voice/audio', async (original) => ({ ...(await original<typeof import('../features/voice/audio')>()), toWav: vi.fn(async () => new Blob(['wav'], { type: 'audio/wav' })) }));

/** A stand-in for the browser's recorder; the real one is used in the browser tests (e2e/23). */
class FakeRecorder {
  static last: FakeRecorder;
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeRecorder.last = this;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['sound']) });
    this.onstop?.();
  }
}
const track = { stop: vi.fn(), onended: null as (() => void) | null };
const getUserMedia = vi.fn();

beforeEach(() => {
  track.stop.mockClear();
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [track] });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  URL.createObjectURL = vi.fn(() => 'blob:recording');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => Reflect.deleteProperty(navigator, 'mediaDevices'));

const SPEECH = { available: true, model: 'Whisper (local)', runtime: null, maxConversationSeconds: 300, maxChartSeconds: 60 };
const ASSISTANT = { available: true, model: 'Local model', notes: [] };
const line = (text: string, speaker: 'doctor' | 'patient', unsure = false) => ({ text, start: 0, end: 1, speaker, unsure });

async function openRecorder(overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({ 'GET /api/visits/v1': visitDetail(), 'GET /api/visits/v1/speech': SPEECH, 'GET /api/visits/v1/assistant': ASSISTANT, ...overrides });
  renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
  await userEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
  const dialog = await screen.findByRole('dialog', { name: 'AI clinical assistant' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Record the conversation' }));
  await within(dialog).findByRole('group', { name: 'Record the conversation' });
  return { ...api, dialog };
}

describe('voice: recording a conversation', () => {
  it('needs consent, plays back, transcribes, and uses the text only after the dentist corrected it', async () => {
    const { dialog, calls } = await openRecorder({
      'POST /api/visits/v1/speech/transcribe': { lines: [line('Any pain?', 'doctor'), line('My tooth hurts since munday', 'patient', true), line('Take this daily', 'patient')], language: 'en', seconds: 5, ms: 400 },
    });
    const start = within(dialog).getByRole('button', { name: 'Start recording' });
    expect(start).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /patient agreed to be recorded/ }));
    await userEvent.click(start);
    expect(await within(dialog).findByText('Recording')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop' }));
    expect(within(dialog).getByLabelText('Your recording')).toHaveAttribute('src', 'blob:recording');
    expect(track.stop).toHaveBeenCalled(); // the microphone is released at once
    expect(calls.some((c) => c.url.includes('transcribe'))).toBe(false); // nothing is sent before the dentist asks

    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn into text' }));
    const review = await within(dialog).findByRole('region', { name: 'Check the recognised conversation' });
    expect(calls.find((c) => c.url.includes('transcribe'))!.url).toContain('consent=true');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:recording');
    expect(within(dialog).getByRole('button', { name: 'Generate' })).toBeDisabled(); // not before it was checked
    expect(within(review).getByText(/Unclear audio/)).toBeInTheDocument();
    const second = within(review).getByLabelText('Line 2 (unclear audio)');
    await userEvent.clear(second);
    await userEvent.type(second, 'My tooth hurts since Monday');
    await userEvent.click(within(review).getByRole('button', { name: 'Line 3 speaker: Patient. Change' }));
    await userEvent.click(within(review).getByRole('button', { name: 'Use this conversation' }));
    expect(within(dialog).getByLabelText(/Conversation \(optional\)/)).toHaveValue('Doctor: Any pain?\nPatient: My tooth hurts since Monday\nDoctor: Take this daily');
    expect(within(dialog).getByRole('button', { name: 'Generate' })).toBeEnabled();
  });

  it('explains a blocked microphone and a missing one, and cancelling discards the recording', async () => {
    const { dialog, calls } = await openRecorder();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /patient agreed/ }));
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error(), { name: 'NotAllowedError' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start recording' }));
    expect(await within(dialog).findByText(/not allowed to use the microphone/)).toBeInTheDocument();
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error(), { name: 'NotFoundError' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start recording' }));
    expect(await within(dialog).findByText(/No microphone was found/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Start recording' }));
    await within(dialog).findByText('Recording');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).queryByLabelText('Your recording')).not.toBeInTheDocument();
    expect(track.stop).toHaveBeenCalled();
    expect(calls.some((c) => c.url.includes('transcribe'))).toBe(false);
  });

  it('keeps the recording for another try when recognition fails, and a disconnected microphone keeps what was said', async () => {
    let fail = true;
    const { dialog } = await openRecorder({
      'POST /api/visits/v1/speech/transcribe': () => (fail ? jsonResponse({ title: 'Not transcribed', detail: 'The local speech model failed.' }, 502) : jsonResponse({ lines: [line('Hello there', 'patient')], language: 'en', seconds: 2, ms: 1 })),
    });
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /patient agreed/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start recording' }));
    await within(dialog).findByText('Recording');
    act(() => track.onended?.());
    expect(await within(dialog).findByText(/microphone was disconnected/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn into text' }));
    expect(await within(dialog).findByText('The local speech model failed.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Your recording')).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn into text' }));
    expect(await within(dialog).findByRole('region', { name: 'Check the recognised conversation' })).toBeInTheDocument();
  });

  it('releases the microphone when the dialog is closed while recording', async () => {
    const { dialog } = await openRecorder();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /patient agreed/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start recording' }));
    await within(dialog).findByText('Recording');
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]!);
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
  });
});

describe('voice: charting', () => {
  it('previews spoken entries, adds only the confirmed ones through the draft and changes nothing else', async () => {
    const commands = [
      { tooth: 36, condition: 'caries', surfaces: 'O', status: 'existing', material: null, finding: 'Caries (O)', heard: 'Tooth 36 occlusal caries.', statusAssumed: false },
      { tooth: 46, condition: 'crown', surfaces: '', status: 'existing', material: 'Zirconia', finding: 'Crown (Zirconia)', heard: 'Tooth 46 zirconia crown.', statusAssumed: true },
      { tooth: 48, condition: 'caries', surfaces: 'D', status: 'existing', material: null, finding: 'Caries (D)', heard: 'Tooth 48 distal caries.', statusAssumed: false },
    ];
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail({ chartEvents: [{ tooth: 48, condition: 'missing', surfaces: '', status: 'existing', label: 'Missing', date: '2026-03-02', visitId: 'old', doctor: 'Dr. Nada Karim' }] }),
      'GET /api/visits/v1/speech': SPEECH,
      'POST /api/visits/v1/speech/transcribe': { lines: [line('Tooth 36 occlusal caries.', 'doctor'), line('Tooth 46 zirconia crown.', 'doctor')], language: 'en', seconds: 6, ms: 300 },
      'POST /api/visits/v1/speech/chart-commands': { commands, notUnderstood: [{ heard: 'My tooth hurts.', reason: 'Not in the charting vocabulary: “My”, “hurts”.' }] },
      'PUT /api/visits/v1/draft': { version: 8, updatedAt: '2026-12-02T09:00:00Z', alerts: [] },
    });
    const saved = () => (calls.filter((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft').at(-1)?.body as { draft: DraftPayload } | undefined)?.draft;
    renderApp('/doctor/visits/v1/chart', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Chart by voice' }));
    const panel = screen.getByRole('region', { name: 'Voice charting' });
    expect(within(panel).queryByRole('checkbox')).not.toBeInTheDocument(); // dictation by the dentist alone: no patient consent
    await userEvent.click(await within(panel).findByRole('button', { name: 'Start recording' }));
    await within(panel).findByText('Recording');
    await userEvent.click(within(panel).getByRole('button', { name: 'Stop' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Turn into text' }));

    const preview = await within(panel).findByRole('region', { name: 'Proposed chart entries' });
    expect(within(panel).getByLabelText('Charting commands')).toHaveValue('Tooth 36 occlusal caries.\nTooth 46 zirconia crown.');
    expect(within(preview).getByText(/“My tooth hurts\.”/)).toBeInTheDocument();
    expect(within(preview).getByText('Tooth 48 is charted as missing')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false); // a preview saves nothing

    await userEvent.click(within(preview).getByRole('checkbox', { name: /Tooth 48/ }));
    await userEvent.selectOptions(within(preview).getByLabelText('Status of tooth 46 crown (not said)'), 'planned');
    await userEvent.click(within(preview).getByRole('button', { name: 'Confirm and add 2 to the chart' }));
    await waitFor(() => expect(saved()?.toothFindings).toHaveLength(2), { timeout: 4000 });
    expect(saved()!.toothFindings).toMatchObject([
      { tooth: 36, condition: 'caries', surfaces: 'O', finding: 'Caries (O)' },
      { tooth: 46, condition: 'crown', status: 'planned', material: 'Zirconia', finding: 'Crown (Zirconia), planned' },
    ]);
    expect(saved()!.plan).toEqual([]); // the treatment plan and diagnosis are the dentist's own steps
    expect(saved()!.tooth ?? null).toBeNull();
  });

  it('ignores a preview that arrives after the clinician corrects the tooth number', async () => {
    let finish!: (value: unknown) => void;
    const delayed = new Promise((resolve) => { finish = resolve; });
    const result = (tooth: number) => ({
      commands: [{ tooth, condition: 'caries', surfaces: 'O', status: 'existing', material: null, statusAssumed: false }],
      notUnderstood: [],
    });
    mockApi({
      'GET /api/visits/v1': visitDetail(),
      'GET /api/visits/v1/speech': SPEECH,
      'POST /api/visits/v1/speech/chart-commands': vi.fn().mockReturnValueOnce(delayed).mockReturnValueOnce(result(36)),
    });
    renderApp('/doctor/visits/v1/chart', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Chart by voice' }));
    const panel = within(screen.getByRole('region', { name: 'Voice charting' }));
    const commands = panel.getByLabelText('Charting commands');
    const preview = () => userEvent.click(panel.getByRole('button', { name: 'Preview chart entries' }));
    await userEvent.type(commands, '46 O caries');
    await preview();
    await userEvent.clear(commands);
    await userEvent.type(commands, '36 O caries');
    await preview();
    expect(await panel.findByRole('checkbox', { name: /Tooth 36/ })).toBeChecked();
    await act(async () => { finish(result(46)); });
    expect(panel.getByRole('checkbox', { name: /Tooth 36/ })).toBeChecked();
    expect(panel.queryByRole('checkbox', { name: /Tooth 46/ })).toBeNull();
  });

  it('flags a repeated FDI number for review without adding or changing the proposed teeth', async () => {
    const entry = { tooth: 46, condition: 'caries', surfaces: 'O', status: 'existing', material: null, statusAssumed: false };
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail(),
      'GET /api/visits/v1/speech': SPEECH,
      'POST /api/visits/v1/speech/chart-commands': { commands: [entry, { ...entry, surfaces: 'M' }], notUnderstood: [] },
    });
    renderApp('/doctor/visits/v1/chart', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Chart by voice' }));
    const panel = within(screen.getByRole('region', { name: 'Voice charting' }));
    await userEvent.type(panel.getByLabelText('Charting commands'), '46 O caries. 46 M caries.');
    await userEvent.click(panel.getByRole('button', { name: 'Preview chart entries' }));
    expect(await panel.findByText(/Multiple entries for the same tooth.*46/)).toBeVisible();
    const choices = panel.getAllByRole('checkbox', { name: /Tooth 46/ });
    expect(choices).toHaveLength(2);
    await userEvent.click(choices[0]!);
    expect(panel.queryByText(/Multiple entries for the same tooth/)).toBeNull();
    expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/draft'))).toBe(false);
  });

  it('works without a microphone by typing, and editing the text withdraws an old preview', async () => {
    mockApi({
      'GET /api/visits/v1': visitDetail(),
      'GET /api/visits/v1/speech': { ...SPEECH, available: false },
      'POST /api/visits/v1/speech/chart-commands': { commands: [], notUnderstood: [{ heard: 'Tooth 19 missing', reason: 'Not an FDI tooth number.' }] },
    });
    renderApp('/doctor/visits/v1/chart', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Chart by voice' }));
    const panel = screen.getByRole('region', { name: 'Voice charting' });
    expect(await within(panel).findByText(/Voice input is not installed/)).toBeInTheDocument();
    await userEvent.type(within(panel).getByLabelText('Charting commands'), 'Tooth 19 missing');
    await userEvent.click(within(panel).getByRole('button', { name: 'Preview chart entries' }));
    expect(await within(panel).findByText('No charting command was recognised.')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: /Confirm and add/ })).toBeDisabled();
    await userEvent.type(within(panel).getByLabelText('Charting commands'), '.');
    expect(within(panel).queryByRole('region', { name: 'Proposed chart entries' })).not.toBeInTheDocument();
  });
});

describe('voice: audio format', () => {
  it('writes the WAV the server accepts', async () => {
    const file = new FileReader();
    const loaded = new Promise((done) => (file.onload = done));
    file.readAsArrayBuffer(encodeWav(new Float32Array([0, 1, -1, 2])));
    await loaded;
    const bytes = new DataView(file.result as ArrayBuffer);
    expect([bytes.byteLength, bytes.getUint16(20, true), bytes.getUint16(22, true), bytes.getUint32(24, true), bytes.getUint16(34, true)]).toEqual([52, 1, 1, 16000, 16]);
    expect([44, 46, 48, 50].map((at) => bytes.getInt16(at, true))).toEqual([0, 32767, -32767, 32767]); // clipped, not wrapped
  });
});
