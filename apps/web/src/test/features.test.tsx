import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ToothChart } from '../components/domain/ToothChart';
import { RadioChips } from '../components/ui/Choice';
import { Dialog } from '../components/ui/Dialog';
import { TextField } from '../components/ui/Field';
import { todayIso } from '../data/dates';
import { resetReferenceCache } from '../data/useReference';
import { ADULT_TEETH, LAYOUT, placeTooth } from '../features/odontogram/layout';
import { draftReducer, emptyDraft, finalizeBlockers } from '../features/visit/visitDraft';
import { replay } from '../features/chart/chartModel';
import { jsonResponse, fakeSession, renderApp } from './renderApp';
import { appt, mockApi, visitDetail } from './mockApi';

beforeEach(() => resetReferenceCache());

describe('odontogram FDI layout (U08)', () => {
  it('maps exactly the 32 adult FDI teeth with correct arch and side', () => {
    expect(LAYOUT).toHaveLength(32);
    expect(new Set(ADULT_TEETH).size).toBe(32);
    for (const p of LAYOUT) {
      expect(p.arch).toBe(p.quadrant <= 2 ? 'upper' : 'lower');
      // Facing the patient: patient's right (Q1, Q4) is on the viewer's left (x < 0).
      expect(Math.sign(p.x)).toBe(p.quadrant === 1 || p.quadrant === 4 ? -1 : 1);
      expect(p.y > 0).toBe(p.arch === 'upper');
    }
    // Teeth run from the midline backwards: central incisor nearer the front than the third molar.
    expect(placeTooth(11).z).toBeGreaterThan(placeTooth(18).z);
    expect(Math.abs(placeTooth(36).x)).toBeGreaterThan(Math.abs(placeTooth(31).x));
    expect(placeTooth(16).roots).toBe(3);
    expect(placeTooth(46).roots).toBe(2);
    expect(() => placeTooth(19)).toThrow();
    expect(() => placeTooth(51)).toThrow();
  });

  it('2D chart: 32 buttons, one tab stop, arrows move along and across arches', async () => {
    function Harness() {
      const [sel, setSel] = useState(46);
      return <ToothChart selected={sel} onSelect={setSel} state={replay([{ tooth: 36, condition: 'caries', surfaces: 'O', status: 'existing', label: 'Caries (O)', date: '2026-01-01', visitId: 'v' }])} />;
    }
    render(<Harness />);
    const grid = screen.getByRole('grid', { name: /adult dental chart/i });
    expect(within(grid).getAllByRole('button')).toHaveLength(32);
    expect(within(grid).getAllByRole('button').filter((b) => b.tabIndex === 0)).toHaveLength(1);
    expect(screen.getByRole('button', { name: /tooth 36 .*: caries \(o\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /tooth 46 .*: no findings/i })).toBeInTheDocument();
    screen.getByRole('button', { name: /^tooth 46/i }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('button', { name: /^tooth 47/i })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('button', { name: /^tooth 17/i })).toHaveFocus();
    expect(screen.getByRole('button', { name: /^tooth 17/i })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('visit draft rules (U07, U09, U11)', () => {
  it('requires history review, a complaint and an assessment — never a prescription', () => {
    let d = emptyDraft();
    expect(finalizeBlockers(d).map((b) => b.step)).toEqual(['history', 'diagnosis', 'diagnosis']);
    d = draftReducer(d, { type: 'set', patch: { historyReviewed: true, complaints: ['Tooth pain'], category: 'Dental caries' } });
    expect(finalizeBlockers(d)).toEqual([]);
    expect(d.prescriptions).toEqual([]);
  });

  it('keeps several chart entries per tooth (the same entry once) and referrals toggle by destination', () => {
    let d = emptyDraft();
    const caries = { tooth: 46, condition: 'caries', surfaces: 'MO', status: 'existing' as const, finding: 'Caries (MO)', note: '' };
    const filling = { tooth: 46, condition: 'filling', surfaces: 'MO', status: 'planned' as const, finding: 'Filling (MO), planned', note: '' };
    d = draftReducer(d, { type: 'addChartEntry', entry: caries });
    d = draftReducer(d, { type: 'addChartEntry', entry: filling });
    d = draftReducer(d, { type: 'addChartEntry', entry: { ...caries, note: 'deep' } });
    expect(d.toothFindings).toEqual([filling, { ...caries, note: 'deep' }]);
    d = draftReducer(d, { type: 'removeChartEntry', index: 0 });
    expect(d.toothFindings.map((f) => f.condition)).toEqual(['caries']);
    d = draftReducer(d, { type: 'toggleReferral', destination: 'Orthodontics' });
    expect(d.referrals[0]).toMatchObject({ destination: 'Orthodontics', shared: false });
    d = draftReducer(d, { type: 'toggleReferral', destination: 'Orthodontics' });
    expect(d.referrals).toEqual([]);
  });
});

describe('doctor visit workspace', () => {
  it('shows identity + allergy, autosaves drafts and signs only after confirmation', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail(),
      'PUT /api/visits/v1/draft': { version: 8, updatedAt: '2026-12-02T07:01:00Z' },
      'POST /api/visits/v1/sign': { status: 'Signed', signedAt: '2026-12-02T07:02:00Z' },
    });
    renderApp('/doctor/visits/v1/history', fakeSession('Doctor'));
    const bar = await screen.findByRole('region', { name: 'Current patient' });
    expect(within(bar).getByText('Maya Hassan')).toBeInTheDocument();
    expect(within(bar).getByText(/P-1001/)).toBeInTheDocument();
    expect(within(bar).getByText(/allergy: penicillin/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: /reviewed the medical history/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true), { timeout: 4000 });
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.body).toMatchObject({ version: 7, draft: { historyReviewed: true, tooth: null } });
    expect(await within(bar).findByText(/draft saved/i)).toBeInTheDocument();

    const steps = screen.getByRole('navigation', { name: 'Visit steps' });
    await userEvent.click(within(steps).getByRole('link', { name: /^diagnosis/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Tooth pain' }));
    await userEvent.selectOptions(screen.getByLabelText('2. Clinical assessment'), 'Dental caries');
    await userEvent.click(within(steps).getByRole('link', { name: /^review & sign/i }));
    const sign = screen.getByRole('button', { name: /sign & finalize visit/i });
    expect(sign).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /entries belong to maya hassan/i }));
    expect(sign).toBeEnabled();
    await userEvent.click(sign);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/visits/v1/sign')).toBe(true));
    // Saves first, then signs with the latest version.
    expect(calls.filter((c) => c.method === 'POST' && c.url === '/api/visits/v1/sign')[0]!.body).toMatchObject({ confirmed: true });
  });

  it('a signed visit is read-only and offers amendments', async () => {
    mockApi({ 'GET /api/visits/v1': visitDetail({ status: 'Signed', signedAt: '2026-12-02T08:00:00Z', signedBy: 'Dr. Layla Ahmed', canAmend: true }) });
    renderApp('/doctor/visits/v1/diagnosis', fakeSession('Doctor'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Signed visit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tooth pain' })).toBeDisabled();
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Visit steps' })).getByRole('link', { name: /^review & sign/i }));
    expect(screen.getByRole('button', { name: /add dated amendment/i })).toBeInTheDocument();
  });

  it('a doctor who may not amend sees who can, and no amendment form', async () => {
    mockApi({ 'GET /api/visits/v1': visitDetail({ status: 'Signed', isAuthor: false, signedAt: '2026-12-02T08:00:00Z', signedBy: 'Dr. Omar Ali', canAmend: false }) });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    expect(await screen.findByText(/only dr\. omar ali or the clinical lead can amend/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add dated amendment/i })).not.toBeInTheDocument();
  });

  it('planned steps from earlier visits can be marked done and are saved with the draft', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail({
        openPlannedSteps: [{ id: 'step-1', procedure: 'Composite restoration', tooth: 36, plannedAt: '2026-11-20T09:00:00Z', plannedBy: 'Dr. Layla Ahmed' }],
      }),
      'PUT /api/visits/v1/draft': { version: 8, updatedAt: '2026-12-02T07:05:00Z' },
    });
    renderApp('/doctor/visits/v1/treatment', fakeSession('Doctor'));
    const box = await screen.findByRole('checkbox', { name: /composite restoration/i });
    await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft')).toBe(true));
    const saved = calls.find((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft')!.body as { draft: { completedSteps: string[] } };
    expect(saved.draft.completedSteps).toEqual(['step-1']);
  });

  it('unknown allergies are shown as unknown, never as none', async () => {
    mockApi({ 'GET /api/visits/v1': visitDetail({ history: { allergyStatus: 'Unknown', allergies: [], conditions: [], notes: null, recordedAt: null, recordedBy: null } }) });
    renderApp('/doctor/visits/v1/prescription', fakeSession('Doctor'));
    expect((await screen.findAllByRole('note', { name: 'Allergy status unknown' })).length).toBeGreaterThan(0);
    expect(screen.queryByText(/no known allergies/i)).not.toBeInTheDocument();
  });
});

describe('public booking wizard (U02)', () => {
  it('validates, uses server slots, needs no email and shows alternatives after a conflict', async () => {
    const { calls } = mockApi({
      'POST /api/public/booking/start': { bookingRequestId: 'br1', expiresAt: '' },
      'POST /api/public/booking/confirm': (_u: URL, init: RequestInit & { body?: string }) =>
        JSON.parse(init.body!).time
          ? jsonResponse({ reference: 'A-XYZ123', date: '2026-12-04', time: '10:00', doctorName: 'Dr. Layla Ahmed', status: 'Confirmed' })
          : jsonResponse({ title: 'This time is no longer available', detail: 'Someone else just booked this time.', alternatives: [{ date: '2026-12-04', time: '10:00' }] }, 409),
    });
    renderApp('/book?doctor=d1', null);
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Choose an available time.')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('radio', { name: '9:30 AM' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Enter the full name.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/full name/i), 'Test Booker');
    await userEvent.type(screen.getByLabelText(/mobile number/i), '01012345678');
    // The email is optional, but a wrong one is still caught.
    await userEvent.type(screen.getByLabelText(/email \(optional\)/i), 'not-an-email');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/api/public/booking/start')).toBe(false);
    await userEvent.clear(screen.getByLabelText(/email \(optional\)/i));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    // Review: nothing to verify, the details to check.
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument();
    expect(screen.getByText('Not given')).toBeInTheDocument();
    expect(screen.queryByLabelText(/code/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(await screen.findByText('This time is no longer available')).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('group', { name: 'Alternative times' })).getByRole('button'));
    expect(await screen.findByRole('heading', { name: 'Your appointment is confirmed' })).toBeInTheDocument();
    expect(screen.getByText('A-XYZ123')).toBeInTheDocument();
    expect(screen.getByText('Keep this reference. To change or cancel the visit, call the clinic.')).toBeInTheDocument();
    const started = calls.find((c) => c.url === '/api/public/booking/start')!.body as Record<string, unknown>;
    expect(started).toMatchObject({ doctorId: 'd1', time: '09:30', phone: '01012345678' });
    expect(started).not.toHaveProperty('email');
  });
});

describe('reception', () => {
  it('shared phone needs explicit confirmation before registering', async () => {
    let attempt = 0;
    const { calls } = mockApi({
      'POST /api/patients': () =>
        ++attempt === 1
          ? jsonResponse({ title: 'Possible existing patient', detail: 'Confirm this is a different person.', requiresConfirmation: true, candidates: [{ id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: '01000000101', email: null }] }, 409)
          : jsonResponse({ id: 'p9', code: 'P-1009', fullName: 'New Person', dateOfBirth: null, phone: '01000000101', email: null }, 201),
    });
    renderApp('/reception/patients', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: /register patient/i }));
    const dialog = screen.getByRole('dialog', { name: 'Register a patient' });
    await userEvent.type(within(dialog).getByLabelText(/full name/i), 'New Person');
    await userEvent.type(within(dialog).getByLabelText(/mobile number/i), '01000000101');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Register patient' }));
    expect(await within(dialog).findByText(/Maya Hassan \(P-1001/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Register patient' })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('checkbox'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Register patient' }));
    expect(await screen.findByText('New Person registered as P-1009')).toBeInTheDocument();
    expect(calls.filter((c) => c.url === '/api/patients' && c.method === 'POST').map((c) => (c.body as { confirmDistinct: boolean }).confirmDistinct)).toEqual([false, true]);
  });

  it('sends appointment emails only after the patient said yes', async () => {
    const maya = { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: '01000000101', email: 'maya@example.test', appointmentEmails: true };
    const { calls } = mockApi({
      'POST /api/patients': jsonResponse({ ...maya, id: 'p9', code: 'P-1009', fullName: 'New Person' }, 201),
      'GET /api/patients': [{ patient: maya, lastBooking: null }],
      'GET /api/patients/p1': { patient: maya, appointments: [], portalLinks: [], age: 29 },
      'PUT /api/patients/p1': maya,
    });
    renderApp('/reception/patients', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: /register patient/i }));
    const dialog = within(screen.getByRole('dialog', { name: 'Register a patient' }));
    await userEvent.type(dialog.getByLabelText(/full name/i), 'New Person');
    await userEvent.type(dialog.getByLabelText(/mobile number/i), '01000000109');
    expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument(); // nothing to agree to without an address
    await userEvent.type(dialog.getByLabelText(/email/i), 'new@example.test');
    const agreed = dialog.getByRole('checkbox', { name: /the patient agreed/i });
    expect(agreed).not.toBeChecked();
    await userEvent.click(agreed);
    await userEvent.click(dialog.getByRole('button', { name: 'Register patient' }));
    expect(await screen.findByText('New Person registered as P-1009')).toBeInTheDocument();
    const sent = (method: string) => calls.find((c) => c.method === method)!.body as Record<string, unknown>;
    expect(sent('POST')).toMatchObject({ email: 'new@example.test', appointmentEmails: true });

    // It is shown in the profile, where the patient can change their mind.
    await userEvent.click(await screen.findByRole('button', { name: 'View Maya Hassan' }));
    const profile = within(await screen.findByRole('dialog', { name: 'Patient profile' }));
    const now = await profile.findByRole('checkbox', { name: /the patient agreed/i });
    expect(now).toBeChecked();
    await userEvent.click(now);
    await userEvent.click(profile.getByRole('button', { name: 'Save contact details' }));
    expect(await screen.findByText('Contact details updated')).toBeInTheDocument();
    expect(sent('PUT')).toMatchObject({ email: 'maya@example.test', appointmentEmails: false });
  });

  it('online bookings must confirm identity before check-in', async () => {
    mockApi({ 'GET /api/appointments': [appt({ date: todayIso(), startsAt: new Date().toISOString(), patientId: null, patientName: null, patientCode: null, source: 'Online', contactName: 'Laila Hassan', contactPhone: '01000000199' })] });
    renderApp('/reception/check-in', fakeSession('Reception'));
    const row = await screen.findByRole('row', { name: /laila hassan/i });
    await userEvent.click(within(row).getByRole('button', { name: 'Check in' }));
    expect(await screen.findByRole('dialog', { name: 'Confirm identity' })).toBeInTheDocument();
    expect(screen.getByText(/never choose a record because the phone or email matches/i)).toBeInTheDocument();
  });
});

