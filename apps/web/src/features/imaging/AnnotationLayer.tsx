import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { cx } from '../../components/ui/Button';
import { measure, POINTS, TOOL_INFO, type AnnotationContent, type AnnotationItem, type AnnotationType, type Scale } from './annotations';
import { imageToScreen, type Pt, type Size, type ViewGeometry } from './viewTransform';

/**
 * The measurement layer (Phase 4b): an SVG over the stage in screen pixels. Every point is mapped through the same
 * transform as the canvas, so lines stay on the anatomy while labels stay upright, readable and one size at any zoom,
 * rotation or mirroring. The shapes are data drawn over the image, never written into it.
 */

export type DraftTool = AnnotationType | 'calibrate';
export interface Draft {
  tool: DraftTool;
  points: Pt[];
}
/** Which point is being dragged: an item's point or an end of the calibration line. */
export type PointRef = { id: string; index: number };

interface Props {
  content: AnnotationContent;
  draft: Draft | null;
  hover: Pt | null;
  view: ViewGeometry;
  image: Size;
  stage: Size;
  scale: Scale | null;
  selected: string | null;
  readOnly: boolean;
  onSelect: (id: string | null) => void;
  onPointDown: (ref: PointRef, e: ReactPointerEvent<SVGElement>) => void;
  /** Carries the image's points into the frame of `image` first (4c: the later film through its alignment). */
  place?: (p: Pt) => Pt;
}

const CHAR = 6.9; // average glyph width of the 12px label font, for the label box (no layout read needed)
const labelWidth = (text: string) => Math.max(18, text.length * CHAR + 12);
/** How far a label's centre must sit from a point, in direction u, for its box (w × 20) to clear that point. */
const clearance = (u: Pt, w: number) => Math.abs(u[0]) * (w / 2) + Math.abs(u[1]) * 10 + 10;

/** A value or note in a dark box. The whole box stays inside the stage and above the scale bar and readout. */
function Label({ at, text, stage, tone = 'mark', anchor = 'middle' }: { at: Pt; text: string; stage: Size; tone?: 'mark' | 'cal' | 'note' | 'warn'; anchor?: 'middle' | 'start' }) {
  const w = labelWidth(text);
  const x = Math.max(4, Math.min(stage.width - w - 4, anchor === 'middle' ? at[0] - w / 2 : at[0]));
  const y = Math.max(14, Math.min(stage.height - 46, at[1]));
  return (
    <g className={cx('ann-label', `ann-label--${tone}`)}>
      <rect x={x} y={y - 10} width={w} height={20} rx={5} />
      <text x={x + w / 2} y={y + 4} textAnchor="middle">
        {text}
      </text>
    </g>
  );
}

/** A point at distance d from p, perpendicular to the segment a→b (rotated left). */
function normal(a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  return [-dy / l, dx / l];
}
const add = (p: Pt, v: Pt, k: number): Pt => [p[0] + v[0] * k, p[1] + v[1] * k];
const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const line = (a: Pt, b: Pt) => `M${a[0]},${a[1]}L${b[0]},${b[1]}`;

function shape(item: AnnotationItem, s: Pt[], scale: Scale | null, stage: Size): { path: string; extra?: ReactNode; label: ReactNode } {
  const m = measure(item, scale);
  switch (item.type) {
    case 'length': {
      const [a, b] = [s[0]!, s[1]!];
      const n = normal(a, b);
      const ticks = `${line(add(a, n, -6), add(a, n, 6))}${line(add(b, n, -6), add(b, n, 6))}`;
      return { path: line(a, b), extra: <path d={ticks} className="ann-tick" />, label: <Label at={add(mid(a, b), n, -clearance(n, labelWidth(m.value)))} stage={stage} text={m.value} tone={m.uncalibrated ? 'warn' : 'mark'} /> };
    }
    case 'angle': {
      const [a, v, b] = [s[0]!, s[1]!, s[2]!];
      const r = 24;
      const ua = normalise([a[0] - v[0], a[1] - v[1]]);
      const ub = normalise([b[0] - v[0], b[1] - v[1]]);
      const p1 = add(v, ua, r);
      const p2 = add(v, ub, r);
      const cross = ua[0] * ub[1] - ua[1] * ub[0];
      const arc = `M${p1[0]},${p1[1]}A${r},${r} 0 0 ${cross > 0 ? 1 : 0} ${p2[0]},${p2[1]}`;
      const bis = normalise([ua[0] + ub[0], ua[1] + ub[1]]);
      return { path: `${line(a, v)}${line(v, b)}`, extra: <path d={arc} className="ann-arc" />, label: <Label at={add(v, bis[0] || bis[1] ? bis : [0, -1], 46)} stage={stage} text={m.value} /> };
    }
    case 'boneLevel': {
      const [cej, crest, apex] = [s[0]!, s[1]!, s[2]!];
      const n = normal(cej, apex);
      const ticks = `${line(add(cej, n, -10), add(cej, n, 10))}${line(add(apex, n, -5), add(apex, n, 5))}`;
      const crestTick = line(add(crest, n, -10), add(crest, n, 10));
      return {
        path: line(cej, apex),
        extra: (
          <>
            <path d={ticks} className="ann-tick" />
            <path d={crestTick} className="ann-crest" />
            <path d={line(cej, crest)} className="ann-loss" />
          </>
        ),
        label: <Label at={add(crest, n, clearance(n, labelWidth(`${m.value} bone loss`)))} stage={stage} text={`${m.value} bone loss`} />,
      };
    }
    case 'arrow': {
      const [t, h] = [s[0]!, s[1]!];
      const u = normalise([h[0] - t[0], h[1] - t[1]]);
      const n: Pt = [-u[1], u[0]];
      const head = `M${h[0]},${h[1]}L${add(add(h, u, -11), n, 5).join(',')}L${add(add(h, u, -11), n, -5).join(',')}Z`;
      return { path: line(t, h), extra: <path d={head} className="ann-head" />, label: <Label at={[t[0] + (u[0] >= 0 ? -1 : 1) * (labelWidth(item.text ?? '') / 2 + 8), t[1] + (u[1] >= 0 ? -16 : 16)]} stage={stage} text={item.text ?? ''} tone="note" /> };
    }
    default: {
      const p = s[0]!;
      return { path: `M${p[0] - 0.01},${p[1]}L${p[0]},${p[1]}`, extra: <circle cx={p[0]} cy={p[1]} r={5} className="ann-pin" />, label: <Label at={[p[0] + 10, p[1] - 16]} stage={stage} text={item.text ?? ''} tone="note" anchor="start" /> };
    }
  }
}

