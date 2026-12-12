import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../../../tests/fixtures/perio-summary.json';
import type { DraftPayload, PerioChart, PerioExam } from '../data/endpoints';
import type { ChartEvent } from '../features/chart/chartModel';
import {
  absentTeeth,
  applyKey,
  bpeGuidance,
  cleanChart,
  compare,
  displaySites,
  emptyChart,
  emptyTooth,
  furcationAt,
  furcationSites,
  move,
  snake,
  summarize,
  summaryLine,
  type EntryState,
} from '../features/perio/perioModel';
import { emptyDraftPayload, mockApi, visitDetail } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const none = new Set<number>();
const tooth = (n: number, pd: (number | null)[], over: Partial<PerioChart['teeth'][number]> = {}) => ({ ...emptyTooth(n), pd, ...over });
const exam = (chart: PerioChart, date = '2026-11-20', visitId = 'old'): PerioExam => ({ visitId, date, doctorName: 'Dr. Nada Karim', chart, summary: summarize(chart) });

describe('Phase 3c — perio model (shared fixture with the server)', () => {
  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const chart = c.chart as PerioChart;
    expect(summarize(chart)).toEqual(c.summary);
    expect(summaryLine(summarize(chart))).toBe(c.line);
  });

  it('draws the patient’s right on the viewer’s left, distal to mesial', () => {
    expect(displaySites(16, 'buccal')).toEqual([0, 1, 2]); // DB B MB
    expect(displaySites(26, 'buccal')).toEqual([2, 1, 0]); // MB B DB
    expect(displaySites(46, 'lingual')).toEqual([3, 4, 5]);
    expect(displaySites(36, 'lingual')).toEqual([5, 4, 3]);
  });

  it('walks upper buccal, upper palatal back, lower lingual, lower buccal back, skipping absent teeth', () => {
    const walk = snake(new Set([18, 28, 38, 48]));
    expect(walk).toHaveLength(28 * 6);
    expect(walk.slice(0, 4)).toEqual([{ tooth: 17, site: 0 }, { tooth: 17, site: 1 }, { tooth: 17, site: 2 }, { tooth: 16, site: 0 }]);
    // End of the upper buccal row → back along the palatal row from 27.
    const i = walk.findIndex((s) => s.tooth === 27 && s.site === 0);
    expect(walk[i + 1]).toEqual({ tooth: 27, site: 3 });
    // Upper palatal ends at 17, the lower lingual row starts at 47; the walk ends at 47 buccal.
    const j = walk.findIndex((s) => s.tooth === 17 && s.site === 3);
    expect(walk[j + 1]).toEqual({ tooth: 47, site: 3 });
    expect(walk.at(-1)).toEqual({ tooth: 47, site: 0 });
  });

  it('moves as drawn: along a row, across rows and between the arches', () => {
    const c = { tooth: 11, site: 2, field: 'pd' as const };
    expect(move(c, 'right', none)).toEqual({ tooth: 21, site: 2, field: 'pd' });
    expect(move(c, 'left', none)).toEqual({ tooth: 11, site: 1, field: 'pd' });
    expect(move(c, 'down', none)).toEqual({ tooth: 11, site: 5, field: 'pd' }); // buccal depth → palatal depth
    expect(move(c, 'up', none)).toEqual({ tooth: 11, site: 2, field: 'rec' });
    expect(move({ tooth: 11, site: 2, field: 'rec' }, 'up', none)).toEqual({ tooth: 11, site: 2, field: 'rec' }); // nothing above
    expect(move({ tooth: 16, site: 3, field: 'rec' }, 'down', none)).toEqual({ tooth: 46, site: 3, field: 'rec' }); // into the lower arch
    // An absent tooth in the target row: the nearest present tooth (here 47 for 16 → 46).
    expect(move({ tooth: 16, site: 3, field: 'rec' }, 'down', new Set([46]))).toEqual({ tooth: 47, site: 3, field: 'rec' });
  });

  it('keyboard entry: digits walk on, + for 10–15, - only for recession, B marks the site just entered, Backspace clears', () => {
    let s: EntryState = { chart: emptyChart(), cursor: { tooth: 18, site: 0, field: 'pd' }, last: null, prefix: '' };
    const key = (k: string) => (s = applyKey(s, k, none) ?? s);
    key('3');
    key('+');
    key('2');
    key('b');
    expect(s.chart.teeth[0]!.pd.slice(0, 3)).toEqual([3, 12, null]);
    expect(s.chart.teeth[0]!.bleeding.slice(0, 3)).toEqual([false, true, false]);
    expect(s.cursor).toEqual({ tooth: 18, site: 2, field: 'pd' });
    key('-'); // ignored for depths
    key('7');
    expect(s.chart.teeth[0]!.pd[2]).toBe(7);
    key('+');
    key('9'); // 19 mm is out of range: nothing is entered
    expect(s.cursor).toEqual({ tooth: 17, site: 0, field: 'pd' });
    expect(s.chart.teeth.find((t) => t.tooth === 17)).toBeUndefined();
    key('Backspace'); // the current site is blank, so it steps back and clears 18 MB
    expect(s.cursor).toEqual({ tooth: 18, site: 2, field: 'pd' });
    expect(s.chart.teeth[0]!.pd[2]).toBeNull();
    s = { ...s, cursor: { tooth: 18, site: 0, field: 'rec' }, last: null };
    key('-');
    key('2');
    expect(s.chart.teeth[0]!.recession[0]).toBe(-2);
    key('m');
    key('m');
    expect(s.chart.teeth[0]!.mobility).toBe(1);
    expect(applyKey(s, 'x', none)).toBeNull();
  });

  it('F cycles the furcation entrance nearest to the site', () => {
    expect(furcationSites(16)).toEqual(['B', 'MP', 'DP']);
    expect(furcationSites(36)).toEqual(['B', 'L']);
    expect(furcationSites(14)).toEqual(['M', 'D']);
    expect(furcationSites(24)).toEqual(['M', 'D']);
    expect(furcationSites(44)).toEqual([]);
    expect(furcationAt(16, 3)).toBe(2); // distopalatal
    expect(furcationAt(16, 5)).toBe(1); // mesiopalatal
    expect(furcationAt(36, 4)).toBe(1);
    expect(furcationAt(11, 1)).toBeNull();
    let s: EntryState = { chart: emptyChart(), cursor: { tooth: 46, site: 1, field: 'pd' }, last: null, prefix: '' };
    s = applyKey(applyKey(s, 'f', none)!, 'f', none)!;
    expect(s.chart.teeth[0]!.furcation).toEqual([1, null]);
  });

  it('compares two exams site by site (changes of 2 mm or more)', () => {
    const before = { teeth: [tooth(46, [3, 2, 3, 4, 2, 5], { recession: [0, 0, 0, 0, 0, 0] })], note: null };
    const after = { teeth: [tooth(46, [5, 2, 3, 2, 2, 6], { recession: [0, 0, 0, 0, 0, 1] })], note: null };
    const c = compare(before, after);
    expect(c.compared).toBe(6);
    expect(c.deeper).toBe(1);
    expect(c.shallower).toBe(1);
    expect(c.calWorse).toBe(2); // site 0 (+2) and site 5 (+2)
    expect(c.sites.get('46:3')).toEqual({ tooth: 46, site: 3, pd: -2, cal: -2 });
  });

  it('BPE guidance follows the BSP (2019) thresholds and never decides', () => {
    expect(bpeGuidance(['2', '1', '2', '0', '1', '2'])).toBeNull();
    expect(bpeGuidance(['3', '', '', '', '', ''])?.level).toBe('sextant');
    expect(bpeGuidance(['2', '4*', '', '', '', 'X'])).toEqual({ level: 'full', text: expect.stringMatching(/full six-point chart.*furcations/) });
  });

  it('teeth that cannot be probed come from the dental chart; an implant can be probed', () => {
    const ev = (t: number, condition: string, status: ChartEvent['status'] = 'existing'): ChartEvent => ({ tooth: t, condition, surfaces: '', status, label: condition, date: '2026-01-01', visitId: 'x' });
    expect([...absentTeeth([ev(28, 'missing'), ev(36, 'extraction', 'completed'), ev(46, 'extraction', 'planned'), ev(15, 'pontic'), ev(24, 'implant'), ev(38, 'unerupted')])].sort()).toEqual([15, 28, 36, 38]);
  });

  it('cleaning drops empty teeth, sorts in chart order and empties to null', () => {
    expect(cleanChart({ teeth: [emptyTooth(11)], note: '  ' })).toBeNull();
    expect(cleanChart({ teeth: [tooth(31, [2, null, null, null, null, null]), tooth(16, [3, null, null, null, null, null]), emptyTooth(11)], note: ' x ' })).toEqual({
      teeth: [tooth(16, [3, null, null, null, null, null]), tooth(31, [2, null, null, null, null, null])],
      note: 'x',
    });
  });
});

