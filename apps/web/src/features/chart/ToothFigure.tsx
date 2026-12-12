import { memo } from 'react';
import type { ActiveCondition, Paint } from './chartModel';
import { summarizeTooth, surfacePaint } from './chartModel';

/**
 * Drawing of one tooth for the 2D chart: a side profile (crown, roots, root canal, implant, missing / extraction)
 * and a five-surface occlusal diagram, both painted from the unified chart state. Pure SVG, no images.
 * Patterns are defined once per chart by <ChartPatterns>.
 */

type ToothKind = 'incisor' | 'canine' | 'premolar' | 'molar';

export const toothKind = (n: number): ToothKind => {
  const pos = n % 10;
  if (Math.floor(n / 10) >= 5) return pos <= 2 ? 'incisor' : pos === 3 ? 'canine' : 'molar';
  return pos <= 2 ? 'incisor' : pos === 3 ? 'canine' : pos <= 5 ? 'premolar' : 'molar';
};
const isUpperTooth = (n: number) => [1, 2, 5, 6].includes(Math.floor(n / 10));
const onViewerLeft = (n: number) => [1, 4, 5, 8].includes(Math.floor(n / 10));

/** Which surface letter each side of the occlusal diagram shows, as seen facing the patient. */
export function surfaceSides(tooth: number) {
  const upper = isUpperTooth(tooth);
  const left = onViewerLeft(tooth);
  return { top: upper ? 'B' : 'L', bottom: upper ? 'L' : 'B', right: left ? 'M' : 'D', left: left ? 'D' : 'M' } as const;
}

/* Profiles drawn for an upper tooth, crown at the bottom (y 26–44), roots up (y 0–26). Lower teeth are mirrored. */
const CROWN: Record<ToothKind, string> = {
  incisor: 'M12 26Q11 36 13 43L27 43Q29 36 28 26Z',
  canine: 'M12 26Q11 36 15 41L20 44L25 41Q29 36 28 26Z',
  premolar: 'M10 26Q8 36 12 42Q16 44 20 42Q24 44 28 42Q32 36 30 26Z',
  molar: 'M6 26Q4 36 8 42Q12 44 15 42Q20 44 25 42Q28 44 32 42Q36 36 34 26Z',
};
const ROOTS: Record<ToothKind, string[]> = {
  incisor: ['M14 26Q16 4 20 2Q24 4 26 26Z'],
  canine: ['M14 26Q15 0 20 0Q25 0 26 26Z'],
  premolar: ['M13 26Q15 6 20 4Q25 6 27 26Z'],
  molar: ['M8 26Q8 10 12 6Q15 12 17 26Z', 'M23 26Q25 12 28 6Q32 10 32 26Z'],
};
const CANALS: Record<ToothKind, string[]> = {
  incisor: ['M20 5L20 27'],
  canine: ['M20 3L20 27'],
  premolar: ['M20 7L20 27'],
  molar: ['M12 9L14.5 27', 'M28 9L25.5 27'],
};
const APEX: Record<ToothKind, [number, number][]> = {
  incisor: [[20, 3]],
  canine: [[20, 1]],
  premolar: [[20, 5]],
  molar: [[12, 7], [28, 7]],
};

const paintClass = (p: Paint | null) => (p ? `p-${p}` : '');

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
}
function segment(cx: number, cy: number, R: number, r: number, a1: number, a2: number) {
  return `M${polar(cx, cy, R, a1)}A${R} ${R} 0 0 1 ${polar(cx, cy, R, a2)}L${polar(cx, cy, r, a2)}A${r} ${r} 0 0 0 ${polar(cx, cy, r, a1)}Z`;
}

/** Geometry of the five-surface diagram (centre cx, cy; outer radius R). */
export function surfaceShapes(tooth: number, cx: number, cy: number, R: number) {
  const r = R * 0.42;
  const s = surfaceSides(tooth);
  return [
    { letter: s.top, d: segment(cx, cy, R, r, 225, 315) },
    { letter: s.right, d: segment(cx, cy, R, r, 315, 405) },
    { letter: s.bottom, d: segment(cx, cy, R, r, 45, 135) },
    { letter: s.left, d: segment(cx, cy, R, r, 135, 225) },
    { letter: 'O', d: `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z` },
  ];
}

