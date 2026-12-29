/**
 * Six-site periodontal chart (Phase 3c): the client half of src/Clinic.Domain/Periodontal.cs.
 *
 * Sites per tooth, in stored order: DB, B, MB, DL, L, ML ("lingual" is palatal on upper teeth). Recession is the
 * gingival margin's distance from the cemento-enamel junction: positive = apical to it, negative = coronal. CAL is
 * PD + recession, only where both were recorded. The summary is checked against tests/fixtures/perio-summary.json by
 * both implementations, so the figures in the visit and on the server never disagree.
 *
 * Figures only: nothing here derives a diagnosis, stage or grade.
 */
import { known } from '../../i18n/text';
import type { PerioChart, PerioExam, PerioSummary, PerioTooth } from '../../data/endpoints';
import { replay, summarizeTooth, type ChartEvent } from '../chart/chartModel';

export type { PerioChart, PerioExam, PerioSummary, PerioTooth };

export const SITES = ['DB', 'B', 'MB', 'DL', 'L', 'ML'] as const;
export const INTERDENTAL = [0, 2, 3, 5];
export const MAX_PD = 15;
export const MIN_REC = -10;
export const MAX_REC = 15;
export const MAX_NOTE = 500;

export const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
export const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
/** Chart order (same as the server's Fdi.Adult). */
export const ADULT = [...UPPER, ...LOWER];

export type Arch = 'upper' | 'lower';
export type Side = 'buccal' | 'lingual';
export type Field = 'pd' | 'rec';

export const isUpper = (tooth: number) => Math.floor(tooth / 10) === 1 || Math.floor(tooth / 10) === 2;
export const archOf = (tooth: number): Arch => (isUpper(tooth) ? 'upper' : 'lower');
export const sideOf = (site: number): Side => (site < 3 ? 'buccal' : 'lingual');
export const archTeeth = (arch: Arch) => (arch === 'upper' ? UPPER : LOWER);
/** "Palatal" on the upper arch, "lingual" on the lower. */
export const sideLabel = (arch: Arch, side: Side) => (side === 'buccal' ? 'Buccal' : arch === 'upper' ? 'Palatal' : 'Lingual');

export function siteName(tooth: number, site: number) {
  const names = isUpper(tooth)
    ? ['distobuccal', 'buccal', 'mesiobuccal', 'distopalatal', 'palatal', 'mesiopalatal']
    : ['distobuccal', 'buccal', 'mesiobuccal', 'distolingual', 'lingual', 'mesiolingual'];
  return known(names[site]!);
}

/**
 * Furcation entrances recorded for a tooth: upper molars buccal, mesiopalatal and distopalatal; lower molars buccal
 * and lingual; upper first premolars mesial and distal. Primary teeth: none.
 */
export function furcationSites(tooth: number): string[] {
  const q = Math.floor(tooth / 10);
  const p = tooth % 10;
  if (q < 1 || q > 4 || p < 1 || p > 8) return [];
  const upper = q <= 2;
  if (p >= 6) return upper ? ['B', 'MP', 'DP'] : ['B', 'L'];
  if (p === 4 && upper) return ['M', 'D'];
  return [];
}

export const FURCATION_NAMES: Record<string, string> = { B: 'buccal', L: 'lingual', MP: 'mesiopalatal', DP: 'distopalatal', M: 'mesial', D: 'distal' };

/** Side a furcation entrance is drawn on (premolar entrances are probed from the palatal side). */
export const furcationSide = (code: string): Side => (code === 'B' ? 'buccal' : 'lingual');

/** The entrance nearest to a site, if the tooth has furcations (used by the F key). */
export function furcationAt(tooth: number, site: number): number | null {
  const codes = furcationSites(tooth);
  if (!codes.length) return null;
  const want = codes.length === 2 && codes[0] === 'M' ? (site === 2 || site === 5 ? 'M' : 'D') : site < 3 ? 'B' : codes.length === 2 ? 'L' : site === 3 ? 'DP' : 'MP';
  const i = codes.indexOf(want);
  return i >= 0 ? i : null;
}

