import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SYNTAX } from '../features/imaging/dicom';
import { radiograph } from './imageFixture';
import { formatBytes, guessImageKind, parseTeeth, precheckImage, sniffFormat, teethLabel, MAX_IMAGE_BYTES, type ImageList, type PatientImage } from '../features/imaging/imagingApi';
import { dicomFile, header, pixels16 } from './dicomFixture';
import { emptyDraftPayload, mockApi } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

// The app loads the viewers when an image is opened; here they are ready before the first test.
beforeAll(() => Promise.all([import('../features/imaging/ImageViewer'), import('../features/imaging/ImageCompare')]), 60_000);
beforeEach(() => {
  // jsdom has no canvas: previews are optional (the file is still added), the viewer gets a minimal 2D context.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const patient = { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null };

const record = {
  patient,
  history: { allergyStatus: 'None', allergies: [], conditions: [], medications: [], notes: null, recordedAt: null, recordedBy: null },
  historyVersions: 1,
  alerts: [],
  visits: [
    { id: 'v1', appointmentId: 'a1', status: 'Signed', date: '2026-11-22', doctorName: 'Dr. Layla Ahmed', signedAt: '2026-11-22T10:00:00Z', signedBy: 'Dr. Layla Ahmed', draft: emptyDraftPayload(), completedSteps: [], assistantNote: null, amendments: [] },
  ],
  appointments: [],
  identityCorrections: [],
};


const pa = radiograph('i1', 'periapical', 'Periapical X-ray', '2026-11-22', { teeth: [15, 16, 17], note: 'Root-canal treated 16 (synthetic)', visitId: 'v1', visitLabel: 'Nov 22, 2026', version: 3 });
const bw = radiograph('i2', 'bitewing', 'Bitewing X-ray', '2026-11-22', { teeth: [14, 15, 16, 17, 44, 45, 46, 47], patientCheck: 'confirmed', mismatchReason: 'Name typed wrongly on the X-ray unit', canRemove: false });
const photo = radiograph('i3', 'intraoral-photo', 'Intra-oral photo', '2026-09-16', {
  format: 'jpeg',
  mediaType: 'image/jpeg',
  fileName: 'IMG_0042.jpg',
  dicom: null,
  patientCheck: null,
  metadataRemoved: true,
  hasThumb: false,
});

/** A stand-in for XMLHttpRequest that records each upload and answers like the server. */
function stubUpload(respond: (form: FormData, n: number) => { status: number; body: unknown }) {
  const sent: { url: string; headers: Record<string, string>; form: FormData }[] = [];
  class FakeXhr {
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
    status = 0;
    responseText = '';
    withCredentials = false;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    private url = '';
    private headers: Record<string, string> = {};
    open(_method: string, url: string) {
      this.url = url;
    }
    setRequestHeader(name: string, value: string) {
      this.headers[name] = value;
    }
    send(form: FormData) {
      sent.push({ url: this.url, headers: this.headers, form });
      const n = sent.length;
      setTimeout(() => {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
        const r = respond(form, n);
        this.status = r.status;
        this.responseText = JSON.stringify(r.body);
        this.onload?.();
      }, 0);
    }
    abort() {
      this.onabort?.();
    }
  }
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  return sent;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(0)];
const pngFile = (name = 'IMG_0042.png') => new File([new Uint8Array(PNG)], name, { type: 'image/png' });
const dicomOf = (name: string, patientName: string | null, birth = '19900101') =>
  new File(
    [
      dicomFile(SYNTAX.explicitLE, (w) => {
        header(w, { name: patientName, birth });
        pixels16(w, [0, 100, 4095, 2048, 1000, 3000]);
      }),
    ],
    name,
  );

async function openAddDialog() {
  await userEvent.click(await screen.findByRole('button', { name: 'Add images' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add X-rays, photos or documents' });
  return { dialog, input: dialog.querySelector<HTMLInputElement>('input[type="file"]')! };
}

describe('Phase 4a — images in the patient record', () => {
  it('lists images by date with filters, readable teeth, safety badges and only the allowed actions', async () => {
    const list: ImageList = { patient, images: [pa, bw, photo], removed: 2 };
    mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/images': list });
    renderApp('/doctor/patients/p1?view=images', fakeSession('Doctor'));
    const library = await screen.findByTestId('image-library');
    expect(await within(library).findByText('3 images · 2 removed (kept in the audit trail)')).toBeInTheDocument();

    const november = within(library).getByRole('region', { name: 'Taken Nov 22, 2026' });
    expect(within(november).getAllByRole('listitem')).toHaveLength(2);
    expect(within(library).getByRole('region', { name: 'Taken Sep 16, 2026' })).toBeInTheDocument();

    const [first, second] = within(november).getAllByRole('listitem').map((li) => within(li));
    expect(first!.getByRole('link', { name: 'Open Periapical X-ray, teeth 15–17, Nov 22, 2026, DICOM' })).toHaveAttribute('href', '/doctor/patients/p1/images/i1');
    expect(first!.getByRole('link', { name: 'Download i1.dcm' })).toHaveAttribute('href', '/api/doctor/images/i1/file?download=1');
    expect(first!.getByText('Root-canal treated 16 (synthetic)')).toBeInTheDocument();
    expect(first!.getByRole('button', { name: 'Remove Periapical X-ray, teeth 15–17, Nov 22, 2026' })).toBeInTheDocument();
    expect(second!.getByText('14–17 · 44–47')).toBeInTheDocument();
    expect(second!.getByText('Name in file differed · confirmed')).toBeInTheDocument();
    // Removal is offered only where the server allows it.
    expect(second!.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();

    // Filters show counts per kind and narrow the list.
    await userEvent.click(within(library).getByRole('button', { name: 'Photos 1' }));
    const tiles = within(library).getAllByRole('listitem');
    expect(tiles).toHaveLength(1);
    expect(within(tiles[0]!).getByText('Location removed')).toBeInTheDocument();
    expect(within(tiles[0]!).getByText('JPEG')).toBeInTheDocument(); // no preview: the format symbol
    await userEvent.click(within(library).getByRole('button', { name: 'X-rays 2' }));
    expect(within(library).getAllByRole('listitem')).toHaveLength(2);
  });

  it('adds several files: refuses non-images, guesses the kind, reads the X-ray date and demands a reason for a different patient', async () => {
    let images: PatientImage[] = [];
    mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/images': () => ({ patient, images, removed: 0 }) });
    const sent = stubUpload((_form, n) => {
      const created = n === 1 ? photo : radiograph('i9', 'periapical', 'Periapical X-ray', '2026-11-22', { patientCheck: 'confirmed' });
      images = [...images, created];
      return { status: 201, body: created };
    });
    renderApp('/doctor/patients/p1?view=images', fakeSession('Doctor'));
    expect(await screen.findByText('No X-rays or photos yet')).toBeInTheDocument();
    const { dialog, input } = await openAddDialog();
    expect(within(dialog).getByRole('button', { name: 'Add file' })).toBeDisabled();

    fireEvent.change(input, { target: { files: [pngFile(), dicomOf('pa_46.dcm', 'Ibrahim^Omar'), new File(['just notes'], 'notes.txt', { type: 'text/plain' })] } });
    const list = await within(dialog).findByRole('list', { name: 'Files to add' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    const [photoRow, xrayRow, textRow] = rows.map((r) => within(r));

    expect(textRow!.getByRole('alert')).toHaveTextContent('Choose a JPEG, PNG, WebP, PDF or DICOM file.');
    expect(photoRow!.getByLabelText(/^What it is/)).toHaveValue('intraoral-photo');
    expect(xrayRow!.getByLabelText(/^What it is/)).toHaveValue('periapical');
    expect(xrayRow!.getByLabelText(/^Date taken/)).toHaveValue('2026-11-22'); // from the DICOM study date
    expect(xrayRow!.getByRole('alert')).toHaveTextContent(/Different patient in the file: Omar Ibrahim, born Jan 1, 1990 — this record is Maya Hassan, born Jun 14, 1997/);

    await userEvent.click(textRow!.getByRole('button', { name: 'Remove notes.txt from the list' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);

    // Without a reason nothing is sent.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 2 files' }));
    expect(xrayRow!.getByText(/Explain why this file belongs to this patient \(at least 10 characters\)/)).toBeInTheDocument();
    expect(sent).toHaveLength(0);

    await userEvent.type(xrayRow!.getByLabelText('Teeth (FDI)'), '47 46');
    await userEvent.type(xrayRow!.getByLabelText('Why does it belong to this patient?'), 'Name typed wrongly on the X-ray unit');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 2 files' }));
    expect(await screen.findByText('2 images added')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Added')).toHaveLength(2);

    expect(sent).toHaveLength(2);
    expect(sent.every((s) => s.url === '/api/doctor/patients/p1/images' && s.headers['X-Requested-With'] === 'DentalClinic')).toBe(true);
    const [one, two] = sent.map((s) => s.form);
    expect([(one!.get('file') as File).name, one!.get('kind'), one!.get('teeth'), one!.get('mismatchReason')]).toEqual(['IMG_0042.png', 'intraoral-photo', null, null]);
    expect([(two!.get('file') as File).name, two!.get('kind'), two!.get('takenOn'), two!.get('teeth'), two!.get('mismatchReason')]).toEqual([
      'pa_46.dcm',
      'periapical',
      '2026-11-22',
      '46,47',
      'Name typed wrongly on the X-ray unit',
    ]);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('2 images')).toBeInTheDocument();
  });

  it('follows the server when it finds a different patient the browser did not, and keeps refusals visible', async () => {
    mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/images': { patient, images: [pa], removed: 0 } });
    const sent = stubUpload((_form, n) => {
      if (n === 1) return { status: 409, body: { title: 'Different patient in the file', detail: 'The X-ray file names a different patient than this record.', code: 'patient-mismatch', fileName: 'Omar Ibrahim', fileBirthDate: '1990-01-01' } };
      if (n === 2) return { status: 201, body: radiograph('i9', 'periapical', 'Periapical X-ray', '2026-11-22') };
      return { status: 409, body: { title: 'Already in the record', detail: 'This file is already in the record (Periapical X-ray, taken Nov 22, 2026).', code: 'duplicate', existingId: 'i1' } };
    });
    renderApp('/doctor/patients/p1?view=images', fakeSession('Doctor'));
    const { dialog, input } = await openAddDialog();
    // The browser reads no name in this file.
    fireEvent.change(input, { target: { files: [dicomOf('scan-0001.dcm', null)] } });
    const row = within(await within(dialog).findByRole('listitem', { name: 'scan-0001.dcm' }));
    expect(row.getByText(/The file has no patient name/)).toBeInTheDocument();
    await userEvent.selectOptions(row.getByLabelText(/^What it is/), 'periapical');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add file' }));

    // The server's reading is shown, and a reason is now required.
    expect(await row.findByText('The file names a different patient. Explain why it belongs here, or remove it from the list.')).toBeInTheDocument();
    expect(row.getByText(/Different patient in the file:/).closest('p')).toHaveTextContent(/Omar Ibrahim, born Jan 1, 1990/);
    await userEvent.type(row.getByLabelText('Why does it belong to this patient?'), 'Referred from another clinic under her maiden name');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add file' }));
    expect(await screen.findByText('1 image added')).toBeInTheDocument();
    expect(sent[1]!.form.get('mismatchReason')).toBe('Referred from another clinic under her maiden name');

    // A duplicate: the server's explanation stays on the row and the dialog stays open.
    fireEvent.change(input, { target: { files: [pngFile('again.png')] } });
    const again = within(await within(dialog).findByRole('listitem', { name: 'again.png' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add file' }));
    expect(await again.findByText('This file is already in the record (Periapical X-ray, taken Nov 22, 2026).')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Add X-rays, photos or documents' })).toBeInTheDocument();
  });

  it('corrects how an image is filed with its version, and checks tooth numbers first', async () => {
    const { calls } = mockApi({
      'GET /api/doctor/patients/p1/record': record,
      'GET /api/doctor/patients/p1/images': { patient, images: [pa], removed: 0 },
      'PUT /api/doctor/images/i1': { version: 4, changed: true },
    });
    renderApp('/doctor/patients/p1?view=images', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Correct how Periapical X-ray, teeth 15–17, Nov 22, 2026 is filed' }));
    const dialog = await screen.findByRole('dialog', { name: 'Correct how this image is filed' });
    const teeth = within(dialog).getByLabelText('Teeth (FDI)');
    await userEvent.clear(teeth);
    await userEvent.type(teeth, '16 17 99');
    expect(within(dialog).getByText('Not an FDI tooth number: 99.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);

    await userEvent.clear(teeth);
    await userEvent.type(teeth, '17 16');
    expect(within(dialog).getByText('Teeth 16, 17')).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText(/^What it is/), 'bitewing');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    expect(await screen.findByText('Image details corrected')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ kind: 'bitewing', teeth: [16, 17], takenOn: '2026-11-22', visitId: 'v1', note: 'Root-canal treated 16 (synthetic)', version: 3 });
  });

  it('removes an image only with a reason of at least 5 characters', async () => {
    const { calls } = mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/images': { patient, images: [pa], removed: 0 }, 'POST /api/doctor/images/i1/remove': {} });
    renderApp('/doctor/patients/p1?view=images', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Periapical X-ray, teeth 15–17, Nov 22, 2026' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this image?' });
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'bad');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove image' }));
    expect(within(dialog).getByText('Give a reason of at least 5 characters.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), ' file, wrong patient');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove image' }));
    expect(await screen.findByText('Image removed from the record')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ reason: 'bad file, wrong patient' });
  });
});

describe('Phase 4a — the image viewer', () => {
  it('downloads, decodes and draws a DICOM radiograph with contrast, negative, scale and its correction history', async () => {
    const buffer = dicomFile(SYNTAX.explicitLE, (w) => {
      header(w);
      w.str(0x00281050, 'DS', '2048');
      w.str(0x00281051, 'DS', '4096');
      pixels16(w, [0, 100, 4095, 2048, 1000, 3000]);
    });
    const put = vi.fn();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: put,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    mockApi({
      'GET /api/doctor/patients/p1/images': { patient, images: [pa, bw], removed: 0 },
      'GET /api/doctor/images/i1': {
        image: pa,
        corrections: [{ id: 'c1', changedAt: '2026-11-23T08:00:00Z', changedBy: 'Dr. Omar Ibrahim', changes: ['Teeth: 16 → 15–17'] }],
      },
      'GET /api/doctor/images/i1/file': () => new Response(buffer, { status: 200, headers: { 'Content-Type': 'application/dicom', 'Content-Length': String(buffer.byteLength) } }),
    });
    renderApp('/doctor/patients/p1/images/i1', fakeSession('Doctor'));
    expect(await screen.findByRole('heading', { name: 'Periapical X-ray · teeth 15–17 · Nov 22, 2026' })).toBeInTheDocument();
    const stage = screen.getByTestId('image-stage');
    await waitFor(() => expect(stage).toHaveAttribute('data-phase', 'ready'));
    await waitFor(() => expect(stage).toHaveAttribute('data-render-ms'));
    expect(put).toHaveBeenCalled();
    expect(screen.getByTestId('image-perf')).toHaveTextContent(/^Decoded in \d+ ms · drawn in \d+ ms · 3 × 2 px$/);
    expect(within(stage).getByText('W 4096 · C 2048')).toBeInTheDocument();
    // Fit: the 3 × 2 image fills the stage up to the 1600% limit; the scale bar uses the file's pixel spacing.
    expect(screen.getByText('1600%')).toBeInTheDocument();
    expect(within(stage).getByLabelText(/^Scale: the bar is [\d.]+ millimetres$/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Negative' }));
    expect(screen.getByRole('button', { name: 'Negative' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(stage).getByText('W 4096 · C 2048 · negative')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Contrast preset'), 'full');
    expect(within(stage).getByText('W 4095 · C 2048 · negative')).toBeInTheDocument(); // full range 0–4095
    stage.focus();
    await userEvent.keyboard('-');
    expect(screen.getByText('1280%')).toBeInTheDocument();
    await userEvent.keyboard('{Home}');
    expect(within(stage).getByText('W 4096 · C 2048')).toBeInTheDocument();

    const info = screen.getByRole('complementary', { name: 'About this image' });
    expect(within(info).getByText('Matches this patient')).toBeInTheDocument();
    expect(within(info).getByText('Teeth: 16 → 15–17')).toBeInTheDocument();
    expect(within(info).getByText(/Pixel spacing 0.04 × 0.04 mm/)).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Other images of this patient' })).toBeInTheDocument();
  });

  it('explains when the file cannot be shown in the browser', async () => {
    const j2k = radiograph('i4', 'panoramic', 'Panoramic X-ray', '2026-11-22', { viewable: false });
    mockApi({ 'GET /api/doctor/patients/p1/images': { patient, images: [j2k], removed: 0 }, 'GET /api/doctor/images/i4': { image: j2k, corrections: [] } });
    renderApp('/doctor/patients/p1/images/i4', fakeSession('Doctor'));
    expect(await screen.findByText(/The browser viewer cannot show this file/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download i4.dcm' })).toHaveAttribute('href', '/api/doctor/images/i4/file?download=1');
  });

  it('says so when the image is no longer in the record', async () => {
    mockApi({ 'GET /api/doctor/patients/p1/images': { patient, images: [pa], removed: 1 } });
    renderApp('/doctor/patients/p1/images/gone', fakeSession('Doctor'));
    expect(await screen.findByText('This image is not in the record')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the images' })).toHaveAttribute('href', '/doctor/patients/p1?view=images');
  });
});

describe('Phase 4a — image file helpers', () => {
  it('recognises files by their first bytes, not their names', async () => {
    const blob = (bytes: number[] | string) => new Blob([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)]);
    expect(await sniffFormat(blob([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('jpeg');
    expect(await sniffFormat(blob(PNG))).toBe('png');
    expect(await sniffFormat(blob('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(await sniffFormat(blob('%PDF-1.7\n'))).toBe('pdf');
    expect(await sniffFormat(dicomOf('noextension', 'Hassan^Maya'))).toBe('dicom');
    expect(await sniffFormat(blob('GIF89a'))).toBeNull();
    expect(await sniffFormat(blob([0xff, 0xd8]))).toBeNull();
  });

  it('checks size and format before anything is sent', () => {
    const big = new File(['x'], 'big.png');
    Object.defineProperty(big, 'size', { value: MAX_IMAGE_BYTES + 1 });
    expect(precheckImage(new File([], 'empty.png'), 'png')).toBe('The file is empty.');
    expect(precheckImage(big, 'png')).toBe('The file is larger than 60 MB.');
    expect(precheckImage(new File(['x'], 'a.tif'), null)).toMatch(/^Choose a JPEG, PNG, WebP, PDF or DICOM file/);
    expect(precheckImage(new File(['x'], 'a.png'), 'png')).toBeNull();
  });

  it('guesses the kind from common export names and DICOM modality without matching inside words', () => {
    expect(guessImageKind('OPG_2026.png', 'png')).toBe('panoramic');
    expect(guessImageKind('pano.dcm', 'dicom')).toBe('panoramic');
    expect(guessImageKind('BW-right.jpg', 'jpeg')).toBe('bitewing');
    expect(guessImageKind('elbow.jpg', 'jpeg')).toBe('intraoral-photo'); // "bw" inside a word does not count
    expect(guessImageKind('PA 46.dcm', 'dicom')).toBe('periapical');
    expect(guessImageKind('paper.png', 'png')).toBe('intraoral-photo');
    expect(guessImageKind('lateral ceph.png', 'png')).toBe('cephalometric');
    expect(guessImageKind('smile.jpg', 'jpeg')).toBe('extraoral-photo');
    expect(guessImageKind('referral.pdf', 'pdf')).toBe('document');
    expect(guessImageKind('IMG0001.dcm', 'dicom', 'PX')).toBe('panoramic');
    expect(guessImageKind('IMG0001.dcm', 'dicom', 'CT')).toBe('cbct');
    expect(guessImageKind('IMG0001.dcm', 'dicom', 'IO')).toBe('periapical');
    expect(guessImageKind('IMG0001.dcm', 'dicom', 'OT')).toBeNull();
  });

  it('parses FDI tooth numbers (permanent and primary) and labels them by quadrant', () => {
    expect(parseTeeth('16 17, 46;46')).toEqual({ teeth: [16, 17, 46], error: null });
    expect(parseTeeth('55 85')).toEqual({ teeth: [55, 85], error: null });
    expect(parseTeeth('19 59 9 ab').error).toBe('Not an FDI tooth number: 19, 59, 9, ab.');
    expect(parseTeeth('')).toEqual({ teeth: [], error: null });
    const all = [1, 2, 3, 4].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((p) => q * 10 + p));
    expect(parseTeeth([...all, 51].join(' ')).error).toBe('Choose at most 32 teeth.');
    expect(teethLabel([17, 16, 15])).toBe('15–17');
    expect(teethLabel([16, 17])).toBe('16, 17');
    expect(teethLabel([11, 13, 14, 15, 21])).toBe('11, 13–15 · 21');
    expect(teethLabel([])).toBe('');
    expect([formatBytes(500), formatBytes(1_590_000)]).toEqual(['1 KB', '1.5 MB']);
  });
});

describe('Phase 4b — measurements in the viewer', () => {
  const savedV2 = {
    version: 2,
    author: 'Dr. Layla Ahmed',
    createdAt: '2026-11-23T09:00:00Z',
    itemCount: 2,
    content: {
      calibration: { line: [[0, 0], [2, 0]], knownMm: 1, mmPerPixel: 0.5 },
      items: [
        { id: 'a', type: 'length', points: [[0, 0], [2, 0]] },
        { id: 'b', type: 'boneLevel', points: [[1, 0], [1, 0.5], [1, 2]], tooth: 16 },
      ],
    },
  };

  function setup(routes: Record<string, unknown> = {}) {
    const buffer = dicomFile(SYNTAX.explicitLE, (w) => {
      header(w);
      pixels16(w, [0, 100, 4095, 2048, 1000, 3000]);
    });
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    const api = mockApi({
      'GET /api/doctor/patients/p1/images': { patient, images: [{ ...pa, annotationVersion: 2, measurements: 2 }], removed: 0 },
      'GET /api/doctor/images/i1': { image: pa, corrections: [] },
      'GET /api/doctor/images/i1/file': () => new Response(buffer, { status: 200, headers: { 'Content-Type': 'application/dicom', 'Content-Length': String(buffer.byteLength) } }),
      'GET /api/doctor/images/i1/annotations': {
        latest: savedV2,
        versions: [
          { version: 2, author: 'Dr. Layla Ahmed', createdAt: '2026-11-23T09:00:00Z', itemCount: 2 },
          { version: 1, author: 'Dr. Omar Ibrahim', createdAt: '2026-11-22T12:00:00Z', itemCount: 1 },
        ],
      },
      'GET /api/doctor/images/i1/annotations/1': { version: 1, author: 'Dr. Omar Ibrahim', createdAt: '2026-11-22T12:00:00Z', itemCount: 1, content: { calibration: null, items: [{ id: 'n', type: 'note', points: [[1, 1]], text: 'Check distal margin' }] } },
      ...routes,
    });
    renderApp('/doctor/patients/p1/images/i1', fakeSession('Doctor'));
    return api;
  }

  async function openMeasure() {
    const stage = await screen.findByTestId('image-stage');
    await waitFor(() => expect(stage).toHaveAttribute('data-render-ms'));
    await userEvent.click(screen.getByRole('tab', { name: /Measure/ }));
    return within(screen.getByRole('tabpanel'));
  }

  it('shows the saved version with calibrated values, and saves an edit as the next version', async () => {
    const { calls } = setup({ 'POST /api/doctor/images/i1/annotations': { ...savedV2, version: 3, itemCount: 1, content: { ...savedV2.content, items: [savedV2.content.items[1]] } } });
    const panel = await openMeasure();
    expect(screen.getByRole('tab', { name: 'Measure (2)' })).toHaveAttribute('aria-selected', 'true');
    expect(panel.getByTestId('measure-scale')).toHaveTextContent('Calibrated on a known length of 1 mm');
    expect(panel.getByText('1 mm')).toBeInTheDocument(); // 2 px × 0.5 mm
    expect(panel.getByText('Bone level · tooth 16')).toBeInTheDocument();
    expect(panel.getByText('Bone loss 25% of the root length, coronal third · 0.3 of 1 mm')).toBeInTheDocument();
    expect(panel.getByTestId('measure-status')).toHaveTextContent('Saved as version 2 by Dr. Layla Ahmed');
    expect(screen.getByTestId('annotation-layer').querySelectorAll('[data-item]')).toHaveLength(2);

    await userEvent.click(panel.getByRole('button', { name: 'Remove length 1 mm' }));
    expect(panel.getByTestId('measure-status')).toHaveTextContent('Changes not saved yet.');
    await userEvent.click(panel.getByRole('button', { name: 'Save as version 3' }));
    expect(await screen.findByText('Measurements saved as version 3')).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toEqual({ baseVersion: 2, content: { calibration: { line: [[0, 0], [2, 0]], knownMm: 1 }, items: [{ id: 'b', type: 'boneLevel', points: [[1, 0], [1, 0.5], [1, 2]], text: null, tooth: 16 }] } });
    expect(panel.getByTestId('measure-status')).toHaveTextContent('Saved as version 3');
  });

  it('keeps a colleague’s newer version and puts the user’s additions on top when both saved', async () => {
    const theirs = { ...savedV2, version: 3, author: 'Dr. Omar Ibrahim', content: { calibration: savedV2.content.calibration, items: [{ id: 'o', type: 'angle', points: [[0, 0], [1, 1], [2, 0]] }] } };
    setup({
      'POST /api/doctor/images/i1/annotations': () => new Response(JSON.stringify({ title: 'Changed elsewhere', status: 409, detail: 'Someone saved…', latestVersion: 3 }), { status: 409, headers: { 'Content-Type': 'application/problem+json' } }),
      'GET /api/doctor/images/i1/annotations/3': theirs,
    });
    const panel = await openMeasure();
    await userEvent.click(panel.getByRole('button', { name: 'Remove calibration' }));
    await userEvent.click(panel.getByRole('button', { name: 'Save as version 3' }));
    expect(await panel.findByText('Dr. Omar Ibrahim saved version 3 while you were working')).toBeInTheDocument();
    // Omar's angle is shown; the removed calibration (this user's change) is carried over.
    expect(within(panel.getByRole('list', { name: 'Measurements and notes' })).getByText('Angle')).toBeInTheDocument();
    expect(panel.queryByText('Bone level · tooth 16')).not.toBeInTheDocument();
    expect(panel.getByTestId('measure-scale')).toHaveTextContent('Pixel spacing from the file');
    expect(panel.getByRole('button', { name: 'Save as version 4' })).toBeEnabled();
  });

  it('opens an earlier version read-only and can bring it back as the working copy', async () => {
    setup();
    const panel = await openMeasure();
    await userEvent.click(panel.getByText('Earlier versions (1)'));
    await userEvent.click(panel.getByRole('button', { name: 'View version 1' }));
    expect(await panel.findByText('Version 1, read-only')).toBeInTheDocument();
    expect(panel.getByText('“Check distal margin”')).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('image-stage')).getByText('Version 1, read-only')).toBeInTheDocument();
    await userEvent.click(panel.getByRole('button', { name: 'Use this version' }));
    expect(panel.getByTestId('measure-status')).toHaveTextContent('Changes not saved yet.');
    expect(panel.getByRole('button', { name: 'Remove note Check distal margin' })).toBeInTheDocument();
  });

  it('asks before leaving the image with unsaved measurements', async () => {
    setup();
    const panel = await openMeasure();
    await userEvent.click(panel.getByRole('button', { name: 'Remove length 1 mm' }));
    await userEvent.click(screen.getByRole('link', { name: 'Patient record' }));
    const ask = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    expect(ask).toHaveTextContent('the measurements on this image');
    await userEvent.click(within(ask).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByTestId('image-stage')).toBeInTheDocument();
    expect(panel.getByTestId('measure-status')).toHaveTextContent('Changes not saved yet.');
    await userEvent.click(screen.getByRole('link', { name: 'Patient record' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen.queryByTestId('image-stage')).not.toBeInTheDocument());
  });

  it('switches the drag tool to Measure from the toolbar and shows what to click', async () => {
    setup();
    const stage = await screen.findByTestId('image-stage');
    await waitFor(() => expect(stage).toHaveAttribute('data-render-ms'));
    await userEvent.click(screen.getByRole('button', { name: 'Measure' }));
    expect(screen.getByRole('tab', { name: /Measure/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('measure-hint')).toHaveTextContent('Length: click the start (1 of 2) · Esc cancels');
    await userEvent.click(screen.getByRole('button', { name: 'Bone level' }));
    expect(screen.getByTestId('measure-hint')).toHaveTextContent('Bone level: click the cemento-enamel junction (1 of 3)');
    await userEvent.click(screen.getByRole('tab', { name: 'Adjust' }));
    expect(screen.getByTestId('renderer-info')).toHaveTextContent(/^Drawn by the processor \(Canvas 2D/);
    fireEvent.change(screen.getByRole('slider', { name: 'Sharpen' }), { target: { value: '0.5' } });
    expect(within(stage).getByText(/· sharpened$/)).toBeInTheDocument();
  });
});

describe('Phase 4c — comparison, full-mouth mount and the images of a tooth', () => {
  const earlier = radiograph('i0', 'periapical', 'Periapical X-ray', '2025-11-20', { teeth: [15, 16, 17], note: 'From the previous dentist' });
  const lower = radiograph('i5', 'periapical', 'Periapical X-ray', '2026-11-22', { teeth: [35, 36, 37] });

  function setupCompare(url: string) {
    const film = (values: number[]) =>
      dicomFile(SYNTAX.explicitLE, (w) => {
        header(w);
        pixels16(w, values);
      });
    const files: Record<string, ArrayBuffer> = { i0: film([0, 100, 4095, 2048, 1000, 3000]), i1: film([0, 100, 4095, 2048, 3000, 3000]) };
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(((kind: string) =>
      kind === '2d'
        ? ({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }), putImageData: vi.fn() } as unknown as CanvasRenderingContext2D)
        : null) as unknown as HTMLCanvasElement['getContext']);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    const file = (id: string) => () => new Response(files[id]!, { status: 200, headers: { 'Content-Type': 'application/dicom', 'Content-Length': String(files[id]!.byteLength) } });
    mockApi({
      'GET /api/doctor/patients/p1/images': { patient, images: [pa, bw, photo, earlier, lower], removed: 0 },
      'GET /api/doctor/images/i0/file': file('i0'),
      'GET /api/doctor/images/i1/file': file('i1'),
    });
    renderApp(url, fakeSession('Doctor'));
  }

  it('compares two films earlier → later whatever the order in the link, side by side then as a difference', async () => {
    setupCompare('/doctor/patients/p1/images/compare?before=i1&after=i0');
    expect(await screen.findByRole('heading', { name: 'Comparing Periapical X-ray · teeth 15–17' })).toBeInTheDocument();
    expect(screen.getByText('Earlier Nov 20, 2025 · later Nov 22, 2026 · 12 months apart')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('compare-pane-before')).toHaveAttribute('data-phase', 'ready'));
    expect(screen.getByLabelText('Earlier image')).toHaveValue('i0');
    expect(screen.getByLabelText('Later image')).toHaveValue('i1');
    // Same pixel spacing: the start is honest about not being lined up yet.
    await waitFor(() => expect(screen.getByTestId('alignment-status')).toHaveTextContent('Not lined up yet: the later image is shown at the same size (from both files’ pixel spacing) and centred.'));

    await userEvent.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Difference' }));
    const stage = screen.getByTestId('compare-stage');
    expect(stage).toHaveAttribute('data-mode', 'difference');
    // No WebGL2 here: the processor draws the same arithmetic.
    await waitFor(() => expect(stage).toHaveAttribute('data-renderer', 'canvas2d'));
    await waitFor(() => expect(stage).toHaveAttribute('data-render-us'));
    expect(screen.getByTestId('diff-info')).toHaveTextContent(/^Drawn by the processor \(Canvas 2D\) · [\d.]+ ms$/);
    expect(screen.getByText('Line the images up first')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Colours' })).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('checkbox', { name: 'Match the brightness of the two images' })).toBeChecked();
    expect(screen.getByRole('link', { name: 'Open earlier' })).toHaveAttribute('href', '/doctor/patients/p1/images/i0');
  });

  it('opens a shared alignment from the link and can undo it', async () => {
    setupCompare('/doctor/patients/p1/images/compare?before=i0&after=i1&mode=overlay&align=1.00000,0.00000,0.50,0.00');
    await waitFor(() => expect(screen.getByTestId('compare-stage')).toHaveAttribute('data-alignment', 'landmarks'));
    expect(screen.getByTestId('alignment-status')).toHaveTextContent('Lined up on two landmarks: scale 1.00 × · turned 0° · moved 0.0 mm.');
    expect(screen.getByRole('slider', { name: 'Later image opacity' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo lining up' }));
    expect(screen.getByTestId('compare-stage')).toHaveAttribute('data-alignment', 'spacing');
    expect(screen.getByRole('button', { name: 'Line up by two landmarks' })).toBeInTheDocument();
  });

  it('explains when two images cannot be compared', async () => {
    setupCompare('/doctor/patients/p1/images/compare?before=i1&after=gone');
    expect(await screen.findByText('These images cannot be compared')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the images' })).toHaveAttribute('href', '/doctor/patients/p1?view=images');
  });

  it('mounts the radiographs as a full-mouth series and links each tile to its comparison', async () => {
    mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/images': { patient, images: [pa, bw, photo, earlier, lower], removed: 0 } });
    renderApp('/doctor/patients/p1?view=images', fakeSession('Doctor'));
    const tile = (await screen.findByRole('link', { name: 'Open Periapical X-ray, teeth 15–17, Nov 22, 2026, DICOM' })).closest('li')!;
    expect(within(tile).getByRole('link', { name: /^Compare .* with the periapical x-ray of Nov 20, 2025$/ })).toHaveAttribute('href', '/doctor/patients/p1/images/compare?before=i0&after=i1');

    await userEvent.click(screen.getByRole('button', { name: 'Full-mouth mount' }));
    const mount = screen.getByTestId('image-mount');
    const board = within(mount).getByRole('group', { name: 'Full-mouth series, mounted as if facing the patient' });
    const molars = within(board).getByRole('figure', { name: 'Upper right molars' });
    expect(within(molars).getByRole('link', { name: /^Open Periapical X-ray, teeth 15–17, Nov 22, 2026/ })).toBeInTheDocument();
    expect(within(molars).getByRole('link', { name: 'Compare Periapical X-ray of Nov 22, 2026 with Nov 20, 2025' })).toHaveTextContent('1 earlier · compare');
    expect(within(board).getByRole('figure', { name: 'Lower left molars' })).toHaveTextContent(/Nov 22, 2026/);
    expect(within(board).getByRole('figure', { name: 'Right bitewings' })).toHaveTextContent(/Nov 22, 2026/);

    // One day as a series: last year's visit had only the earlier periapical.
    await userEvent.selectOptions(within(mount).getByLabelText('Series'), '2025-11-20');
    expect(within(within(board).getByRole('figure', { name: 'Upper right molars' })).getByRole('link', { name: /Nov 20, 2025/ })).toBeInTheDocument();
    expect(within(board).getByRole('figure', { name: 'Right bitewings' })).not.toHaveTextContent(/Nov 22, 2026/);
  });
});
