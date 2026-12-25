import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { ChipMultiSelect, RadioChips, Segmented } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader, Summary } from '../../components/ui/Display';
import { CheckboxField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { formApi, type HealthAnswers, type PatientFormFull } from '../../data/care';
import { formatInstant } from '../../data/clinicClock';
import { formatDate } from '../../data/dates';
import { portalApi } from '../../data/endpoints';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { NotLinked, PatientSwitcher, useLinkedPatient } from '../../pages/patient/PatientPages';
import { problemOf } from '../business/common';
import { announceWaiting } from '../messages/waiting';
import { SignaturePad } from '../plans/SignaturePad';
import { language } from '../../i18n/language';
import { AnswersView, SignedConsent } from './FormViews';
import { emptyAnswers, PATIENT_ALLERGIES, PATIENT_CONDITIONS } from './healthForm';

export function PatientFormsPage() {
  const me = useAsync(() => portalApi.me(), []);
  const { link, choose } = useLinkedPatient(me.data);
  return (
    <>
      <PageHeader
        eyebrow="Before your visit"
        title="Forms"
        subtitle="Fill in what the clinic asked for, at home and in your own time."
        actions={me.data && <PatientSwitcher me={me.data} value={link?.patientId} onChange={choose} />}
      />
      <Async state={me}>{() => (link ? <FormsOf key={link.patientId} patientId={link.patientId} self={link.relationship === 'Self'} patientName={link.fullName} /> : <NotLinked />)}</Async>
    </>
  );
}

type Open = { kind: 'health'; formId?: string } | { kind: 'sign'; id: string } | { kind: 'view'; id: string };

function FormsOf({ patientId, self, patientName }: { patientId: string; self: boolean; patientName: string }) {
  const state = useAsync(() => formApi.portal(patientId), [patientId], { keepPrevious: true });
  const [open, setOpen] = useState<Open | null>(null);
  const done = () => {
    setOpen(null);
    state.reload();
    announceWaiting();
  };
  if (open?.kind === 'health') return <HealthForm patientId={patientId} formId={open.formId} self={self} patientName={patientName} onDone={done} onCancel={() => setOpen(null)} />;
  if (open?.kind === 'sign') return <SignForm id={open.id} self={self} patientName={patientName} onDone={done} onCancel={() => setOpen(null)} />;
  return (
    <Async state={state} loadingLabel="Loading your forms">
      {(d) => (
        <div className="grid-main">
          <div className="stack">
            <Card title="To do" padded={false}>
              {d.toDo.length ? (
                <ul className="list">
                  {d.toDo.map((f) => (
                    <li key={f.id} className="list__item">
                      <div>
                        <div className="list__title">{f.kind === 'Health' ? 'Health questions' : (language() === 'ar' && f.titleArabic) || f.title}</div>
                        <div className="list__meta">Asked on {formatDate(f.askedOn)}</div>
                      </div>
                      <Button size="sm" onClick={() => setOpen(f.kind === 'Health' ? { kind: 'health', formId: f.id } : { kind: 'sign', id: f.id })}>
                        {f.kind === 'Health' ? 'Fill in' : 'Read and sign'}
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact bare icon="check" title="Nothing to fill in" body="Forms the clinic asks for appear here." />
              )}
            </Card>
            <Card title="Sent" padded={false}>
              {d.done.length ? (
                <ul className="list">
                  {d.done.map((f) => (
                    <li key={f.id} className="list__item">
                      <div>
                        <div className="list__title">{f.kind === 'Health' ? 'Health questions' : (language() === 'ar' && f.titleArabic) || f.title}</div>
                        <div className="list__meta">
                          {formatDate(f.sentOn)} · {f.signerName}
                        </div>
                      </div>
                      <span className="row">
                        {f.withdrawnOn ? <Badge tone="warning">Consent taken back</Badge> : f.kind === 'Consent' ? <Badge tone="success">Signed</Badge> : f.read ? <Badge tone="success">Read by the dentist</Badge> : <Badge>Sent</Badge>}
                        <Button variant="secondary" size="sm" onClick={() => setOpen({ kind: 'view', id: f.id })}>
                          View
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact bare icon="file" title="Nothing sent yet" />
              )}
            </Card>
          </div>
          <div className="stack">
            <Card title="Has your health changed?">
              <p className="muted" style={{ marginBottom: 'var(--sp-3)' }}>
                New medicine, a new illness, an allergy or a pregnancy: tell your dentist before the next visit.
              </p>
              <Button variant="secondary" onClick={() => setOpen({ kind: 'health' })}>
                Update my health answers
              </Button>
            </Card>
            <Alert tone="info" icon="shield" title="Who reads this">
              Health answers go to your dentist only, not to the front desk. Your dentist checks them with you before they become part of your record.
            </Alert>
          </div>
          {open?.kind === 'view' && <ViewForm id={open.id} onClose={() => setOpen(null)} onChanged={done} />}
        </div>
      )}
    </Async>
  );
}

const YES_NO = ['Yes', 'No', 'NotSure'] as const;
const yesNo = (o: string) => (o === 'Yes' ? 'Yes' : o === 'No' ? 'No' : o === 'NotSure' ? 'Not sure' : 'Does not apply');

/** Adds free-text entries (a medicine, another illness) one at a time. */
/** Adds without repeating (case ignored). */
const plus = (list: string[], t: string | undefined) => (t?.trim() && !list.some((v) => v.toLowerCase() === t.trim().toLowerCase()) ? [...list, t.trim()] : list);

/**
 * Somebody who types a medicine and goes on without pressing Add must not lose it: the typed text is reported to the form,
 * which sends it with the rest. It is not added on leaving the box, because the list growing then moves what the person
 * is about to click.
 */
function AddList({ label, hint, value, onChange, onTyped, error }: { label: string; hint?: string; value: string[]; onChange: (v: string[]) => void; onTyped: (t: string) => void; error?: string }) {
  const [text, setRawText] = useState('');
  const setText = (t: string) => {
    setRawText(t);
    onTyped(t);
  };
  const add = () => {
    onChange(plus(value, text));
    setText('');
  };
  return (
    <div className="stack stack--sm">
      <div className="row row--end">
        <TextField
          className="field--grow"
          label={label}
          hint={hint}
          error={error}
          dir="auto"
          maxLength={80}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            add();
          }}
        />
        <Button variant="secondary" disabled={!text.trim()} onClick={add}>
          Add
        </Button>
      </div>
      {value.length > 0 && (
        <ul className="chip-list">
          {value.map((v) => (
            <li key={v}>
              <Button size="sm" variant="secondary" iconAfter={<Icon name="close" size={14} />} aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}>
                {v}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HealthForm({ patientId, formId, self, patientName, onDone, onCancel }: { patientId: string; formId?: string; self: boolean; patientName: string; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [a, setA] = useState<HealthAnswers>(emptyAnswers);
  const [signer, setSigner] = useState(self ? patientName : '');
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState<{ allergy?: string; condition?: string; medicine?: string }>({});
  const set = (patch: Partial<HealthAnswers>) => setA((x) => ({ ...x, ...patch }));
  const listed = Object.keys(PATIENT_CONDITIONS);
  const fields = ['allergyStatus', 'allergies', 'bloodThinners', 'pregnant', 'smoking', 'notes', 'signerName', 'confirmed'];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const answers = {
        ...a,
        allergies: a.allergyStatus === 'Known' ? plus(a.allergies, typed.allergy) : a.allergies,
        conditions: plus(a.conditions, typed.condition),
        medicines: plus(a.medicines, typed.medicine),
      };
      await formApi.sendHealth({ formId, patientId, answers, signerName: signer.trim(), confirmed });
      toast('Thank you. Your dentist reads this before your visit.');
      onDone();
    } catch (err) {
      const found = err instanceof ApiError && err.body?.errors ? Object.fromEntries(fields.map((f) => [f, err.field(f)])) : { form: errorMessage(err) };
      setErrors(found);
      setBusy(false);
    }
  }
  return (
    <Card title={self ? 'Your health' : `Health of ${patientName}`} subtitle="Answer as well as you can. If you do not know, say so: your dentist will ask.">
      <form className="stack" onSubmit={submit} noValidate>
        <RadioChips
          label="Any allergies? (medicine, latex, food…)"
          options={['Known', 'None', 'Unknown'] as const}
          value={a.allergyStatus}
          error={errors.allergyStatus}
          onChange={(v) => set({ allergyStatus: v })}
          renderLabel={(o) => (o === 'Known' ? 'Yes' : o === 'None' ? 'No' : 'Not sure')}
        />
        {a.allergyStatus === 'Known' && (
          <>
            <ChipMultiSelect label="Allergic to" options={PATIENT_ALLERGIES} value={a.allergies.filter((x) => PATIENT_ALLERGIES.includes(x))} onChange={(v) => set({ allergies: [...v, ...a.allergies.filter((x) => !PATIENT_ALLERGIES.includes(x))] })} />
            <AddList label="Another allergy" value={a.allergies.filter((x) => !PATIENT_ALLERGIES.includes(x))} error={errors.allergies} onTyped={(t) => setTyped((x) => ({ ...x, allergy: t }))} onChange={(v) => set({ allergies: [...a.allergies.filter((x) => PATIENT_ALLERGIES.includes(x)), ...v] })} />
          </>
        )}
        <ChipMultiSelect label="Do any of these apply?" hint="Choose all that apply, or none." options={listed} value={a.conditions.filter((x) => listed.includes(x))} onChange={(v) => set({ conditions: [...v, ...a.conditions.filter((x) => !listed.includes(x))] })} />
        <AddList label="Another illness or operation" value={a.conditions.filter((x) => !listed.includes(x))} onTyped={(t) => setTyped((x) => ({ ...x, condition: t }))} onChange={(v) => set({ conditions: [...a.conditions.filter((x) => listed.includes(x)), ...v] })} />
        <AddList label="Medicines taken now" hint="Write one, then Add. Include tablets without prescription." value={a.medicines} onTyped={(t) => setTyped((x) => ({ ...x, medicine: t }))} onChange={(v) => set({ medicines: v })} />
        <RadioChips label="Medicine that thins the blood?" options={YES_NO} value={a.bloodThinners} error={errors.bloodThinners} onChange={(v) => set({ bloodThinners: v })} renderLabel={yesNo} />
        <RadioChips label="Pregnant?" options={[...YES_NO, 'NotApplicable'] as const} value={a.pregnant} error={errors.pregnant} onChange={(v) => set({ pregnant: v })} renderLabel={yesNo} />
        <RadioChips
          label="Smoking"
          options={['Never', 'Former', 'Current'] as const}
          value={a.smoking}
          error={errors.smoking}
          onChange={(v) => set({ smoking: v })}
          renderLabel={(o) => (o === 'Never' ? 'Never' : o === 'Former' ? 'Stopped' : 'Smokes now')}
        />
        <TextareaField label="Anything else the dentist should know? (optional)" dir="auto" rows={3} maxLength={1000} value={a.notes ?? ''} error={errors.notes} onChange={(e) => set({ notes: e.target.value })} />
        <TextField label="Your full name" dir="auto" maxLength={120} value={signer} error={errors.signerName} hint={self ? undefined : 'The name of the person filling in this form.'} onChange={(e) => setSigner(e.target.value)} required />
        <CheckboxField checked={confirmed} onChange={setConfirmed} label="The answers are correct as far as I know." />
        {errors.confirmed && <span className="field__error">{errors.confirmed}</span>}
        {errors.form && <Alert tone="error">{errors.form}</Alert>}
        <div className="row">
          <Button type="submit" loading={busy}>
            Send to my dentist
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function SignForm({ id, self, patientName, onDone, onCancel }: { id: string; self: boolean; patientName: string; onDone: () => void; onCancel: () => void }) {
  const state = useAsync(() => formApi.portalForm(id), [id]);
  return <Async state={state}>{(f) => <SignConsent form={f} self={self} patientName={patientName} onDone={onDone} onCancel={onCancel} />}</Async>;
}

function SignConsent({ form, self, patientName, onDone, onCancel }: { form: PatientFormFull; self: boolean; patientName: string; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const c = form.consent!;
  const [lang, setLang] = useState<'en' | 'ar'>(language() === 'ar' && c.bodyArabic ? 'ar' : 'en');
  const [signer, setSigner] = useState(self ? patientName : '');
  const [agreed, setAgreed] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!agreed) return setError('Tick the box to say that you read and agree.');
    if (!signature) return setError('Sign in the box.');
    setBusy(true);
    setError(undefined);
    try {
      await formApi.sign(form.id, { signerName: signer.trim(), signature, language: lang, agreed });
      toast('Signed. A copy stays under Sent.');
      onDone();
    } catch (err) {
      setError(problemOf(err, 'signerName', 'agreed', 'signature'));
      setBusy(false);
    }
  }
  return (
    <Card
      title={<span dir="auto">{lang === 'ar' ? c.titleArabic : c.title}</span>}
      subtitle={self ? undefined : `Form for ${patientName}`}
      actions={
        c.bodyArabic && (
          <Segmented
            label="Language of the form"
            value={lang}
            onChange={setLang}
            options={[
              { value: 'en', label: 'English' },
              { value: 'ar', label: 'العربية' },
            ]}
          />
        )
      }
    >
      <form className="stack" onSubmit={submit} noValidate>
        {c.sample && <Alert tone="warning">Sample text for demonstration. It has not been approved by a lawyer or a dentist.</Alert>}
        <div className="consent-text" lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} tabIndex={0} role="region" aria-label="Text of the form">
          {lang === 'ar' ? c.bodyArabic : c.body}
        </div>
        <p className="field__hint">Something unclear? Do not sign. Ask at the clinic or send your dentist a message.</p>
        <CheckboxField checked={agreed} onChange={setAgreed} label="I have read this text, I understand it and I agree." />
        <TextField label="Your full name" dir="auto" maxLength={120} value={signer} onChange={(e) => setSigner(e.target.value)} required />
        <SignaturePad label="Your signature" onChange={setSignature} />
        {error && <Alert tone="error">{error}</Alert>}
        <div className="row">
          <Button type="submit" loading={busy}>
            Sign
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Not now
          </Button>
        </div>
      </form>
    </Card>
  );
}

function ViewForm({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const state = useAsync(() => formApi.portalForm(id), [id]);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const f = state.data;
  const canWithdraw = f?.kind === 'Consent' && !f.withdrawnAt;
  async function withdraw() {
    setBusy(true);
    try {
      await formApi.withdraw(id);
      toast('Your consent was taken back. The clinic can see it.');
      onChanged();
    } catch (err) {
      toast(errorMessage(err), 'error');
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={f?.kind === 'Health' ? 'Health questions' : (f?.consent?.title ?? 'Form')}
      footer={
        <>
          {canWithdraw && !asking && (
            <Button variant="danger" onClick={() => setAsking(true)}>
              Take back my consent
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <Async state={state}>
        {(form) => (
          <div className="stack">
            {asking && (
              <Alert tone="warning" title="Take back your consent?">
                It counts from now on; what was already done stays as it is. The signed form is kept with a note that you took it back. Talk to your dentist if a treatment is planned.
                <div className="row" style={{ marginTop: 'var(--sp-2)' }}>
                  <Button size="sm" variant="danger" loading={busy} onClick={() => void withdraw()}>
                    Yes, take it back
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setAsking(false)}>
                    No, keep it
                  </Button>
                </div>
              </Alert>
            )}
            <Summary
              items={[
                { label: 'Signed by', value: <span dir="auto">{form.signerName}</span> },
                { label: 'Sent', value: form.sentAt ? formatInstant(form.sentAt) : '—' },
                ...(form.withdrawnAt ? [{ label: 'Taken back', value: formatInstant(form.withdrawnAt) }] : []),
              ]}
            />
            {form.answers ? <AnswersView answers={form.answers} /> : <SignedConsent form={form} />}
            {form.kind === 'Health' && (
              <p className="field__hint">
                Something wrong or changed? Send <Link to="/patient/forms">new health answers</Link>. Sent answers cannot be edited.
              </p>
            )}
          </div>
        )}
      </Async>
    </Dialog>
  );
}
