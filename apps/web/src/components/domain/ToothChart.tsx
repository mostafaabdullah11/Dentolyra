import { ScrollRegion } from '../../components/ui/ScrollRegion';
import { Fragment, useId, useRef, type KeyboardEvent } from 'react';
import { known } from '../../i18n/text';
import { cx } from '../ui/Button';
import type { ActiveCondition, ChartState } from '../../features/chart/chartModel';
import { ChartPatterns, ToothFigure } from '../../features/chart/ToothFigure';

/** Adult FDI (ISO 3950) arches, as seen facing the patient: patient's right on the viewer's left. */
export const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28] as const;
export const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38] as const;
/** Primary (deciduous) teeth, facing the patient: quadrants 5 (upper right) 6 (upper left) 7 (lower left) 8 (lower right). */
export const PRIMARY_UPPER = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65] as const;
export const PRIMARY_LOWER = [85, 84, 83, 82, 81, 71, 72, 73, 74, 75] as const;
export const ALL_TEETH = [...UPPER, ...LOWER];
export const ALL_PRIMARY_TEETH = [...PRIMARY_UPPER, ...PRIMARY_LOWER];
export type Dentition = 'permanent' | 'primary' | 'mixed';

const QUADRANT: Record<number, string> = { 1: 'upper right', 2: 'upper left', 3: 'lower left', 4: 'lower right', 5: 'upper right', 6: 'upper left', 7: 'lower left', 8: 'lower right' };
const isPrimary = (n: number) => Math.floor(n / 10) >= 5;
const type = (n: number) => {
  const pos = n % 10;
  if (isPrimary(n)) return pos <= 2 ? 'incisor' : pos === 3 ? 'canine' : 'molar';
  return pos <= 2 ? 'incisor' : pos === 3 ? 'canine' : pos <= 5 ? 'premolar' : 'molar';
};

export function toothName(n: number) {
  return `Tooth ${n} · ${QUADRANT[Math.floor(n / 10)]} ${isPrimary(n) ? 'primary ' : ''}${type(n)}`;
}

interface Row {
  teeth: readonly number[];
  arch: 'upper' | 'lower';
  /** Column offset within a 16-column grid (primary teeth sit under/over the permanent incisors, canines and premolars). */
  offset: number;
}

function rowsFor(dentition: Dentition): Row[] {
  if (dentition === 'primary')
    return [
      { teeth: PRIMARY_UPPER, arch: 'upper', offset: 0 },
      { teeth: PRIMARY_LOWER, arch: 'lower', offset: 0 },
    ];
  if (dentition === 'mixed')
    return [
      { teeth: UPPER, arch: 'upper', offset: 0 },
      { teeth: PRIMARY_UPPER, arch: 'upper', offset: 3 },
      { teeth: PRIMARY_LOWER, arch: 'lower', offset: 3 },
      { teeth: LOWER, arch: 'lower', offset: 0 },
    ];
  return [
    { teeth: UPPER, arch: 'upper', offset: 0 },
    { teeth: LOWER, arch: 'lower', offset: 0 },
  ];
}

const EMPTY: ActiveCondition[] = [];

/**
 * Accessible 2D odontogram drawn from the unified chart state: per tooth a profile (roots, crown, root canal, implant,
 * missing) and a five-surface diagram. One tab stop; arrow keys move along a row and between rows (columns aligned).
 */
