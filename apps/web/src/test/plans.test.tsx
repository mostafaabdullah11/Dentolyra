import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftPayload, PlanOption, TreatmentPlan } from '../data/endpoints';
import { fillConsent } from '../data/endpoints';
import { emptyDraftPayload, mockApi, visitDetail } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

const SIGNATURE = 'data:image/png;base64,iVBORw0KGgoSIGNED';

beforeEach(() => {
  // jsdom has no canvas: a minimal 2D context so the signature pad can be exercised.
  const ctx = { scale: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), clearRect: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(SIGNATURE);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const option = (over: Partial<PlanOption> = {}): PlanOption => ({
  id: 'o1',
  title: 'Save the tooth',
  recommended: true,
  benefits: 'Keeps the natural tooth.',
  considerations: 'Several visits.',
  items: [
    { id: 'i1', phase: 2, priority: 'High', procedure: 'Root canal evaluation', tooth: 36, estimatedVisits: 2, note: null, progress: { state: 'open', visitId: null, date: null, doctor: null } },
    { id: 'i2', phase: 3, priority: 'Routine', procedure: 'Crown planning', tooth: 36, estimatedVisits: 2, note: 'After RCT', progress: { state: 'open', visitId: null, date: null, doctor: null } },
  ],
  summary: { items: 2, visits: 4, teeth: [36], phases: [2, 3], invasive: [] },
  alerts: [],
  ...over,
});

const plan = (over: Partial<TreatmentPlan> = {}): TreatmentPlan => ({
  id: 'pl1',
  patientId: 'p1',
  patient: { id: 'p1', fullName: 'Maya Hassan', code: 'P-1001' },
  title: 'Lower left molar',
  notes: 'Two ways to treat the cracked molar.',
  status: 'Presented',
  version: 5,
  createdBy: 'Dr. Layla Ahmed',
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-01T09:00:00Z',
  updatedBy: 'Dr. Layla Ahmed',
  presentedAt: '2026-12-01T09:00:00Z',
  decidedAt: null,
  acceptedOptionId: null,
  revisesPlanId: null,
  revisedBy: null,
  canEdit: true,
  options: [
    option(),
    option({
      id: 'o2',
      title: 'Remove the tooth',
      recommended: false,
      items: [{ id: 'i3', phase: 1, priority: 'Urgent', procedure: 'Simple extraction', tooth: 36, estimatedVisits: 1, note: null, progress: { state: 'open', visitId: null, date: null, doctor: null } }],
      summary: { items: 1, visits: 1, teeth: [36], phases: [1], invasive: ['Simple extraction'] },
      alerts: [{ code: 'bleeding_invasive', level: 'high', title: 'Bleeding risk with invasive treatment', detail: 'Warfarin recorded.', sources: ['Warfarin'], requiresAcknowledgement: true }],
    }),
  ],
  progress: null,
  consent: null,
  consentTemplates: { accept: 'I, {signer} ({relationship}), accept "{option}" for {patient}, explained by {doctor}.', decline: 'I, {signer} ({relationship}), decline treatment for {patient}.', doctor: 'Dr. Layla Ahmed' },
  ...over,
});

describe('Phase 2e — consent wording', () => {
  it('fills the template exactly as the server does', () => {
    expect(fillConsent('I, {signer} ({relationship}) — "{option}" for {patient} by {doctor}', 'Omar Hassan', 'Parent', 'Maya Hassan', 'Dr. Layla Ahmed', 'Save the tooth')).toBe(
      'I, Omar Hassan (parent) — "Save the tooth" for Maya Hassan by Dr. Layla Ahmed',
    );
  });
});

describe('Phase 2e — treatment plans in the record', () => {
  it('lists plans with status and progress, and creates a new plan', async () => {
    const { calls } = mockApi({
      'GET /api/doctor/patients/p1/record': {
        patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null },
        history: { allergyStatus: 'Known', allergies: ['Penicillin'], conditions: [], medications: [], notes: null, recordedAt: null, recordedBy: null },
        historyVersions: 1, alerts: [], visits: [], appointments: [], identityCorrections: [],
      },
      'GET /api/doctor/patients/p1/plans': [
        { id: 'pl1', title: 'Lower left molar', status: 'Accepted', updatedAt: '2026-12-01T09:00:00Z', createdBy: 'Dr. Layla Ahmed', presentedAt: null, decidedAt: null, options: 2, acceptedOption: 'Save the tooth', progress: { done: 1, total: 2 } },
      ],
      'POST /api/doctor/patients/p1/plans': plan({ id: 'pl2', title: 'Upper incisors', status: 'Draft', options: [option({ id: 'n1', title: 'Option A', items: [], summary: { items: 0, visits: 0, teeth: [], phases: [], invasive: [] } })] }),
      'GET /api/doctor/plans/pl2': plan({ id: 'pl2', title: 'Upper incisors', status: 'Draft', options: [option({ id: 'n1', title: 'Option A', items: [], summary: { items: 0, visits: 0, teeth: [], phases: [], invasive: [] } })] }),
    });
    renderApp('/doctor/patients/p1', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Treatment plans' }));
    const list = await screen.findByRole('list', { name: 'Treatment plans' });
    expect(within(list).getByText('Accepted: Save the tooth · Dr. Layla Ahmed')).toBeInTheDocument();
    expect(within(list).getByText('1 of 2 items done')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('New treatment plan'), 'Upper incisors');
    await userEvent.click(screen.getByRole('button', { name: 'Create plan' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Upper incisors' })).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/doctor/patients/p1/plans')!.body).toEqual({ title: 'Upper incisors' });
  });
});

describe('Phase 2e — editing, comparing and deciding', () => {
  it('edits a draft with an alternative and presents it', async () => {
    const draft = plan({ status: 'Draft', presentedAt: null, options: [option({ items: [] , summary: { items: 0, visits: 0, teeth: [], phases: [], invasive: [] } })] });
    const { calls } = mockApi({
      'GET /api/doctor/plans/pl1': draft,
      'PUT /api/doctor/plans/pl1': (_u: URL, init: RequestInit & { body?: string }) => {
        const b = JSON.parse(init.body!);
        return jsonResponse(plan({ status: 'Draft', version: 6, title: b.title, options: b.options.map((o: PlanOption, i: number) => option({ ...o, id: `o${i + 1}`, items: o.items.map((it, j) => ({ ...it, id: `x${i}${j}`, progress: { state: 'open', visitId: null, date: null, doctor: null } })) })) }));
      },
      'POST /api/doctor/plans/pl1/present': plan({ version: 7 }),
    });
    renderApp('/doctor/plans/pl1', fakeSession('Doctor'));
    const first = await screen.findByRole('region', { name: 'Option 1' });
    await userEvent.click(within(first).getByRole('button', { name: 'Add item' }));
    const item = within(first).getByRole('group', { name: 'Save the tooth item 1' });
    await userEvent.selectOptions(within(item).getByLabelText('Procedure'), 'Root canal evaluation');
    await userEvent.selectOptions(within(item).getByLabelText('Tooth'), '36');
    await userEvent.selectOptions(within(item).getByLabelText('Phase'), '2');
    await userEvent.selectOptions(within(item).getByLabelText('Priority'), 'High');

    await userEvent.click(screen.getByRole('button', { name: 'Add an alternative' }));
    const second = screen.getByRole('region', { name: 'Option 2' });
    expect(within(second).getByLabelText('Option title')).toHaveValue('Option B');
    await userEvent.clear(within(second).getByLabelText('Option title'));
    await userEvent.type(within(second).getByLabelText('Option title'), 'Remove the tooth');
    await userEvent.click(within(second).getByRole('button', { name: 'Add item' }));
    await userEvent.selectOptions(within(within(second).getByRole('group', { name: 'Remove the tooth item 1' })).getByLabelText('Procedure'), 'Simple extraction');

    await userEvent.click(screen.getByRole('button', { name: 'Present to patient' }));
    expect(await screen.findByText('Plan presented. Record the patient’s decision when they have chosen.')).toBeInTheDocument();
    const put = calls.find((c) => c.method === 'PUT' && c.url === '/api/doctor/plans/pl1')!.body as { version: number; options: { title: string; items: unknown[] }[] };
    expect(put.version).toBe(5);
    expect(put.options.map((o) => o.title)).toEqual(['Save the tooth', 'Remove the tooth']);
    expect(put.options[0]!.items).toEqual([{ phase: 2, priority: 'High', procedure: 'Root canal evaluation', tooth: 36, estimatedVisits: 1, note: null }]);
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/doctor/plans/pl1/present')!.body).toEqual({ version: 6 });
  });

  it('compares options side by side and records a signed consent only when everything is confirmed', async () => {
    const { calls } = mockApi({
      'GET /api/doctor/plans/pl1': plan(),
      'POST /api/doctor/plans/pl1/decision': plan({
        status: 'Accepted',
        acceptedOptionId: 'o1',
        version: 6,
        progress: { done: 0, total: 2 },
        consent: { decision: 'Accepted', optionId: 'o1', signerName: 'Omar Hassan', signerRelationship: 'Parent', discussedRisks: true, discussedAlternatives: true, questionsAnswered: true, consentText: 'I, Omar Hassan (parent), accept "Save the tooth".', signature: SIGNATURE, recordedAt: '2026-12-01T10:00:00Z', recordedBy: 'Dr. Layla Ahmed', contentHash: 'a'.repeat(64), integrity: 'verified' },
      }),
    });
    renderApp('/doctor/plans/pl1', fakeSession('Doctor'));
    const remove = await screen.findByRole('region', { name: 'Option: Remove the tooth' });
    expect(within(remove).getByText(/Includes invasive or surgical care: Simple extraction/)).toBeInTheDocument();
    expect(within(remove).getByText('Bleeding risk with invasive treatment')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Option: Save the tooth' })).getByText('Recommended')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Record patient decision' }));
    const dialog = await screen.findByRole('dialog', { name: 'Patient decision' });
    const record = within(dialog).getByRole('button', { name: 'Record consent' });
    expect(record).toBeDisabled();
    await userEvent.clear(within(dialog).getByLabelText('Name of the person signing'));
    await userEvent.type(within(dialog).getByLabelText('Name of the person signing'), 'Omar Hassan');
    await userEvent.selectOptions(within(dialog).getByLabelText('Signing as'), 'Parent');
    expect(within(dialog).getByLabelText('Consent statement')).toHaveTextContent('I, Omar Hassan (parent), accept "Save the tooth" for Maya Hassan, explained by Dr. Layla Ahmed.');
    await userEvent.click(within(dialog).getByLabelText('Benefits and risks of the proposed treatment'));
    await userEvent.click(within(dialog).getByLabelText('Alternatives, including no treatment'));
    await userEvent.click(within(dialog).getByLabelText('The patient’s questions were answered'));
    expect(record).toBeDisabled(); // not signed yet

    const pad = within(dialog).getByRole('img', { name: /Signature: sign here/ });
    fireEvent.pointerDown(pad, { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 90, clientY: 40, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 160, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(pad, { clientX: 160, clientY: 20, pointerId: 1 });
    expect(within(dialog).getByRole('img', { name: 'Signature: signed' })).toBeInTheDocument();
    await userEvent.click(record);

    expect(await screen.findByText('Consent recorded. The accepted items now appear in this patient’s visits.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/doctor/plans/pl1/decision')!.body).toEqual({
      version: 5,
      decision: 'Accepted',
      optionId: 'o1',
      signerName: 'Omar Hassan',
      signerRelationship: 'Parent',
      discussedRisks: true,
      discussedAlternatives: true,
      questionsAnswered: true,
      signature: SIGNATURE,
    });
    expect(screen.getByText('Record unchanged since signing')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Signature of Omar Hassan' })).toBeInTheDocument();
    expect(screen.getByText('0 of 2 items done')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revise plan' })).toBeInTheDocument();
  });

  it('a too-short scribble is not a signature', async () => {
    mockApi({ 'GET /api/doctor/plans/pl1': plan() });
    renderApp('/doctor/plans/pl1', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Record patient decision' }));
    const pad = within(await screen.findByRole('dialog')).getByRole('img', { name: /Signature: sign here/ });
    fireEvent.pointerDown(pad, { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 14, clientY: 12, pointerId: 1 });
    fireEvent.pointerUp(pad, { clientX: 14, clientY: 12, pointerId: 1 });
    expect(screen.getByRole('img', { name: /Signature: sign here/ })).toBeInTheDocument();
  });
});

describe('Phase 2e — accepted items in the visit and the portal', () => {
  it('ticking an accepted plan item adds it as done in this visit, linked to the plan', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail({
        draft: { ...emptyDraftPayload(), tooth: '36' },
        openPlanItems: [{ id: 'i1', planId: 'pl1', planTitle: 'Lower left molar', procedure: 'Root canal evaluation', tooth: 36, phase: 2, priority: 'High' }],
      }),
      'PUT /api/visits/v1/draft': { version: 8, updatedAt: '2026-12-02T09:00:00Z', alerts: [] },
    });
    renderApp('/doctor/visits/v1/treatment', fakeSession('Doctor'));
    const section = await screen.findByRole('region', { name: 'Accepted treatment plan' });
    expect(within(section).getByRole('link', { name: 'Lower left molar' })).toHaveAttribute('href', '/doctor/plans/pl1');
    await userEvent.click(within(section).getByRole('checkbox', { name: /Root canal evaluation/ }));
    expect(screen.getByText(/from the accepted treatment plan/)).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft')).toBe(true), { timeout: 4000 });
    const saved = (calls.filter((c) => c.method === 'PUT').at(-1)!.body as { draft: DraftPayload }).draft;
    expect(saved.plan).toEqual([{ procedure: 'Root canal evaluation', tooth: 36, status: 'Completed', shared: false, planItemId: 'i1' }]);
  });

  it('the patient sees their accepted plan and its progress', async () => {
    mockApi({
      'GET /api/portal/care': {
        steps: [],
        referrals: [],
        plans: [
          {
            id: 'pl1', title: 'Lower left molar', notes: 'Saving the tooth.', status: 'Accepted', presentedOn: '2026-12-01', decidedOn: '2026-12-01', acceptedOptionId: 'o1',
            options: [{ id: 'o1', title: 'Save the tooth', recommended: true, benefits: null, considerations: null, items: [
              { id: 'i1', phase: 'Disease control', procedure: 'Root canal evaluation', tooth: 36, estimatedVisits: 2, done: true, completedOn: '2026-12-02' },
              { id: 'i2', phase: 'Definitive treatment', procedure: 'Crown planning', tooth: 36, estimatedVisits: 2, done: false, completedOn: null },
            ] }],
          },
        ],
      },
    });
    renderApp('/patient/care-plan', fakeSession('Patient'));
    const card = await screen.findByRole('group', { name: 'Treatment plan: Lower left molar' });
    expect(within(card).getByText('1 of 2 items done')).toBeInTheDocument();
    expect(within(card).getByText('Coming up')).toBeInTheDocument();
    expect(within(card).getByText(/^Done/)).toBeInTheDocument();
    expect(screen.getByText('In progress')).toBeInTheDocument();
  });

  it('a plan with nothing left to do is completed, not still in progress', async () => {
    mockApi({
      'GET /api/portal/care': {
        steps: [],
        referrals: [],
        plans: [
          {
            id: 'pl1', title: 'Lower left molar', notes: null, status: 'Accepted', presentedOn: '2026-12-01', decidedOn: '2026-12-01', acceptedOptionId: 'o1',
            options: [{ id: 'o1', title: 'Save the tooth', recommended: true, benefits: null, considerations: null, items: [
              { id: 'i1', phase: 'Disease control', procedure: 'Root canal evaluation', tooth: 36, estimatedVisits: 2, done: true, completedOn: '2026-12-02' },
            ] }],
          },
        ],
      },
    });
    renderApp('/patient/care-plan', fakeSession('Patient'));
    expect(await screen.findByText('1 of 1 items done')).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
    expect(screen.queryByText('In progress')).not.toBeInTheDocument();
  });
});

describe('Review fixes — withdrawal of consent', () => {
  const consent = { decision: 'Accepted' as const, optionId: 'o1', signerName: 'Omar Hassan', signerRelationship: 'Parent', discussedRisks: true, discussedAlternatives: true, questionsAnswered: true, consentText: 'I accept.', signature: SIGNATURE, recordedAt: '2026-12-01T10:00:00Z', recordedBy: 'Dr. Layla Ahmed', contentHash: 'a'.repeat(64), integrity: 'verified' as const };
  const accepted = () => plan({ status: 'Accepted', acceptedOptionId: 'o1', version: 6, progress: { done: 1, total: 2 }, consent });

  it('records a withdrawal by phone without a signature and shows the permanent record', async () => {
    const { calls } = mockApi({
      'GET /api/doctor/plans/pl1': accepted(),
      'POST /api/doctor/plans/pl1/withdraw-consent': plan({
        status: 'ConsentWithdrawn', acceptedOptionId: 'o1', version: 7, progress: { done: 1, total: 2 }, consent,
        withdrawal: { signerName: 'Omar Hassan', signerRelationship: 'Parent', method: 'By phone', reason: 'Family moving abroad.', signature: null, itemsDone: 1, itemsNotDone: 1, recordedAt: '2026-12-05T10:00:00Z', recordedBy: 'Dr. Layla Ahmed', contentHash: 'b'.repeat(64), integrity: 'verified' },
      }),
    });
    renderApp('/doctor/plans/pl1', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Record consent withdrawal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdrawal of consent' });
    expect(within(dialog).getByText(/1 of 2 items are done\. The remaining item will stop appearing in visits/)).toBeInTheDocument();
    // The signer defaults to whoever gave consent.
    expect(within(dialog).getByLabelText('Name of the person withdrawing')).toHaveValue('Omar Hassan');
    expect(within(dialog).getByLabelText('Withdrawing as')).toHaveValue('Parent');
    const record = within(dialog).getByRole('button', { name: 'Record withdrawal' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'By phone' }));
    expect(within(dialog).queryByRole('img', { name: /Signature/ })).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/Reason given/), 'Family moving abroad.');
    expect(record).toBeDisabled(); // consequences not yet explained
    await userEvent.click(within(dialog).getByLabelText('The consequences of stopping or delaying treatment were explained'));
    await userEvent.click(record);

    expect(await screen.findByText('Consent withdrawal recorded. The remaining items no longer appear in visits.')).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/api/doctor/plans/pl1/withdraw-consent')!.body).toEqual({
      version: 6, signerName: 'Omar Hassan', signerRelationship: 'Parent', method: 'By phone', reason: 'Family moving abroad.', consequencesExplained: true, signature: null,
    });
    expect(screen.getAllByText('Consent withdrawn').length).toBeGreaterThan(0);
    expect(screen.getByText('Family moving abroad.')).toBeInTheDocument();
    expect(screen.getByText('Record unchanged since it was made')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record consent withdrawal' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revise plan' })).toBeInTheDocument();
  });

  it('in person, the withdrawal needs a signature', async () => {
    mockApi({ 'GET /api/doctor/plans/pl1': accepted() });
    renderApp('/doctor/plans/pl1', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Record consent withdrawal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdrawal of consent' });
    await userEvent.type(within(dialog).getByLabelText(/Reason given/), 'Prefers to wait.');
    await userEvent.click(within(dialog).getByLabelText('The consequences of stopping or delaying treatment were explained'));
    const record = within(dialog).getByRole('button', { name: 'Record withdrawal' });
    expect(record).toBeDisabled();
    const pad = within(dialog).getByRole('img', { name: /Signature: sign here/ });
    fireEvent.pointerDown(pad, { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 90, clientY: 40, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 160, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(pad, { clientX: 160, clientY: 20, pointerId: 1 });
    expect(record).toBeEnabled();
  });

  it('the patient sees that the plan was stopped at their request', async () => {
    mockApi({
      'GET /api/portal/care': {
        steps: [], referrals: [],
        plans: [{
          id: 'pl1', title: 'Lower left molar', notes: null, status: 'ConsentWithdrawn', presentedOn: '2026-12-01', decidedOn: '2026-12-01', acceptedOptionId: 'o1',
          options: [{ id: 'o1', title: 'Save the tooth', recommended: true, benefits: null, considerations: null, items: [
            { id: 'i1', phase: 'Disease control', procedure: 'Root canal evaluation', tooth: 36, estimatedVisits: 2, done: true, completedOn: '2026-12-02' },
            { id: 'i2', phase: 'Definitive treatment', procedure: 'Crown planning', tooth: 36, estimatedVisits: 2, done: false, completedOn: null },
          ] }],
        }],
      },
    });
    renderApp('/patient/care-plan', fakeSession('Patient'));
    const card = await screen.findByRole('group', { name: 'Treatment plan: Lower left molar' });
    expect(screen.getByText('Stopped at your request')).toBeInTheDocument();
    expect(within(card).getByText('Not carried out')).toBeInTheDocument();
    expect(within(card).queryByText('Coming up')).not.toBeInTheDocument();
  });
});

describe('Review fixes — the plan editor guards unsaved changes', () => {
  it('asks before leaving a draft plan with unsaved edits', async () => {
    mockApi({
      'GET /api/doctor/plans/pl1': plan({ status: 'Draft', presentedAt: null }),
      'GET /api/doctor/patients/p1/record': {
        patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null },
        history: { allergyStatus: 'Known', allergies: [], conditions: [], medications: [], notes: null, recordedAt: null, recordedBy: null },
        historyVersions: 1, alerts: [], visits: [], appointments: [], identityCorrections: [],
      },
    });
    renderApp('/doctor/plans/pl1', fakeSession('Doctor'));
    const title = await screen.findByLabelText('Plan title');
    await userEvent.type(title, ' (revised)');
    await userEvent.click(screen.getByRole('link', { name: /Maya Hassan/ }));
    const ask = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Plan title')).toHaveValue('Lower left molar (revised)');
    await userEvent.click(screen.getByRole('link', { name: /Maya Hassan/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen.queryByLabelText('Plan title')).not.toBeInTheDocument());
  });
});