export const emptyTooth = (tooth: number): PerioTooth => ({
  tooth,
  pd: [null, null, null, null, null, null],
  recession: [null, null, null, null, null, null],
  bleeding: [false, false, false, false, false, false],
  suppuration: [false, false, false, false, false, false],
  plaque: [false, false, false, false, false, false],
  mobility: null,
  furcation: [],
});

export const emptyChart = (): PerioChart => ({ teeth: [], note: null });

export const order = (tooth: number) => {
  const i = ADULT.indexOf(tooth);
  return i >= 0 ? i : 100 + tooth;
};

export function hasData(t: PerioTooth) {
  return (
    t.pd.some((v) => v != null) || t.recession.some((v) => v != null) || t.bleeding.some(Boolean) || t.suppuration.some(Boolean) ||
    t.plaque.some(Boolean) || t.mobility != null || t.furcation.some((v) => v != null)
  );
}

/** Same as the server's Perio.Clean: drops teeth with nothing recorded, sorts in chart order, trims the note; null when empty. */
export function cleanChart(chart: PerioChart | null | undefined): PerioChart | null {
  if (!chart) return null;
  const teeth = chart.teeth
    .map((t) => ({ ...t, furcation: t.furcation.some((v) => v != null) ? t.furcation : [] }))
    .filter(hasData)
    .sort((a, b) => order(a.tooth) - order(b.tooth));
  const note = chart.note?.trim() ? chart.note.trim() : null;
  return teeth.length === 0 && note == null ? null : { teeth, note };
}

export const chartIsEmpty = (chart: PerioChart | null | undefined) => cleanChart(chart) == null;

/** CAL at a site: PD + recession, never below 0; null unless both were recorded. */
export function cal(t: PerioTooth, site: number): number | null {
  const pd = t.pd[site];
  const rec = t.recession[site];
  return pd != null && rec != null ? Math.max(0, pd + rec) : null;
}

/** Rounds like the server (half away from zero; inputs here are never negative). */
const round1 = (sum: number, n: number) => Math.round((sum * 10) / n) / 10;
const pct = (count: number, n: number) => Math.round((count * 100) / n);

export function summarize(chart: PerioChart | null | undefined): PerioSummary {
  const teeth = chart?.teeth ?? [];
  let probed = 0, pdSum = 0, calSites = 0, calSum = 0, pd4 = 0, pd6 = 0, bleeding = 0, plaque = 0, suppuration = 0;
  let maxPd: number | null = null;
  let maxCal: number | null = null;
  for (const t of teeth)
    for (let s = 0; s < 6; s++) {
      if (t.suppuration[s]) suppuration++;
      const pd = t.pd[s];
      if (pd == null) continue;
      probed++;
      pdSum += pd;
      if (pd >= 4) pd4++;
      if (pd >= 6) pd6++;
      if (t.bleeding[s]) bleeding++;
      if (t.plaque[s]) plaque++;
      if (maxPd == null || pd > maxPd) maxPd = pd;
      const c = cal(t, s);
      if (c == null) continue;
      calSites++;
      calSum += c;
      if (INTERDENTAL.includes(s) && (maxCal == null || c > maxCal)) maxCal = c;
    }
  return {
    teeth: teeth.length,
    sitesProbed: probed,
    meanPd: probed === 0 ? null : round1(pdSum, probed),
    meanCal: calSites === 0 ? null : round1(calSum, calSites),
    pd4Plus: pd4,
    pd6Plus: pd6,
    bleedingPercent: probed === 0 ? null : pct(bleeding, probed),
    plaquePercent: probed === 0 ? null : pct(plaque, probed),
    suppurationSites: suppuration,
    maxPd,
    maxInterdentalCal: maxCal,
    mobileTeeth: teeth.filter((t) => (t.mobility ?? 0) > 0).length,
    furcationTeeth: teeth.filter((t) => t.furcation.some((v) => (v ?? 0) > 0)).length,
  };
}

export const plural = (n: number, one: string, many: string) => known(`${n} ${n === 1 ? one : many}`);

