import { useState } from 'react';
import { formatDate, formatMonthShort } from '../../data/dates';
import { showValue, type FieldDef } from './specialtyModel';

const W = 300;
const H = 132;
const PAD = { left: 34, right: 14, top: 14, bottom: 22 };
const DAY = 86_400_000;

/** Round steps for a small axis: 1, 2 or 5 times a power of ten. */
function scale(values: number[]) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || Math.max(Math.abs(high) * 0.2, 1);
  const raw = span / 2;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  const from = Math.floor(low / step) * step;
  let to = Math.ceil(high / step) * step;
  if (to === from) to += step;
  const ticks: number[] = [];
  for (let t = from; t <= to + step / 1000; t += step) ticks.push(Math.round(t * 1000) / 1000);
  return { from, to, ticks };
}

/**
 * One measurement over the visits of a treatment. Positions follow the calendar, so a long gap looks long. The same
 * values are written in the visits below the chart, which is its table view.
 */
export function TrendChart({ field, points }: { field: FieldDef; points: { date: string; value: number }[] }) {
  const [active, setActive] = useState<number | null>(null);
  const days = points.map((p) => Date.parse(`${p.date}T12:00:00Z`) / DAY);
  const first = days[0]!;
  const range = days[days.length - 1]! - first;
  const y = scale(points.map((p) => p.value));
  const px = (i: number) => PAD.left + (range > 0 ? (days[i]! - first) / range : points.length > 1 ? i / (points.length - 1) : 0.5) * (W - PAD.left - PAD.right);
  const py = (v: number) => PAD.top + (1 - (v - y.from) / (y.to - y.from)) * (H - PAD.top - PAD.bottom);
  const last = points.length - 1;
  const shown = active ?? last;
  const label = field.unit ? `${field.label} (${field.unit})` : field.label;
  const year = (i: number) => points[i]!.date.slice(0, 4);
  return (
    <figure className="spec-trend">
      <figcaption>
        <span>{label}</span>
        <strong>{showValue(field, points[shown]!.value)}</strong>
        <small>{formatDate(points[shown]!.date)}</small>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${label}: ${points.map((p) => `${formatDate(p.date)} ${showValue(field, p.value)}`).join(', ')}`} onMouseLeave={() => setActive(null)}>
        {y.ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={py(t)} y2={py(t)} className="spec-trend__grid" />
            <text x={PAD.left - 6} y={py(t) + 3.5} textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        <text x={px(0)} y={H - 5} textAnchor="start">
          {formatMonthShort(points[0]!.date)} {year(0)}
        </text>
        {range > 0 && (
          <text x={px(last)} y={H - 5} textAnchor="end">
            {formatMonthShort(points[last]!.date)} {year(last)}
          </text>
        )}
        {active !== null && <line x1={px(active)} x2={px(active)} y1={PAD.top} y2={H - PAD.bottom} className="spec-trend__cursor" />}
        <polyline points={points.map((p, i) => `${px(i)},${py(p.value)}`).join(' ')} className="spec-trend__line" />
        {points.map((p, i) => (
          <g key={`${p.date}-${i}`} tabIndex={0} role="img" aria-label={`${formatDate(p.date)}: ${showValue(field, p.value)}`} className="spec-trend__point" onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}>
            <circle cx={px(i)} cy={py(p.value)} r={12} className="spec-trend__hit" />
            <circle cx={px(i)} cy={py(p.value)} r={shown === i ? 5 : 4} className="spec-trend__dot" />
          </g>
        ))}
      </svg>
    </figure>
  );
}
