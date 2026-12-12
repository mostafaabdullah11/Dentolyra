import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PerioExam } from '../data/endpoints';
import type { ActiveCondition, ChartEvent } from '../features/chart/chartModel';
import { emptyTooth, summarize } from '../features/perio/perioModel';
import {
  clipConvex,
  computeSection,
  levelsAt,
  offsetPoly,
  rect,
  signedArea,
  spanAt,
  type Axis,
  type Poly,
  type Pt,
  type SectionState,
} from '../features/section/sectionGeometry';
import { axisPlane, defaultPlane, gumStory, patientToothName, stateFromChart, storiesFor } from '../features/section/sectionModel';
import { ToothSection } from '../features/section/ToothSection';
import { mockApi, visitDetail } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const PERMANENT = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
const PRIMARY = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 85, 84, 83, 82, 81, 71, 72, 73, 74, 75];
const natural: SectionState = { tooth: 'natural' };
const layer = (s: ReturnType<typeof computeSection>, kind: string) => s.layers.find((l) => l.kind === kind);
const area = (p: Poly) => Math.abs(signedArea(p));
const inside = ([x, y]: Pt, poly: Poly) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const cond = (over: Partial<ActiveCondition>): ActiveCondition => ({ condition: 'caries', surfaces: 'O', status: 'existing', label: 'Caries', since: '2026-03-02', visitId: 'old', ...over });

