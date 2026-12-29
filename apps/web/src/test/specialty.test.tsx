import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import formsFixture from '../../../../tests/fixtures/specialty-forms.json';
import cases from '../../../../tests/fixtures/specialty-entries.json';
import type { VisitDetail } from '../data/endpoints';
import { actionsFor, effectsOf, pendingEffects } from '../features/specialty/specialtyActions';
import { decayCounts, withToday } from '../features/specialty/SpecialtyFacts';
import { dueNotes } from '../features/specialty/SpecialtyHistory';
import {
  changeRecord,
  cleanValues,
  continueRecord,
  entryLines,
  latestValues,
  missing,
  soonestReview,
  startRecord,
  teethError,
  trends,
  type SpecialtyDef,
  type SpecialtyDraft,
  type SpecialtyEntry,
  type SpecialtyRecord,
  type Values,
} from '../features/specialty/specialtyModel';
import { draftReducer, emptyDraft, finalizeBlockers } from '../features/visit/visitDraft';
import { emptyDraftPayload, mockApi, visitDetail } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

const forms = formsFixture as unknown as SpecialtyDef[];
const form = (id: string) => forms.find((f) => f.id === id)!;

const entry = (over: Partial<SpecialtyDraft> = {}): SpecialtyDraft => ({
  caseId: 'c1', specialty: 'endodontics', kind: 'Root canal treatment', teeth: [36], stage: 'Assessment', status: 'Active', statusReason: '', values: {}, note: '', reviewDays: null, ...over,
});
const signed = (over: Partial<SpecialtyEntry> = {}): SpecialtyEntry => {
  const e = { ...entry(over), ...over };
  return { specialtyLabel: form(e.specialty).label, title: `${e.kind}${e.teeth.length ? ` · ${e.teeth.join(', ')}` : ''}`, openedHere: false, visitId: 'v0', date: '2026-11-04', doctor: 'Dr. Layla Ahmed', draft: false, lines: entryLines(form(e.specialty), e), ...e };
};
const record = (entries: SpecialtyEntry[], over: Partial<SpecialtyRecord> = {}): SpecialtyRecord => {
  const last = entries[entries.length - 1]!;
  return { id: last.caseId, specialty: last.specialty, specialtyLabel: last.specialtyLabel, kind: last.kind, teeth: last.teeth, title: last.title, status: last.status, stage: last.stage, openedOn: entries[0]!.date!, draftOnly: false, reviewDue: null, awaiting: [], entries, ...over };
};