function normalise(v: Pt): Pt {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

export function AnnotationLayer({ content, draft, hover, view, image, stage, scale, selected, readOnly, onSelect, onPointDown, place }: Props) {
  if (!stage.width || !stage.height) return null;
  const toScreen = (p: Pt) => imageToScreen(place ? place(p) : p, view, image, stage);
  const handle = (ref: PointRef, p: Pt, key: string, active: boolean) => {
    const [x, y] = toScreen(p);
    return (
      <circle
        key={key}
        cx={x}
        cy={y}
        r={active ? 7 : 5}
        className={cx('ann-handle', active && 'is-active')}
        onPointerDown={readOnly ? undefined : (e) => onPointDown(ref, e)}
        data-point={`${ref.id}:${ref.index}`}
      />
    );
  };
  const cal = content.calibration;
  const draftScreen = draft ? [...draft.points, ...(hover && draft.points.length < POINTS[draft.tool] ? [hover] : [])].map(toScreen) : [];
  return (
    <svg className={cx('ann-layer', readOnly && 'is-readonly')} width={stage.width} height={stage.height} aria-hidden="true" data-testid="annotation-layer">
      {cal && (
        <g className={cx('ann', 'ann--cal', selected === 'calibration' && 'is-selected')}>
          {(() => {
            const [a, b] = [toScreen(cal.line[0]), toScreen(cal.line[1])];
            const n = normal(a, b);
            return (
              <>
                <path d={line(a, b)} className="ann-hit" onPointerDown={(e) => { e.stopPropagation(); onSelect('calibration'); }} />
                <path d={line(a, b)} className="ann-line" />
                <Label at={add(mid(a, b), n, -clearance(n, labelWidth(`${cal.knownMm} mm · calibration`)))} stage={stage} text={`${cal.knownMm} mm · calibration`} tone="cal" />
                {!readOnly && [handle({ id: 'calibration', index: 0 }, cal.line[0], 'c0', selected === 'calibration'), handle({ id: 'calibration', index: 1 }, cal.line[1], 'c1', selected === 'calibration')]}
              </>
            );
          })()}
        </g>
      )}
      {content.items.map((item) => {
        const pts = item.points.map(toScreen);
        const { path, extra, label } = shape(item, pts, scale, stage);
        const isSel = selected === item.id;
        return (
          <g key={item.id} className={cx('ann', `ann--${item.type}`, isSel && 'is-selected')} data-item={item.id}>
            <path
              d={path}
              className="ann-hit"
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelect(item.id);
              }}
            />
            <path d={path} className="ann-line" />
            {extra}
            {label}
            {!readOnly && item.points.map((p, i) => handle({ id: item.id, index: i }, p, `${item.id}-${i}`, isSel))}
          </g>
        );
      })}
      {draft && (
        <g className="ann ann--draft">
          {draftScreen.length > 1 && <path d={draftScreen.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join('')} className="ann-line" />}
          {draftScreen.map((p, i) => (
            <circle key={i} cx={p[0]} cy={p[1]} r={4} className="ann-handle is-draft" />
          ))}
        </g>
      )}
    </svg>
  );
}

/** The instruction for the next click while drawing. */
export function draftHint(draft: Draft | null, tool: DraftTool) {
  const info = TOOL_INFO[tool];
  const step = draft?.points.length ?? 0;
  return `${info.label}: ${info.steps[step]?.toLowerCase() ?? ''}${info.steps.length > 1 ? ` (${step + 1} of ${info.steps.length})` : ''}`;
}