describe('Phase 3d — analytic tooth sections', () => {
  it('every permanent and primary tooth gives finite, layered sections in both orientations across the slider range', () => {
    for (const tooth of [...PERMANENT, ...PRIMARY]) {
      for (const axis of ['bl', 'md'] as Axis[]) {
        for (const offset of [-1, -0.5, 0, 0.5, 1]) {
          const s = computeSection(tooth, { axis, offset }, natural);
          const kinds = s.layers.map((l) => l.kind);
          for (const k of ['bone', 'gum', 'enamel', 'dentin', 'pulp']) expect(kinds, `${tooth} ${axis} ${offset}`).toContain(k);
          for (const l of s.layers) for (const p of l.polys) for (const [h, y] of p) expect(Number.isFinite(h) && Number.isFinite(y), `${tooth} ${axis} ${l.kind}`).toBe(true);
          expect(s.bounds.maxY - s.bounds.minY).toBeGreaterThan(10);
        }
      }
    }
  });

  it('layers nest: the dentin core is inside the enamel outline and the pulp chamber inside the crown', () => {
    for (const tooth of [11, 13, 14, 16, 36, 46, 85]) {
      const s = computeSection(tooth, defaultPlane(tooth, []), natural);
      const outer = layer(s, 'enamel')!.polys[0]!;
      const [dej] = layer(s, 'dentin')!.polys;
      expect(area(dej!)).toBeLessThan(area(outer));
      const chamber = layer(s, 'pulp')!.polys[0]!;
      const crownPart = chamber.filter(([, y]) => y > 0.5);
      expect(crownPart.length).toBeGreaterThan(3);
      for (const p of crownPart) expect(inside(p, outer), `${tooth} chamber point ${p}`).toBe(true);
    }
  });

  it('names the sides and flips upper teeth (crown down) in the drawing', () => {
    expect(computeSection(16, { axis: 'bl', offset: 0 }, natural).sides).toEqual({ left: 'Buccal', right: 'Palatal' });
    expect(computeSection(11, { axis: 'bl', offset: 0 }, natural).sides).toEqual({ left: 'Labial', right: 'Palatal' });
    expect(computeSection(36, { axis: 'md', offset: 0 }, natural).sides).toEqual({ left: 'Distal', right: 'Mesial' });
    expect(computeSection(16, { axis: 'bl', offset: 0 }, natural).upper).toBe(true);
    expect(computeSection(46, { axis: 'bl', offset: 0 }, natural).upper).toBe(false);
  });

  it('gum margin and pocket follow the recorded readings; the drawn pocket equals the labelled reading', () => {
    const perio = { pd: [3, 5, 4, null, 2, 3], rec: [0, 1, 0, null, -1, 0], bleeding: [false, true, false, false, false, false] };
    const s = computeSection(46, { axis: 'bl', offset: 0 }, { tooth: 'natural', perio });
    const buccal = s.measures.find((m) => m.side === 'left')!;
    expect(buccal).toMatchObject({ mm: 5, site: 'buccal', bleeding: true });
    expect(buccal.to[1]).toBeCloseTo(-6, 5); // margin 1 mm below the CEJ, 5 mm pocket
    const lingual = s.measures.find((m) => m.side === 'right')!;
    expect(lingual).toMatchObject({ mm: 2, site: 'lingual', bleeding: false });
    // Nearest site for the drawing; smooth interpolation (3D surface) between sites.
    expect(levelsAt(perio, 45).pocketBase).toBe(levelsAt(perio, 30).pocketBase);
    expect(levelsAt(perio, 75).pocketBase).toBe(levelsAt(perio, 90).pocketBase);
    expect(levelsAt(perio, 60, true).pocketBase).toBeCloseTo((levelsAt(perio, 30).pocketBase + levelsAt(perio, 90).pocketBase) / 2, 5);
    // No readings: a healthy default and no measure is drawn.
    expect(computeSection(46, { axis: 'bl', offset: 0 }, natural).measures).toHaveLength(0);
    expect(levelsAt(null, 90)).toEqual({ margin: 1, pocketBase: -1, crest: -2 });
  });

  it('polygon helpers: convex clipping, offsetting and spans', () => {
    const square = rect(0, 4, 0, 4);
    expect(area(clipConvex(square, rect(2, 10, -10, 10)))).toBeCloseTo(8, 6);
    expect(clipConvex(square, rect(5, 6, 5, 6))).toEqual([]);
    expect(area(offsetPoly(square, 1))).toBeGreaterThan(area(square));
    expect(spanAt([square], 2)).toEqual([0, 4]);
    expect(spanAt([square], 9)).toBeNull();
  });

  it('draws conditions only where this plane shows their surface', () => {
    const occlusal = computeSection(46, { axis: 'bl', offset: 0 }, { tooth: 'natural', caries: 'O' });
    expect(layer(occlusal, 'caries')).toBeTruthy();
    const mesialInBl = computeSection(46, { axis: 'bl', offset: 0 }, { tooth: 'natural', caries: 'M' });
    expect(layer(mesialInBl, 'caries')).toBeUndefined();
    expect(mesialInBl.shows).not.toContain('M');
    const mesialInMd = computeSection(46, { axis: 'md', offset: 0.45 }, { tooth: 'natural', caries: 'M' });
    expect(layer(mesialInMd, 'caries')).toBeTruthy();
    expect(mesialInMd.labels.some((l) => l.text === 'Decay (caries)' && l.side === 'right')).toBe(true);
  });

  it('restorations and tooth states change the anatomy, not just the colour', () => {
    const filled = computeSection(36, { axis: 'md', offset: 0.45 }, { tooth: 'natural', fillings: [{ surfaces: 'O', material: 'Amalgam', planned: true }] });
    expect(layer(filled, 'filling')).toMatchObject({ material: 'Amalgam', planned: true });
    const crowned = computeSection(16, { axis: 'bl', offset: 0.35 }, { tooth: 'natural', crown: { material: 'Metal-ceramic' }, pulp: 'filled', access: 'filled' });
    expect(layer(crowned, 'crown')).toBeTruthy();
    expect(layer(crowned, 'coping')).toBeTruthy();
    expect(layer(crowned, 'enamel')).toBeUndefined(); // prepared under the crown
    expect(layer(crowned, 'rootFilling')).toBeTruthy();
    expect(layer(crowned, 'core')).toBeTruthy();
    const implant = computeSection(36, { axis: 'md', offset: 0 }, { tooth: 'implant', implant: { stage: 'restored' } });
    expect(layer(implant, 'implant')).toBeTruthy();
    expect(layer(implant, 'dentin')).toBeUndefined();
    expect(layer(implant, 'pdl')).toBeUndefined(); // bone directly on the implant
    expect(layer(computeSection(46, { axis: 'md', offset: 0 }, { tooth: 'absent' }), 'dentin')).toBeUndefined();
    expect(layer(computeSection(46, { axis: 'md', offset: 0 }, { tooth: 'socket' }), 'socket')).toBeTruthy();
    // The periapical lesion is an ellipsoid at the root tips: present in the default planes, absent far from the roots.
    for (const tooth of [46, 16, 11, 85]) {
      // Primary molar roots flare far apart: a cheek-to-tongue plane misses their tips (the panel offers a plane that cuts it).
      for (const axis of (tooth === 85 ? ['md'] : ['bl', 'md']) as Axis[]) {
        const s = computeSection(tooth, axisPlane(tooth, axis), { tooth: 'natural', periapical: true });
        expect(layer(s, 'lesion'), `${tooth} ${axis}`).toBeTruthy();
        expect(s.labels.some((l) => l.text === 'Inflamed area at the root tip')).toBe(true);
      }
    }
    expect(layer(computeSection(11, { axis: 'md', offset: 1 }, { tooth: 'natural', periapical: true }), 'lesion')).toBeUndefined();
    expect(layer(computeSection(38, { axis: 'md', offset: 0 }, { tooth: 'unerupted' }), 'follicle')).toBeTruthy();
  });
});

