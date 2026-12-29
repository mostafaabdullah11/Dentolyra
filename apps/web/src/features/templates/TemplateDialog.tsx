import { useMemo, useState } from 'react';
import { templateApi, type VisitTemplate } from '../../data/endpoints';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Badge } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SearchField, TextField } from '../../components/ui/Field';
import { Async, EmptyState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import type { VisitDraft } from '../visit/visitDraft';
import { applyTemplate, templateFromDraft, templateSaveErrors, templateSummary, type TemplateSection } from './applyTemplate';

const SECTIONS: { id: TemplateSection; label: string }[] = [
  { id: 'diagnosis', label: 'Complaint, findings and assessment' },
  { id: 'exam', label: 'Examination defaults (soft tissues normal, oral hygiene)' },
  { id: 'plan', label: 'Treatment steps' },
  { id: 'prescriptions', label: 'Prescriptions' },
  { id: 'referrals', label: 'Referrals' },
  { id: 'notes', label: 'Clinical notes' },
];

/**
 * Apply a template to the open draft (merge, never overwrite), or save the draft as a new template.
 * Nothing is signed or sent: the doctor reviews the pre-filled entries like any other.
 */
export function TemplateDialog({
  visitId,
  draft,
  canShareWithClinic,
  onApply,
  onClose,
}: {
  visitId: string;
  draft: VisitDraft;
  canShareWithClinic: boolean;
  onApply: (next: VisitDraft, templateName: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'use' | 'save'>('use');
  return (
    <Dialog open onClose={onClose} wide title="Visit templates" description="Pre-fill this visit from a template, or save it as one. You review everything before signing.">
      <div className="stack">
        <Segmented
          label="Template action"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'use', label: 'Use a template' },
            { value: 'save', label: 'Save this visit as a template' },
          ]}
        />
        {tab === 'use' ? <UseTemplate visitId={visitId} draft={draft} onApply={onApply} /> : <SaveTemplate draft={draft} canShareWithClinic={canShareWithClinic} onSaved={onClose} />}
      </div>
    </Dialog>
  );
}

function UseTemplate({ visitId, draft, onApply }: { visitId: string; draft: VisitDraft; onApply: (next: VisitDraft, name: string) => void }) {
  const state = useAsync(() => templateApi.list(), []);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<VisitTemplate>();
  const toast = useToast();
  const merge = useMemo(() => (chosen ? applyTemplate(draft, chosen.content) : undefined), [chosen, draft]);

  function apply() {
    if (!chosen || !merge) return;
    onApply(merge.draft, chosen.name);
    // Usage statistics only; the merge itself is already in the draft (autosaved).
    templateApi.applied(visitId, chosen.id).catch(() => toast('Template applied, but its usage could not be recorded.', 'error'));
  }

  return (
    <Async state={state} loadingLabel="Loading templates">
      {(list) => {
        const q = query.trim().toLowerCase();
        const shown = list.filter((t) => !q || `${t.name} ${t.description ?? ''} ${templateSummary(t.content)}`.toLowerCase().includes(q));
        return (
          <div className="template-pick">
            <div className="stack stack--sm">
              <SearchField label="Search templates" placeholder="Search templates" value={query} onChange={setQuery} />
              {shown.length === 0 ? (
                <EmptyState compact bare icon="file" title={list.length ? 'No matching templates' : 'No templates yet'} body="Save a finished visit as a template to reuse it." />
              ) : (
                <ul className="template-list" aria-label="Templates">
                  {shown.map((t) => (
                    <li key={t.id}>
                      <button type="button" className="template-list__item" aria-pressed={chosen?.id === t.id} onClick={() => setChosen(t)}>
                        <span className="template-list__name">
                          {t.name} <Badge tone={t.scope === 'clinic' ? 'accent' : 'neutral'} dot={false}>{t.scope === 'clinic' ? 'Clinic' : 'Mine'}</Badge>
                        </span>
                        <span className="field__hint">{templateSummary(t.content)}{t.usageCount ? ` · used ${t.usageCount}×` : ''}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <section className="template-preview" aria-label="Template preview">
              {!chosen || !merge ? (
                <p className="muted">Choose a template to see exactly what it adds to this visit.</p>
              ) : (
                <div className="stack stack--sm">
                  <h3>{chosen.name}</h3>
                  {chosen.description && <p className="muted">{chosen.description}</p>}
                  {merge.added.length ? (
                    <>
                      <strong>Adds to this visit</strong>
                      <ul className="checklist checklist--added">
                        {merge.added.map((a) => (
                          <li key={a}>{a}</li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <Alert tone="info">Everything in this template is already in the visit.</Alert>
                  )}
                  {merge.kept.length > 0 && (
                    <>
                      <strong>Kept as you entered</strong>
                      <ul className="checklist checklist--kept">
                        {merge.kept.map((k) => (
                          <li key={k}>{k}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {merge.todo.map((t) => (
                    <Alert key={t} tone="warning">
                      {t}
                    </Alert>
                  ))}
                  <div>
                    <Button onClick={apply} disabled={merge.added.length === 0}>
                      Apply template
                    </Button>
                  </div>
                </div>
              )}
            </section>
          </div>
        );
      }}
    </Async>
  );
}

function SaveTemplate({ draft, canShareWithClinic, onSaved }: { draft: VisitDraft; canShareWithClinic: boolean; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [scope, setScope] = useState<'personal' | 'clinic'>('personal');
  const [sections, setSections] = useState<TemplateSection[]>(['diagnosis', 'exam', 'plan', 'prescriptions', 'referrals', 'notes']);
  const [nameError, setNameError] = useState<string>();
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const content = templateFromDraft(draft, sections);

  async function save() {
    if (name.trim().length < 3) return setNameError('Give the template a name of 3–60 characters.');
    setBusy(true);
    setNameError(undefined);
    setErrors([]);
    try {
      await templateApi.create({ name: name.trim(), description: description.trim() || null, scope, content });
      toast(`Template “${name.trim()}” saved`);
      onSaved();
    } catch (err) {
      setErrors(templateSaveErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {errors.length > 0 && <SaveErrors errors={errors} />}
      <div className="grid-2">
        <TextField label="Template name" maxLength={60} value={name} error={nameError} onChange={(e) => setName(e.target.value)} />
        <TextField label="Description (optional)" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      {canShareWithClinic && (
        <Segmented
          label="Who can use it"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'personal', label: 'Only me' },
            { value: 'clinic', label: 'Whole clinic' },
          ]}
        />
      )}
      <fieldset className="stack stack--sm">
        <legend className="field__label">Include</legend>
        {SECTIONS.map((s) => (
          <CheckboxField key={s.id} label={s.label} checked={sections.includes(s.id)} onChange={(on) => setSections((cur) => (on ? [...cur, s.id] : cur.filter((x) => x !== s.id)))} />
        ))}
      </fieldset>
      <p className="field__hint">
        Patient details, tooth findings and the selected tooth are never saved in a template. Steps on this visit’s tooth will use the tooth chosen in the next visit.
      </p>
      <div>
        <Button onClick={() => void save()} loading={busy}>
          Save template
        </Button>
      </div>
    </div>
  );
}

/** Server validation for a template save, one line per part of the template (e.g. privacy screening of free text). */
export function SaveErrors({ errors }: { errors: string[] }) {
  return (
    <Alert tone="error" live title="The template was not saved">
      {errors.length === 1 ? (
        errors[0]
      ) : (
        <ul className="alert__list">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}
