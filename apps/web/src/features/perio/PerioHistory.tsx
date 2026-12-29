import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { clinicalApi, type PatientChart } from '../../data/endpoints';
import { formatDate } from '../../data/dates';
import { useAsync } from '../../lib/useAsync';
import { buttonClass } from '../../components/ui/Button';
import { SelectField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { PerioChartView, PerioSummaryPanel } from './PerioChart';
import { absentTeeth, type PerioExam } from './perioModel';

/** Patient record: every signed periodontal chart, one at a time, compared with any other. */
export function PerioHistory({ patientId }: { patientId: string }) {
  const state = useAsync(() => Promise.all([clinicalApi.perio(patientId), clinicalApi.chart(patientId)]), [patientId]);
  return (
    <Async state={state} loadingLabel="Loading periodontal charts" rows={3}>
      {([{ exams }, chart]) =>
        exams.length ? (
          <Exams exams={exams} chart={chart} />
        ) : (
          <EmptyState compact bare icon="tooth" title="No periodontal charts yet" body="A six-point chart is recorded in a visit’s Examination step and appears here once the visit is signed." />
        )
      }
    </Async>
  );
}

function Exams({ exams, chart }: { exams: PerioExam[]; chart: PatientChart }) {
  // Exams come newest first.
  const [selectedId, setSelectedId] = useState(exams[0]!.visitId);
  const selected = exams.find((e) => e.visitId === selectedId) ?? exams[0]!;
  const olderDefault = exams[exams.indexOf(selected) + 1]?.visitId ?? '';
  const [compareId, setCompareId] = useState<string | null>(null); // null = the exam before the selected one
  const baseId = compareId ?? olderDefault;
  const base = exams.find((e) => e.visitId === baseId && e.visitId !== selected.visitId) ?? null;
  // Teeth absent at the time of the selected exam (the dental chart as it was then).
  const absent = useMemo(() => absentTeeth(chart.events.filter((e) => e.date <= selected.date)), [chart.events, selected.date]);
  const label = (e: PerioExam) => `${formatDate(e.date)} · ${e.doctorName}`;

  return (
    <div className="stack">
      <div className="perio-history__pick">
        <SelectField
          label="Chart"
          value={selected.visitId}
          options={exams.map((e) => ({ value: e.visitId, label: label(e) }))}
          onChange={(e) => {
            setSelectedId(e.target.value);
            setCompareId(null);
          }}
        />
        <SelectField
          label="Compare with"
          value={base?.visitId ?? ''}
          options={[{ value: '', label: 'No comparison' }, ...exams.filter((e) => e.visitId !== selected.visitId).map((e) => ({ value: e.visitId, label: label(e) }))]}
          onChange={(e) => setCompareId(e.target.value)}
        />
        <Link to={`/print/perio/${selected.visitId}`} className={buttonClass('secondary')}>
          <Icon name="printer" size={18} /> Print this chart
        </Link>
      </div>
      <PerioSummaryPanel chart={selected.chart} previous={base} />
      <PerioChartView key={`${selected.visitId}-${base?.visitId ?? ''}`} chart={selected.chart} previous={base} absent={absent} label={`Periodontal chart of ${formatDate(selected.date)}`} />
      {selected.chart.note && (
        <p className="perio-last">
          <strong>Note:</strong> {selected.chart.note}
        </p>
      )}
      <DataTable<PerioExam>
        caption="Periodontal charts over time"
        empty={null}
        rows={exams}
        rowKey={(e) => e.visitId}
        columns={[
          { key: 'date', header: 'Date', kind: 'primary', render: (e) => (e.visitId === selected.visitId ? <strong>{formatDate(e.date)}</strong> : formatDate(e.date)) },
          { key: 'doctor', header: 'Doctor', render: (e) => e.doctorName },
          { key: 'sites', header: 'Sites', render: (e) => e.summary.sitesProbed },
          { key: 'bop', header: 'Bleeding', render: (e) => (e.summary.bleedingPercent == null ? '—' : `${e.summary.bleedingPercent}%`) },
          { key: 'plaque', header: 'Plaque', render: (e) => (e.summary.plaquePercent == null ? '—' : `${e.summary.plaquePercent}%`) },
          {
            key: 'pockets',
            header: 'Sites ≥4 mm',
            render: (e) => (
              <>
                {e.summary.pd4Plus}
                {e.summary.pd6Plus ? <span className="muted block">{e.summary.pd6Plus} at ≥6 mm</span> : null}
              </>
            ),
          },
          { key: 'max', header: 'Deepest', render: (e) => (e.summary.maxPd == null ? '—' : `${e.summary.maxPd} mm`) },
          { key: 'cal', header: 'Mean CAL', render: (e) => (e.summary.meanCal == null ? '—' : `${e.summary.meanCal.toFixed(1)} mm`) },
        ]}
      />
    </div>
  );
}
