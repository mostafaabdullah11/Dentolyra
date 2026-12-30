import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { formatInstant, formatInstantTime } from '../../data/clinicClock';
import { ageFrom, formatDate, formatDay, formatLongDate, formatTime, todayIso, weekOf } from '../../data/dates';
import { clinicalApi, doctorApi, timeOffApi, type VisitSummary } from '../../data/endpoints';
import type { Appointment, Availability, IsoDate, TimeOff } from '../../data/model';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { AllergyBanner, PatientIdentity, SafetyAlerts } from '../../components/domain/Clinical';
import { AppointmentState } from '../../components/domain/AppointmentState';
import { STATUS_LABEL, StatusBadge } from '../../components/domain/StatusBadge';
import { Button, buttonClass } from '../../components/ui/Button';
import { ChipMultiSelect, Segmented } from '../../components/ui/Choice';
import { Alert, Badge, Card, PageHeader, Person } from '../../components/ui/Display';
import { DateNav } from '../../components/ui/DateNav';
import { SearchField, SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { PatientTimeline } from '../../features/timeline/PatientTimeline';
import { AskRecord } from '../../features/records/AskRecord';
import { PatientChartView } from '../../features/chart/PatientChartView';
import { PerioHistory } from '../../features/perio/PerioHistory';
import { SpecialtyFollowUps, SpecialtyHistory } from '../../features/specialty/SpecialtyHistory';
import { PatientPlans } from '../../features/plans/PatientPlans';
import { ImageLibrary } from '../../features/imaging/ImageLibrary';
import { ScanLibrary } from '../../features/scans/ScanLibrary';
import { PatientFormsCard } from '../../features/forms/StaffForms';
import { opsApi, saveJson } from '../../data/care';
import { VisitTypesCard } from './VisitTypesCard';
import { TimeOffPanel } from '../../features/reception/TimeOffPanel';
import { DoctorAppointmentAction } from './doctorShared';
import { listOf, t } from '../../i18n/text';

/* ---------------- Patients directory ---------------- */
export function DoctorPatientsPage() {
  const [query, setQuery] = useState('');
  const state = useAsync(() => clinicalApi.patients(query), [query]);
  type Row = Awaited<ReturnType<typeof clinicalApi.patients>>[number];
  return (
    <>
      <PageHeader
        title="Patients"
        subtitle="Patients in your care: seen by you, or booked with you in the next 7 days. Open a record for the full clinical timeline."
      />
      <div className="stack">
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
              empty={<EmptyState compact bare icon="search" title="No matching patients" body="Only patients in your care are listed. For anyone else, use emergency access below." />}
              columns={[
                {
                  key: 'patient',
                  header: 'Patient',
                  kind: 'primary',
                  render: ({ patient: p, emergencyAccessUntil }) => {
                    const age = ageFrom(p.dateOfBirth ?? undefined);
                    return (
                      <span className="stack" style={{ gap: 'var(--sp-1)' }}>
                        <Person name={p.fullName} meta={`${p.code}${age !== undefined ? ` · ${age} yrs` : ''}`} />
                        {emergencyAccessUntil && (
                          <span>
                            <Badge tone="warning">Emergency access until {formatInstantTime(emergencyAccessUntil)}</Badge>
                          </span>
                        )}
                      </span>
                    );
                  },
                },
                { key: 'last', header: 'Last visit', render: (r) => (r.lastVisit ? formatDate(r.lastVisit.slice(0, 10)) : 'None') },
                { key: 'next', header: 'Next appointment', render: (r) => (r.nextAppointment ? formatInstant(r.nextAppointment) : 'None') },
                {
                  key: 'open',
                  header: 'Actions',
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
      <EmergencyLookupCard />
      </div>
    </>
  );
}

/* ---------------- Emergency (break-glass) access ---------------- */
function EmergencyLookupCard() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [found, setFound] = useState<{ id: string; code: string; fullName: string; hasAccess: boolean }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function lookup(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    setFound(undefined);
    try {
      setFound(await clinicalApi.lookup(code.trim()));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? 'No patient has this chart number.' : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Patient not in your list?" subtitle="Look up the exact chart number. Opening a chart outside your care needs a reason, lasts 4 hours and is reviewed by the clinical lead.">
      <form className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }} onSubmit={lookup}>
        <TextField label="Chart number" placeholder="P-1001" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <Button type="submit" variant="secondary" loading={busy}>
          Look up
        </Button>
      </form>
      {error && <Alert tone="error">{error}</Alert>}
      {found &&
        (found.hasAccess ? (
          <p>
            <Link to={`/doctor/patients/${found.id}`}>
              Open {found.fullName} · {found.code}
            </Link>{' '}
            — this patient is already in your care.
          </p>
        ) : (
          <EmergencyAccessForm patient={found} onGranted={() => navigate(`/doctor/patients/${found.id}`)} />
        ))}
    </Card>
  );
}

function EmergencyAccessForm({ patient, onGranted }: { patient: { id: string; code: string; fullName: string }; onGranted: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function grant(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 10) {
      setError('Explain why you need this chart (at least 10 characters).');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const g = await clinicalApi.emergencyAccess(patient.id, reason.trim());
      toast(`Emergency access until ${formatInstantTime(g.expiresAt)}`);
      onGranted();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={grant} noValidate>
      <Alert tone="warning" title={`${patient.fullName} · ${patient.code} is not in your care`}>
        Use emergency access only for a clinical need (for example, covering for a colleague or an urgent problem). Your reason is recorded.
      </Alert>
      <TextareaField label="Reason for access" maxLength={300} value={reason} error={error} onChange={(e) => setReason(e.target.value)} />
      <div>
        <Button type="submit" variant="danger" loading={busy}>
          Open with emergency access
        </Button>
      </div>
    </form>
  );
}

/* ---------------- Patient record ---------------- */
const RECORD_VIEWS = ['timeline', 'chart', 'perio', 'specialty', 'visits', 'plans', 'images', 'scans'] as const;
type RecordView = (typeof RECORD_VIEWS)[number];

export function DoctorPatientRecordPage() {
  const { patientId = '' } = useParams();
  const [attempt, setAttempt] = useState(0);
  const state = useAsync(() => clinicalApi.record(patientId), [patientId, attempt]);
  // Reloaded each time the timeline is shown again, so work done in another view (a scan added or removed, a plan
  // presented) is on it; the previous list stays on screen while the new one loads.
  const [timelineTick, setTimelineTick] = useState(0);
  const timeline = useAsync(() => clinicalApi.timeline(patientId), [patientId, attempt, timelineTick], { keepPrevious: true });
  // The view is in the address (?view=scans), so links back from a scan or a plan land on the same tab.
  const [params, setParams] = useSearchParams();
  // A source link to the appointments ("#appointments") scrolls to their table.
  const { hash } = useLocation();
  const loaded = state.status === 'success';
  useEffect(() => {
    if (loaded && hash) document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [hash, loaded]);
  const view = (RECORD_VIEWS.find((v) => v === params.get('view')) ?? 'timeline') as RecordView;
  const setView = (v: RecordView) => {
    if (v === 'timeline' && view !== 'timeline') setTimelineTick((t) => t + 1);
    const next = new URLSearchParams(params);
    next.delete('event');
    if (v === 'timeline') next.delete('view');
    else next.set('view', v);
    setParams(next, { replace: true });
  };

  if (state.status === 'error' && state.error instanceof ApiError && state.error.isForbidden)
    return (
      <>
        <Link to="/doctor/patients" className="back-link">
          <Icon name="back" size={16} /> Patients
        </Link>
        <PageHeader title="This patient is not in your care" subtitle="You have no visit with this patient and no appointment with you in the next 7 days." />
        <Card>
          <EmergencyAccessForm patient={{ id: patientId, code: 'this chart', fullName: 'This patient' }} onGranted={() => setAttempt((a) => a + 1)} />
        </Card>
      </>
    );

  return (
    <Async state={state} loadingLabel="Loading patient record" rows={4}>
      {({ patient, history, historyVersions, alerts, visits, appointments, current, identityCorrections }) => (
        <>
          <Link to="/doctor/patients" className="back-link">
            <Icon name="back" size={16} /> Patients
          </Link>
          <div className="page-header">
            <PatientIdentity patient={patient} asHeading />
            <div className="page-header__actions">
              <Link to={`/doctor/messages?to=${patientId}`} className={buttonClass('secondary')}>
                <Icon name="mail" size={16} /> Send message
              </Link>
              <Link to={`/doctor/medicines?patient=${patientId}`} className={buttonClass('secondary')}>
                <Icon name="pill" size={16} /> Check medicines
              </Link>
              <Link to={`/doctor/patients/${patientId}/explain`} className={buttonClass('secondary')}>
                <Icon name="edit" size={16} /> Explain to the patient
              </Link>
              {current && <DoctorAppointmentAction appointment={current} size="md" />}
            </div>
          </div>
          <div className="grid-main">
            <div className="stack">
              <AllergyBanner history={history} />
              <SafetyAlerts alerts={alerts ?? []} title="Medical safety checks" />
              <details className="record-questions" open={view === 'timeline'}>
                <summary>Ask this record</summary>
                <AskRecord patientId={patientId} />
              </details>
              <Card
                title={view === 'timeline' ? 'Patient timeline' : view === 'chart' ? 'Dental chart' : view === 'perio' ? 'Periodontal charts' : view === 'specialty' ? 'Specialist care' : view === 'plans' ? 'Treatment plans' : view === 'images' ? 'X-rays and photos' : view === 'scans' ? '3D scans' : 'Visit details'}
                subtitle={
                  view === 'timeline'
                    ? 'Visits, treatment, prescriptions, history changes, appointments and record access, newest first. Built from the record itself.'
                    : view === 'chart'
                      ? 'The chart after any signed visit. Compare two visits or play the history.'
                    : view === 'perio'
                      ? 'Six-point charts from signed visits. Pick a chart and compare it with any other.'
                    : view === 'specialty'
                      ? 'One record per treatment: its stages, measurements over time, images and visits.'
                    : view === 'plans'
                      ? 'Multi-visit plans with alternatives, the patient’s signed decision and progress from signed visits.'
                    : view === 'images'
                      ? 'Radiographs (DICOM included), intra-oral and face photos, and documents. Stored encrypted; photo location data removed.'
                    : view === 'scans'
                      ? 'Intraoral and model scans. Turn them in 3D, measure, cut through them and compare visits.'
                    : 'Signed visits from every doctor, newest first. Your unsigned drafts are marked.'
                }
                actions={
                  <Segmented
                    label="Record view"
                    value={view}
                    onChange={setView}
                    options={[
                      { value: 'timeline', label: 'Timeline' },
                      { value: 'chart', label: 'Dental chart' },
                      { value: 'perio', label: 'Periodontal' },
                      { value: 'specialty', label: 'Specialist care' },
                      { value: 'visits', label: 'Visit details' },
                      { value: 'plans', label: 'Treatment plans' },
                      { value: 'images', label: 'Images' },
                      { value: 'scans', label: '3D scans' },
                    ]}
                  />
                }
              >
                {view === 'timeline' ? (
                  <Async state={timeline} loadingLabel="Loading timeline" rows={3}>
                    {(data) => <PatientTimeline data={data} focusId={params.get('event')} />}
                  </Async>
                ) : view === 'chart' ? (
                  <PatientChartView patientId={patientId} />
                ) : view === 'perio' ? (
                  <PerioHistory patientId={patientId} />
                ) : view === 'specialty' ? (
                  <SpecialtyHistory patientId={patientId} />
                ) : view === 'plans' ? (
                  <PatientPlans patientId={patientId} />
                ) : view === 'images' ? (
                  <ImageLibrary patient={patient} visits={visits} />
                ) : view === 'scans' ? (
                  <ScanLibrary patientId={patientId} visits={visits} dateOfBirth={patient.dateOfBirth} />
                ) : visits.length ? (
                  <ol className="record-timeline">
                    {visits.map((v) => (
                      <VisitEntry key={v.id} v={v} />
                    ))}
                  </ol>
                ) : (
                  <EmptyState compact bare icon="file" title="No clinical visits yet" />
                )}
              </Card>
              <Card title="Appointments" padded={false} id="appointments">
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
                <h3 style={{ marginTop: 'var(--sp-4)', fontSize: 'var(--fs-sm)' }}>Current medicines</h3>
                {history.medications?.length ? (
                  <ul className="checklist" aria-label="Current medicines">
                    {history.medications.map((m) => (
                      <li key={m.name}>
                        <Icon name="pill" size={16} /> {m.name}
                        {(m.dose || m.frequency) && <span className="muted"> · {[m.dose, m.frequency].filter(Boolean).join(' · ')}</span>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">No current medicines recorded.</p>
                )}
                <p className="field__hint" style={{ marginTop: 'var(--sp-3)' }}>
                  {history.recordedAt ? `Updated ${formatDate(history.recordedAt.slice(0, 10))} by ${history.recordedBy} · ${historyVersions} version${historyVersions === 1 ? '' : 's'} kept` : 'Not recorded yet. Update it during the next visit.'}
                </p>
              </Card>
              <PatientFormsCard patientId={patientId} history={history} onHistory={() => setAttempt((n) => n + 1)} />
              <ExportCard patientId={patientId} code={patient.code} />
              {identityCorrections.length > 0 && (
                <Card title="Identity corrections" subtitle="Made by Reception with a documented reason.">
                  <ul className="list">
                    {identityCorrections.map((c) => (
                      <li key={`${c.field}-${c.changedAt}`} className="list__item">
                        <div>
                          <div className="list__title">
                            {c.field === 'FullName' ? 'Name' : 'Date of birth'}: {c.oldValue ?? '—'} → {c.newValue ?? '—'}
                          </div>
                          <div className="list__meta">
                            {c.reason} · {c.changedBy}, {formatInstant(c.changedAt)}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <Alert tone="info" title="Record integrity" icon="shield">
                Signed entries record the author and time and are locked by the database. Corrections are added as dated amendments; history is never silently overwritten.
              </Alert>
            </div>
          </div>
        </>
      )}
    </Async>
  );
}

/** The whole record as an HL7 FHIR file, for a transfer to another clinic. */
function ExportCard({ patientId, code }: { patientId: string; code: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      saveJson(await opsApi.doctorExport(patientId), `${code}-fhir.json`);
      toast('Record exported. The export is in the audit log.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Hand over the record" subtitle="Signed visits, history, treatment and prescriptions as an HL7 FHIR file. Images are listed, not included.">
      <Button variant="secondary" loading={busy} icon={<Icon name="download" size={16} />} onClick={() => void download()}>
        Export record (FHIR)
      </Button>
      <p className="field__hint" style={{ marginTop: 'var(--sp-2)' }}>
        The file is not encrypted. Give it only to the patient or to the clinic they chose.
      </p>
    </Card>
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
          <dd>{listOf(d.complaints) || '—'}</dd>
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
        {(v.specialty ?? []).map((e) => (
          <div key={e.caseId}>
            <dt>{e.title}</dt>
            <dd>{[e.stage, ...e.lines].join(' · ')}</dd>
          </div>
        ))}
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
        {v.completedSteps.length > 0 && (
          <div>
            <dt>Completed from earlier plan</dt>
            <dd>{v.completedSteps.map((c) => `${c.procedure}${c.tooth ? ` (${c.tooth})` : ''}`).join('; ')}</dd>
          </div>
        )}
      </dl>
      {v.assistantNote && (
        <div className="ai-record-note" aria-label="AI-assisted note">
          <Badge tone="sky">AI-assisted · approved by {v.assistantNote.approvedBy}</Badge>
          <p>{v.assistantNote.summary}</p>
          {(v.assistantNote.patientReported?.length ?? 0) > 0 && <p className="field__hint">Patient-reported: {v.assistantNote.patientReported!.join('; ')}</p>}
          <p className="field__hint">
            {v.assistantNote.label}
            {v.assistantNote.editedByDoctor ? ' (edited before approval)' : ''} · {v.assistantNote.model}
          </p>
        </div>
      )}
      {v.signedAt && (
        <p className="field__hint">
          Signed by {v.signedBy} · {formatInstant(v.signedAt)}
        </p>
      )}
      {v.amendments.map((a) => (
        <p key={a.id} className="amendment">
          <strong>Amendment ({a.reason}):</strong> {a.text}
          <span className="field__hint">
            {' '}
            — {a.author}, {formatInstant(a.createdAt)}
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
  const { session } = useAuth();
  const [date, setDate] = useState(todayIso());
  const [view, setView] = useState<'day' | 'week'>('day');
  const week = weekOf(date);
  const [from, to] = view === 'week' ? [week[0]!, week[6]!] : [date, date];
  const state = useAsync(() => doctorApi.schedule(from, to), [from, to]);
  const off = useAsync(() => timeOffApi.list(), [], { keepPrevious: true });
  const hours = useAsync(() => doctorApi.availability(), [view]);
  const openDay = (d: IsoDate) => {
    setDate(d);
    setView('day');
  };
  return (
    <>
      <PageHeader title="My appointments" subtitle="Prepare for each encounter and keep your working hours up to date." />
      <div className="stack">
        <Card padded={false} title={view === 'week' ? 'Week view' : 'Day view'} actions={<DateNav value={date} onChange={setDate} by={view} />}>
          <div className="card__body toolbar">
            <Segmented
              label="Show"
              value={view}
              onChange={setView}
              options={[
                { value: 'day', label: 'Day' },
                { value: 'week', label: 'Week' },
              ]}
            />
          </div>
          <Async state={state} loadingLabel="Loading schedule">
            {(appointments) => view === 'week' ? <WeekBoard days={week} appointments={appointments} off={off.data ?? []} workDays={hours.data?.workDays} openDay={openDay} /> : (
              <DataTable<Appointment>
                caption="Appointments for the selected day"
                rows={appointments}
                rowKey={(a) => a.id}
                empty={<EmptyState compact bare icon="calendar" title="No appointments on this day" body={(off.data ?? []).some((o) => o.from <= date && date <= o.to) ? 'This day has time off.' : 'Choose another date.'} />}
                columns={[
                  { key: 'time', header: 'Time', kind: 'time', render: (a) => `${formatTime(a.time)}${a.durationMinutes > 30 ? ` (${a.durationMinutes} min)` : ''}` },
                  { key: 'patient', header: 'Patient', kind: 'primary', render: (a) => <Person name={a.patientName ?? 'Online booking (identity pending)'} meta={a.patientCode ?? a.reference} /> },
                  { key: 'service', header: 'Service', render: (a) => a.serviceName },
                  { key: 'status', header: 'Status', render: (a) => <AppointmentState a={a} all={appointments} /> },
                  { key: 'action', header: 'Action', kind: 'actions', render: (a) => <DoctorAppointmentAction appointment={a} /> },
                ]}
              />
            )}
          </Async>
        </Card>
        <AvailabilityCard />
        <Card title="My time off" subtitle="Holidays, courses or a few hours. Patients and Reception cannot book you then.">
          <TimeOffPanel onChanged={off.reload} />
        </Card>
        {session?.user.canProvisionStaff && <VisitTypesCard />}
      </div>
    </>
  );
}

/** Seven days side by side. A day's heading opens that day; a patient opens their record (or the running visit). */
function WeekBoard({ days, appointments, off, workDays = 127, openDay }: { days: IsoDate[]; appointments: Appointment[]; off: TimeOff[]; workDays?: number; openDay: (d: IsoDate) => void }) {
  const shown = appointments.filter((a) => a.status !== 'Cancelled');
  const times = [...new Set(shown.map((a) => a.time))].sort();
  const count = (d: IsoDate) => shown.filter((a) => a.date === d).length;
  const away = (d: IsoDate) => off.find((o) => o.from <= d && d <= o.to);
  return (
    <div className="board board--week" role="region" aria-label="My week" tabIndex={0}>
      <table className="board__table">
        <caption className="visually-hidden">
          Appointments from {formatLongDate(days[0]!)} to {formatLongDate(days[6]!)}
        </caption>
        <thead>
          <tr>
            <th scope="col">Time</th>
            {days.map((d, weekday) => {
              const o = away(d);
              const state = o
                ? o.fromTime ? 'Away part of the day' : o.doctorId === null ? 'Clinic closed' : 'Away'
                : count(d) ? `${count(d)} ${count(d) === 1 ? t('patient') : t('patients')}` : workDays & (1 << weekday) ? t('Free') : 'Day off';
              return (
                <th key={d} scope="col" aria-current={d === todayIso() ? 'date' : undefined}>
                  <button type="button" className="board__day" onClick={() => openDay(d)} aria-label={`${formatDay(d)}: open the day`}>
                    {formatDay(d)}
                  </button>
                  <small>{state}</small>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {times.map((t) => (
            <tr key={t}>
              <th scope="row">{formatTime(t)}</th>
              {days.map((d) => (
                <td key={d}>
                  {shown
                    .filter((a) => a.date === d && a.time === t)
                    .map((a) => {
                      const body = (
                        <>
                          <strong>{a.patientName ?? 'Online booking'}</strong>
                          <span>
                            {a.serviceName}
                            {a.durationMinutes > 30 ? ` · ${a.durationMinutes} min` : ''}
                            {a.status !== 'Confirmed' ? ` · ${STATUS_LABEL[a.status]}` : ''}
                          </span>
                        </>
                      );
                      const cls = `board__event board__event--${a.status}`;
                      const to = a.visitId ? `/doctor/visits/${a.visitId}` : a.patientId ? `/doctor/patients/${a.patientId}` : undefined;
                      return to ? (
                        <Link key={a.id} className={cls} to={to}>
                          {body}
                        </Link>
                      ) : (
                        <span key={a.id} className={cls}>
                          {body}
                        </span>
                      );
                    })}
                </td>
              ))}
            </tr>
          ))}
          {!times.length && (
            <tr>
              <td colSpan={8}>
                <EmptyState compact bare icon="calendar" title="No appointments this week" />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}


/** Clinical lead: how long each kind of visit takes. Used for every new booking, online too. */
function AvailabilityCard() {
  const toast = useToast();
  const state = useAsync(() => doctorApi.availability(), []);
  const [form, setForm] = useState<Availability>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [moving, setMoving] = useState(0);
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
      const saved = await doctorApi.saveAvailability(form);
      setForm(saved);
      setMoving(saved.needMoving ?? 0);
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
              <div className="form-grid">
                <TextField label="Room (optional)" hint="Reception tells patients where to go." maxLength={40} value={form.room ?? ''} onChange={(e) => setForm({ ...form, room: e.target.value })} />
              </div>
              {error && <Alert tone="error">{error}</Alert>}
              {moving > 0 && (
                <Alert tone="warning" live title={`${moving} booked ${moving === 1 ? 'appointment is' : 'appointments are'} outside these hours`}>
                  Nothing was moved. Reception sees them under Follow-ups and calls the patients.
                </Alert>
              )}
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
/** The same step planned several times for one patient, such as two cleanings, is one line with its number. */
function together<T extends { patientId: string; procedure: string; tooth: number | null }>(steps: T[]) {
  const lines = new Map<string, T & { times: number }>();
  for (const s of steps) {
    const key = [s.patientId, s.procedure, s.tooth ?? ''].join('|');
    const line = lines.get(key);
    if (line) line.times += 1;
    else lines.set(key, { ...s, times: 1 });
  }
  return [...lines.values()];
}

export function DoctorFollowUpsPage() {
  const state = useAsync(() => clinicalApi.followUps(), []);
  return (
    <>
      <PageHeader title="Follow-ups" subtitle="Unsigned drafts, specialist care and planned treatment. No messages are sent to patients automatically." />
      <Async state={state} rows={3}>
        {({ drafts, plannedTreatments, specialties }) => (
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
                        <div className="list__meta">Last saved {formatInstant(d.updatedAt)}</div>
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
            <Card title="Specialist care" subtitle="Treatments you saw last: laboratory work, results and reviews that are due." padded={false}>
              <SpecialtyFollowUps rows={specialties ?? []} />
            </Card>
            <Card title="Planned treatment" subtitle="Steps you planned in signed visits. Check that a follow-up appointment exists." padded={false}>
              {plannedTreatments.length ? (
                <ul className="list">
                  {together(plannedTreatments).map((t) => (
                    <li key={t.stepId} className="list__item">
                      <div>
                        <div className="list__title">
                          <Link to={`/doctor/patients/${t.patientId}`}>{t.patientName}</Link> · {t.procedure}
                          {t.tooth ? ` (tooth ${t.tooth})` : ''}
                          {t.times > 1 ? ` ×${t.times}` : ''}
                        </div>
                        <div className="list__meta">
                          {t.nextAppointment ? `Next appointment ${formatInstant(t.nextAppointment)}` : 'No follow-up booked — ask Reception to call'}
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