export function ChartPatterns({ id }: { id: string }) {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={id} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="4" height="4" fill="rgba(217,122,0,0.12)" />
          <line x1="0" y1="0" x2="0" y2="4" stroke="var(--chart-planned)" strokeWidth="2.2" />
        </pattern>
      </defs>
    </svg>
  );
}

/** The five-surface diagram, painted; optionally interactive (surface picker). */
export function SurfaceDiagram({
  tooth,
  list,
  hatchId,
  cx = 20,
  cy = 15,
  R = 13,
  picked,
}: {
  tooth: number;
  list: readonly ActiveCondition[];
  hatchId: string;
  cx?: number;
  cy?: number;
  R?: number;
  /** Surfaces highlighted as a selection (surface picker). */
  picked?: string;
}) {
  const shapes = surfaceShapes(tooth, cx, cy, R);
  const cervical = surfacePaint(list, 'C');
  return (
    <g className="surf">
      {(cervical.fill || cervical.planned || picked?.includes('C')) && (
        <circle
          cx={cx}
          cy={cy}
          r={R + R * 0.14}
          className={`surf__cervical ${paintClass(cervical.fill)} ${cervical.planned ? 'is-planned' : ''} ${picked?.includes('C') ? 'is-picked' : ''}`}
        />
      )}
      {shapes.map(({ letter, d }) => {
        const p = surfacePaint(list, letter);
        return (
          <g key={letter} data-surface={letter}>
            <path d={d} className={`surf__face ${paintClass(p.fill)} ${picked?.includes(letter) ? 'is-picked' : ''}`} />
            {p.planned && <path d={d} className="surf__planned" fill={`url(#${hatchId})`} />}
          </g>
        );
      })}
    </g>
  );
}

/** Memoized: re-renders only when this tooth's chart state changes (selection changes do not redraw every tooth). */
export const ToothFigure = memo(function ToothFigure({ tooth, list, hatchId }: { tooth: number; list: readonly ActiveCondition[]; hatchId: string }) {
  const kind = toothKind(tooth);
  const upper = isUpperTooth(tooth);
  const primary = Math.floor(tooth / 10) >= 5;
  const t = summarizeTooth(list);
  const hatch = `url(#${hatchId})`;
  // Profile group: upper teeth at the top (roots up); lower teeth mirrored below the surface diagram.
  const profile = upper ? 'translate(0 0)' : 'translate(0 78) scale(1 -1)';
  const size = primary ? 'translate(2.8 6.2) scale(0.86)' : '';
  const glyphY = upper ? 46 : 2;
  const roots = t.implant || t.implantPlanned ? [] : ROOTS[kind];

  return (
    <svg viewBox="0 0 40 78" className="tfig" aria-hidden="true" focusable="false">
      <g transform={profile}>
        <g transform={size} className={t.absent ? 'tfig__absent' : t.unerupted ? 'tfig__unerupted' : undefined}>
          {!t.pontic && roots.map((d, i) => <path key={i} d={d} className="tfig__root" />)}
          {(t.implant || t.implantPlanned) && (
            <g className={`tfig__implant ${paintClass(t.implant)} ${!t.implant ? 'is-planned' : ''}`}>
              <rect x="15.5" y="4" width="9" height="22" rx="2.5" />
              {[9, 14, 19].map((y) => (
                <line key={y} x1="15.5" x2="24.5" y1={y} y2={y + 2} />
              ))}
            </g>
          )}
          <path d={CROWN[kind]} className={`tfig__crown ${paintClass(t.crown)}`} />
          {t.crownPlanned && <path d={CROWN[kind]} className="tfig__planned" fill={hatch} />}
          {(t.rct || t.rctPlanned) &&
            CANALS[kind].map((d, i) => <path key={i} d={d} className={`tfig__canal ${paintClass(t.rct)} ${!t.rct ? 'is-planned' : ''}`} />)}
          {t.periapical && APEX[kind].map(([x, y], i) => <circle key={i} cx={x} cy={y + 2} r="3.2" className="tfig__lesion" />)}
        </g>
        {t.absent && <path d="M8 8L32 40M32 8L8 40" className="tfig__x" />}
        {t.extractionPlanned && !t.absent && <path d="M6 40L34 6M10 44L38 10" className="tfig__extract" />}
      </g>
      <g transform={`translate(0 ${glyphY})`} className={t.absent ? 'tfig__absent' : undefined}>
        <SurfaceDiagram tooth={tooth} list={list} hatchId={hatchId} />
      </g>
    </svg>
  );
});
