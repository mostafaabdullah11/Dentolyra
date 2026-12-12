import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QrCode } from '../components/ui/QrCode';
import type { DraftPayload, TreatmentPlan } from '../data/endpoints';
import { formatCode } from '../data/endpoints';
import { emptyDraftPayload, mockApi, visitDetail } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const clinic = { today: '2026-12-02', now: new Date().toISOString(), timeZone: 'Africa/Cairo', slotMinutes: 30, demo: true };
const issued = { code: 'ABCDEFGHJKMN', issuedAt: '2026-12-02T09:00:00Z', issuedBy: 'Dr. Layla Ahmed', verifyPath: '/verify/ABCDEFGHJKMN' };

const draft = (over: Partial<DraftPayload> = {}): DraftPayload => ({ ...emptyDraftPayload(), ...over });
const signedVisit = (over: Partial<DraftPayload> = {}) =>
  visitDetail({
    status: 'Signed',
    isAuthor: true,
    signedAt: '2026-12-02T08:30:00Z',
    signedBy: 'Dr. Layla Ahmed',
    draft: draft({
      complaints: ['Tooth pain'],
      prescriptions: [
        { medication: 'Paracetamol', instructions: '500 mg every 6 hours when needed, at most 4 doses a day', shared: true },
        { medication: 'Ibuprofen', instructions: '400 mg after food, 3 days', shared: true },
      ],
      ...over,
    }),
  });

describe('Phase 2f — verification code and QR', () => {
  it('formats a code in readable groups', () => {
    expect(formatCode('ABCDEFGHJKMN')).toBe('ABCD-EFGH-JKMN');
  });

  it('draws a real QR symbol as SVG cells (no HTML injection)', () => {
    render(<QrCode value="http://localhost:5273/verify/ABCDEFGHJKMN" label="Verification QR" />);
    const svg = screen.getByRole('img', { name: 'Verification QR' });
    const [, , w] = svg.getAttribute('viewBox')!.split(' ').map(Number);
    const modules = w - 4; // 2-module quiet zone on each side
    expect(modules).toBeGreaterThanOrEqual(21);
    expect((modules - 17) % 4).toBe(0); // QR versions are 21, 25, 29 … modules wide
    // The three finder patterns make the top-left 7×7 corner dark on its border.
    const dark = new Set([...svg.querySelectorAll('rect[fill="#000"]')].map((r) => `${r.getAttribute('x')},${r.getAttribute('y')}`));
    for (let i = 0; i < 7; i++) {
      expect(dark.has(`${i},0`)).toBe(true);
      expect(dark.has(`0,${i}`)).toBe(true);
    }
    expect(dark.has('1,1')).toBe(false); // white ring inside the finder
  });
});

