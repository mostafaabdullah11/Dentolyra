import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DraftPayload, TemplateContent, VisitTemplate } from '../data/endpoints';
import { applyTemplate, templateFromDraft, templateSummary } from '../features/templates/applyTemplate';
import { emptyDraftPayload, mockApi, visitDetail } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const content = (over: Partial<TemplateContent> = {}): TemplateContent => ({
  complaints: [],
  findings: [],
  category: null,
  severity: null,
  notes: null,
  plan: [],
  prescriptions: [],
  referrals: [],
  softTissuesNormal: false,
  oralHygiene: null,
  ...over,
});

const template = (over: Partial<VisitTemplate> = {}): VisitTemplate => ({
  id: 't1',
  name: 'Simple extraction with aftercare',
  description: 'Uncomplicated extraction',
  scope: 'clinic',
  owner: null,
  canEdit: false,
  active: true,
  usageCount: 4,
  lastUsedAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-11-20T10:00:00Z',
  updatedBy: 'Dr. Layla Ahmed',
  version: 3,
  content: content({
    complaints: ['Tooth pain'],
    category: 'Non-restorable tooth',
    severity: 'Moderate',
    plan: [{ procedure: 'Simple extraction', onVisitTooth: true, status: 'Completed' }],
    prescriptions: [{ medication: 'Paracetamol', instructions: '500 mg every 6 hours if needed, max 4 doses a day' }],
    softTissuesNormal: true,
  }),
  ...over,
});

const draft = (over: Partial<DraftPayload> = {}): DraftPayload => ({ ...emptyDraftPayload(), ...over });

describe('Phase 2d — template merge rules (never overwrite the doctor)', () => {
  it('fills empty fields, unions lists case-insensitively and keeps the doctor’s own choices', () => {
    const d = draft({ complaints: ['tooth pain'], severity: 'Severe', tooth: '46', notes: 'Patient anxious.' });
    const r = applyTemplate(d, content({ complaints: ['Tooth pain', 'Swelling'], category: 'Pulpitis', severity: 'Mild', notes: 'Consent discussed.' }));
    expect(r.draft.complaints).toEqual(['tooth pain', 'Swelling']);
    expect(r.draft.category).toBe('Pulpitis');
    expect(r.draft.severity).toBe('Severe');
    expect(r.kept).toContain('Severity: your choice “Severe” is kept (template: Mild)');
    expect(r.draft.notes).toBe('Patient anxious.\n\nConsent discussed.');
    expect(r.added).toContain('Clinical notes (appended to yours)');
    // Applying twice changes nothing more.
    const again = applyTemplate(r.draft, content({ complaints: ['Tooth pain', 'Swelling'], category: 'Pulpitis', notes: 'Consent discussed.' }));
    expect(again.added).toEqual([]);
  });

  it('puts “visit tooth” steps on the selected tooth, or asks the doctor to choose one', () => {
    const t = content({ plan: [{ procedure: 'Simple extraction', onVisitTooth: true, status: 'Completed' }, { procedure: 'Cleaning / scaling', onVisitTooth: false, status: 'Planned' }] });
    const withTooth = applyTemplate(draft({ tooth: '36' }), t);
    expect(withTooth.draft.plan).toEqual([
      { procedure: 'Simple extraction', tooth: '36', status: 'Completed', shared: false },
      { procedure: 'Cleaning / scaling', tooth: '', status: 'Planned', shared: false },
    ]);
    expect(withTooth.todo).toEqual([]);
    const noTooth = applyTemplate(draft(), t);
    expect(noTooth.todo).toEqual(['Choose the tooth for “Simple extraction” (no tooth is selected in Diagnosis yet).']);
  });

  it('never duplicates a medicine and always reminds the doctor to check allergies; soft tissues fill only unexamined sites', () => {
    const d = draft({
      prescriptions: [{ medication: 'paracetamol', instructions: 'Mine', shared: true }],
      examination: { ...emptyDraftPayload().examination, softTissue: [{ site: 'Tongue', status: 'Abnormal', note: 'Ulcer' }] },
    });
    const r = applyTemplate(d, content({ prescriptions: [{ medication: 'Paracetamol', instructions: 'Template' }, { medication: 'Ibuprofen', instructions: '400 mg' }], softTissuesNormal: true }));
    expect(r.draft.prescriptions.map((p) => [p.medication, p.instructions])).toEqual([
      ['paracetamol', 'Mine'],
      ['Ibuprofen', '400 mg'],
    ]);
    expect(r.todo).toContain('Check each prescribed medicine against this patient’s allergies and medicines before signing.');
    expect(r.draft.examination.softTissue.find((s) => s.site === 'Tongue')).toEqual({ site: 'Tongue', status: 'Abnormal', note: 'Ulcer' });
    expect(r.draft.examination.softTissue).toHaveLength(7);
    expect(r.added).toContain('Soft tissues: 6 sites marked normal');
  });

  it('a template made from a visit stores no tooth and only the chosen sections', () => {
    const d = draft({ complaints: ['Tooth pain'], tooth: '36', notes: 'x', plan: [{ procedure: 'Composite restoration', tooth: '36', status: 'Completed', shared: true }, { procedure: 'Cleaning / scaling', tooth: '', status: 'Planned', shared: false }] });
    const t = templateFromDraft(d, ['plan']);
    expect(t.complaints).toEqual([]);
    expect(t.notes).toBeNull();
    expect(t.plan).toEqual([
      { procedure: 'Composite restoration', onVisitTooth: true, status: 'Completed' },
      { procedure: 'Cleaning / scaling', onVisitTooth: false, status: 'Planned' },
    ]);
    expect(JSON.stringify(t)).not.toContain('36');
    expect(templateSummary(t)).toBe('2 treatment steps');
  });
});