describe('Phase 7 — specialty rules are the same as the server’s', () => {
  it.each(cases.cases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const def = form(c.specialty);
    const e = entry({ specialty: c.specialty, kind: c.kind, teeth: c.teeth, stage: c.stage, status: c.status as SpecialtyDraft['status'], statusReason: c.statusReason, note: c.note, values: c.values as unknown as Values });
    expect(Object.keys(cleanValues(def, c.kind, e.values).errors).sort()).toEqual([...c.errors].sort());
    if (c.errors.length) return;
    expect(entryLines(def, e)).toEqual(c.lines);
    expect(missing(def, e)).toEqual(c.missing);
  });

  it('checks teeth by the kind of treatment', () => {
    expect(teethError(form('endodontics'), 'Root canal treatment', [])).toBe('Choose one tooth.');
    expect(teethError(form('prosthodontics'), 'Bridge', [])).toBe('Choose at least one tooth.');
    expect(teethError(form('prosthodontics'), 'Partial denture', [])).toBeNull();
    expect(teethError(form('oral-surgery'), 'Biopsy', [])).toBeNull();
  });

  it('keeps only answers that still apply when the kind of treatment changes', () => {
    const started = { ...startRecord(form('orthodontics'), 'Fixed braces', [11]), stage: 'Aligning', values: { overjet: 6, wireUpper: '0.014 NiTi' } };
    expect(started.teeth).toEqual([]); // braces are not about single teeth
    const changed = changeRecord(form('orthodontics'), started, 'Clear aligners', []);
    expect(changed.values).toEqual({ overjet: 6 });
    expect(changed.stage).toBe('Assessment');
    expect(changed.caseId).toBe(started.caseId);
  });

  it('continues a record at its last stage without copying old findings', () => {
    const r = record([signed({ values: { pai: 4 }, stage: 'Review', status: 'Completed' })]);
    expect(continueRecord(r)).toMatchObject({ caseId: 'c1', stage: 'Review', status: 'Completed', values: {}, note: '' });
    expect(continueRecord({ ...r, status: 'Stopped' }).status).toBe('Active');
  });

  it('proposes the soonest review and follows measurements over time', () => {
    expect(soonestReview([entry({ reviewDays: 180 }), entry({ reviewDays: 14 }), entry({ reviewDays: 7, status: 'Stopped' })])).toBe('14');
    expect(soonestReview([entry()])).toBe('');
    const visits = [signed({ specialty: 'orthodontics', kind: 'Fixed braces', teeth: [], values: { overjet: 8, overbite: 4 }, date: '2026-03-01' }), signed({ specialty: 'orthodontics', kind: 'Fixed braces', teeth: [], values: { overjet: 5 }, date: '2026-06-01' })];
    expect(trends(form('orthodontics'), visits)).toEqual([{ field: expect.objectContaining({ key: 'overjet' }), points: [{ date: '2026-03-01', value: 8 }, { date: '2026-06-01', value: 5 }] }]);
    expect(latestValues(visits)).toMatchObject({ overjet: { value: 5, date: '2026-06-01' }, overbite: { value: 4, date: '2026-03-01' } });
  });

  it('is part of the visit draft and of what must be complete before signing', () => {
    let draft = draftReducer(emptyDraft(), { type: 'setSpecialty', entry: entry() });
    draft = draftReducer(draft, { type: 'setSpecialty', entry: entry({ note: 'Tender to bite.' }) });
    expect(draft.specialty).toHaveLength(1);
    const messages = finalizeBlockers({ ...draft, historyReviewed: true, complaints: ['Tooth pain'], category: 'Pulpal condition' }, forms);
    expect(messages).toEqual([
      { step: 'specialty', message: 'Root canal treatment · 36: Choose the pulp diagnosis.' },
      { step: 'specialty', message: 'Root canal treatment · 36: Choose the apical diagnosis.' },
    ]);
    // Unsaved changes kept by an older version of the page know nothing about specialty care: they must not delete it.
    const { specialty: _, ...older } = emptyDraft();
    expect(draftReducer(draft, { type: 'load', draft: older }).specialty).toHaveLength(1);
    expect(draftReducer(draft, { type: 'removeSpecialty', caseId: 'c1' }).specialty).toEqual([]);
  });
});

