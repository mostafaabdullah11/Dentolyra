import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SYNTAX } from '../features/imaging/dicom';
import { applyHint, wordingHints } from '../features/imaging/ImageShare';
import type { ImageShareRecord } from '../features/imaging/imagingApi';
import type { PortalImage, PortalShare } from '../features/imaging/portalImages';
import { shareTitle, teethInWords } from '../features/imaging/portalImages';
import { dicomFile, header, pixels16 } from './dicomFixture';
import { radiograph } from './imageFixture';
import { mockApi } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

// The app loads the viewers when an image is opened; here they are ready before the first test.
beforeAll(() => Promise.all([import('../features/imaging/ImageViewer'), import('../features/imaging/PortalImageViewer')]), 60_000);
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const patient = { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null };
const pa = radiograph('i1', 'periapical', 'Periapical X-ray', '2026-11-22', { teeth: [36] });
const earlier = radiograph('i5', 'periapical', 'Periapical X-ray', '2026-05-01', { teeth: [36] });
const photo = radiograph('i3', 'intraoral-photo', 'Intra-oral photo', '2026-09-16', { format: 'jpeg', mediaType: 'image/jpeg', dicom: null, patientCheck: null });
const doc = radiograph('i9', 'document', 'Document', '2026-09-16', { format: 'pdf', mediaType: 'application/pdf', dicom: null, patientCheck: null });

describe('Phase 4d — wording check (a fixed word list)', () => {
  it('finds clinical words, offers everyday ones and keeps a capital letter', () => {
    const { words, longSentence } = wordingHints('Radiolucency at the PA of 36; the restoration is sealed.');
    expect(words.map((w) => [w.found, w.suggestion])).toEqual([
      ['Radiolucency', 'darker area on the X-ray'],
      ['restoration', 'filling'],
      ['PA', 'X-ray'],
    ]);
    expect(longSentence).toBe(false);
    expect(applyHint('Radiolucency at 36.', words[0]!)).toBe('Darker area on the X-ray at 36.');
    expect(applyHint('the restoration is sealed', words[1]!)).toBe('the filling is sealed');
    // Plain words raise nothing; "pa" inside a word or lower case is not an abbreviation.
    expect(wordingHints('Your filling is sealed well and the gum looks healthy. See you in six months.').words).toEqual([]);
    expect(wordingHints('Compare the parts.').words).toEqual([]);
    expect(wordingHints(Array.from({ length: 30 }, () => 'word').join(' ')).longSentence).toBe(true);
  });

  it('names teeth and images for patients', () => {
    expect(teethInWords([36])).toBe('lower left first molar (36)');
    expect(teethInWords([46, 17, 16, 15, 14])).toBe('upper right 14–17 · lower right 46');
    expect(teethInWords([37, 35, 36])).toBe('lower left second premolar (35), lower left first molar (36), lower left second molar (37)');
    expect(teethInWords([])).toBeNull();
    const img = { kind: 'periapical', kindLabel: 'Periapical X-ray', teeth: [36] } as PortalImage;
    expect(shareTitle(img)).toBe('Close-up X-ray of your lower left first molar');
    expect(shareTitle({ ...img, kind: 'bitewing', teeth: [16, 46] })).toBe('Bite X-ray');
  });
});

