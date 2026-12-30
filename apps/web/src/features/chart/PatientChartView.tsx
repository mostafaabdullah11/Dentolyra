import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { ageFrom, formatDate } from '../../data/dates';
import { clinicalApi, type PatientChart } from '../../data/endpoints';
import { useAsync } from '../../lib/useAsync';
import { ToothChart, type Dentition } from '../../components/domain/ToothChart';
import { Button } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert } from '../../components/ui/Display';
import { CheckboxField, SelectField } from '../../components/ui/Field';
import { Async, EmptyState, LoadingState } from '../../components/ui/States';
import { webglAvailable } from '../odontogram/webgl';
import { describe, diffCharts, replay, type ActiveCondition, type ChartEvent } from './chartModel';
import { openWorkEvents } from './ChartStep';
import { ToothImages } from '../imaging/ToothImages';

const Odontogram3D = lazy(() => import('../odontogram/Odontogram3D'));

/** Whole years between a date of birth and a date (both yyyy-mm-dd). */
function ageOn(dob: string | null | undefined, date: string | undefined) {
  if (!dob || !date) return undefined;
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  return y! - by! - (m! < bm! || (m === bm && d! < bd!) ? 1 : 0);
}

const text = (tooth: number, a: ActiveCondition) => (a.condition === 'other' ? a.label : describe(tooth, a.condition, a.surfaces, a.status, a.material));

/** The patient's chart over time: after any signed visit, a comparison of two visits with the list of changes, and a time-lapse. */
export function PatientChartView({ patientId }: { patientId: string }) {
  const state = useAsync(() => clinicalApi.chart(patientId), [patientId]);
  return (
    <Async state={state} loadingLabel="Loading dental chart" rows={3}>
      {(data) => <ChartOverTime data={data} patientId={patientId} />}
    </Async>
  );
}

