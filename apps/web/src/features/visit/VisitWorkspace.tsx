import { useCallback, useReducer } from 'react';
import { Link, useBeforeUnload, useBlocker, useNavigate, useParams } from 'react-router';
import { clinic, doctorData } from '../../data/clinic';
import { formatDate, formatTime } from '../../data/dates';
import type { Appointment, ClinicalSummary, Patient } from '../../data/types';
import { useReference } from '../../data/useReference';
import { useAsync } from '../../lib/useAsync';
import { AllergyBanner, PatientIdentity } from '../../components/domain/Clinical';
import { StatusBadge } from '../../components/domain/StatusBadge';
import { Button, cx, PendingButton, PHASE_FOR } from '../../components/ui/Button';
import { Badge, Timeline } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { buttonClass } from '../../components/ui/Button';
import { draftReducer, emptyDraft, isDirty, isStepId, STEPS, stepComplete, type StepId } from './visitDraft';
import { ChartStep, DiagnosisStep, HistoryStep, PrescriptionStep, ReviewStep, TreatmentStep, type StepProps } from './VisitSteps';

const STEP_VIEW: Record<StepId, (p: StepProps) => React.JSX.Element> = {
  history: HistoryStep,
  diagnosis: DiagnosisStep,
  chart: ChartStep,
  treatment: TreatmentStep,
  prescription: PrescriptionStep,
  review: ReviewStep,
};

/** Only patients who have arrived can have a visit documented. */
const OPENABLE = new Set(['checked_in', 'with_doctor']);

export function VisitWorkspacePage() {
  const { appointmentId = '', step } = useParams();
  const ref = useReference();
  const state = useAsync(async (): Promise<VisitData | null> => {
    const appointment = await clinic.getAppointment(appointmentId);
    if (!appointment || appointment.doctorId !== doctorData.currentDoctorId) return null;
    const [patient, clinical] = await Promise.all([clinic.getPatient(appointment.patientId), doctorData.clinicalSummary(appointment.patientId)]);
    return patient ? { appointment, patient, clinical } : null;
  }, [appointmentId]);

  return (
    <Async state={state} loadingLabel="Opening visit" rows={4}>
      {(data) =>
        !data ? (
          <EmptyState
            icon="search"
            title="Visit not found"
            body="This appointment does not exist or is not assigned to you."
            action={
              <Link className={buttonClass('primary')} to="/doctor">
                Back to Today
              </Link>
            }
          />
        ) : !OPENABLE.has(data.appointment.status) ? (
          <EmptyState
            icon="clock"
            title={`${data.patient.fullName} has not checked in`}
            body="Reception checks the patient in first; the visit opens from your queue once they arrive."
            action={
              <Link className={buttonClass('secondary')} to={`/doctor/patients/${data.patient.id}`}>
                View patient record
              </Link>
            }
          />
        ) : (
          <Visit key={data.appointment.id} data={data} step={isStepId(step) ? step : 'history'} serviceName={ref.data?.service(data.appointment.serviceId)?.name} />
        )
      }
    </Async>
  );
}

interface VisitData {
  appointment: Appointment;
  patient: Patient;
  clinical: ClinicalSummary;
}

