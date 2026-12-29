import { useState } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { formatLongDate, formatTime, greeting, todayIso } from '../../data/dates';
import { Link } from 'react-router';
import { formApi } from '../../data/care';
import { doctorApi } from '../../data/endpoints';
import type { Appointment, AppointmentStatus } from '../../data/model';
import { listOf } from '../../i18n/text';
import { useAsync } from '../../lib/useAsync';
import { useInterval } from '../../lib/useInterval';
import { AppointmentState } from '../../components/domain/AppointmentState';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Card, PageHeader, Person, StatCard } from '../../components/ui/Display';
import { SearchField } from '../../components/ui/Field';
import { LogoMark } from '../../components/ui/Logo';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { waitingInOrder } from '../../features/reception/queue';
import { DoctorAppointmentAction } from './doctorShared';

type Filter = 'all' | 'ready' | 'upcoming' | 'done';
const FILTER_STATUSES: Record<Filter, AppointmentStatus[] | null> = {
  all: null,
  ready: ['CheckedIn', 'WithDoctor'],
  upcoming: ['Confirmed'],
  done: ['Completed', 'Cancelled', 'NoShow'],
};

export function DoctorTodayPage() {
  const { session } = useAuth();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  // Poll gently so handoffs from Reception appear without a manual refresh.
  const [tick, setTick] = useState(0);
  const state = useAsync(() => doctorApi.queue(), [tick], { keepPrevious: true });
  useInterval(() => setTick((t) => t + 1), 20000);
  const forms = useAsync(() => formApi.toReview(), [tick], { keepPrevious: true });

  const lastName = session?.user.displayName.replace(/^Dr\.?\s+/i, '').split(' ').slice(-1)[0];

  return (
    <>
      <PageHeader title={`${greeting()}, Dr. ${lastName ?? ''}`.trim()} subtitle={formatLongDate(todayIso())} />
      <Async state={state} loadingLabel="Loading today's queue" rows={4}>
        {({ appointments, safety }) => {
          const active = appointments.filter((a) => a.status !== 'Cancelled');
          const ready = active.filter((a) => a.status === 'WithDoctor' && a.visitStatus !== 'Signed');
          const waiting = active.filter((a) => a.status === 'CheckedIn');
          const upcoming = active.filter((a) => a.status === 'Confirmed');
          const next = ready.find((a) => a.visitStatus === 'Draft') ?? ready[0];
          const q = query.trim().toLowerCase();
          const rows = appointments.filter((a) => {
            const statuses = FILTER_STATUSES[filter];
            return (!statuses || statuses.includes(a.status)) && (!q || [a.patientName, a.patientCode, a.reason].join(' ').toLowerCase().includes(q));
          });
          const allergyAlerts = active.filter((a) => a.patientId && safety[a.patientId]?.allergyStatus === 'Known');
          const unknown = active.filter((a) => a.patientId && safety[a.patientId]?.allergyStatus === 'Unknown' && a.status !== 'Completed');

          return (
            <>
              <div className="doctor-brief">
                <section className="next-card doctor-now" aria-labelledby="next-title">
                  <LogoMark className="next-card__mark" />
                  <div className="next-card__label">{next?.visitStatus === 'Draft' ? 'With you now' : 'Next patient'}</div>
                  {next ? (
                    <>
                      <h2 id="next-title">{next.patientName} <bdi className="doctor-now__code">{next.patientCode}</bdi></h2>
                      <p>
                        {formatTime(next.time)} · {next.reason ?? next.serviceName}
                      </p>
                      <DoctorAppointmentAction appointment={next} size="md" />
                    </>
                  ) : (
                    <>
                      <h2 id="next-title">{waiting.length ? `${waitingInOrder(waiting)[0]!.patientName} is next` : 'No one is waiting for you'}</h2>
                      <p>{waiting.length ? 'In the waiting room. Reception sends the patient in.' : 'Patients appear here when Reception sends them to you.'}</p>
                    </>
                  )}
                </section>

                <div className="stats">
                  <StatCard label="Today's patients" value={active.length} hint="Excluding cancellations" icon="calendar" />
                  <StatCard label="Ready for you" value={ready.length} hint="Sent by reception" icon="stethoscope" />
                  <StatCard label="In the waiting room" value={waiting.length} hint="Checked in" icon="clock" />
                  <StatCard label="Upcoming" value={upcoming.length} hint="Not arrived yet" icon="users" />
                </div>
              </div>

              <div className="grid-main">
                <Card title="Today's queue" subtitle="Select the right patient before opening a visit." padded={false}>
                  <div className="card__body toolbar">
                    <SearchField label="Search patients in today's queue" placeholder="Name, ID or reason" value={query} onChange={setQuery} />
                    <Segmented
                      label="Filter by status"
                      value={filter}
                      onChange={setFilter}
                      options={[
                        { value: 'all', label: 'All' },
                        { value: 'ready', label: 'Arrived' },
                        { value: 'upcoming', label: 'Upcoming' },
                        { value: 'done', label: 'Done' },
                      ]}
                    />
                  </div>
                  <DataTable<Appointment>
                    caption="Today's queue"
                    rows={rows}
                    rowKey={(a) => a.id}
                    empty={<EmptyState compact bare icon="search" title={appointments.length ? 'No patients match' : 'No appointments today'} body={appointments.length ? 'Try another name or status filter.' : 'Enjoy the quiet day.'} />}
                    columns={[
                      { key: 'time', header: 'Time', kind: 'time', render: (a) => formatTime(a.time) },
                      {
                        key: 'patient',
                        header: 'Patient',
                        kind: 'primary',
                        render: (a) => <Person name={a.patientName ?? 'Unknown'} meta={a.patientCode ?? ''} />,
                      },
                      { key: 'reason', header: 'Reason', render: (a) => a.reason ?? a.serviceName },
                      {
                        key: 'status',
                        header: 'Status',
                        render: (a) => <AppointmentState a={a} all={appointments} />,
                      },
                      { key: 'action', header: 'Action', kind: 'actions', render: (a) => <DoctorAppointmentAction appointment={a} /> },
                    ]}
                  />
                </Card>

                <div className="stack">
                  <Card title="Clinical reminders" headingLevel={2}>
                    <div className="stack stack--sm">
                      {allergyAlerts.map((a) => (
                        <Alert key={a.id} tone="error" title={`Allergy · ${a.patientName}`}>
                          {listOf(safety[a.patientId!]!.allergies)}. Review before prescribing.
                        </Alert>
                      ))}
                      {unknown.map((a) => (
                        <Alert key={a.id} tone="warning" title={`Allergies unknown · ${a.patientName}`}>
                          Ask and record at this visit.
                        </Alert>
                      ))}
                      {(forms.data ?? []).map((f) => (
                        <Alert key={f.id} tone="info" icon="form" title={`Health answers · ${f.patientName}`}>
                          <Link to={`/doctor/patients/${f.patientId}`}>Read them before the visit</Link>
                        </Alert>
                      ))}
                      {!allergyAlerts.length && !unknown.length && !forms.data?.length && <p className="muted">No reminders for today.</p>}
                    </div>
                  </Card>
                </div>
              </div>
            </>
          );
        }}
      </Async>
    </>
  );
}

