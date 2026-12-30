import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { formatDate, todayIso } from '../../data/dates';
import { formatInstant } from '../../data/clinicClock';
import { specialtyApi, type SpecialtyFollowUp } from '../../data/endpoints';
import { useAsync } from '../../lib/useAsync';
import { Button, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Badge, type Tone } from '../../components/ui/Display';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { loadSpecialtyForms } from './forms';
import { SpecialtyImages } from './SpecialtyFacts';
import { Disclosure, EntryLines, STATUS_TONE } from './SpecialtyStep';
import { latestValues, showValue, stagesOf, trends, type SpecialtyDef, type SpecialtyRecord } from './specialtyModel';
import { TrendChart } from './TrendChart';

/** Patient record: every specialist treatment with its stages, measurements over time, images and visits. */
export function SpecialtyHistory({ patientId }: { patientId: string }) {
  const state = useAsync(() => Promise.all([specialtyApi.records(patientId), loadSpecialtyForms()]), [patientId]);
  return (
    <Async state={state} loadingLabel="Loading specialist care" rows={3}>
      {([data, forms]) =>
        data.records?.length ? (
          <Records patientId={patientId} records={data.records} forms={forms} />
        ) : (
          <EmptyState compact bare icon="clipboard" title="No specialist care yet" body="A dentist starts a record in a visit’s Specialist care step. It appears here once the visit is signed." />
        )
      }
    </Async>
  );
}

