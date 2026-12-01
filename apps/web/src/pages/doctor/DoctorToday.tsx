import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { clinic, doctorData } from '../../data/clinic';
import { ageFrom, formatLongDate, formatTime, greeting, todayIso } from '../../data/dates';
import type { Appointment, AppointmentStatus } from '../../data/types';
import { useAsync } from '../../lib/useAsync';
import { StatusBadge } from '../../components/domain/StatusBadge';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Card, PageHeader, Person, StatCard } from '../../components/ui/Display';
import { SearchField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { buttonClass } from '../../components/ui/Button';
import { DoctorAppointmentAction } from './doctorShared';

type Filter = 'all' | 'ready' | 'upcoming' | 'done';
const FILTER_STATUSES: Record<Filter, AppointmentStatus[] | null> = {
  all: null,
  ready: ['checked_in', 'with_doctor'],
  upcoming: ['scheduled', 'confirmed'],
  done: ['completed', 'cancelled', 'no_show'],
};

export function DoctorTodayPage() {
  const { session } = useAuth();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const state = useAsync(async () => {
    const [queue, patients] = await Promise.all([doctorData.todayQueue(), clinic.listPatients()]);
    const ids = [...new Set(queue.map((a) => a.patientId))];
    const summaries = await Promise.all(ids.map((id) => doctorData.clinicalSummary(id)));
    return { queue, patients: new Map(patients.map((p) => [p.id, p])), summaries };
  }, []);

  const lastName = session?.user.displayName.replace(/^Dr\.?\s+/i, '').split(' ').slice(-1)[0];

  return (
    <>
      <PageHeader
        eyebrow={formatLongDate(todayIso())}
        title={`${greeting()}, Dr. ${lastName ?? ''}`.trim()}
        subtitle="Your day at a glance. Start with the next patient who is ready."
      />
      <Async state={state} loadingLabel="Loading today's queue" rows={4}>
        {({ queue, patients, summaries }) => {
          const active = queue.filter((a) => a.status !== 'cancelled');
          const ready = active.filter((a) => a.status === 'checked_in');
          const inVisit = active.filter((a) => a.status === 'with_doctor');
          const upcoming = active.filter((a) => a.status === 'scheduled' || a.status === 'confirmed');
          const next = inVisit[0] ?? ready[0];
          const q = query.trim().toLowerCase();
          const rows = queue.filter((a) => {
            const p = patients.get(a.patientId);
            const statuses = FILTER_STATUSES[filter];
            return (!statuses || statuses.includes(a.status)) && (!q || [p?.fullName, p?.id, a.reason].join(' ').toLowerCase().includes(q));
          });
          const allergyAlerts = summaries.filter((s) => s.allergies.length);
          const incomplete = summaries.filter((s) => !s.historyComplete);

          return (
            <>
              <div className="stats">
                <StatCard label="Today's patients" value={active.length} hint="Excluding cancellations" icon="users" />
                <StatCard label="Ready for you" value={ready.length} hint="Checked in by reception" icon="check" />
                <StatCard label="In visit" value={inVisit.length} hint="Currently being seen" icon="stethoscope" />
                <StatCard label="Upcoming" value={upcoming.length} hint="Not arrived yet" icon="clock" />
              </div>

              <div className="grid-main">
                <Card title="Today's queue" subtitle="Select the right patient before opening a visit." padded={false}>
                  <div className="card__body toolbar">
                    <SearchField label="Search patients in today's queue" placeholder="Search name, patient ID or reason" value={query} onChange={setQuery} />
                    <Segmented
                      label="Filter by status"
                      value={filter}
                      onChange={setFilter}
                      options={[
                        { value: 'all', label: 'All' },
                        { value: 'ready', label: 'Ready' },
                        { value: 'upcoming', label: 'Upcoming' },
                        { value: 'done', label: 'Done' },
                      ]}
                    />
                  </div>
                  <DataTable<Appointment>
                    caption="Today's queue"
                    rows={rows}
                    rowKey={(a) => a.id}
                    empty={<EmptyState compact bare icon="search" title="No patients match" body="Try another name or status filter." />}
                    columns={[
                      { key: 'time', header: 'Time', kind: 'time', render: (a) => formatTime(a.time) },
                      {
                        key: 'patient',
                        header: 'Patient',
                        kind: 'primary',
                        render: (a) => {
                          const p = patients.get(a.patientId);
                          const age = ageFrom(p?.dateOfBirth);
                          return <Person name={p?.fullName ?? 'Unknown'} meta={`${a.patientId}${age !== undefined ? ` · ${age} yrs` : ''}`} />;
                        },
                      },
                      { key: 'reason', header: 'Reason', render: (a) => a.reason ?? '—' },
                      { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
                      { key: 'action', header: 'Action', kind: 'actions', render: (a) => <DoctorAppointmentAction appointment={a} /> },
                    ]}
                  />
                </Card>

                <div className="stack">
                  <section className="next-card" aria-labelledby="next-title">
                    <div className="eyebrow eyebrow--light">Next patient</div>
                    {next ? (
                      <>
                        <h2 id="next-title">{patients.get(next.patientId)?.fullName}</h2>
                        <p>
                          {formatTime(next.time)} · {next.reason ?? 'Visit'}
                        </p>
                        <Link className={buttonClass('primary', 'md', true)} to={`/doctor/visits/${next.id}`}>
                          {next.status === 'with_doctor' ? 'Continue visit' : 'Start visit'} <Icon name="arrow" size={18} />
                        </Link>
                      </>
                    ) : (
                      <>
                        <h2 id="next-title">No one is waiting</h2>
                        <p>Patients appear here when reception checks them in.</p>
                      </>
                    )}
                  </section>

                  <Card title="Clinical reminders" headingLevel={2}>
                    <div className="stack stack--sm">
                      {allergyAlerts.map((s) => (
                        <Alert key={s.patientId} tone="error" title={`Allergy · ${patients.get(s.patientId)?.fullName}`}>
                          {s.allergies.join(', ')}. Review before prescribing.
                        </Alert>
                      ))}
                      {incomplete.map((s) => (
                        <Alert key={s.patientId} tone="warning" title={`Incomplete history · ${patients.get(s.patientId)?.fullName}`}>
                          Medical history needs review at this visit.
                        </Alert>
                      ))}
                      {!allergyAlerts.length && !incomplete.length && <p className="muted">No reminders for today.</p>}
                    </div>
                  </Card>

                  <Card title="Drafts to sign">
                    <EmptyState compact bare icon="file" title="No unsigned drafts" body="Visits you save as drafts appear here for review and sign-off (Phase 4)." />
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
