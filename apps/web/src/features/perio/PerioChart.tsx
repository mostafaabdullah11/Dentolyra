import { ScrollRegion } from '../../components/ui/ScrollRegion';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Button, cx } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { known } from '../../i18n/text';
import { Segmented } from '../../components/ui/Choice';
import { useFocusTrap } from '../../components/ui/useFocusTrap';
import { formatDate } from '../../data/dates';
import {
  applyKey,
  archOf,
  archTeeth,
  cal,
  CHANGE_MM,
  compare,
  cycleFurcation,
  cycleMobility,
  describeSite,
  displaySites,
  emptyChart,
  FURCATION_NAMES,
  furcationSide,
  furcationSites,
  firstSite,
  move,
  plural,
  siteKey,
  siteName,
  sideLabel,
  summarize,
  toggleMark,
  toothOf,
  type Arch,
  type Comparison,
  type Cursor,
  type EntryState,
  type Field,
  type Mark,
  type PerioChart,
  type PerioExam,
  type PerioSummary,
  type Side,
  type SiteRef,
} from './perioModel';

const ROMAN = ['0', 'I', 'II', 'III'];
const SITE_COLUMNS = 48;

type RowKind = 'mobility' | 'furcation' | 'plaque' | 'suppuration' | 'bleeding' | 'cal' | 'rec' | 'pd';
const ROW_LABEL: Record<RowKind, string> = {
  mobility: 'Mobility',
  furcation: 'Furcation',
  plaque: 'Plaque',
  suppuration: 'Pus',
  bleeding: 'Bleeding',
  cal: 'CAL',
  rec: 'Recession',
  pd: 'Depth',
};
const ROW_TITLE: Partial<Record<RowKind, string>> = {
  cal: 'Clinical attachment level = depth + recession (only where recession is recorded)',
  rec: 'Gingival margin to CEJ in mm; negative = margin above the CEJ',
  pd: 'Probing depth in mm',
  suppuration: 'Suppuration',
};

/** Rows nearest the graph first. Mobility is drawn once, on the buccal side. */
function rowsFor(side: Side, position: 'outer' | 'inner'): RowKind[] {
  const near: RowKind[] = ['pd', 'rec', 'cal', 'bleeding', 'suppuration', 'plaque', 'furcation', ...(side === 'buccal' ? (['mobility'] as const) : [])];
  return position === 'outer' ? [...near].reverse() : near;
}

interface Props {
  chart: PerioChart | null;
  /** Omit for a read-only chart. */
  onChange?: (chart: PerioChart) => void;
  /** Earlier exam to compare with. */
  previous?: PerioExam | null;
  /** Teeth that are not there to probe (from the dental chart). */
  absent: ReadonlySet<number>;
  label?: string;
}

/**
 * Six-site periodontal chart: an entry grid per side with the gingival-margin / pocket graph between them, one arch at
 * a time. Keyboard first (digits fill a site and walk on; see applyKey), with an on-screen keypad for tablets. The grid
 * itself is the table view of the graph.
 */
