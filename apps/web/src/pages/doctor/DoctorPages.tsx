import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ageFrom, formatDate, formatTime, todayIso } from '../../data/dates';
import { clinicalApi, doctorApi, staffApi, type VisitSummary } from '../../data/endpoints';
import type { Appointment, Availability } from '../../data/model';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { AllergyBanner, PatientIdentity } from '../../components/domain/Clinical';
import { StatusBadge } from '../../components/domain/StatusBadge';
import { Button, buttonClass } from '../../components/ui/Button';
import { ChipMultiSelect } from '../../components/ui/Choice';
import { Alert, Badge, Card, PageHeader, Person } from '../../components/ui/Display';
import { DateNav } from '../../components/ui/DateNav';
import { SearchField, SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { DoctorAppointmentAction } from './doctorShared';

/* ---------------- Patients directory ---------------- */
export function DoctorPatientsPage() {
  const [query, setQuery] = useState('');
  const state = useAsync(() => clinicalApi.patients(query), [query]);
  type Row = Awaited<ReturnType<typeof clinicalApi.patients>>[number];
  return (
    <>
      <PageHeader eyebrow="Medical records" title="Patients" subtitle="Patients you have seen or are booked to see. Open a record for the full clinical timeline." />
      <Card padded={false}>
        <div className="card__body">
          <SearchField label="Search patients" placeholder="Search by name or patient ID" value={query} onChange={setQuery} />
        </div>
        <Async state={state} loadingLabel="Searching patients">
          {(rows) => (
            <DataTable<Row>
              caption="Patients"
              rows={rows}
              rowKey={(r) => r.patient.id}
              empty={<EmptyState compact bare icon="search" title="No matching patients" body="Only patients with an appointment with you are listed." />}
              columns={[
                {
                  key: 'patient',
                  header: 'Patient',
                  kind: 'primary',
                  render: ({ patient: p }) => {
                    const age = ageFrom(p.dateOfBirth ?? undefined);
                    return <Person name={p.fullName} meta={`${p.code}${age !== undefined ? ` · ${age} yrs` : ''}`} />;
                  },
                },
                { key: 'last', header: 'Last visit', render: (r) => (r.lastVisit ? formatDate(r.lastVisit.slice(0, 10)) : 'None') },
                { key: 'next', header: 'Next appointment', render: (r) => (r.nextAppointment ? new Date(r.nextAppointment).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'None') },
                {
                  key: 'open',
                  header: 'Open',
                  kind: 'actions',
                  render: ({ patient: p }) => (
                    <Link className={buttonClass('secondary', 'sm')} to={`/doctor/patients/${p.id}`} aria-label={`Open record for ${p.fullName}`}>
                      Open record
                    </Link>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
    </>
  );
}

/* ---------------- Patient record ---------------- */
export function DoctorPatientRecordPage() {
  const { patientId = '' } = useParams();
  const state = useAsync(() => clinicalApi.record(patientId), [patientId]);

  return (
    <Async state={state} loadingLabel="Loading patient record" rows={4}>
      {({ patient, history, historyVersions, visits, appointments }) => {
        const openVisit = appointments.find((a) => a.date === todayIso() && a.status === 'WithDoctor');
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
                <AllergyBanner history={history} />
                <Card title="Clinical timeline" subtitle="Signed visits from every doctor, newest first. Your unsigned drafts are marked.">
                  {visits.length ? (
                    <ol className="record-timeline">
                      {visits.map((v) => (
                        <VisitEntry key={v.id} v={v} />
                      ))}
                    </ol>
                  ) : (
                    <EmptyState compact bare icon="file" title="No clinical visits yet" />
                  )}
                </Card>
                <Card title="Appointments" padded={false}>
                  <DataTable<Appointment>
                    caption="Appointments"
                    rows={appointments}
                    rowKey={(a) => a.id}
                    empty={<EmptyState compact bare title="No appointments" />}
                    columns={[
                      { key: 'date', header: 'Date', kind: 'primary', render: (a) => `${formatDate(a.date)} · ${formatTime(a.time)}` },
                      { key: 'doctor', header: 'Doctor', render: (a) => a.doctorName },
                      { key: 'service', header: 'Service', render: (a) => a.serviceName },
                      { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
                    ]}
                  />
                </Card>
              </div>
              <div className="stack">
                <Card title="Medical history">
                  {history.conditions.length ? (
                    <ul className="checklist">
                      {history.conditions.map((h) => (
                        <li key={h}>
                          <Icon name="check" size={16} /> {h}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">No conditions recorded.</p>
                  )}
                  <p className="field__hint" style={{ marginTop: 'var(--sp-3)' }}>
                    {history.recordedAt ? `Updated ${formatDate(history.recordedAt.slice(0, 10))} by ${history.recordedBy} · ${historyVersions} version(s) kept` : 'Not recorded yet. Update it during the next visit.'}
                  </p>
                </Card>
                <Alert tone="info" title="Record integrity" icon="shield">
                  Signed entries record the author and time. Corrections are added as dated amendments; history is never silently overwritten.
                </Alert>
              </div>
            </div>
          </>
        );
      }}
    </Async>
  );
}

function VisitEntry({ v }: { v: VisitSummary }) {
  const d = v.draft;
  return (
    <li className="record-entry">
      <div className="record-entry__head">
        <div>
          <strong>{formatDate(v.date)}</strong> · {v.doctorName}
        </div>
        {v.status === 'Signed' ? <Badge tone="success">Signed</Badge> : <Badge tone="warning">Your draft</Badge>}
      </div>
      <dl className="pairs">
        <div>
          <dt>Complaint</dt>
          <dd>{d.complaints.join(', ') || '—'}</dd>
        </div>
        <div>
          <dt>Assessment</dt>
          <dd>{[d.category, d.severity, d.tooth && `tooth ${d.tooth}`].filter(Boolean).join(' · ') || '—'}</dd>
        </div>
        {d.toothFindings.length > 0 && (
          <div>
            <dt>Chart</dt>
            <dd>{d.toothFindings.map((f) => `${f.tooth}: ${f.finding}`).join('; ')}</dd>
          </div>
        )}
        {d.plan.length > 0 && (
          <div>
            <dt>Plan</dt>
            <dd>{d.plan.map((p) => `${p.procedure}${p.tooth ? ` (${p.tooth})` : ''}`).join('; ')}</dd>
          </div>
        )}
        {d.prescriptions.length > 0 && (
          <div>
            <dt>Prescription</dt>
            <dd>{d.prescriptions.map((p) => p.medication).join('; ')}</dd>
          </div>
        )}
        {d.referrals.length > 0 && (
          <div>
            <dt>Referral</dt>
            <dd>{d.referrals.map((r) => r.destination).join('; ')}</dd>
          </div>
        )}
      </dl>
      {v.signedAt && (
        <p className="field__hint">
          Signed by {v.signedBy} · {new Date(v.signedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
        </p>
      )}
      {v.amendments.map((a) => (
        <p key={a.id} className="amendment">
          <strong>Amendment ({a.reason}):</strong> {a.text}
          <span className="field__hint">
            {' '}
            — {a.author}, {new Date(a.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
          </span>
        </p>
      ))}
      <Link to={`/doctor/visits/${v.id}`} className="btn btn--link btn--sm">
        {v.status === 'Signed' ? 'Open signed visit' : 'Continue draft'} <Icon name="arrow" size={14} />
      </Link>
    </li>
  );
}

/* ---------------- Schedule + availability ---------------- */
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function DoctorSchedulePage() {
  const [date, setDate] = useState(todayIso());
  const state = useAsync(() => doctorApi.schedule(date), [date]);
  return (
    <>
      <PageHeader eyebrow="Schedule" title="My appointments" subtitle="Prepare for each encounter and keep your working hours up to date." />
      <div className="stack">
        <Card padded={false} title="Day view" actions={<DateNav value={date} onChange={setDate} />}>
          <Async state={state} loadingLabel="Loading schedule">
            {(appointments) => (
              <DataTable<Appointment>
                caption="Appointments for the selected day"
                rows={appointments}
                rowKey={(a) => a.id}
                empty={<EmptyState compact bare icon="calendar" title="No appointments on this day" body="Choose another date." />}
                columns={[
                  { key: 'time', header: 'Time', kind: 'time', render: (a) => formatTime(a.time) },
                  { key: 'patient', header: 'Patient', kind: 'primary', render: (a) => <Person name={a.patientName ?? 'Online booking (identity pending)'} meta={a.patientCode ?? a.reference} /> },
                  { key: 'service', header: 'Service', render: (a) => a.serviceName },
                  { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
                  { key: 'action', header: 'Action', kind: 'actions', render: (a) => <DoctorAppointmentAction appointment={a} /> },
                ]}
              />
            )}
          </Async>
        </Card>
        <AvailabilityCard />
      </div>
    </>
  );
}

function AvailabilityCard() {
  const toast = useToast();
  const state = useAsync(() => doctorApi.availability(), []);
  const [form, setForm] = useState<Availability>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (state.data && !form) setForm(state.data);
  }, [state.data, form]);

  const days = form ? DAYS.filter((_, i) => form.workDays & (1 << i)) : [];
  const times = Array.from({ length: 29 }, (_, i) => `${String(7 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
  const options = times.map((t) => ({ value: t, label: formatTime(t) }));

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(undefined);
    try {
      setForm(await doctorApi.saveAvailability(form));
      toast('Working hours saved. New bookings use them immediately.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="My working hours" subtitle="Patients and Reception can only book inside these hours. Existing appointments are not moved.">
      <Async state={state} rows={2}>
        {() =>
          form ? (
            <div className="stack">
              <ChipMultiSelect
                label="Working days"
                options={DAYS}
                value={days}
                onChange={(next) => setForm({ ...form, workDays: DAYS.reduce((mask, d, i) => (next.includes(d) ? mask | (1 << i) : mask), 0) })}
              />
              <div className="form-grid form-grid--4">
                <SelectField label="Start" value={form.workStart} onChange={(e) => setForm({ ...form, workStart: e.target.value })} options={options} />
                <SelectField label="End" value={form.workEnd} onChange={(e) => setForm({ ...form, workEnd: e.target.value })} options={options} />
                <SelectField label="Break starts" placeholder="No break" value={form.breakStart ?? ''} onChange={(e) => setForm({ ...form, breakStart: e.target.value || null, breakEnd: e.target.value ? form.breakEnd : null })} options={options} />
                <SelectField label="Break ends" placeholder="No break" value={form.breakEnd ?? ''} onChange={(e) => setForm({ ...form, breakEnd: e.target.value || null })} options={options} />
              </div>
              {error && <Alert tone="error">{error}</Alert>}
              <div>
                <Button loading={busy} onClick={() => void save()}>
                  Save working hours
                </Button>
              </div>
            </div>
          ) : null
        }
      </Async>
    </Card>
  );
}

/* ---------------- Follow-ups ---------------- */
export function DoctorFollowUpsPage() {
  const state = useAsync(() => clinicalApi.followUps(), []);
  return (
    <>
      <PageHeader eyebrow="Follow-up care" title="Follow-ups" subtitle="Unsigned drafts and planned treatment. No messages are sent to patients automatically." />
      <Async state={state} rows={3}>
        {({ drafts, plannedTreatments }) => (
          <div className="stack">
            <Card title="Drafts to sign" subtitle="Visits you started but have not signed." padded={false}>
              {drafts.length ? (
                <ul className="list">
                  {drafts.map((d) => (
                    <li key={d.visitId} className="list__item">
                      <div>
                        <div className="list__title">
                          {d.patientName} · {d.patientCode}
                        </div>
                        <div className="list__meta">Last saved {new Date(d.updatedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</div>
                      </div>
                      <Link className={buttonClass('primary', 'sm')} to={`/doctor/visits/${d.visitId}`}>
                        Continue draft
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact bare icon="check" title="No unsigned drafts" />
              )}
            </Card>
            <Card title="Planned treatment" subtitle="Steps you planned in signed visits. Check that a follow-up appointment exists." padded={false}>
              {plannedTreatments.length ? (
                <ul className="list">
                  {plannedTreatments.map((t) => (
                    <li key={t.stepId} className="list__item">
                      <div>
                        <div className="list__title">
                          <Link to={`/doctor/patients/${t.patientId}`}>{t.patientName}</Link> · {t.procedure}
                          {t.tooth ? ` (tooth ${t.tooth})` : ''}
                        </div>
                        <div className="list__meta">
                          {t.nextAppointment ? `Next appointment ${new Date(t.nextAppointment).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}` : 'No follow-up booked — ask Reception to call'}
                        </div>
                      </div>
                      {t.nextAppointment ? <Badge tone="success">Booked</Badge> : <Badge tone="warning">Needs booking</Badge>}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact bare icon="clipboard" title="No planned treatment" />
              )}
            </Card>
          </div>
        )}
      </Async>
    </>
  );
}

/* ---------------- Clinic team (primary doctor with provisioning permission) ---------------- */
export function DoctorTeamPage() {
  const toast = useToast();
  const [reload, setReload] = useState(0);
  const state = useAsync(() => staffApi.list(), [reload]);
  const [form, setForm] = useState({ fullName: '', email: '', role: 'Reception' as 'Doctor' | 'Reception', specialty: '', temporaryPassword: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    setErrors({});
    try {
      await staffApi.create({ ...form, specialty: form.role === 'Doctor' ? form.specialty : undefined });
      toast(`${form.fullName} can now sign in`);
      setForm({ fullName: '', email: '', role: 'Reception', specialty: '', temporaryPassword: '' });
      setReload((r) => r + 1);
    } catch (err) {
      if (err instanceof ApiError)
        setErrors({ fullName: err.field('fullName'), email: err.field('email'), role: err.field('role'), specialty: err.field('specialty'), temporaryPassword: err.field('temporaryPassword'), form: err.body?.errors ? undefined : err.message });
      else setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader eyebrow="Staff provisioning" title="Clinic team" subtitle="Create Doctor and Reception accounts. Only the primary doctor holds this permission." />
      <div className="grid-main">
        <Card title="Accounts" padded={false}>
          <Async state={state}>
            {(staff) => (
              <ul className="list">
                {staff.map((s) => (
                  <li key={s.id} className="list__item">
                    <Person name={s.fullName} meta={`${s.email}${s.specialty ? ` · ${s.specialty}` : ''}`} />
                    <span className="row">
                      <Badge tone="teal">{s.role}</Badge>
                      {s.canProvisionStaff && <Badge tone="info">Can add staff</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Async>
        </Card>
        <Card title="Add a staff member">
          <div className="stack">
            <TextField label="Full name" value={form.fullName} error={errors.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
            <TextField label="Work email" type="email" value={form.email} error={errors.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <SelectField
              label="Role"
              value={form.role}
              error={errors.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as 'Doctor' | 'Reception' })}
              options={[
                { value: 'Reception', label: 'Reception' },
                { value: 'Doctor', label: 'Doctor' },
              ]}
            />
            {form.role === 'Doctor' && <TextField label="Specialty" value={form.specialty} error={errors.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} />}
            <TextField
              label="Temporary password"
              type="password"
              autoComplete="new-password"
              hint="At least 10 characters with a number. Share it privately."
              value={form.temporaryPassword}
              error={errors.temporaryPassword}
              onChange={(e) => setForm({ ...form, temporaryPassword: e.target.value })}
            />
            {errors.form && <Alert tone="error">{errors.form}</Alert>}
            <Button loading={busy} onClick={() => void create()}>
              Create account
            </Button>
          </div>
        </Card>
      </div>
    </>
  );
}