/** One line for the SOAP note and the timeline (identical to the server's Perio.SummaryLine). */
export function summaryLine(s: PerioSummary): string {
  const parts = [`${plural(s.teeth, 'tooth', 'teeth')}, ${plural(s.sitesProbed, 'site', 'sites')} probed`];
  if (s.bleedingPercent != null) parts.push(`bleeding on probing ${s.bleedingPercent}%`);
  if (s.plaquePercent != null && s.plaquePercent > 0) parts.push(`plaque ${s.plaquePercent}%`);
  if (s.sitesProbed > 0) parts.push(s.pd4Plus === 0 ? 'no pocket ≥4 mm' : `pockets ≥4 mm at ${plural(s.pd4Plus, 'site', 'sites')}${s.pd6Plus > 0 ? ` (≥6 mm at ${s.pd6Plus})` : ''}`);
  if (s.maxPd != null && s.pd4Plus > 0) parts.push(`deepest ${s.maxPd} mm`);
  if (s.maxInterdentalCal != null && s.maxInterdentalCal > 0) parts.push(`max interdental CAL ${s.maxInterdentalCal} mm`);
  if (s.suppurationSites > 0) parts.push(`suppuration at ${plural(s.suppurationSites, 'site', 'sites')}`);
  if (s.mobileTeeth > 0) parts.push(`mobility on ${plural(s.mobileTeeth, 'tooth', 'teeth')}`);
  if (s.furcationTeeth > 0) parts.push(`furcation involvement on ${plural(s.furcationTeeth, 'tooth', 'teeth')}`);
  return parts.join('; ');
}

/* ---------------- Comparison ---------------- */

/** A change of at least this many mm at a site is highlighted (beyond the usual ±1 mm probing variability). */
export const CHANGE_MM = 2;

export interface SiteChange {
  tooth: number;
  site: number;
  /** Current minus previous (positive = deeper / more attachment lost). */
  pd: number | null;
  cal: number | null;
}

export interface Comparison {
  /** Sites probed in both exams. */
  compared: number;
  deeper: number;
  shallower: number;
  /** Sites with CAL in both exams that lost / gained ≥ CHANGE_MM. */
  calWorse: number;
  calBetter: number;
  /** Change per site, keyed "tooth:site". */
  sites: Map<string, SiteChange>;
}

export const siteKey = (tooth: number, site: number) => `${tooth}:${site}`;

export function compare(previous: PerioChart | null | undefined, current: PerioChart | null | undefined): Comparison {
  const result: Comparison = { compared: 0, deeper: 0, shallower: 0, calWorse: 0, calBetter: 0, sites: new Map() };
  if (!previous || !current) return result;
  const before = new Map(previous.teeth.map((t) => [t.tooth, t]));
  for (const t of current.teeth) {
    const p = before.get(t.tooth);
    if (!p) continue;
    for (let s = 0; s < 6; s++) {
      const now = t.pd[s];
      const then = p.pd[s];
      if (now == null || then == null) continue;
      result.compared++;
      const pd = now - then;
      const c1 = cal(t, s);
      const c0 = cal(p, s);
      const dc = c1 != null && c0 != null ? c1 - c0 : null;
      if (pd >= CHANGE_MM) result.deeper++;
      if (pd <= -CHANGE_MM) result.shallower++;
      if (dc != null && dc >= CHANGE_MM) result.calWorse++;
      if (dc != null && dc <= -CHANGE_MM) result.calBetter++;
      result.sites.set(siteKey(t.tooth, s), { tooth: t.tooth, site: s, pd, cal: dc });
    }
  }
  return result;
}

/* ---------------- BPE guidance ---------------- */

/**
 * What the British Society of Periodontology's BPE guidance (2019) suggests for the recorded codes. Guidance shown to
 * the clinician, never a rule: the clinician decides what to chart.
 */