export function PerioChartView({ chart, onChange, previous, absent, label = 'Periodontal chart' }: Props) {
  const editable = !!onChange;
  const data = chart ?? emptyChart();
  const [arch, setArch] = useState<Arch>('upper');
  const [entry, setEntry] = useState<Omit<EntryState, 'chart'>>(() => ({ cursor: firstSite(absent) ?? { tooth: 18, site: 0, field: 'pd' }, last: null, prefix: '' }));
  const [compareOn, setCompareOn] = useState(true);
  const [full, setFull] = useState(false);
  const [hover, setHover] = useState<{ tooth: number; site: number; side: Side; col: number } | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  useFocusTrap(area, full);
  const wantFocus = useRef(false);
  const comparison = useMemo(() => compare(previous?.chart, chart), [previous, chart]);
  const showCompare = !!previous && compareOn;

  const update = (next: Omit<EntryState, 'chart'>, focus = true) => {
    setEntry(next);
    if (archOf(next.cursor.tooth) !== arch) setArch(archOf(next.cursor.tooth));
    wantFocus.current = focus;
  };

  // Full screen closes with Escape.
  useEffect(() => {
    if (!full) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setFull(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);

  // Keep keyboard focus on the cursor cell as it walks (and across arches).
  useEffect(() => {
    if (!wantFocus.current || !editable) return;
    wantFocus.current = false;
    const { tooth, site, field } = entry.cursor;
    sheet.current?.querySelector<HTMLElement>(`[data-cell="${tooth}:${site}:${field}"]`)?.focus();
  }, [entry.cursor, arch, editable]);

  const showArch = (a: Arch) => {
    setArch(a);
    const first = firstSite(absent, a);
    if (first && archOf(entry.cursor.tooth) !== a) setEntry({ cursor: first, last: null, prefix: '' });
  };

  const run = (key: string) => {
    if (!onChange) return;
    const next = applyKey({ chart: data, ...entry }, key, absent);
    if (!next) return false;
    if (next.chart !== data) onChange(next.chart);
    update({ cursor: next.cursor, last: next.last, prefix: next.prefix });
    return true;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!editable || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as HTMLElement).closest('.perio__keypad')) return;
    const dirs: Record<string, 'left' | 'right' | 'up' | 'down' | 'home' | 'end'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Home: 'home', End: 'end' };
    const dir = dirs[e.key];
    if (dir) {
      e.preventDefault();
      update({ cursor: move(entry.cursor, dir, absent), last: null, prefix: '' });
      return;
    }
    if (run(e.key)) e.preventDefault();
  };

  const pick = (cursor: Cursor) => update({ cursor, last: null, prefix: '' });
  const mark = (at: SiteRef, m: Mark) => onChange?.(toggleMark(data, at, m));

  const teeth = archTeeth(arch);
  const [outer, inner]: Side[] = arch === 'upper' ? ['buccal', 'lingual'] : ['lingual', 'buccal'];
  const ctx: GridContext = { arch, teeth, chart: data, absent, editable, entry, showCompare, comparison, previous: previous ?? null, pick, mark, onChange, hoverCol: hover?.col ?? null };

  return (
    <div ref={area} className={cx('perio', full && 'is-full')} role={full ? 'dialog' : 'region'} aria-modal={full || undefined} aria-label={label}>
      <div className="perio__toolbar">
        <Segmented label="Arch" value={arch} onChange={showArch} options={[{ value: 'upper', label: 'Upper arch' }, { value: 'lower', label: 'Lower arch' }]} />
        {previous && (
          <button type="button" className="perio__compare" aria-pressed={compareOn} onClick={() => setCompareOn((v) => !v)}>
            <span className="perio__switch" aria-hidden="true" />
            Compare with {formatDate(previous.date)}
          </button>
        )}
        <Legend previous={showCompare ? previous! : null} />
        <Button variant="ghost" size="sm" icon={<Icon name={full ? 'shrink' : 'expand'} size={16} />} aria-pressed={full} onClick={() => setFull((v) => !v)}>
          {full ? 'Exit full screen' : 'Full screen'}
        </Button>
      </div>

      {editable && <Keypad entry={entry} onKey={(k) => run(k)} />}

      <ScrollRegion guide={<>Scroll sideways to see all teeth.</>} className="perio__scroll" tabIndex={0} role="region" aria-label="Periodontal chart, scrolls sideways">
        <div className="perio__sheet" ref={sheet} onKeyDown={onKeyDown}>
          <p className="perio-side">{sideLabel(arch, outer)}</p>
          <SideGrid ctx={ctx} side={outer} position="outer" />
          <Graph ctx={ctx} side={outer} apicalUp onHover={setHover} hover={hover} />
          <ToothNumbers ctx={ctx} />
          <Graph ctx={ctx} side={inner} apicalUp={false} onHover={setHover} hover={hover} />
          <SideGrid ctx={ctx} side={inner} position="inner" />
          <p className="perio-side">{sideLabel(arch, inner)}</p>
        </div>
      </ScrollRegion>

      {editable && (
        <p className="perio__status" aria-live="polite">
            <strong>{entry.cursor.field === 'pd' ? 'Depth' : 'Recession'}:</strong> {describeSite(data, entry.cursor, showCompare ? previous : null)}
            {entry.prefix && <span className="perio__prefix"> · next digit {entry.prefix === '+' ? 'adds 10' : 'is negative'}</span>}
        </p>
      )}
    </div>
  );
}

