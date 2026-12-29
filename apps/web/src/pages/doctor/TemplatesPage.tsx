import { useState } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { labels, loadCatalog } from '../../data/catalog';
import { templateApi, type Catalog, type TemplateContent, type VisitTemplate } from '../../data/endpoints';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { ChipMultiSelect, RadioChips, Segmented } from '../../components/ui/Choice';
import { Alert, Badge, Card, PageHeader } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { templateSaveErrors, templateSummary } from '../../features/templates/applyTemplate';
import { SaveErrors } from '../../features/templates/TemplateDialog';
import { EXAM, SEVERITY } from '../../features/visit/visitDraft';
import { formatInstant } from '../../data/clinicClock';

const emptyContent = (): TemplateContent => ({
  complaints: [],
  findings: [],
  category: null,
  severity: null,
  notes: null,
  plan: [],
  prescriptions: [],
  referrals: [],
  softTissuesNormal: false,
  oralHygiene: null,
});

/** Visit templates: the doctor's own and the clinic's shared ones. Archived templates stay for history and can be restored. */
export function DoctorTemplatesPage() {
  const toast = useToast();
  const { session } = useAuth();
  const isLead = !!session?.user.canProvisionStaff;
  const [reload, setReload] = useState(0);
  const state = useAsync(() => Promise.all([templateApi.manage(), loadCatalog()]), [reload], { keepPrevious: true });
  const [editing, setEditing] = useState<VisitTemplate | 'new'>();
  const [show, setShow] = useState<'active' | 'archived'>('active');
  const refresh = () => setReload((r) => r + 1);

  async function setActive(t: VisitTemplate, active: boolean) {
    try {
      await templateApi.update(t.id, { version: t.version, name: t.name, description: t.description, active });
      toast(active ? `“${t.name}” restored` : `“${t.name}” archived`);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
    refresh();
  }

  return (
    <>
      <PageHeader
        title="Visit templates"
        subtitle="Reusable starting points for common visits. Applying a template only pre-fills the draft; nothing is signed or sent without your review."
        actions={
          <Button icon={<Icon name="plus" size={18} />} onClick={() => setEditing('new')}>
            New template
          </Button>
        }
      />
      <Async state={state}>
        {([templates, catalog]) => {
          const rows = templates.filter((t) => (show === 'active' ? t.active : !t.active));
          return (
            <>
              <Card
                title="Templates"
                padded={false}
                actions={
                  <Segmented
                    label="Show templates"
                    value={show}
                    onChange={setShow}
                    options={[
                      { value: 'active', label: `In use (${templates.filter((t) => t.active).length})` },
                      { value: 'archived', label: `Archived (${templates.filter((t) => !t.active).length})` },
                    ]}
                  />
                }
              >
                <DataTable
                  caption="Visit templates"
                  rows={rows}
                  rowKey={(t) => t.id}
                  empty={
                    <EmptyState
                      compact
                      bare
                      icon="file"
                      title={show === 'active' ? 'No templates yet' : 'No archived templates'}
                      body={show === 'active' ? 'Create one here, or use “Save this visit as a template” from any open visit.' : undefined}
                    />
                  }
                  columns={[
                    {
                      key: 'name',
                      header: 'Template',
                      kind: 'primary',
                      render: (t) => (
                        <div className="stack" style={{ gap: 'var(--sp-1)' }}>
                          <strong>{t.name}</strong>
                          <span className="field__hint">{t.description || templateSummary(t.content)}</span>
                        </div>
                      ),
                    },
                    { key: 'scope', header: 'Shared with', render: (t) => <Badge tone={t.scope === 'clinic' ? 'accent' : 'neutral'}>{t.scope === 'clinic' ? 'Whole clinic' : 'Only me'}</Badge> },
                    { key: 'used', header: 'Times used', render: (t) => (t.usageCount ? `${t.usageCount}×${t.lastUsedAt ? ` · last ${formatInstant(t.lastUsedAt)}` : ''}` : 'Not yet') },
                    {
                      key: 'updated',
                      header: 'Updated',
                      render: (t) => (
                        <>
                          {formatInstant(t.updatedAt)}
                          {t.updatedBy && <span className="muted block">{t.updatedBy}</span>}
                        </>
                      ),
                    },
                    {
                      key: 'actions',
                      header: 'Actions',
                      kind: 'actions',
                      render: (t) =>
                        t.canEdit ? (
                          <span className="actions">
                            <Button variant="secondary" size="sm" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`}>
                              Edit
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => void setActive(t, !t.active)} aria-label={`${t.active ? 'Archive' : 'Restore'} ${t.name}`}>
                              {t.active ? 'Archive' : 'Restore'}
                            </Button>
                          </span>
                        ) : (
                          <span className="field__hint">Clinic template · managed by the clinical lead</span>
                        ),
                    },
                  ]}
                />
              </Card>
              {editing && (
                <TemplateEditor
                  template={editing === 'new' ? undefined : editing}
                  catalog={catalog}
                  canShareWithClinic={isLead}
                  onClose={() => setEditing(undefined)}
                  onSaved={(name) => {
                    toast(`Template “${name}” saved`);
                    setEditing(undefined);
                    refresh();
                  }}
                  onConflict={() => {
                    toast('Someone else changed this template. The latest version is now shown.', 'error');
                    setEditing(undefined);
                    refresh();
                  }}
                />
              )}
            </>
          );
        }}
      </Async>
    </>
  );
}

function TemplateEditor({
  template,
  catalog,
  canShareWithClinic,
  onClose,
  onSaved,
  onConflict,
}: {
  template?: VisitTemplate;
  catalog: Catalog;
  canShareWithClinic: boolean;
  onClose: () => void;
  onSaved: (name: string) => void;
  onConflict: () => void;
}) {
  const [name, setName] = useState(template?.name ?? '');
  const [description, setDescription] = useState(template?.description ?? '');
  const [scope, setScope] = useState<VisitTemplate['scope']>(template?.scope ?? 'personal');
  const [c, setC] = useState<TemplateContent>(template ? structuredClone(template.content) : emptyContent());
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<TemplateContent>) => setC((cur) => ({ ...cur, ...patch }));
  const [initial] = useState(() => JSON.stringify({ name, description, scope, c }));
  const dirty = JSON.stringify({ name, description, scope, c }) !== initial;
  const [confirmingClose, setConfirmingClose] = useState(false);
  /** Closing (Cancel, Escape, backdrop) never silently throws away edits. */
  const requestClose = () => (dirty ? setConfirmingClose(true) : onClose());
  const procedures = labels(catalog.procedure, c.plan.map((p) => p.procedure));
  const medicines = labels(catalog.medication, c.prescriptions.map((p) => p.medication));

  async function save() {
    if (name.trim().length < 3) return setErrors(['Name: Give the template a name of 3–60 characters.']);
    const body = {
      ...c,
      notes: c.notes?.trim() || null,
      plan: c.plan.filter((p) => p.procedure),
      prescriptions: c.prescriptions.filter((p) => p.medication).map((p) => ({ ...p, instructions: p.instructions.trim() })),
    };
    setBusy(true);
    setErrors([]);
    try {
      if (template) await templateApi.update(template.id, { version: template.version, name: name.trim(), description: description.trim() || null, active: template.active, content: body });
      else await templateApi.create({ name: name.trim(), description: description.trim() || null, scope, content: body });
      onSaved(name.trim());
    } catch (err) {
      if (err instanceof ApiError && err.isConflict) return onConflict();
      setErrors(templateSaveErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      wide
      onClose={requestClose}
      title={template ? `Edit “${template.name}”` : 'New visit template'}
      description="Everything here is a suggestion the doctor reviews in the visit. A template never stores patient details or a specific tooth."
      footer={
        <>
          <Button variant="secondary" onClick={requestClose}>
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            Save template
          </Button>
        </>
      }
    >
      <div className="stack">
        {confirmingClose && (
          <Alert tone="warning" title="Discard your changes to this template?" live>
            <div className="row" style={{ marginTop: 'var(--sp-2)' }}>
              <Button size="sm" variant="danger" onClick={onClose}>
                Discard changes
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setConfirmingClose(false)}>
                Keep editing
              </Button>
            </div>
          </Alert>
        )}
        {errors.length > 0 && <SaveErrors errors={errors} />}
        <div className="grid-2">
          <TextField label="Template name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <TextField label="Description (optional)" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        {!template && canShareWithClinic && (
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

        <fieldset className="subcard stack">
          <legend className="field__label">Diagnosis</legend>
          <ChipMultiSelect label="Chief complaint" options={labels(catalog.complaint, c.complaints)} value={c.complaints} onChange={(complaints) => set({ complaints })} />
          <ChipMultiSelect label="Observed findings" options={labels(catalog.finding, c.findings)} value={c.findings} onChange={(findings) => set({ findings })} />
          <div className="grid-2">
            <SelectField
              label="Clinical assessment"
              placeholder="None"
              value={c.category ?? ''}
              onChange={(e) => set({ category: e.target.value || null })}
              options={labels(catalog.assessment, c.category ? [c.category] : []).map((x) => ({ value: x, label: x }))}
            />
            <RadioChips label="Severity / priority" options={SEVERITY} value={(c.severity ?? '') as (typeof SEVERITY)[number] | ''} onChange={(severity) => set({ severity: c.severity === severity ? null : severity })} />
          </div>
          <TextareaField label="Clinical notes" maxLength={800} value={c.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} />
        </fieldset>

        <fieldset className="subcard stack">
          <legend className="field__label">Examination defaults</legend>
          <CheckboxField label="Mark all soft-tissue sites normal (the doctor can change any site)" checked={c.softTissuesNormal} onChange={(softTissuesNormal) => set({ softTissuesNormal })} />
          <SelectField
            label="Oral hygiene"
            placeholder="Not set"
            value={c.oralHygiene ?? ''}
            onChange={(e) => set({ oralHygiene: e.target.value || null })}
            options={EXAM.oralHygiene.map((x) => ({ value: x, label: x }))}
          />
        </fieldset>

        <fieldset className="subcard stack">
          <legend className="field__label">Treatment steps</legend>
          {c.plan.map((p, i) => (
            <div key={i} className="template-row" role="group" aria-label={`Treatment step ${i + 1}`}>
              <SelectField
                label="Procedure"
                placeholder="Choose a procedure"
                value={p.procedure}
                onChange={(e) => set({ plan: c.plan.map((x, j) => (j === i ? { ...x, procedure: e.target.value } : x)) })}
                options={procedures.map((x) => ({ value: x, label: x }))}
              />
              <SelectField
                label="Status"
                value={p.status}
                onChange={(e) => set({ plan: c.plan.map((x, j) => (j === i ? { ...x, status: e.target.value as 'Planned' | 'Completed' } : x)) })}
                options={[
                  { value: 'Planned', label: 'Planned' },
                  { value: 'Completed', label: 'Completed this visit' },
                ]}
              />
              <CheckboxField label="On the visit tooth" checked={p.onVisitTooth} onChange={(on) => set({ plan: c.plan.map((x, j) => (j === i ? { ...x, onVisitTooth: on } : x)) })} />
              <Button variant="ghost" size="sm" aria-label={`Remove treatment step ${i + 1}`} onClick={() => set({ plan: c.plan.filter((_, j) => j !== i) })}>
                Remove
              </Button>
            </div>
          ))}
          <div>
            <Button variant="secondary" size="sm" icon={<Icon name="plus" size={16} />} disabled={c.plan.length >= 20} onClick={() => set({ plan: [...c.plan, { procedure: '', onVisitTooth: true, status: 'Planned' }] })}>
              Add treatment step
            </Button>
          </div>
        </fieldset>

        <fieldset className="subcard stack">
          <legend className="field__label">Prescriptions</legend>
          <p className="field__hint">The visit still runs every allergy, interaction and medical-history check before signing.</p>
          {c.prescriptions.map((p, i) => (
            <div key={i} className="template-row" role="group" aria-label={`Prescription ${i + 1}`}>
              <SelectField
                label="Medicine"
                placeholder="Choose a medicine"
                value={p.medication}
                onChange={(e) => set({ prescriptions: c.prescriptions.map((x, j) => (j === i ? { ...x, medication: e.target.value } : x)) })}
                options={medicines.map((x) => ({ value: x, label: x }))}
              />
              <TextField label="Instructions" maxLength={400} value={p.instructions} onChange={(e) => set({ prescriptions: c.prescriptions.map((x, j) => (j === i ? { ...x, instructions: e.target.value } : x)) })} />
              <Button variant="ghost" size="sm" aria-label={`Remove prescription ${i + 1}`} onClick={() => set({ prescriptions: c.prescriptions.filter((_, j) => j !== i) })}>
                Remove
              </Button>
            </div>
          ))}
          <div>
            <Button variant="secondary" size="sm" icon={<Icon name="plus" size={16} />} disabled={c.prescriptions.length >= 10} onClick={() => set({ prescriptions: [...c.prescriptions, { medication: '', instructions: '' }] })}>
              Add prescription
            </Button>
          </div>
        </fieldset>

        <fieldset className="subcard stack">
          <legend className="field__label">Referrals</legend>
          <ChipMultiSelect label="Refer to" options={labels(catalog.referral, c.referrals)} value={c.referrals} onChange={(referrals) => set({ referrals })} />
        </fieldset>
      </div>
    </Dialog>
  );
}