export function ToothChart({
  selected,
  onSelect,
  state,
  dentition = 'permanent',
  highlight,
  picked,
  label,
  showKey = true,
}: {
  selected?: number;
  onSelect?: (tooth: number) => void;
  state: ChartState;
  dentition?: Dentition;
  /** Teeth to outline (e.g. changed between two dates, or changed today). */
  highlight?: ReadonlySet<number>;
  /** Choosing several teeth: these are pressed, and the arrow keys only move the focus (Enter or Space chooses). */
  picked?: ReadonlySet<number>;
  /** Accessible name prefix, e.g. "Chart on 2026-03-02". */
  label?: string;
  /** Hide the colour key (e.g. on the first of two charts shown together). */
  showKey?: boolean;
}) {
  const refs = useRef(new Map<number, HTMLButtonElement>());
  const hatchId = `hatch${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const rows = rowsFor(dentition);
  const all = rows.flatMap((r) => r.teeth);
  const focusable = selected !== undefined && all.includes(selected) ? selected : rows[0]!.teeth[0];
  const columns = dentition === 'primary' ? 10 : 16;

  function move(e: KeyboardEvent, tooth: number) {
    const r = rows.findIndex((row) => row.teeth.includes(tooth));
    const row = rows[r]!;
    const i = row.teeth.indexOf(tooth);
    let next: number | undefined;
    const toRow = (target: Row | undefined) => {
      if (!target) return undefined;
      const col = i + row.offset - target.offset;
      return target.teeth[Math.max(0, Math.min(target.teeth.length - 1, col))];
    };
    if (e.key === 'ArrowRight') next = row.teeth[Math.min(i + 1, row.teeth.length - 1)];
    else if (e.key === 'ArrowLeft') next = row.teeth[Math.max(i - 1, 0)];
    else if (e.key === 'ArrowUp') next = toRow(rows[r - 1]);
    else if (e.key === 'ArrowDown') next = toRow(rows[r + 1]);
    else if (e.key === 'Home') next = row.teeth[0];
    else if (e.key === 'End') next = row.teeth[row.teeth.length - 1];
    if (next === undefined) return;
    e.preventDefault();
    if (!picked) onSelect?.(next);
    refs.current.get(next)?.focus();
  }

  const renderRow = (row: Row, index: number) => {
    const mid = row.teeth.length / 2;
    return (
      <div
        key={index}
        className={cx('odo__row', row.offset > 0 && 'odo__row--inner')}
        role="row"
        aria-label={`${row.arch === 'upper' ? 'Upper' : 'Lower'} ${row.teeth.length === 10 ? 'primary' : 'permanent'} teeth`}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(34px, 1fr))` }}
      >
        {row.teeth.map((n, i) => {
          const list = state.get(n) ?? EMPTY;
          const summary = list.length ? list.map((a) => known(a.label) + (a.draft ? ' (today)' : '')).join('; ') : 'no findings';
          return (
            <span role="gridcell" key={n} className={cx('odo__cell', i === mid && 'odo__cell--midline')} style={i === 0 && row.offset ? { gridColumnStart: row.offset + 1 } : undefined}>
              <button
                ref={(el) => {
                  if (el) refs.current.set(n, el);
                  else refs.current.delete(n);
                }}
                type="button"
                className={cx('odo__tooth', row.arch === 'lower' && 'odo__tooth--lower', highlight?.has(n) && 'odo__tooth--changed', picked?.has(n) && 'is-picked')}
                aria-pressed={picked ? picked.has(n) : onSelect ? selected === n : undefined}
                aria-label={`${toothName(n)}: ${summary}`}
                data-finding={list.length ? 'true' : undefined}
                tabIndex={focusable === n ? 0 : -1}
                onClick={() => onSelect?.(n)}
                onKeyDown={(e) => move(e, n)}
              >
                {row.arch === 'lower' && <span className="odo__num">{n}</span>}
                <ToothFigure tooth={n} list={list} hatchId={hatchId} />
                {row.arch === 'upper' && <span className="odo__num">{n}</span>}
              </button>
            </span>
          );
        })}
      </div>
    );
  };

  const name = dentition === 'primary' ? 'Primary (child)' : dentition === 'mixed' ? 'Mixed (child and adult)' : 'Adult';
  return (
    <div className="odo">
      <ChartPatterns id={hatchId} />
      <div className="odo__sides" aria-hidden="true">
        <span>Patient's right</span>
        <span>Patient's left</span>
      </div>
      <ScrollRegion
        guide={<>Scroll sideways to see all teeth.</>}
        className={cx('odo__grid', dentition === 'primary' && 'odo__grid--primary')}
        role="grid"
        aria-label={`${label ? `${label}: ` : ''}${name} dental chart, FDI numbering. Use arrow keys to move between teeth.`}
      >
        {rows.map((row, i) => (
          <Fragment key={i}>
            {i === rows.length / 2 && <div className="odo__divider" aria-hidden="true" />}
            {renderRow(row, i)}
          </Fragment>
        ))}
      </ScrollRegion>
      {showKey && <ChartKey hatchId={hatchId} />}
    </div>
  );
}

export function ChartKey({ hatchId }: { hatchId: string }) {
  return (
    <div className="odo__key" aria-hidden="true">
      <span>
        <i className="odo__dot p-pathology" /> Caries / pathology
      </span>
      <span>
        <i className="odo__dot p-restoration" /> Existing work
      </span>
      <span>
        <i className="odo__dot p-done" /> Done
      </span>
      <span>
        <svg width="12" height="12" className="odo__dot odo__dot--svg">
          <rect width="12" height="12" fill={`url(#${hatchId})`} />
        </svg>{' '}
        Planned
      </span>
      <span>
        <i className="odo__dot p-note" /> Watch / note
      </span>
      <span>
        <b className="odo__x">✕</b> Missing
      </span>
    </div>
  );
}
