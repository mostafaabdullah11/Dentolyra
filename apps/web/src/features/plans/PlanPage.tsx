import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { labels, loadCatalog } from '../../data/catalog';
import { formatDate } from '../../data/dates';
import { listOf } from '../../i18n/text';
import {
  fillConsent,
  PLAN_PHASES,
  PLAN_PRIORITIES,
  planApi,
  SIGNER_RELATIONSHIPS,
  WITHDRAWAL_METHODS,
  type ConsentWithdrawalInput,
  type Catalog,
  type PlanDecisionInput,
  type PlanItem,
  type PlanOption,
  type PlanOptionInput,
  type PlanPriority,
  type PlanStatus,
  type TreatmentPlan,
} from '../../data/endpoints';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { patientMoneyApi, type PlanEstimate } from '../../data/business';
import { formatMoney } from '../../lib/money';
import { SafetyAlerts } from '../../components/domain/Clinical';
import { ALL_PRIMARY_TEETH, ALL_TEETH, toothName } from '../../components/domain/ToothChart';
import { Button, buttonClass, cx } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Badge, Card, type Tone } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { SignaturePad } from './SignaturePad';
import { LeaveGuard } from '../../components/ui/LeaveGuard';
import { formatInstant } from '../../data/clinicClock';

export const PLAN_STATUS: Record<PlanStatus, { label: string; tone: Tone }> = {
  Draft: { label: 'Draft', tone: 'neutral' },
  Presented: { label: 'Awaiting decision', tone: 'warning' },
  Accepted: { label: 'Accepted', tone: 'success' },
  Declined: { label: 'Declined', tone: 'danger' },
  Superseded: { label: 'Replaced by a revision', tone: 'neutral' },
  Withdrawn: { label: 'Withdrawn', tone: 'neutral' },
  ConsentWithdrawn: { label: 'Consent withdrawn', tone: 'warning' },
};
const PRIORITY_TONE: Record<PlanPriority, Tone> = { Urgent: 'danger', High: 'warning', Routine: 'info', Elective: 'neutral' };
const TEETH = [...ALL_TEETH, ...ALL_PRIMARY_TEETH].map((n) => ({ value: String(n), label: toothName(n) }));

export function PlanPage() {
  const { planId = '' } = useParams();
  const [reload, setReload] = useState(0);
  const state = useAsync(() => Promise.all([planApi.get(planId), loadCatalog()]), [planId, reload]);
  return (
    <Async state={state} loadingLabel="Opening treatment plan" rows={4}>
      {([plan, catalog]) => <Plan key={`${plan.id}-${plan.version}`} initial={plan} catalog={catalog} reload={() => setReload((r) => r + 1)} />}
    </Async>
  );
}

