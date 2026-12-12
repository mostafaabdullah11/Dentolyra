/**
 * Unified dental chart model (Phase 3). Mirrors the server's Clinic.Domain.DentalChart exactly: the same vocabulary,
 * surface rules and replay algorithm. Both implementations are tested against tests/fixtures/chart-replay.json.
 *
 * A chart entry is one condition on one tooth (optionally on surfaces) with a lifecycle status. The chart on a date is a
 * replay of the entries of visits signed up to that date, plus (in a visit) today's draft entries.
 */

export type ChartStatus = 'existing' | 'planned' | 'completed';
export type Scope = 'surface' | 'tooth' | 'optional';
export type ConditionGroup = 'finding' | 'restoration' | 'toothState';
/** How a condition is drawn: pathology (red), restoration (blue; teal when done), absent tooth, or a note. */
export type Mark = 'pathology' | 'restoration' | 'absent' | 'note';

export interface ConditionDef {
  code: string;
  label: string;
  scope: Scope;
  group: ConditionGroup;
  statuses: readonly ChartStatus[];
  materials: readonly string[];
  mark: Mark;
  /** Plain-language explanation for patients (education). Demonstration text: needs dentist review. */
  plain: string;
}

const OBSERVED = ['existing'] as const;
const LIFECYCLE = ['existing', 'planned', 'completed'] as const;
const CROWN_MATERIALS = ['Zirconia', 'Lithium disilicate', 'Metal-ceramic', 'Full metal'];

export const CONDITIONS: readonly ConditionDef[] = [
  { code: 'caries', label: 'Caries', scope: 'surface', group: 'finding', statuses: OBSERVED, materials: [], mark: 'pathology', plain: 'A cavity: tooth decay that has softened part of the tooth. Treated early, it usually needs only a small filling.' },
  { code: 'fracture', label: 'Fracture', scope: 'optional', group: 'finding', statuses: OBSERVED, materials: [], mark: 'pathology', plain: 'A crack or broken piece of tooth. Depending on its depth it may need a filling, a crown or other care.' },
  { code: 'wear', label: 'Wear / erosion', scope: 'surface', group: 'finding', statuses: OBSERVED, materials: [], mark: 'pathology', plain: 'Loss of the outer tooth surface from grinding, acidic food or drinks, or brushing too hard.' },
  { code: 'periapical', label: 'Periapical lesion', scope: 'tooth', group: 'finding', statuses: OBSERVED, materials: [], mark: 'pathology', plain: 'An area of inflammation or infection at the tip of the root, usually seen on an X-ray.' },
  { code: 'watch', label: 'Watch', scope: 'optional', group: 'finding', statuses: OBSERVED, materials: [], mark: 'note', plain: 'Something the dentist wants to check again at a later visit. No treatment is needed now.' },
  { code: 'other', label: 'Other finding', scope: 'optional', group: 'finding', statuses: OBSERVED, materials: [], mark: 'note', plain: 'A finding noted by the dentist. Ask them to explain what it means for you.' },
  { code: 'filling', label: 'Filling', scope: 'surface', group: 'restoration', statuses: LIFECYCLE, materials: ['Composite', 'Amalgam', 'Glass ionomer', 'Temporary'], mark: 'restoration', plain: 'A filling replaces the part of the tooth lost to decay or damage and seals it.' },
  { code: 'sealant', label: 'Fissure sealant', scope: 'surface', group: 'restoration', statuses: LIFECYCLE, materials: [], mark: 'restoration', plain: 'A thin protective coating painted into the grooves of a back tooth to help prevent decay.' },
  { code: 'crown', label: 'Crown', scope: 'tooth', group: 'restoration', statuses: LIFECYCLE, materials: ['Zirconia', 'Lithium disilicate', 'Metal-ceramic', 'Full metal', 'Temporary'], mark: 'restoration', plain: 'A cap that covers the whole visible tooth to protect and strengthen it.' },
  { code: 'veneer', label: 'Veneer', scope: 'tooth', group: 'restoration', statuses: LIFECYCLE, materials: ['Ceramic', 'Composite'], mark: 'restoration', plain: 'A thin shell bonded to the front of a tooth to improve its shape or colour.' },
  { code: 'rct', label: 'Root canal treatment', scope: 'tooth', group: 'restoration', statuses: LIFECYCLE, materials: [], mark: 'restoration', plain: 'The inflamed or infected pulp inside the tooth is removed and the root canals are cleaned and sealed.' },
  { code: 'implant', label: 'Implant', scope: 'tooth', group: 'restoration', statuses: LIFECYCLE, materials: [], mark: 'restoration', plain: 'A small titanium or ceramic post placed in the jaw that replaces a missing root and holds a crown.' },
  { code: 'abutment', label: 'Bridge abutment', scope: 'tooth', group: 'restoration', statuses: LIFECYCLE, materials: CROWN_MATERIALS, mark: 'restoration', plain: 'A tooth that holds one end of a bridge, which replaces a missing tooth next to it.' },
  { code: 'pontic', label: 'Bridge pontic', scope: 'tooth', group: 'restoration', statuses: LIFECYCLE, materials: CROWN_MATERIALS, mark: 'restoration', plain: 'The false tooth of a bridge that fills the gap of a missing tooth.' },
  { code: 'extraction', label: 'Extraction', scope: 'tooth', group: 'restoration', statuses: ['planned', 'completed'], materials: [], mark: 'absent', plain: 'Removing a tooth that cannot be saved or that causes problems.' },
  { code: 'missing', label: 'Missing', scope: 'tooth', group: 'toothState', statuses: OBSERVED, materials: [], mark: 'absent', plain: 'This tooth is not present.' },
  { code: 'unerupted', label: 'Unerupted / impacted', scope: 'tooth', group: 'toothState', statuses: OBSERVED, materials: [], mark: 'note', plain: 'This tooth has not come through the gum, or is blocked from doing so.' },
];