export function ChartOverTime({ data, patientId }: { data: PatientChart; patientId?: string }) {
  // One step per signed visit (events arrive in signing order, so a visit's entries are contiguous); two visits on the same day stay apart.
  const dates = useMemo(() => {
    const out: { visitId: string; date: string; doctor?: string; end: number }[] = [];
    data.events.forEach((e, i) => {
      const last = out.at(-1);
      if (last && last.visitId === e.visitId) last.end = i;
      else out.push({ visitId: e.visitId, date: e.date, doctor: e.doctor, end: i });
    });
    return out;
  }, [data.events]);
  const age = ageFrom(data.dateOfBirth ?? undefined);
  const hasPrimary = data.events.some((e) => e.tooth >= 51);
  const [dentition, setDentition] = useState<Dentition>(hasPrimary ? (data.events.some((e) => e.tooth < 51) || (age ?? 0) >= 6 ? 'mixed' : 'primary') : age !== undefined && age < 13 ? 'mixed' : 'permanent');
  const [at, setAt] = useState(dates.length - 1);
  const [compare, setCompare] = useState<number | null>(dates.length > 1 ? dates.length - 2 : null);
  const [showOpen, setShowOpen] = useState(true);
  const [playing, setPlaying] = useState(false);
  const has3d = useMemo(() => webglAvailable(), []);
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [selected, setSelected] = useState(46);
  const [failure, setFailure] = useState<string>();
  const onError = useCallback((m: string) => {
    setFailure(m);
    setView('2d');
  }, []);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setAt((i) => (i + 1 < dates.length ? i + 1 : i)), 1400);
    return () => window.clearInterval(id);
  }, [playing, dates.length]);
  useEffect(() => {
    if (playing && at >= dates.length - 1) setPlaying(false);
  }, [playing, at, dates.length]);

  const upTo = (i: number): ChartEvent[] => (dates[i] ? data.events.slice(0, dates[i].end + 1) : []);
  const isLatest = at === dates.length - 1;
  const open = useMemo(() => openWorkEvents(data.openWork.map((w) => ({ ...w, source: w.source === 'plan' ? 'plan' : 'visit' })), dates.at(-1)?.date ?? ''), [data.openWork, dates]);
  const current = useMemo(() => replay([...upTo(at), ...(isLatest && showOpen ? open : [])]), [at, isLatest, showOpen, open, data.events, dates]);
  const before = useMemo(() => (compare === null ? null : replay(upTo(compare))), [compare, data.events, dates]);
  const changes = useMemo(() => (before ? diffCharts(before, replay(upTo(at))) : []), [before, at, data.events, dates]);
  const changed = useMemo(() => new Set(changes.map((c) => c.tooth)), [changes]);

  if (!dates.length)
    return <EmptyState compact bare icon="file" title="No charted teeth yet" body="Chart entries appear here once a visit with a dental chart is signed." />;

  const dateLabel = (i: number) => `Visit ${i + 1} · ${formatDate(dates[i]!.date)}${dates[i]!.doctor ? ` · ${dates[i]!.doctor}` : ''}`;
  const options = dates.map((d, i) => ({ value: String(i), label: `Visit ${i + 1} · ${formatDate(d.date)}` }));

  return (
    <div className="stack">
      <div className="chart-time">
        <SelectField label="Chart after" value={String(at)} onChange={(e) => setAt(Number(e.target.value))} options={options} />
        <SelectField
          label="Compare with"
          value={compare === null ? '' : String(compare)}
          placeholder="No comparison"
          onChange={(e) => setCompare(e.target.value === '' ? null : Number(e.target.value))}
          options={options.filter((o) => Number(o.value) !== at)}
        />
        <div className="chart-time__actions">
          <Button
            variant="secondary"
            size="sm"
            disabled={dates.length < 2}
            onClick={() => {
              if (!playing) {
                setCompare(null);
                setAt(0);
              }
              setPlaying(!playing);
            }}
          >
            {playing ? 'Stop' : 'Play history'}
          </Button>
        </div>
      </div>
      <div className="row row--between" style={{ alignItems: 'center' }}>
        <Segmented
          label="Dentition"
          value={dentition}
          onChange={setDentition}
          options={[
            { value: 'permanent', label: 'Permanent' },
            { value: 'mixed', label: 'Mixed' },
            { value: 'primary', label: 'Primary' },
          ]}
        />
        {isLatest && data.openWork.length > 0 && <CheckboxField label="Show open planned work" checked={showOpen} onChange={setShowOpen} />}
        {has3d && (
          <Segmented
            label="Chart view"
            value={view}
            onChange={(v) => {
              setFailure(undefined);
              setView(v);
            }}
            options={[
              { value: '2d', label: '2D chart' },
              { value: '3d', label: '3D model' },
            ]}
          />
        )}
      </div>
      {failure && <Alert tone="warning">{failure} Showing the 2D chart instead.</Alert>}
      <p className="visually-hidden" aria-live="polite">
        Showing the chart on {formatDate(dates[at]!.date)}
      </p>
      {view === '3d' ? (
        <figure className="chart-compare__item">
          <figcaption>{before ? `After · ${dateLabel(at)}` : `Chart after ${dateLabel(at)}`}</figcaption>
          <Suspense fallback={<LoadingState label="Loading 3D model" rows={2} />}>
            <Odontogram3D selected={selected} onSelect={setSelected} state={current} onError={onError} dentition={dentition} ageYears={ageOn(data.dateOfBirth, dates[at]!.date)} />
          </Suspense>
        </figure>
      ) : (
      <div className={before ? 'chart-compare' : undefined}>
        {before && compare !== null && (
          <figure className="chart-compare__item">
            <figcaption>Before · {dateLabel(compare)}</figcaption>
            <ToothChart state={before} dentition={dentition} highlight={changed} showKey={false} label={`Chart on ${formatDate(dates[compare]!.date)}`} />
          </figure>
        )}
        <figure className="chart-compare__item">
          {before && <figcaption>After · {dateLabel(at)}</figcaption>}
          <ToothChart state={current} dentition={dentition} highlight={before ? changed : undefined} label={`Chart on ${formatDate(dates[at]!.date)}`} selected={patientId ? selected : undefined} onSelect={patientId ? setSelected : undefined} />
        </figure>
      </div>
      )}
      {patientId && (
        <div className="chart-tooth-images">
          <p className="field__hint">Select a tooth on the chart to see its X-rays and photos.</p>
          <ToothImages patientId={patientId} tooth={selected} />
        </div>
      )}
      {before && (
        <section aria-label="Changes between the two visits">
          <h3>Changes {compare! < at ? 'since' : 'compared with'} {dateLabel(compare!)}</h3>
          {changes.length ? (
            <ul className="list list--boxed">
              {changes.map((c) => (
                <li key={c.tooth} className="list__item">
                  <div>
                    <div className="list__title">Tooth {c.tooth}</div>
                    {c.added.map((a, i) => (
                      <div key={`a${i}`} className="list__meta chart-change chart-change--added">
                        + {text(c.tooth, a)}
                      </div>
                    ))}
                    {c.removed.map((a, i) => (
                      <div key={`r${i}`} className="list__meta chart-change chart-change--removed">
                        − {text(c.tooth, a)}
                      </div>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No chart changes between these visits.</p>
          )}
        </section>
      )}
    </div>
  );
}
