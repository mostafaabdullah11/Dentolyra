import { lazy, Suspense, useCallback, useMemo, useState, type Dispatch, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../data/dates';
import { clinicalApi, PLAN_PHASES, type Catalog, type SafetyAlert, type VisitDetail } from '../../data/endpoints';
import { labels } from '../../data/catalog';
import type { AllergyStatus, MedicalHistory, Medication } from '../../data/model';
import { errorMessage } from '../../lib/api';
import { AllergyBanner, SafetyAlerts } from '../../components/domain/Clinical';
import { ALL_PRIMARY_TEETH, ALL_TEETH, toothName, ToothChart, type Dentition } from '../../components/domain/ToothChart';
import { ageFrom } from '../../data/dates';
import { Button } from '../../components/ui/Button';
import { ChipMultiSelect, RadioChips, Segmented } from '../../components/ui/Choice';
import { Alert, Badge, Summary } from '../../components/ui/Display';
import { CheckboxField, SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { EmptyState, LoadingState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { webglAvailable } from '../odontogram/Odontogram3D';
import { SoapNote, examLines } from './SoapNote';
import { SEVERITY, STEPS, examIsEmpty, finalizeBlockers, unrecordedChecks, type DraftAction, type StepId, type VisitDraft } from './visitDraft';

const Odontogram3D = lazy(() => import('../odontogram/Odontogram3D'));

export interface StepProps {
  draft: VisitDraft;
  dispatch: Dispatch<DraftAction>;
  visit: VisitDetail;
  /** Active clinical terminology (configurable by the clinical lead). */
  catalog: Catalog;
  /** Current rule-based safety alerts for this visit. */
  alerts: SafetyAlert[];
  history: MedicalHistory;
  onHistorySaved: (h: MedicalHistory) => void;
  stepHref: (step: StepId) => string;
  readOnly: boolean;
  onOpenAssistant?: () => void;
}

const PERMANENT_OPTIONS = ALL_TEETH.map((n) => ({ value: String(n), label: toothName(n) }));
const PRIMARY_OPTIONS = ALL_PRIMARY_TEETH.map((n) => ({ value: String(n), label: toothName(n) }));
/** Diagnosis/treatment selectors: permanent teeth first, then primary (child) teeth. */
const TOOTH_OPTIONS = [...PERMANENT_OPTIONS, ...PRIMARY_OPTIONS];

export function StepIntro({ title, children, n }: { title: string; children: ReactNode; n: number }) {
  return (
    <div className="step-intro">
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
      <Badge tone="info" dot={false}>
        Step {n} of {STEPS.length}
      </Badge>
    </div>
  );
}

function ShareToggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <label className="share-toggle">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span>{checked ? 'Shared with patient' : 'Private'}</span>
    </label>
  );
}

/* ---------------- 1. History ---------------- */
function HistoryEditor({ patientId, history, catalog, onSaved, onCancel }: { patientId: string; history: MedicalHistory; catalog: Catalog; onSaved: (h: MedicalHistory) => void; onCancel: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<AllergyStatus>(history.allergyStatus);
  const [allergies, setAllergies] = useState<string[]>(history.allergies);
  const [conditions, setConditions] = useState<string[]>(history.conditions);
  const [other, setOther] = useState('');
  const [medications, setMedications] = useState<Medication[]>(history.medications ?? []);
  const [medName, setMedName] = useState('');
  const [medDose, setMedDose] = useState('');
  const [medFrequency, setMedFrequency] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const allergyOptions = useMemo(() => labels(catalog.allergy, allergies), [catalog.allergy, allergies]);
  const conditionOptions = useMemo(() => labels(catalog.condition, conditions), [catalog.condition, conditions]);

  async function save() {
    if (status === 'Known' && !allergies.length) {
      setError('Select or add at least one allergy, or choose None / Unknown.');
      return;
    }
    setBusy(true);
    try {
      const saved = await clinicalApi.saveHistory(patientId, { allergyStatus: status, allergies: status === 'Known' ? allergies : [], conditions, medications });
      toast('Medical history updated');
      onSaved(saved);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="subcard stack" aria-label="Update medical history">
      <RadioChips
        label="Allergies"
        hint="Unknown means not yet asked — never the same as None."
        options={['Known', 'None', 'Unknown'] as const}
        value={status}
        onChange={setStatus}
        renderLabel={(o) => (o === 'Known' ? 'Has allergies' : o === 'None' ? 'No known allergies' : 'Unknown')}
      />
      {status === 'Known' && (
        <>
          <ChipMultiSelect label="Allergy to" options={allergyOptions} value={allergies} onChange={setAllergies} />
          <div className="row row--end">
            <TextField className="field--grow" label="Other allergy" value={other} onChange={(e) => setOther(e.target.value)} />
            <Button
              variant="secondary"
              disabled={!other.trim()}
              onClick={() => {
                setAllergies((a) => [...new Set([...a, other.trim()])]);
                setOther('');
              }}
            >
              Add
            </Button>
          </div>
        </>
      )}
      <ChipMultiSelect label="Relevant conditions" options={conditionOptions} value={conditions} onChange={setConditions} />
      <fieldset className="stack stack--sm">
        <legend className="field__label">Current medicines</legend>
        {medications.length ? (
          <ul className="list list--boxed">
            {medications.map((m) => (
              <li key={m.name} className="list__item">
                <div>
                  <div className="list__title">{m.name}</div>
                  <div className="list__meta">{[m.dose, m.frequency].filter(Boolean).join(' · ') || 'Dose not recorded'}</div>
                </div>
                <Button variant="link" size="sm" aria-label={`Remove ${m.name}`} onClick={() => setMedications((list) => list.filter((x) => x !== m))}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No current medicines recorded.</p>
        )}
        <div className="form-grid">
          <TextField label="Medicine" list="medication-terms" autoComplete="off" value={medName} onChange={(e) => setMedName(e.target.value)} />
          <TextField label="Dose" autoComplete="off" value={medDose} onChange={(e) => setMedDose(e.target.value)} />
          <TextField label="How often" autoComplete="off" value={medFrequency} onChange={(e) => setMedFrequency(e.target.value)} />
        </div>
        <datalist id="medication-terms">
          {catalog.medication.map((m) => (
            <option key={m.label} value={m.label} />
          ))}
        </datalist>
        <div>
          <Button
            variant="secondary"
            disabled={medName.trim().length < 2}
            onClick={() => {
              const name = medName.trim();
              setMedications((list) => [...list.filter((x) => x.name.toLowerCase() !== name.toLowerCase()), { name, dose: medDose.trim() || null, frequency: medFrequency.trim() || null }]);
              setMedName('');
              setMedDose('');
              setMedFrequency('');
            }}
          >
            Add medicine
          </Button>
        </div>
        <p className="field__hint">Names from the clinic's medication list are checked by the safety rules; other names are recorded but not checked.</p>
      </fieldset>
      {error && <span className="field__error">{error}</span>}
      <div className="row">
        <Button loading={busy} onClick={() => void save()}>
          Save history
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="field__hint">Each update is kept as a new dated version with your name; earlier versions are never overwritten.</p>
    </section>
  );
}

export function HistoryStep({ draft, dispatch, visit, catalog, alerts, history, onHistorySaved, readOnly, onOpenAssistant }: StepProps) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="stack">
      <StepIntro n={1} title="Review medical history">
        Safety first. Confirm allergies and relevant conditions before clinical decisions or prescriptions.
      </StepIntro>
      <AllergyBanner history={history} />
      <SafetyAlerts alerts={alerts} />
      {!readOnly && onOpenAssistant && (
        <section className="ai-card">
          <span className="ai-card__icon" aria-hidden="true">
            <Icon name="activity" size={20} />
          </span>
          <div>
            <strong>AI clinical assistant</strong>
            <p>Summarise history and previous visits, list missing information and suggest questions. You approve everything.</p>
          </div>
          <Button variant="soft" size="sm" onClick={onOpenAssistant}>
            Open assistant
          </Button>
        </section>
      )}
      <div className="grid-2">
        <section className="subcard">
          <h3>Conditions</h3>
          {history.conditions.length ? (
            <ul className="checklist">
              {history.conditions.map((h) => (
                <li key={h}>
                  <Icon name="check" size={16} /> {h}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">None recorded.</p>
          )}
          <h3 style={{ marginTop: 'var(--sp-4)' }}>Current medicines</h3>
          {history.medications?.length ? (
            <ul className="checklist">
              {history.medications.map((m) => (
                <li key={m.name}>
                  <Icon name="pill" size={16} /> {m.name}
                  {(m.dose || m.frequency) && <span className="muted"> · {[m.dose, m.frequency].filter(Boolean).join(' · ')}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">None recorded.</p>
          )}
          <p className="field__hint" style={{ marginTop: 'var(--sp-3)' }}>
            {history.recordedAt ? `Last updated ${formatDate(history.recordedAt.slice(0, 10))} by ${history.recordedBy ?? 'clinic staff'}` : 'No history recorded yet.'}
          </p>
        </section>
        <section className="subcard">
          <h3>Previous visits</h3>
          {visit.encounters.length ? (
            <dl className="pairs">
              {visit.encounters.map((e) => (
                <div key={e.date + e.title}>
                  <dt>{formatDate(e.date)}</dt>
                  <dd>
                    {e.title} · {e.doctor}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="muted">No previous signed visits.</p>
          )}
        </section>
      </div>
      {!readOnly &&
        (editing ? (
          <HistoryEditor
            patientId={visit.patient.id}
            history={history}
            catalog={catalog}
            onSaved={(h) => {
              onHistorySaved(h);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <div>
            <Button variant="secondary" icon={<Icon name="edit" size={16} />} onClick={() => setEditing(true)}>
              Update allergies, conditions & medicines
            </Button>
          </div>
        ))}
      <CheckboxField
        checked={draft.historyReviewed}
        disabled={readOnly}
        onChange={(v) => dispatch({ type: 'set', patch: { historyReviewed: v } })}
        label="I reviewed the medical history and confirmed the important details with the patient."
      />
    </div>
  );
}

/* ---------------- 2. Diagnosis ---------------- */
export function DiagnosisStep({ draft, dispatch, catalog, stepHref, readOnly }: StepProps) {
  const set = (patch: Partial<VisitDraft>) => dispatch({ type: 'set', patch });
  return (
    <div className="stack">
      <StepIntro n={3} title="Diagnosis">
        Guided, structured documentation. Select findings and assessment; add free text only when needed.
      </StepIntro>
      <Alert tone="info">Findings and assessments are entered by you. Dental Clinic never generates a diagnosis or treatment recommendation.</Alert>
      <section className="subcard">
        <ChipMultiSelect label="1. Chief complaint" hint="Choose all that apply." options={labels(catalog.complaint, draft.complaints)} value={draft.complaints} onChange={(complaints) => set({ complaints })} disabled={readOnly} />
      </section>
      <div className="grid-2">
        <section className="subcard">
          <SelectField
            label="2. Clinical assessment"
            placeholder="Select an assessment"
            value={draft.category}
            disabled={readOnly}
            onChange={(e) => set({ category: e.target.value })}
            options={labels(catalog.assessment, draft.category ? [draft.category] : []).map((c) => ({ value: c, label: c }))}
          />
        </section>
        <section className="subcard">
          <RadioChips
            label="3. Severity / priority"
            hint="Your clinical estimate — never calculated automatically."
            options={SEVERITY}
            value={draft.severity as (typeof SEVERITY)[number] | ''}
            disabled={readOnly}
            onChange={(severity) => set({ severity })}
          />
        </section>
      </div>
      <section className="subcard">
        <div className="row row--between">
          <SelectField className="field--wide" label="4. Tooth / affected area" placeholder="Not tooth-specific" value={draft.tooth} disabled={readOnly} onChange={(e) => set({ tooth: e.target.value })} options={TOOTH_OPTIONS} />
          <Link to={stepHref('chart')} className="btn btn--link btn--sm">
            Choose on dental chart <Icon name="arrow" size={16} />
          </Link>
        </div>
      </section>
      <section className="subcard">
        <ChipMultiSelect label="5. Observed findings" options={labels(catalog.finding, draft.findings)} value={draft.findings} onChange={(findings) => set({ findings })} disabled={readOnly} />
      </section>
      <TextareaField
        label="Clinical notes (optional)"
        hint="For nuance the selections above cannot capture. Private to clinicians."
        maxLength={800}
        value={draft.notes}
        disabled={readOnly}
        onChange={(e) => set({ notes: e.target.value })}
      />
    </div>
  );
}

/* ---------------- 3. Dental chart ---------------- */
export function ChartStep({ draft, dispatch, visit, catalog, readOnly }: StepProps) {
  const age = ageFrom(visit.patient.dateOfBirth ?? undefined);
  const hasPrimaryFindings = draft.toothFindings.some((f) => f.tooth >= 51);
  const [dentition, setDentition] = useState<Dentition>(hasPrimaryFindings || (age !== undefined && age < 6) || Number(draft.tooth) >= 51 ? 'primary' : 'permanent');
  const [selected, setSelected] = useState<number>(Number(draft.tooth) || (dentition === 'primary' ? 84 : 46));
  const current = draft.toothFindings.find((f) => f.tooth === selected)?.finding ?? '';
  const [finding, setFinding] = useState(current);
  const has3d = useMemo(() => webglAvailable(), []);
  const [view, setView] = useState<'3d' | '2d'>(has3d && window.innerWidth >= 700 ? '3d' : '2d');
  const [failure, setFailure] = useState<string>();
  const findingsMap = useMemo(() => Object.fromEntries(draft.toothFindings.map((f) => [f.tooth, f.finding])), [draft.toothFindings]);
  const onError = useCallback((m: string) => {
    setFailure(m);
    setView('2d');
  }, []);

  function select(n: number) {
    setSelected(n);
    setFinding(draft.toothFindings.find((f) => f.tooth === n)?.finding ?? '');
  }

  return (
    <div className="stack">
      <StepIntro n={4} title="Dental chart">
        Select a tooth, then record a finding. The 3D and 2D views share FDI numbering and the same saved findings.
      </StepIntro>
      <div className="row row--between" style={{ alignItems: 'center' }}>
        <Segmented
          label="Dentition"
          value={dentition}
          onChange={(d) => {
            setDentition(d);
            select(d === 'primary' ? 84 : 46);
          }}
          options={[
            { value: 'permanent', label: 'Permanent (adult)' },
            { value: 'primary', label: 'Primary (child)' },
          ]}
        />
        {dentition === 'permanent' && (
        <Segmented
          label="Chart view"
          value={view}
          onChange={(v) => {
            if (v === '3d' && !has3d) return;
            setFailure(undefined);
            setView(v);
          }}
          options={[
            { value: '3d', label: '3D model' },
            { value: '2d', label: '2D chart' },
          ]}
        />
        )}
        {dentition === 'primary' && <span className="field__hint">Primary teeth use the 2D chart (the 3D model shows permanent teeth).</span>}
        {dentition === 'permanent' && !has3d && <span className="field__hint">3D is not available on this device; the 2D chart is fully equivalent.</span>}
      </div>
      {failure && <Alert tone="warning">{failure} Showing the 2D chart instead — your findings are unchanged.</Alert>}
      <div className="chart-layout">
        <div className="subcard">
          {view === '3d' && dentition === 'permanent' ? (
            <Suspense fallback={<LoadingState label="Loading 3D model" rows={2} />}>
              <Odontogram3D selected={selected} onSelect={select} findings={findingsMap} onError={onError} />
            </Suspense>
          ) : (
            <ToothChart selected={selected} onSelect={select} findings={findingsMap} dentition={dentition} />
          )}
          <p className="field__hint" style={{ textAlign: 'center' }}>
            FDI numbering: permanent 11–48, primary 51–85. Simplified anatomy for documentation, not a diagnostic image.
          </p>
        </div>
        <div className="stack">
          <section className="subcard" aria-live="polite">
            <SelectField label="Selected tooth" value={String(selected)} onChange={(e) => select(Number(e.target.value))} options={dentition === 'primary' ? PRIMARY_OPTIONS : PERMANENT_OPTIONS} />
            <div className="stack stack--sm" style={{ marginTop: 'var(--sp-3)' }}>
              <SelectField
                label="Finding"
                placeholder="Select a finding"
                value={finding}
                disabled={readOnly}
                onChange={(e) => setFinding(e.target.value)}
                options={labels(catalog.toothFinding).map((f) => ({ value: f, label: f }))}
              />
              {!readOnly && (
                <>
                  <Button block icon={<Icon name="check" size={18} />} disabled={!finding || finding === current} onClick={() => dispatch({ type: 'setToothFinding', tooth: selected, finding })}>
                    {current ? 'Update finding' : 'Record finding'}
                  </Button>
                  <Button block variant="secondary" disabled={draft.tooth === String(selected)} onClick={() => dispatch({ type: 'set', patch: { tooth: String(selected) } })}>
                    {draft.tooth === String(selected) ? 'Used in Diagnosis' : 'Use this tooth in Diagnosis'}
                  </Button>
                </>
              )}
            </div>
          </section>
          <section className="subcard">
            <h3>Recorded this visit ({draft.toothFindings.length})</h3>
            {draft.toothFindings.length ? (
              <ul className="list list--boxed">
                {draft.toothFindings.map((f) => (
                  <li key={f.tooth} className="list__item">
                    <div>
                      <div className="list__title">Tooth {f.tooth}</div>
                      <div className="list__meta">{f.finding}</div>
                    </div>
                    {!readOnly && (
                      <Button variant="link" size="sm" aria-label={`Remove finding on tooth ${f.tooth}`} onClick={() => dispatch({ type: 'clearToothFinding', tooth: f.tooth })}>
                        Remove
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No findings recorded yet.</p>
            )}
            {visit.chartHistory.length > 0 && (
              <>
                <h3 style={{ marginTop: 'var(--sp-4)' }}>From previous visits</h3>
                <ul className="list list--boxed">
                  {visit.chartHistory.map((f, i) => (
                    <li key={i} className="list__item">
                      <div>
                        <div className="list__title">Tooth {f.tooth}</div>
                        <div className="list__meta">
                          {f.finding} · {formatDate(f.date)}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/* ---------------- 4. Treatment ---------------- */
/** Items of the patient's accepted treatment plans: tick what was carried out today (recorded in this visit when signed). */
function AcceptedPlanItems({ draft, dispatch, visit }: Pick<StepProps, 'draft' | 'dispatch' | 'visit'>) {
  const open = visit.openPlanItems ?? [];
  if (!open.length) return null;
  const plans = [...new Map(open.map((i) => [i.planId, i.planTitle])).entries()];
  return (
    <section className="stack" aria-label="Accepted treatment plan">
      <h3>Accepted treatment plan ({open.length} open)</h3>
      <p className="field__hint">Tick what you carried out today. Each item is added as done in this visit and the plan’s progress updates when you sign.</p>
      {plans.map(([planId, title]) => (
        <div key={planId} className="stack stack--sm">
          <Link to={`/doctor/plans/${planId}`} className="list__meta">
            {title}
          </Link>
          <ul className="list list--boxed">
            {open
              .filter((i) => i.planId === planId)
              .map((item) => {
                const index = draft.plan.findIndex((p) => p.planItemId === item.id);
                return (
                  <li key={item.id} className="list__item">
                    <CheckboxField
                      checked={index >= 0}
                      onChange={(on) =>
                        on
                          ? dispatch({ type: 'addPlan', item: { procedure: item.procedure, tooth: item.tooth ? String(item.tooth) : '', status: 'Completed', shared: false, planItemId: item.id } })
                          : dispatch({ type: 'removePlan', index })
                      }
                      label={
                        <span>
                          <strong>{item.procedure}</strong>
                          {item.tooth ? ` · tooth ${item.tooth}` : ''}
                          <span className="list__meta">
                            {' '}
                            — {PLAN_PHASES[item.phase - 1]} · {item.priority}
                          </span>
                        </span>
                      }
                    />
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** Steps planned in this patient's earlier signed visits: mark the ones done today (the original plan stays unchanged). */
function EarlierPlan({ draft, dispatch, visit, readOnly }: Pick<StepProps, 'draft' | 'dispatch' | 'visit' | 'readOnly'>) {
  const done = draft.completedSteps ?? [];
  if (readOnly) {
    if (!visit.completedSteps?.length) return null;
    return (
      <section className="stack" aria-label="Completed from earlier plan">
        <h3>Completed from earlier plan ({visit.completedSteps.length})</h3>
        <ul className="list list--boxed">
          {visit.completedSteps.map((c) => (
            <li key={c.stepId} className="list__item">
              <div>
                <div className="list__title">{c.procedure}</div>
                <div className="list__meta">{c.tooth ? `Tooth ${c.tooth} · ` : ''}Done in this visit</div>
              </div>
              <Badge tone="success">Completed</Badge>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const open = visit.openPlannedSteps ?? [];
  if (!open.length) return null;
  return (
    <section className="stack" aria-label="Planned in earlier visits">
      <h3>Planned in earlier visits ({open.length})</h3>
      <p className="field__hint">Tick what you carried out today. It is recorded in this visit when you sign; the earlier signed plan is not edited.</p>
      <ul className="list list--boxed">
        {open.map((s) => (
          <li key={s.id} className="list__item">
            <CheckboxField
              checked={done.includes(s.id)}
              onChange={() => dispatch({ type: 'toggleCompleted', stepId: s.id })}
              label={
                <span>
                  <strong>{s.procedure}</strong>
                  {s.tooth ? ` · tooth ${s.tooth}` : ''}
                  <span className="list__meta">
                    {' '}
                    — planned {s.plannedAt ? formatDate(s.plannedAt.slice(0, 10)) : ''}
                    {s.plannedBy ? ` by ${s.plannedBy}` : ''}
                  </span>
                </span>
              }
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TreatmentStep({ draft, dispatch, visit, catalog, alerts, readOnly }: StepProps) {
  // A linked plan item that is no longer open: the plan was revised or the patient withdrew consent after this draft was saved.
  const openIds = new Set((visit.openPlanItems ?? []).map((o) => o.id));
  const isStale = (p: { planItemId?: string | null }) => !readOnly && !!p.planItemId && !openIds.has(p.planItemId);
  const staleCount = draft.plan.filter(isStale).length;
  const [procedure, setProcedure] = useState('');
  const [tooth, setTooth] = useState(draft.tooth);
  const [doneToday, setDoneToday] = useState(false);
  return (
    <div className="stack">
      <StepIntro n={5} title="Treatment plan">
        Add next steps linked to a tooth or the overall assessment. Optional when nothing is needed.
      </StepIntro>
      {!readOnly && <SafetyAlerts alerts={alerts.filter((a) => a.level !== 'info')} />}
      <EarlierPlan draft={draft} dispatch={dispatch} visit={visit} readOnly={readOnly} />
      {!readOnly && <AcceptedPlanItems draft={draft} dispatch={dispatch} visit={visit} />}
      {!readOnly && (
        <>
          <div className="form-grid">
            <SelectField label="Treatment / next step" placeholder="Select a procedure" value={procedure} onChange={(e) => setProcedure(e.target.value)} options={catalog.procedure.map((p) => ({ value: p.label, label: p.invasive ? `${p.label} (invasive)` : p.label }))} />
            <SelectField label="Tooth (if applicable)" placeholder="Not tooth-specific" value={tooth} onChange={(e) => setTooth(e.target.value)} options={TOOTH_OPTIONS} />
          </div>
          <CheckboxField checked={doneToday} onChange={setDoneToday} label="Performed during this visit (otherwise planned)" />
          <div>
            <Button
              icon={<Icon name="plus" size={18} />}
              disabled={!procedure}
              onClick={() => {
                dispatch({ type: 'addPlan', item: { procedure, tooth, status: doneToday ? 'Completed' : 'Planned', shared: false } });
                setProcedure('');
                setDoneToday(false);
              }}
            >
              Add to plan
            </Button>
          </div>
        </>
      )}
      {staleCount > 0 && (
        <Alert tone="warning" title="Treatment plan changed">
          {staleCount === 1 ? 'One item is' : `${staleCount} items are`} linked to a treatment plan that is no longer accepted (it was revised, or the patient withdrew consent). Remove {staleCount === 1 ? 'it' : 'them'} to save and sign this visit.
        </Alert>
      )}
      <h3>Plan ({draft.plan.length})</h3>
      {draft.plan.length ? (
        <ul className="list list--boxed">
          {draft.plan.map((p, i) => (
            <li key={`${i}-${p.procedure}`} className={isStale(p) ? 'list__item list__item--stale' : 'list__item'}>
              <div>
                <div className="list__title">{p.procedure}</div>
                <div className="list__meta">
                  {p.tooth ? `Tooth ${p.tooth}` : 'General plan'} · {p.status === 'Completed' ? 'Done today' : 'Planned'}
                  {p.planItemId ? (isStale(p) ? ' · plan no longer accepted: remove' : ' · from the accepted treatment plan') : ''}
                </div>
              </div>
              <span className="actions">
                <ShareToggle checked={p.shared} disabled={readOnly} onChange={(shared) => dispatch({ type: 'updatePlan', index: i, patch: { shared } })} label={`Share ${p.procedure} with patient`} />
                {!readOnly && (
                  <Button variant="link" size="sm" onClick={() => dispatch({ type: 'removePlan', index: i })} aria-label={`Remove ${p.procedure}`}>
                    Remove
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState compact icon="clipboard" title="No treatment added" body="Select a procedure above, or continue if no treatment is needed." />
      )}
      <p className="note">Items are private by default. Turn on “Shared with patient” for steps the patient should see in their portal after you sign.</p>
    </div>
  );
}

/* ---------------- 5. Prescription ---------------- */
export function PrescriptionStep({ draft, dispatch, history, catalog, alerts, readOnly }: StepProps) {
  const [medication, setMedication] = useState('');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState<string>();
  return (
    <div className="stack">
      <StepIntro n={6} title="Prescription">
        Add medication only if needed. Concluding a visit with no prescription is a valid outcome.
      </StepIntro>
      <AllergyBanner history={history} context="prescribing" />
      <SafetyAlerts alerts={alerts} />
      {!readOnly && (
        <>
          <div className="form-grid">
            <TextField label="Medication" list="prescription-terms" autoComplete="off" value={medication} error={error && !medication.trim() ? error : undefined} onChange={(e) => setMedication(e.target.value)} />
            <TextField
              label="Instructions"
              hint="Dose, frequency and duration, as you would write them."
              autoComplete="off"
              value={instructions}
              error={error && !instructions.trim() ? error : undefined}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>
          <datalist id="prescription-terms">
            {catalog.medication.map((m) => (
              <option key={m.label} value={m.label} />
            ))}
          </datalist>
          <div>
            <Button
              icon={<Icon name="pill" size={18} />}
              onClick={() => {
                if (!medication.trim() || !instructions.trim()) {
                  setError('Required to add a prescription item.');
                  return;
                }
                dispatch({ type: 'addPrescription', item: { medication: medication.trim(), instructions: instructions.trim(), shared: true } });
                setMedication('');
                setInstructions('');
                setError(undefined);
              }}
            >
              Add to prescription
            </Button>
          </div>
        </>
      )}
      <h3>Prescription ({draft.prescriptions.length})</h3>
      {draft.prescriptions.length ? (
        <ul className="list list--boxed">
          {draft.prescriptions.map((p, i) => (
            <li key={`${i}-${p.medication}`} className="list__item">
              <div>
                <div className="list__title">{p.medication}</div>
                <div className="list__meta">{p.instructions}</div>
              </div>
              <span className="actions">
                <ShareToggle checked={p.shared} disabled={readOnly} onChange={(shared) => dispatch({ type: 'updatePrescription', index: i, patch: { shared } })} label={`Share ${p.medication} with patient`} />
                {!readOnly && (
                  <Button variant="link" size="sm" onClick={() => dispatch({ type: 'removePrescription', index: i })} aria-label={`Remove ${p.medication}`}>
                    Remove
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState compact icon="pill" title="No medication added" body="That is fine when no prescription is needed." />
      )}
      <p className="note">Safety rules check recorded allergies and risk conditions against medicines in the clinic's medication list only. No dosage or drug-interaction checking is performed: verify against an approved clinical source.</p>
    </div>
  );
}

/* ---------------- 6. Review & sign ---------------- */
export function ReviewStep({
  draft,
  dispatch,
  visit,
  catalog,
  alerts,
  history,
  stepHref,
  readOnly,
  confirmed,
  setConfirmed,
  signing,
  onSign,
  acks,
  setAck,
}: StepProps & {
  confirmed: boolean;
  setConfirmed: (v: boolean) => void;
  signing: boolean;
  onSign: () => void;
  /** Reasons typed for high alerts, by alert code. */
  acks: Record<string, string>;
  setAck: (code: string, reason: string) => void;
}) {
  const blockers = finalizeBlockers(draft);
  const unrecorded = readOnly ? [] : unrecordedChecks(draft);
  const mustAcknowledge = readOnly ? [] : alerts.filter((a) => a.requiresAcknowledgement);
  const unacknowledged = mustAcknowledge.filter((a) => (acks[a.code] ?? '').trim().length < 5);
  const shared = draft.plan.filter((p) => p.shared).length + draft.prescriptions.filter((p) => p.shared).length + draft.referrals.filter((r) => r.shared).length;
  const [view, setView] = useState<'summary' | 'soap'>('summary');
  const examRows = examLines(draft.examination);
  return (
    <div className="stack">
      <StepIntro n={7} title={readOnly ? 'Signed visit' : 'Review & sign'}>
        {readOnly ? 'This visit is signed and can no longer be edited. Corrections are added as amendments.' : 'One final check. Confirm the patient and your entries before signing.'}
      </StepIntro>
      {readOnly && visit.historyChangedSinceSigning && (
        <Alert tone="info" title="Medical history has changed since signing">
          This visit shows the medical history as it was when it was signed. Open the patient record for the current history.
        </Alert>
      )}
      <Segmented
        label="Review view"
        value={view}
        onChange={setView}
        options={[
          { value: 'summary', label: 'Summary' },
          { value: 'soap', label: 'SOAP note' },
        ]}
      />
      {view === 'soap' ? (
        <SoapNote draft={draft} history={history} visit={visit} />
      ) : (
      <Summary
        items={[
          { label: 'Patient', value: `${visit.patient.fullName} · ${visit.patient.code}` },
          { label: 'Allergies', value: history.allergyStatus === 'Known' ? history.allergies.join(', ') : history.allergyStatus === 'None' ? 'None documented' : 'Unknown' },
          { label: 'Current medicines', value: history.medications?.length ? history.medications.map((m) => m.name).join(', ') : 'None recorded' },
          { label: 'Chief complaint', value: draft.complaints.join(', ') || 'Not entered' },
          { label: 'Assessment', value: [draft.category, draft.severity, draft.tooth && `tooth ${draft.tooth}`].filter(Boolean).join(' · ') || 'Not entered' },
          { label: 'Examination', value: examIsEmpty(draft.examination) ? 'Not recorded' : examRows.filter((r) => !/^Not (examined|recorded)$/.test(r.value)).map((r) => `${r.label}: ${r.value}`).join(' · ') },
          { label: 'Findings', value: draft.findings.join(', ') || 'None selected' },
          { label: 'Dental chart', value: `${draft.toothFindings.length} teeth with findings` },
          { label: 'Treatment plan', value: draft.plan.length ? `${draft.plan.length} step(s)` : 'None' },
          ...((draft.completedSteps?.length ?? 0) > 0 ? [{ label: 'Completed from earlier plan', value: `${draft.completedSteps.length} step(s)` }] : []),
          { label: 'Prescription', value: draft.prescriptions.length ? `${draft.prescriptions.length} item(s)` : 'None' },
          { label: 'Shared with patient', value: shared ? `${shared} item(s)` : 'Nothing shared' },
        ]}
      />
      )}
      <section className="subcard stack stack--sm">
        <ChipMultiSelect
          label="Referral (optional)"
          options={labels(catalog.referral, draft.referrals.map((r) => r.destination))}
          value={draft.referrals.map((r) => r.destination)}
          disabled={readOnly}
          onChange={(next) => {
            const current = draft.referrals.map((r) => r.destination);
            [...next.filter((d) => !current.includes(d)), ...current.filter((d) => !next.includes(d))].forEach((destination) => dispatch({ type: 'toggleReferral', destination }));
          }}
        />
        {draft.referrals.map((r, i) => (
          <div key={r.destination} className="row row--end">
            <TextField
              className="field--grow"
              label={`Reason for ${r.destination} referral (private)`}
              value={r.reason}
              disabled={readOnly}
              onChange={(e) => dispatch({ type: 'updateReferral', index: i, patch: { reason: e.target.value } })}
            />
            <ShareToggle checked={r.shared} disabled={readOnly} onChange={(shared) => dispatch({ type: 'updateReferral', index: i, patch: { shared } })} label={`Share ${r.destination} referral with patient`} />
          </div>
        ))}
        <p className="field__hint">Reception sees only the referral destination to arrange it; the reason stays private.</p>
      </section>
      {!readOnly && <SafetyAlerts alerts={alerts.filter((a) => !a.requiresAcknowledgement)} />}
      {mustAcknowledge.length > 0 && (
        <section className="stack stack--sm" aria-label="Safety acknowledgements">
          <Alert tone="error" title="High safety alerts need your decision">
            Change the plan or prescription, or record why you are proceeding. Your reason is kept with the signed visit and the clinical lead can review it.
          </Alert>
          {mustAcknowledge.map((a) => (
            <div key={a.code} className="ack">
              <div>
                <strong>{a.title}</strong>
                <div className="field__hint">{a.detail}</div>
              </div>
              <TextareaField label={`Reason for proceeding: ${a.title}`} rows={2} maxLength={300} value={acks[a.code] ?? ''} onChange={(e) => setAck(a.code, e.target.value)} />
            </div>
          ))}
        </section>
      )}
      {readOnly && (visit.safetyAcknowledgements?.length ?? 0) > 0 && (
        <section className="subcard stack stack--sm" aria-label="Safety alerts acknowledged at signing">
          <h3>Safety alerts acknowledged at signing</h3>
          <ul className="list">
            {visit.safetyAcknowledgements!.map((a) => (
              <li key={a.code} className="list__item">
                <div>
                  <div className="list__title">{a.title}</div>
                  <div className="list__meta">Reason: {a.reason}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {readOnly ? (
        <Alert tone="success" title="Signed">
          Signed by {visit.signedBy ?? 'the doctor'} on {visit.signedAt ? new Date(visit.signedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}.
        </Alert>
      ) : (
        <>
          {unrecorded.length > 0 && (
            <section className="subcard stack stack--sm unrecorded" aria-label="Not recorded in this visit">
              <h3>Not recorded in this visit</h3>
              <p className="field__hint">Nothing here is required. If you examined something, record it now; anything left blank is kept as “not examined”, never as normal.</p>
              <ul className="unrecorded__list">
                {unrecorded.map((u) => (
                  <li key={u.label}>
                    <Link to={stepHref(u.step)}>{u.label}</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {blockers.length ? (
            <Alert tone="warning" title="Before you sign">
              <ul className="blockers">
                {blockers.map((b) => (
                  <li key={b.message}>
                    <Link to={stepHref(b.step)}>{b.message}</Link>
                  </li>
                ))}
              </ul>
            </Alert>
          ) : (
            <Alert tone="success">Required documentation is complete.</Alert>
          )}
          <CheckboxField
            checked={confirmed}
            disabled={blockers.length > 0}
            onChange={setConfirmed}
            label={
              <>
                I confirm these entries belong to <strong>{visit.patient.fullName}</strong> ({visit.patient.code}) and I have reviewed them.
              </>
            }
          />
          <div className="row row--between">
            <p className="note" style={{ margin: 0 }}>
              Signing completes the appointment and locks this record. Shared items become visible in the patient's portal.
            </p>
            <Button icon={<Icon name="check" size={18} />} disabled={blockers.length > 0 || !confirmed || unacknowledged.length > 0} loading={signing} loadingLabel="Signing" onClick={onSign}>
              Sign & finalize visit
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
