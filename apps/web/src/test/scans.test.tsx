import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { guessKind, precheckScanFile, type PatientScan, type ScanList } from '../features/scans/scanApi';
import { emptyDraftPayload, mockApi } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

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

const scan = (id: string, kind: PatientScan['kind'], kindLabel: string, capturedOn: string, extra: Partial<PatientScan> = {}): PatientScan => ({
  id, kind, kindLabel, capturedOn, note: null, fileName: `${kind}.ply`, format: 'ply', encoding: 'binary', sizeBytes: 1_400_000, triangles: 27_860, vertices: 14_268,
  hasColor: true, size: [58.2, 47.9, 21.4], visitId: null, sha256: 'ab'.repeat(32), uploadedBy: 'Dr. Layla Ahmed', uploadedAt: `${capturedOn}T09:00:00Z`, canRemove: true, ...extra,
});

const lowerNew = scan('s1', 'lower', 'Lower jaw', '2026-11-22', { note: 'Gums swollen around 31–41 (synthetic)' });
const lowerOld = scan('s2', 'lower', 'Lower jaw', '2026-09-16');
const upper = scan('s3', 'upper', 'Upper jaw', '2026-09-16', { canRemove: false, hasColor: false, format: 'stl' });

/** A stand-in for the browser's XMLHttpRequest that records the upload and answers like the server. */
function stubUpload(respond: () => { status: number; body: unknown }) {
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
      setTimeout(() => {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 40, total: 100 });
        const r = respond();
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

describe('Phase 3e — scans in the patient record', () => {
  it('lists the scans with open, compare, download and remove actions', async () => {
    const list: ScanList = { patient, scans: [lowerNew, upper, lowerOld], removed: 1 };
    mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/scans': list });
    renderApp('/doctor/patients/p1?view=scans', fakeSession('Doctor'));
    const library = await screen.findByTestId('scan-library');
    expect(await within(library).findByText('3 scans · 1 removed (kept in the audit trail)')).toBeInTheDocument();
    const cards = within(library).getAllByRole('listitem');
    expect(cards).toHaveLength(3);

    const first = within(cards[0]!);
    expect(first.getByText('Gums swollen around 31–41 (synthetic)')).toBeInTheDocument();
    expect(first.getByText('PLY · 27,860 triangles · 58 × 48 × 21 mm · 1.3 MB')).toBeInTheDocument();
    expect(first.getByRole('link', { name: 'Open the lower jaw scan of Nov 22, 2026 in 3D' })).toHaveAttribute('href', '/doctor/patients/p1/scans/s1');
    // Only an earlier scan of the same jaw is offered for comparison.
    expect(first.getByRole('link', { name: /Compare with Sep 16, 2026/ })).toHaveAttribute('href', '/doctor/patients/p1/scans/s1?compare=s2');
    expect(first.getByRole('link', { name: 'Download lower.ply' })).toHaveAttribute('href', '/api/doctor/scans/s1/file?download=1');
    expect(within(cards[1]!).queryByRole('link', { name: /Compare with/ })).not.toBeInTheDocument();
    expect(within(cards[2]!).queryByRole('link', { name: /Compare with/ })).not.toBeInTheDocument();
    // Removal is offered only where the server allows it.
    expect(within(cards[1]!).queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument();
    expect(first.getByRole('button', { name: 'Remove the lower jaw scan of Nov 22, 2026' })).toBeInTheDocument();
  });

  it('adds a scan: checks the file, guesses the jaw, links a visit, shows progress and reloads the list', async () => {
    let scans: PatientScan[] = [];
    const { calls } = mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/scans': () => ({ patient, scans, removed: 0 }) });
    const added = scan('s9', 'lower', 'Lower jaw', '2026-11-22', { visitId: 'v1', format: 'stl', fileName: 'Lower_Jaw-export.stl' });
    const sent = stubUpload(() => {
      scans = [added];
      return { status: 201, body: added };
    });
    renderApp('/doctor/patients/p1?view=scans', fakeSession('Doctor'));
    expect(await screen.findByText('No 3D scans yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add scan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a 3D scan' });
    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;

    // Nothing chosen yet: the form explains what is missing and sends nothing.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add scan' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose a scan file (STL, PLY or OBJ).');

    fireEvent.change(input, { target: { files: [new File(['not a mesh'], 'notes.txt', { type: 'text/plain' })] } });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose an STL, PLY or OBJ file.');

    fireEvent.change(input, { target: { files: [new File([new Uint8Array(2048)], 'Lower_Jaw-export.stl')] } });
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Lower_Jaw-export.stl')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^What it shows/)).toHaveValue('lower');
    // Choosing the visit takes its date.
    await userEvent.selectOptions(within(dialog).getByLabelText('From visit (optional)'), 'v1');
    expect(within(dialog).getByLabelText(/^Date taken/)).toHaveValue('2026-11-22');
    await userEvent.type(within(dialog).getByLabelText('Note (optional)'), 'Before scaling');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add scan' }));
    expect(await screen.findByText('Lower jaw scan added')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a 3D scan' })).not.toBeInTheDocument());

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('/api/doctor/patients/p1/scans');
    expect(sent[0]!.headers['X-Requested-With']).toBe('DentalClinic');
    const form = sent[0]!.form;
    expect([form.get('kind'), form.get('capturedOn'), form.get('visitId'), form.get('note')]).toEqual(['lower', '2026-11-22', 'v1', 'Before scaling']);
    expect((form.get('file') as File).name).toBe('Lower_Jaw-export.stl');
    // The list was fetched again and shows the new scan.
    expect(await screen.findByText('1 scan')).toBeInTheDocument();
    expect(calls.filter((c) => c.url === '/api/doctor/patients/p1/scans')).toHaveLength(2);
  });

  it('shows the server’s reason when a scan is refused, and keeps the dialog open', async () => {
    mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/scans': { patient, scans: [], removed: 0 } });
    stubUpload(() => ({ status: 400, body: { title: 'Validation failed', errors: { file: ['This is not a valid STL file: it has no triangles.'] } } }));
    renderApp('/doctor/patients/p1?view=scans', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Add scan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a 3D scan' });
    fireEvent.change(dialog.querySelector('input[type="file"]')!, { target: { files: [new File([new Uint8Array(84)], 'upper.stl')] } });
    expect(within(dialog).getByLabelText(/^What it shows/)).toHaveValue('upper');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add scan' }));
    expect(await within(dialog).findByText('This is not a valid STL file: it has no triangles.')).toBeInTheDocument();
    expect(within(dialog).getByText('The scan was not added')).toBeInTheDocument();
  });

  it('removes a scan only with a reason of at least 5 characters', async () => {
    let list: ScanList = { patient, scans: [lowerNew], removed: 0 };
    const { calls } = mockApi({
      'GET /api/doctor/patients/p1/record': record,
      'GET /api/doctor/patients/p1/scans': () => list,
      'POST /api/doctor/scans/s1/remove': () => {
        list = { patient, scans: [], removed: 1 };
        return new Response(null, { status: 204 });
      },
    });
    renderApp('/doctor/patients/p1?view=scans', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove the lower jaw scan of Nov 22, 2026' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this scan?' });
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'oops');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove scan' }));
    expect(within(dialog).getByText('Give a reason of at least 5 characters.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.type(within(dialog).getByLabelText(/^Reason/), ' — wrong patient');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove scan' }));
    expect(await screen.findByText('Scan removed from the record')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ reason: 'oops — wrong patient' });
    expect(await screen.findByText('No scans yet · 1 removed (kept in the audit trail)')).toBeInTheDocument();
  });
});

