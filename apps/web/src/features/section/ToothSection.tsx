import { useId, useMemo } from 'react';
import { cx } from '../../components/ui/Button';
import { ScrollBox } from '../../components/ui/ScrollBox';
import { layerFill } from './sectionColors';
import type { Label, Layer, LayerKind, Poly, Section } from './sectionGeometry';
import { comma } from '../../i18n/language';

/**
 * Labelled tooth cross-section (Phase 3d), drawn from `computeSection`. Units are millimetres (viewBox), so the
 * scale bar is true to the model. Upper teeth are drawn crown down, as in the mouth. Every coloured region that
 * matters carries a text label, so nothing is identified by colour alone; the description repeats the labels and
 * any pocket readings for screen readers.
 */

const LABEL_GAP = 1.9; // mm between stacked labels
const CHAR_MM = 0.62; // approximate width of one character at the label size, mm

export interface ToothSectionProps {
  section: Section;
  /** Layers to emphasise (education mode): others are dimmed. */
  emphasize?: readonly LayerKind[];
  /** Short visible title above the drawing. */
  caption?: string;
  className?: string;
  /** Draw the pocket probes and readings (default true). */
  measures?: boolean;
}

export function ToothSection({ section: full, emphasize, caption, className, measures = true }: ToothSectionProps) {
  const section = useMemo(() => (measures ? full : { ...full, measures: [] }), [full, measures]);
  const id = useId();
  const flip = section.upper;
  const Y = (y: number) => (flip ? y : -y);
  const { minH, maxH, minY, maxY } = section.bounds;
  const all = useMemo(() => withMeasures(section), [section]);
  const margin = (side: 'left' | 'right') => Math.max(6, ...all.filter((l) => l.side === side).map((l) => l.text.length * CHAR_MM + 2.2));
  const vbX = minH - margin('left');
  const vbW = maxH - minH + margin('left') + margin('right');
  const top = flip ? minY : -maxY;
  const bottom = flip ? maxY : -minY;
  const vbY = top - 3.2;
  const vbH = bottom - top + 6.4;

  const path = (polys: Poly[]) =>
    polys
      .map((p) => `M${p.map(([h, y]) => `${h.toFixed(2)},${Y(y).toFixed(2)}`).join('L')}Z`)
      .join('');

  const placed = useMemo(() => placeLabels(all, flip, minH, maxH), [all, flip, minH, maxH]);
  const desc = [
    `${section.sides.left} on the left, ${section.sides.right} on the right.`,
    `Labelled: ${[...new Set(section.labels.map((l) => l.text))].join(comma())}.`,
    ...section.measures.map((m) => `Pocket at the ${m.site} site: ${m.mm} mm${m.bleeding ? ', bleeding when measured' : ''}.`),
  ].join(' ');

  const dim = (k: LayerKind) => !!emphasize?.length && !emphasize.includes(k) && !['bone', 'gum', 'enamel', 'dentin', 'pdl', 'pocket'].includes(k);
  const focus = (k: LayerKind) => !!emphasize?.includes(k);

  return (
    <figure className={cx('tsec', className)}>
      {caption && <figcaption className="tsec__caption">{caption}</figcaption>}
      <ScrollBox middle className="tsec__sheet" label={`Cross-section of tooth ${section.tooth}`}>
        <svg
          className="tsec__svg"
          viewBox={`${vbX.toFixed(2)} ${vbY.toFixed(2)} ${vbW.toFixed(2)} ${vbH.toFixed(2)}`}
          role="img"
          aria-labelledby={`${id}-t`}
          aria-describedby={`${id}-d`}
          data-axis={section.axis}
          data-layers={section.layers.map((l) => l.kind).join(' ')}
        >
          <title id={`${id}-t`}>{`Cross-section of tooth ${section.tooth} (${section.axis === 'bl' ? 'bucco-lingual' : 'mesio-distal'})`}</title>
          <desc id={`${id}-d`}>{desc}</desc>
          <defs>
            <pattern id={`${id}-bone`} width="1.6" height="1.6" patternUnits="userSpaceOnUse">
              <rect width="1.6" height="1.6" className="tsec__bone-fill" />
              <circle cx="0.4" cy="0.5" r="0.22" className="tsec__bone-dot" />
              <circle cx="1.2" cy="1.25" r="0.17" className="tsec__bone-dot" />
            </pattern>
            <pattern id={`${id}-plan`} width="0.9" height="0.9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="0.9" height="0.9" className="tsec__plan-fill" />
              <rect width="0.32" height="0.9" className="tsec__plan-line" />
            </pattern>
          </defs>
          {section.layers.map((layer: Layer, i) => (
            <path
              key={`${layer.kind}-${i}`}
              d={path(layer.polys)}
              className={cx(
                'tsec__layer',
                `tsec--${layer.kind}`,
                layer.material === 'Temporary' && 'tsec--temporary',
                layer.planned && 'is-planned',
                dim(layer.kind) && 'is-dim',
                focus(layer.kind) && 'is-focus',
              )}
              fill={layer.kind === 'bone' ? `url(#${id}-bone)` : layer.planned ? `url(#${id}-plan)` : layerFill(layer)}
              data-kind={layer.kind}
            />
          ))}
          {section.measures.map((m, i) => (
            <g key={`m${i}`} className={cx('tsec__probe', m.mm >= 4 && 'is-deep')} data-site={m.site}>
              <line x1={m.from[0]} y1={Y(m.from[1])} x2={m.to[0]} y2={Y(m.to[1])} />
              <circle cx={m.to[0]} cy={Y(m.to[1])} r="0.16" />
              {m.bleeding && <circle className="tsec__bleed" cx={m.from[0]} cy={Y(m.from[1] - 0.6)} r="0.24" />}
            </g>
          ))}
          {placed.map((l, i) => (
            <g key={`l${i}`} className={cx('tsec__label', `tsec__label--${l.kind}`, l.deep && 'is-deep', emphasize?.includes(l.kind) && 'is-focus')}>
              <polyline points={`${l.at[0]},${Y(l.at[1])} ${l.elbow},${l.ty} ${l.tx},${l.ty}`} />
              <circle cx={l.at[0]} cy={Y(l.at[1])} r="0.2" />
              <text x={l.side === 'left' ? l.tx - 0.4 : l.tx + 0.4} y={l.ty} textAnchor={l.side === 'left' ? 'end' : 'start'} dominantBaseline="middle">
                {l.text}
              </text>
            </g>
          ))}
          <text className="tsec__side" x={minH} y={vbY + 1.6} textAnchor="start">
            {section.sides.left}
          </text>
          <text className="tsec__side" x={maxH} y={vbY + 1.6} textAnchor="end">
            {section.sides.right}
          </text>
          <g className="tsec__scale" transform={`translate(${vbX + 1.2} ${vbY + vbH - 1.4})`}>
            <line x1="0" y1="0" x2="5" y2="0" />
            <line x1="0" y1="-0.4" x2="0" y2="0.4" />
            <line x1="5" y1="-0.4" x2="5" y2="0.4" />
            <text x="2.5" y="-0.8" textAnchor="middle">
              5 mm
            </text>
          </g>
        </svg>
      </ScrollBox>
    </figure>
  );
}

