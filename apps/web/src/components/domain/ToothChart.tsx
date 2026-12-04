import { useRef, type KeyboardEvent } from 'react';
import { cx } from '../ui/Button';

/** Adult FDI (ISO 3950) arches, as seen facing the patient: patient's right on the viewer's left. */
export const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28] as const;
export const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38] as const;
/** Primary (deciduous) teeth, facing the patient: quadrants 5 (upper right) 6 (upper left) 7 (lower left) 8 (lower right). */
export const PRIMARY_UPPER = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65] as const;
export const PRIMARY_LOWER = [85, 84, 83, 82, 81, 71, 72, 73, 74, 75] as const;
export const ALL_TEETH = [...UPPER, ...LOWER];
export const ALL_PRIMARY_TEETH = [...PRIMARY_UPPER, ...PRIMARY_LOWER];
export type Dentition = 'permanent' | 'primary';

const QUADRANT: Record<number, string> = { 1: 'upper right', 2: 'upper left', 3: 'lower left', 4: 'lower right', 5: 'upper right', 6: 'upper left', 7: 'lower left', 8: 'lower right' };
const isPrimary = (n: number) => Math.floor(n / 10) >= 5;
const TYPE = (n: number) => {
  const pos = n % 10;
  if (isPrimary(n)) return pos <= 2 ? 'incisor' : pos === 3 ? 'canine' : 'molar';
  return pos <= 2 ? 'incisor' : pos === 3 ? 'canine' : pos <= 5 ? 'premolar' : 'molar';
};

export function toothName(n: number) {
  return `Tooth ${n} · ${QUADRANT[Math.floor(n / 10)]} ${isPrimary(n) ? 'primary ' : ''}${TYPE(n)}`;
}

/**
 * Accessible 2D odontogram (the required fallback; the real 3D model arrives in Phase 5).
 * One tab stop; arrow keys move left/right along an arch and up/down between arches.
 */
export function ToothChart({
  selected,
  onSelect,
  findings,
  dentition = 'permanent',
}: {
  selected: number;
  onSelect: (tooth: number) => void;
  findings: Record<number, string>;
  dentition?: Dentition;
}) {
  const refs = useRef(new Map<number, HTMLButtonElement>());
  const upper: readonly number[] = dentition === 'primary' ? PRIMARY_UPPER : UPPER;
  const lower: readonly number[] = dentition === 'primary' ? PRIMARY_LOWER : LOWER;
  const last = upper.length - 1;
  const mid = upper.length / 2;
  const focusable = upper.includes(selected) || lower.includes(selected) ? selected : upper[0];

  function move(e: KeyboardEvent, tooth: number) {
    const row = upper.includes(tooth) ? upper : lower;
    const other = row === upper ? lower : upper;
    const i = row.indexOf(tooth);
    let next: number | undefined;
    if (e.key === 'ArrowRight') next = row[Math.min(i + 1, last)];
    else if (e.key === 'ArrowLeft') next = row[Math.max(i - 1, 0)];
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') next = other[i];
    else if (e.key === 'Home') next = row[0];
    else if (e.key === 'End') next = row[last];
    if (next === undefined) return;
    e.preventDefault();
    onSelect(next);
    refs.current.get(next)?.focus();
  }

  const renderRow = (teeth: readonly number[], arch: 'upper' | 'lower') => (
    <div className="odo__row" role="row" aria-label={`${arch === 'upper' ? 'Upper' : 'Lower'} arch`}>
      {teeth.map((n, i) => {
        const finding = findings[n];
        return (
          <span role="gridcell" key={n} className={cx('odo__cell', i === mid && 'odo__cell--midline')}>
            <button
              ref={(el) => {
                if (el) refs.current.set(n, el);
                else refs.current.delete(n);
              }}
              type="button"
              className={cx('odo__tooth', `odo__tooth--${TYPE(n)}`, arch === 'lower' && 'odo__tooth--lower')}
              aria-pressed={selected === n}
              aria-label={`${toothName(n)}${finding ? `, finding: ${finding}` : ''}`}
              data-finding={finding ? 'true' : undefined}
              tabIndex={focusable === n ? 0 : -1}
              onClick={() => onSelect(n)}
              onKeyDown={(e) => move(e, n)}
            >
              <svg viewBox="0 0 24 28" aria-hidden="true" focusable="false">
                <path d="M6 3C3 4 2.5 7 3 10c.5 3 2 5 3 9 .5 2 2 2 2.5 0 .5-2 1-6 3.5-6s3 4 3.5 6c.5 2 2 2 2.5 0 1-4 2.5-6 3-9 .5-3 0-6-3-7-2-1-4 0-6 1-2-1-4-2-6-1z" />
              </svg>
              <span className="odo__num">{n}</span>
            </button>
          </span>
        );
      })}
    </div>
  );

  return (
    <div className="odo">
      <div className="odo__sides" aria-hidden="true">
        <span>Patient's right</span>
        <span>Patient's left</span>
      </div>
      <div
        className={cx('odo__grid', dentition === 'primary' && 'odo__grid--primary')}
        role="grid"
        aria-label={`${dentition === 'primary' ? 'Primary (child)' : 'Adult'} dental chart, FDI numbering. Use arrow keys to move between teeth.`}
      >
        {renderRow(upper, 'upper')}
        <div className="odo__divider" aria-hidden="true" />
        {renderRow(lower, 'lower')}
      </div>
      <div className="odo__key" aria-hidden="true">
        <span>
          <i className="odo__dot" /> No finding
        </span>
        <span>
          <i className="odo__dot odo__dot--finding" /> Finding recorded
        </span>
        <span>
          <i className="odo__dot odo__dot--selected" /> Selected
        </span>
      </div>
    </div>
  );
}