export const conditionDef = (code: string) => CONDITIONS.find((c) => c.code === code);

export const STATUS_LABEL: Record<ChartStatus, string> = { existing: 'Existing', planned: 'Planned', completed: 'Done' };

export const SURFACE_ORDER = 'MODBLC';
export const isValidTooth = (t: number) => {
  const q = Math.floor(t / 10);
  const p = t % 10;
  return (q >= 1 && q <= 4 && p >= 1 && p <= 8) || (q >= 5 && q <= 8 && p >= 1 && p <= 5);
};
export const isAnterior = (tooth: number) => tooth % 10 <= 3;
const isUpper = (tooth: number) => [1, 2, 5, 6].includes(Math.floor(tooth / 10));

/** Letters in canonical order without duplicates (I→O, F→B, P→L), or null when a letter is not a surface. */
export function normalizeSurfaces(s: string | null | undefined): string | null {
  if (!s?.trim()) return '';
  const set = new Set([...s.toUpperCase().replace(/I/g, 'O').replace(/F/g, 'B').replace(/P/g, 'L')].filter((c) => c.trim()));
  if ([...set].some((c) => !SURFACE_ORDER.includes(c))) return null;
  return [...SURFACE_ORDER].filter((c) => set.has(c)).join('');
}

export const displaySurfaces = (tooth: number, s: string) => (isAnterior(tooth) ? s.replace('O', 'I') : s);

export function surfaceName(tooth: number, letter: string) {
  switch (letter) {
    case 'M': return 'Mesial';
    case 'O': return isAnterior(tooth) ? 'Incisal' : 'Occlusal';
    case 'D': return 'Distal';
    case 'B': return isAnterior(tooth) ? 'Labial' : 'Buccal';
    case 'L': return isUpper(tooth) ? 'Palatal' : 'Lingual';
    default: return 'Cervical';
  }
}

/** The readable text the server stores ("Filling (MO, Composite), done"). */
export function describe(tooth: number, code: string, surfaces: string, status: ChartStatus, material?: string | null, otherText?: string | null) {
  const def = conditionDef(code);
  const name = code === 'other' && otherText?.trim() ? otherText.trim() : (def?.label ?? code);
  const detail = [displaySurfaces(tooth, surfaces), material ?? ''].filter(Boolean);
  const text = detail.length ? `${name} (${detail.join(', ')})` : name;
  return status === 'planned' ? `${text}, planned` : status === 'completed' ? `${text}, done` : text;
}

/** Client-side mirror of the server validation (the server remains the authority). */
export function validateEntry(tooth: number, code: string, surfaces: string, status: ChartStatus, material?: string | null, otherText?: string | null): string | null {
  const def = conditionDef(code);
  if (!isValidTooth(tooth)) return 'Use an FDI tooth number (permanent 11–48 or primary 51–85).';
  if (!def) return 'Choose a listed chart condition.';
  const s = normalizeSurfaces(surfaces);
  if (s === null) return 'Surfaces are M, O (or I), D, B, L and C.';
  if (def.scope === 'surface' && !s) return `${def.label} needs at least one surface.`;
  if (def.scope === 'tooth' && s) return `${def.label} applies to the whole tooth, not to surfaces.`;
  if (!def.statuses.includes(status)) return `${def.label} cannot be ${status}.`;
  if (material && !def.materials.includes(material)) return `Choose a listed material for ${def.label.toLowerCase()}.`;
  if (code === 'other' && !otherText?.trim()) return 'Describe the finding.';
  if ((otherText?.length ?? 0) > 80) return 'The finding is limited to 80 characters.';
  return null;
}