interface Labelled extends Label {
  deep?: boolean;
}

/** Pocket readings join the labels, so they are stacked with them and never overlap. */
function withMeasures(section: Section): Labelled[] {
  return [
    ...section.labels,
    ...section.measures.map((m): Labelled => ({ text: `Pocket ${m.mm} mm`, at: [(m.from[0] + m.to[0]) / 2, (m.from[1] + m.to[1]) / 2], side: m.side, kind: 'pocket', deep: m.mm >= 4 })),
  ];
}

interface Placed extends Labelled {
  tx: number;
  ty: number;
  elbow: number;
}

/** Stacks labels on each side in screen order with a minimum gap, so text never overlaps. */
function placeLabels(labels: readonly Labelled[], flip: boolean, minH: number, maxH: number): Placed[] {
  const out: Placed[] = [];
  for (const side of ['left', 'right'] as const) {
    const list = labels
      .filter((l) => l.side === side)
      .map((l) => ({ ...l, sy: flip ? l.at[1] : -l.at[1] }))
      .sort((a, b) => a.sy - b.sy);
    let last = -Infinity;
    const ys = list.map((l) => {
      const y = Math.max(l.sy, last + LABEL_GAP);
      last = y;
      return y;
    });
    const tx = side === 'left' ? minH - 1.2 : maxH + 1.2;
    list.forEach((l, i) => {
      const elbow = side === 'left' ? Math.min(l.at[0] - 0.8, minH - 0.4) : Math.max(l.at[0] + 0.8, maxH + 0.4);
      out.push({ ...l, tx, ty: ys[i]!, elbow });
    });
  }
  return out;
}