describe('Phase 2f — printable documents', () => {
  it('prints a bilingual prescription with the issued verification code', async () => {
    const { calls } = mockApi({ 'GET /api/public/clinic': clinic, 'GET /api/visits/v1': signedVisit(), 'POST /api/documents/issue': issued });
    renderApp('/print/prescription/v1', fakeSession('Doctor'));

    const rx = await screen.findByRole('list', { name: 'Prescribed medicines' });
    expect(within(rx).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Paracetamol500 mg every 6 hours when needed, at most 4 doses a day',
      'Ibuprofen400 mg after food, 3 days',
    ]);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Prescription · وصفة طبية');
    expect(screen.getByText('Maya Hassan · P-1001')).toBeInTheDocument();
    expect(screen.getByText(/Penicillin/)).toBeInTheDocument();
    // Arabic labels are marked as Arabic, right-to-left.
    const ar = screen.getByText(/المريض/);
    expect(ar).toHaveAttribute('lang', 'ar');
    expect(ar).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText('ABCD-EFGH-JKMN')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Verification QR code for ABCD-EFGH-JKMN' })).toBeInTheDocument();
    expect(await screen.findByText(/Not valid for dispensing or treatment/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/documents/issue')!.body).toEqual({ kind: 'prescription', entityId: 'v1' });
    expect(screen.getByRole('link', { name: /Back/ })).toHaveAttribute('href', '/doctor/visits/v1/review');
  });

  it('shows the server’s reason when a document cannot be printed', async () => {
    mockApi({
      'GET /api/public/clinic': clinic,
      'GET /api/visits/v1': visitDetail(),
      'POST /api/documents/issue': () => jsonResponse({ title: 'Only signed visits can be printed.' }, 409),
    });
    renderApp('/print/visit/v1', fakeSession('Doctor'));
    expect(await screen.findByText(/Only signed visits can be printed/)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Verification QR/ })).not.toBeInTheDocument();
  });

  it('only doctors can open print pages', async () => {
    mockApi({ 'GET /api/public/clinic': clinic });
    renderApp('/print/prescription/v1', fakeSession('Reception'));
    expect(await screen.findByText('This area is not available to your role')).toBeInTheDocument();
  });

  it('a signed visit offers print actions; a draft does not', async () => {
    mockApi({ 'GET /api/public/clinic': clinic, 'GET /api/visits/v1': signedVisit() });
    const { unmount } = renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    expect(await screen.findByRole('link', { name: 'Print prescription' })).toHaveAttribute('href', '/print/prescription/v1');
    expect(screen.getByRole('link', { name: 'Print summary' })).toHaveAttribute('href', '/print/visit/v1');
    unmount();

    mockApi({ 'GET /api/public/clinic': clinic, 'GET /api/visits/v1': signedVisit({ prescriptions: [] }) });
    const second = renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    expect(await screen.findByRole('link', { name: 'Print summary' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Print prescription' })).not.toBeInTheDocument();
    second.unmount();

    mockApi({ 'GET /api/public/clinic': clinic, 'GET /api/visits/v1': visitDetail() });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    expect(await screen.findByRole('button', { name: 'Templates' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Print/ })).not.toBeInTheDocument();
  });

  it('prints only the accepted option of a decided plan, with the signed consent', async () => {
    const item = (id: string, procedure: string, done = false) => ({
      id, phase: 2, priority: 'High' as const, procedure, tooth: 36, estimatedVisits: 1, note: null,
      progress: done ? { state: 'done' as const, visitId: 'v9', date: '2026-12-05', doctor: 'Dr. Layla Ahmed' } : { state: 'open' as const, visitId: null, date: null, doctor: null },
    });
    const plan: TreatmentPlan = {
      id: 'pl1', patientId: 'p1', patient: { id: 'p1', fullName: 'Maya Hassan', code: 'P-1001' }, title: 'Lower left molar', notes: null,
      status: 'Accepted', version: 9, createdBy: 'Dr. Layla Ahmed', createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T09:00:00Z', updatedBy: 'Dr. Layla Ahmed',
      presentedAt: '2026-12-01T09:00:00Z', decidedAt: '2026-12-01T09:30:00Z', acceptedOptionId: 'o1', revisesPlanId: null, revisedBy: null, canEdit: true,
      options: [
        { id: 'o1', title: 'Save the tooth', recommended: true, benefits: 'Keeps the tooth.', considerations: 'Several visits.', items: [item('i1', 'Root canal evaluation', true), item('i2', 'Crown planning')], summary: { items: 2, visits: 2, teeth: [36], phases: [2], invasive: [] }, alerts: [] },
        { id: 'o2', title: 'Remove the tooth', recommended: false, benefits: null, considerations: null, items: [item('i3', 'Simple extraction')], summary: { items: 1, visits: 1, teeth: [36], phases: [2], invasive: ['Simple extraction'] }, alerts: [] },
      ],
      progress: { done: 1, total: 2 },
      consent: {
        decision: 'Accepted', optionId: 'o1', signerName: 'Maya Hassan', signerRelationship: 'Self', discussedRisks: true, discussedAlternatives: true, questionsAnswered: true, integrity: 'verified',
        consentText: 'I, Maya Hassan (self), accept "Save the tooth".', signature: 'data:image/png;base64,iVBORw0KGgoSIGNED', contentHash: 'abc', recordedBy: 'Dr. Layla Ahmed', recordedAt: '2026-12-01T09:30:00Z',
      },
      consentTemplates: { accept: '', decline: '', doctor: 'Dr. Layla Ahmed' },
    };
    mockApi({ 'GET /api/public/clinic': clinic, 'GET /api/doctor/plans/pl1': plan, 'POST /api/documents/issue': { ...issued, code: 'PPPPQQQQRRRR', verifyPath: '/verify/PPPPQQQQRRRR' } });
    renderApp('/print/plan/pl1', fakeSession('Doctor'));

    expect(await screen.findByRole('heading', { name: 'Save the tooth (recommended) — accepted' })).toBeInTheDocument();
    expect(screen.queryByText(/Remove the tooth/)).not.toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual(['Root canal evaluation', 'Crown planning']);
    expect(within(rows[0]).getByText(/^Done/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Signature of Maya Hassan' })).toBeInTheDocument();
    expect(screen.getByText('PPPP-QQQQ-RRRR')).toBeInTheDocument();
  });
});

describe('Phase 2f — public document check', () => {
  const check = {
    kind: 'prescription', status: 'valid', issuedOn: '2026-12-02', issuedBy: 'Dr. Layla Ahmed', clinic: 'Dental Clinic',
    title: 'Prescription', documentDate: '2026-12-02', doctor: 'Dr. Layla Ahmed', facts: ['2 medicine(s)'], canConfirm: ['patient', 'birthDate', 'medicine'],
  };

  it('confirms the document without signing in, reveals nothing about the patient, and checks a detail from the paper', async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      'GET /api/public/clinic': clinic,
      'GET /api/public/verify/ABCDEFGHJKMN': check,
      'POST /api/public/verify/ABCDEFGHJKMN/confirm': (_u: URL, init: { body?: string }) => ({ match: JSON.parse(init.body!).value === 'Ibuprofen 400 mg', againstCurrentRecord: false }),
    });
    renderApp('/verify/ABCDEFGHJKMN', null);
    const checks = await screen.findByRole('list', { name: 'What this check confirms' });
    expect(within(checks).getByText('Issued by the clinic')).toBeInTheDocument();
    expect(within(checks).getByText('Matches the clinic’s record')).toBeInTheDocument();
    expect(within(checks).getByText('The paper itself is not checked by the code')).toBeInTheDocument();
    expect(screen.getByText('2 medicine(s)')).toBeInTheDocument();
    expect(screen.queryByText(/Paracetamol|Maya|1997/)).not.toBeInTheDocument();

    // Medicine is offered first for prescriptions.
    expect(screen.getByLabelText('Detail')).toHaveValue('medicine');
    await user.type(screen.getByLabelText('A medicine'), 'Ibuprofen 400 mg');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Matches')).toBeInTheDocument();
    expect(screen.getByText('“Ibuprofen 400 mg” matches the printed record.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Detail'), 'patient');
    await user.type(screen.getByLabelText('Patient’s full name'), 'Someone Else');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Does not match')).toBeInTheDocument();
    expect(screen.getByText(/the paper may have been altered/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([
      { field: 'medicine', value: 'Ibuprofen 400 mg' },
      { field: 'patient', value: 'Someone Else' },
    ]);
  });

  it('warns when the record changed after printing', async () => {
    mockApi({ 'GET /api/public/clinic': clinic, 'GET /api/public/verify/ABCDEFGHJKMN': { ...check, kind: 'visit-summary', status: 'changed', title: 'Visit summary', facts: [], canConfirm: ['patient', 'birthDate'] } });
    renderApp('/verify/ABCDEFGHJKMN', null);
    expect(await screen.findByText('The record has changed since printing')).toBeInTheDocument();
  });

  it('reports an unknown code and lets the reader type another', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /api/public/clinic': clinic,
      'GET /api/public/verify/ZZZZZZZZZZZZ': () => jsonResponse({ title: 'Not found' }, 404),
      'GET /api/public/verify/abcd-efgh-jkmn': check,
    });
    renderApp('/verify/ZZZZZZZZZZZZ', null);
    expect(await screen.findByText('Unknown code')).toBeInTheDocument();
    expect(screen.getByText(/No document with the code ZZZZ-ZZZZ-ZZZZ/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Document code'), 'abcd-efgh-jkmn');
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByText('Matches the clinic’s record')).toBeInTheDocument();
  });
});