describe('Phase 2d — templates in the visit', () => {
  it('previews exactly what a template adds, applies it into the autosaved draft and records the use', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail({ draft: draft({ tooth: '48' }) }),
      'GET /api/templates': [template(), template({ id: 't2', name: 'Routine check-up', description: 'Six-monthly review', scope: 'personal', usageCount: 0, content: content({ softTissuesNormal: true, oralHygiene: 'Good' }) })],
      'PUT /api/visits/v1/draft': { version: 8, updatedAt: '2026-12-02T09:00:00Z', alerts: [] },
      'POST /api/visits/v1/templates/t1/applied': new Response(null, { status: 204 }),
    });
    renderApp('/doctor/visits/v1/diagnosis', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Templates' }));
    const dialog = await screen.findByRole('dialog', { name: 'Visit templates' });
    const list = await within(dialog).findByRole('list', { name: 'Templates' });
    expect(within(list).getAllByRole('button')).toHaveLength(2);

    await userEvent.type(within(dialog).getByLabelText('Search templates'), 'extraction');
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    await userEvent.click(within(list).getByRole('button', { name: /Simple extraction with aftercare/ }));
    const preview = within(dialog).getByRole('region', { name: 'Template preview' });
    expect(within(preview).getByText('Treatment: 1 step')).toBeInTheDocument();
    expect(within(preview).getByText('Prescription: Paracetamol')).toBeInTheDocument();
    expect(within(preview).getByText(/Check each prescribed medicine/)).toBeInTheDocument();

    await userEvent.click(within(preview).getByRole('button', { name: 'Apply template' }));
    expect(await screen.findByText('“Simple extraction with aftercare” applied — review every entry before signing')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Visit templates' })).not.toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/visits/v1/templates/t1/applied')).toBe(true));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft')).toBe(true), { timeout: 4000 });
    const saved = (calls.filter((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft').at(-1)!.body as { draft: DraftPayload }).draft;
    expect(saved.plan).toEqual([{ procedure: 'Simple extraction', tooth: 48, status: 'Completed', shared: false }]);
    expect(saved.category).toBe('Non-restorable tooth');
    expect(saved.examination.softTissue).toHaveLength(7);
  });

  it('saves the open visit as a personal template (a non-lead doctor cannot share it clinic-wide)', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail({ draft: draft({ complaints: ['Sensitivity'], tooth: '21', plan: [{ procedure: 'Composite restoration', tooth: '21', status: 'Completed', shared: false }] }) }),
      'GET /api/templates': [],
      'POST /api/templates': (_url: URL, init: RequestInit & { body?: string }) => new Response(JSON.stringify({ ...template(), ...JSON.parse(init.body!) }), { status: 201 }),
    });
    renderApp('/doctor/visits/v1/diagnosis', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Templates' }));
    const dialog = await screen.findByRole('dialog', { name: 'Visit templates' });
    expect(await within(dialog).findByText('No templates yet')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save this visit as a template' }));
    expect(within(dialog).queryByRole('group', { name: 'Who can use it' })).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save template' }));
    expect(within(dialog).getByText('Give the template a name of 3–60 characters.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Template name'), 'Class V composite');
    await userEvent.click(within(dialog).getByLabelText('Clinical notes'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save template' }));
    expect(await screen.findByText('Template “Class V composite” saved')).toBeInTheDocument();
    const body = calls.find((c) => c.method === 'POST' && c.url === '/api/templates')!.body as { name: string; scope: string; content: TemplateContent };
    expect(body.name).toBe('Class V composite');
    expect(body.scope).toBe('personal');
    expect(body.content.complaints).toEqual(['Sensitivity']);
    expect(body.content.plan).toEqual([{ procedure: 'Composite restoration', onVisitTooth: true, status: 'Completed' }]);
  });

  it('a signed visit offers no templates', async () => {
    mockApi({ 'GET /api/visits/v1': visitDetail({ status: 'Signed', signedAt: '2026-12-02T08:00:00Z', signedBy: 'Dr. Layla Ahmed' }) });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    expect(await screen.findByText('Signed · locked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Templates' })).not.toBeInTheDocument();
  });
});