export function bpeGuidance(bpe: readonly string[]): { level: 'full' | 'sextant'; text: string } | null {
  const max = Math.max(-1, ...bpe.map((c) => (c && c !== 'X' ? Number.parseInt(c, 10) : -1)));
  const furcation = bpe.some((c) => c.endsWith('*'));
  if (max >= 4) return { level: 'full', text: `BPE code 4 recorded. BSP guidance (2019): a full six-point chart of the whole dentition${furcation ? ', with furcations (* recorded)' : ''}.` };
  if (max === 3)
    return { level: 'sextant', text: `BPE code 3 recorded. BSP guidance (2019): after initial therapy, a six-point chart of the sextant(s) with code 3${furcation ? ', with furcations (* recorded)' : ''}.` };
  return null;
}

/* ---------------- Teeth that can be probed ---------------- */

/** Teeth that are not there to probe according to the dental chart: missing, extracted, pontics and unerupted teeth. */
export function absentTeeth(events: readonly ChartEvent[]): Set<number> {
  const out = new Set<number>();
  for (const [tooth, list] of replay(events)) {
    const s = summarizeTooth(list);
    if (s.absent || s.pontic || s.unerupted) out.add(tooth);
  }
  return out;
}

/* ---------------- Editing ---------------- */

export interface SiteRef {
  tooth: number;
  site: number;
}

export interface Cursor extends SiteRef {
  field: Field;
}

const sameSite = (a: SiteRef, b: SiteRef) => a.tooth === b.tooth && a.site === b.site;

/** Site indices of a tooth on one side, left to right as drawn (patient's right on the viewer's left). */
export function displaySites(tooth: number, side: Side): number[] {
  const q = Math.floor(tooth / 10);
  const right = q === 1 || q === 4;
  const sites = side === 'buccal' ? [0, 1, 2] : [3, 4, 5];
  return right ? sites : sites.reverse();
}

/** Every site in the left-to-right order of its row (one row per arch side). */
export function rowSites(arch: Arch, side: Side, absent: ReadonlySet<number>): SiteRef[] {
  return archTeeth(arch)
    .filter((t) => !absent.has(t))
    .flatMap((tooth) => displaySites(tooth, side).map((site) => ({ tooth, site })));
}

/**
 * The probing walk: upper buccal left to right, upper palatal back, lower lingual left to right, lower buccal back.
 * Absent teeth are skipped.
 */
export function snake(absent: ReadonlySet<number>): SiteRef[] {
  return [
    ...rowSites('upper', 'buccal', absent),
    ...rowSites('upper', 'lingual', absent).reverse(),
    ...rowSites('lower', 'lingual', absent),
    ...rowSites('lower', 'buccal', absent).reverse(),
  ];
}

function step(cursor: Cursor, absent: ReadonlySet<number>, by: 1 | -1): Cursor {
  const walk = snake(absent);
  const i = walk.findIndex((s) => sameSite(s, cursor));
  const next = walk[Math.min(walk.length - 1, Math.max(0, i + by))];
  return next ? { ...next, field: cursor.field } : cursor;
}

/** Rows of an arch from top to bottom as drawn: the outer side's recession, its depths, the inner depths, the inner recession. */
function verticalRows(arch: Arch): { side: Side; field: Field }[] {
  const [outer, inner]: Side[] = arch === 'upper' ? ['buccal', 'lingual'] : ['lingual', 'buccal'];
  return [
    { side: outer, field: 'rec' },
    { side: outer, field: 'pd' },
    { side: inner, field: 'pd' },
    { side: inner, field: 'rec' },
  ];
}

