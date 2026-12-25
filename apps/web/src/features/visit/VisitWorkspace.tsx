import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Link, useBeforeUnload, useBlocker, useNavigate, useParams } from 'react-router';
import { formatDate, formatTime } from '../../data/dates';
import { clinicalApi, type Catalog, type SafetyAlert, type VisitDetail } from '../../data/endpoints';
import { loadCatalog } from '../../data/catalog';
import type { MedicalHistory } from '../../data/model';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { AllergyBadge, AllergyBanner, PatientIdentity, SafetyAlerts } from '../../components/domain/Clinical';
import { StatusBadge } from '../../components/domain/StatusBadge';
import { Button, buttonClass, cx } from '../../components/ui/Button';
import { Alert, Badge, Timeline } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { ExamStep } from './ExamStep';
import { draftReducer, emptyDraft, emptyExam, examErrors, isStepId, STEPS, stepComplete, type StepId, type VisitDraft } from './visitDraft';
import { DiagnosisStep, HistoryStep, PrescriptionStep, ReviewStep, TreatmentStep } from './VisitSteps';
import { ChartStep } from '../chart/ChartStep';
import { ApprovedNote, AssistantPanel } from './AssistantPanel';
import { assistantApi } from '../../data/endpoints';
import { useAuth } from '../../auth/AuthContext';
import { TemplateDialog } from '../templates/TemplateDialog';
import { draftBackup, type DraftBackup } from './draftBackup';
import { SpecialtyStep } from '../specialty/SpecialtyStep';
import { loadSpecialtyForms } from '../specialty/forms';
import { draftErrors, soonestReview, toDraft, type SpecialtyDef } from '../specialty/specialtyModel';
import { locale } from '../../i18n/language';

const NO_FORMS: SpecialtyDef[] = [];
const AUTOSAVE_MS = 1500;
const RETRY_MS = 10000;

