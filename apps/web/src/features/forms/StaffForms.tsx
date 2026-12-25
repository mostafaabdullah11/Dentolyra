import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader, Summary, type Tone } from '../../components/ui/Display';
import { CheckboxField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { formApi, type ConsentForm, type FormState, type FormStatus } from '../../data/care';
import { loadCatalog } from '../../data/catalog';
import { formatInstant } from '../../data/clinicClock';
import { formatDate } from '../../data/dates';
import type { MedicalHistory } from '../../data/model';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { problemOf } from '../business/common';
import { HistoryEditor } from '../visit/HistoryEditor';
import { AnswersView, SignedConsent } from './FormViews';
import { contradictsAllergies, differences, suggestHistory } from './healthForm';
import '../../styles/messages.css';

const STATE: Record<FormState, { label: string; tone: Tone }> = {
  Waiting: { label: 'Waiting for the patient', tone: 'neutral' },
  'To review': { label: 'To review', tone: 'warning' },
  Reviewed: { label: 'Reviewed', tone: 'success' },
  Signed: { label: 'Signed', tone: 'success' },
  Withdrawn: { label: 'Consent taken back', tone: 'danger' },
};

/**
 * Online forms of one patient. Reception asks for forms and sees whether they arrived; a doctor also reads the health
 * answers and takes them into the medical history (`history` given).
 */
export function PatientFormsCard({ patientId, history, onHistory }: { patientId: string; history?: MedicalHistory; onHistory?: () => void }) {
  const toast = useToast();
  const state = useAsync(() => formApi.ofPatient(patientId), [patientId], { keepPrevious: true });
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState<FormStatus | null>(null);
  const doctor = !!history;
  async function cancel(f: FormStatus) {
    try {
      await formApi.cancel(patientId, f.id);
      toast('Request withdrawn');
      state.reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
      state.reload();
    }
  }
  return (
    <Card
      title="Online forms"
      subtitle={doctor ? 'Health questions and consent the patient fills in before the visit.' : 'You see whether a form arrived. Health answers are for the dentist only.'}
      actions={
        <Button size="sm" variant="secondary" icon={<Icon name="plus" size={16} />} onClick={() => setAsking(true)}>
          Ask for forms
        </Button>
      }
    >
      <Async state={state} rows={1}>
        {(d) => (
          <div className="stack stack--sm">
            {!d.hasPortal && <Alert tone="warning">This patient has no portal access yet. Link their email first; until then they cannot see the forms.</Alert>}
            {d.hasPortal && !d.emailsOn && <p className="field__hint">This patient has not switched on emails about new forms and messages. Tell them yourself that something is waiting in the portal.</p>}
            {d.forms.length ? (
              <ul className="list list--boxed">
                {d.forms.map((f) => (
                  <li key={f.id} className="list__item">
                    <div>
                      <div className="list__title" dir="auto">
                        {f.kind === 'Health' ? 'Health questions' : f.title}
                      </div>
                      <div className="list__meta">
                        {f.sentOn ? `Sent ${formatDate(f.sentOn)} by ${f.signerName}` : `Asked ${formatDate(f.askedOn)}${f.askedBy ? ` by ${f.askedBy}` : ''}`}
                      </div>
                      <Badge tone={STATE[f.state].tone}>{STATE[f.state].label}</Badge>
                    </div>
                    {f.sentOn && (f.kind === 'Consent' || doctor) && (
                      <Button size="sm" variant={f.state === 'To review' ? 'primary' : 'secondary'} onClick={() => setOpen(f)} aria-label={`Open ${f.title ?? 'health questions'}`}>
                        {f.state === 'To review' ? 'Review' : 'Open'}
                      </Button>
                    )}
                    {!f.sentOn && (
                      <Button size="sm" variant="link" onClick={() => void cancel(f)}>
                        Withdraw request
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No forms yet.</p>
            )}
          </div>
        )}
      </Async>
      {asking && <AskFormsDialog patientId={patientId} onClose={() => setAsking(false)} onDone={state.reload} />}
      {open && (
        <FormDialog
          patientId={patientId}
          id={open.id}
          history={history}
          onClose={() => setOpen(null)}
          onDone={(changedHistory) => {
            setOpen(null);
            state.reload();
            if (changedHistory) onHistory?.();
          }}
        />
      )}
    </Card>
  );
}

function AskFormsDialog({ patientId, onClose, onDone }: { patientId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const library = useAsync(() => formApi.library(), []);
  const [health, setHealth] = useState(true);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const active = (library.data ?? []).filter((f) => f.active);
  // First-visit forms are ticked to start with.
  const ids = chosen ?? active.filter((f) => f.firstVisit).map((f) => f.id);
  async function submit() {
    setBusy(true);
    try {
      const { asked } = await formApi.ask(patientId, { firstVisit: false, health, consentFormIds: ids });
      toast(asked ? `${asked} form${asked === 1 ? '' : 's'} sent to the patient’s portal` : 'The patient already has these forms');
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'consentFormIds'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Ask for forms"
      description="They appear in the patient’s portal. Patients who switched on emails are told only that something is waiting."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} disabled={!health && !ids.length} onClick={() => void submit()}>
            Send
          </Button>
        </>
      }
    >
      <Async state={library} rows={2}>
        {() => (
          <div className="stack stack--sm">
            <CheckboxField label="Health questions" checked={health} onChange={setHealth} />
            {active.map((f) => (
              <CheckboxField
                key={f.id}
                checked={ids.includes(f.id)}
                onChange={(on) => setChosen(on ? [...ids, f.id] : ids.filter((x) => x !== f.id))}
                label={
                  <span dir="auto">
                    {f.title}
                    {f.sample && <span className="muted"> · sample text</span>}
                  </span>
                }
              />
            ))}
            {error && <Alert tone="error">{error}</Alert>}
          </div>
        )}
      </Async>
    </Dialog>
  );
}

function FormDialog({ patientId, id, history, onClose, onDone }: { patientId: string; id: string; history?: MedicalHistory; onClose: () => void; onDone: (changedHistory: boolean) => void }) {
  const toast = useToast();
  const state = useAsync(() => formApi.open(patientId, id), [patientId, id]);
  const catalog = useAsync(loadCatalog, []);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const f = state.data;
  const toReview = !!history && f?.kind === 'Health' && !f.reviewedAt;
  const news = history && f?.answers ? differences(history, f.answers) : [];
  const conflict = !!(history && f?.answers && contradictsAllergies(history, f.answers));
  async function noChange() {
    if (!f) return;
    setBusy(true);
    try {
      await formApi.reviewed(id, f.version);
      toast('Marked as reviewed');
      onDone(false);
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
      title={f?.kind === 'Consent' ? (f.consent?.title ?? 'Consent form') : 'Health answers'}
      description={f?.kind === 'Health' ? 'Written by the patient. Check them with the patient before they go into the record.' : undefined}
      footer={
        toReview && !editing ? (
          <>
            <Button variant="secondary" loading={busy} onClick={() => void noChange()}>
              No change needed
            </Button>
            <Button onClick={() => setEditing(true)}>Use in the medical history</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      <Async state={state}>
        {(form) => (
          <div className="stack">
            {form.unchanged === false && (
              <Alert tone="error" title="This form was changed after it was sent">
                The stored form no longer matches its seal. Do not rely on it, and tell the clinical lead.
              </Alert>
            )}
            <Summary
              items={[
                { label: 'Sent by', value: <span dir="auto">{`${form.signerName}${form.signerRelationship && form.signerRelationship !== 'Self' ? ` (${form.signerRelationship.toLowerCase()})` : ''}`}</span> },
                { label: 'Sent', value: form.sentAt ? formatInstant(form.sentAt) : '—' },
                ...(form.withdrawnAt ? [{ label: 'Consent taken back', value: formatInstant(form.withdrawnAt) }] : []),
                ...(form.reviewedAt ? [{ label: 'Reviewed', value: `${formatInstant(form.reviewedAt)} · ${form.reviewedBy ?? ''} · ${form.outcome ?? ''}` }] : []),
              ]}
            />
            {form.answers ? <AnswersView answers={form.answers} /> : <SignedConsent form={form} />}
            {toReview && !editing && (
              <>
                {conflict && (
                  <Alert tone="warning" title="Different from the record">
                    The patient says “no allergies”, but the record has {history!.allergies.join(', ')}. Ask before changing anything.
                  </Alert>
                )}
                {news.length > 0 ? <Alert tone="info" title="Not in the record yet">{news.join(', ')}</Alert> : <Alert tone="success">Nothing new compared with the record.</Alert>}
              </>
            )}
            {editing && catalog.status === 'error' && <Alert tone="error">The clinical lists could not be loaded. Close this window and try again.</Alert>}
            {editing && history && form.answers && catalog.data && (
              <HistoryEditor
                patientId={patientId}
                history={suggestHistory(history, form.answers)}
                catalog={catalog.data}
                fromFormId={form.id}
                onCancel={() => setEditing(false)}
                onSaved={() => onDone(true)}
              />
            )}
          </div>
        )}
      </Async>
    </Dialog>
  );
}

/* ---------------- Consent form library (clinical lead) ---------------- */

export function ConsentLibraryPage() {
  const toast = useToast();
  const state = useAsync(() => formApi.library(), [], { keepPrevious: true });
  const [edit, setEdit] = useState<ConsentForm | 'new' | null>(null);
  async function change(f: ConsentForm, active: boolean, firstVisit: boolean) {
    try {
      await formApi.settings(f.id, active, firstVisit);
      state.reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  return (
    <>
      <PageHeader
        eyebrow="Clinical content"
        title="Consent forms"
        subtitle="The texts patients read and sign online. A changed text becomes a new version; signed forms keep the wording that was signed."
        actions={
          <Button icon={<Icon name="plus" size={18} />} onClick={() => setEdit('new')}>
            New form
          </Button>
        }
      />
      <Alert tone="warning" title="Needs legal and clinical approval">
        Forms marked “sample” show how it works. Before real use, a lawyer and the responsible dentist must approve every text, in both languages. Consent for a treatment plan is signed in the clinic, after the talk with the dentist.
      </Alert>
      <Card padded={false}>
        <Async state={state} loadingLabel="Loading forms">
          {(rows) => (
            <DataTable<ConsentForm>
              caption="Consent forms"
              rows={rows}
              rowKey={(f) => f.id}
              empty={<EmptyState compact bare icon="file" title="No forms yet" />}
              columns={[
                { key: 't', header: 'Form', kind: 'primary', render: (f) => <span dir="auto">{f.title}</span> },
                { key: 'v', header: 'Version', render: (f) => `${f.version} · ${formatDate(f.publishedOn)}` },
                { key: 'l', header: 'Languages', render: (f) => (f.bodyArabic ? 'English and Arabic' : 'English') },
                { key: 's', header: 'Signed', render: (f) => f.signed },
                {
                  key: 'x',
                  header: 'State',
                  render: (f) => (
                    <span className="row">
                      {f.active ? <Badge tone="success">In use</Badge> : <Badge>Not used</Badge>}
                      {f.sample && <Badge tone="warning">Sample</Badge>}
                      {f.active && f.firstVisit && <Badge tone="info">First visit</Badge>}
                    </span>
                  ),
                },
                {
                  key: 'a',
                  header: 'Actions',
                  kind: 'actions',
                  render: (f) => (
                    <span className="actions">
                      {f.active && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEdit(f)} aria-label={`New version of ${f.title}`}>
                            New version
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => void change(f, true, !f.firstVisit)}>
                            {f.firstVisit ? 'Not for first visits' : 'For first visits'}
                          </Button>
                        </>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => void change(f, !f.active, f.firstVisit)} aria-label={f.active ? `Stop using ${f.title}` : `Use ${f.title} again`}>
                        {f.active ? 'Stop using' : 'Use again'}
                      </Button>
                    </span>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {edit && <PublishDialog form={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={state.reload} />}
    </>
  );
}

function PublishDialog({ form, onClose, onDone }: { form?: ConsentForm; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState(form?.title ?? '');
  const [body, setBody] = useState(form?.body ?? '');
  const [titleArabic, setTitleArabic] = useState(form?.titleArabic ?? '');
  const [bodyArabic, setBodyArabic] = useState(form?.bodyArabic ?? '');
  const [firstVisit, setFirstVisit] = useState(form?.firstVisit ?? false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const { version } = await formApi.publish({ formKey: form?.formKey, title: title.trim(), body: body.trim(), titleArabic: titleArabic.trim() || undefined, bodyArabic: bodyArabic.trim() || undefined, firstVisit });
      toast(`Version ${version} is in use`);
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'title', 'body', 'titleArabic', 'bodyArabic'));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={form ? `New version of ${form.title}` : 'New consent form'}
      description={form ? 'Patients who have not signed yet get the new text. Signed forms stay as they are.' : 'Publish only a text that was approved for your clinic.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="consent-form" loading={busy}>
            Publish
          </Button>
        </>
      }
    >
      <form id="consent-form" className="stack" onSubmit={submit} noValidate>
        <TextField label="Title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} required />
        <TextareaField label="Text" rows={8} maxLength={8000} value={body} onChange={(e) => setBody(e.target.value)} required />
        <TextField label="Title in Arabic (optional)" dir="rtl" lang="ar" maxLength={120} value={titleArabic} onChange={(e) => setTitleArabic(e.target.value)} />
        <TextareaField label="Text in Arabic (optional)" dir="rtl" lang="ar" rows={8} maxLength={8000} value={bodyArabic} onChange={(e) => setBodyArabic(e.target.value)} />
        <CheckboxField label="Suggest it for every first visit" checked={firstVisit} onChange={setFirstVisit} />
        {error && <Alert tone="error">{error}</Alert>}
      </form>
    </Dialog>
  );
}
