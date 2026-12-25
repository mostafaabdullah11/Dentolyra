import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '../../lib/money';
import { locale } from '../../i18n/language';

/**
 * Report charts (inline SVG). Colours validated with the dataviz palette script, each theme on its own surface
 * (business.css): light charged #2f6fd6, received #0f8a6f, spent #d97a1e on #fff; dark #5b95f0, #2fb48f, #de8530 on
 * #101a20 (all checks pass). One axis, a hover layer, a legend and a table alternative next to each chart.
 */
export const SERIES = [
  { key: 'charged', label: 'Charged', color: 'var(--series-charged)' },
  { key: 'received', label: 'Received', color: 'var(--series-received)' },
  { key: 'spent', label: 'Spent', color: 'var(--series-spent)' },
] as const;

type MonthRow = { month: string; charged: number; received: number; spent: number };

const monthShort = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString(locale(), { month: 'short', year: '2-digit', timeZone: 'UTC' });

function niceMax(v: number) {
  if (v <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
const short = (v: number) => (v >= 1_000_000 ? `${v / 1_000_000}M` : v >= 1000 ? `${v / 1000}k` : String(v));

/** Bar with a 4px rounded end away from the baseline (negative values never occur here). */
function bar(x: number, y: number, w: number, h: number) {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** The width the chart may use: it fills its card and scrolls only when the months do not fit. */
function useRoom() {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(([e]) => setRoom(Math.floor(e!.contentRect.width)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, room] as const;
}

export function MonthBars({ rows }: { rows: MonthRow[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [box, room] = useRoom();
  const width = Math.max(320, rows.length * 84 + 56, room);
  const height = 220;
  const left = 48;
  const top = 12;
  const plot = height - top - 28;
  const max = niceMax(Math.max(0, ...rows.flatMap((r) => [r.charged, r.received, r.spent])));
  const col = (width - left - 8) / Math.max(1, rows.length);
  const barW = Math.min(18, (col - 16) / 3 - 2);
  const y = (v: number) => top + plot - (Math.max(0, v) / max) * plot;
  return (
    <figure className="chart">
      <div className="chart__legend" aria-hidden="true">
        {SERIES.map((s) => (
          <span key={s.key}>
            <i style={{ background: s.color }} /> {s.label}
          </span>
        ))}
      </div>
      <div className="chart__scroll" ref={box}>
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="Charged, received and spent per month. The table below has the same numbers." onMouseLeave={() => setHover(null)}>
          {[0, 0.25, 0.5, 0.75, 1].map((t) => (
            <g key={t}>
              <line x1={left} x2={width - 8} y1={y(max * t)} y2={y(max * t)} className="chart__grid" />
              <text x={left - 6} y={y(max * t) + 4} textAnchor="end" className="chart__tick">
                {short(max * t)}
              </text>
            </g>
          ))}
          {rows.map((r, i) => {
            const x0 = left + i * col + (col - (barW * 3 + 4)) / 2;
            return (
              <g key={r.month}>
                {hover === i && <rect x={left + i * col} y={top} width={col} height={plot} className="chart__hover" />}
                {SERIES.map((s, j) => {
                  const v = r[s.key];
                  return <path key={s.key} d={bar(x0 + j * (barW + 2), y(v), barW, top + plot - y(v))} style={{ fill: s.color }} />;
                })}
                <text x={left + i * col + col / 2} y={height - 8} textAnchor="middle" className="chart__tick">
                  {monthShort(r.month)}
                </text>
                <rect x={left + i * col} y={top} width={col} height={plot + 20} fill="transparent" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} role="img" aria-label={`${monthShort(r.month)}: charged ${formatMoney(r.charged)}, received ${formatMoney(r.received)}, spent ${formatMoney(r.spent)}`} />
              </g>
            );
          })}
          <line x1={left} x2={width - 8} y1={top + plot} y2={top + plot} className="chart__axis" />
        </svg>
        {hover !== null && rows[hover] && (
          <div className="chart__tip" style={{ left: Math.min(width - 190, left + hover * col + col / 2 + 8) }} role="status">
            <strong>{monthShort(rows[hover].month)}</strong>
            {SERIES.map((s) => (
              <span key={s.key}>
                <i style={{ background: s.color }} /> {s.label} {formatMoney(rows[hover]![s.key])}
              </span>
            ))}
          </div>
        )}
      </div>
      <details className="chart__table">
        <summary>Show as a table</summary>
        <table className="table">
          <caption className="visually-hidden">Money per month</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              {SERIES.map((s) => (
                <th key={s.key} scope="col">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month}>
                <th scope="row">{monthShort(r.month)}</th>
                <td>{formatMoney(r.charged)}</td>
                <td>{formatMoney(r.received)}</td>
                <td>{formatMoney(r.spent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Bookings by weekday and hour: one hue, light to dark (sequential). */
export function BusyHeatmap({ cells }: { cells: { day: number; hour: number; count: number }[] }) {
  const [hover, setHover] = useState<{ day: number; hour: number; count: number } | null>(null);
  if (cells.length === 0) return <p className="muted">No bookings in this period.</p>;
  const hours = cells.map((c) => c.hour);
  const from = Math.min(8, ...hours);
  const to = Math.max(18, ...hours);
  const max = Math.max(...cells.map((c) => c.count));
  const get = (d: number, h: number) => cells.find((c) => c.day === d && c.hour === h)?.count ?? 0;
  const cols = to - from + 1;
  const cell = 26;
  const left = 40;
  const width = left + cols * (cell + 2);
  const height = 7 * (cell + 2) + 22;
  const days = [6, 0, 1, 2, 3, 4, 5]; // the clinic week starts on Saturday
  return (
    <figure className="chart">
      <div className="chart__scroll">
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="Bookings by weekday and hour. Darker means more bookings. The table below has the numbers." onMouseLeave={() => setHover(null)}>
          {days.map((d, row) => (
            <g key={d}>
              <text x={left - 6} y={row * (cell + 2) + cell / 2 + 4} textAnchor="end" className="chart__tick">
                {DAYS[d]}
              </text>
              {Array.from({ length: cols }, (_, i) => {
                const h = from + i;
                const n = get(d, h);
                const shade = n === 0 ? 0 : 0.15 + 0.85 * (n / max);
                return (
                  <rect
                    key={h}
                    x={left + i * (cell + 2)}
                    y={row * (cell + 2)}
                    width={cell}
                    height={cell}
                    rx={3}
                    style={{ fill: n === 0 ? 'var(--heat-empty)' : `rgb(var(--heat) / ${shade.toFixed(2)})` }}
                    stroke={hover?.day === d && hover.hour === h ? 'var(--c-ink)' : 'none'}
                    strokeWidth={2}
                    onMouseEnter={() => setHover({ day: d, hour: h, count: n })}
                  />
                );
              })}
            </g>
          ))}
          {Array.from({ length: cols }, (_, i) =>
            (from + i) % 2 === 0 ? (
              <text key={i} x={left + i * (cell + 2) + cell / 2} y={height - 6} textAnchor="middle" className="chart__tick">
                {from + i}
              </text>
            ) : null,
          )}
        </svg>
        {hover && (
          <div className="chart__tip" role="status">
            <strong>
              {DAYS[hover.day]} {String(hover.hour).padStart(2, '0')}:00
            </strong>
            <span>
              {hover.count} booking{hover.count === 1 ? '' : 's'}
            </span>
          </div>
        )}
      </div>
      <p className="chart__note">Darker = more bookings (most: {max} in one hour).</p>
      <details className="chart__table">
        <summary>Show as a table</summary>
        <table className="table">
          <caption className="visually-hidden">Bookings by weekday and hour</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Hour</th>
              <th scope="col">Bookings</th>
            </tr>
          </thead>
          <tbody>
            {cells.map((c) => (
              <tr key={`${c.day}-${c.hour}`}>
                <td>{DAYS[c.day]}</td>
                <td>{String(c.hour).padStart(2, '0')}:00</td>
                <td>{c.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