/** Moves the cursor as drawn: left/right along its row, up/down across rows (and between the arches). */
export function move(cursor: Cursor, dir: 'left' | 'right' | 'up' | 'down' | 'home' | 'end', absent: ReadonlySet<number>): Cursor {
  const arch = archOf(cursor.tooth);
  const side = sideOf(cursor.site);
  if (dir === 'left' || dir === 'right' || dir === 'home' || dir === 'end') {
    const row = rowSites(arch, side, absent);
    const i = row.findIndex((s) => sameSite(s, cursor));
    const j = dir === 'home' ? 0 : dir === 'end' ? row.length - 1 : i + (dir === 'right' ? 1 : -1);
    const next = row[Math.min(row.length - 1, Math.max(0, j))];
    return next ? { ...next, field: cursor.field } : cursor;
  }
  let rows = verticalRows(arch);
  let r = rows.findIndex((x) => x.side === side && x.field === cursor.field) + (dir === 'down' ? 1 : -1);
  let targetArch = arch;
  if (r < 0 || r >= rows.length) {
    targetArch = arch === 'upper' ? 'lower' : 'upper';
    if ((dir === 'down') !== (arch === 'upper')) return cursor; // nothing above the upper arch or below the lower
    rows = verticalRows(targetArch);
    r = dir === 'down' ? 0 : rows.length - 1;
  }
  const target = rows[r]!;
  // Same position along the arch: the same column (tooth index) and the same distal / middle / mesial site.
  const column = archTeeth(arch).indexOf(cursor.tooth);
  const kind = cursor.site % 3;
  const teeth = archTeeth(targetArch);
  const candidates = teeth.map((t, i) => ({ t, d: Math.abs(i - column) })).filter((x) => !absent.has(x.t)).sort((a, b) => a.d - b.d);
  const tooth = candidates[0]?.t;
  if (tooth == null) return cursor;
  return { tooth, site: (target.side === 'buccal' ? 0 : 3) + kind, field: target.field };
}

const withTooth = (chart: PerioChart, tooth: number, change: (t: PerioTooth) => PerioTooth): PerioChart => {
  const existing = chart.teeth.find((t) => t.tooth === tooth);
  const updated = change(existing ? { ...existing } : emptyTooth(tooth));
  const teeth = existing ? chart.teeth.map((t) => (t.tooth === tooth ? updated : t)) : [...chart.teeth, updated].sort((a, b) => order(a.tooth) - order(b.tooth));
  return { ...chart, teeth };
};

const setAt = <T,>(list: readonly T[], i: number, v: T) => list.map((x, j) => (j === i ? v : x));

export function setValue(chart: PerioChart, at: Cursor, value: number | null): PerioChart {
  return withTooth(chart, at.tooth, (t) => (at.field === 'pd' ? { ...t, pd: setAt(t.pd, at.site, value) } : { ...t, recession: setAt(t.recession, at.site, value) }));
}

export type Mark = 'bleeding' | 'plaque' | 'suppuration';

export function toggleMark(chart: PerioChart, at: SiteRef, mark: Mark): PerioChart {
  return withTooth(chart, at.tooth, (t) => ({ ...t, [mark]: setAt(t[mark], at.site, !t[mark][at.site]) }));
}

/** Blank → 0 → 1 → 2 → 3 → blank. */
const cycle = (v: number | null) => (v == null ? 0 : v >= 3 ? null : v + 1);

export function cycleMobility(chart: PerioChart, tooth: number): PerioChart {
  return withTooth(chart, tooth, (t) => ({ ...t, mobility: cycle(t.mobility) }));
}

export function cycleFurcation(chart: PerioChart, tooth: number, entrance: number): PerioChart {
  const n = furcationSites(tooth).length;
  if (entrance < 0 || entrance >= n) return chart;
  return withTooth(chart, tooth, (t) => {
    const current = t.furcation.length === n ? t.furcation : Array.from({ length: n }, () => null);
    return { ...t, furcation: setAt(current, entrance, cycle(current[entrance] ?? null)) };
  });
}

export function toothOf(chart: PerioChart | null | undefined, tooth: number): PerioTooth | undefined {
  return chart?.teeth.find((t) => t.tooth === tooth);
}

/** Keyboard entry state: the chart, where the cursor is, the site just entered and a pending "+" (tens) or "-" (sign). */
export interface EntryState {
  chart: PerioChart;
  cursor: Cursor;
  /** The site the last number went into: B, P and S mark it (the clinician sees bleeding after probing it). */
  last: SiteRef | null;
  prefix: '' | '+' | '-';
}