interface GridContext {
  arch: Arch;
  teeth: number[];
  chart: PerioChart;
  absent: ReadonlySet<number>;
  editable: boolean;
  entry: Omit<EntryState, 'chart'>;
  showCompare: boolean;
  comparison: Comparison;
  previous: PerioExam | null;
  pick: (c: Cursor) => void;
  mark: (at: SiteRef, m: Mark) => void;
  onChange?: (chart: PerioChart) => void;
  hoverCol: number | null;
}

/** CSS grid column (1-based; column 1 holds the row labels) of a tooth's display position k (0–2). */
const column = (index: number, k: number) => 2 + index * 3 + k;

function SideGrid({ ctx, side, position }: { ctx: GridContext; side: Side; position: 'outer' | 'inner' }) {
  const { arch, editable } = ctx;
  return (
    <div className={cx('perio-grid', `perio-grid--${position}`)} role={editable ? 'grid' : 'table'} aria-label={`${arch === 'upper' ? 'Upper' : 'Lower'} arch, ${sideLabel(arch, side).toLowerCase()} side`}>
      {rowsFor(side, position).map((kind) => (
        <div key={kind} role="row" className={cx('perio-row', `perio-row--${kind}`)}>
          <div role="rowheader" className="perio-row__label" title={ROW_TITLE[kind]}>
            {ROW_LABEL[kind]}
          </div>
          {ctx.teeth.map((tooth, i) =>
            ctx.absent.has(tooth) ? (
              <div key={tooth} role={editable ? 'gridcell' : 'cell'} className="perio-cell perio-cell--absent" style={{ gridColumn: `${column(i, 0)} / span 3` }} aria-label={`Tooth ${tooth} not present`} />
            ) : (
              <ToothCells key={tooth} ctx={ctx} tooth={tooth} index={i} side={side} kind={kind} />
            ),
          )}
        </div>
      ))}
    </div>
  );
}

