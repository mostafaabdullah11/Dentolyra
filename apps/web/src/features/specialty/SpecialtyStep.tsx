import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatDate } from '../../data/dates';
import type { useAsync } from '../../lib/useAsync';
import { ToothChart } from '../../components/domain/ToothChart';
import { Button, cx } from '../../components/ui/Button';
import { RadioChips } from '../../components/ui/Choice';
import { Alert, Badge, type Tone } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { SelectField, TextareaField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { draftEvents, replay } from '../chart/chartModel';
import { StepIntro, type StepProps } from '../visit/VisitSteps';
import { actionsFor, effectsOf, isEmpty, pendingEffects } from './specialtyActions';
import { FieldInput } from './SpecialtyFields';
import { ChildFacts, PerioEvidence, SpecialtyImages } from './SpecialtyFacts';
import {
  CASE_STATUSES,
  changeRecord,
  cleanValues,
  continueRecord,
  groupsOf,
  latestValues,
  MAX_ENTRIES,
  MAX_NOTE,
  MAX_REASON,
  missing,
  requiredKeys,
  REVIEW_OPTIONS,
  sortTeeth,
  stagesOf,
  startRecord,
  teethError,
  teethRule,
  titleOf,
  type CaseStatus,
  type FieldValue,
  type GroupDef,
  type SpecialtyDef,
  type SpecialtyDraft,
  type SpecialtyRecord,
} from './specialtyModel';
import { known } from '../../i18n/text';

export const STATUS_TONE: Record<CaseStatus, Tone> = { Active: 'info', Completed: 'success', Stopped: 'neutral' };

const reviewOptions = (days: number | null) =>
  days && !REVIEW_OPTIONS.some((o) => o.value === String(days)) ? [...REVIEW_OPTIONS, { value: String(days), label: `In ${days} days` }] : REVIEW_OPTIONS;

/** A titled part that opens on request; what is inside is loaded only then. */
export function Disclosure({ title, startOpen = false, forceOpen = false, children }: { title: ReactNode; startOpen?: boolean; /** Keep it open, for example while something inside needs correcting. */ forceOpen?: boolean; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(startOpen);
  const shown = open || forceOpen;
  return (
    <div className={cx('spec-more', shown && 'is-open')}>
      <button type="button" className="spec-more__toggle" aria-expanded={shown} aria-controls={id} onClick={() => setOpen(!shown)}>
        <Icon name="chevronRight" size={16} />
        <span>{title}</span>
      </button>
      <div id={id} className="spec-more__body" hidden={!shown}>
        {shown && children}
      </div>
    </div>
  );
}

/** "Label: value" lines of a signed entry. */
export function EntryLines({ lines }: { lines: readonly string[] }) {
  return (
    <ul className="spec-lines">
      {lines.map((line) => {
        const at = line.indexOf(': ');
        return (
          <li key={line}>
            {at < 0 ? (
              <strong>{known(line)}</strong>
            ) : (
              <>
                <span>{known(line.slice(0, at))}</span> <strong>{known(line.slice(at + 2))}</strong>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ---------------- 5. Specialist care ---------------- */
export function SpecialtyStep(props: StepProps & { formsState: ReturnType<typeof useAsync<SpecialtyDef[]>> }) {
  const { readOnly, visit, formsState } = props;
  return (
    <div className="stack">
      <StepIntro n={5} title="Specialist care">
        Root canals, implants, braces, crowns, gum treatment, children and surgery: one record per treatment, continued from visit to visit. Optional.
      </StepIntro>
      {readOnly ? (
        <SignedEntries visit={visit} />
      ) : (
        <Async state={formsState} loadingLabel="Loading the specialty forms" rows={3}>
          {(forms) => <Editor {...props} forms={forms} />}
        </Async>
      )}
    </div>
  );
}

function SignedEntries({ visit }: Pick<StepProps, 'visit'>) {
  const entries = visit.specialty ?? [];
  if (!entries.length) return <EmptyState compact icon="clipboard" title="No specialist care in this visit" />;
  return (
    <>
      {entries.map((e) => (
        <section key={e.caseId} className="spec-entry" aria-label={e.title}>
          <div className="spec-entry__head">
            <div>
              <h3>{e.title}</h3>
              <p>
                {e.specialtyLabel} · {e.stage}
              </p>
            </div>
            <Badge tone={STATUS_TONE[e.status]}>{e.status}</Badge>
          </div>
          <div className="spec-entry__body">
            <EntryLines lines={e.lines} />
            {e.reviewDays && <p className="muted">See again {reviewLabel(e.reviewDays)}.</p>}
          </div>
        </section>
      ))}
    </>
  );
}

const reviewLabel = (days: number) => reviewOptions(days).find((o) => o.value === String(days))!.label.toLowerCase();

const sameRecord = (a: { specialty: string; kind: string; teeth: readonly number[] }, specialty: string, kind: string, teeth: readonly number[]) =>
  a.specialty === specialty && a.kind === kind && a.teeth.join() === sortTeeth(teeth).join();

function Editor(props: StepProps) {
  const { draft, dispatch, visit, forms } = props;
  const entries = draft.specialty ?? [];
  const earlier = visit.specialtyRecords ?? [];
  const waiting = earlier.filter((r) => !entries.some((e) => e.caseId === r.id));
  const running = waiting.filter((r) => r.status === 'Active');
  const closed = waiting.filter((r) => r.status !== 'Active');
  const [open, setOpen] = useState<string | null>(entries[entries.length - 1]?.caseId ?? null);
  const [adding, setAdding] = useState(false);
  const full = entries.length >= MAX_ENTRIES;

  const add = (entry: SpecialtyDraft) => {
    dispatch({ type: 'setSpecialty', entry });
    setOpen(entry.caseId);
    setAdding(false);
  };
  const resume = (r: SpecialtyRecord) => add(continueRecord(r));

  return (
    <>
      {entries.map((e) => {
        const def = forms.find((f) => f.id === e.specialty);
        return def ? (
          <Entry key={e.caseId} {...props} def={def} entry={e} record={earlier.find((r) => r.id === e.caseId)} open={open === e.caseId} onToggle={() => setOpen(open === e.caseId ? null : e.caseId)} />
        ) : (
          <Alert key={e.caseId} tone="warning" title={titleOf(e.kind, e.teeth)}>
            This page does not know the form of this record. Reload the page to edit it.
          </Alert>
        );
      })}

      {running.length > 0 && (
        <section className="stack stack--sm" aria-label="Running treatments">
          <h3>Continue ({running.length})</h3>
          <ul className="list list--boxed">
            {running.map((r) => (
              <RecordRow key={r.id} record={r} disabled={full} onContinue={() => resume(r)} />
            ))}
          </ul>
        </section>
      )}

      {adding ? (
        <RecordPicker {...props} onDone={add} onContinue={resume} onCancel={() => setAdding(false)} />
      ) : (
        <div className="spec-add">
          <Button variant={entries.length || running.length ? 'secondary' : 'primary'} icon={<Icon name="plus" size={18} />} disabled={full} onClick={() => setAdding(true)}>
            Start a new record
          </Button>
          {full && <span className="field__hint">A visit can hold {MAX_ENTRIES} records.</span>}
        </div>
      )}

      {closed.length > 0 && (
        <Disclosure title={`Finished records (${closed.length})`}>
          <ul className="list list--boxed">
            {closed.map((r) => (
              <RecordRow key={r.id} record={r} disabled={full} onContinue={() => resume(r)} />
            ))}
          </ul>
        </Disclosure>
      )}
      {!entries.length && !adding && !earlier.length && <p className="note">Nothing is needed here for routine care. Continue to Treatment.</p>}
    </>
  );
}

function RecordRow({ record: r, disabled, onContinue }: { record: SpecialtyRecord; disabled: boolean; onContinue: () => void }) {
  const last = r.entries[r.entries.length - 1]!;
  return (
    <li className="list__item">
      <div>
        <div className="list__title">{r.title}</div>
        <div className="list__meta">
          {r.specialtyLabel} · {r.stage}
          {last.date ? ` · ${formatDate(last.date)}` : ''}
          {last.doctor ? `, ${last.doctor}` : ''}
        </div>
        {r.awaiting.map((a) => (
          <div key={a.label} className="list__meta">
            Waiting for: {a.label.toLowerCase()}, sent {formatDate(a.sent)}
            {a.due ? `, due ${formatDate(a.due)}` : ''}
          </div>
        ))}
      </div>
      <span className="actions">
        {r.status !== 'Active' && <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>}
        <Button size="sm" variant="secondary" disabled={disabled} onClick={onContinue} aria-label={`Continue ${r.title}`}>
          Continue
        </Button>
      </span>
    </li>
  );
}

/* ---------------- Choosing what a record is about ---------------- */

/** Specialty, kind and teeth. A record enters the draft only when these are complete, so the draft can always be saved. */
function RecordPicker({
  draft,
  visit,
  forms,
  entry,
  onDone,
  onContinue,
  onCancel,
}: Pick<StepProps, 'draft' | 'visit' | 'forms'> & {
  /** Change this record instead of starting one. */
  entry?: SpecialtyDraft;
  onDone: (e: SpecialtyDraft) => void;
  onContinue: (r: SpecialtyRecord) => void;
  onCancel: () => void;
}) {
  const [def, setDef] = useState<SpecialtyDef | null>(entry ? (forms.find((f) => f.id === entry.specialty) ?? null) : null);
  const [kind, setKind] = useState(entry?.kind ?? '');
  // The tooth chosen in Diagnosis is usually the one being treated.
  const [teeth, setTeeth] = useState<number[]>(entry?.teeth ?? (Number(draft.tooth) > 0 && Number(draft.tooth) < 50 ? [Number(draft.tooth)] : []));
  const chart = useMemo(() => replay([...visit.chartEvents, ...draftEvents(draft.toothFindings, visit.appointment.date, visit.id)]), [visit, draft.toothFindings]);

  if (!def)
    return (
      <section className="subcard" aria-label="Start a record">
        <h3>Which specialty?</h3>
        <div className="spec-cards">
          {forms.map((f) => (
            <button
              key={f.id}
              type="button"
              className="spec-card"
              onClick={() => {
                setDef(f);
                setKind(f.kinds.length === 1 ? f.kinds[0]!.name : '');
              }}
            >
              <strong>{f.label}</strong>
              <span>{f.summary}</span>
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </section>
    );

  const rule = kind ? teethRule(def, kind) : 'none';
  const chosen = rule === 'none' ? [] : rule === 'one' ? teeth.slice(0, 1) : teeth;
  const problem = kind ? teethError(def, kind, chosen) : 'Choose the kind of treatment.';
  const twin = kind ? (draft.specialty ?? []).find((e) => e.caseId !== entry?.caseId && sameRecord(e, def.id, kind, chosen)) : undefined;
  const running = kind && !problem ? (visit.specialtyRecords ?? []).find((r) => r.status === 'Active' && sameRecord(r, def.id, kind, chosen)) : undefined;
  const toggle = (t: number) => setTeeth(rule === 'one' ? [t] : teeth.includes(t) ? teeth.filter((x) => x !== t) : [...teeth, t]);

  return (
    <section className="subcard stack stack--sm" aria-label={entry ? 'Change the record' : 'Start a record'}>
      <h3>{def.label}</h3>
      {def.kinds.length > 1 && <RadioChips label="Treatment" options={def.kinds.map((k) => k.name)} value={kind} onChange={setKind} />}
      {rule !== 'none' && (
        <div className="stack stack--sm">
          <p className="field__label">
            {rule === 'one' ? 'Tooth' : rule === 'optional' ? 'Teeth (if any)' : 'Teeth'}: {chosen.length ? sortTeeth(chosen).join(', ') : 'none chosen'}
          </p>
          <ToothChart state={chart} picked={new Set(chosen)} onSelect={toggle} label="Choose teeth" showKey={false} />
        </div>
      )}
      {twin && <Alert tone="warning">This visit already has the same record. Use that one.</Alert>}
      {running && !twin && (
        <Alert tone="info" title="This treatment is already running">
          Continue the record from {formatDate(running.openedOn)}, so its history stays in one place.
        </Alert>
      )}
      <div className="row">
        {running && !twin && !entry ? (
          <Button onClick={() => onContinue(running)}>Continue {running.title}</Button>
        ) : (
          <Button disabled={!!problem || !!twin || !!running} onClick={() => onDone(entry ? changeRecord(def, entry, kind, chosen) : startRecord(def, kind, chosen))}>
            {entry ? 'Use this' : 'Start record'}
          </Button>
        )}
        <Button variant="ghost" onClick={entry || forms.length < 2 ? onCancel : () => setDef(null)}>
          {entry ? 'Cancel' : 'Back'}
        </Button>
        {problem && kind && <span className="field__hint">{problem}</span>}
      </div>
    </section>
  );
}

/* ---------------- One record in this visit ---------------- */

function Entry({ def, entry: e, record, open, onToggle, ...props }: StepProps & { def: SpecialtyDef; entry: SpecialtyDraft; /** The record’s signed history, when it was started in an earlier visit. */ record?: SpecialtyRecord; open: boolean; onToggle: () => void }) {
  const { dispatch, visit, forms, draft } = props;
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const set = (patch: Partial<SpecialtyDraft>) => dispatch({ type: 'setSpecialty', entry: { ...e, ...patch } });
  const title = titleOf(e.kind, e.teeth);
  const todo = missing(def, e);
  const checked = cleanValues(def, e.kind, e.values);
  const wrong = Object.keys(checked.errors).length;
  const blank = !Object.keys(checked.values).length && !wrong && !e.note.trim();
  const remove = () => dispatch({ type: 'removeSpecialty', caseId: e.caseId });
  // A record that was just opened gets the focus, so the keyboard and screen readers land on it.
  const toggle = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) toggle.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <section className={cx('spec-entry', open && 'is-open')} aria-label={title}>
      <div className="spec-entry__head">
        <button ref={toggle} type="button" className="spec-entry__toggle" aria-expanded={open} onClick={onToggle}>
          <Icon name="chevronRight" size={18} />
          <span>
            <strong>{title}</strong>
            <small>
              {def.label} · {e.stage}
              {record ? ` · since ${formatDate(record.openedOn)}` : ' · new record'}
            </small>
          </span>
        </button>
        <span className="actions">
          {wrong > 0 ? <Badge tone="danger">{wrong} to correct</Badge> : todo.length > 0 ? <Badge tone="warning">{todo.length} to complete</Badge> : <Badge tone="success">Complete</Badge>}
          {!record && (
            <Button variant="ghost" size="sm" onClick={() => setEditing((x) => !x)} aria-label={`Change treatment or teeth of ${title}`}>
              Change
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => (blank ? remove() : setConfirmRemove(true))} aria-label={`Remove ${title} from this visit`}>
            Remove
          </Button>
        </span>
      </div>
      {editing && (
        <RecordPicker
          draft={draft}
          visit={visit}
          forms={forms}
          entry={e}
          onDone={(next) => {
            dispatch({ type: 'setSpecialty', entry: next });
            setEditing(false);
          }}
          onContinue={() => undefined}
          onCancel={() => setEditing(false)}
        />
      )}
      {open && <EntryForm {...props} def={def} entry={e} record={record} set={set} todo={todo} />}
      <Dialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title="Remove this record from the visit?"
        description={`${title}: what you recorded today is deleted from the draft.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmRemove(false)}>
              Keep it
            </Button>
            <Button variant="danger" onClick={remove}>
              Remove
            </Button>
          </>
        }
      >
        <p>{record ? 'Earlier signed visits of this treatment stay as they are.' : 'Nothing is signed yet, so nothing else changes.'}</p>
      </Dialog>
    </section>
  );
}

function EntryForm({ def, entry: e, record, set, todo, draft, dispatch, visit }: StepProps & { def: SpecialtyDef; entry: SpecialtyDraft; record?: SpecialtyRecord; set: (patch: Partial<SpecialtyDraft>) => void; todo: string[] }) {
  const stages = stagesOf(def, e.kind);
  const past = useMemo(() => new Set(record?.entries.map((x) => x.stage)), [record]);
  const last = useMemo(() => latestValues(record?.entries ?? []), [record]);
  const errors = cleanValues(def, e.kind, e.values).errors;
  const required = requiredKeys(def, e);
  const groups = groupsOf(def, e.kind);
  const now = groups.filter((g) => !g.stages || g.stages.includes(e.stage));
  const other = groups.filter((g) => !now.includes(g));
  const setValue = (key: string, value: FieldValue | undefined) => {
    const values = { ...e.values };
    if (value === undefined) delete values[key];
    else values[key] = value;
    set({ values });
  };
  const filled = (g: GroupDef) => g.fields.filter((f) => f.key in e.values).length;
  const fields = (g: GroupDef) => (
    <div className="spec-fields">
      {g.fields.map((f) => (
        <FieldInput key={f.key} field={f} value={e.values[f.key]} onChange={(v) => setValue(f.key, v)} error={errors[f.key]} required={required.has(f.key)} last={last[f.key]} primaryTeethFirst={def.id === 'paediatric'} />
      ))}
    </div>
  );

  return (
    <div className="spec-entry__body stack">
      {record && <EarlierVisits record={record} />}
      {def.id === 'paediatric' && <ChildFacts visit={visit} findings={draft.toothFindings} />}
      {(e.teeth.length > 0 || def.imageKinds.length > 0) && <SpecialtyImages patientId={visit.patient.id} teeth={e.teeth} kinds={def.imageKinds} />}
      <RadioChips
        label="Stage of the treatment today"
        options={stages}
        value={e.stage}
        onChange={(stage) => set({ stage })}
        renderLabel={(s) => (
          <>
            {past.has(s) && <Icon name="check" size={14} className="chip__tick" />}
            {s}
          </>
        )}
      />

      {now.map((g) => (
        <section key={g.title} className="spec-group" aria-label={g.title}>
          <h4>{g.title}</h4>
          {def.id === 'periodontics' && g.title === 'Diagnosis' && <PerioEvidence visit={visit} chart={draft.perio} findings={draft.toothFindings} />}
          {g.hint && <p className="field__hint">{g.hint}</p>}
          {g.fields.some((f) => f.key === 'units') && !e.values.units && e.teeth.length > 0 && <FillUnits entry={e} visit={visit} draft={draft} onFill={(rows) => setValue('units', rows)} />}
          {fields(g)}
        </section>
      ))}

      {other.length > 0 && (
        <div className="spec-others">
          {other.map((g) => (
            <Disclosure key={g.title} title={filled(g) > 0 ? `${g.title} · ${filled(g)} filled` : g.title} startOpen={filled(g) > 0} forceOpen={g.fields.some((f) => errors[f.key])}>
              {def.id === 'periodontics' && g.title === 'Diagnosis' && <PerioEvidence visit={visit} chart={draft.perio} findings={draft.toothFindings} />}
              {fields(g)}
            </Disclosure>
          ))}
        </div>
      )}

      <Actions def={def} entry={e} draft={draft} dispatch={dispatch} visit={visit} />

      <section className="spec-group" aria-label="Next">
        <h4>Next</h4>
        <div className="spec-fields">
          <SelectField className="spec-field--select" label="See again" hint="Fills in “Next visit” when you sign." placeholder="No review needed" value={e.reviewDays ? String(e.reviewDays) : ''} options={reviewOptions(e.reviewDays)} onChange={(x) => set({ reviewDays: x.target.value ? Number(x.target.value) : null })} />
          <RadioChips label="Treatment is" options={CASE_STATUSES} value={e.status} onChange={(status) => set({ status, statusReason: status === 'Active' ? '' : e.statusReason })} renderLabel={(s) => (s === 'Active' ? 'Continuing' : s)} />
          {e.status !== 'Active' && (
            <TextareaField className="spec-field--wide" label={e.status === 'Stopped' ? 'Why was it stopped?' : 'Remark on the result (optional)'} required={e.status === 'Stopped'} rows={2} maxLength={MAX_REASON} value={e.statusReason} onChange={(x) => set({ statusReason: x.target.value })} />
          )}
          <TextareaField className="spec-field--wide" label="Note" rows={2} maxLength={MAX_NOTE} value={e.note} onChange={(x) => set({ note: x.target.value })} />
        </div>
      </section>

      {todo.length > 0 && (
        <div className="spec-todo">
          <strong>Before you can sign</strong>
          <ul>
            {todo.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function EarlierVisits({ record }: { record: SpecialtyRecord }) {
  return (
    <Disclosure title={`Earlier visits (${record.entries.length})`}>
      <ol className="spec-history">
        {[...record.entries].reverse().map((x) => (
          <li key={x.visitId}>
            <p>
              <strong>{x.stage}</strong> · {x.date ? formatDate(x.date) : ''} · {x.doctor}
            </p>
            <EntryLines lines={x.lines} />
          </li>
        ))}
      </ol>
    </Disclosure>
  );
}

/** Lists the chosen teeth in the bridge table; teeth charted as missing start as the replaced ones. Every row stays editable. */
function FillUnits({ entry, visit, draft, onFill }: { entry: SpecialtyDraft; onFill: (rows: { tooth: number; role: string }[]) => void } & Pick<StepProps, 'visit' | 'draft'>) {
  const gone = useMemo(() => {
    const chart = replay([...visit.chartEvents, ...draftEvents(draft.toothFindings, visit.appointment.date, visit.id)]);
    return new Set([...chart].filter(([, list]) => list.some((a) => ['missing', 'pontic'].includes(a.condition) || (a.condition === 'extraction' && a.status === 'completed'))).map(([t]) => t));
  }, [visit, draft.toothFindings]);
  return (
    <div>
      <Button variant="soft" size="sm" onClick={() => onFill(entry.teeth.map((tooth) => ({ tooth, role: gone.has(tooth) ? 'Pontic' : 'Abutment' })))}>
        List {entry.teeth.join(', ')} below
      </Button>
    </div>
  );
}

/** One click writes the work to the dental chart and the treatment list, where it stays editable. Never automatic. */
function Actions({ def, entry, draft, dispatch, visit }: { def: SpecialtyDef; entry: SpecialtyDraft } & Pick<StepProps, 'draft' | 'dispatch' | 'visit'>) {
  const actions = actionsFor(def, entry);
  if (!actions.length) return null;
  return (
    <section className="spec-group" aria-label="Chart and treatment list">
      <h4>Chart and treatment list</h4>
      <p className="field__hint">Adds this to the visit in one click. You can change it in the Dental chart and Treatment steps.</p>
      <div className="spec-actions">
        {actions.map((a) => {
          const effects = effectsOf(a, entry, visit);
          const pending = pendingEffects(effects, draft);
          const nothing = isEmpty(effects);
          return (
            <div key={a.label + (a.kinds?.join() ?? '')}>
              <Button variant="soft" size="sm" disabled={!pending} icon={<Icon name={!pending && !nothing ? 'check' : 'plus'} size={16} />} onClick={() => pending?.forEach(dispatch)}>
                {a.label}
              </Button>
              <span className="field__hint">{[nothing ? (effects.note ?? 'List the teeth first.') : !pending ? 'Added to this visit.' : describeEffects(effects), !nothing && effects.note].filter(Boolean).join(' ')}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function describeEffects(x: ReturnType<typeof effectsOf>) {
  const parts = [x.chart.length && 'dental chart', x.plan.length && 'treatment list', x.completes.length && 'marks the earlier plan as done'].filter(Boolean) as string[];
  const text = parts.join(', ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
