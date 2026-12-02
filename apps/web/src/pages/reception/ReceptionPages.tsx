import { useCallback, useState, type ReactNode } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { formatDate, formatLongDate, formatTime, greeting, todayIso } from '../../data/dates';
import { publicApi, receptionApi } from '../../data/endpoints';
import type { Appointment, AppointmentStatus, PatientSummary } from '../../data/model';
import { loadReference, useReference, type Reference } from '../../data/useReference';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { STATUS_LABEL, StatusBadge } from '../../components/domain/StatusBadge';
import { Button } from '../../components/ui/Button';
import { Alert, Card, PageHeader, Person, StatCard } from '../../components/ui/Display';
import { DateNav } from '../../components/ui/DateNav';
import { SearchField, SelectField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { AppointmentActions, ReceptionDialogs, useReceptionDialogs, type DialogState } from '../../features/reception/ReceptionDialogs';

const UPCOMING: AppointmentStatus[] = ['Confirmed'];
const who = (a: Appointment) => a.patientName ?? a.contactName ?? 'Unknown';

/** Shared frame: reference data + dialogs + a reload signal for every Reception page. */
function useReceptionFrame() {
  const ref = useReference();
  const dialogs = useReceptionDialogs();
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  const host = ref.data ? <ReceptionDialogs {...dialogs} changed={changed} reference={ref.data} /> : null;
  return { ref, open: dialogs.open, changed, version, host };
}

function AppointmentTable({ rows, open, changed, caption, empty }: { rows: Appointment[]; open: (d: DialogState) => void; changed: () => void; caption: string; empty?: ReactNode }) {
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
              <span className="person__meta">{a.serviceName}</span>
            </span>
          ),
        },
        { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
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
  const first = session?.user.displayName.split(' ')[0];

  return (
    <>
      <PageHeader
        eyebrow={formatLongDate(today)}
        title={`${greeting()}, ${first ?? ''}`.trim()}
        subtitle="Here is what is happening at the clinic today."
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
      <Async state={data} rows={4} loadingLabel="Loading today's appointments">
        {(appointments) => {
          const active = appointments.filter((a) => a.status !== 'Cancelled');
          const arrivals = active.filter((a) => UPCOMING.includes(a.status));
          const queue = active.filter((a) => a.status === 'CheckedIn' || a.status === 'WithDoctor');
          return (
            <>
              <div className="stats">
                <StatCard label="Appointments today" value={active.length} hint="Across all doctors" icon="calendar" />
                <StatCard label="Checked in" value={active.filter((a) => a.status === 'CheckedIn').length} hint="Waiting to see a doctor" icon="check" />
                <StatCard label="With doctor" value={active.filter((a) => a.status === 'WithDoctor').length} hint="Currently in care" icon="stethoscope" />
                <StatCard label="Awaiting arrival" value={arrivals.length} hint="Expected later today" icon="clock" />
              </div>
              <div className="grid-main">
                <Card title="Today's appointments" subtitle="Check in arriving patients and hand them to their doctor." padded={false}>
                  <AppointmentTable caption="Today's appointments" rows={appointments} open={frame.open} changed={frame.changed} />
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
                              <div className="list__meta">{a.doctorName}</div>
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
                              {a.doctorName} · {STATUS_LABEL[a.status]}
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

  return (
    <>
      <PageHeader
        eyebrow="Booking operations"
        title="Appointment calendar"
        subtitle="Each doctor's day at a glance. Select a free time to book it."
        actions={
          <Button icon={<Icon name="plus" size={18} />} onClick={() => frame.open({ kind: 'book', date })}>
            New appointment
          </Button>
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
                const items = appointments.filter((a) => !statusFilter || a.status === statusFilter);
                const freeTimes = [...(free.data?.values() ?? [])].flatMap((s) => [...s]);
                const times = [...new Set([...freeTimes, ...appointments.map((a) => a.time)])].sort();
                if (!times.length) return <EmptyState compact bare icon="calendar" title="No bookings or free times" body="No doctor works on this day, or every time has passed." />;
                return (
                  <div className="board" role="region" aria-label="Day schedule by doctor" tabIndex={0}>
                    <table className="board__table">
                      <caption className="visually-hidden">Appointments on {formatLongDate(date)}</caption>
                      <thead>
                        <tr>
                          <th scope="col">Time</th>
                          {doctors.map((d) => (
                            <th key={d.id} scope="col">
                              {d.name}
                              <small>{d.specialty}</small>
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
                              return (
                                <td key={d.id}>
                                  {here.map((a) => (
                                    <button key={a.id} type="button" className={`board__event board__event--${a.status}`} onClick={() => frame.open({ kind: 'details', appointment: a })}>
                                      <strong>{who(a)}</strong>
                                      <span>{STATUS_LABEL[a.status]}</span>
                                    </button>
                                  ))}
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
                  </div>
                );
              }}
            </Async>
            <div className="card__foot">
              <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                “+ Book” appears only on genuinely free times inside each doctor's working hours. The server still re-checks every booking.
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
        eyebrow="Patient directory"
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
            <span className="muted" aria-live="polite" style={{ fontSize: 'var(--fs-sm)' }}>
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
                { key: 'patient', header: 'Patient', kind: 'primary', render: ({ patient: p }) => <Person name={p.fullName} meta={`${p.code}${p.dateOfBirth ? ` · born ${p.dateOfBirth}` : ''}`} /> },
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
  return (
    <>
      <PageHeader
        eyebrow="Patient arrival"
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
          const flow = appointments.filter((a) => ['Confirmed', 'CheckedIn', 'WithDoctor'].includes(a.status));
          return (
            <>
              <div className="stats">
                <StatCard label="Not arrived" value={flow.filter((a) => a.status === 'Confirmed').length} hint="Expected today" icon="clock" />
                <StatCard label="Waiting" value={flow.filter((a) => a.status === 'CheckedIn').length} hint="Checked in" icon="users" />
                <StatCard label="With doctor" value={flow.filter((a) => a.status === 'WithDoctor').length} hint="In consultation" icon="stethoscope" />
                <StatCard label="Completed" value={appointments.filter((a) => a.status === 'Completed').length} hint="Finished today" icon="check" />
              </div>
              <Card title="Today's patient flow" subtitle="Reception checks in and hands off. Only the doctor documents clinical care." padded={false}>
                <AppointmentTable
                  caption="Today's patient flow"
                  rows={flow}
                  open={frame.open}
                  changed={frame.changed}
                  empty={<EmptyState compact bare icon="check" title="No one waiting" body="Everyone booked today has been seen or has not arrived yet." />}
                />
                <div className="card__body">
                  <Alert tone="info" icon="stethoscope" title="Clinical boundary">
                    Medical history, Diagnosis and prescriptions belong to the Doctor workspace and are never shown here.
                  </Alert>
                </div>
              </Card>
            </>
          );
        }}
      </Async>
      {frame.host}
    </>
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
      <PageHeader eyebrow="Patient communication" title="Follow-ups" subtitle="Operational call list. No automated messages are sent." />
      <Async state={data} rows={4}>
        {(f) => (
          <div className="stack">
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
                          {a.doctorName} · {a.contactPhone} · {a.contactEmail}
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
                          {r.requestedAt ? ` · requested ${new Date(r.requestedAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}` : ''}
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