function ToothCells({ ctx, tooth, index, side, kind }: { ctx: GridContext; tooth: number; index: number; side: Side; kind: RowKind }) {
  const { chart, editable, entry } = ctx;
  const t = toothOf(chart, tooth);
  const cellRole = editable ? 'gridcell' : 'cell';

  if (kind === 'mobility') {
    const v = t?.mobility ?? null;
    return (
      <div role={cellRole} className="perio-cell perio-cell--tooth" style={{ gridColumn: `${column(index, 0)} / span 3` }}>
        {editable ? (
          <button type="button" tabIndex={-1} className="perio-cycle" aria-label={`Tooth ${tooth} mobility: ${v ?? 'not recorded'}`} onClick={() => ctx.onChange?.(cycleMobility(chart, tooth))}>
            {v ?? '·'}
          </button>
        ) : (
          <span aria-label={v == null ? undefined : `Tooth ${tooth} mobility ${v}`}>{v ?? ''}</span>
        )}
      </div>
    );
  }

  if (kind === 'furcation') {
    const codes = furcationSites(tooth);
    const order = displaySites(tooth, side);
    const cells: ReactNode[] = [0, 1, 2].map((k) => {
      const site = order[k]!;
      const code = codes.find((c) => furcationSide(c) === side && furcationPosition(c, side) === site);
      const entrance = code ? codes.indexOf(code) : -1;
      const v = entrance >= 0 && t?.furcation.length === codes.length ? (t.furcation[entrance] ?? null) : null;
      return (
        <div key={k} role={cellRole} className="perio-cell" style={{ gridColumn: column(index, k) }}>
          {code &&
            (editable ? (
              <button
                type="button"
                tabIndex={-1}
                className={cx('perio-cycle perio-furcation', v != null && v > 0 && 'is-involved')}
                aria-label={`Tooth ${tooth} ${known(FURCATION_NAMES[code])} furcation: ${v == null ? 'not recorded' : `grade ${v}`}`}
                onClick={() => ctx.onChange?.(cycleFurcation(chart, tooth, entrance))}
              >
                {v == null ? '△' : ROMAN[v]}
              </button>
            ) : (
              v != null && (
                <span className={cx('perio-furcation', v > 0 && 'is-involved')} aria-label={`Tooth ${tooth} ${known(FURCATION_NAMES[code])} furcation grade ${v}`}>
                  {ROMAN[v]}
                </span>
              )
            ))}
        </div>
      );
    });
    return <>{cells}</>;
  }

  return (
    <>
      {displaySites(tooth, side).map((site, k) => {
        const style = { gridColumn: column(index, k) };
        const at = { tooth, site };
        const name = `${tooth} ${siteName(tooth, site)}`;
        if (kind === 'bleeding' || kind === 'plaque' || kind === 'suppuration') {
          const on = !!t?.[kind][site];
          const what = kind === 'suppuration' ? 'Suppuration' : kind === 'bleeding' ? 'Bleeding' : 'Plaque';
          return (
            <div key={site} role={cellRole} className="perio-cell" style={style}>
              {editable ? (
                <button type="button" tabIndex={-1} aria-pressed={on} aria-label={`${what} at ${name}`} className={cx('perio-dot', `perio-dot--${kind}`, on && 'is-on')} onClick={() => ctx.mark(at, kind)} />
              ) : (
                on && <span role="img" aria-label={`${what} at ${name}`} className={cx('perio-dot', `perio-dot--${kind}`, 'is-on')} />
              )}
            </div>
          );
        }
        if (kind === 'cal') {
          const c = t ? cal(t, site) : null;
          return (
            <div key={site} role={cellRole} className="perio-cell perio-cell--cal" style={style}>
              {c ?? ''}
            </div>
          );
        }
        // Depth or recession: the cells the keyboard walks.
        const field: Field = kind;
        const v = field === 'pd' ? t?.pd[site] : t?.recession[site];
        const change = field === 'pd' && ctx.showCompare ? ctx.comparison.sites.get(siteKey(tooth, site)) : undefined;
        const deeper = change?.pd != null && change.pd >= CHANGE_MM;
        const shallower = change?.pd != null && change.pd <= -CHANGE_MM;
        const isCursor = editable && entry.cursor.tooth === tooth && entry.cursor.site === site && entry.cursor.field === field;
        const isLast = editable && entry.last?.tooth === tooth && entry.last.site === site && entry.cursor.field === field;
        const before = ctx.previous && field === 'pd' ? toothOf(ctx.previous.chart, tooth)?.pd[site] : null;
        return (
          <div
            key={site}
            role={cellRole}
            data-cell={`${tooth}:${site}:${field}`}
            tabIndex={editable ? (isCursor ? 0 : -1) : undefined}
            aria-label={`${name} ${field === 'pd' ? 'depth' : 'recession'}: ${v == null ? 'not recorded' : `${v} mm`}${deeper ? `, ${change!.pd} mm deeper than before` : shallower ? `, ${-change!.pd!} mm shallower than before` : ''}`}
            aria-selected={editable ? isCursor : undefined}
            title={change && ctx.showCompare && before != null ? `Previous ${before} mm (${change.pd! > 0 ? '+' : ''}${change.pd} mm)` : undefined}
            className={cx(
              'perio-cell perio-cell--value',
              editable && 'is-editable',
              field === 'pd' && v != null && v >= 4 && 'is-deep',
              field === 'pd' && v != null && v >= 6 && 'is-very-deep',
              field === 'rec' && v != null && v < 0 && 'is-coronal',
              deeper && 'is-deeper',
              shallower && 'is-shallower',
              isCursor && 'is-cursor',
              isLast && 'is-last',
              ctx.hoverCol === column(index, k) - 2 && 'is-hover',
            )}
            onClick={editable ? () => ctx.pick({ tooth, site, field }) : undefined}
          >
            {v != null && v < 0 && <span className="perio-sign">-</span>}
            {v == null ? '' : Math.abs(v)}
            {deeper && <span className="perio-change" aria-hidden="true">▲</span>}
            {shallower && <span className="perio-change" aria-hidden="true">▼</span>}
          </div>
        );
      })}
    </>
  );
}