describe('Phase 3d — chart to section, and education content', () => {
  it('builds the section state from the replayed chart', () => {
    const list = [cond({ surfaces: 'MO' }), cond({ condition: 'filling', surfaces: 'MO', status: 'planned', material: 'Composite' }), cond({ condition: 'rct', surfaces: '' }), cond({ condition: 'periapical', surfaces: '' })];
    const s = stateFromChart(list, null);
    expect(s).toMatchObject({ tooth: 'natural', caries: 'MO', pulp: 'filled', access: 'filled', periapical: true });
    expect(s.fillings).toEqual([{ surfaces: 'MO', material: 'Composite', planned: true }]);
    expect(stateFromChart([cond({ condition: 'missing', surfaces: '' })], null).tooth).toBe('absent');
    expect(stateFromChart([cond({ condition: 'implant', surfaces: '' }), cond({ condition: 'crown', surfaces: '', material: 'Zirconia' })], null)).toMatchObject({ tooth: 'implant', crown: { material: 'Zirconia' } });
  });

  it('chooses the plane that shows what is charted', () => {
    expect(defaultPlane(46, [cond({ surfaces: 'MO' })])).toEqual({ axis: 'md', offset: 0.45 });
    expect(defaultPlane(11, [cond({ surfaces: 'B' })])).toEqual({ axis: 'bl', offset: 0 });
    expect(defaultPlane(46, [])).toEqual({ axis: 'md', offset: 0.45 }); // lower molar: both roots
    expect(defaultPlane(16, [])).toEqual(axisPlane(16, 'bl'));
    expect(axisPlane(16, 'bl').offset).toBeGreaterThan(0); // through the mesiobuccal and palatal roots
  });

  it('explains planned work step by step with section states that follow the procedure', () => {
    const list = [cond({ surfaces: 'MO' }), cond({ condition: 'filling', surfaces: 'MO', status: 'planned', material: 'Composite' }), cond({ condition: 'filling', surfaces: '', status: 'planned', visitId: 'treatment plan' })];
    const { planned, found } = storiesFor(46, list, null);
    expect(planned).toHaveLength(1); // the plan item without surfaces duplicates the charted one
    const steps = planned[0]!.steps;
    expect(steps.map((s) => s.title)).toEqual(['Today', 'Removing the decay', 'Placing the filling']);
    expect(steps[0]!.state.caries).toBe('MO');
    expect(steps[1]!.state).toMatchObject({ caries: '', cavity: 'MO' });
    expect(steps[2]!.state.fillings).toContainEqual({ surfaces: 'MO', material: 'Composite' });
    expect(steps[2]!.text).toContain('tooth-coloured composite');
    expect(found.map((f) => f.title)).toEqual(['Caries (mesial, occlusal)']);

    const rct = storiesFor(36, [cond({ condition: 'rct', surfaces: '', status: 'planned' }), cond({ condition: 'crown', surfaces: '', status: 'planned', material: 'Zirconia' })], null).planned;
    const rctSteps = rct.find((s) => s.code === 'rct')!.steps;
    expect(rctSteps.map((s) => s.state.pulp)).toEqual(['inflamed', 'cleaned', 'filled', 'filled']);
    expect(rctSteps[3]!.state.crown).toEqual({ material: 'Zirconia' });
    const crownSteps = rct.find((s) => s.code === 'crown')!.steps;
    expect(crownSteps[1]!.state.prepared).toBe(true);
    expect(crownSteps[3]!.state.crown).toEqual({ material: 'Zirconia' });
    const extraction = storiesFor(48, [cond({ condition: 'extraction', surfaces: '', status: 'planned' })], null).planned[0]!;
    expect(extraction.steps.map((s) => s.state.tooth)).toEqual(['natural', 'socket', 'absent']);
  });

  it('gum facts come from the readings and never diagnose; patient names are plain', () => {
    const g = gumStory(46, { pd: [3, 5, 4, null, 2, 3], rec: [0, 1, 0, null, -1, 0], bleeding: [false, true, true, false, false, false] })!;
    expect(g.deepest).toEqual({ mm: 5, site: 'buccal' });
    expect(g.text).toContain('usually 1 to 3 mm');
    expect(g.text).toContain('Bleeding when measured at 2 of 6 sites.');
    expect(g.text).not.toMatch(/periodontitis|gingivitis|stage|grade/i);
    expect(gumStory(46, { pd: [null, null, null, null, null, null], rec: [null, null, null, null, null, null], bleeding: [false, false, false, false, false, false] })).toBeNull();
    expect(patientToothName(46)).toBe('lower right first molar');
    expect(patientToothName(18)).toBe('upper right wisdom tooth (third molar)');
    expect(patientToothName(85)).toBe('lower right baby second molar');
  });

  it('the diagram is described for screen readers and can hide the probes', () => {
    const perio = { pd: [3, 5, 4, null, 2, 3], rec: [0, 1, 0, null, -1, 0], bleeding: [false, true, false, false, false, false] };
    const s = computeSection(46, { axis: 'bl', offset: 0 }, { tooth: 'natural', caries: 'O', perio });
    const { rerender } = render(<ToothSection section={s} />);
    const img = screen.getByRole('img', { name: 'Cross-section of tooth 46 (bucco-lingual)' });
    expect(img).toHaveAccessibleDescription(/Buccal on the left, Lingual on the right\. Labelled: .*Decay \(caries\).* Pocket at the buccal site: 5 mm, bleeding when measured\./);
    expect(screen.getByText('Pocket 5 mm')).toBeInTheDocument();
    rerender(<ToothSection section={s} measures={false} />);
    expect(screen.queryByText('Pocket 5 mm')).not.toBeInTheDocument();
  });
});