describe('Phase 7 — one click to the chart and the treatment list', () => {
  const run = (e: SpecialtyDraft, label: string, visit: Partial<VisitDetail> = {}) => effectsOf(actionsFor(form(e.specialty), e).find((a) => a.label === label)!, e, visitDetail(visit));

  it('completes the step planned earlier instead of listing the work twice', () => {
    const e = entry({ stage: 'Root filling' });
    const planned = [{ id: 's1', procedure: 'Root canal treatment', tooth: 36, plannedAt: null, plannedBy: null }, { id: 's2', procedure: 'Root canal treatment', tooth: 46, plannedAt: null, plannedBy: null }];
    expect(run(e, 'Root canal treatment done', { openPlannedSteps: planned })).toMatchObject({ plan: [], completes: ['s1'], chart: [{ tooth: 36, condition: 'rct', status: 'completed' }] });
    expect(run(e, 'Root canal treatment done')).toMatchObject({ plan: [{ procedure: 'Root canal treatment', tooth: '36', status: 'Completed' }], completes: [] });
    // Planning what is already planned adds it to the chart only.
    expect(run(entry(), 'Plan the root canal treatment', { openPlannedSteps: planned })).toMatchObject({ plan: [], completes: [], chart: [{ status: 'planned' }] });
  });

  it('links an accepted treatment plan, and keeps an implant and its crown apart', () => {
    const item = (id: string, procedure: string) => ({ id, planId: 'p', planTitle: 'Implant 46', procedure, tooth: 46, phase: 2, priority: 'Normal' as const });
    const openPlanItems = [item('i2', 'Implant crown'), item('i1', 'Implant placement')] as unknown as VisitDetail['openPlanItems'];
    const placed = entry({ specialty: 'implants', kind: 'Dental implant', teeth: [46], stage: 'Placement' });
    expect(run(placed, 'Implant placed', { openPlanItems }).plan).toEqual([{ procedure: 'Implant placement', tooth: '46', status: 'Completed', shared: false, planItemId: 'i1' }]);
    const crown = run({ ...placed, stage: 'Crown fitted', values: { crownMaterial: 'Zirconia' } }, 'Implant crown fitted', { openPlanItems });
    expect(crown.plan[0]!.planItemId).toBe('i2');
    expect(crown.chart[0]).toMatchObject({ condition: 'crown', material: 'Zirconia' });
  });

  it('charts a bridge by the role of each tooth and children’s teeth by treatment', () => {
    const bridge = entry({ specialty: 'prosthodontics', kind: 'Bridge', teeth: [14, 15, 16], stage: 'Planning' });
    expect(run(bridge, 'Plan the bridge').note).toContain('role');
    const listed = { ...bridge, values: { units: [{ tooth: 14, role: 'Abutment' }, { tooth: 15, role: 'Pontic' }, { tooth: 16, role: 'Abutment' }] } };
    expect(run(listed, 'Plan the bridge').chart.map((c) => [c.tooth, c.condition])).toEqual([[14, 'abutment'], [15, 'pontic'], [16, 'abutment']]);
    expect(run(listed, 'Plan the bridge').plan).toHaveLength(1);

    const child = entry({ specialty: 'paediatric', kind: 'Child dental care', teeth: [], stage: 'Treatment', values: { toothTreatment: [{ tooth: 75, treatment: 'Extraction' }, { tooth: 84, treatment: 'Filling' }, { tooth: 85, treatment: 'Hall crown' }] } });
    const x = run(child, 'Add the treated teeth');
    expect(x.chart.map((c) => [c.tooth, c.condition])).toEqual([[75, 'extraction'], [85, 'crown']]);
    expect(x.plan.map((p) => p.procedure)).toEqual(['Extraction', 'Filling', 'Hall crown']);
    expect(x.note).toContain('surfaces');
    // Doing it again adds nothing.
    const after = pendingEffects(x, emptyDraft())!.reduce(draftReducer, emptyDraft());
    expect(pendingEffects(x, after)).toBeNull();
  });
});