describe('Phase 3e — scan file helpers', () => {
  it('guesses the jaw from common export names without matching inside other words', () => {
    expect(guessKind('Maya_UpperJaw_2026.stl')).toBe('upper');
    expect(guessKind('OK_scan.ply')).toBe('upper');
    expect(guessKind('mandibular-arch.obj')).toBe('lower');
    expect(guessKind('Unterkiefer.stl')).toBe('lower');
    expect(guessKind('lower jaw.stl')).toBe('lower');
    expect(guessKind('buccal bite.ply')).toBe('bite');
    expect(guessKind('lookup.stl')).toBeNull(); // "up" and "ok" only as whole words
    expect(guessKind('scan.stl')).toBeNull();
  });

  it('checks the extension, emptiness and size before anything is sent', () => {
    expect(precheckScanFile(new File(['x'], 'a.dcm'))).toBe('Choose an STL, PLY or OBJ file.');
    expect(precheckScanFile(new File([], 'a.stl'))).toBe('The file is empty.');
    const big = new File(['x'], 'a.PLY');
    Object.defineProperty(big, 'size', { value: 101 * 1024 * 1024 });
    expect(precheckScanFile(big)).toBe('The file is larger than 100 MB.');
    expect(precheckScanFile(new File(['solid x'], 'Model.OBJ'))).toBeNull();
  });
});