function Plan({ initial, catalog, reload }: { initial: TreatmentPlan; catalog: Catalog; reload: () => void }) {
  const [plan, setPlan] = useState(initial);
  const [deciding, setDeciding] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [busy, setBusy] = useState<string>();
  const toast = useToast();
  const navigate = useNavigate();
  const status = PLAN_STATUS[plan.status];
  const editing = plan.status === 'Draft' && plan.canEdit;

  async function run(label: string, action: () => Promise<TreatmentPlan | void>, done?: string) {
    setBusy(label);
    try {
      const next = await action();
      if (next) setPlan(next);
      if (done) toast(done);
    } catch (err) {
      toast(errorMessage(err), 'error');
      if (err instanceof ApiError && err.isConflict) reload();
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <>
      <Link to={`/doctor/patients/${plan.patientId}`} className="back-link">
        <Icon name="back" size={16} /> {plan.patient.fullName}
      </Link>
      <div className="page-header">
        <div>
          <div className="eyebrow">Treatment plan · {plan.patient.code}</div>
          <div className="page-header__name">
            <h1 className="page-header__title">{plan.title}</h1>
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
          <p className="page-header__subtitle">
            Created by {plan.createdBy ?? '—'} · <span className="nowrap">updated {formatInstant(plan.updatedAt)}</span>
          </p>
        </div>
        <div className="page-header__actions">
          {plan.status !== 'Draft' && (
            <Link className={buttonClass('secondary')} to={`/print/plan/${plan.id}`}>
              <Icon name="printer" size={18} /> Print plan
            </Link>
          )}
          {plan.status === 'Presented' && (
            <>
              {plan.canEdit && (
                <Button variant="secondary" loading={busy === 'draft'} onClick={() => void run('draft', () => planApi.returnToDraft(plan.id, plan.version), 'Plan returned to draft')}>
                  Edit again
                </Button>
              )}
              <Button icon={<Icon name="edit" size={18} />} onClick={() => setDeciding(true)}>
                Record patient decision
              </Button>
            </>
          )}
          {plan.status === 'Accepted' && (
            <Button variant="ghost" onClick={() => setWithdrawing(true)}>
              Record consent withdrawal
            </Button>
          )}
          {(plan.status === 'Accepted' || plan.status === 'Declined' || plan.status === 'ConsentWithdrawn') && (
            <Button
              variant="secondary"
              loading={busy === 'revise'}
              onClick={() =>
                void run('revise', async () => {
                  const next = await planApi.revise(plan.id, plan.version);
                  toast('A revised draft was created. The signed decision stays on record.');
                  navigate(`/doctor/plans/${next.id}`);
                })
              }
            >
              Revise plan
            </Button>
          )}
        </div>
      </div>

      {plan.revisedBy && (
        <Alert tone="info" title="This plan was revised">
          It is kept for the record. <Link to={`/doctor/plans/${plan.revisedBy}`}>Open the current version</Link>.
        </Alert>
      )}
      {plan.status === 'ConsentWithdrawn' && !plan.revisedBy && (
        <Alert tone="warning" title="Consent was withdrawn">
          The remaining items no longer appear in visits. Work already done stays on record. If the patient agrees to new care, revise the plan and record a fresh decision.
        </Alert>
      )}
      {plan.revisesPlanId && plan.status === 'Draft' && (
        <Alert tone="info">
          Revision of an earlier plan (<Link to={`/doctor/plans/${plan.revisesPlanId}`}>view it</Link>). Work already carried out is not repeated here.
        </Alert>
      )}

      {editing ? (
        <PlanEditor plan={plan} catalog={catalog} onSaved={setPlan} />
      ) : (
        <div className="stack">
          {plan.notes && <p className="plan-notes">{plan.notes}</p>}
          {plan.progress && <PlanProgress done={plan.progress.done} total={plan.progress.total} />}
          <PlanComparison plan={plan} />
          {plan.consent && <ConsentRecord plan={plan} />}
          {plan.withdrawal && <WithdrawalRecord plan={plan} />}
          {plan.status === 'Draft' && <Alert tone="info">This draft belongs to {plan.createdBy}. Only they or the clinical lead can edit or present it.</Alert>}
          {plan.status === 'Presented' && plan.canEdit && (
            <div>
              <Button variant="secondary" size="sm" loading={busy === 'withdraw'} onClick={() => void run('withdraw', async () => { await planApi.withdraw(plan.id, plan.version); reload(); }, 'Plan withdrawn')}>
                Withdraw plan
              </Button>
            </div>
          )}
        </div>
      )}

      {withdrawing && (
        <WithdrawConsentDialog
          plan={plan}
          onClose={() => setWithdrawing(false)}
          onDone={(next) => {
            setPlan(next);
            setWithdrawing(false);
            toast('Consent withdrawal recorded. The remaining items no longer appear in visits.');
          }}
        />
      )}
      {deciding && (
        <ConsentDialog
          plan={plan}
          onClose={() => setDeciding(false)}
          onDecided={(next) => {
            setPlan(next);
            setDeciding(false);
            toast(next.status === 'Accepted' ? 'Consent recorded. The accepted items now appear in this patient’s visits.' : 'The patient’s decision to decline was recorded.');
          }}
        />
      )}
    </>
  );
}

export function PlanProgress({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="plan-progress" role="group" aria-label="Plan progress">
      <div className="row row--between">
        <strong>
          {done} of {total} items done
        </strong>
        <span className="muted">{pct}%</span>
      </div>
      <div className="plan-progress__bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Items done">
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** What the option would cost at today's prices: a fee estimate for the conversation, not part of the clinical decision. */
function CostEstimate({ cost, estimate }: { cost: PlanEstimate['options'][number]; estimate: PlanEstimate }) {
  return (
    <div className="plan-cost" aria-label="Cost estimate">
      <dl className="plan-facts">
        <div>
          <dt>Estimated fee</dt>
          <dd>{formatMoney(cost.total)}</dd>
        </div>
        {estimate.insurer && (
          <div>
            <dt>
              Insurance ({estimate.insurer.company}, {estimate.insurer.coverPercent}%)
            </dt>
            <dd>{formatMoney(cost.insurer)}</dd>
          </div>
        )}
        <div>
          <dt>Patient pays</dt>
          <dd>{formatMoney(cost.patient)}</dd>
        </div>
      </dl>
      {cost.unpriced.length > 0 && <p className="field__hint">No price yet for: {listOf(cost.unpriced)} (not included).</p>}
      {estimate.severalPolicies && <p className="field__hint">The patient has more than one insurance; the first valid one is used here.</p>}
      <p className="field__hint">Estimate from today’s price list. Payment can be split into installments.</p>
    </div>
  );
}

/* ---------------- Side-by-side comparison of the options ---------------- */
function PlanComparison({ plan }: { plan: TreatmentPlan }) {
  const decided = plan.acceptedOptionId;
  // Fees from today's price list and the patient's insurance (Phase 8). Only a cost estimate, never a recommendation.
  const estimate = useAsync(() => patientMoneyApi.estimate(plan.id).catch(() => null), [plan]);
  return (
    <div className={cx('plan-compare', plan.options.length === 1 && 'plan-compare--single')}>
      {plan.options.map((o) => (
        <OptionCard key={o.id} option={o} chosen={decided === o.id} dimmed={!!decided && decided !== o.id} estimate={estimate.data && Array.isArray(estimate.data.options) ? estimate.data : undefined} />
      ))}
    </div>
  );
}

function OptionCard({ option: o, chosen, dimmed, estimate }: { option: PlanOption; chosen: boolean; dimmed: boolean; estimate?: PlanEstimate }) {
  const cost = estimate?.options.find((x) => x.optionId === o.id);
  const byPhase = PLAN_PHASES.map((name, i) => ({ name, items: o.items.filter((it) => it.phase === i + 1) })).filter((p) => p.items.length);
  return (
    <section className={cx('plan-option', chosen && 'is-chosen', dimmed && 'is-dimmed')} aria-label={`Option: ${o.title}`}>
      <header className="plan-option__head">
        <h2>{o.title}</h2>
        <span className="row">
          {o.recommended && <Badge tone="accent">Recommended</Badge>}
          {chosen && <Badge tone="success">Accepted</Badge>}
        </span>
      </header>
      <dl className="plan-facts">
        <div>
          <dt>Items</dt>
          <dd>{o.summary.items}</dd>
        </div>
        <div>
          <dt>Estimated visits</dt>
          <dd>{o.summary.visits}</dd>
        </div>
        <div>
          <dt>Teeth</dt>
          <dd>{o.summary.teeth.length ? o.summary.teeth.join(', ') : '—'}</dd>
        </div>
      </dl>
      {cost && <CostEstimate cost={cost} estimate={estimate!} />}
      {o.summary.invasive.length > 0 && (
        <p className="plan-option__flag">
          <Icon name="alert" size={16} /> Includes invasive or surgical care: {listOf(o.summary.invasive)}
        </p>
      )}
      {o.alerts.length > 0 && <SafetyAlerts compact title="Medical safety checks" alerts={o.alerts} />}
      {(o.benefits || o.considerations) && (
        <div className="plan-option__text">
          {o.benefits && (
            <p>
              <strong>Benefits:</strong> {o.benefits}
            </p>
          )}
          {o.considerations && (
            <p>
              <strong>Risks and considerations:</strong> {o.considerations}
            </p>
          )}
        </div>
      )}
      {byPhase.map((p) => (
        <div key={p.name} className="plan-phase">
          <h3>{p.name}</h3>
          <ul className="plan-items">
            {p.items.map((it) => (
              <ItemRow key={it.id} item={it} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function ItemRow({ item }: { item: PlanItem }) {
  const pr = item.progress;
  return (
    <li className={cx('plan-item', pr.state === 'done' && 'is-done')}>
      <div>
        <strong>{item.procedure}</strong>
        {item.tooth ? ` · tooth ${item.tooth}` : ''}
        <div className="list__meta">
          <Badge tone={PRIORITY_TONE[item.priority]} dot={false}>
            {item.priority}
          </Badge>{' '}
          {item.estimatedVisits === 1 ? '1 visit' : `${item.estimatedVisits} visits`}
          {item.note ? ` · ${item.note}` : ''}
        </div>
      </div>
      {pr.state === 'done' ? (
        <Link to={`/doctor/visits/${pr.visitId}/review`} className="plan-item__status">
          <Badge tone="success">Done {pr.date ? formatDate(pr.date) : ''}</Badge>
        </Link>
      ) : pr.state === 'inVisit' ? (
        <Badge tone="info">In a visit draft</Badge>
      ) : null}
    </li>
  );
}

/* ---------------- Consent record (read-only, with integrity check) ---------------- */
function ConsentRecord({ plan }: { plan: TreatmentPlan }) {
  const c = plan.consent!;
  return (
    <Card title={c.decision === 'Accepted' ? 'Consent to treatment' : 'Informed refusal'} subtitle={`Recorded ${formatInstant(c.recordedAt)} by ${c.recordedBy ?? '—'}`}>
      <div className="consent-record">
        <blockquote className="consent-text">{c.consentText}</blockquote>
        <figure className="consent-signature">
          <img src={c.signature} alt={`Signature of ${c.signerName}`} />
          <figcaption>
            {c.signerName} · {c.signerRelationship}
          </figcaption>
        </figure>
        <ul className="checklist">
          <li>Benefits and risks explained</li>
          <li>Alternatives, including no treatment, explained</li>
          <li>Questions answered</li>
        </ul>
        <p className="field__hint">
          {c.integrity === 'verified' ? (
            <Badge tone="success">Record unchanged since signing</Badge>
          ) : (
            <Badge tone="danger">Integrity check failed: the stored record no longer matches its hash</Badge>
          )}{' '}
          SHA-256 <code className="hash">{c.contentHash.slice(0, 16)}…</code>
        </p>
      </div>
    </Card>
  );
}

/* ---------------- Editor (draft only) ---------------- */
type EditOption = PlanOptionInput & { key: string };
const toEdit = (o: PlanOption): EditOption => ({
  key: o.id,
  title: o.title,
  recommended: o.recommended,
  benefits: o.benefits,
  considerations: o.considerations,
  items: o.items.map((i) => ({ phase: i.phase, priority: i.priority, procedure: i.procedure, tooth: i.tooth, estimatedVisits: i.estimatedVisits, note: i.note })),
});
let keySeq = 0;

function PlanEditor({ plan, catalog, onSaved }: { plan: TreatmentPlan; catalog: Catalog; onSaved: (p: TreatmentPlan) => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [title, setTitle] = useState(plan.title);
  const [notes, setNotes] = useState(plan.notes ?? '');
  const [options, setOptions] = useState<EditOption[]>(() => plan.options.map(toEdit));
  const [version, setVersion] = useState(plan.version);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [savedJson, setSavedJson] = useState(() => JSON.stringify({ title: plan.title, notes: plan.notes ?? '', options: plan.options.map(toEdit) }));
  const dirty = JSON.stringify({ title, notes, options }) !== savedJson;
  const procedures = labels(catalog.procedure, options.flatMap((o) => o.items.map((i) => i.procedure)));
  const setOption = (key: string, patch: Partial<EditOption>) => setOptions((cur) => cur.map((o) => (o.key === key ? { ...o, ...patch } : o)));

  async function save(): Promise<TreatmentPlan | null> {
    setError(undefined);
    const body = {
      version,
      title: title.trim(),
      notes: notes.trim() || null,
      options: options.map(({ key: _key, ...o }) => ({ ...o, title: o.title.trim(), benefits: o.benefits?.trim() || null, considerations: o.considerations?.trim() || null, items: o.items.filter((i) => i.procedure) })),
    };
    try {
      const next = await planApi.update(plan.id, body);
      setVersion(next.version);
      const edited = next.options.map(toEdit);
      setOptions(edited);
      setSavedJson(JSON.stringify({ title: next.title, notes: next.notes ?? '', options: edited }));
      return next;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    }
  }

  async function present() {
    setBusy('present');
    const saved = dirty ? await save() : { version };
    if (saved) {
      try {
        onSaved(await planApi.present(plan.id, saved.version));
        toast('Plan presented. Record the patient’s decision when they have chosen.');
      } catch (err) {
        setError(errorMessage(err));
      }
    }
    setBusy(undefined);
  }

  return (
    <div className="stack">
      <Card>
        <div className="stack">
          {error && (
            <Alert tone="error" live>
              {error}
            </Alert>
          )}
          <TextField label="Plan title" maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
          <TextareaField label="Explanation for the patient (optional)" hint="Shown with the plan and in the patient portal once presented." maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </Card>

      <div className="plan-compare">
        {options.map((o, oi) => (
          <section key={o.key} className="plan-option plan-option--edit" aria-label={`Option ${oi + 1}`}>
            <TextField label="Option title" maxLength={100} value={o.title} onChange={(e) => setOption(o.key, { title: e.target.value })} />
            <CheckboxField label="Recommended option" checked={o.recommended} onChange={(on) => setOptions((cur) => cur.map((x) => ({ ...x, recommended: x.key === o.key ? on : on ? false : x.recommended })))} />
            <TextareaField label="Benefits" maxLength={600} value={o.benefits ?? ''} onChange={(e) => setOption(o.key, { benefits: e.target.value })} />
            <TextareaField label="Risks and considerations" maxLength={600} value={o.considerations ?? ''} onChange={(e) => setOption(o.key, { considerations: e.target.value })} />
            <h3>Treatment items</h3>
            {o.items.map((it, ii) => {
              const setItem = (patch: Partial<typeof it>) => setOption(o.key, { items: o.items.map((x, j) => (j === ii ? { ...x, ...patch } : x)) });
              return (
                <div key={ii} className="plan-edit-item" role="group" aria-label={`${o.title || `Option ${oi + 1}`} item ${ii + 1}`}>
                  <SelectField label="Procedure" placeholder="Choose a procedure" value={it.procedure} onChange={(e) => setItem({ procedure: e.target.value })} options={procedures.map((p) => ({ value: p, label: p }))} />
                  <SelectField label="Tooth" placeholder="Not tooth-specific" value={it.tooth ? String(it.tooth) : ''} onChange={(e) => setItem({ tooth: e.target.value ? Number(e.target.value) : null })} options={TEETH} />
                  <SelectField label="Phase" value={String(it.phase)} onChange={(e) => setItem({ phase: Number(e.target.value) })} options={PLAN_PHASES.map((p, i) => ({ value: String(i + 1), label: `${i + 1}. ${p}` }))} />
                  <SelectField label="Priority" value={it.priority} onChange={(e) => setItem({ priority: e.target.value as PlanPriority })} options={PLAN_PRIORITIES.map((p) => ({ value: p, label: p }))} />
                  <TextField label="Visits" type="number" min={1} max={20} value={it.estimatedVisits} onChange={(e) => setItem({ estimatedVisits: Math.min(20, Math.max(1, Number(e.target.value) || 1)) })} />
                  <TextField label="Note" maxLength={300} value={it.note ?? ''} onChange={(e) => setItem({ note: e.target.value || null })} />
                  <Button variant="ghost" size="sm" aria-label={`Remove item ${ii + 1} from ${o.title || `option ${oi + 1}`}`} onClick={() => setOption(o.key, { items: o.items.filter((_, j) => j !== ii) })}>
                    Remove
                  </Button>
                </div>
              );
            })}
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Button
                variant="secondary"
                size="sm"
                icon={<Icon name="plus" size={16} />}
                disabled={o.items.length >= 30}
                onClick={() => setOption(o.key, { items: [...o.items, { phase: 3, priority: 'Routine', procedure: '', tooth: o.items.at(-1)?.tooth ?? null, estimatedVisits: 1, note: null }] })}
              >
                Add item
              </Button>
              {options.length > 1 && (
                <Button variant="ghost" size="sm" onClick={() => setOptions((cur) => cur.filter((x) => x.key !== o.key))}>
                  Remove this option
                </Button>
              )}
            </div>
          </section>
        ))}
      </div>

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <Button
          variant="secondary"
          icon={<Icon name="plus" size={18} />}
          disabled={options.length >= 3}
          onClick={() => setOptions((cur) => [...cur, { key: `new-${keySeq++}`, title: `Option ${String.fromCharCode(65 + cur.length)}`, recommended: false, benefits: null, considerations: null, items: [] }])}
        >
          Add an alternative
        </Button>
        <span className="spacer" />
        <Button
          variant="ghost"
          loading={busy === 'delete'}
          onClick={async () => {
            setBusy('delete');
            try {
              await planApi.withdraw(plan.id, version);
              toast('Draft plan deleted');
              navigate(`/doctor/patients/${plan.patientId}`);
            } catch (err) {
              setError(errorMessage(err));
              setBusy(undefined);
            }
          }}
        >
          Delete draft
        </Button>
        <Button
          variant="secondary"
          loading={busy === 'save'}
          disabled={!dirty}
          onClick={async () => {
            setBusy('save');
            if (await save()) toast('Draft plan saved');
            setBusy(undefined);
          }}
        >
          Save draft
        </Button>
        <Button loading={busy === 'present'} onClick={() => void present()}>
          Present to patient
        </Button>
      </div>
      <p className="field__hint">Presenting freezes the plan so the patient decides on exactly what they were shown. Changes after that are made by revising it.</p>
      <LeaveGuard when={dirty && !busy} what="this treatment plan" onSave={async () => !!(await save())} />
    </div>
  );
}

/* ---------------- Recording the decision ---------------- */
function ConsentDialog({ plan, onClose, onDecided }: { plan: TreatmentPlan; onClose: () => void; onDecided: (p: TreatmentPlan) => void }) {
  const [decision, setDecision] = useState<'Accepted' | 'Declined'>('Accepted');
  const [optionId, setOptionId] = useState<string | null>(plan.options.length === 1 ? plan.options[0]!.id : (plan.options.find((o) => o.recommended)?.id ?? null));
  const [signerName, setSignerName] = useState(plan.patient.fullName);
  const [relationship, setRelationship] = useState<PlanDecisionInput['signerRelationship']>('Patient');
  const [checks, setChecks] = useState({ risks: false, alternatives: false, questions: false });
  const [signature, setSignature] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const option = plan.options.find((o) => o.id === optionId);
  const text = fillConsent(decision === 'Accepted' ? plan.consentTemplates.accept : plan.consentTemplates.decline, signerName.trim() || '…', relationship, plan.patient.fullName, plan.consentTemplates.doctor, option?.title ?? '…');
  const ready = (decision === 'Declined' || !!option) && signerName.trim().length >= 2 && checks.risks && checks.alternatives && checks.questions && !!signature;

  async function submit() {
    if (!ready || !signature) return;
    setBusy(true);
    setError(undefined);
    try {
      onDecided(
        await planApi.decide(plan.id, plan.version, {
          decision,
          optionId: decision === 'Accepted' ? optionId : null,
          signerName: signerName.trim(),
          signerRelationship: relationship,
          discussedRisks: checks.risks,
          discussedAlternatives: checks.alternatives,
          questionsAnswered: checks.questions,
          signature,
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Patient decision"
      description="Hand the screen to the patient (or their parent, guardian or representative) to read and sign. The signed record cannot be changed afterwards."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!ready}>
            {decision === 'Accepted' ? 'Record consent' : 'Record refusal'}
          </Button>
        </>
      }
    >
      <div className="stack">
        {error && (
          <Alert tone="error" live>
            {error}
          </Alert>
        )}
        <Segmented
          label="Decision"
          value={decision}
          onChange={setDecision}
          options={[
            { value: 'Accepted', label: 'Accepts an option' },
            { value: 'Declined', label: 'Declines treatment' },
          ]}
        />
        {decision === 'Accepted' && plan.options.length > 1 && (
          <fieldset className="stack stack--sm">
            <legend className="field__label">Option chosen</legend>
            {plan.options.map((o) => (
              <label key={o.id} className={cx("choice-card plan-choice", optionId === o.id && "is-selected")}>
                <input type="radio" name="option" checked={optionId === o.id} onChange={() => setOptionId(o.id)} />
                <span>
                  <strong>{o.title}</strong>
                  {o.recommended ? ' (recommended)' : ''}
                  <span className="list__meta">
                    {' '}
                    — {o.summary.items} item{o.summary.items === 1 ? '' : 's'}, about {o.summary.visits} visit{o.summary.visits === 1 ? '' : 's'}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="grid-2">
          <TextField label="Name of the person signing" maxLength={120} value={signerName} onChange={(e) => setSignerName(e.target.value)} />
          <SelectField label="Signing as" value={relationship} onChange={(e) => setRelationship(e.target.value as typeof relationship)} options={SIGNER_RELATIONSHIPS.map((r) => ({ value: r, label: r }))} />
        </div>
        <fieldset className="stack stack--sm">
          <legend className="field__label">Discussed with the patient</legend>
          <CheckboxField label="Benefits and risks of the proposed treatment" checked={checks.risks} onChange={(risks) => setChecks((c) => ({ ...c, risks }))} />
          <CheckboxField label="Alternatives, including no treatment" checked={checks.alternatives} onChange={(alternatives) => setChecks((c) => ({ ...c, alternatives }))} />
          <CheckboxField label="The patient’s questions were answered" checked={checks.questions} onChange={(questions) => setChecks((c) => ({ ...c, questions }))} />
        </fieldset>
        <blockquote className="consent-text" aria-label="Consent statement">
          {text}
        </blockquote>
        <SignaturePad label="Signature" onChange={setSignature} />
      </div>
    </Dialog>
  );
}

/* ---------------- Consent withdrawal (read-only record) ---------------- */
function WithdrawalRecord({ plan }: { plan: TreatmentPlan }) {
  const w = plan.withdrawal!;
  return (
    <Card title="Consent withdrawn" subtitle={`Recorded ${formatInstant(w.recordedAt)} by ${w.recordedBy ?? '—'} · received ${w.method.toLowerCase()}`}>
      <div className="consent-record">
        <dl className="plan-facts">
          <div>
            <dt>Withdrawn by</dt>
            <dd>
              {w.signerName} · {w.signerRelationship}
            </dd>
          </div>
          <div>
            <dt>Items done before</dt>
            <dd>{w.itemsDone}</dd>
          </div>
          <div>
            <dt>Items not carried out</dt>
            <dd>{w.itemsNotDone}</dd>
          </div>
        </dl>
        <blockquote className="consent-text">{w.reason}</blockquote>
        {w.signature && (
          <figure className="consent-signature">
            <img src={w.signature} alt={`Signature of ${w.signerName}`} />
            <figcaption>
              {w.signerName} · {w.signerRelationship}
            </figcaption>
          </figure>
        )}
        <ul className="checklist">
          <li>Consequences of stopping treatment explained</li>
        </ul>
        <p className="field__hint">
          {w.integrity === 'verified' ? (
            <Badge tone="success">Record unchanged since it was made</Badge>
          ) : (
            <Badge tone="danger">Integrity check failed: the stored record no longer matches its hash</Badge>
          )}{' '}
          SHA-256 <code className="hash">{w.contentHash.slice(0, 16)}…</code>
        </p>
      </div>
    </Card>
  );
}

/* ---------------- Recording a withdrawal of consent ---------------- */
function WithdrawConsentDialog({ plan, onClose, onDone }: { plan: TreatmentPlan; onClose: () => void; onDone: (p: TreatmentPlan) => void }) {
  const [signerName, setSignerName] = useState(plan.consent?.signerName ?? plan.patient.fullName);
  const [relationship, setRelationship] = useState<ConsentWithdrawalInput['signerRelationship']>(
    (SIGNER_RELATIONSHIPS as readonly string[]).includes(plan.consent?.signerRelationship ?? '') ? (plan.consent!.signerRelationship as ConsentWithdrawalInput['signerRelationship']) : 'Patient',
  );
  const [method, setMethod] = useState<ConsentWithdrawalInput['method']>('In person');
  const [reason, setReason] = useState('');
  const [explained, setExplained] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const remaining = plan.progress ? plan.progress.total - plan.progress.done : null;
  const inPerson = method === 'In person';
  const ready = signerName.trim().length >= 2 && reason.trim().length >= 5 && explained && (!inPerson || !!signature);

  async function submit() {
    if (!ready) return;
    setBusy(true);
    setError(undefined);
    try {
      onDone(
        await planApi.withdrawConsent(plan.id, plan.version, {
          signerName: signerName.trim(),
          signerRelationship: relationship,
          method,
          reason: reason.trim(),
          consequencesExplained: explained,
          signature: inPerson ? signature : null,
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Withdrawal of consent"
      description="A patient may withdraw consent at any time. This record is kept permanently alongside the original consent; it cannot be edited afterwards."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void submit()} loading={busy} disabled={!ready}>
            Record withdrawal
          </Button>
        </>
      }
    >
      <div className="stack">
        {error && (
          <Alert tone="error" live>
            {error}
          </Alert>
        )}
        {remaining !== null && (
          <Alert tone="info">
            {plan.progress!.done} of {plan.progress!.total} items are done. {remaining === 1 ? 'The remaining item' : `The remaining ${remaining} items`} will stop appearing in visits; unsigned visit drafts that include them must be updated before signing.
          </Alert>
        )}
        <div className="grid-2">
          <TextField label="Name of the person withdrawing" maxLength={120} value={signerName} onChange={(e) => setSignerName(e.target.value)} />
          <SelectField label="Withdrawing as" value={relationship} onChange={(e) => setRelationship(e.target.value as typeof relationship)} options={SIGNER_RELATIONSHIPS.map((r) => ({ value: r, label: r }))} />
        </div>
        <Segmented label="How it was received" value={method} onChange={(m) => { setMethod(m); if (m !== 'In person') setSignature(null); }} options={WITHDRAWAL_METHODS.map((m) => ({ value: m, label: m }))} />
        <TextareaField label="Reason given" hint="In the patient’s words where possible (at least 5 characters)." maxLength={1000} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        <CheckboxField label="The consequences of stopping or delaying treatment were explained" checked={explained} onChange={setExplained} />
        {inPerson ? <SignaturePad label="Signature" onChange={setSignature} /> : <p className="field__hint">No signature is taken when the withdrawal is received {method.toLowerCase()}; you are recorded as the person who received it.</p>}
      </div>
    </Dialog>
  );
}