/** Site index (on the given side) where a furcation entrance is drawn. */
function furcationPosition(code: string, side: Side) {
  const base = side === 'buccal' ? 0 : 3;
  if (code === 'B' || code === 'L') return base + 1;
  if (code === 'DP' || code === 'D') return base; // distal
  return base + 2; // MP, M: mesial
}

function ToothNumbers({ ctx }: { ctx: GridContext }) {
  return (
    <div className="perio-row perio-row--teeth" aria-hidden="true">
      <div className="perio-row__label" />
      {ctx.teeth.map((tooth, i) => (
        <div
          key={tooth}
          className={cx('perio-tooth', ctx.absent.has(tooth) && 'is-absent', ctx.editable && ctx.entry.cursor.tooth === tooth && 'is-current')}
          style={{ gridColumn: `${column(i, 0)} / span 3` }}
          title={ctx.absent.has(tooth) ? `Tooth ${tooth}: not present on the dental chart` : `Tooth ${tooth}`}
        >
          {tooth}
        </div>
      ))}
    </div>
  );
}

/* ---------------- Graph ---------------- */

/** Millimetres drawn: 4 above the CEJ to 12 below. */
const MM_TOP = 12;
const MM_BOTTOM = -4;
const MM_SPAN = MM_TOP - MM_BOTTOM;