const ev = (over: Partial<ChartEvent>): ChartEvent => ({ tooth: 46, condition: 'caries', surfaces: 'MO', status: 'existing', label: 'Caries (MO)', date: '2026-03-02', visitId: 'old', doctor: 'Dr. Nada Karim', ...over });

describe('Phase 3d — inside the tooth, in the visit', () => {
  it('shows the section of the selected tooth with gum readings from the last perio chart, and explains it to the patient', async () => {
    const chart = { teeth: [{ ...emptyTooth(46), pd: [3, 5, 4, null, 2, 3], recession: [0, 1, 0, null, -1, 0], bleeding: [false, true, false, false, false, false] }], note: null };
    const previousPerio: PerioExam = { visitId: 'old', date: '2026-11-21', doctorName: 'Dr. Nada Karim', chart, summary: summarize(chart) };
    mockApi({
      'GET /api/visits/v1': visitDetail({
        chartEvents: [ev({}), ev({ condition: 'filling', surfaces: 'MO', status: 'planned', material: 'Composite', label: 'Filling (MO, Composite), planned' })],
        previousPerio,
      }),
    });
    renderApp('/doctor/visits/v1/chart', fakeSession('Doctor'));
    const panel = await screen.findByRole('region', { name: 'Inside tooth 46' });
    expect(within(panel).getByRole('img', { name: /tooth 46 \(mesio-distal\)/ })).toBeInTheDocument();
    expect(within(panel).getByText('Decay (caries)', { exact: true })).toBeInTheDocument();
    expect(within(panel).getByText('Planned filling (composite)', { exact: true })).toBeInTheDocument();
    expect(within(panel).getByText(/periodontal chart \(Nov 21, 2026\)/)).toBeInTheDocument();
    // No WebGL in this test browser: the diagram is the view, no 3D switch.
    expect(within(panel).queryByRole('button', { name: '3D cut-away' })).not.toBeInTheDocument();

    // Cheek-to-tongue shows the buccal 5 mm pocket; the mesial decay is out of this plane and says so.
    await userEvent.click(within(panel).getByRole('button', { name: 'Cheek to tongue' }));
    expect(within(panel).getByRole('img', { name: /bucco-lingual/ })).toBeInTheDocument();
    expect(within(panel).getByText(/Charted on the mesial surface, not visible in this section/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Show it' }));
    expect(within(panel).getByRole('img', { name: /mesio-distal/ })).toBeInTheDocument();

    // Education mode: the planned filling step by step; keyboard and Escape.
    const open = within(panel).getByRole('button', { name: 'Explain to patient' });
    await userEvent.click(open);
    const dialog = screen.getByRole('dialog', { name: 'Your lower right first molar' });
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus();
    expect(within(dialog).getByRole('heading', { name: 'Today' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('heading', { name: 'Removing the decay' })).toBeInTheDocument();
    expect(within(dialog).getByText('Decay removed, cavity shaped', { exact: true })).toBeInTheDocument();
    await userEvent.keyboard('{ArrowRight}');
    expect(within(dialog).getByRole('heading', { name: 'Placing the filling' })).toBeInTheDocument();
    expect(within(dialog).getByText('Step 3 of 3')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /Your gums/ }));
    expect(within(dialog).getByText(/Deepest reading here: 5 mm \(buccal\)/)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });

  it('offers a plane through a charted root-tip lesion that the current section misses', async () => {
    mockApi({
      'GET /api/visits/v1': visitDetail({
        patient: { id: 'p1', code: 'P-1001', fullName: 'Child Test', dateOfBirth: '2018-05-01', phone: null, email: null },
        chartEvents: [ev({ tooth: 85, condition: 'periapical', surfaces: '', label: 'Periapical lesion' })],
      }),
    });
    renderApp('/doctor/visits/v1/chart', fakeSession('Doctor'));
    const grid = await screen.findByRole('grid', { name: /mixed/i });
    await userEvent.click(within(grid).getByRole('button', { name: /^tooth 85 /i }));
    const panel = await screen.findByRole('region', { name: 'Inside tooth 85' });
    expect(within(panel).getByText('Inflamed area at the root tip', { exact: true })).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Cheek to tongue' }));
    expect(within(panel).queryByText('Inflamed area at the root tip', { exact: true })).not.toBeInTheDocument();
    expect(within(panel).getByText(/The inflamed area at the root tip is not in this section/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Show it' }));
    expect(within(panel).getByText('Inflamed area at the root tip', { exact: true })).toBeInTheDocument();
    expect(within(panel).queryByText(/is not in this section/)).not.toBeInTheDocument();
  });
});