describe('Phase 7 — facts, not conclusions', () => {
  const perio = { tooth: 46, pd: [5, 3, 6, 4, 3, 5], recession: [1, 0, 2, 0, 0, 1], bleeding: Array(6).fill(false), suppuration: Array(6).fill(false), plaque: Array(6).fill(false), mobility: 1, furcation: [2, null] };
  const server = {
    exam: { visitId: 'v0', date: '2026-06-01', doctorName: 'Dr. Layla Ahmed', summary: {} as never },
    missingTeeth: [36],
    teeth: [
      { tooth: 11, maxPd: 2, interdentalCal: null, mobility: null, furcation: null, bone: null },
      { tooth: 46, maxPd: 4, interdentalCal: 3, mobility: 0, furcation: null, bone: { percent: 35, imageId: 'i1', imageKind: 'Bitewing', takenOn: '2026-11-01' } },
    ],
  };

  it('uses today’s gum chart when there is one, with the bone level from the X-ray', () => {
    const facts = withToday(server, { teeth: [perio], note: null });
    expect(facts.teeth).toEqual([{ tooth: 46, maxPd: 6, interdentalCal: 8, mobility: 1, furcation: 2, bone: server.teeth[1]!.bone }]);
    expect(withToday(server, null).teeth).toHaveLength(2);
  });

  it('counts decayed, missing and filled teeth from the chart', () => {
    const ev = (tooth: number, condition: string, status: 'existing' | 'planned' | 'completed' = 'existing', surfaces = '') => ({ tooth, condition, surfaces, status, label: condition, date: '2026-01-01', visitId: 'v' });
    expect(decayCounts([ev(84, 'caries', 'existing', 'O'), ev(85, 'crown', 'completed'), ev(74, 'extraction', 'completed'), ev(75, 'extraction', 'planned'), ev(16, 'filling', 'existing', 'O')])).toEqual({
      primary: { decayed: 1, missing: 1, filled: 1 },
      permanent: { decayed: 0, missing: 0, filled: 1 },
    });
  });

  it('puts what is overdue first', () => {
    const r = record([signed()], { reviewDue: '2026-12-10', awaiting: [{ label: 'Laboratory work', sent: '2026-11-20', due: '2026-12-01' }, { label: 'Biopsy result', sent: '2026-12-01', due: null }] });
    expect(dueNotes(r, '2026-12-05').map((n) => [n.text, n.late])).toEqual([
      ['Laboratory work: sent Nov 20, 2026, was due Dec 1, 2026', true],
      ['Biopsy result: sent Dec 1, 2026, not back yet', false],
      ['Review due Dec 10, 2026', false],
    ]);
    expect(dueNotes(r, '2026-12-10')[1]!.text).toBe('Review was due Dec 10, 2026');
  });
});