export function VisitWorkspacePage() {
  const { visitId = '', step } = useParams();
  const [reloadKey, setReloadKey] = useState(0);
  const state = useAsync(() => Promise.all([clinicalApi.visit(visitId), loadCatalog()]), [visitId, reloadKey]);
  return (
    <Async state={state} loadingLabel="Opening visit" rows={4}>
      {([visit, catalog]) => (
        <Visit
          key={`${visit.id}-${visit.status}-${reloadKey}`}
          visit={visit}
          catalog={catalog}
          step={isStepId(step) ? step : visit.status === 'Signed' ? 'review' : 'history'}
          reload={() => setReloadKey((k) => k + 1)}
        />
      )}
    </Async>
  );
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error' | 'conflict' | 'invalid';

function Visit({ visit, catalog, step, reload }: { visit: VisitDetail; catalog: Catalog; step: StepId; reload: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const readOnly = visit.status === 'Signed' || !visit.isAuthor;
  const [draft, dispatch] = useReducer(draftReducer, visit.draft, (d: VisitDraft) => ({ ...emptyDraft(), ...d, examination: { ...emptyExam(), ...d.examination }, specialty: (visit.specialty ?? []).map(toDraft) }));
  // Loaded beside the visit: without the forms the rest of the visit still works.
  const formsState = useAsync(loadSpecialtyForms, []);
  const forms = formsState.data ?? NO_FORMS;
  const [history, setHistory] = useState<MedicalHistory>(visit.history);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  /** Why the server refused the draft (not a connection problem): retrying the same entries would not help. */
  const [refused, setRefused] = useState<string>();
  const [savedAt, setSavedAt] = useState<string | null>(visit.updatedAt);
  /** The exact draft the doctor confirmed. */
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const { session } = useAuth();
  const [alerts, setAlerts] = useState<SafetyAlert[]>(visit.alerts ?? []);
  /** Reasons the doctor typed to acknowledge high alerts, by alert code. */
  const [acks, setAcks] = useState<Record<string, string>>({});
  /** null = not chosen yet: the soonest review asked for in the specialty records is proposed. */
  const [chosenVisit, setNextVisit] = useState<string | null>(null);
  const nextVisit = chosenVisit ?? soonestReview(draft.specialty ?? []);
  const version = useRef(visit.version);
  const savedJson = useRef(JSON.stringify(draft));
  const inFlight = useRef<Promise<boolean> | null>(null);
  const base = `/doctor/visits/${visit.id}`;
  const stepHref = useCallback((s: StepId) => `${base}/${s}`, [base]);
  const index = STEPS.findIndex((s) => s.id === step);
  const json = JSON.stringify(draft);
  const dirty = !readOnly && json !== savedJson.current;
  const userId = session?.user.id ?? '';
  /** Unsaved changes left in this tab by an earlier attempt (reload, lost connection, conflict), offered back to the doctor. */
  const [restore, setRestore] = useState<DraftBackup | null>(() => {
    if (!userId) return null;
    const b = draftBackup.read(userId, visit.id);
    if (b && (readOnly || b.json === savedJson.current)) {
      draftBackup.clear(userId, visit.id);
      return null;
    }
    return b;
  });

  // Mirror unsaved changes to this tab until the server has them (kept untouched while a restore offer is open).
  useEffect(() => {
    if (readOnly || !userId || restore) return;
    if (dirty) draftBackup.write(userId, visit.id, json, version.current);
    else draftBackup.clear(userId, visit.id);
  }, [json, dirty, readOnly, userId, restore, visit.id]);

  // Any edit invalidates a previous "I confirm" tick. Not in an effect: that would queue a second render for every key
  // typed, and a fast-typed gum chart could then lose a digit to React's update limit.
  if (confirmedFor !== null && confirmedFor !== json) setConfirmedFor(null);
  const confirmed = confirmedFor === json;
  const setConfirmed = (on: boolean) => setConfirmedFor(on ? json : null);

  const save = useCallback(async (): Promise<boolean> => {
    if (readOnly) return true;
    // Edits made during a slow save wait here together; they go out one by one, each with the version the last one returned.
    while (inFlight.current) await inFlight.current;
    const body = JSON.stringify(draft);
    if (body === savedJson.current) return true;
    // Never send a half-typed value; the step shows what to fix.
    if (Object.keys(examErrors(draft.examination)).length > 0 || draftErrors(draft.specialty ?? [], forms).length > 0) {
      setSaveState('invalid');
      return false;
    }
    const run = (async () => {
      setSaveState('saving');
      try {
        const res = await clinicalApi.saveDraft(visit.id, version.current, draft);
        version.current = res.version;
        savedJson.current = body;
        if (res.alerts) setAlerts(res.alerts);
        setSavedAt(res.updatedAt);
        setRefused(undefined);
        setSaveState('saved');
        return true;
      } catch (err) {
        setSaveState(err instanceof ApiError && err.isConflict ? 'conflict' : 'error');
        setRefused(err instanceof ApiError && err.status === 400 ? err.message : undefined);
        return false;
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    return run;
  }, [draft, forms, readOnly, visit.id]);

  // Debounced autosave: a draft is never more than a moment from the server. After a failure it retries
  // less often, and at once when the browser reports the connection is back.
  useEffect(() => {
    if (!dirty || saveState === 'conflict') return;
    const retry = () => void save();
    const t = window.setTimeout(retry, saveState === 'error' ? RETRY_MS : AUTOSAVE_MS);
    if (saveState === 'error') window.addEventListener('online', retry);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('online', retry);
    };
  }, [json, dirty, save, saveState]);

  const blocker = useBlocker(({ nextLocation }) => (dirty || saveState === 'saving') && !nextLocation.pathname.startsWith(base));
  useBeforeUnload(
    useCallback(
      (e: BeforeUnloadEvent) => {
        if (dirty) e.preventDefault();
      },
      [dirty],
    ),
  );

  async function sign() {
    setSigning(true);
    try {
      if (!(await save())) throw new Error(refused ? `The draft was not saved, so it was not signed: ${refused}` : Object.keys(examErrors(draft.examination)).length ? 'Fix the examination values before signing.' : draftErrors(draft.specialty ?? [], forms).length ? 'Fix the values in Specialist care before signing.' : 'The draft could not be saved, so it was not signed. Your changes are kept in this tab and saving is retried automatically; sign again once it shows “Draft saved”.');
      const required = alerts.filter((a) => a.requiresAcknowledgement);
      await clinicalApi.sign(visit.id, version.current, required.map((a) => ({ code: a.code, reason: (acks[a.code] ?? '').trim() })), nextVisit ? Number(nextVisit) : undefined);
      savedJson.current = JSON.stringify(draft);
      if (userId) draftBackup.clear(userId, visit.id);
      toast(`Visit signed for ${visit.patient.fullName}`);
      reload();
    } catch (err) {
      // The server re-checks safety at signing; show whatever it says still needs acknowledging.
      const pending = err instanceof ApiError ? (err.body as { requiredAcknowledgements?: SafetyAlert[] } | undefined)?.requiredAcknowledgements : undefined;
      if (pending?.length) setAlerts((current) => [...pending, ...current.filter((a) => !pending.some((p) => p.code === a.code))]);
      toast(err instanceof ApiError ? err.message : (err as Error).message, 'error');
      if (err instanceof ApiError && err.isConflict) setSaveState('conflict');
    } finally {
      setSigning(false);
    }
  }

  // The assistant reads what is saved on the server, so save the draft first.
  const openAssistant = async () => {
    await save();
    setAssistantOpen(true);
  };
  const onHistorySaved = useCallback(
    (h: MedicalHistory) => {
      setHistory(h);
      // The medical history changes the safety rules' inputs: refresh the alerts for this (saved) visit.
      clinicalApi.alerts(visit.id).then(setAlerts, () => undefined);
    },
    [visit.id],
  );
  const props = { draft, dispatch, visit, catalog, alerts, history, onHistorySaved, stepHref, readOnly, forms, onOpenAssistant: () => void openAssistant() };
  const go = (i: number) => navigate(stepHref(STEPS[i]!.id));

  return (
    <div className="visit">
      <div className="visit-bar" role="region" aria-label="Current patient">
        <div className="visit-bar__who">
          <strong>{visit.patient.fullName}</strong>
          <span>
            {visit.patient.code} · {formatTime(visit.appointment.time)}
          </span>
        </div>
        <AllergyBadge history={history} />
        <SaveIndicator readOnly={readOnly} signed={visit.status === 'Signed'} state={saveState} invalid={Object.keys(examErrors(draft.examination)).length > 0 ? 'examination' : 'specialist care'} dirty={dirty} savedAt={savedAt} onRetry={() => void save()} onReload={reload} />
      </div>

      <div className="page-header">
        <div>
          <Link to="/doctor" className="back-link">
            <Icon name="back" size={16} /> Today's queue
          </Link>
          <h1 className="page-header__title">{visit.status === 'Signed' ? 'Signed visit' : 'Patient visit'}</h1>
          <p className="page-header__subtitle">
            {visit.appointment.reason ?? visit.appointment.serviceName} · {formatDate(visit.appointment.date)}
          </p>
        </div>
        <div className="page-header__actions">
          {!readOnly && (
            <Button variant="soft" icon={<Icon name="clipboard" size={18} />} onClick={() => setTemplatesOpen(true)}>
              Templates
            </Button>
          )}
          {visit.status === 'Signed' && (
            <>
              {draft.prescriptions.length > 0 && (
                <Link className={buttonClass('soft')} to={`/print/prescription/${visit.id}`}>
                  <Icon name="printer" size={18} /> Print prescription
                </Link>
              )}
              <Link className={buttonClass('soft')} to={`/print/visit/${visit.id}`}>
                <Icon name="printer" size={18} /> Print summary
              </Link>
            </>
          )}
          <Button variant="soft" icon={<Icon name="activity" size={18} />} onClick={() => void openAssistant()}>
            AI assistant
          </Button>
          {!readOnly && (
            <Button variant="secondary" icon={<Icon name="file" size={18} />} loading={saveState === 'saving'} loadingLabel="Saving" disabled={!dirty && saveState !== 'error'} onClick={() => void save()}>
              Save draft
            </Button>
          )}
          {step !== 'review' && (
            <Link className={buttonClass('primary')} to={stepHref('review')}>
              {readOnly ? 'Summary' : 'Review & sign'} <Icon name="arrow" size={18} />
            </Link>
          )}
        </div>
      </div>

      {refused && saveState === 'error' && (
        <Alert tone="error" title="The draft was not saved">
          {refused} Your other changes are kept in this tab and are saved together once this is corrected.
        </Alert>
      )}
      {!visit.isAuthor && <Alert tone="info">You are viewing a visit signed by {visit.signedBy}. It is read-only.</Alert>}
      {restore && (
        <RestoreOffer
          backup={restore}
          changedSince={restore.baseVersion !== visit.version}
          onRestore={() => {
            dispatch({ type: 'load', draft: JSON.parse(restore.json) as VisitDraft });
            setRestore(null);
            toast('Unsaved changes restored. They will be saved now.');
          }}
          onDiscard={() => {
            draftBackup.clear(userId, visit.id);
            setRestore(null);
          }}
        />
      )}

      <div className="visit-layout">
        <aside className="visit-context" aria-label="Patient context">
          <section className="card card--pad stack">
            <PatientIdentity patient={visit.patient} />
            <dl className="pairs">
              <div>
                <dt>Visit time</dt>
                <dd>{formatTime(visit.appointment.time)}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusBadge status={visit.appointment.status} />
                </dd>
              </div>
              <div>
                <dt>Reason</dt>
                <dd>{visit.appointment.reason ?? '—'}</dd>
              </div>
            </dl>
            <AllergyBanner history={history} />
            <SafetyAlerts compact title="Safety summary" alerts={alerts.filter((a) => a.level !== 'info')} />
            <Link to={`/doctor/patients/${visit.patient.id}`} className={buttonClass('secondary', 'sm', true)}>
              <Icon name="file" size={16} /> Full patient record
            </Link>
          </section>
          <section className="card card--pad">
            <h2 className="card__title" style={{ fontSize: 'var(--fs-md)' }}>
              Recent history
            </h2>
            {visit.encounters.length ? (
              <Timeline items={visit.encounters.slice(0, 3).map((e) => ({ key: e.date + e.title, title: e.title, meta: `${formatDate(e.date)} · ${e.doctor}` }))} />
            ) : (
              <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
                No previous signed visits.
              </p>
            )}
          </section>
        </aside>

        <section className="card visit-main">
          <nav className="visit-steps" aria-label="Visit steps">
            <ol>
              {STEPS.map((s, i) => {
                const done = stepComplete(s.id, draft);
                return (
                  <li key={s.id} className={done ? 'is-done' : undefined}>
                    <Link to={stepHref(s.id)} className={cx('visit-step', s.id === step && 'is-current', done && 'is-done')} aria-current={s.id === step ? 'step' : undefined}>
                      <span className="visit-step__num" aria-hidden="true">
                        {done ? <Icon name="check" size={13} /> : i + 1}
                      </span>
                      <span className="visit-step__label">{s.label}</span>
                      {done && <span className="visually-hidden"> (completed)</span>}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </nav>
          <div className="visit-body">
            {step === 'history' && <HistoryStep {...props} />}
            {step === 'exam' && <ExamStep {...props} />}
            {step === 'diagnosis' && <DiagnosisStep {...props} />}
            {step === 'chart' && <ChartStep {...props} />}
            {step === 'specialty' && <SpecialtyStep {...props} formsState={formsState} />}
            {step === 'treatment' && <TreatmentStep {...props} />}
            {step === 'prescription' && <PrescriptionStep {...props} />}
            {step === 'review' && (
              <>
                <ReviewStep {...props} confirmed={confirmed} setConfirmed={setConfirmed} signing={signing} onSign={() => void sign()} nextVisit={nextVisit} setNextVisit={setNextVisit} acks={acks} setAck={(code, reason) => setAcks((a) => ({ ...a, [code]: reason }))} />
                <ApprovedAssistantInline visitId={visit.id} />
                {visit.status === 'Signed' && <Amendments visit={visit} onAdded={reload} />}
              </>
            )}
          </div>
          <footer className="visit-foot">
            <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
              {readOnly ? 'Read-only signed record.' : 'Changes save automatically as a private draft.'}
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

      <AssistantPanel visitId={visit.id} open={assistantOpen} onClose={() => setAssistantOpen(false)} readOnly={readOnly} />

      {templatesOpen && !readOnly && (
        <TemplateDialog
          visitId={visit.id}
          draft={draft}
          canShareWithClinic={!!session?.user.canProvisionStaff}
          onClose={() => setTemplatesOpen(false)}
          onApply={(next, name) => {
            dispatch({ type: 'load', draft: next });
            setTemplatesOpen(false);
            toast(`“${name}” applied — review every entry before signing`);
          }}
        />
      )}

      <Dialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title="Save before leaving?"
        description={`Some changes for ${visit.patient.fullName} are not saved yet.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => blocker.reset?.()}>
              Stay on visit
            </Button>
            <Button variant="danger" onClick={() => blocker.proceed?.()}>
              Leave without saving
            </Button>
            <Button
              onClick={async () => {
                if (await save()) blocker.proceed?.();
                else blocker.reset?.();
              }}
            >
              Save and leave
            </Button>
          </>
        }
      >
        <p>Your draft is saved automatically every few seconds; the latest changes have not reached the server yet.</p>
      </Dialog>
    </div>
  );
}

function SaveIndicator({ readOnly, signed, state, invalid, dirty, savedAt, onRetry, onReload }: { readOnly: boolean; signed: boolean; state: SaveState; /** Where the values that need correcting are. */ invalid: string; dirty: boolean; savedAt: string | null; onRetry: () => void; onReload: () => void }) {
  if (signed) return <Badge tone="success">Signed · locked</Badge>;
  if (readOnly) return <Badge tone="neutral">Read-only</Badge>;
  if (state === 'conflict')
    return (
      <span className="row" role="alert">
        <Badge tone="danger">Changed elsewhere</Badge>
        <Button variant="link" size="sm" onClick={onReload}>
          Reload
        </Button>
      </span>
    );
  if (state === 'error')
    return (
      <span className="row" role="alert">
        <Badge tone="danger">Not saved · kept in this tab, retrying</Badge>
        <Button variant="link" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </span>
    );
  if (state === 'invalid' && dirty)
    return (
      <span role="status">
        <Badge tone="warning">Not saved · check {invalid} values</Badge>
      </span>
    );
  if (state === 'saving') return <Badge tone="info">Saving…</Badge>;
  if (dirty) return <Badge tone="warning">Unsaved changes</Badge>;
  return (
    <Badge tone="teal">
      Draft saved{savedAt ? ` · ${new Date(savedAt).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })}` : ''}
    </Badge>
  );
}

function Amendments({ visit, onAdded }: { visit: VisitDetail; onAdded: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function add() {
    if (!reason.trim() || !text.trim()) {
      setError('Both a reason and the amendment text are required.');
      return;
    }
    setBusy(true);
    try {
      await clinicalApi.amend(visit.id, reason.trim(), text.trim());
      toast('Amendment added');
      onAdded();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="subcard stack" style={{ marginTop: 'var(--sp-5)' }} aria-labelledby="amend-title">
      <h3 id="amend-title">Amendments</h3>
      {visit.amendments.length ? (
        <Timeline
          items={visit.amendments.map((a) => ({
            key: a.id,
            title: (
              <>
                {a.reason} — <span style={{ fontWeight: 400 }}>{a.text}</span>
              </>
            ),
            meta: `${a.author} · ${new Date(a.createdAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}`,
          }))}
        />
      ) : (
        <EmptyState compact bare icon="file" title="No amendments" body="The signed record is unchanged." />
      )}
      {visit.canAmend ? (
        <>
          <TextField label="Reason for amendment" value={reason} onChange={(e) => setReason(e.target.value)} hint="For example: late entry, correction." />
          <TextareaField label="Amendment" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          {error && <span className="field__error">{error}</span>}
          <div>
            <Button variant="secondary" loading={busy} onClick={() => void add()}>
              Add dated amendment
            </Button>
          </div>
        </>
      ) : (
        <p className="field__hint">Only {visit.signedBy ?? 'the signing doctor'} or the clinical lead can amend this visit.</p>
      )}
    </section>
  );
}

/** Shows the approved AI-assisted note (if any) on the Review step. */
function ApprovedAssistantInline({ visitId }: { visitId: string }) {
  const state = useAsync(() => assistantApi.status(visitId), [visitId]);
  const approved = state.data?.notes?.find((n) => n.status === 'Approved');
  return approved ? <div style={{ marginTop: 'var(--sp-5)' }}><ApprovedNote note={approved} /></div> : null;
}

/** Offers back changes that were made in this tab but never reached the server. Nothing is restored without the doctor’s choice. */
function RestoreOffer({ backup, changedSince, onRestore, onDiscard }: { backup: DraftBackup; changedSince: boolean; onRestore: () => void; onDiscard: () => void }) {
  const at = new Date(backup.savedAt).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
  return (
    <Alert tone="warning" title="Unsaved changes found" live>
      <p>
        Changes made at {at} in this browser tab never reached the server.
        {changedSince ? ' The draft has been saved from elsewhere since then: restoring replaces that version.' : ''}
      </p>
      <div className="row" style={{ marginTop: 'var(--sp-2)' }}>
        <Button size="sm" onClick={onRestore}>
          Restore my changes
        </Button>
        <Button size="sm" variant="secondary" onClick={onDiscard}>
          Discard them
        </Button>
      </div>
    </Alert>
  );
}