describe('Phase 4d — the dentist shares an image', () => {
  it('shares with a note and an earlier image, shows the state and withdraws with a reason', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    let shares: ImageShareRecord[] = [];
    let attempts = 0;
    const { calls } = mockApi({
      'GET /api/doctor/patients/p1/images': { patient, images: [pa, earlier, photo, doc], removed: 0 },
      'GET /api/doctor/images/i1': { image: pa, corrections: [] },
      'GET /api/doctor/patients/p1/image-shares': () => shares,
      'POST /api/doctor/images/i1/shares': (_url: URL, init: RequestInit & { body?: string }) => {
        attempts++;
        if (attempts === 1)
          return new Response(JSON.stringify({ title: 'This image is already shared with the patient. Withdraw that share to share it again with a new note.' }), { status: 409, headers: { 'Content-Type': 'application/problem+json' } });
        const body = JSON.parse(init.body!);
        shares = [{ id: 's1', imageId: 'i1', compareImageId: body.compareWithId, annotationVersion: null, note: body.note, sharedBy: 'Dr. Layla Ahmed', sharedAt: '2026-12-16T09:00:00Z', withdrawnAt: null, withdrawnBy: null, withdrawnReason: null, firstViewedAt: null, visible: true }];
        return new Response(JSON.stringify({ id: 's1' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      },
      'POST /api/doctor/image-shares/s1/withdraw': (_url: URL, init: RequestInit & { body?: string }) => {
        shares = [{ ...shares[0]!, withdrawnAt: '2026-12-16T10:00:00Z', withdrawnBy: 'Dr. Layla Ahmed', withdrawnReason: JSON.parse(init.body!).reason, visible: false }];
        return new Response(null, { status: 204 });
      },
    });
    renderApp('/doctor/patients/p1/images/i1', fakeSession('Doctor'));
    const info = await screen.findByRole('complementary', { name: 'About this image' });
    const section = await within(info).findByRole('region', { name: 'Shared with the patient' });
    expect(await within(section).findByText(/^Not shared\./)).toBeInTheDocument();

    await userEvent.click(within(section).getByRole('button', { name: 'Share' }));
    const dialog = await screen.findByRole('dialog', { name: 'Share with the patient' });
    expect(within(dialog).getByText('Periapical X-ray · Nov 22, 2026 · teeth 36')).toBeInTheDocument();
    // Too short: refused before sending.
    const note = within(dialog).getByLabelText(/Note for the patient/);
    await userEvent.type(note, 'Healing');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Share' }));
    expect(within(dialog).getByText('Write at least 10 characters for the patient.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.clear(note);
    await userEvent.type(note, 'The radiolucency at the root tip is smaller than in May.');
    const check = within(dialog).getByTestId('wording-check');
    expect(check).toHaveTextContent('Wording check · a fixed word list, not AI');
    await userEvent.click(within(check).getByRole('button', { name: 'Use “darker area on the X-ray” instead of “radiolucency”' }));
    expect(note).toHaveValue('The darker area on the X-ray at the root tip is smaller than in May.');
    await userEvent.clear(note);
    await userEvent.type(note, 'The dark area at the root tip is smaller than in May: it is healing.');
    expect(within(dialog).queryByTestId('wording-check')).toBeNull();

    // Only other X-rays can be the "before"; no saved measurements, so nothing to include.
    const select = within(dialog).getByLabelText(/Show it with/);
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['This image alone', 'Before: Periapical X-ray · May 1, 2026 · teeth 36']);
    await userEvent.selectOptions(select, 'i5');
    expect(within(dialog).queryByLabelText(/Include the saved measurements/)).toBeNull();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Share' }));
    expect(await within(dialog).findByText(/already shared with the patient/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const posts = calls.filter((c) => c.method === 'POST' && c.url === '/api/doctor/images/i1/shares');
    expect(posts.at(-1)!.body).toEqual({ note: 'The dark area at the root tip is smaller than in May: it is healing.', compareWithId: 'i5', annotationVersion: null });

    expect(await within(section).findByText('In the portal · not opened yet')).toBeInTheDocument();
    expect(within(section).getByText('The dark area at the root tip is smaller than in May: it is healing.')).toBeInTheDocument();
    expect(within(section).getByText(/shown with the periapical x-ray of May 1, 2026 as before/)).toBeInTheDocument();

    await userEvent.click(within(section).getByRole('button', { name: /^Withdraw the share of/ }));
    const withdraw = await screen.findByRole('dialog', { name: 'Withdraw from the portal' });
    await userEvent.type(within(withdraw).getByLabelText('Reason'), 'no');
    await userEvent.click(within(withdraw).getByRole('button', { name: 'Withdraw' }));
    expect(within(withdraw).getByText('Give a reason (at least 5 characters).')).toBeInTheDocument();
    await userEvent.clear(within(withdraw).getByLabelText('Reason'));
    await userEvent.type(within(withdraw).getByLabelText('Reason'), 'A newer X-ray replaces it');
    await userEvent.click(within(withdraw).getByRole('button', { name: 'Withdraw' }));
    expect(await within(section).findByText('Withdrawn')).toBeInTheDocument();
    expect(within(section).getByText(/Withdrawn by Dr. Layla Ahmed · .* · A newer X-ray replaces it/)).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/api/doctor/image-shares/s1/withdraw')!.body).toEqual({ reason: 'A newer X-ray replaces it' });
  });

  it('marks shared images in the library and links share events in the timeline', async () => {
    mockApi({
      'GET /api/doctor/patients/p1/record': {
        patient,
        history: { allergyStatus: 'None', allergies: [], conditions: [], medications: [], notes: null, recordedAt: null, recordedBy: null },
        historyVersions: 1,
        alerts: [],
        visits: [],
        appointments: [],
        identityCorrections: [],
      },
      'GET /api/doctor/patients/p1/images': { patient, images: [{ ...pa, sharedWithPatient: 1 }, earlier], removed: 0 },
    });
    renderApp('/doctor/patients/p1?view=images', fakeSession('Doctor'));
    const tile = (await screen.findByRole('link', { name: /^Open Periapical X-ray, teeth 36, Nov 22, 2026/ })).closest('li')!;
    expect(within(tile).getByText('Shared with patient')).toBeInTheDocument();
    const other = screen.getByRole('link', { name: /^Open Periapical X-ray, teeth 36, May 1, 2026/ }).closest('li')!;
    expect(within(other).queryByText('Shared with patient')).toBeNull();
  });
});

const dicomPortal = (extra: Partial<PortalImage> = {}): PortalImage => ({
  kind: 'periapical',
  kindLabel: 'Periapical X-ray',
  radiograph: true,
  teeth: [36],
  takenOn: '2026-11-21',
  format: 'dicom',
  mediaType: 'application/dicom',
  width: 3,
  height: 2,
  orientation: 1,
  pixelSpacing: [0.04, 0.04],
  hasThumb: true,
  ...extra,
});
const pair: PortalShare = {
  id: 's1',
  note: 'The dark area at the root tip is smaller than in May: it is healing.',
  sharedOn: '2026-12-16',
  dentist: 'Dr. Layla Ahmed',
  image: dicomPortal(),
  compare: dicomPortal({ takenOn: '2026-05-01' }),
  hasMeasurements: true,
  opened: false,
};
const smile: PortalShare = {
  id: 's2',
  note: 'Your smile after whitening. The shade is now even.',
  sharedOn: '2026-12-10',
  dentist: 'Dr. Omar Ibrahim',
  image: dicomPortal({ kind: 'extraoral-photo', kindLabel: 'Face photo', radiograph: false, teeth: [], format: 'jpeg', mediaType: 'image/jpeg', hasThumb: false }),
  compare: null,
  hasMeasurements: false,
  opened: true,
};

describe('Phase 4d — the patient sees shared images', () => {
  it('lists shared images with plain explanations, the note and the dentist', async () => {
    mockApi({ 'GET /api/portal/images': [pair, smile] });
    renderApp('/patient/images', fakeSession('Patient'));
    expect(await screen.findByRole('heading', { name: 'My images' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'My images' })).toHaveAttribute('aria-current', 'page');
    const list = await screen.findByRole('list', { name: 'Images shared with Maya Hassan' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(within(first!).getByRole('heading', { name: 'Close-up X-ray of your lower left first molar' })).toBeInTheDocument();
    expect(within(first!).getByText('New')).toBeInTheDocument();
    expect(within(first!).getByText(/taken Nov 21, 2026 · with an earlier one from May 1, 2026/)).toBeInTheDocument();
    expect(within(first!).getByText(/from its crown down to the tip of its root/)).toBeInTheDocument();
    expect(within(first!).getByText('Dr. Layla Ahmed · shared Dec 16, 2026')).toBeInTheDocument();
    expect(within(first!).getByRole('link', { name: 'View before and now' })).toHaveAttribute('href', '/patient/images/s1?patient=p1');
    const thumbs = first!.querySelectorAll('img');
    expect([...thumbs].map((i) => i.getAttribute('src'))).toEqual(['/api/portal/images/s1/thumb?which=compare', '/api/portal/images/s1/thumb?which=image']);
    expect(within(second!).getByRole('heading', { name: 'Photo of your smile' })).toBeInTheDocument();
    expect(within(second!).queryByText('New')).toBeNull();
    expect(within(second!).getByRole('link', { name: 'View image' })).toBeInTheDocument();
  });

  it('explains an empty list', async () => {
    mockApi({ 'GET /api/portal/images': [] });
    renderApp('/patient/images', fakeSession('Patient'));
    expect(await screen.findByText('No images shared yet')).toBeInTheDocument();
  });

  it('opens the pair with a divider, measurements, zoom and brightness', async () => {
    const buffer = dicomFile(SYNTAX.explicitLE, (w) => {
      header(w);
      pixels16(w, [0, 100, 4095, 2048, 1000, 3000]);
    });
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(((kind: string) =>
      kind === '2d'
        ? ({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }), putImageData: vi.fn() } as unknown as CanvasRenderingContext2D)
        : null) as unknown as HTMLCanvasElement['getContext']);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    const file = () => new Response(buffer, { status: 200, headers: { 'Content-Type': 'application/dicom', 'Content-Length': String(buffer.byteLength) } });
    const { calls } = mockApi({
      'GET /api/portal/images': [pair, smile],
      'GET /api/portal/images/s1/file': file,
      'GET /api/portal/images/s1/measurements': { version: 1, content: { items: [{ id: 'a', type: 'length', points: [[0, 0], [2, 0]] }] } },
    });
    renderApp('/patient/images/s1?patient=p1', fakeSession('Patient'));
    expect(await screen.findByRole('heading', { name: 'Close-up X-ray of your lower left first molar' })).toBeInTheDocument();
    const stage = screen.getByTestId('portal-stage');
    await waitFor(() => expect(stage).toHaveAttribute('data-phase', 'ready'));
    expect(calls.filter((c) => c.url.startsWith('/api/portal/images/s1/file')).map((c) => c.url).sort()).toEqual(['/api/portal/images/s1/file?which=compare', '/api/portal/images/s1/file?which=image']);
    expect(within(stage).getByText('Before · May 1, 2026')).toBeInTheDocument();
    expect(within(stage).getByText('Now · Nov 21, 2026')).toBeInTheDocument();
    const divider = within(stage).getByRole('slider', { name: 'Divider between before and now' });
    divider.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(divider).toHaveAttribute('aria-valuenow', '55');
    expect(await within(stage).findByTestId('annotation-layer')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Show my dentist’s measurements'));
    expect(within(stage).queryByTestId('annotation-layer')).toBeNull();

    // Zoom by keys and buttons; Fit returns to 100%.
    stage.focus();
    await userEvent.keyboard('+');
    expect(screen.getByLabelText('Zoom')).toHaveTextContent(/^125%$/);
    await userEvent.click(screen.getByRole('button', { name: 'Fit' }));
    expect(screen.getByLabelText('Zoom')).toHaveTextContent(/^100%$/);
    const reset = screen.getByRole('button', { name: 'Reset brightness and contrast' });
    expect(reset).toBeDisabled();
    fireEvent.change(screen.getByRole('slider', { name: 'Brightness' }), { target: { value: '10' } });
    expect(screen.getByText('+10')).toBeInTheDocument();
    expect(reset).toBeEnabled();

    await userEvent.click(screen.getByRole('button', { name: 'Side by side' }));
    expect(screen.getByTestId('portal-stage-before')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Book a visit/ })).toHaveAttribute('href', '/patient/book');
  });

  it('says when a share is no longer available', async () => {
    mockApi({ 'GET /api/portal/images': [smile] });
    renderApp('/patient/images/s1?patient=p1', fakeSession('Patient'));
    expect(await screen.findByText('This image is no longer shared')).toBeInTheDocument();
  });
});
