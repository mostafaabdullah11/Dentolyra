import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatTime } from '../../data/dates';
import type { PatientTimelineData, TimelineEvent, TimelineType } from '../../data/endpoints';
import { Alert, Badge } from '../../components/ui/Display';
import { Button } from '../../components/ui/Button';
import { SearchField } from '../../components/ui/Field';
import { Icon, type IconName } from '../../components/ui/Icon';
import { EmptyState } from '../../components/ui/States';
import { known } from '../../i18n/text';

export const TIMELINE_TYPES: Record<TimelineType, { label: string; icon: IconName }> = {
  visit: { label: 'Visits', icon: 'stethoscope' },
  treatment: { label: 'Treatment', icon: 'tooth' },
  specialty: { label: 'Specialist care', icon: 'activity' },
  prescription: { label: 'Prescriptions', icon: 'pill' },
  referral: { label: 'Referrals', icon: 'referral' },
  history: { label: 'Medical history', icon: 'clipboard' },
  safety: { label: 'Safety', icon: 'alert' },
  amendment: { label: 'Amendments', icon: 'edit' },
  ai: { label: 'AI notes', icon: 'activity' },
  imaging: { label: 'Images & scans', icon: 'image' },
  appointment: { label: 'Appointments', icon: 'calendar' },
  admin: { label: 'Access & identity', icon: 'shield' },
};

const PAGE = 40;

function matches(e: TimelineEvent, text: string) {
  if (!text) return true;
  const hay = [e.title, e.detail, e.actor, ...e.items].filter(Boolean).join(' ').toLowerCase();
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}

/**
 * The unified patient timeline: every recorded event (visits, plan, prescriptions, history versions, appointments,
 * amendments, safety overrides, record access) in one filterable list, grouped by clinic-local day.
 */
export function PatientTimeline({ data, focusId }: { data: PatientTimelineData; /** The event a link points at: shown, marked and scrolled to. */ focusId?: string | null }) {
  const [selected, setSelected] = useState<TimelineType[]>([]);
  const [text, setText] = useState('');
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    const at = focusId ? data.events.findIndex((e) => e.id === focusId) : -1;
    if (at < 0) return;
    setSelected([]);
    setText('');
    setLimit((l) => Math.max(l, at + 1));
  }, [focusId, data.events]);

  const filtered = useMemo(
    () => data.events.filter((e) => (selected.length === 0 || selected.includes(e.type)) && matches(e, text.trim())),
    [data.events, selected, text],
  );
  const shown = filtered.slice(0, limit);
  const days = useMemo(() => {
    const groups: { date: string; events: TimelineEvent[] }[] = [];
    for (const e of shown) {
      const last = groups[groups.length - 1];
      if (last?.date === e.date) last.events.push(e);
      else groups.push({ date: e.date, events: [e] });
    }
    return groups;
  }, [shown]);

  const available = (Object.keys(TIMELINE_TYPES) as TimelineType[]).filter((t) => (data.counts[t] ?? 0) > 0);
  const toggle = (t: TimelineType) => {
    setLimit(PAGE);
    setSelected((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  };

  if (data.events.length === 0) return <EmptyState compact bare icon="file" title="Nothing recorded yet" body="Appointments, visits and history updates will appear here." />;

  return (
    <div className="timeline-u">
      <div className="timeline-u__filters">
        <div className="chip-group" role="group" aria-label="Show event types">
          <button type="button" className="chip" aria-pressed={selected.length === 0} onClick={() => { setSelected([]); setLimit(PAGE); }}>
            All <span className="chip__count">{data.events.length}</span>
          </button>
          {available.map((t) => (
            <button key={t} type="button" className="chip" aria-pressed={selected.includes(t)} onClick={() => toggle(t)}>
              {TIMELINE_TYPES[t].label} <span className="chip__count">{data.counts[t]}</span>
            </button>
          ))}
        </div>
        <SearchField label="Search the timeline" placeholder="Search, e.g. warfarin, 36, cancelled" value={text} onChange={(v) => { setText(v); setLimit(PAGE); }} />
      </div>
      {data.truncated && <Alert tone="info">Only the most recent {data.events.length} events are shown.</Alert>}
      <p className="field__hint" aria-live="polite">
        {filtered.length === data.events.length ? `${filtered.length} events` : `${filtered.length} of ${data.events.length} events match`}
      </p>
      {filtered.length === 0 ? (
        <EmptyState compact bare icon="search" title="No matching events" body="Change the filters or the search words." />
      ) : (
        <ol className="timeline-u__days" aria-label="Patient timeline">
          {days.map((d) => (
            <li key={d.date} className="timeline-u__day">
              <h3 className="timeline-u__date">{formatDate(d.date)}</h3>
              <ol className="timeline-u__events">
                {d.events.map((e) => (
                  <TimelineItem key={e.id} e={e} focused={e.id === focusId} />
                ))}
              </ol>
            </li>
          ))}
        </ol>
      )}
      {filtered.length > shown.length && (
        <div>
          <Button variant="secondary" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
            Show older events ({filtered.length - shown.length} more)
          </Button>
        </div>
      )}
    </div>
  );
}

function TimelineItem({ e, focused }: { e: TimelineEvent; focused: boolean }) {
  const meta = TIMELINE_TYPES[e.type];
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView?.({ block: 'center', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [focused]);
  return (
    <li ref={ref} className={`timeline-u__event timeline-u__event--${e.tone ?? 'neutral'}${focused ? ' is-focused' : ''}`} aria-current={focused || undefined}>
      <span className="timeline-u__icon" aria-hidden="true">
        <Icon name={meta.icon} size={16} />
      </span>
      <div className="timeline-u__body">
        <div className="timeline-u__head">
          <strong>{e.title}</strong>
          <Badge tone={e.tone ?? 'neutral'} dot={false}>
            {meta.label}
          </Badge>
        </div>
        {e.detail && <p className="timeline-u__detail">{e.detail}</p>}
        {e.items.length > 0 && (
          <ul className="timeline-u__items">
            {e.items.map((i) => (
              <li key={i}>{known(i)}</li>
            ))}
          </ul>
        )}
        <p className="field__hint">
          {formatTime(e.time)}
          {e.actor && ` · ${e.actor}`}
          {e.visitId && (e.type === 'visit' || e.type === 'amendment') && (
            <>
              {' · '}
              <Link to={`/doctor/visits/${e.visitId}`}>{e.title.includes('draft') ? 'Continue draft' : 'Open visit'}</Link>
            </>
          )}
          {e.type === 'imaging' && e.id.startsWith('scan-') && (
            <>
              {' · '}
              <Link to={`scans/${e.id.slice(5)}`}>Open 3D scan</Link>
            </>
          )}
          {e.type === 'imaging' && e.id.startsWith('image-') && (
            <>
              {' · '}
              <Link to={`images/${e.id.slice(6)}`}>Open image</Link>
            </>
          )}
          {e.type === 'imaging' && e.id.startsWith('imageshare-') && (
            <>
              {' · '}
              <Link to={`images/${e.id.slice(11).split('.')[0]}`}>Open image</Link>
            </>
          )}
          {e.type === 'imaging' && e.id.startsWith('imagem-') && (
            <>
              {' · '}
              <Link to={`images/${e.id.slice(7).split('.')[0]}`}>Open measurements</Link>
            </>
          )}
        </p>
      </div>
    </li>
  );
}
