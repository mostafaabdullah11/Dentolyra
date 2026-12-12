import fixture from '../../../../tests/fixtures/chart-replay.json';
import {
  conditionForProcedure,
  describe as describeEntry,
  diffCharts,
  draftEvents,
  normalizeSurfaces,
  replay,
  stateOn,
  summarizeTooth,
  surfacePaint,
  validateEntry,
  type ChartEvent,
  type ChartStatus,
} from '../features/chart/chartModel';

type FixtureEvent = { tooth: number; condition: string; surfaces: string; status: string; material?: string; label?: string };

const toEvents = (events: FixtureEvent[]): ChartEvent[] =>
  events.map((e, i) => ({
    tooth: e.tooth,
    condition: e.condition,
    surfaces: e.surfaces,
    status: e.status as ChartStatus,
    material: e.material ?? null,
    label: e.label ?? e.condition,
    date: `2026-01-${String(i + 1).padStart(2, '0')}`,
    visitId: 'v',
  }));

describe('chart replay — shared golden fixture (same cases as the C# tests)', () => {
  for (const c of fixture.cases) {
    it(c.name, () => {
      const state = replay(toEvents(c.events as FixtureEvent[]));
      const actual = Object.fromEntries(
        [...state.entries()].map(([tooth, list]) => [String(tooth), list.map((a) => `${a.condition}|${a.surfaces}|${a.status}|${a.material ?? ''}|${a.condition === 'other' ? a.label : ''}`)]),
      );
      expect(actual).toEqual(c.expected);
    });
  }
});

describe('chart model', () => {
  it('describes entries like the server and uses incisal for front teeth', () => {
    expect(describeEntry(46, 'filling', 'MO', 'completed', 'Composite')).toBe('Filling (MO, Composite), done');
    expect(describeEntry(11, 'caries', 'MO', 'existing')).toBe('Caries (MI)');
    expect(describeEntry(36, 'crown', '', 'planned')).toBe('Crown, planned');
    expect(describeEntry(21, 'other', 'B', 'existing', null, 'Discoloration')).toBe('Discoloration (B)');
    expect(normalizeSurfaces('dom')).toBe('MOD');
    expect(normalizeSurfaces('I F P')).toBe('OBL');
    expect(normalizeSurfaces('Q')).toBeNull();
  });

  it('validates like the server', () => {
    expect(validateEntry(46, 'caries', 'MO', 'existing')).toBeNull();
    expect(validateEntry(46, 'caries', '', 'existing')).toMatch(/at least one surface/);
    expect(validateEntry(46, 'crown', 'O', 'planned')).toMatch(/whole tooth/);
    expect(validateEntry(46, 'caries', 'O', 'planned')).toMatch(/cannot be planned/);
    expect(validateEntry(46, 'filling', 'O', 'existing', 'Gold leaf')).toMatch(/listed material/);
    expect(validateEntry(46, 'other', '', 'existing', null, ' ')).toMatch(/Describe/);
  });

  it('maps procedures to chart conditions with the server rules', () => {
    expect(conditionForProcedure('Composite restoration')).toBe('filling');
    expect(conditionForProcedure('Root canal treatment')).toBe('rct');
    expect(conditionForProcedure('Simple extraction')).toBe('extraction');
    expect(conditionForProcedure('Crown planning')).toBeNull();
    expect(conditionForProcedure('Cleaning / scaling')).toBeNull();
  });

  it('overlays draft entries on the signed history and diffs two dates', () => {
    const history = toEvents([
      { tooth: 46, condition: 'caries', surfaces: 'MO', status: 'existing' },
      { tooth: 36, condition: 'crown', surfaces: '', status: 'planned' },
    ]);
    const today = draftEvents([{ tooth: 46, condition: 'filling', surfaces: 'MO', status: 'completed', material: 'Composite', finding: 'Filling (MO, Composite), done', note: '' }], '2026-12-12', 'today');
    const now = replay([...history, ...today]);
    expect(now.get(46)!.map((a) => `${a.condition}:${a.draft ? 'today' : a.since}`)).toEqual(['filling:today']);
    const changes = diffCharts(stateOn(history, '2026-01-01'), now);
    expect(changes.map((c) => [c.tooth, c.added.map((a) => a.condition), c.removed.map((a) => a.condition)])).toEqual([
      [36, ['crown'], []],
      [46, ['filling'], ['caries']],
    ]);
  });

  it('paints surfaces and summarizes whole-tooth work', () => {
    const state = replay(
      toEvents([
        { tooth: 46, condition: 'caries', surfaces: 'D', status: 'existing' },
        { tooth: 46, condition: 'filling', surfaces: 'MO', status: 'completed' },
        { tooth: 46, condition: 'filling', surfaces: 'D', status: 'planned' },
        { tooth: 16, condition: 'rct', surfaces: '', status: 'existing' },
        { tooth: 16, condition: 'crown', surfaces: '', status: 'planned' },
        { tooth: 28, condition: 'missing', surfaces: '', status: 'existing' },
      ]),
    );
    expect(surfacePaint(state.get(46)!, 'D')).toEqual({ fill: 'pathology', planned: true });
    expect(surfacePaint(state.get(46)!, 'O')).toEqual({ fill: 'done', planned: false });
    expect(surfacePaint(state.get(46)!, 'B')).toEqual({ fill: null, planned: false });
    const t16 = summarizeTooth(state.get(16)!);
    expect([t16.rct, t16.crown, t16.crownPlanned]).toEqual(['restoration', null, true]);
    expect(summarizeTooth(state.get(28)!).absent).toBe(true);
  });
});