function Records({ patientId, records, forms }: { patientId: string; records: SpecialtyRecord[]; forms: SpecialtyDef[] }) {
  const { hash } = useLocation();
  const target = hash.startsWith('#record-') ? hash.slice(8) : null;
  const present = forms.filter((f) => records.some((r) => r.specialty === f.id));
  const [filter, setFilter] = useState('all');
  const shown = records.filter((r) => filter === 'all' || r.specialty === filter);
  // A link from the follow-up list points at one record.
  useEffect(() => {
    if (target) document.getElementById(`record-${target}`)?.scrollIntoView?.({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [target]);
  return (
    <div className="stack">
      {present.length > 1 && (
        <Segmented label="Specialty" value={filter} onChange={setFilter} options={[{ value: 'all', label: `All (${records.length})` }, ...present.map((f) => ({ value: f.id, label: f.label }))]} />
      )}
      {shown.map((r) => (
        <RecordCard key={r.id} record={r} def={forms.find((f) => f.id === r.specialty)} patientId={patientId} marked={r.id === target} />
      ))}
    </div>
  );
}

/** What is being waited for or due, most urgent first. Dates only: nothing is sent to anyone. */
export function dueNotes(r: SpecialtyRecord, today = todayIso()): { text: string; tone: Tone; date: string; late: boolean }[] {
  const notes = r.awaiting.map((a) => {
    const late = !!a.due && a.due < today;
    return { text: `${a.label}: sent ${formatDate(a.sent)}${a.due ? `, ${late ? 'was due' : 'due'} ${formatDate(a.due)}` : ', not back yet'}`, tone: (late ? 'danger' : 'info') as Tone, date: a.due ?? a.sent, late };
  });
  if (r.reviewDue) {
    const late = r.reviewDue <= today;
    notes.push({ text: late ? `Review was due ${formatDate(r.reviewDue)}` : `Review due ${formatDate(r.reviewDue)}`, tone: late ? 'warning' : 'neutral', date: r.reviewDue, late });
  }
  return notes.sort((a, b) => Number(b.late) - Number(a.late) || a.date.localeCompare(b.date));
}

function RecordCard({ record: r, def, patientId, marked }: { record: SpecialtyRecord; def?: SpecialtyDef; patientId: string; marked: boolean }) {
  const signed = useMemo(() => r.entries.filter((e) => !e.draft), [r.entries]);
  const [all, setAll] = useState(false);
  const newest = [...r.entries].reverse();
  const visits = all ? newest : newest.slice(0, 2);
  const lines = useMemo(() => (def ? trends(def, signed) : []), [def, signed]);
  const latest = useMemo(() => latestValues(signed), [signed]);
  const fields = def?.groups.flatMap((g) => g.fields).filter((f) => latest[f.key]) ?? [];
  const notes = dueNotes(r);
  return (
    <article className={cx('spec-record', marked && 'is-marked')} id={`record-${r.id}`} aria-label={r.title}>
      <header className="spec-record__head">
        <div>
          <h3>{r.title}</h3>
          <p>
            {r.specialtyLabel} · since {formatDate(r.openedOn)}
          </p>
        </div>
        {r.draftOnly ? <Badge tone="warning">In your unsigned visit</Badge> : <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>}
      </header>
      {def && <StageTrack def={def} record={r} />}
      {notes.length > 0 && (
        <ul className="spec-notes">
          {notes.map((n) => (
            <li key={n.text}>
              <Badge tone={n.tone}>{n.text}</Badge>
            </li>
          ))}
        </ul>
      )}
      {lines.length > 0 && (
        <div className="spec-trends" role="group" aria-label={`Measurements over time, ${r.title}`}>
          {lines.map((t) => (
            <TrendChart key={t.field.key} field={t.field} points={t.points} />
          ))}
        </div>
      )}
      {(r.teeth.length > 0 || (def?.imageKinds.length ?? 0) > 0) && <SpecialtyImages patientId={patientId} teeth={r.teeth} kinds={def?.imageKinds ?? []} />}
      <ol className="spec-history">
        {visits.map((e) => (
          <li key={e.visitId}>
            <p>
              <strong>{e.stage}</strong> · {e.date ? formatDate(e.date) : ''} · {e.doctor} {e.draft && <Badge tone="warning">Your draft</Badge>}
            </p>
            <EntryLines lines={e.lines} />
            <Link to={`/doctor/visits/${e.visitId}/specialty`} className="btn btn--link btn--sm">
              Open visit
            </Link>
          </li>
        ))}
      </ol>
      {newest.length > 2 && (
        <Button variant="secondary" size="sm" onClick={() => setAll((x) => !x)}>
          {all ? 'Show the last two visits' : `Show all ${newest.length} visits`}
        </Button>
      )}
      {signed.length > 1 && fields.length > 0 && (
        <Disclosure title={`Latest value of everything recorded (${fields.length})`}>
          <dl className="spec-latest">
            {fields.map((f) => (
              <div key={f.key}>
                <dt>{f.label}</dt>
                <dd>
                  {showValue(f, latest[f.key]!.value)} <small>{latest[f.key]!.date ? formatDate(latest[f.key]!.date!) : ''}</small>
                </dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      )}
    </article>
  );
}

/** The stages of this kind of treatment: which were recorded, and where it stands now. */
function StageTrack({ def, record: r }: { def: SpecialtyDef; record: SpecialtyRecord }) {
  const seen = new Set(r.entries.filter((e) => !e.draft).map((e) => e.stage));
  return (
    <ol className="spec-track" aria-label="Stages">
      {stagesOf(def, r.kind).map((s) => {
        const now = s === r.stage && !r.draftOnly;
        return (
          <li key={s} className={cx(seen.has(s) && 'is-done', now && 'is-now')} aria-current={now ? 'step' : undefined}>
            <span aria-hidden="true">{seen.has(s) && <Icon name="check" size={12} />}</span>
            {s}
            {seen.has(s) && <span className="visually-hidden"> (recorded)</span>}
          </li>
        );
      })}
    </ol>
  );
}

/* ---------------- Follow-ups page ---------------- */

/** Specialist treatments this dentist saw last: overdue work, results and reviews first, the rest on request. */
export function SpecialtyFollowUps({ rows }: { rows: SpecialtyFollowUp[] }) {
  const today = todayIso();
  const items = rows.map((r) => ({ ...r, notes: dueNotes(r.record, today) }));
  const first = (x: (typeof items)[number]) => x.notes[0]?.date ?? '9999';
  const due = items.filter((x) => x.notes.some((n) => n.late)).sort((a, b) => first(a).localeCompare(first(b)));
  const later = items.filter((x) => !due.includes(x)).sort((a, b) => first(a).localeCompare(first(b)));
  if (!items.length) return <EmptyState compact bare icon="clipboard" title="No specialist treatment to follow" />;
  return (
    <>
      {due.length ? <FollowUpRows items={due} /> : <EmptyState compact bare icon="check" title="Nothing is overdue" />}
      {later.length > 0 && (
        <div className="card__body">
          <Disclosure title={`Running or due later (${later.length})`} startOpen={!due.length}>
            <FollowUpRows items={later} />
          </Disclosure>
        </div>
      )}
    </>
  );
}

function FollowUpRows({ items }: { items: (SpecialtyFollowUp & { notes: ReturnType<typeof dueNotes> })[] }) {
  return (
    <ul className="list">
      {items.map(({ record: r, notes, ...p }) => (
        <li key={r.id} className="list__item">
          <div>
            <div className="list__title">
              <Link to={`/doctor/patients/${p.patientId}?view=specialty#record-${r.id}`}>{p.patientName}</Link> · {r.title}
            </div>
            <div className="list__meta">
              {r.specialtyLabel} · {r.stage} · {p.nextAppointment ? `Next appointment ${formatInstant(p.nextAppointment)}` : 'No appointment booked'}
            </div>
          </div>
          <span className="spec-notes">{notes.length ? notes.map((n) => <Badge key={n.text} tone={n.tone}>{n.text}</Badge>) : <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>}</span>
        </li>
      ))}
    </ul>
  );
}
