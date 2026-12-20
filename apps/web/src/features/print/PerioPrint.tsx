import { Fragment, useMemo } from 'react';
import { formatDate } from '../../data/dates';
import type { VisitDetail } from '../../data/endpoints';
import { cx } from '../../components/ui/Button';
import { draftEvents } from '../chart/chartModel';
import { absentTeeth, archTeeth, cal, cleanChart, displaySites, sideLabel, summarize, toothOf, type Arch, type PerioChart, type PerioTooth, type Side } from '../perio/perioModel';

type RowDef = { label: string; cell: (t: PerioTooth, site: number) => { text: string; strong?: boolean } };

/** Nothing marked may also mean not checked, so it is never printed as 0%. */
const percent = (v: number | null) => (v ? `${v}% of sites` : 'none marked');
const show = (v: number | null) => (v == null ? '' : String(v));

const ROWS: RowDef[] = [
  { label: 'Depth', cell: (t, s) => ({ text: show(t.pd[s] ?? null), strong: (t.pd[s] ?? 0) >= 4 }) },
  { label: 'Recession', cell: (t, s) => ({ text: show(t.recession[s] ?? null) }) },
  { label: 'Attachment loss', cell: (t, s) => ({ text: show(cal(t, s)) }) },
  // Letters, not colours: the chart must read the same on a black-and-white printer.
  { label: 'Bleeding, pus, plaque', cell: (t, s) => ({ text: `${t.bleeding[s] ? 'B' : ''}${t.suppuration[s] ? 'S' : ''}${t.plaque[s] ? 'P' : ''}` }) },
];

/** A signed six-point chart on paper: figures in tables, upper jaw above lower jaw, as seen facing the patient. */
export function PerioPrintBody({ visit, chart }: { visit: VisitDetail; chart: PerioChart }) {
  const clean = cleanChart(chart)!;
  const s = summarize(clean);
  const absent = useMemo(() => absentTeeth([...visit.chartEvents, ...draftEvents(visit.draft.toothFindings, visit.appointment.date, visit.id)]), [visit]);
  const figures = [
    ['Sites probed', `${s.sitesProbed} on ${s.teeth} ${s.teeth === 1 ? 'tooth' : 'teeth'}`],
    ['Bleeding', percent(s.bleedingPercent)],
    ['Plaque', percent(s.plaquePercent)],
    ['Sites 4 mm or deeper', `${s.pd4Plus}${s.pd6Plus ? ` (6 mm or deeper: ${s.pd6Plus})` : ''}`],
    ['Deepest pocket', s.maxPd == null ? '—' : `${s.maxPd} mm`],
    ['Mean attachment loss', s.meanCal == null ? '—' : `${s.meanCal.toFixed(1)} mm`],
  ];
  const diagnosis = (visit.specialty ?? []).find((e) => e.specialty === 'periodontics');
  return (
    <>
      <dl className="print-perio__figures">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {diagnosis && (
        <p>
          <strong>Dentist’s diagnosis and stage:</strong> {diagnosis.stage}. {diagnosis.lines.join('. ')}
        </p>
      )}
      {(['upper', 'lower'] as const).map((arch) => (
        <ArchTable key={arch} arch={arch} chart={clean} absent={absent} />
      ))}
      {clean.note && (
        <p>
          <strong>Note:</strong> {clean.note}
        </p>
      )}
      <p className="print-muted print-perio__key">
        Millimetres, three sites per side in the order shown facing the patient. Depths of 4 mm or more are bold. Recession below zero: the gum covers the enamel edge. B bleeding, S pus, P plaque. Furcation grades 1–3 in the order of the entrances. ✕ tooth absent. Charted {formatDate(visit.appointment.date)}.
      </p>
    </>
  );
}

function ArchTable({ arch, chart, absent }: { arch: Arch; chart: PerioChart; absent: ReadonlySet<number> }) {
  const teeth = archTeeth(arch);
  // The outer side of the jaw on top for the upper teeth and below for the lower teeth, as on the screen chart.
  const sides: Side[] = arch === 'upper' ? ['buccal', 'lingual'] : ['lingual', 'buccal'];
  const numbers = (
    <tr className="print-perio__teeth">
      <th scope="row">{arch === 'upper' ? 'Upper' : 'Lower'}</th>
      {teeth.map((t) => (
        <th key={t} scope="col" colSpan={3}>
          {t}
          {absent.has(t) && !toothOf(chart, t) ? ' ✕' : ''}
        </th>
      ))}
    </tr>
  );
  const perTooth = (label: string, value: (t: PerioTooth) => string) => (
    <tr>
      <th scope="row">{label}</th>
      {teeth.map((n) => {
        const t = toothOf(chart, n);
        return (
          <td key={n} colSpan={3} className="is-edge">
            {t ? value(t) : ''}
          </td>
        );
      })}
    </tr>
  );
  return (
    <table className="print-perio" aria-label={`${arch === 'upper' ? 'Upper' : 'Lower'} jaw`}>
      <tbody>
        {numbers}
        {perTooth('Mobility', (t) => (t.mobility ? String(t.mobility) : ''))}
        {perTooth('Furcation', (t) => t.furcation.map((f) => (f == null ? '–' : f)).join(' ').replace(/^[–\s]*$/, ''))}
        {sides.map((side) => (
          <Fragment key={side}>
            <tr className="print-perio__side">
              <th scope="rowgroup" colSpan={1 + teeth.length * 3}>
                {sideLabel(arch, side)}
              </th>
            </tr>
            {ROWS.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                {teeth.flatMap((n) => {
                  const t = toothOf(chart, n);
                  return displaySites(n, side).map((site, i) => {
                    const c = t ? row.cell(t, site) : { text: '' };
                    return (
                      <td key={`${n}-${site}`} className={cx(i === 0 && 'is-edge', c.strong && 'is-strong')}>
                        {c.text}
                      </td>
                    );
                  });
                })}
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}