/**
 * Applies one key: a digit fills the site and moves on along the walk; "+" then a digit enters 10–15; "-" then a digit
 * enters a negative recession (margin above the CEJ); Space skips; Backspace steps back and clears; Delete clears;
 * B / P / S toggle bleeding, plaque and suppuration of the site just entered; M and F cycle mobility and the nearest
 * furcation. Returns null for keys it does not handle.
 */
export function applyKey(state: EntryState, key: string, absent: ReadonlySet<number>): EntryState | null {
  const { chart, cursor, last, prefix } = state;
  const target = last ?? cursor;
  if (/^[0-9]$/.test(key)) {
    const d = Number(key);
    const value = prefix === '+' ? 10 + d : prefix === '-' ? -d : d;
    const max = cursor.field === 'pd' ? MAX_PD : MAX_REC;
    const min = cursor.field === 'pd' ? 0 : MIN_REC;
    if (value > max || value < min) return { ...state, prefix: '' };
    return { chart: setValue(chart, cursor, value), cursor: step(cursor, absent, 1), last: { tooth: cursor.tooth, site: cursor.site }, prefix: '' };
  }
  switch (key) {
    case '+':
    case '=':
      return { ...state, prefix: prefix === '+' ? '' : '+' };
    case '-':
      return cursor.field === 'rec' ? { ...state, prefix: prefix === '-' ? '' : '-' } : state;
    case ' ':
    case 'Enter':
      return { ...state, cursor: step(cursor, absent, 1), last: null, prefix: '' };
    case 'Backspace': {
      const back = step(cursor, absent, -1);
      const at = toothOf(chart, cursor.tooth)?.[cursor.field === 'pd' ? 'pd' : 'recession'][cursor.site] != null ? cursor : back;
      return { chart: setValue(chart, at, null), cursor: at, last: null, prefix: '' };
    }
    case 'Delete':
      return { ...state, chart: setValue(chart, cursor, null), last: null, prefix: '' };
    case 'b':
    case 'B':
      return { ...state, chart: toggleMark(chart, target, 'bleeding'), prefix: '' };
    case 'p':
    case 'P':
      return { ...state, chart: toggleMark(chart, target, 'plaque'), prefix: '' };
    case 's':
    case 'S':
      return { ...state, chart: toggleMark(chart, target, 'suppuration'), prefix: '' };
    case 'm':
    case 'M':
      return { ...state, chart: cycleMobility(chart, target.tooth), prefix: '' };
    case 'f':
    case 'F': {
      const entrance = furcationAt(target.tooth, target.site);
      return entrance == null ? state : { ...state, chart: cycleFurcation(chart, target.tooth, entrance), prefix: '' };
    }
  }
  return null;
}

/** First site of the walk (or of a given arch). */
export function firstSite(absent: ReadonlySet<number>, arch?: Arch): Cursor | null {
  const walk = snake(absent).filter((s) => !arch || archOf(s.tooth) === arch);
  return walk[0] ? { ...walk[0], field: 'pd' } : null;
}

/** Readable description of a site for the status line and screen readers. */
export function describeSite(chart: PerioChart | null | undefined, at: SiteRef, previous?: PerioExam | null): string {
  const t = toothOf(chart, at.tooth);
  const parts = [`Tooth ${at.tooth} ${siteName(at.tooth, at.site)}`];
  const pd = t?.pd[at.site];
  const rec = t?.recession[at.site];
  parts.push(pd == null ? 'depth not probed' : `depth ${pd} mm`);
  parts.push(rec == null ? 'recession not recorded' : rec < 0 ? `margin ${-rec} mm above the CEJ` : `recession ${rec} mm`);
  const c = t ? cal(t, at.site) : null;
  if (c != null) parts.push(`CAL ${c} mm`);
  const marks = [t?.bleeding[at.site] && 'bleeding', t?.plaque[at.site] && 'plaque', t?.suppuration[at.site] && 'suppuration'].filter(Boolean);
  if (marks.length) parts.push(marks.join(', '));
  const before = previous ? toothOf(previous.chart, at.tooth)?.pd[at.site] : null;
  if (before != null) parts.push(`previous depth ${before} mm`);
  return parts.join(' · ');
}
