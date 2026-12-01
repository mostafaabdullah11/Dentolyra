import { useId, useState } from 'react';
import { Link, useParams } from 'react-router';
import { clinic, doctorData } from '../../data/clinic';
import { ageFrom, formatDate, formatTime, todayIso } from '../../data/dates';
import type { Appointment, Patient } from '../../data/types';
import { useReference } from '../../data/useReference';
import { useAsync } from '../../lib/useAsync';
import { AllergyBanner, PatientIdentity } from '../../components/domain/Clinical';
import { StatusBadge } from '../../components/domain/StatusBadge';
import { buttonClass, PendingButton, PHASE_FOR, pendingText } from '../../components/ui/Button';
import { Alert, Card, PageHeader, Person, Timeline } from '../../components/ui/Display';
import { DateNav } from '../../components/ui/DateNav';
import { SearchField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { DoctorAppointmentAction } from './doctorShared';

/* ---------------- Patients directory ---------------- */
export function DoctorPatientsPage() {
  const [query, setQuery] = useState('');
  const state = useAsync(async () => {
    const [patients, appointments] = await Promise.all([clinic.listPatients(query), clinic.listAppointments()]);
    return { patients, appointments };
  }, [query]);
  const today = todayIso();

  return (
    <>
      <PageHeader eyebrow="Medical records" title="Patients" subtitle="Find a patient and open their longitudinal record." />
      <Card padded={false}>
        <div className="card__body">
          <SearchField label="Search patients" placeholder="Search by name or patient ID" value={query} onChange={setQuery} />
        </div>
        <Async state={state} loadingLabel="Searching patients">
          {({ patients, appointments }) => {
            const last = (p: Patient) => appointments.filter((a) => a.patientId === p.id && a.date <= today && a.status === 'completed').at(-1);
            const next = (p: Patient) => appointments.find((a) => a.patientId === p.id && a.date >= today && a.status !== 'cancelled' && a.status !== 'completed');
            return (
              <DataTable<Patient>
                caption="Patients"
                rows={patients}
                rowKey={(p) => p.id}
                empty={<EmptyState compact bare icon="search" title="No matching patients" body="Check the spelling or search by patient ID." />}
                columns={[
                  {
                    key: 'patient',
                    header: 'Patient',
                    kind: 'primary',
                    render: (p) => {
                      const age = ageFrom(p.dateOfBirth);
                      return <Person name={p.fullName} meta={`${p.id}${age !== undefined ? ` · ${age} yrs` : ''}`} />;
                    },
                  },
                  { key: 'last', header: 'Last visit', render: (p) => (last(p) ? formatDate(last(p)!.date) : 'None') },
                  { key: 'next', header: 'Next appointment', render: (p) => (next(p) ? `${formatDate(next(p)!.date)} · ${formatTime(next(p)!.time)}` : 'None') },
                  {
                    key: 'open',
                    header: 'Open',
                    kind: 'actions',
                    render: (p) => (
                      <Link className={buttonClass('secondary', 'sm')} to={`/doctor/patients/${p.id}`} aria-label={`Open record for ${p.fullName}`}>
                        Open record
                      </Link>
                    ),
                  },
                ]}
              />
            );
          }}
        </Async>
      </Card>
    </>
  );
}

/* ---------------- Patient record ---------------- */
export function DoctorPatientRecordPage() {
  const { patientId = '' } = useParams();
  const ref = useReference();
  const state = useAsync(async () => {
    const patient = await clinic.getPatient(patientId);
    if (!patient) return null;
    const [clinical, appointments] = await Promise.all([doctorData.clinicalSummary(patientId), clinic.listAppointments({ patientId })]);
    return { patient, clinical, appointments };
  }, [patientId]);

  return (
    <Async state={state} loadingLabel="Loading patient record" rows={4}>
      {(data) => {
        if (!data) {
          return (
            <EmptyState
              icon="search"
              title="Patient not found"
              action={
                <Link className={buttonClass('primary')} to="/doctor/patients">
                  Back to patients
                </Link>
              }
            />
          );
        }
        const { patient, clinical, appointments } = data;
        const openVisit = appointments.find((a) => a.date === todayIso() && a.doctorId === doctorData.currentDoctorId && (a.status === 'checked_in' || a.status === 'with_doctor'));
        return (
          <>
            <Link to="/doctor/patients" className="back-link">
              <Icon name="back" size={16} /> Patients
            </Link>
            <div className="page-header">
              <PatientIdentity patient={patient} asHeading />
              <div className="page-header__actions">{openVisit && <DoctorAppointmentAction appointment={openVisit} size="md" />}</div>
            </div>
            <div className="grid-main">
              <div className="stack">
                <AllergyBanner summary={clinical} />
                <Card title="Medical history">
                  {clinical.medicalHistory.length ? (
                    <ul className="checklist">
                      {clinical.medicalHistory.map((h) => (
                        <li key={h}>
                          <Icon name="check" size={16} /> {h}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">No medical history recorded. Review it with the patient at the next visit.</p>
                  )}
                </Card>
                <Card title="Appointments" padded={false}>
                  <DataTable<Appointment>
                    caption="Appointments"
                    rows={[...appointments].reverse()}
                    rowKey={(a) => a.id}
                    empty={<EmptyState compact bare title="No appointments" />}
                    columns={[
                      { key: 'date', header: 'Date', kind: 'primary', render: (a) => `${formatDate(a.date)} · ${formatTime(a.time)}` },
                      { key: 'doctor', header: 'Doctor', render: (a) => ref.data?.doctor(a.doctorId)?.name ?? '—' },
                      { key: 'service', header: 'Service', render: (a) => ref.data?.service(a.serviceId)?.name ?? '—' },
                      { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
                    ]}
                  />
                </Card>
              </div>
              <div className="stack">
                <Card title="Clinical timeline">
                  {clinical.encounters.length ? (
                    <Timeline items={clinical.encounters.map((e) => ({ key: e.date + e.title, title: e.title, meta: formatDate(e.date) }))} />
                  ) : (
                    <p className="muted">No signed encounters yet.</p>
                  )}
                </Card>
                <Alert tone="info" title="Record integrity" icon="shield">
                  Signed entries record the author and time. Corrections are added as dated amendments; history is never
                  silently overwritten.
                </Alert>
              </div>
            </div>
          </>
        );
      }}
    </Async>
  );
}

/* ---------------- Schedule ---------------- */
export function DoctorSchedulePage() {
  const [date, setDate] = useState(todayIso());
  const ref = useReference();
  const state = useAsync(async () => {
    const [appointments, patients] = await Promise.all([clinic.listAppointments({ date, doctorId: doctorData.currentDoctorId }), clinic.listPatients()]);
    return { appointments, patients: new Map(patients.map((p) => [p.id, p])) };
  }, [date]);

  return (
    <>
      <PageHeader eyebrow="Schedule" title="My appointments" subtitle="Prepare for each encounter. Working hours are managed with reception." />
      <Card padded={false} title="Day view" actions={<DateNav value={date} onChange={setDate} />}>
        <Async state={state} loadingLabel="Loading schedule">
          {({ appointments, patients }) => (
            <DataTable<Appointment>
              caption="Appointments for the selected day"
              rows={appointments}
              rowKey={(a) => a.id}
              empty={<EmptyState compact bare icon="calendar" title="No appointments on this day" body="Choose another date." />}
              columns={[
                { key: 'time', header: 'Time', kind: 'time', render: (a) => formatTime(a.time) },
                { key: 'patient', header: 'Patient', kind: 'primary', render: (a) => <Person name={patients.get(a.patientId)?.fullName ?? 'Unknown'} meta={a.patientId} /> },
                { key: 'service', header: 'Service', render: (a) => ref.data?.service(a.serviceId)?.name ?? '—' },
                { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
                { key: 'action', header: 'Action', kind: 'actions', render: (a) => <DoctorAppointmentAction appointment={a} /> },
              ]}
            />
          )}
        </Async>
      </Card>
    </>
  );
}

/* ---------------- Follow-ups ---------------- */
export function DoctorFollowUpsPage() {
  const noticeId = useId();
  const state = useAsync(async () => {
    const [items, patients] = await Promise.all([doctorData.listFollowUps(), clinic.listPatients()]);
    return { items, patients: new Map(patients.map((p) => [p.id, p])) };
  }, []);

  return (
    <>
      <PageHeader eyebrow="Follow-up care" title="Follow-ups" subtitle="Outstanding clinical tasks. No messages are sent to patients automatically." />
      <p id={noticeId} className="visually-hidden">
        {pendingText(PHASE_FOR.clinical)}
      </p>
      <Card title="Needs attention" padded={false} footer={<span className="muted">Marking tasks as reviewed is available in Phase {PHASE_FOR.clinical}.</span>}>
        <Async state={state} loadingLabel="Loading follow-ups">
          {({ items, patients }) =>
            items.length ? (
              <ul className="list">
                {items.map((f) => (
                  <li key={f.id} className="list__item">
                    <div>
                      <div className="list__title">
                        <Link to={`/doctor/patients/${f.patientId}`}>{patients.get(f.patientId)?.fullName}</Link> · {f.task}
                      </div>
                      <div className="list__meta">{f.detail}</div>
                    </div>
                    <PendingButton phase={PHASE_FOR.clinical} variant="secondary" size="sm" note="none" describedBy={noticeId}>
                      Mark reviewed
                    </PendingButton>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState compact bare icon="check" title="All caught up" body="No follow-up tasks need your attention." />
            )
          }
        </Async>
      </Card>
    </>
  );
}