const savedDraft = (calls: { method: string; url: string; body: unknown }[]) =>
  (calls.filter((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft').at(-1)?.body as { draft: DraftPayload } | undefined)?.draft;

describe('Phase 3c — periodontal chart in the visit', () => {
  it('BPE 4 suggests a chart; typing depths walks the sites, B marks bleeding, and the chart autosaves', async () => {
    const draft = { ...emptyDraftPayload(), examination: { ...emptyDraftPayload().examination, bpe: ['4', '2', '2', '2', '2', '3'] } };
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail({ draft, chartEvents: [{ tooth: 18, condition: 'missing', surfaces: '', status: 'existing', label: 'Missing', date: '2026-01-01', visitId: 'x' }] }),
      'PUT /api/visits/v1/draft': { version: 8, updatedAt: '2026-12-02T09:00:00Z', alerts: [] },
    });
    renderApp('/doctor/visits/v1/exam', fakeSession('Doctor'));
    const section = await screen.findByRole('region', { name: 'Periodontal chart' });
    expect(within(section).getByText(/BPE code 4 recorded\. BSP guidance \(2019\): a full six-point chart/)).toBeInTheDocument();
    expect(within(section).getByText(/1 absent tooth is skipped/)).toBeInTheDocument();
    await userEvent.click(within(section).getByRole('button', { name: 'Start six-point chart' }));

    const grid = screen.getByRole('grid', { name: 'Upper arch, buccal side' });
    // 18 is missing, so the walk starts at 17 distobuccal.
    await userEvent.click(within(grid).getByRole('gridcell', { name: /^17 distobuccal depth/ }));
    await userEvent.keyboard('325b');
    expect(within(grid).getByRole('gridcell', { name: '17 distobuccal depth: 3 mm' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: '17 mesiobuccal depth: 5 mm' })).toBeInTheDocument();
    expect(within(grid).getByRole('button', { name: 'Bleeding at 17 mesiobuccal' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(grid).getByRole('gridcell', { name: /^16 distobuccal depth/ })).toHaveFocus();
    expect(screen.getByText(/Tooth 16 distobuccal · depth not probed/)).toBeInTheDocument();

    // On-screen keypad does the same (tablets).
    await userEvent.click(screen.getByRole('button', { name: 'Enter 4' }));
    expect(within(grid).getByRole('gridcell', { name: '16 distobuccal depth: 4 mm' })).toBeInTheDocument();

    await waitFor(() => expect(savedDraft(calls)?.perio?.teeth.find((t) => t.tooth === 16)?.pd[0]).toBe(4), { timeout: 4000 });
    const saved = savedDraft(calls)!.perio!;
    expect(saved.teeth.find((t) => t.tooth === 17)).toMatchObject({ pd: [3, 2, 5, null, null, null], bleeding: [false, false, true, false, false, false] });
    expect(screen.getByRole('group', { name: 'Periodontal figures' })).toHaveTextContent('Sites probed4');
  });

  it('shows the previous chart for comparison and marks sites 2 mm deeper or shallower', async () => {
    const previous = exam({ teeth: [tooth(16, [3, 2, 6, 3, 2, 3])], note: null });
    const draft = { ...emptyDraftPayload(), perio: { teeth: [tooth(16, [5, 2, 3, 3, 2, 3])], note: null } };
    mockApi({ 'GET /api/visits/v1': visitDetail({ draft, previousPerio: previous }) });
    renderApp('/doctor/visits/v1/exam', fakeSession('Doctor'));
    const grid = await screen.findByRole('grid', { name: 'Upper arch, buccal side' });
    expect(within(grid).getByRole('gridcell', { name: '16 distobuccal depth: 5 mm, 2 mm deeper than before' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: '16 mesiobuccal depth: 3 mm, 3 mm shallower than before' })).toBeInTheDocument();
    const figures = screen.getByRole('group', { name: 'Periodontal figures' });
    expect(figures).toHaveTextContent(/1 site ≥2 mm deeper, 1 ≥2 mm shallower/);
    expect(figures).toHaveTextContent(/No diagnosis, stage or grade is derived/i);
    await userEvent.click(screen.getByRole('button', { name: /Compare with/ }));
    expect(within(grid).getByRole('gridcell', { name: '16 distobuccal depth: 5 mm' })).toBeInTheDocument();
  });

  it('a signed visit shows the chart read-only (no keypad) and the SOAP note carries the summary line', async () => {
    const chart = { teeth: [tooth(46, [6, 4, 5, 5, 3, 7], { recession: [1, 0, 2, null, null, -1], bleeding: [true, false, true, true, false, true] })], note: 'Deep distal pocket.' };
    const draft: DraftPayload = { ...emptyDraftPayload(), historyReviewed: true, complaints: ['Bleeding gums'], category: 'Gingivitis', perio: chart };
    mockApi({ 'GET /api/visits/v1': visitDetail({ status: 'Signed', signedAt: '2026-12-02T08:00:00Z', signedBy: 'Dr. Layla Ahmed', draft }) });
    renderApp('/doctor/visits/v1/exam', fakeSession('Doctor'));
    const region = await screen.findByRole('region', { name: 'Periodontal chart entry' });
    expect(within(region).queryByRole('group', { name: 'Periodontal keypad' })).not.toBeInTheDocument();
    expect(within(region).queryByRole('grid')).not.toBeInTheDocument();
    await userEvent.click(within(region).getByRole('button', { name: 'Lower arch' }));
    expect(within(region).getByRole('table', { name: 'Lower arch, buccal side' })).toHaveTextContent('6');

    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    await userEvent.click((await screen.findAllByRole('button', { name: 'SOAP note' })).at(-1)!);
    const objective = within(screen.getAllByRole('region', { name: 'SOAP note' }).at(-1)!).getByRole('region', { name: 'Objective' });
    expect(objective).toHaveTextContent('1 tooth, 6 sites probed; bleeding on probing 67%; pockets ≥4 mm at 5 sites (≥6 mm at 2); deepest 7 mm; max interdental CAL 7 mm');
    expect(objective).toHaveTextContent('Deep distal pocket.');
  });

  it('the review prompts for a chart when BPE 4 was recorded and none was made', async () => {
    const draft = { ...emptyDraftPayload(), historyReviewed: true, complaints: ['Bleeding gums'], category: 'Gingivitis', examination: { ...emptyDraftPayload().examination, bpe: ['4', '2', '2', '2', '2', '2'] } };
    mockApi({ 'GET /api/visits/v1': visitDetail({ draft }) });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    const box = await screen.findByRole('region', { name: 'Not recorded in this visit' });
    expect(within(box).getByRole('link', { name: 'Six-point periodontal chart (BPE code 4 recorded)' })).toHaveAttribute('href', '/doctor/visits/v1/exam');
  });
});

describe('Phase 3c — periodontal history in the patient record', () => {
  it('lists signed charts, compares the latest with the one before and shows the change in figures', async () => {
    const nov = exam({ teeth: [tooth(16, [4, 3, 4, 4, 3, 4], { bleeding: [true, true, true, true, false, false] })], note: 'Swollen margins.' }, '2026-11-20', 'v-nov');
    const sep = exam({ teeth: [tooth(16, [2, 2, 2, 2, 2, 2])], note: null }, '2026-09-14', 'v-sep');
    mockApi({
      'GET /api/doctor/patients/p1/record': { patient: visitDetail().patient, history: visitDetail().history, historyVersions: 1, visits: [], appointments: [], identityCorrections: [] },
      'GET /api/doctor/patients/p1/perio': { exams: [nov, sep] },
      'GET /api/doctor/patients/p1/chart': { dateOfBirth: null, events: [], teeth: [], openWork: [] },
    });
    renderApp('/doctor/patients/p1', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Periodontal' }));
    expect(await screen.findByRole('heading', { name: 'Periodontal charts' })).toBeInTheDocument();
    const figures = await screen.findByRole('group', { name: 'Periodontal figures' });
    expect(figures).toHaveTextContent(/Change since Sep 14, 2026 \(Dr\. Nada Karim\).*Bleeding \(BOP\)67%▲ 67 points higher/);
    expect(figures).toHaveTextContent(/4 sites ≥2 mm deeper, 0 ≥2 mm shallower/);
    expect(screen.getByText('Swollen margins.')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Periodontal charts over time' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    await userEvent.selectOptions(screen.getByLabelText('Compare with'), '');
    expect(screen.getByRole('group', { name: 'Periodontal figures' })).not.toHaveTextContent(/Change since/);
  });
});
