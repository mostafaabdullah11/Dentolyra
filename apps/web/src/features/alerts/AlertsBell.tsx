import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import type { Role } from '../../auth/roles';
import { announceWaiting, type RefreshStatus } from '../messages/waiting';
import { Alert, Badge } from '../../components/ui/Display';
import { Icon } from '../../components/ui/Icon';
import { formatInstantDay, formatInstantTime } from '../../data/clinicClock';
import { useAuth } from '../../auth/AuthContext';
import { overviewFor } from '../business/overview';
import { drugApi, type DoctorAlerts } from '../../data/drugs';
import { known } from '../../i18n/text';
import { useInterval } from '../../lib/useInterval';
import { attentionItems, type AttentionItem } from '../business/attention';

const EMPTY: DoctorAlerts = { patients: [], unsigned: [], forms: [] };

/**
 * What needs attention now, from every page. For a doctor: safety prompts of today's patients who are still to be seen,
 * visits left unsigned and health answers to read; for the clinical lead also what stopped working in the clinic itself. For the manager: the list of the overview. For the others: the
 * messages and forms that wait for them. A line disappears when its cause is dealt with; nothing is only "marked as read".
 */
export function AlertsBell({ role, waiting, waitingStatus }: { role: Role; waiting: Record<string, number>; waitingStatus: RefreshStatus }) {
  const { session } = useAuth();
  const [feed, setFeed] = useState<RefreshStatus>(role === 'Doctor' || role === 'Manager' ? 'loading' : 'ready');
  const unavailable = feed === 'error' || waitingStatus === 'error';
  const ready = feed === 'ready' && waitingStatus === 'ready';
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<DoctorAlerts>(EMPTY);
  const [business, setBusiness] = useState<AttentionItem[]>([]);
  const [tick, setTick] = useState(0);
  const { pathname } = useLocation();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useInterval(() => setTick((n) => n + 1), 60_000);

  const [openCount, setOpenCount] = useState(0);
  // The manager's figures are heavier and change slowly: on opening the workspace, and again whenever the bell is opened.
  useEffect(() => {
    if (role !== 'Manager') return;
    let current = true;
    overviewFor(session).then(
      (o) => {
        if (!current) return;
        setBusiness(attentionItems(o.attention, '/manager'));
        setFeed('ready');
      },
      () => current && setFeed('error'),
    );
    return () => {
      current = false;
    };
  }, [role, session, openCount]);

  useEffect(() => {
    if (role !== 'Doctor') return;
    let current = true;
    drugApi.alerts().then(
      (d) => {
        if (!current) return;
        setData({ ...d, clinic: d.clinic ?? [] });
        setFeed('ready');
      },
      () => current && setFeed('error'),
    );
    return () => {
      current = false;
    };
  }, [role, tick, pathname, openCount]);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const outside = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const tasks = Object.entries(waiting).filter(([, n]) => n > 0);
  const clinic = data.clinic ?? [];
  const count = data.patients.length + data.unsigned.length + data.forms.length + clinic.length + tasks.length + business.length;
  const urgent = clinic.length > 0 || data.patients.some((p) => p.alerts.some((a) => a.level === 'high')) || business.some((b) => b.tone === 'danger');

  return (
    <div className="bell">
      <button
        ref={button}
        type="button"
        className="btn btn--ghost btn--sm bell__button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={count ? `Alerts: ${count}` : 'Alerts'}
        title="Alerts"
        onClick={() => {
          if (!open && (role === 'Manager' || role === 'Doctor')) setOpenCount((n) => n + 1);
          setOpen(!open);
        }}
      >
        <Icon name="bell" size={20} />
        {(count > 0 || unavailable) && <span className={urgent || unavailable ? 'bell__dot bell__dot--urgent' : 'bell__dot'} aria-hidden="true" />}
      </button>
      {open && (
        <div ref={panel} role="dialog" aria-label="Alerts" tabIndex={-1} className="bell__panel">
          <div className="bell__head">
            <h2>Alerts</h2>
            {role === 'Doctor' && <span>Rule-based · not AI</span>}
          </div>
          {unavailable ? (
            <Alert tone="warning">
              Alerts could not refresh. Some items may be missing or out of date.
              <button className="btn btn--sm btn--secondary" type="button" onClick={() => {
                panel.current?.focus();
                announceWaiting();
                setOpenCount((n) => n + 1);
              }}>
                Try again
              </button>
            </Alert>
          ) : !ready && <p className="bell__none" role="status">Checking…</p>}
          {ready && count === 0 && (
            <p className="bell__none">
              <Icon name="check" size={18} /> Nothing needs your attention.
            </p>
          )}
          {data.patients.length > 0 && (
            <section>
              <h3>Today's patients</h3>
              <ul>
                {data.patients.map((p) => (
                  <li key={`${p.patientId}-${p.startsAt}`}>
                    <Link to={p.visitId ? `/doctor/visits/${p.visitId}` : `/doctor/patients/${p.patientId}`}>
                      <span className="bell__who">
                        <strong>{p.name}</strong>
                        <time>{formatInstantTime(p.startsAt)}</time>
                      </span>
                      {p.alerts.slice(0, 3).map((a) => (
                        <span key={a.code} className={`bell__line bell__line--${a.level}`}>
                          {known(a.title)}
                        </span>
                      ))}
                      {p.alerts.length > 3 && <span className="bell__more">{p.alerts.length - 3} more</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.unsigned.length > 0 && (
            <section>
              <h3>Visits not signed yet</h3>
              <ul>
                {data.unsigned.map((v) => (
                  <li key={v.visitId}>
                    <Link to={`/doctor/visits/${v.visitId}`}>
                      <span className="bell__who">
                        <strong>{v.name}</strong>
                        <time>{formatInstantDay(v.openedAt)}</time>
                      </span>
                      <span className="bell__line">Finish the note and sign it.</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.forms.length > 0 && (
            <section>
              <h3>Health answers to read</h3>
              <ul>
                {data.forms.map((f) => (
                  <li key={f.id}>
                    <Link to={`/doctor/patients/${f.patientId}`}>
                      <span className="bell__who">
                        <strong>{f.name}</strong>
                        <time>{formatInstantDay(f.sentAt)}</time>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {clinic.length > 0 && (
            <section>
              <h3>The clinic’s system</h3>
              <ul>
                {clinic.map((p) => (
                  <li key={p.title}>
                    <Link to="/doctor/system">
                      <span className="bell__who">
                        <strong>{known(p.title)}</strong>
                      </span>
                      <span className="bell__line bell__line--high">{known(p.detail)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {business.length > 0 && (
            <ul>
              {business.map((b) => (
                <li key={b.text}>
                  <Link to={b.to}>
                    <span className={`bell__line bell__line--${b.tone === 'danger' ? 'high' : b.tone === 'warning' ? 'caution' : 'info'}`}>{b.text}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {tasks.length > 0 && (
            <section>
              <h3>Waiting for you</h3>
              <ul>
                {tasks.map(([to, n]) => (
                  <li key={to}>
                    <Link to={to} className="bell__task">
                      <span>{to.endsWith('/forms') ? 'Forms to fill in' : 'Messages'}</span>
                      <Badge tone="accent" dot={false}>
                        {n}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