describe('Phase 7 — the specialist care step', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  const open = (over: Partial<VisitDetail> = {}, routes: Record<string, unknown> = {}, path = '/doctor/visits/v1/specialty') => {
    const api = mockApi({
      'GET /api/visits/v1': visitDetail(over),
      'GET /api/doctor/specialties': forms,
      'GET /api/doctor/patients/p1/images': { images: [] },
      'PUT /api/visits/v1/draft': { version: 8, updatedAt: '2026-12-02T08:00:00Z', alerts: [] },
      ...routes,
    });
    renderApp(path, fakeSession('Doctor'));
    return api;
  };
  const saved = (api: ReturnType<typeof mockApi>) => api.calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { draft: { specialty: SpecialtyDraft[] } }).draft.specialty);

  it('starts a root canal record on the tooth from the diagnosis, and saves it with the visit', async () => {
    const user = userEvent.setup();
    const api = open({ draft: { ...emptyDraftPayload(), tooth: '36' } });
    await user.click(await screen.findByRole('button', { name: 'Start a new record' }));
    await user.click(screen.getByRole('button', { name: /^Endodontics/ }));
    await user.click(screen.getByRole('radio', { name: 'Root canal treatment' }));
    expect(screen.getByText('Tooth: 36')).toBeInTheDocument();
    // The dental chart is the picker: another tooth replaces it.
    await user.click(screen.getByRole('button', { name: /^Tooth 46/ }));
    await user.click(screen.getByRole('button', { name: 'Start record' }));

    const rec = screen.getByRole('region', { name: 'Root canal treatment · 46' });
    expect(within(rec).getByText('1 to complete')).toBeInTheDocument();
    await user.click(within(rec).getByRole('button', { name: 'Lingering pain' }));
    await user.selectOptions(within(rec).getByLabelText(/Pulp diagnosis/), 'Symptomatic irreversible pulpitis');
    expect(within(rec).getByText('Choose the apical diagnosis.')).toBeInTheDocument();
    await user.selectOptions(within(rec).getByLabelText(/Apical diagnosis/), 'Normal apical tissues');
    expect(within(rec).getByText('Complete')).toBeInTheDocument();
    await user.click(within(rec).getByRole('button', { name: 'Plan the root canal treatment' }));
    expect(within(rec).getByText('Added to this visit.')).toBeInTheDocument();

    await waitFor(() => expect(saved(api).at(-1)?.[0]?.values).toEqual({ cold: 'Lingering pain', pulpDiagnosis: 'Symptomatic irreversible pulpitis', apicalDiagnosis: 'Normal apical tissues' }), { timeout: 4000 });
    const body = api.calls.filter((c) => c.method === 'PUT').at(-1)!.body as { draft: { specialty: SpecialtyDraft[]; toothFindings: { tooth: number; condition: string; status: string }[]; plan: { procedure: string; tooth: number }[] } };
    expect(body.draft.specialty[0]).toMatchObject({ specialty: 'endodontics', kind: 'Root canal treatment', teeth: [46], stage: 'Assessment', status: 'Active' });
    expect(body.draft.toothFindings[0]).toMatchObject({ tooth: 46, condition: 'rct', status: 'planned' });
    expect(body.draft.plan[0]).toMatchObject({ procedure: 'Root canal treatment', tooth: 46 });
  });

  it('continues an earlier record with the last values beside the form, and does not save an impossible number', async () => {
    const user = userEvent.setup();
    const canals = [{ canal: 'MB', length: 20.5 }, { canal: 'Distal', length: 21 }];
    const api = open({ specialtyRecords: [record([signed({ stage: 'Cleaning and shaping', values: { canals, isolation: 'Rubber dam' } })])] });
    await user.click(await screen.findByRole('button', { name: 'Continue Root canal treatment · 36' }));
    const rec = screen.getByRole('region', { name: 'Root canal treatment · 36' });
    expect(within(rec).getByText(/since Nov 4, 2026/)).toBeInTheDocument();
    expect(within(rec).getByText('Last, Nov 4, 2026: Rubber dam')).toBeInTheDocument();
    expect(within(rec).queryByRole('button', { name: /Change treatment or teeth/ })).not.toBeInTheDocument();

    await user.click(within(rec).getByRole('button', { name: 'Copy from Nov 4, 2026' }));
    const length = within(rec).getByLabelText('Working length, row 1');
    expect(length).toHaveValue(20.5);
    await user.clear(length);
    await user.type(length, '99');
    expect(within(rec).getByText('Working length: must be between 8 and 35 mm.')).toBeInTheDocument();
    expect(await screen.findByText('Not saved · check specialist care values', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(saved(api).some((s) => JSON.stringify(s).includes('99'))).toBe(false);
    await user.clear(length);
    await user.type(length, '19.5');
    await waitFor(() => expect(saved(api).at(-1)?.[0]?.values.canals).toEqual([{ canal: 'MB', length: 19.5 }, { canal: 'Distal', length: 21 }]), { timeout: 4000 });
    // The earlier visits are there to read.
    await user.click(within(rec).getByRole('button', { name: 'Earlier visits (1)' }));
    expect(within(rec).getByText('MB: working length 20.5 mm; Distal: working length 21 mm')).toBeInTheDocument();
  });

  it('offers the running record instead of a second one for the same tooth', async () => {
    const user = userEvent.setup();
    open({ draft: { ...emptyDraftPayload(), tooth: '36' }, specialtyRecords: [record([signed()])] });
    await user.click(await screen.findByRole('button', { name: 'Start a new record' }));
    await user.click(screen.getByRole('button', { name: /^Endodontics/ }));
    await user.click(screen.getByRole('radio', { name: 'Root canal treatment' }));
    expect(screen.getByText('This treatment is already running')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start record' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Continue Root canal treatment · 36' }).at(-1)!);
    expect(screen.getByRole('region', { name: 'Root canal treatment · 36' })).toBeInTheDocument();
  });

  it('asks before removing what was recorded, and asks why a treatment was stopped', async () => {
    const user = userEvent.setup();
    open({ specialty: [signed({ openedHere: true, draft: true, values: { cold: 'Normal' } })] });
    const rec = await screen.findByRole('region', { name: 'Root canal treatment · 36' });
    await user.click(within(rec).getByRole('radio', { name: 'Stopped' }));
    expect(within(rec).getByText('Say why the treatment was stopped.')).toBeInTheDocument();
    await user.type(within(rec).getByLabelText(/Why was it stopped/), 'Patient chose extraction');
    expect(within(rec).queryByText('Say why the treatment was stopped.')).not.toBeInTheDocument();
    await user.click(within(rec).getByRole('button', { name: 'Remove Root canal treatment · 36 from this visit' }));
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByRole('region', { name: 'Root canal treatment · 36' })).toBeInTheDocument();
    await user.click(within(rec).getByRole('button', { name: 'Remove Root canal treatment · 36 from this visit' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.queryByRole('region', { name: 'Root canal treatment · 36' })).not.toBeInTheDocument();
  });

  it('shows periodontal facts above the diagnosis and leaves stage and grade to the dentist', async () => {
    const user = userEvent.setup();
    open(
      { specialty: [signed({ specialty: 'periodontics', kind: 'Periodontal care', teeth: [], stage: 'Examination and diagnosis', openedHere: true, draft: true, values: {} })] },
      { 'GET /api/doctor/patients/p1/perio-evidence': { exam: { visitId: 'v0', date: '2026-06-01', doctorName: 'Dr. Layla Ahmed', summary: { sitesProbed: 12, teeth: 2, bleedingPercent: 25, plaquePercent: 0, pd4Plus: 3, pd6Plus: 1, maxPd: 6, meanPd: 3, meanCal: 4, maxInterdentalCal: 8 } }, missingTeeth: [], teeth: [{ tooth: 46, maxPd: 6, interdentalCal: 8, mobility: 1, furcation: 2, bone: { percent: 35, imageId: 'i1', imageKind: 'Bitewing', takenOn: '2026-11-01' } }] } },
    );
    const figures = await screen.findByRole('group', { name: 'Periodontal figures' });
    expect(within(figures).getAllByText('8 mm')).toHaveLength(2); // the headline figure and the tooth-by-tooth table
    expect(within(figures).getAllByText(/35%/).length).toBeGreaterThan(0);
    const rec = screen.getByRole('region', { name: 'Periodontal care' });
    expect(within(rec).getByRole('group', { name: /^Stage/ })).toBeInTheDocument();
    expect(within(rec).queryAllByRole('button', { pressed: true })).toHaveLength(0); // nothing is chosen for the dentist
    const diagnosis = within(rec).getByRole('combobox', { name: /^Diagnosis/ });
    expect(diagnosis).toHaveValue('');
    await user.selectOptions(diagnosis, 'Periodontitis');
    expect(within(rec).getByText('Choose the stage of periodontitis.')).toBeInTheDocument();
    expect(within(rec).getByText('Choose the grade of periodontitis.')).toBeInTheDocument();
    await user.click(within(within(rec).getByRole('group', { name: /^Stage/ })).getByRole('button', { name: 'III' }));
    expect(within(rec).queryByText('Choose the stage of periodontitis.')).not.toBeInTheDocument();
  });

  it('brings the review date and the open points to the last step', async () => {
    open({ specialty: [signed({ openedHere: true, draft: true, reviewDays: 14, values: { cold: 'Normal' } })], draft: { ...emptyDraftPayload(), historyReviewed: true, complaints: ['Tooth pain'], category: 'Pulpal condition' } }, {}, '/doctor/visits/v1/review');
    expect(await screen.findByLabelText('Next visit')).toHaveValue('14');
    expect(await screen.findByRole('link', { name: 'Root canal treatment · 36: Choose the pulp diagnosis.' })).toHaveAttribute('href', '/doctor/visits/v1/specialty');
    expect(screen.getByRole('button', { name: 'Sign & finalize visit' })).toBeDisabled();
  });

  it('says why the server refused the draft', async () => {
    const user = userEvent.setup();
    const reason = 'Root canal treatment · 36: This record is already running from an earlier visit. Continue it instead.';
    open({ specialty: [signed({ openedHere: true, draft: true })] }, { 'PUT /api/visits/v1/draft': () => jsonResponse({ title: 'One or more validation errors occurred.', errors: { specialty: [reason] } }, 400) });
    const rec = await screen.findByRole('region', { name: 'Root canal treatment · 36' });
    await user.type(within(rec).getByLabelText('Note'), 'x');
    expect(await screen.findByText(new RegExp('already running from an earlier visit'), undefined, { timeout: 4000 })).toBeInTheDocument();
  });

  it('keeps the rest of the visit usable when the forms cannot be loaded', async () => {
    open({}, { 'GET /api/doctor/specialties': () => jsonResponse({ title: 'x' }, 500) });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Treatment/ })).toBeInTheDocument();
  });

  it('shows a signed visit as it was signed, without a form', async () => {
    open({ status: 'Signed', signedBy: 'Dr. Layla Ahmed', signedAt: '2026-12-02T09:00:00Z', specialty: [signed({ values: { cold: 'Normal' }, stage: 'Assessment', reviewDays: 30 })] });
    const rec = await screen.findByRole('region', { name: 'Root canal treatment · 36' });
    expect(within(rec).getByText('Cold test')).toBeInTheDocument();
    expect(within(rec).getByText('See again in 1 month.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start a new record' })).not.toBeInTheDocument();
  });
});