describe('Phase 2d — template management page', () => {
  it('lists templates, archives the doctor’s own and leaves clinic templates to the lead', async () => {
    const mine = template({ id: 't9', name: 'My RCT review', scope: 'personal', canEdit: true, usageCount: 0, lastUsedAt: null });
    const { calls } = mockApi({
      'GET /api/templates/manage': [template(), mine, template({ id: 't8', name: 'Old recall', active: false, canEdit: true, scope: 'personal' })],
      'PUT /api/templates/t9': { ...mine, active: false, version: 4 },
    });
    renderApp('/doctor/templates', fakeSession('Doctor'));
    expect(await screen.findByRole('heading', { name: 'Visit templates' })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Visit templates' });
    expect(within(table).getByText('Simple extraction with aftercare')).toBeInTheDocument();
    expect(within(table).getByText('Clinic template · managed by the clinical lead')).toBeInTheDocument();
    expect(within(table).queryByText('Old recall')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archived (1)' })).toBeInTheDocument();

    await userEvent.click(within(table).getByRole('button', { name: 'Archive My RCT review' }));
    expect(await screen.findByText('“My RCT review” archived')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT' && c.url === '/api/templates/t9')!.body).toEqual({ version: 3, name: 'My RCT review', description: 'Uncomplicated extraction', active: false });
  });

  it('builds a new clinic-wide template from the terminology (clinical lead)', async () => {
    const { calls } = mockApi({
      'GET /api/templates/manage': [],
      'POST /api/templates': (_url: URL, init: RequestInit & { body?: string }) => new Response(JSON.stringify({ ...template(), ...JSON.parse(init.body!) }), { status: 201 }),
    });
    renderApp('/doctor/templates', fakeSession('Doctor', true));
    expect(await screen.findByText('No templates yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New template' }));
    const dialog = await screen.findByRole('dialog', { name: 'New visit template' });
    await userEvent.type(within(dialog).getByLabelText('Template name'), 'Scale and polish');
    await userEvent.click(within(within(dialog).getByRole('group', { name: 'Who can use it' })).getByRole('button', { name: 'Whole clinic' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add treatment step' }));
    const step = within(dialog).getByRole('group', { name: 'Treatment step 1' });
    await userEvent.selectOptions(within(step).getByLabelText('Procedure'), 'Cleaning / scaling');
    await userEvent.selectOptions(within(step).getByLabelText('Status'), 'Completed');
    await userEvent.click(within(step).getByLabelText('On the visit tooth'));
    await userEvent.selectOptions(within(dialog).getByLabelText('Oral hygiene'), 'Fair');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save template' }));
    expect(await screen.findByText('Template “Scale and polish” saved')).toBeInTheDocument();
    const body = calls.find((c) => c.method === 'POST' && c.url === '/api/templates')!.body as { scope: string; content: TemplateContent };
    expect(body.scope).toBe('clinic');
    expect(body.content.plan).toEqual([{ procedure: 'Cleaning / scaling', onVisitTooth: false, status: 'Completed' }]);
    expect(body.content.oralHygiene).toBe('Fair');
  });

  it('shows which part of a template looks patient-specific, and never discards edits without asking', async () => {
    mockApi({
      'GET /api/templates/manage': [],
      'POST /api/templates': () =>
        new Response(JSON.stringify({ title: 'One or more validation errors occurred.', errors: { notes: ['This looks like patient-specific information (a phone or ID number). Templates are reused for other patients: remove it.'] } }), { status: 400, headers: { 'Content-Type': 'application/json' } }),
    });
    renderApp('/doctor/templates', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'New template' }));
    const dialog = await screen.findByRole('dialog', { name: 'New visit template' });
    await userEvent.type(within(dialog).getByLabelText('Template name'), 'Pain review');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save template' }));
    expect(await within(dialog).findByText(/^Notes: This looks like patient-specific information \(a phone or ID number\)/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).getByText('Discard your changes to this template?')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByLabelText('Template name')).toHaveValue('Pain review');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByRole('dialog', { name: 'New visit template' })).not.toBeInTheDocument();
  });
});
