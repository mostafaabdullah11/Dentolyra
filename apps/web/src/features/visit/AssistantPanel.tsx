import { useEffect, useRef, useState } from 'react';
import { assistantApi, type AssistantEdit, type AssistantNote, type SpeechLine } from '../../data/endpoints';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Alert, Badge } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { EmptyState, LoadingState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { TranscriptReview } from '../voice/TranscriptReview';
import { VoiceRecorder } from '../voice/VoiceRecorder';
import { locale } from '../../i18n/language';

const MAX_CONVERSATION = 4000;
const INPUTS = ['Medical history and allergy status', 'Reason for visit and complaints you selected', 'Findings, tooth chart and your notes', 'Previous signed visits'];

/**
 * AI clinical assistant (local open-weights model running on the clinic server).
 * Generate → edit → Approve & save. Nothing is added to the record without the doctor's approval.
 */
export function AssistantPanel({ visitId, open, onClose, readOnly }: { visitId: string; open: boolean; onClose: () => void; readOnly: boolean }) {
  const toast = useToast();
  const [reload, setReload] = useState(0);
  const state = useAsync(() => assistantApi.status(visitId), [visitId, reload], { keepPrevious: true });
  const [busy, setBusy] = useState<'generate' | 'approve' | 'discard' | null>(null);
  const [error, setError] = useState<string>();
  const [edit, setEdit] = useState<AssistantEdit>();
  const [newItem, setNewItem] = useState({ missing: '', question: '', reported: '' });
  // The conversation lives only in this browser tab: it is sent with Generate and never stored by the server.
  const [transcript, setTranscript] = useState('');
  /** The conversation the open draft was made from; kept in this tab for comparison only. */
  const [source, setSource] = useState('');
  const [restored, setRestored] = useState<string[]>([]);
  const [voice, setVoice] = useState(false);
  /** Recognised speech waiting for the doctor's corrections; becomes the conversation only when they say so. */
  const [heard, setHeard] = useState<SpeechLine[]>();
  const abort = useRef<AbortController | null>(null);

  const notes = state.data?.notes ?? [];
  const pending = notes.find((n) => n.status === 'Generated');
  const approved = notes.find((n) => n.status === 'Approved');

  useEffect(() => {
    setRestored([]);
    setEdit(
      pending
        ? { summary: pending.summary, subjective: pending.subjective, objective: pending.objective, assessment: pending.assessment, plan: pending.plan, missingInformation: pending.missingInformation, suggestedQuestions: pending.suggestedQuestions, patientReported: pending.patientReported ?? [] }
        : undefined,
    );
  }, [pending?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(kind: 'generate' | 'approve' | 'discard', fn: () => Promise<unknown>, success: string) {
    setBusy(kind);
    setError(undefined);
    try {
      await fn();
      toast(success);
      setReload((r) => r + 1);
      if (kind === 'generate') setSource(transcript.trim());
      else {
        setTranscript('');
        setSource('');
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') toast('Generation cancelled — nothing was saved');
      else setError(err instanceof ApiError ? err.message : errorMessage(err));
    } finally {
      setBusy(null);
      abort.current = null;
    }
  }

  function generate(success: string) {
    abort.current = new AbortController();
    const signal = abort.current.signal;
    void run('generate', () => assistantApi.generate(visitId, transcript, signal), success);
  }
  const cancel = busy === 'generate' && (
    <Button variant="secondary" onClick={() => abort.current?.abort()}>
      Cancel
    </Button>
  );

  const set = (patch: Partial<AssistantEdit>) => setEdit((e) => (e ? { ...e, ...patch } : e));

  return (
    <Dialog
      open={open}
      wide
      onClose={onClose}
      title="AI clinical assistant"
      description="A local language model drafts a SOAP note from what is documented and, optionally, the conversation. You review, edit and approve."
      footer={
        pending && edit && !readOnly ? (
          <>
            <Button variant="secondary" loading={busy === 'discard'} onClick={() => void run('discard', () => assistantApi.discard(visitId, pending.id), 'Suggestion discarded')}>
              Discard
            </Button>
            {cancel}
            <Button variant="secondary" loading={busy === 'generate'} loadingLabel="Generating…" onClick={() => generate('New suggestion generated')}>
              Regenerate
            </Button>
            <Button icon={<Icon name="check" size={18} />} loading={busy === 'approve'} disabled={!edit.summary.trim()} onClick={() => void run('approve', () => assistantApi.approve(visitId, pending.id, edit), 'AI-assisted note approved and saved')}>
              Approve & save
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      {state.status === 'loading' && <LoadingState label="Checking the assistant" rows={2} />}
      {state.data && (
        <>
          <div className="row">
            <Badge tone="info" dot={false}>
              AI draft · needs your approval
            </Badge>
            <span className="field__hint">
              {!state.data.available ? 'Not available' : state.data.external ? `${state.data.model} · outside service: the text of this visit, without names, is sent there` : `${state.data.model} · runs on this clinic server, no data leaves it`}
            </span>
          </div>

          {!state.data.available ? (
            <EmptyState
              compact
              icon="alert"
              title="AI assistant not available"
              body={`${state.data.unavailable ?? 'The local AI model is not installed on this server.'} Nothing can be generated. Documentation works normally without it. (Setup: README → AI clinical assistant.)`}
            />
          ) : readOnly && !approved ? (
            <EmptyState compact bare icon="file" title="No approved AI-assisted note" body="This visit is signed." />
          ) : pending && edit && !readOnly ? (
            <>
              {pending.safetyWarnings.map((w) => (
                <Alert key={w} tone="warning" title="Check this suggestion">
                  {w}
                </Alert>
              ))}
              {pending.fromConversation && (
                <p className="field__hint">
                  Every statement was checked against the conversation and your record. Objective, Assessment and Plan are copied from your record, not written by the model.
                </p>
              )}
              <TextareaField label="Patient summary" maxLength={800} value={edit.summary} onChange={(e) => set({ summary: e.target.value })} />
              <div className="form-grid">
                <TextareaField label="Subjective (patient-reported)" maxLength={800} value={edit.subjective} onChange={(e) => set({ subjective: e.target.value })} />
                <TextareaField label="Objective (findings)" maxLength={800} value={edit.objective} onChange={(e) => set({ objective: e.target.value })} />
                <TextareaField label="Assessment (your selection)" maxLength={600} value={edit.assessment} onChange={(e) => set({ assessment: e.target.value })} />
                <TextareaField label="Plan (your entries)" maxLength={600} value={edit.plan} onChange={(e) => set({ plan: e.target.value })} />
              </div>
              {pending.fromConversation && (
                <div className="grid-2">
                  {source ? (
                    <Conversation text={source} />
                  ) : (
                    <TextareaField
                      label="Conversation (not saved)"
                      hint="The conversation is never stored, so it is gone after a reload. Paste it again to compare or regenerate."
                      rows={6}
                      maxLength={4000}
                      dir="auto"
                      value={transcript}
                      disabled={busy === 'generate'}
                      onChange={(e) => setTranscript(e.target.value)}
                    />
                  )}
                  <div className="stack stack--sm">
                    <EditableList
                      title="Patient-reported (from the conversation)"
                      tone="info"
                      items={edit.patientReported}
                      onEdit={(i, v) => set({ patientReported: edit.patientReported.map((x, j) => (j === i ? v : x)) })}
                      onRemove={(i) => set({ patientReported: edit.patientReported.filter((_, j) => j !== i) })}
                      newValue={newItem.reported}
                      onNewValue={(v) => setNewItem({ ...newItem, reported: v })}
                      onAdd={() => {
                        set({ patientReported: [...edit.patientReported, newItem.reported.trim()] });
                        setNewItem({ ...newItem, reported: '' });
                      }}
                    />
                    <LeftOut
                      items={pending.leftOut.filter((x) => !restored.includes(x))}
                      onRestore={(x) => {
                        setRestored([...restored, x]);
                        set({ patientReported: [...edit.patientReported, x] });
                      }}
                    />
                  </div>
                </div>
              )}
              <div className="grid-2">
                <EditableList
                  title="Missing information"
                  tone="warning"
                  items={edit.missingInformation}
                  onRemove={(i) => set({ missingInformation: edit.missingInformation.filter((_, j) => j !== i) })}
                  newValue={newItem.missing}
                  onNewValue={(v) => setNewItem({ ...newItem, missing: v })}
                  onAdd={() => {
                    set({ missingInformation: [...edit.missingInformation, newItem.missing.trim()] });
                    setNewItem({ ...newItem, missing: '' });
                  }}
                />
                <EditableList
                  title="Suggested examination questions"
                  tone="info"
                  items={edit.suggestedQuestions}
                  onRemove={(i) => set({ suggestedQuestions: edit.suggestedQuestions.filter((_, j) => j !== i) })}
                  newValue={newItem.question}
                  onNewValue={(v) => setNewItem({ ...newItem, question: v })}
                  onAdd={() => {
                    set({ suggestedQuestions: [...edit.suggestedQuestions, newItem.question.trim()] });
                    setNewItem({ ...newItem, question: '' });
                  }}
                />
              </div>
              <p className="field__hint">
                Generated {new Date(pending.generatedAt).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })} in {(pending.generationMs / 1000).toFixed(0)} s. The model only reorganises
                what is documented (missing information = fields not yet documented in this visit); it does not diagnose or prescribe. {pending.fromConversation ? 'The conversation is not stored.' : 'Its original answer is kept for audit.'}
              </p>
            </>
          ) : (
            <>
              {approved && <ApprovedNote note={approved} />}
              {!readOnly && (
                <section className="subcard stack stack--sm">
                  <h3>{approved ? 'Generate a new suggestion' : 'What the assistant reads'}</h3>
                  <ul className="checklist">
                    {INPUTS.map((i) => (
                      <li key={i}>
                        <Icon name="check" size={16} /> {i}
                      </li>
                    ))}
                  </ul>
                  {voice && !heard && <VoiceRecorder visitId={visitId} purpose="conversation" onLines={setHeard} />}
                  {heard && (
                    <TranscriptReview
                      lines={heard}
                      onDiscard={() => setHeard(undefined)}
                      onUse={(text) => {
                        const all = [transcript.trim(), text].filter(Boolean).join('\n');
                        if (all.length > MAX_CONVERSATION) {
                          setError(`The conversation would be ${all.length} characters; the assistant reads at most ${MAX_CONVERSATION}. Remove the lines that do not matter.`);
                          return;
                        }
                        setError(undefined);
                        setTranscript(all);
                        setHeard(undefined);
                        setVoice(false);
                      }}
                    />
                  )}
                  {!voice && !heard && (
                    <div>
                      <Button variant="secondary" size="sm" icon={<Icon name="mic" size={16} />} disabled={busy === 'generate'} onClick={() => setVoice(true)}>
                        Record the conversation
                      </Button>
                    </div>
                  )}
                  <TextareaField
                    label="Conversation (optional)"
                    hint="Paste or type what the patient said (English or Arabic). Start your own lines with “Doctor:”. Used for this draft only — never saved."
                    rows={4}
                    maxLength={4000}
                    dir="auto"
                    value={transcript}
                    disabled={busy === 'generate'}
                    onChange={(e) => setTranscript(e.target.value)}
                  />
                  <p className="field__hint">Names, phone numbers, emails and dates of birth are removed before anything reaches the model.</p>
                  <div className="row">
                    <Button icon={<Icon name="activity" size={18} />} disabled={!!heard} loading={busy === 'generate'} loadingLabel="Generating on this server…" onClick={() => generate('Suggestion ready — review and approve')}>
                      Generate
                    </Button>
                    {cancel}
                  </div>
                  {busy === 'generate' && <p className="field__hint" role="status">{state.data.external ? 'Waiting for the AI service…' : 'Running the local model (usually 15–60 seconds on this computer)…'}</p>}
                </section>
              )}
            </>
          )}
          {error && <Alert tone="error">{error}</Alert>}
        </>
      )}
    </Dialog>
  );
}

function EditableList({
  title,
  tone,
  items,
  onEdit,
  onRemove,
  newValue,
  onNewValue,
  onAdd,
}: {
  title: string;
  tone: 'warning' | 'info';
  items: string[];
  /** When given, each item is a text box the doctor can correct in place. */
  onEdit?: (i: number, v: string) => void;
  onRemove: (i: number) => void;
  newValue: string;
  onNewValue: (v: string) => void;
  onAdd: () => void;
}) {
  return (
    <section className={`subcard ai-list ai-list--${tone}`} aria-label={title}>
      <h3>{title}</h3>
      {items.length ? (
        <ul className="list list--boxed">
          {items.map((item, i) => (
            <li key={onEdit ? i : `${i}-${item}`} className="list__item">
              {onEdit ? (
                <textarea className="input ai-list__edit" aria-label={`Item ${i + 1}`} rows={2} maxLength={200} value={item} onChange={(e) => onEdit(i, e.target.value.replace(/\n/g, ' '))} />
              ) : (
                <span>{item}</span>
              )}
              <Button variant="link" size="sm" aria-label={`Remove: ${item}`} onClick={() => onRemove(i)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">None.</p>
      )}
      <div className="row row--end" style={{ marginTop: 'var(--sp-2)' }}>
        <TextField className="field--grow" label={`Add to ${title.toLowerCase()}`} value={newValue} onChange={(e) => onNewValue(e.target.value)} />
        <Button variant="secondary" disabled={!newValue.trim()} onClick={onAdd}>
          Add
        </Button>
      </div>
    </section>
  );
}

/** What was said, line by line (the numbers match "Check line …" in the warnings). Held in this tab only. */
function Conversation({ text }: { text: string }) {
  return (
    <section className="subcard ai-conversation" aria-label="Conversation for comparison">
      <h3>Conversation</h3>
      <ol>
        {text
          .split(/\r\n|\r|\n/)
          .filter((l) => l.trim())
          .map((l, i) => (
            <li key={i}>
              <span dir="auto">{l}</span>
            </li>
          ))}
      </ol>
      <p className="field__hint">For comparison only. Never saved.</p>
    </section>
  );
}

/** Statements the model wrote that nobody made. They are not in the note unless the doctor puts them back. */
function LeftOut({ items, onRestore }: { items: string[]; onRestore: (item: string) => void }) {
  if (!items.length) return null;
  return (
    <section className="subcard ai-list ai-list--warning" aria-label="Left out of the draft">
      <h3>Left out: not found in the conversation</h3>
      <ul className="list list--boxed">
        {items.map((x) => (
          <li key={x} className="list__item">
            <span className="muted">{x}</span>
            <Button variant="link" size="sm" aria-label={`Patient said this: ${x}`} onClick={() => onRestore(x)}>
              Patient said this
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ApprovedNote({ note }: { note: AssistantNote }) {
  return (
    <section className="subcard stack stack--sm ai-approved" aria-label="Approved AI-assisted note">
      <div className="row row--between" style={{ alignItems: 'center' }}>
        <h3>AI-assisted note</h3>
        <Badge tone="success">
          Approved by {note.approvedBy}
          {note.editedByDoctor ? ' · edited' : ''}
        </Badge>
      </div>
      <p>{note.summary}</p>
      {(note.patientReported?.length ?? 0) > 0 && (
        <p className="field__hint">
          <strong>Patient-reported:</strong> {note.patientReported!.join('; ')}
        </p>
      )}
      <dl className="pairs">
        {(
          [
            ['Subjective', note.subjective],
            ['Objective', note.objective],
            ['Assessment', note.assessment],
            ['Plan', note.plan],
          ] as const
        ).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v || '—'}</dd>
          </div>
        ))}
      </dl>
      {note.missingInformation.length > 0 && (
        <p className="field__hint">
          <strong>Missing information:</strong> {note.missingInformation.join('; ')}
        </p>
      )}
      {note.suggestedQuestions.length > 0 && (
        <p className="field__hint">
          <strong>Questions:</strong> {note.suggestedQuestions.join(' · ')}
        </p>
      )}
      <p className="field__hint">
        {note.model} · approved {note.approvedAt ? new Date(note.approvedAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : ''}
      </p>
    </section>
  );
}