/** The chart condition a treatment procedure produces (same keyword rules as the server), or null. */
export function conditionForProcedure(procedure: string | null | undefined): string | null {
  const p = (procedure ?? '').toLowerCase();
  if (['assessment', 'evaluation', 'planning', 'review'].some((w) => p.includes(w))) return null;
  if (p.includes('extraction')) return 'extraction';
  if (p.includes('implant')) return 'implant';
  if (p.includes('root canal') || p.includes('endodont') || p.includes('pulpectomy')) return 'rct';
  if (p.includes('crown')) return 'crown';
  if (p.includes('veneer')) return 'veneer';
  if (p.includes('sealant')) return 'sealant';
  if (['restoration', 'filling', 'composite', 'amalgam'].some((w) => p.includes(w))) return 'filling';
  return null;
}

/* ---------------- Replay ---------------- */

export interface ChartEvent {
  tooth: number;
  condition: string;
  surfaces: string;
  status: ChartStatus;
  material?: string | null;
  label: string;
  date: string;
  visitId: string;
  note?: string | null;
  detail?: string | null;
  doctor?: string;
  /** True for today's unsigned draft entries. */
  draft?: boolean;
}

export interface ActiveCondition {
  condition: string;
  surfaces: string;
  status: ChartStatus;
  material?: string | null;
  label: string;
  since: string;
  visitId: string;
  draft?: boolean;
}

export type ChartState = Map<number, ActiveCondition[]>;

const minus = (a: string, b: string) => [...a].filter((c) => !b.includes(c)).join('');
const overlaps = (a: string, b: string) => !a || !b || [...a].some((c) => b.includes(c));
const REPLACES = new Set(['missing', 'implant', 'pontic']);

function subtract(list: ActiveCondition[], surfaces: string, applies: (a: ActiveCondition) => boolean) {
  for (let i = list.length - 1; i >= 0; i--) {
    const a = list[i]!;
    if (!applies(a) || !overlaps(a.surfaces, surfaces)) continue;
    const rest = a.surfaces ? minus(a.surfaces, surfaces) : '';
    if (!rest) list.splice(i, 1);
    else list[i] = { ...a, surfaces: rest };
  }
}

const removeAll = (list: ActiveCondition[], pred: (a: ActiveCondition) => boolean) => {
  for (let i = list.length - 1; i >= 0; i--) if (pred(list[i]!)) list.splice(i, 1);
};

/** Rebuilds the chart from events in signing order. Identical rules to DentalChart.Replay (C#); see its documentation. */
export function replay(events: readonly ChartEvent[]): ChartState {
  const chart: ChartState = new Map();
  for (const e of events) {
    let list = chart.get(e.tooth);
    if (!list) chart.set(e.tooth, (list = []));
    const entry: ActiveCondition = { condition: e.condition, surfaces: e.surfaces, status: e.status, material: e.material ?? null, label: e.label, since: e.date, visitId: e.visitId, draft: e.draft };
    if (e.status === 'planned') {
      removeAll(list, (a) => a.status === 'planned' && a.condition === e.condition && a.surfaces === e.surfaces);
      list.push(entry);
      continue;
    }
    removeAll(list, (a) => a.status === 'planned' && a.condition === e.condition && overlaps(a.surfaces, e.surfaces));
    const toothGone = (e.condition === 'extraction' && e.status === 'completed') || e.condition === 'missing';
    if (toothGone) list.length = 0;
    else if (REPLACES.has(e.condition)) removeAll(list, (a) => a.status !== 'planned');
    else if (e.condition === 'crown') removeAll(list, (a) => a.status !== 'planned' && ['caries', 'filling', 'veneer', 'fracture', 'crown'].includes(a.condition));
    else if (e.condition === 'filling' || e.condition === 'sealant') subtract(list, e.surfaces, (a) => a.status !== 'planned' && ['caries', 'filling', 'sealant'].includes(a.condition));
    else if (e.condition === 'other') removeAll(list, (a) => a.condition === 'other' && a.label === e.label);
    else if (e.surfaces) subtract(list, e.surfaces, (a) => a.status !== 'planned' && a.condition === e.condition);
    else removeAll(list, (a) => a.status !== 'planned' && a.condition === e.condition);
    list.push(entry);
  }
  for (const [tooth, list] of chart) if (!list.length) chart.delete(tooth);
  return new Map([...chart.entries()].sort((a, b) => a[0] - b[0]));
}

export interface DraftChartEntry {
  tooth: number;
  finding: string;
  note: string;
  condition?: string;
  surfaces?: string;
  status?: ChartStatus;
  material?: string | null;
  detail?: string | null;
}