describe('shared components (U14)', () => {
  it('TextField links hint and error for assistive technology', () => {
    render(<TextField label="Email" hint="We send a code here" error="Enter a valid email" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('We send a code here Enter a valid email');
  });

  it('RadioChips move with arrow keys and skip disabled options', async () => {
    function Harness() {
      const [v, setV] = useState<'A' | 'B' | 'C' | ''>('A');
      return <RadioChips label="Pick" options={['A', 'B', 'C'] as const} value={v} onChange={setV} disabledOptions={['B']} />;
    }
    render(<Harness />);
    screen.getByRole('radio', { name: 'A' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'C' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'C' })).toHaveFocus();
  });

  it('Dialog traps focus, closes on Escape and restores focus', async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Example" footer={<button>Done</button>}>
            <input aria-label="First" />
          </Dialog>
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);
    expect(screen.getByLabelText('First')).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});

describe('AI clinical assistant (doctor approval required)', () => {
  const note = {
    id: 'n1', status: 'Generated', model: 'Qwen2.5-1.5B-Instruct (Q4_K_M, local)', generatedAt: '2026-12-04T07:00:00Z', generationMs: 21000,
    summary: 'Adult with lower-right tooth pain; penicillin allergy documented.', subjective: 'Tooth pain.', objective: 'Not recorded',
    assessment: 'Not recorded', plan: 'Not recorded', missingInformation: ['Pain duration'], suggestedQuestions: ['How long have you had the pain?'],
    safetyWarnings: ['Contains medication or prescription wording. The assistant may not prescribe — remove it unless you entered it yourself.'],
    editedByDoctor: false, approvedAt: null, approvedBy: null, patientReported: [] as string[], leftOut: [] as string[], fromConversation: false,
  };

  it('generate → edit → approve & save sends the doctor-edited content', async () => {
    let generated = false;
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail(),
      'GET /api/visits/v1/assistant': () => jsonResponse({ available: true, model: note.model, notes: generated ? [note] : [] }),
      'POST /api/visits/v1/assistant/generate': () => {
        generated = true;
        return jsonResponse(note);
      },
      'PUT /api/visits/v1/assistant/n1/approve': { ...note, status: 'Approved', editedByDoctor: true, approvedBy: 'Dr. Layla Ahmed', approvedAt: '2026-12-04T07:01:00Z' },
    });
    renderApp('/doctor/visits/v1/history', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    const dialog = await screen.findByRole('dialog', { name: 'AI clinical assistant' });
    expect(within(dialog).getByText(/AI draft · needs your approval/)).toBeInTheDocument();
    expect(within(dialog).getByText(/removed before anything reaches the model/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Generate' }));

    const summary = await within(dialog).findByLabelText('Patient summary');
    expect(summary).toHaveValue(note.summary);
    expect(within(dialog).getByText(/may not prescribe/)).toBeInTheDocument();
    expect(within(dialog).getByText('How long have you had the pain?')).toBeInTheDocument();
    await userEvent.clear(summary);
    await userEvent.type(summary, 'Edited by doctor.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove: Pain duration' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & save' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/approve'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/approve'))!.body).toMatchObject({ summary: 'Edited by doctor.', missingInformation: [] });
  });

  it('scribe: sends the conversation once, shows patient-reported items separately and saves only what the doctor approves', async () => {
    let generated = false;
    const scribed = { ...note, fromConversation: true, patientReported: ['Pain with cold drinks', 'Worried about losing the tooth'], leftOut: ['Pain for three weeks', 'Took amoxicillin'], safetyWarnings: ['Conflict: the patient said they have no allergies, but the record lists Penicillin. Confirm with the patient; nothing in the record was changed.'] };
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail(),
      'GET /api/visits/v1/assistant': () => jsonResponse({ available: true, model: note.model, notes: generated ? [scribed] : [] }),
      'POST /api/visits/v1/assistant/generate': () => {
        generated = true;
        return jsonResponse(scribed);
      },
      'PUT /api/visits/v1/assistant/n1/approve': { ...scribed, status: 'Approved', editedByDoctor: true, approvedBy: 'Dr. Layla Ahmed', approvedAt: '2026-12-04T07:01:00Z' },
    });
    renderApp('/doctor/visits/v1/history', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    const dialog = await screen.findByRole('dialog', { name: 'AI clinical assistant' });
    await userEvent.type(await within(dialog).findByLabelText(/Conversation \(optional\)/),'Patient: it hurts with cold drinks');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Generate' }));

    const reported = await within(dialog).findByRole('region', { name: 'Patient-reported (from the conversation)' });
    expect(within(reported).getByDisplayValue('Pain with cold drinks')).toBeInTheDocument();
    expect(within(dialog).getByText(/conflicts|record lists Penicillin/)).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/generate'))!.body).toEqual({ transcript: 'Patient: it hurts with cold drinks' });
    // The conversation stays on screen for comparison.
    expect(within(within(dialog).getByRole('region', { name: 'Conversation for comparison' })).getByText('Patient: it hurts with cold drinks')).toBeInTheDocument();
    await userEvent.click(within(reported).getByRole('button', { name: 'Remove: Worried about losing the tooth' }));
    // Correct an entry in place; put back one statement the checks left out.
    const first = within(reported).getByLabelText('Item 1');
    await userEvent.clear(first);
    await userEvent.type(first, 'Pain with cold water');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Patient said this: Pain for three weeks' }));
    expect(within(dialog).queryByRole('button', { name: 'Patient said this: Pain for three weeks' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & save' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/approve'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/approve'))!.body).toMatchObject({ patientReported: ['Pain with cold water', 'Pain for three weeks'] });
    expect(JSON.stringify(calls.find((c) => c.url.endsWith('/approve'))!.body)).not.toContain('it hurts with cold drinks');
  });

  it('scribe: after a reload the conversation is gone and can be pasted again to compare', async () => {
    mockApi({
      'GET /api/visits/v1': visitDetail(),
      'GET /api/visits/v1/assistant': () => jsonResponse({ available: true, model: note.model, notes: [{ ...note, fromConversation: true, patientReported: ['Pain'] }] }),
    });
    renderApp('/doctor/visits/v1/history', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    const dialog = await screen.findByRole('dialog', { name: 'AI clinical assistant' });
    expect(await within(dialog).findByLabelText(/Conversation \(not saved\)/)).toHaveValue('');
    expect(within(dialog).queryByRole('region', { name: 'Left out of the draft' })).not.toBeInTheDocument();
  });

  it('scribe: a running generation can be cancelled and nothing is saved', async () => {
    const { fetchMock, calls } = mockApi({
      'GET /api/visits/v1': visitDetail(),
      'GET /api/visits/v1/assistant': () => jsonResponse({ available: true, model: note.model, notes: [] }),
    });
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input: string, init: RequestInit = {}) =>
      String(input).includes('/assistant/generate')
        ? new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
        : original(input, init),
    );
    renderApp('/doctor/visits/v1/history', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    const dialog = await screen.findByRole('dialog', { name: 'AI clinical assistant' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Generate' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText(/Generation cancelled/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Generate' })).toBeEnabled();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/assistant/generate'))).toBe(true);
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]); // no approve or discard
  });

  it('says so plainly when the local model is not installed (nothing simulated)', async () => {
    mockApi({ 'GET /api/visits/v1': visitDetail() });
    renderApp('/doctor/visits/v1/history', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    const dialog = await screen.findByRole('dialog', { name: 'AI clinical assistant' });
    expect(await within(dialog).findByText('AI assistant not available')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument();
  });
});

describe('primary dentition chart', () => {
  it('shows the 20 primary FDI teeth with keyboard navigation', async () => {
    function Harness() {
      const [sel, setSel] = useState(84);
      return <ToothChart selected={sel} onSelect={setSel} state={new Map()} dentition="primary" />;
    }
    render(<Harness />);
    const grid = screen.getByRole('grid', { name: /primary \(child\) dental chart/i });
    const teeth = within(grid).getAllByRole('button');
    expect(teeth).toHaveLength(20);
    expect(teeth.map((t) => Number(t.textContent))).toEqual([55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 85, 84, 83, 82, 81, 71, 72, 73, 74, 75]);
    screen.getByRole('button', { name: /^tooth 84 · lower right primary molar/i }).focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('button', { name: /^tooth 54/i })).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('button', { name: /^tooth 65 · upper left primary molar/i })).toHaveFocus();
  });
});