describe('Phase 7 — the patient’s record, follow-ups and printing', () => {
  const patientRecord = {
    patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null },
    history: { allergyStatus: 'None', allergies: [], conditions: [], medications: [], notes: null, recordedAt: null, recordedBy: null },
    historyVersions: 1, alerts: [], visits: [], appointments: [], identityCorrections: [],
  };
  const ortho = (date: string, visitId: string, stage: string, values: Values) => signed({ caseId: 'o1', specialty: 'orthodontics', kind: 'Fixed braces', teeth: [], stage, values, date, visitId });
  const braces = record([ortho('2026-03-01', 'a', 'Assessment', { overjet: 8 }), ortho('2026-06-01', 'b', 'Aligning', { overjet: 6 }), ortho('2026-09-01', 'c', 'Aligning', { overjet: 4.5 })], { reviewDue: '2026-10-01' });

  it('shows stages, measurements over time and every visit of a treatment', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /api/doctor/patients/p1/record': patientRecord,
      'GET /api/doctor/specialties': forms,
      'GET /api/doctor/patients/p1/images': { images: [] },
      'GET /api/doctor/patients/p1/specialties': { records: [braces, record([signed()])], guardianVerifiedOn: null },
    });
    renderApp('/doctor/patients/p1?view=specialty', fakeSession('Doctor'));
    const card = await screen.findByRole('article', { name: 'Fixed braces' });
    expect(within(card).getByText('Aligning', { selector: '.spec-track li' })).toHaveAttribute('aria-current', 'step');
    expect(within(card).getByRole('group', { name: /Overjet \(mm\): Mar 1, 2026 8 mm, Jun 1, 2026 6 mm, Sep 1, 2026 4\.5 mm/ })).toBeInTheDocument();
    fireEvent.mouseEnter(within(card).getByRole('img', { name: 'Jun 1, 2026: 6 mm' }));
    expect(within(card).getByText('6 mm', { selector: 'figcaption strong' })).toBeInTheDocument();
    expect(within(card).getAllByRole('link', { name: 'Open visit' })).toHaveLength(2);
    await user.click(within(card).getByRole('button', { name: 'Show all 3 visits' }));
    expect(within(card).getAllByRole('link', { name: 'Open visit' }).map((a) => a.getAttribute('href'))).toEqual(['/doctor/visits/c/specialty', '/doctor/visits/b/specialty', '/doctor/visits/a/specialty']);
    await user.click(screen.getByRole('button', { name: 'Endodontics' }));
    expect(screen.queryByRole('article', { name: 'Fixed braces' })).not.toBeInTheDocument();
  });

  it('lists overdue work first in the follow-ups', async () => {
    const lab = record([signed({ caseId: 'k1', specialty: 'prosthodontics', kind: 'Crown', teeth: [46], stage: 'Impression' })], { awaiting: [{ label: 'Laboratory work', sent: '2026-11-01', due: '2026-11-10' }] });
    const calm = record([signed({ caseId: 'k2' })]);
    const row = (r: SpecialtyRecord, patientName: string) => ({ record: r, patientId: 'p1', patientName, patientCode: 'P-1001', nextAppointment: null });
    mockApi({ 'GET /api/doctor/follow-ups': { drafts: [], plannedTreatments: [], specialties: [row(calm, 'Maya Hassan'), row(lab, 'Omar Adel')] } });
    renderApp('/doctor/follow-ups', fakeSession('Doctor'));
    const link = await screen.findByRole('link', { name: 'Omar Adel' });
    expect(link).toHaveAttribute('href', '/doctor/patients/p1?view=specialty#record-k1');
    expect(screen.getByText(/Laboratory work: sent Nov 1, 2026, was due Nov 10, 2026/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Maya Hassan' })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Running or due later (1)' }));
    expect(screen.getByRole('link', { name: 'Maya Hassan' })).toBeInTheDocument();
  });

  it('shows the same step planned twice for one patient as one line', async () => {
    const step = (stepId: string, over = {}) => ({ stepId, procedure: 'Scaling and root planing', tooth: null, patientId: 'p1', patientName: 'Maya Hassan', patientCode: 'P-1001', plannedAt: '2026-12-01T09:00:00Z', nextAppointment: null, ...over });
    mockApi({ 'GET /api/doctor/follow-ups': { drafts: [], plannedTreatments: [step('s1'), step('s2'), step('s3', { patientId: 'p2', patientName: 'Omar Adel' }), step('s4', { procedure: 'Crown', tooth: 16 })], specialties: [] } });
    renderApp('/doctor/follow-ups', fakeSession('Doctor'));
    expect(await screen.findByRole('link', { name: 'Omar Adel' })).toBeInTheDocument();
    expect(screen.getAllByText(/· /, { selector: '.list__title' }).map((e) => e.textContent)).toEqual(['Maya Hassan · Scaling and root planing ×2', 'Omar Adel · Scaling and root planing', 'Maya Hassan · Crown (tooth 16)']);
  });

  it('prints a signed gum chart with the figures of both jaws and a verification code', async () => {
    const tooth = { tooth: 46, pd: [5, 3, 6, 4, 3, 5], recession: [1, 0, 2, null, null, null], bleeding: [true, false, false, false, false, false], suppuration: Array(6).fill(false), plaque: Array(6).fill(false), mobility: 1, furcation: [2, null] };
    const api = mockApi({
      'GET /api/visits/v1': visitDetail({ status: 'Signed', signedBy: 'Dr. Layla Ahmed', signedAt: '2026-12-02T09:00:00Z', chartEvents: [{ tooth: 36, condition: 'missing', surfaces: '', status: 'existing', label: 'Missing', date: '2026-01-01', visitId: 'v0' }], draft: { ...emptyDraftPayload(), perio: { teeth: [tooth], note: 'Deep site at 46.' } } }),
      'POST /api/documents/issue': { code: 'ABCDEFGHJKMN', issuedAt: '2026-12-02T10:00:00Z', issuedBy: 'Dr. Layla Ahmed', verifyPath: '/verify/ABCDEFGHJKMN' },
    });
    renderApp('/print/perio/v1', fakeSession('Doctor'));
    expect(await screen.findByRole('heading', { name: 'Periodontal chart' })).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === 'POST')!.body).toEqual({ kind: 'perio-chart', entityId: 'v1' });
    const lower = screen.getByRole('table', { name: 'Lower jaw' });
    const row = (name: string) => within(lower).getAllByRole('row', { name: new RegExp(`^${name}`) });
    // Lower lingual first, then buccal; the bold cells are 4 mm or deeper.
    expect(row('Depth').map((r) => within(r).getAllByRole('cell').map((c) => c.textContent).join(''))).toEqual(['435', '536']);
    expect(row('Attachment loss')[1]!.textContent).toContain('638');
    expect(within(lower).getByText('36 ✕')).toBeInTheDocument();
    expect(screen.getByText('Deep site at 46.')).toBeInTheDocument();
    expect(screen.getByText('ABCD-EFGH-JKMN')).toBeInTheDocument();
  });
});