/** Today's draft entries as events appended after the signed history. */
export function draftEvents(entries: readonly DraftChartEntry[], date: string, visitId: string): ChartEvent[] {
  return entries.map((f) => ({
    tooth: f.tooth,
    condition: f.condition ?? 'other',
    surfaces: f.surfaces ?? '',
    status: f.status ?? 'existing',
    material: f.material ?? null,
    label: f.finding,
    detail: f.detail ?? (f.condition && f.condition !== 'other' ? null : f.finding),
    note: f.note,
    date,
    visitId,
    draft: true,
  }));
}

/** The latest state of signed history up to and including a date (yyyy-mm-dd). */
export const stateOn = (events: readonly ChartEvent[], date: string) => replay(events.filter((e) => e.date <= date));

const key = (a: ActiveCondition) => `${a.condition}|${a.surfaces}|${a.status}|${a.material ?? ''}|${a.condition === 'other' ? a.label : ''}`;

export interface ToothChange {
  tooth: number;
  added: ActiveCondition[];
  removed: ActiveCondition[];
}

/** What changed between two chart states, per tooth (for comparison over time). */
export function diffCharts(before: ChartState, after: ChartState): ToothChange[] {
  const teeth = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => a - b);
  const out: ToothChange[] = [];
  for (const tooth of teeth) {
    const b = before.get(tooth) ?? [];
    const a = after.get(tooth) ?? [];
    const bk = new Set(b.map(key));
    const ak = new Set(a.map(key));
    const added = a.filter((x) => !bk.has(key(x)));
    const removed = b.filter((x) => !ak.has(key(x)));
    if (added.length || removed.length) out.push({ tooth, added, removed });
  }
  return out;
}

/* ---------------- Drawing helpers (shared by 2D and 3D) ---------------- */

export type Paint = 'pathology' | 'restoration' | 'done' | 'note' | null;

/** How one surface of a tooth is drawn: base fill and whether planned work covers it. */
export interface SurfacePaint {
  fill: Paint;
  planned: boolean;
}

const coversSurface = (a: ActiveCondition, letter: string) => {
  const def = conditionDef(a.condition);
  if (!def || def.scope === 'tooth') return false;
  return a.surfaces ? a.surfaces.includes(letter) : def.scope === 'surface'; // unspecified surfaces = whole tooth (older records)
};

function paintOf(a: ActiveCondition): Paint {
  const mark = conditionDef(a.condition)?.mark;
  if (mark === 'pathology') return 'pathology';
  if (mark === 'restoration') return a.status === 'completed' ? 'done' : 'restoration';
  if (mark === 'note') return 'note';
  return null;
}

const PRIORITY: Record<Exclude<Paint, null>, number> = { pathology: 4, done: 3, restoration: 2, note: 1 };

export function surfacePaint(list: readonly ActiveCondition[], letter: string): SurfacePaint {
  let fill: Paint = null;
  let planned = false;
  for (const a of list) {
    if (!coversSurface(a, letter)) continue;
    if (a.status === 'planned') {
      planned = true;
      continue;
    }
    const p = paintOf(a);
    if (p && (!fill || PRIORITY[p] > PRIORITY[fill])) fill = p;
  }
  return { fill, planned };
}

export interface ToothSummary {
  absent: boolean;
  /** Extraction planned. */
  extractionPlanned: boolean;
  crown: Paint | null;
  crownPlanned: boolean;
  rct: Paint | null;
  rctPlanned: boolean;
  implant: Paint | null;
  implantPlanned: boolean;
  pontic: boolean;
  periapical: boolean;
  unerupted: boolean;
  /** Any finding needing attention. */
  pathology: boolean;
}

export function summarizeTooth(list: readonly ActiveCondition[]): ToothSummary {
  const find = (code: string, planned: boolean) => list.find((a) => a.condition === code && (a.status === 'planned') === planned);
  const paint = (code: string) => {
    const a = find(code, false);
    return a ? paintOf(a) : null;
  };
  return {
    absent: list.some((a) => (a.condition === 'missing' || (a.condition === 'extraction' && a.status === 'completed'))),
    extractionPlanned: !!find('extraction', true),
    crown: paint('crown') ?? paint('abutment') ?? paint('veneer'),
    crownPlanned: !!(find('crown', true) || find('abutment', true) || find('veneer', true)),
    rct: paint('rct'),
    rctPlanned: !!find('rct', true),
    implant: paint('implant'),
    implantPlanned: !!find('implant', true),
    pontic: list.some((a) => a.condition === 'pontic' && a.status !== 'planned'),
    periapical: list.some((a) => a.condition === 'periapical'),
    unerupted: list.some((a) => a.condition === 'unerupted'),
    pathology: list.some((a) => conditionDef(a.condition)?.mark === 'pathology'),
  };
}