function Visit({ data, step, serviceName }: { data: VisitData; step: StepId; serviceName?: string }) {
  const { appointment, patient, clinical } = data;
  const navigate = useNavigate();
  const [draft, dispatch] = useReducer(draftReducer, undefined, emptyDraft);
  const dirty = isDirty(draft);
  const base = `/doctor/visits/${appointment.id}`;
  const stepHref = useCallback((s: StepId) => `${base}/${s}`, [base]);
  const index = STEPS.findIndex((s) => s.id === step);

  // Never lose entries silently: warn before leaving the visit (in-app and browser).
  const blocker = useBlocker(({ nextLocation }) => dirty && !nextLocation.pathname.startsWith(base));
  useBeforeUnload(
    useCallback(
      (e: BeforeUnloadEvent) => {
        if (dirty) e.preventDefault();
      },
      [dirty],
    ),
  );

  const View = STEP_VIEW[step];
  const go = (i: number) => navigate(stepHref(STEPS[i]!.id));

  return (
    <div className="visit">
      <div className="visit-bar" role="region" aria-label="Current patient">
        <div className="visit-bar__who">
          <strong>{patient.fullName}</strong>
          <span>
            {patient.id} · {formatTime(appointment.time)}
          </span>
        </div>
        {clinical.allergies.length ? (
          <Badge tone="danger">Allergy: {clinical.allergies.join(', ')}</Badge>
        ) : clinical.historyComplete ? (
          <Badge tone="success">No known allergies</Badge>
        ) : (
          <Badge tone="warning">Allergies not reviewed</Badge>
        )}
        <Badge tone="warning" dot={false}>
          Draft · not saved
        </Badge>
      </div>

      <div className="page-header">
        <div>
          <Link to="/doctor" className="back-link">
            <Icon name="back" size={16} /> Today's queue
          </Link>
          <h1 className="page-header__title">Patient visit</h1>
          <p className="page-header__subtitle">{appointment.reason ?? serviceName ?? 'Visit'}</p>
        </div>
        <div className="page-header__actions">
          <PendingButton phase={PHASE_FOR.clinical} variant="secondary" icon={<Icon name="file" size={18} />}>
            Save draft
          </PendingButton>
          {step !== 'review' && (
            <Link className={buttonClass('primary')} to={stepHref('review')}>
              Review & finalize <Icon name="arrow" size={18} />
            </Link>
          )}
        </div>
      </div>

      <div className="visit-layout">
        <aside className="visit-context" aria-label="Patient context">
          <section className="card card--pad stack">
            <PatientIdentity patient={patient} />
            <dl className="pairs">
              <div>
                <dt>Visit time</dt>
                <dd>{formatTime(appointment.time)}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusBadge status={appointment.status} />
                </dd>
              </div>
              <div>
                <dt>Reason</dt>
                <dd>{appointment.reason ?? '—'}</dd>
              </div>
            </dl>
            <AllergyBanner summary={clinical} />
            <Link to={stepHref('history')} className={buttonClass('secondary', 'sm', true)}>
              <Icon name="file" size={16} /> Medical history
            </Link>
          </section>
          <section className="card card--pad">
            <h2 className="card__title" style={{ fontSize: 'var(--fs-md)' }}>
              Recent history
            </h2>
            {clinical.encounters.length ? (
              <Timeline items={clinical.encounters.slice(0, 3).map((e) => ({ key: e.date + e.title, title: e.title, meta: formatDate(e.date) }))} />
            ) : (
              <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
                No previous encounters.
              </p>
            )}
            <Link to={`/doctor/patients/${patient.id}`} className="btn btn--link btn--sm">
              Full record <Icon name="arrow" size={14} />
            </Link>
          </section>
        </aside>

        <section className="card visit-main">
          <nav className="visit-steps" aria-label="Visit steps">
            <ol>
              {STEPS.map((s, i) => {
                const done = stepComplete(s.id, draft);
                return (
                  <li key={s.id}>
                    <Link
                      to={stepHref(s.id)}
                      className={cx('visit-step', s.id === step && 'is-current', done && 'is-done')}
                      aria-current={s.id === step ? 'step' : undefined}
                    >
                      <span className="visit-step__num" aria-hidden="true">
                        {done ? <Icon name="check" size={12} /> : i + 1}
                      </span>
                      {s.label}
                      {done && <span className="visually-hidden"> (completed)</span>}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </nav>
          <div className="visit-body">
            <View draft={draft} dispatch={dispatch} patient={patient} clinical={clinical} stepHref={stepHref} />
          </div>
          <footer className="visit-foot">
            <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
              {dirty ? 'Unsaved entries — saving drafts arrives in Phase 4.' : 'No entries yet.'}
            </span>
            <div className="row">
              <Button variant="secondary" size="sm" disabled={index === 0} onClick={() => go(index - 1)} icon={<Icon name="back" size={16} />}>
                Back
              </Button>
              {index < STEPS.length - 1 && (
                <Button size="sm" onClick={() => go(index + 1)} iconAfter={<Icon name="arrow" size={16} />}>
                  Next: {STEPS[index + 1]!.label}
                </Button>
              )}
            </div>
          </footer>
        </section>
      </div>

      <Dialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title="Leave this visit?"
        description={`Your entries for ${patient.fullName} are not saved.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => blocker.reset?.()}>
              Stay on visit
            </Button>
            <Button variant="danger" onClick={() => blocker.proceed?.()}>
              Leave and discard
            </Button>
          </>
        }
      >
        <p>Saving visit drafts connects to the clinic server in Phase 4. If you leave now, the entries on this visit will be lost.</p>
      </Dialog>
    </div>
  );
}
