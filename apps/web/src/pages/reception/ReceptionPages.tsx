import { useId, useState, type ReactNode } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { clinic } from '../../data/clinic';
import { formatDate, formatLongDate, formatTime, greeting, todayIso } from '../../data/dates';
import type { Appointment, AppointmentStatus, Patient } from '../../data/types';
import { useReference, type Reference } from '../../data/useReference';
import { useAsync } from '../../lib/useAsync';
import { STATUS_LABEL, StatusBadge } from '../../components/domain/StatusBadge';
import { Button, PendingButton, PHASE_FOR } from '../../components/ui/Button';
import { Alert, Card, PageHeader, Person, StatCard } from '../../components/ui/Display';
import { DateNav } from '../../components/ui/DateNav';
import { SearchField, SelectField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { PreviewNotice } from '../../components/ui/PreviewNotice';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { ReceptionDialogs, useReceptionDialogs, type DialogState } from '../../features/reception/ReceptionDialogs';

const UPCOMING: AppointmentStatus[] = ['scheduled', 'confirmed'];

/** Loads what every reception page needs: reference data, patients, and appointments for a date. */
function useReceptionData(date?: string) {
  const ref = useReference();
  const data = useAsync(async () => {
    const [patients, appointments] = await Promise.all([clinic.listPatients(), clinic.listAppointments(date ? { date } : {})]);
    return { patients, appointments };
  }, [date]);
  return { ref, data };
}

type Ready = { reference: Reference; patients: Patient[]; appointments: Appointment[]; byId: Map<string, Patient> };

function ReceptionPage({
  date,
  render,
  header,
}: {
  date?: string;
  header: (open: (d: DialogState) => void) => ReactNode;
  render: (data: Ready, open: (d: DialogState) => void, noticeId: string) => ReactNode;
}) {
  const { ref, data } = useReceptionData(date);
  const dialogs = useReceptionDialogs();
  const noticeId = useId();
  return (
    <>
      {header(dialogs.open)}
      <PreviewNotice id={noticeId} phase={PHASE_FOR.reception} />
      <Async state={ref} rows={4}>
        {(reference) => (
          <Async state={data} rows={4} loadingLabel="Loading appointments">
            {({ patients, appointments }) => {
              const ready: Ready = { reference, patients, appointments, byId: new Map(patients.map((p) => [p.id, p])) };
              return (
                <>
                  {render(ready, dialogs.open, noticeId)}
                  <ReceptionDialogs {...dialogs} reference={reference} patients={patients} />
                </>
              );
            }}
          </Async>
        )}
      </Async>
    </>
  );
}

function RowActions({ a, open, noticeId }: { a: Appointment; open: (d: DialogState) => void; noticeId: string }) {
  return (
    <span className="actions">
      {UPCOMING.includes(a.status) && (
        <PendingButton phase={PHASE_FOR.reception} variant="soft" size="sm" note="none" describedBy={noticeId}>
          Check in
        </PendingButton>
      )}
      {a.status === 'checked_in' && (
        <PendingButton phase={PHASE_FOR.reception} variant="soft" size="sm" note="none" describedBy={noticeId}>
          Send to doctor
        </PendingButton>
      )}
      <Button variant="secondary" size="sm" onClick={() => open({ kind: 'details', appointment: a })}>
        Details
      </Button>
    </span>
  );
}

function AppointmentTable({ rows, data, open, noticeId, caption }: { rows: Appointment[]; data: Ready; open: (d: DialogState) => void; noticeId: string; caption: string }) {
  return (
    <DataTable<Appointment>
      caption={caption}
      rows={rows}
      rowKey={(a) => a.id}
      empty={<EmptyState compact bare icon="calendar" title="No appointments" body="Nothing scheduled for this view." />}
      columns={[
        { key: 'time', header: 'Time', kind: 'time', render: (a) => formatTime(a.time) },
        { key: 'patient', header: 'Patient', kind: 'primary', render: (a) => <Person name={data.byId.get(a.patientId)?.fullName ?? 'Unknown'} meta={a.patientId} /> },
        {
          key: 'doctor',
          header: 'Doctor / service',
          render: (a) => (
            <span>
              <strong>{data.reference.doctor(a.doctorId)?.name}</strong>
              <span className="person__meta">{data.reference.service(a.serviceId)?.name}</span>
            </span>
          ),
        },
        { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
        { key: 'actions', header: 'Actions', kind: 'actions', render: (a) => <RowActions a={a} open={open} noticeId={noticeId} /> },
      ]}
    />
  );
}

/* ---------------- Today ---------------- */
export function ReceptionTodayPage() {
  const { session } = useAuth();
  const first = session?.user.displayName.split(' ')[0];
  const today = todayIso();
  return (
    <ReceptionPage
      date={today}
      header={(open) => (
        <PageHeader
          eyebrow={formatLongDate(today)}
          title={`${greeting()}, ${first ?? ''}`.trim()}
          subtitle="Here is what is happening at the clinic today."
          actions={
            <>
              <Button variant="secondary" icon={<Icon name="plus" size={18} />} onClick={() => open({ kind: 'register' })}>
                New patient
              </Button>
              <Button icon={<Icon name="calendar" size={18} />} onClick={() => open({ kind: 'book' })}>
                Book appointment
              </Button>
            </>
          }
        />
      )}
      render={(data, open, noticeId) => {
        const active = data.appointments.filter((a) => a.status !== 'cancelled');
        const arrivals = active.filter((a) => UPCOMING.includes(a.status));
        const queue = active.filter((a) => a.status === 'checked_in' || a.status === 'with_doctor');
        return (
          <>
            <div className="stats">
              <StatCard label="Appointments today" value={active.length} hint="Across all doctors" icon="calendar" />
              <StatCard label="Checked in" value={active.filter((a) => a.status === 'checked_in').length} hint="Waiting for a doctor" icon="check" />
              <StatCard label="With doctor" value={active.filter((a) => a.status === 'with_doctor').length} hint="Currently in care" icon="stethoscope" />
              <StatCard label="Awaiting arrival" value={arrivals.length} hint="Expected later today" icon="clock" />
            </div>
            <div className="grid-main">
              <Card title="Today's appointments" subtitle="Check in arriving patients or manage their bookings." padded={false}>
                <AppointmentTable caption="Today's appointments" rows={data.appointments} data={data} open={open} noticeId={noticeId} />
              </Card>
              <div className="stack">
                <Card title="Next arrivals" padded={false}>
                  {arrivals.length ? (
                    <ul className="list">
                      {arrivals.slice(0, 4).map((a) => (
                        <li key={a.id} className="list__item">
                          <span className="time-chip">{formatTime(a.time)}</span>
                          <div style={{ flex: 1 }}>
                            <div className="list__title">{data.byId.get(a.patientId)?.fullName}</div>
                            <div className="list__meta">{data.reference.doctor(a.doctorId)?.name}</div>
                          </div>
                          <PendingButton phase={PHASE_FOR.reception} variant="soft" size="sm" note="none" describedBy={noticeId}>
                            Check in
                          </PendingButton>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <EmptyState compact bare icon="check" title="All caught up" body="No more expected arrivals today." />
                  )}
                </Card>
                <section className="next-card" aria-labelledby="queue-title">
                  <h2 id="queue-title">Doctor queue</h2>
                  <p>Checked-in patients become visible to their doctor.</p>
                  {queue.length ? (
                    <ul className="next-card__list">
                      {queue.map((a) => (
                        <li key={a.id}>
                          <strong>{data.byId.get(a.patientId)?.fullName}</strong>
                          <span>
                            {data.reference.doctor(a.doctorId)?.name} · {STATUS_LABEL[a.status]}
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
    />
  );
}

/* ---------------- Calendar ---------------- */
export function ReceptionCalendarPage() {
  const [date, setDate] = useState(todayIso());
  const [doctorFilter, setDoctorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  return (
    <ReceptionPage
      date={date}
      header={(open) => (
        <PageHeader
          eyebrow="Booking operations"
          title="Appointment calendar"
          subtitle="See each doctor's day, spot free times and manage bookings."
          actions={
            <Button icon={<Icon name="plus" size={18} />} onClick={() => open({ kind: 'book', date })}>
              New appointment
            </Button>
          }
        />
      )}
      render={(data, open) => {
        const doctors = data.reference.doctors.filter((d) => !doctorFilter || d.id === doctorFilter);
        const items = data.appointments.filter((a) => !statusFilter || a.status === statusFilter);
        const past = date < todayIso();
        return (
          <Card padded={false} title="Daily schedule" actions={<DateNav value={date} onChange={setDate} />}>
            <div className="card__body toolbar">
              <SelectField
                className="field--narrow"
                label="Doctor"
                value={doctorFilter}
                onChange={(e) => setDoctorFilter(e.target.value)}
                placeholder="All doctors"
                options={data.reference.doctors.map((d) => ({ value: d.id, label: d.name }))}
              />
              <SelectField
                className="field--narrow"
                label="Status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                placeholder="All statuses"
                options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))}
              />
            </div>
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
                  {clinic.slots().map((t) => (
                    <tr key={t}>
                      <th scope="row">{formatTime(t)}</th>
                      {doctors.map((d) => {
                        const here = items.filter((a) => a.time === t && a.doctorId === d.id);
                        return (
                          <td key={d.id}>
                            {here.map((a) => (
                              <button key={a.id} type="button" className={`board__event board__event--${a.status}`} onClick={() => open({ kind: 'details', appointment: a })}>
                                <strong>{data.byId.get(a.patientId)?.fullName}</strong>
                                <span>{STATUS_LABEL[a.status]}</span>
                              </button>
                            ))}
                            {!here.some((a) => a.status !== 'cancelled') && !past && (
                              <button
                                type="button"
                                className="board__free"
                                aria-label={`Book ${d.name} at ${formatTime(t)}`}
                                onClick={() => open({ kind: 'book', doctorId: d.id, date, time: t })}
                              >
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
          </Card>
        );
      }}
    />
  );
}

/* ---------------- Patients ---------------- */
export function ReceptionPatientsPage() {
  const [query, setQuery] = useState('');
  return (
    <ReceptionPage
      header={(open) => (
        <PageHeader
          eyebrow="Patient directory"
          title="Patients"
          subtitle="Find a patient by name, phone number or patient ID."
          actions={
            <Button icon={<Icon name="plus" size={18} />} onClick={() => open({ kind: 'register' })}>
              Register patient
            </Button>
          }
        />
      )}
      render={(data, open) => {
        const q = query.trim().toLowerCase();
        const rows = data.patients.filter((p) => !q || [p.fullName, p.phone, p.id, p.email ?? ''].join(' ').toLowerCase().includes(q));
        const latest = (p: Patient) => data.appointments.filter((a) => a.patientId === p.id).at(-1);
        return (
          <Card padded={false}>
            <div className="card__body toolbar">
              <SearchField label="Search patients" placeholder="Search name, phone or patient ID" value={query} onChange={setQuery} />
              <span className="muted" aria-live="polite" style={{ fontSize: 'var(--fs-sm)' }}>
                {rows.length} patient{rows.length === 1 ? '' : 's'}
              </span>
            </div>
            <DataTable<Patient>
              caption="Patients"
              rows={rows}
              rowKey={(p) => p.id}
              empty={
                <EmptyState
                  compact
                  bare
                  icon="search"
                  title="No matching patients"
                  body="Try a different search. If this person is new, register them — never guess an identity match."
                  action={<Button onClick={() => open({ kind: 'register' })}>Register new patient</Button>}
                />
              }
              columns={[
                { key: 'patient', header: 'Patient', kind: 'primary', render: (p) => <Person name={p.fullName} meta={p.id} /> },
                { key: 'phone', header: 'Mobile', render: (p) => p.phone },
                { key: 'email', header: 'Email', render: (p) => p.email ?? <span className="muted">Not provided</span> },
                { key: 'last', header: 'Last booking', render: (p) => (latest(p) ? formatDate(latest(p)!.date) : 'No bookings') },
                {
                  key: 'actions',
                  header: 'Actions',
                  kind: 'actions',
                  render: (p) => (
                    <span className="actions">
                      <Button variant="secondary" size="sm" onClick={() => open({ kind: 'patient', patient: p })} aria-label={`View ${p.fullName}`}>
                        View
                      </Button>
                      <Button variant="soft" size="sm" onClick={() => open({ kind: 'book', patientId: p.id })} aria-label={`Book for ${p.fullName}`}>
                        Book
                      </Button>
                    </span>
                  ),
                },
              ]}
            />
          </Card>
        );
      }}
    />
  );
}

/* ---------------- Check-in desk ---------------- */
export function ReceptionCheckInPage() {
  const today = todayIso();
  return (
    <ReceptionPage
      date={today}
      header={(open) => (
        <PageHeader
          eyebrow="Patient arrival"
          title="Check-in & doctor queue"
          subtitle="Find the booking, check the patient in, then send them to their doctor."
          actions={
            <Button icon={<Icon name="plus" size={18} />} onClick={() => open({ kind: 'book', date: today })}>
              Walk-in booking
            </Button>
          }
        />
      )}
      render={(data, open, noticeId) => {
        const flow = data.appointments.filter((a) => [...UPCOMING, 'checked_in', 'with_doctor'].includes(a.status));
        return (
          <>
            <div className="stats">
              <StatCard label="Not arrived" value={flow.filter((a) => UPCOMING.includes(a.status)).length} hint="Expected today" icon="clock" />
              <StatCard label="Waiting" value={flow.filter((a) => a.status === 'checked_in').length} hint="Checked in" icon="users" />
              <StatCard label="With doctor" value={flow.filter((a) => a.status === 'with_doctor').length} hint="In consultation" icon="stethoscope" />
              <StatCard label="Completed" value={data.appointments.filter((a) => a.status === 'completed').length} hint="Finished today" icon="check" />
            </div>
            <Card title="Today's patient flow" subtitle="Reception checks in and hands off. Only the doctor documents clinical care." padded={false}>
              <AppointmentTable caption="Today's patient flow" rows={flow} data={data} open={open} noticeId={noticeId} />
              <div className="card__body">
                <Alert tone="info" icon="stethoscope" title="Clinical boundary">
                  Medical history, Diagnosis and prescriptions belong to the Doctor workspace and are never shown here.
                </Alert>
              </div>
            </Card>
          </>
        );
      }}
    />
  );
}

/* ---------------- Follow-ups ---------------- */
export function ReceptionFollowUpsPage() {
  const state = useAsync(async () => {
    const [items, patients] = await Promise.all([clinic.listReceptionFollowUps(), clinic.listPatients()]);
    return { items, patients: new Map(patients.map((p) => [p.id, p])) };
  }, []);
  const noticeId = useId();
  return (
    <>
      <PageHeader eyebrow="Patient communication" title="Follow-ups" subtitle="A simple call list to keep appointments on track. No automated messages are sent." />
      <PreviewNotice id={noticeId} phase={PHASE_FOR.reception} />
      <Async state={state} loadingLabel="Loading follow-ups">
        {({ items, patients }) => {
          const open = items.filter((f) => !f.done).length;
          return (
            <Card title="Call list" subtitle={`${open} task${open === 1 ? '' : 's'} left · mark each one after speaking with the patient.`} padded={false}>
              {items.length ? (
                <ul className="list">
                  {items.map((f) => {
                    const p = patients.get(f.patientId);
                    return (
                      <li key={f.id} className={f.done ? 'list__item list__item--done' : 'list__item'}>
                        <div>
                          <div className="list__title">
                            {p?.fullName} · {f.task}
                          </div>
                          <div className="list__meta">
                            <a href={`tel:${p?.phone}`}>{p?.phone}</a> · {f.detail}
                          </div>
                        </div>
                        <PendingButton phase={PHASE_FOR.reception} variant={f.done ? 'secondary' : 'soft'} size="sm" note="none" describedBy={noticeId}>
                          {f.done ? 'Reopen' : 'Mark contacted'}
                        </PendingButton>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <EmptyState compact bare icon="check" title="No follow-ups" body="Nothing to call about right now." />
              )}
            </Card>
          );
        }}
      </Async>
    </>
  );
}
