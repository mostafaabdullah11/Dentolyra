import { ScrollRegion } from '../../components/ui/ScrollRegion';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { clinicNow, formatInstant } from '../../data/clinicClock';
import { addDays, formatDate, formatLongDate, formatTime, greeting, todayIso } from '../../data/dates';
import { publicApi, receptionApi, timeOffApi } from '../../data/endpoints';
import type { Appointment, AppointmentStatus, PatientSummary, ReceptionFollowUps } from '../../data/model';
import { loadReference, useReference, type Reference } from '../../data/useReference';
import { comma } from '../../i18n/language';
import { known } from '../../i18n/text';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { useInterval } from '../../lib/useInterval';
import { AppointmentState } from '../../components/domain/AppointmentState';
import { STATUS_LABEL } from '../../components/domain/StatusBadge';
import { Button, buttonClass } from '../../components/ui/Button';
import { Alert, Card, PageHeader, Person, StatCard } from '../../components/ui/Display';
import { DateNav } from '../../components/ui/DateNav';
import { SearchField, SelectField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { deskOrder, waitingInOrder, waitLine } from '../../features/reception/queue';
import { AppointmentActions, ReceptionDialogs, useAppointmentAction, useReceptionDialogs, type DialogState } from '../../features/reception/ReceptionDialogs';
import { offOn } from '../../features/reception/TimeOffPanel';

const UPCOMING: AppointmentStatus[] = ['Confirmed'];
const who = (a: Appointment) => a.patientName ?? a.contactName ?? 'Unknown';

/** The queue changes while the page is open: patients arrive, doctors finish. */
const REFRESH_MS = 20_000;

/** Shared frame: reference data + dialogs + a reload signal for every Reception page. */
function useReceptionFrame() {
  const ref = useReference();
  const dialogs = useReceptionDialogs();
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  // "?open=book&patient=…" from the search: opens the form once, then leaves the address, so reload does not repeat it.
  const [params, setParams] = useSearchParams();
  const wanted = params.get('open');
  const { open } = dialogs;
  useEffect(() => {
    if (!wanted) return;
    const patientId = params.get('patient') ?? undefined;
    if (wanted === 'register') open({ kind: 'register' });
    else if (wanted === 'book') open({ kind: 'book', patientId });
    else if (wanted === 'walk-in') open({ kind: 'book', date: todayIso() });
    else if (wanted === 'patient' && patientId) open({ kind: 'patient', patientId });
    setParams({}, { replace: true });
  }, [wanted, params, open, setParams]);
  const host = ref.data ? <ReceptionDialogs {...dialogs} changed={changed} reference={ref.data} /> : null;
  return { ref, open: dialogs.open, changed, version, host };
}

function AppointmentTable({ rows, all = rows, open, changed, caption, empty }: { rows: Appointment[]; all?: Appointment[]; open: (d: DialogState) => void; changed: () => void; caption: string; empty?: ReactNode }) {
  return (
    <DataTable<Appointment>
      caption={caption}
      rows={rows}
      rowKey={(a) => a.id}
      empty={empty ?? <EmptyState compact bare icon="calendar" title="No appointments" body="Nothing scheduled for this view." />}
      columns={[
        { key: 'time', header: 'Time', kind: 'time', render: (a) => formatTime(a.time) },
        {
          key: 'patient',
          header: 'Patient',
          kind: 'primary',
          render: (a) => <Person name={who(a)} meta={a.patientCode ?? (a.source === 'Online' ? 'Online booking · identity to confirm' : a.reference)} />,
        },
        {
          key: 'doctor',
          header: 'Doctor / service',
          render: (a) => (
            <span>
              <strong>{a.doctorName}</strong>
              <span className="person__meta">
                {a.serviceName}
                {a.room ? ` · ${known(a.room)}` : ''}
                {a.chair ? ` · ${known(a.chair)}` : ''}
              </span>
            </span>
          ),
        },
        { key: 'status', header: 'Status', render: (a) => <AppointmentState a={a} all={all} /> },
        { key: 'actions', header: 'Actions', kind: 'actions', render: (a) => <AppointmentActions a={a} open={open} changed={changed} /> },
      ]}
    />
  );
}

/* ---------------- Today ---------------- */
export function ReceptionTodayPage() {
  const { session } = useAuth();
  const frame = useReceptionFrame();
  const today = todayIso();
  const data = useAsync(() => receptionApi.appointments(today), [today, frame.version], { keepPrevious: true });
  const calls = useAsync(() => receptionApi.followUps(), [frame.version], { keepPrevious: true });
  useInterval(data.reload, REFRESH_MS);
  const first = session?.user.displayName.split(' ')[0];

  return (
    <>
      <PageHeader
        title={greeting() + (first ? comma() + first : '')}
        subtitle={formatLongDate(today)}
        actions={
          <>
            <Button variant="secondary" icon={<Icon name="plus" size={18} />} onClick={() => frame.open({ kind: 'register' })}>
              New patient
            </Button>
            <Button icon={<Icon name="calendar" size={18} />} onClick={() => frame.open({ kind: 'book', date: today })}>
              Book appointment
            </Button>
          </>
        }
      />
      {calls.data && <Attention schedule={calls.data.schedule} />}
      <Async state={data} rows={4} loadingLabel="Loading today's appointments">
        {(appointments) => {
          const active = appointments.filter((a) => a.status !== 'Cancelled');
          const arrivals = active.filter((a) => UPCOMING.includes(a.status));
          const queue = [...active.filter((a) => a.status === 'WithDoctor'), ...waitingInOrder(active)];
          return (
            <>
              <div className="stats">
                <StatCard label="Appointments today" value={active.length} hint="Across all doctors" icon="calendar" />
                <StatCard label="Checked in" value={active.filter((a) => a.status === 'CheckedIn').length} hint="Waiting to see a doctor" icon="check" />
                <StatCard label="With doctor" value={active.filter((a) => a.status === 'WithDoctor').length} hint="Currently in care" icon="stethoscope" />
                <StatCard label="Awaiting arrival" value={arrivals.length} hint="Expected later today" icon="clock" />
              </div>
              <div className="grid-main grid-main--desk">
                <Card title="Today's appointments" subtitle="Check in arriving patients and hand them to their doctor." padded={false}>
                  <AppointmentTable caption="Today's appointments" rows={[...deskOrder(appointments), ...appointments.filter((a) => a.status === 'Completed' || a.status === 'Cancelled')]} all={appointments} open={frame.open} changed={frame.changed} />
                </Card>
                <div className="stack">
                  <Card title="Next arrivals" padded={false}>
                    {arrivals.length ? (
                      <ul className="list">
                        {arrivals.slice(0, 5).map((a) => (
                          <li key={a.id} className="list__item">
                            <span className="time-chip">{formatTime(a.time)}</span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div className="list__title">{who(a)}</div>
                              <div className="list__meta">{[a.doctorName, waitLine(a, active, clinicNow())].filter(Boolean).join(' · ')}</div>
                            </div>
                            <AppointmentActions a={a} open={frame.open} changed={frame.changed} compact />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <EmptyState compact bare icon="check" title="All caught up" body="No more expected arrivals today." />
                    )}
                  </Card>
                  <section className="next-card" aria-labelledby="queue-title">
                    <h2 id="queue-title">Doctor queue</h2>
                    <p>Patients you send to a doctor appear in that doctor's queue straight away.</p>
                    {queue.length ? (
                      <ul className="next-card__list">
                        {queue.map((a) => (
                          <li key={a.id}>
                            <strong>{who(a)}</strong>
                            <span>
                              {a.doctorName} · {STATUS_LABEL[a.status]} · {waitLine(a, active, clinicNow()).toLowerCase()}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>Queue is clear.</p>
                    )}
                  </section>
                </div>
              </div>
            </>
          );
        }}
      </Async>
      {frame.host}
    </>
  );
}

/** Work that has no fixed time today. Hidden when there is none. */
function Attention({ schedule: s }: { schedule: ReceptionFollowUps['schedule'] }) {
  const offers = s.waitlist.filter((w) => w.offer).length;
  const lines = [
    s.needsMoving.length && `${s.needsMoving.length} booked ${s.needsMoving.length === 1 ? 'appointment needs' : 'appointments need'} a new time`,
    s.notClosed.length && `${s.notClosed.length} from earlier days not closed`,
    offers && `${offers} on the waiting list can have an earlier time`,
    s.nextVisits.length && `${s.nextVisits.length} next ${s.nextVisits.length === 1 ? 'visit' : 'visits'} to book`,
  ].filter(Boolean);
  if (!lines.length) return null;
  return (
    <div className="preview-notice">
      <Alert tone={s.needsMoving.length ? 'warning' : 'info'} icon="phone" title="Calls to make">
        {lines.join(' · ')}. <Link to="/reception/follow-ups">Open follow-ups</Link>
      </Alert>
    </div>
  );
}

/* ---------------- Calendar ---------------- */
export function ReceptionCalendarPage() {
  const frame = useReceptionFrame();
  const [date, setDate] = useState(todayIso());
  const [doctorFilter, setDoctorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const data = useAsync(() => receptionApi.appointments(date), [date, frame.version]);
  // Each doctor's genuinely bookable times (working hours, breaks, existing bookings) from the server.
  const free = useAsync(
    async () => {
      const ref = await loadReference();
      const entries = await Promise.all(ref.doctors.map(async (d) => [d.id, new Set((await publicApi.slots(d.id, date)).times)] as const));
      return new Map(entries);
    },
    [date, frame.version],
  );
  const off = useAsync(() => timeOffApi.list(), [frame.version], { keepPrevious: true });

  return (
    <>
      <PageHeader
        title="Appointment calendar"
        subtitle="Each doctor's day at a glance. Select a free time to book it."
        actions={
          <>
            <Button variant="secondary" icon={<Icon name="clock" size={18} />} onClick={() => frame.open({ kind: 'timeoff' })}>
              Time off
            </Button>
            <Button icon={<Icon name="plus" size={18} />} onClick={() => frame.open({ kind: 'book', date })}>
              New appointment
            </Button>
          </>
        }
      />
      <Async state={frame.ref} rows={4}>
        {(reference: Reference) => (
          <Card padded={false} title="Daily schedule" actions={<DateNav value={date} onChange={setDate} />}>
            <div className="card__body toolbar">
              <SelectField className="field--narrow" label="Doctor" value={doctorFilter} onChange={(e) => setDoctorFilter(e.target.value)} placeholder="All doctors" options={reference.doctors.map((d) => ({ value: d.id, label: d.name }))} />
              <SelectField className="field--narrow" label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} placeholder="All statuses" options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
            </div>
            <Async state={data} rows={6} loadingLabel="Loading the day">
              {(appointments) => {
                const doctors = reference.doctors.filter((d) => !doctorFilter || d.id === doctorFilter);
                const awayLabel = (id: string) => {
                  const o = offOn(off.data ?? [], id, date)[0];
                  return o && `${o.doctorId === null ? 'Clinic closed' : 'Away'}${o.fromTime && o.toTime ? ` ${formatTime(o.fromTime)} – ${formatTime(o.toTime)}` : ''}`;
                };
                const items = appointments.filter((a) => !statusFilter || a.status === statusFilter);
                const freeTimes = [...(free.data?.values() ?? [])].flatMap((s) => [...s]);
                const times = [...new Set([...freeTimes, ...appointments.map((a) => a.time)])].sort();
                if (!times.length) return <EmptyState compact bare icon="calendar" title="No bookings or free times" body="No doctor works on this day, or every time has passed." />;
                return (
                  <ScrollRegion guide={<>Scroll sideways for other doctors or choose one doctor above.</>} className="board" role="region" aria-label="Day schedule by doctor" tabIndex={0}>
                    <table className="board__table">
                      <caption className="visually-hidden">Appointments on {formatLongDate(date)}</caption>
                      <thead>
                        <tr>
                          <th scope="col">Time</th>
                          {doctors.map((d) => (
                            <th key={d.id} scope="col">
                              {d.name}
                              <small>{awayLabel(d.id) ?? d.specialty}</small>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {times.map((t) => (
                          <tr key={t}>
                            <th scope="row">{formatTime(t)}</th>
                            {doctors.map((d) => {
                              const here = items.filter((a) => a.time === t && a.doctorId === d.id);
                              const bookable = free.data?.get(d.id)?.has(t) ?? false;
                              // A long visit also fills the rows below its start.
                              const running = !here.length && items.find((a) => a.doctorId === d.id && a.time < t && t < a.endTime && ['Confirmed', 'CheckedIn', 'WithDoctor', 'Completed'].includes(a.status));
                              return (
                                <td key={d.id} className={!here.length && !running && !bookable ? 'board__off' : undefined}>
                                  {here.map((a) => (
                                    <button key={a.id} type="button" className={`board__event board__event--${a.status}`} onClick={() => frame.open({ kind: 'details', appointment: a })}>
                                      <strong>{who(a)}</strong>
                                      <span>
                                        {STATUS_LABEL[a.status]}
                                        {a.durationMinutes > 30 ? ` · ${a.durationMinutes} min` : ''}
                                      </span>
                                    </button>
                                  ))}
                                  {running && <span className={`board__event board__event--${running.status} board__event--more`}>until {formatTime(running.endTime)}</span>}
                                  {bookable && (
                                    <button type="button" className="board__free" aria-label={`Book ${d.name} at ${formatTime(t)}`} onClick={() => frame.open({ kind: 'book', doctorId: d.id, date, time: t })}>
                                      + Book
                                    </button>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ScrollRegion>
                );
              }}
            </Async>
            <div className="card__foot">
              <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                White times are free: point at one, or tab to it, to book it. Striped times are outside working hours or already past. The server re-checks every booking.
              </span>
            </div>
          </Card>
        )}
      </Async>
      {frame.host}
    </>
  );
}


/* ---------------- Patients ---------------- */
export function ReceptionPatientsPage() {
  const frame = useReceptionFrame();
  const [query, setQuery] = useState('');
  const data = useAsync(() => receptionApi.patients(query), [query, frame.version]);
  return (
    <>
      <PageHeader
        title="Patients"
        subtitle="Find a patient by name, phone number or patient ID."
        actions={
          <Button icon={<Icon name="plus" size={18} />} onClick={() => frame.open({ kind: 'register' })}>
            Register patient
          </Button>
        }
      />
      <Card padded={false}>
        <div className="card__body toolbar">
          <SearchField label="Search patients" placeholder="Search name, phone or patient ID" value={query} onChange={setQuery} />
          {data.data && (
            <span className="toolbar__count" aria-live="polite">
              {data.data.length} patient{data.data.length === 1 ? '' : 's'}
              {data.data.length === 50 ? ' (refine your search)' : ''}
            </span>
          )}
        </div>
        <Async state={data} loadingLabel="Searching">
          {(rows) => (
            <DataTable<{ patient: PatientSummary; lastBooking: string | null }>
              caption="Patients"
              rows={rows}
              rowKey={(r) => r.patient.id}
              empty={
                <EmptyState
                  compact
                  bare
                  icon="search"
                  title="No matching patients"
                  body="Try a different search. If this person is new, register them — never guess an identity match."
                  action={<Button onClick={() => frame.open({ kind: 'register' })}>Register new patient</Button>}
                />
              }
              columns={[
                { key: 'patient', header: 'Patient', kind: 'primary', render: ({ patient: p }) => <Person name={p.fullName} meta={`${p.code}${p.dateOfBirth ? ` · born ${formatDate(p.dateOfBirth)}` : ''}`} /> },
                { key: 'phone', header: 'Mobile', render: ({ patient: p }) => p.phone },
                { key: 'email', header: 'Email', render: ({ patient: p }) => p.email ?? <span className="muted">Not provided</span> },
                { key: 'last', header: 'Last booking', render: (r) => (r.lastBooking ? formatDate(r.lastBooking.slice(0, 10)) : 'No bookings') },
                {
                  key: 'actions',
                  header: 'Actions',
                  kind: 'actions',
                  render: ({ patient: p }) => (
                    <span className="actions">
                      <Button variant="secondary" size="sm" onClick={() => frame.open({ kind: 'patient', patientId: p.id })} aria-label={`View ${p.fullName}`}>
                        View
                      </Button>
                      <Button variant="soft" size="sm" onClick={() => frame.open({ kind: 'book', patientId: p.id })} aria-label={`Book for ${p.fullName}`}>
                        Book
                      </Button>
                    </span>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {frame.host}
    </>
  );
}

/* ---------------- Check-in desk ---------------- */
export function ReceptionCheckInPage() {
  const frame = useReceptionFrame();
  const today = todayIso();
  const data = useAsync(() => receptionApi.appointments(today), [today, frame.version], { keepPrevious: true });
  const leaving = useAsync(() => receptionApi.departures(), [today, frame.version], { keepPrevious: true });
  const [query, setQuery] = useState('');
  useInterval(() => {
    data.reload();
    leaving.reload();
  }, REFRESH_MS);
  return (
    <>
      <PageHeader
        title="Check-in & doctor queue"
        subtitle="Find the booking, check the patient in, then send them to their doctor."
        actions={
          <Button icon={<Icon name="plus" size={18} />} onClick={() => frame.open({ kind: 'book', date: today })}>
            Walk-in booking
          </Button>
        }
      />
      <Async state={data} rows={4}>
        {(appointments) => {
          const flow = deskOrder(appointments);
          const q = query.trim().toLowerCase();
          const rows = q ? flow.filter((a) => [who(a), a.patientCode, a.reference, a.contactPhone, a.contactEmail].join(' ').toLowerCase().includes(q)) : flow;
          return (
            <>
              <Card title="Today's patient flow" subtitle="The waiting room is listed in the order patients should be seen." padded={false}>
                <div className="card__body toolbar">
                  <SearchField label="Find a booking" placeholder="Find a booking" value={query} onChange={setQuery} />
                  <span className="field__hint">Name, patient ID, phone or booking reference</span>
                </div>
                <div className="stats desk-counts">
                  <StatCard label="Not arrived" value={flow.filter((a) => a.status === 'Confirmed').length} hint="Expected today" icon="clock" />
                  <StatCard label="Waiting" value={flow.filter((a) => a.status === 'CheckedIn').length} hint="Checked in" icon="users" />
                  <StatCard label="With doctor" value={flow.filter((a) => a.status === 'WithDoctor').length} hint="In consultation" icon="stethoscope" />
                  <StatCard label="Completed" value={appointments.filter((a) => a.status === 'Completed').length} hint="Finished today" icon="check" />
                </div>
                <AppointmentTable
                  caption="Today's patient flow"
                  rows={rows}
                  all={appointments}
                  open={frame.open}
                  changed={frame.changed}
                  empty={
                    q ? (
                      <EmptyState compact bare icon="search" title="No booking found for today" body="Check the spelling, or look the patient up and book a walk-in." />
                    ) : (
                      <EmptyState compact bare icon="check" title="No one waiting" body="Everyone booked today has been seen." />
                    )
                  }
                />
                <div className="card__body">
                  <Alert tone="info" icon="stethoscope" title="Clinical boundary">
                    Medical history, diagnosis and prescriptions belong to the doctor’s workspace and are never shown here.
                  </Alert>
                </div>
              </Card>
              {!!leaving.data?.length && (
                <div style={{ marginTop: 'var(--sp-4)' }}>
                  <Card title="Ready to leave" subtitle="The doctor has finished. Book the next visit if one was asked for, then say goodbye." padded={false}>
                    <ul className="list" aria-label="Ready to leave">
                      {leaving.data.map(({ appointment: a, next }) => (
                        <Departure key={a.id} a={a} next={next} open={frame.open} changed={frame.changed} />
                      ))}
                    </ul>
                  </Card>
                </div>
              )}
            </>
          );
        }}
      </Async>
      {frame.host}
    </>
  );
}

export function inDays(days: number) {
  return days % 30 === 0 ? `in ${days / 30} month${days === 30 ? '' : 's'}` : days % 7 === 0 ? `in ${days / 7} week${days === 7 ? '' : 's'}` : `in ${days} days`;
}

/** The handoff back from the doctor: one patient, one next step. */
function Departure({ a, next, open, changed }: { a: Appointment; next: { date: string; time: string } | null; open: (d: DialogState) => void; changed: () => void }) {
  const { run, busy } = useAppointmentAction(changed);
  const { session } = useAuth();
  const canBill = !!session?.user.permissions?.includes('billing.view');
  const done = () => run('out', () => receptionApi.checkOut(a.id, a.version), `${who(a)} is done for today`);
  const asked = a.nextVisitDays;
  const book = () =>
    open({ kind: 'book', patientId: a.patientId!, doctorId: a.doctorId, serviceId: a.serviceId, date: addDays(todayIso(), asked ?? 7), then: () => void done() });
  return (
    <li className="list__item">
      <div>
        <div className="list__title">{who(a)}</div>
        <div className="list__meta">
          {a.doctorName} · {next ? `next visit ${formatDate(next.date)}, ${formatTime(next.time)}` : asked ? `wants to see the patient again ${inDays(asked)}` : 'no next visit asked for'}
        </div>
      </div>
      <span className="actions">
        {canBill && a.patientId && (
          <Link className={buttonClass('secondary', 'sm')} to={`/reception/billing/patients/${a.patientId}`} aria-label={`Bill ${who(a)}`}>
            Bill
          </Link>
        )}
        {!next && (
          <Button variant={asked ? 'primary' : 'secondary'} size="sm" onClick={book}>
            Book next visit
          </Button>
        )}
        <Button variant={asked && !next ? 'secondary' : 'soft'} size="sm" loading={busy === 'out'} onClick={() => void done()} aria-label={`Done for ${who(a)}`}>
          Done
        </Button>
      </span>
    </li>
  );
}

/* ---------------- Follow-ups ---------------- */
export function ReceptionFollowUpsPage() {
  const frame = useReceptionFrame();
  const toast = useToast();
  const data = useAsync(() => receptionApi.followUps(), [frame.version], { keepPrevious: true });
  const mark = async (kind: 'Appointment' | 'Referral', id: string, message: string) => {
    try {
      await receptionApi.markFollowUp(kind, id);
      toast(message);
      frame.changed();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };
  return (
    <>
      <PageHeader title="Follow-ups" subtitle="Your call list. Reminder emails go only to patients who agreed to them, so calls still matter." />
      <Async state={data} rows={4}>
        {(f) => (
          <div className="stack">
            <ScheduleCalls schedule={f.schedule} open={frame.open} changed={frame.changed} mark={mark} />
            <Card title="Online bookings to verify" subtitle="Confirm identity at check-in — never link a chart by phone or email alone." padded={false}>
              {f.unlinkedBookings.length ? (
                <ul className="list">
                  {f.unlinkedBookings.map((a) => (
                    <li key={a.id} className="list__item">
                      <div>
                        <div className="list__title">
                          {a.contactName} · {formatLongDate(a.date)} {formatTime(a.time)}
                        </div>
                        <div className="list__meta">
                          {[a.doctorName, a.contactPhone, a.contactEmail].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <Button variant="secondary" size="sm" onClick={() => frame.open({ kind: 'details', appointment: a })}>
                        Details
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact bare icon="check" title="Nothing to verify" />
              )}
            </Card>
            <Card title="Offer a new appointment" subtitle="Recent cancellations and no-shows without a new booking." padded={false}>
              {f.rebook.length ? (
                <ul className="list">
                  {f.rebook.map(({ appointment: a, phone }) => (
                    <li key={a.id} className="list__item">
                      <div>
                        <div className="list__title">
                          {a.patientName} · {STATUS_LABEL[a.status]} {formatDate(a.date)}
                        </div>
                        <div className="list__meta">
                          <a href={`tel:${phone}`}>{phone}</a> · {a.cancelReason ?? a.doctorName}
                        </div>
                      </div>
                      <span className="actions">
                        <Button variant="soft" size="sm" onClick={() => frame.open({ kind: 'book', patientId: a.patientId! })}>
                          Book again
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => void mark('Appointment', a.id, 'Marked as contacted')}>
                          Mark contacted
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact bare icon="check" title="All caught up" body="No one needs a call back." />
              )}
            </Card>
            <Card title="Referrals to arrange" subtitle="Destination only — the clinical reason stays with the doctor." padded={false}>
              {f.referrals.length ? (
                <ul className="list">
                  {f.referrals.map((r) => (
                    <li key={r.id} className="list__item">
                      <div>
                        <div className="list__title">
                          {r.patientName} ({r.patientCode}) → {r.destination}
                        </div>
                        <div className="list__meta">
                          <a href={`tel:${r.phone}`}>{r.phone}</a>
                          {r.requestedAt ? ` · requested ${formatInstant(r.requestedAt)}` : ''}
                        </div>
                      </div>
                      <Button variant="soft" size="sm" onClick={() => void mark('Referral', r.id, 'Referral marked as arranged')}>
                        Mark arranged
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact bare icon="check" title="No open referrals" />
              )}
            </Card>
          </div>
        )}
      </Async>
      {frame.host}
    </>
  );
}

/** Calls about the schedule. Each list appears only when there is something in it. */
function ScheduleCalls({
  schedule: s,
  open,
  changed,
  mark,
}: {
  schedule: ReceptionFollowUps['schedule'];
  open: (d: DialogState) => void;
  changed: () => void;
  mark: (kind: 'Appointment' | 'Referral', id: string, message: string) => Promise<void>;
}) {
  const { run, busy } = useAppointmentAction(changed);
  return (
    <>
      {s.needsMoving.length > 0 && (
        <Card title="Appointments that need a new time" subtitle="The doctor is away or the working hours changed. Call the patient and reschedule." padded={false}>
          <ul className="list" aria-label="Appointments that need a new time">
            {s.needsMoving.map(({ appointment: a, phone, problem }) => (
              <li key={a.id} className="list__item">
                <div>
                  <div className="list__title">
                    {who(a)} · {formatLongDate(a.date)} {formatTime(a.time)}
                  </div>
                  <div className="list__meta">
                    <Phone number={phone} /> · {a.doctorName} · {problem}
                  </div>
                </div>
                <span className="actions">
                  <Button variant="secondary" size="sm" onClick={() => open({ kind: 'cancel', appointment: a })}>
                    Cancel
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => open({ kind: 'reschedule', appointment: a })}>
                    Reschedule
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {s.notClosed.length > 0 && (
        <Card title="Earlier days not closed" subtitle="Say what happened, so the patient's history is right." padded={false}>
          <ul className="list" aria-label="Earlier days not closed">
            {s.notClosed.map((a) => (
              <li key={a.id} className="list__item">
                <div>
                  <div className="list__title">
                    {who(a)} · {formatDate(a.date)} {formatTime(a.time)}
                  </div>
                  <div className="list__meta">
                    {a.doctorName} · {STATUS_LABEL[a.status]}
                    {a.visitStatus === 'Draft' ? ' · waiting for the doctor to sign the visit' : ''}
                  </div>
                </div>
                <span className="actions">
                  {a.status === 'Confirmed' && (
                    <Button variant="soft" size="sm" loading={busy === a.id} onClick={() => void run(a.id, () => receptionApi.noShow(a.id, a.version), 'Marked as no-show')}>
                      No-show
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" onClick={() => open({ kind: 'details', appointment: a })} aria-label={`Details for ${who(a)}`}>
                    Details
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {s.waitlist.length > 0 && (
        <Card title="Waiting list" subtitle="Patients who want a time, or an earlier one. Call first, then book." padded={false}>
          <ul className="list" aria-label="Waiting list">
            {s.waitlist.map((w) => (
              <li key={w.id} className="list__item">
                <div>
                  <div className="list__title">
                    {w.patientName} · {w.serviceName}
                  </div>
                  <div className="list__meta">
                    <Phone number={w.phone} /> · {w.doctorName ?? 'any doctor'}
                    {w.current ? ` · booked for ${formatDate(w.current.date)}, ${formatTime(w.current.time)}` : ''}
                    {w.note ? ` · ${w.note}` : ''}
                  </div>
                  {w.offer ? (
                    <div className="list__meta">
                      <strong>
                        Free: {formatLongDate(w.offer.date)}, {formatTime(w.offer.time)} with {w.offer.doctorName}
                      </strong>
                    </div>
                  ) : (
                    <div className="list__meta">{w.current ? 'No earlier time in the next two weeks yet.' : 'No free time in the next two weeks yet.'}</div>
                  )}
                </div>
                <span className="actions">
                  {w.offer && (
                    <Button variant="primary" size="sm" loading={busy === w.id} onClick={() => void run(w.id, () => receptionApi.bookFromWaitlist(w.id, w.offer!), `${w.patientName} booked for ${formatDate(w.offer!.date)}, ${formatTime(w.offer!.time)}`)}>
                      Book this time
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" loading={busy === `-${w.id}`} onClick={() => void run(`-${w.id}`, () => receptionApi.removeFromWaitlist(w.id), 'Removed from the waiting list')} aria-label={`Remove ${w.patientName} from the waiting list`}>
                    Remove
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {s.nextVisits.length > 0 && (
        <Card title="Next visits to book" subtitle="The doctor asked to see these patients again and nothing is booked yet." padded={false}>
          <ul className="list" aria-label="Next visits to book">
            {s.nextVisits.map(({ appointment: a, phone, dueDate }) => (
              <li key={a.id} className="list__item">
                <div>
                  <div className="list__title">
                    {who(a)} · around {formatDate(dueDate)}
                  </div>
                  <div className="list__meta">
                    <Phone number={phone} /> · {a.doctorName}
                  </div>
                </div>
                <span className="actions">
                  <Button variant="soft" size="sm" onClick={() => open({ kind: 'book', patientId: a.patientId!, doctorId: a.doctorId, serviceId: a.serviceId, date: dueDate > todayIso() ? dueDate : todayIso() })}>
                    Book next visit
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => void mark('Appointment', a.id, 'Marked as contacted')}>
                    Mark contacted
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function Phone({ number }: { number: string | null }) {
  return number ? <a href={`tel:${number}`}>{number}</a> : <>no phone number</>;
}