function Graph({
  ctx,
  side,
  apicalUp,
  hover,
  onHover,
}: {
  ctx: GridContext;
  side: Side;
  /** Roots point up (the side drawn above the tooth numbers) or down (mirrored, below them). */
  apicalUp: boolean;
  hover: { tooth: number; site: number; side: Side; col: number } | null;
  onHover: (h: { tooth: number; site: number; side: Side; col: number } | null) => void;
}) {
  const { teeth, chart, absent, previous, showCompare } = ctx;
  const y = (mm: number) => {
    const v = Math.max(MM_BOTTOM, Math.min(MM_TOP, mm));
    return apicalUp ? MM_TOP - v : v - MM_BOTTOM;
  };
  const series = useMemo(() => {
    type P = { x: number; margin: number | null; base: number | null; prev: number | null; prevMargin: number | null };
    const runs: P[][] = [];
    let current: P[] = [];
    teeth.forEach((tooth, i) => {
      if (absent.has(tooth)) {
        if (current.length) runs.push(current);
        current = [];
        return;
      }
      const t = toothOf(chart, tooth);
      const p = previous && showCompare ? toothOf(previous.chart, tooth) : undefined;
      displaySites(tooth, side).forEach((site, k) => {
        const rec = t?.recession[site] ?? null;
        const pd = t?.pd[site] ?? null;
        const prevPd = p?.pd[site] ?? null;
        current.push({ x: i * 3 + k + 0.5, margin: rec, base: pd == null ? null : (rec ?? 0) + pd, prev: prevPd == null ? null : (p?.recession[site] ?? 0) + prevPd, prevMargin: p?.recession[site] ?? null });
      });
    });
    if (current.length) runs.push(current);
    return runs;
  }, [teeth, chart, absent, side, previous, showCompare]);

  /** Polylines through consecutive points that have a value (a single point draws a short tick). */
  const lines = (pick: (p: { margin: number | null; base: number | null; prev: number | null; prevMargin: number | null }) => number | null) => {
    const out: string[] = [];
    for (const run of series) {
      let seg: string[] = [];
      const flush = () => {
        if (seg.length === 1) {
          const [x, yy] = seg[0]!.split(',').map(Number) as [number, number];
          out.push(`M${x - 0.35},${yy}L${x + 0.35},${yy}`);
        } else if (seg.length > 1) out.push(`M${seg.join('L')}`);
        seg = [];
      };
      for (const p of run) {
        const v = pick(p);
        if (v == null) flush();
        else seg.push(`${p.x},${y(v)}`);
      }
      flush();
    }
    return out.join('');
  };

  /** Shaded pocket between the margin (CEJ when recession is blank) and the base. */
  const pockets = () => {
    const out: string[] = [];
    for (const run of series) {
      let seg: { x: number; top: number; bottom: number }[] = [];
      const flush = () => {
        if (seg.length > 1) out.push(`M${seg.map((s) => `${s.x},${y(s.bottom)}`).join('L')}L${[...seg].reverse().map((s) => `${s.x},${y(s.top)}`).join('L')}Z`);
        seg = [];
      };
      for (const p of run) {
        if (p.base == null) flush();
        else seg.push({ x: p.x, top: p.margin ?? 0, bottom: p.base });
      }
      flush();
    }
    return out.join('');
  };

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const col = Math.floor(((e.clientX - r.left) / r.width) * SITE_COLUMNS);
    const tooth = teeth[Math.floor(col / 3)];
    if (tooth == null || absent.has(tooth)) return onHover(null);
    const site = displaySites(tooth, side)[col % 3]!;
    if (hover?.col !== col || hover.side !== side) onHover({ tooth, site, side, col });
  };

  const ticks = [0, 4, 8];
  const hovered = hover && hover.side === side ? hover : null;
  return (
    <div className={cx('perio-row perio-row--graph', apicalUp ? 'is-up' : 'is-down')}>
      <div className="perio-row__label perio-axis" aria-hidden="true">
        {ticks.map((mm) => (
          <span key={mm} style={{ top: `${(y(mm) / MM_SPAN) * 100}%` }}>
            {mm === 0 ? 'CEJ' : `${mm}`}
          </span>
        ))}
      </div>
      <div className="perio-graph">
        <svg
          viewBox={`0 0 ${SITE_COLUMNS} ${MM_SPAN}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`${sideLabel(ctx.arch, side)} gingival margin and pocket depths, ${ctx.arch} arch. The same values are in the grid.`}
          onPointerMove={onMove}
          onPointerLeave={() => onHover(null)}
          onClick={() => hovered && ctx.editable && ctx.pick({ tooth: hovered.tooth, site: hovered.site, field: 'pd' })}
        >
          {teeth.map((tooth, i) => absent.has(tooth) && <rect key={tooth} className="perio-graph__absent" x={i * 3} y={0} width={3} height={MM_SPAN} />)}
          {ticks.map((mm) => (
            <line key={mm} className={mm === 0 ? 'perio-graph__cej' : 'perio-graph__grid'} x1={0} x2={SITE_COLUMNS} y1={y(mm)} y2={y(mm)} />
          ))}
          {teeth.slice(1).map((tooth, i) => (
            <line key={tooth} className="perio-graph__sep" x1={(i + 1) * 3} x2={(i + 1) * 3} y1={0} y2={MM_SPAN} />
          ))}
          <path className="perio-graph__pocket" d={pockets()} />
          {showCompare && <path className="perio-graph__prev" d={lines((p) => p.prevMargin) + lines((p) => p.prev)} />}
          <path className="perio-graph__margin" d={lines((p) => p.margin)} />
          <path className="perio-graph__base" d={lines((p) => p.base)} />
          {hovered && <line className="perio-graph__cross" x1={hovered.col + 0.5} x2={hovered.col + 0.5} y1={0} y2={MM_SPAN} />}
        </svg>
        {hovered && (
          <div className={cx('perio-tip', hovered.col > SITE_COLUMNS / 2 && 'is-left')} style={{ left: `${((hovered.col + 0.5) / SITE_COLUMNS) * 100}%` }} aria-hidden="true">
            <TipBody chart={chart} at={hovered} previous={showCompare ? previous : null} />
          </div>
        )}
      </div>
    </div>
  );
}

function TipBody({ chart, at, previous }: { chart: PerioChart; at: SiteRef; previous: PerioExam | null }) {
  const t = toothOf(chart, at.tooth);
  const pd = t?.pd[at.site];
  const rec = t?.recession[at.site];
  const c = t ? cal(t, at.site) : null;
  const before = previous ? toothOf(previous.chart, at.tooth)?.pd[at.site] : null;
  return (
    <>
      <span className="perio-tip__title">
        {at.tooth} {siteName(at.tooth, at.site)}
      </span>
      <span>
        <strong>{pd ?? '–'}</strong> depth · <strong>{rec ?? '–'}</strong> recession{c != null && <> · <strong>{c}</strong> CAL</>}
      </span>
      {before != null && <span className="perio-tip__prev">Previous depth {before} mm</span>}
    </>
  );
}

function Legend({ previous }: { previous: PerioExam | null }) {
  return (
    <ul className="perio-legend" aria-label="Legend">
      <li>
        <span className="perio-key perio-key--margin" aria-hidden="true" /> Gingival margin
      </li>
      <li>
        <span className="perio-key perio-key--base" aria-hidden="true" /> Pocket depth
      </li>
      {previous && (
        <li>
          <span className="perio-key perio-key--prev" aria-hidden="true" /> Exam on {formatDate(previous.date)}
        </li>
      )}
      <li>
        <span className="perio-dot perio-dot--bleeding is-on" aria-hidden="true" /> Bleeding
      </li>
      <li>
        <span className="perio-dot perio-dot--suppuration is-on" aria-hidden="true" /> Pus
      </li>
      <li>
        <span className="perio-dot perio-dot--plaque is-on" aria-hidden="true" /> Plaque
      </li>
    </ul>
  );
}

/* ---------------- Keypad (touch entry; mirrors the keyboard) ---------------- */

function Keypad({ entry, onKey }: { entry: Omit<EntryState, 'chart'>; onKey: (key: string) => void }) {
  const keep = (e: { preventDefault: () => void }) => e.preventDefault(); // keep focus on the chart
  const key = (k: string, label: ReactNode, aria: string, extra?: string, pressed?: boolean) => (
    <button key={k} type="button" className={cx('perio-key-btn', extra)} aria-label={aria} aria-pressed={pressed} onMouseDown={keep} onClick={() => onKey(k)}>
      {label}
    </button>
  );
  return (
    <div className="perio__keypad" role="group" aria-label="Periodontal keypad">
      <div className="perio__digits">
        {['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => key(d, d, `Enter ${entry.prefix === '+' ? 10 + Number(d) : entry.prefix === '-' ? -Number(d) : d}`))}
        {key('+', '+10', 'Next digit adds 10', 'is-wide', entry.prefix === '+')}
        {entry.cursor.field === 'rec' && key('-', '−', 'Next digit is negative (margin above the CEJ)', undefined, entry.prefix === '-')}
      </div>
      <div className="perio__marks">
        {key('b', <><span className="perio-dot perio-dot--bleeding is-on" aria-hidden="true" /> Bleeding</>, 'Toggle bleeding at the site just entered (B)')}
        {key('s', <><span className="perio-dot perio-dot--suppuration is-on" aria-hidden="true" /> Pus</>, 'Toggle suppuration at the site just entered (S)')}
        {key('p', <><span className="perio-dot perio-dot--plaque is-on" aria-hidden="true" /> Plaque</>, 'Toggle plaque at the site just entered (P)')}
        {key(' ', 'Skip', 'Skip this site (Space)')}
        {key('Backspace', '⌫', 'Clear (Backspace)')}
      </div>
      <p className="perio__hint">
        Type depths: each digit fills a site and moves on. <kbd>+</kbd> then a digit for 10–15, <kbd>B</kbd> <kbd>P</kbd> <kbd>S</kbd> mark the site just
        entered, <kbd>M</kbd> mobility, <kbd>F</kbd> furcation, arrows to move. Click a recession cell to enter recession (<kbd>−</kbd> = margin above the CEJ).
      </p>
    </div>
  );
}

/* ---------------- Summary ---------------- */

interface TileSpec {
  label: string;
  value: (s: PerioSummary) => number | null;
  format: (v: number) => string;
  /** Unit of the change, e.g. " points" for percentages. */
  delta: (d: number) => string;
  hint?: (s: PerioSummary) => string | null;
  /** Shown instead of a value when there is none. */
  blank?: string;
}

const TILES: TileSpec[] = [
  { label: 'Bleeding (BOP)', value: (s) => s.bleedingPercent, format: (v) => `${v}%`, delta: (d) => `${Math.abs(d)} points` },
  // No plaque marked at all means plaque was not recorded (as in the summary line), not "plaque-free".
  { label: 'Plaque', value: (s) => (s.plaquePercent ? s.plaquePercent : null), format: (v) => `${v}%`, delta: (d) => `${Math.abs(d)} points`, blank: 'none marked' },
  {
    label: 'Sites ≥4 mm',
    value: (s) => (s.sitesProbed ? s.pd4Plus : null),
    format: (v) => `${v}`,
    delta: (d) => plural(Math.abs(d), 'site', 'sites'),
    hint: (s) => (s.pd6Plus ? `${s.pd6Plus} at ≥6 mm` : null),
  },
  { label: 'Deepest', value: (s) => s.maxPd, format: (v) => `${v} mm`, delta: (d) => `${Math.abs(d)} mm` },
  { label: 'Mean CAL', value: (s) => s.meanCal, format: (v) => `${v.toFixed(1)} mm`, delta: (d) => `${Math.abs(Math.round(d * 10) / 10).toFixed(1)} mm`, hint: (s) => (s.maxInterdentalCal ? `max interdental ${s.maxInterdentalCal} mm` : null), blank: 'needs recession' },
];

/** Plain figures for a chart, with the change since an earlier exam. Lower is better for every figure shown. */
export function PerioSummaryPanel({ chart, previous }: { chart: PerioChart | null; previous?: PerioExam | null }) {
  const s = useMemo(() => summarize(chart), [chart]);
  const before = previous?.summary ?? null;
  const cmp = useMemo(() => compare(previous?.chart, chart), [previous, chart]);
  return (
    <div className="perio-summary" aria-label="Periodontal figures" role="group">
      {previous && (
        <p className="perio-summary__caption">
          Change since {formatDate(previous.date)} ({previous.doctorName})
        </p>
      )}
      <div className="perio-stats">
        <div className="perio-stat">
          <span className="perio-stat__label">Sites probed</span>
          <span className="perio-stat__value">{s.sitesProbed}</span>
          <span className="perio-stat__hint">
            {s.teeth} {s.teeth === 1 ? 'tooth' : 'teeth'}
            {s.meanPd != null && ` · mean depth ${s.meanPd.toFixed(1)} mm`}
          </span>
        </div>
        {TILES.map((tile) => {
          const v = tile.value(s);
          const b = before ? tile.value(before) : null;
          const d = v != null && b != null ? v - b : null;
          const hint = tile.hint?.(s);
          return (
            <div key={tile.label} className="perio-stat">
              <span className="perio-stat__label">{tile.label}</span>
              <span className="perio-stat__value">{v == null ? '—' : tile.format(v)}</span>
              {d != null && previous ? (
                <span className={cx('perio-stat__delta', d < 0 && 'is-better', d > 0 && 'is-worse')}>
                  {d === 0 ? (
                    'No change'
                  ) : (
                    <>
                      <span aria-hidden="true">{d < 0 ? '▼' : '▲'}</span> {tile.delta(d)}
                      <span className="visually-hidden"> {d < 0 ? 'lower' : 'higher'}</span>
                    </>
                  )}
                </span>
              ) : (
                <span className="perio-stat__hint">{v == null ? (tile.blank ?? '') : (hint ?? '')}</span>
              )}
            </div>
          );
        })}
      </div>
      {previous && cmp.compared > 0 && (
        <p className="perio-summary__compare">
          At the {cmp.compared} {cmp.compared === 1 ? 'site' : 'sites'} probed both times: <strong>{cmp.deeper}</strong> {cmp.deeper === 1 ? 'site' : 'sites'} ≥{CHANGE_MM} mm deeper,{' '}
          <strong>{cmp.shallower}</strong> ≥{CHANGE_MM} mm shallower
          {cmp.calWorse + cmp.calBetter > 0 || hasCal(chart, previous.chart) ? (
            <>
              ; attachment ≥{CHANGE_MM} mm worse at <strong>{cmp.calWorse}</strong>, better at <strong>{cmp.calBetter}</strong>
            </>
          ) : null}
          .
        </p>
      )}
      <p className="perio-summary__note">
        Figures only: no diagnosis, stage or grade is derived. CAL = depth + recession, where recession was recorded. Changes under {CHANGE_MM} mm are within usual probing
        variability and are not highlighted.
      </p>
    </div>
  );
}

const hasCal = (a: PerioChart | null, b: PerioChart | null) =>
  [a, b].every((c) => c?.teeth.some((t) => t.recession.some((r, i) => r != null && t.pd[i] != null)));
