import { useEffect, useState } from 'react';
import { assistantApi, type AssistantEdit, type AssistantNote } from '../../data/endpoints';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Alert, Badge } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { EmptyState, LoadingState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';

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
  const [newItem, setNewItem] = useState({ missing: '', question: '' });

  const notes = state.data?.notes ?? [];
  const pending = notes.find((n) => n.status === 'Generated');
  const approved = notes.find((n) => n.status === 'Approved');

  useEffect(() => {
    setEdit(
      pending
        ? { summary: pending.summary, subjective: pending.subjective, objective: pending.objective, assessment: pending.assessment, plan: pending.plan, missingInformation: pending.missingInformation, suggestedQuestions: pending.suggestedQuestions }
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
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const set = (patch: Partial<AssistantEdit>) => setEdit((e) => (e ? { ...e, ...patch } : e));

  return (
    <Dialog
      open={open}
      wide
      onClose={onClose}
      title="AI clinical assistant"
      description="A local language model drafts a summary and notes from what is already documented. You review, edit and approve."
      footer={
        pending && edit && !readOnly ? (
          <>
            <Button variant="secondary" loading={busy === 'discard'} onClick={() => void run('discard', () => assistantApi.discard(visitId, pending.id), 'Suggestion discarded')}>
              Discard
            </Button>
            <Button variant="secondary" loading={busy === 'generate'} loadingLabel="Generating…" onClick={() => void run('generate', () => assistantApi.generate(visitId), 'New suggestion generated')}>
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
              {state.data.available ? `${state.data.model} · runs on this clinic server, no data leaves it` : 'Local model not installed'}
            </span>
          </div>

          {!state.data.available ? (
            <EmptyState
              compact
              icon="alert"
              title="AI assistant not available"
              body="The local AI model file is not installed on this server, so nothing can be generated. Documentation works normally without it. (Setup: README → AI clinical assistant.)"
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
              <TextareaField label="Patient summary" maxLength={800} value={edit.summary} onChange={(e) => set({ summary: e.target.value })} />
              <div className="form-grid">
                <TextareaField label="Subjective (patient-reported)" maxLength={800} value={edit.subjective} onChange={(e) => set({ subjective: e.target.value })} />
                <TextareaField label="Objective (findings)" maxLength={800} value={edit.objective} onChange={(e) => set({ objective: e.target.value })} />
                <TextareaField label="Assessment (your selection)" maxLength={600} value={edit.assessment} onChange={(e) => set({ assessment: e.target.value })} />
                <TextareaField label="Plan (your entries)" maxLength={600} value={edit.plan} onChange={(e) => set({ plan: e.target.value })} />
              </div>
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
                Generated {new Date(pending.generatedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} in {(pending.generationMs / 1000).toFixed(0)} s. The model only reorganises
                what is documented (missing information = fields not yet documented in this visit); it does not diagnose or prescribe. Its original answer is kept for audit.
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
                  <p className="field__hint">Names, phone numbers, emails and dates of birth are never sent to the model.</p>
                  <div>
                    <Button icon={<Icon name="activity" size={18} />} loading={busy === 'generate'} loadingLabel="Generating on this server…" onClick={() => void run('generate', () => assistantApi.generate(visitId), 'Suggestion ready — review and approve')}>
                      Generate
                    </Button>
                  </div>
                  {busy === 'generate' && <p className="field__hint" role="status">Running the local model (usually 15–60 seconds on this computer)…</p>}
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
  onRemove,
  newValue,
  onNewValue,
  onAdd,
}: {
  title: string;
  tone: 'warning' | 'info';
  items: string[];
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
            <li key={`${i}-${item}`} className="list__item">
              <span>{item}</span>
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
        {note.model} · approved {note.approvedAt ? new Date(note.approvedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : ''}
      </p>
    </section>
  );
}
