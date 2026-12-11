import { useState } from 'react';
import { resetCatalogCache } from '../../data/catalog';
import { catalogApi, type CatalogEntry, type CatalogKind } from '../../data/endpoints';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Alert, Badge, Card, PageHeader } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';

const KIND_LABEL: Record<CatalogKind, string> = {
  Complaint: 'Chief complaints',
  Finding: 'Observed findings',
  Assessment: 'Clinical assessments',
  ToothFinding: 'Tooth findings',
  Procedure: 'Procedures',
  Referral: 'Referral destinations',
  Allergy: 'Allergies',
  Condition: 'Medical conditions',
  Medication: 'Medicines',
};

export const FLAG_LABEL: Record<string, string> = {
  bleeding: 'Bleeding risk',
  antiresorptive: 'Antiresorptive (jaw osteonecrosis)',
  immunosuppression: 'Immunosuppression',
  diabetes: 'Diabetes',
  cardiac: 'Cardiovascular',
  pregnancy: 'Pregnancy',
  asthma: 'Asthma',
  radiotherapy: 'Head & neck radiotherapy',
};

interface Draft {
  label: string;
  riskFlags: string[];
  drugClass: string;
  invasive: boolean;
}

/** The safety-relevant fields that apply to one terminology list. */
function SafetyFields({ kind, draft, flags, allergies, onChange }: { kind: CatalogKind; draft: Draft; flags: string[]; allergies: string[]; onChange: (d: Draft) => void }) {
  return (
    <>
      {kind === 'Procedure' && (
        <CheckboxField
          checked={draft.invasive}
          onChange={(invasive) => onChange({ ...draft, invasive })}
          label="Invasive or surgical (raises bleeding and osteonecrosis alerts to high)"
        />
      )}
      {kind === 'Medication' && (
        <>
          <TextField
            label="Allergy group"
            hint="Matches a recorded allergy, e.g. Penicillin or NSAIDs. Leave empty if none."
            list="allergy-groups"
            value={draft.drugClass}
            onChange={(e) => onChange({ ...draft, drugClass: e.target.value })}
          />
          <datalist id="allergy-groups">
            {allergies.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </>
      )}
      {(kind === 'Condition' || kind === 'Medication') && (
        <fieldset className="stack stack--sm">
          <legend className="field__label">Safety flags</legend>
          {flags.map((f) => (
            <CheckboxField
              key={f}
              checked={draft.riskFlags.includes(f)}
              onChange={(on) => onChange({ ...draft, riskFlags: on ? [...draft.riskFlags, f] : draft.riskFlags.filter((x) => x !== f) })}
              label={FLAG_LABEL[f] ?? f}
            />
          ))}
        </fieldset>
      )}
    </>
  );
}

const blank = (): Draft => ({ label: '', riskFlags: [], drugClass: '', invasive: false });

/** Clinical lead: the terms doctors pick from. Records keep the wording they were written with. */
export function DoctorTerminologyPage() {
  const toast = useToast();
  const [reload, setReload] = useState(0);
  const state = useAsync(() => catalogApi.manage(), [reload], { keepPrevious: true });
  const [kind, setKind] = useState<CatalogKind>('Procedure');
  const [draft, setDraft] = useState<Draft>(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<CatalogEntry>();
  const refresh = () => {
    resetCatalogCache();
    setReload((r) => r + 1);
  };

  async function toggle(e: CatalogEntry) {
    try {
      await catalogApi.update(e.id, { version: e.version, label: e.label, active: !e.active, riskFlags: e.riskFlags, drugClass: e.drugClass, invasive: e.invasive });
      toast(e.active ? `${e.label} hidden from new entries` : `${e.label} available again`);
      refresh();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Clinical content"
        title="Clinical terminology"
        subtitle="The lists doctors choose from while documenting. Signed records keep the wording they were written with; terms are hidden, never deleted."
      />
      <Alert tone="warning" title="Demonstration content">
        The starting lists and safety flags are examples. A dentist must review them before real clinical use.
      </Alert>
      <Async state={state} loadingLabel="Loading terminology" rows={4}>
        {({ kinds, riskFlags, entries }) => {
          const rows = entries.filter((e) => e.kind === kind);
          const allergies = entries.filter((e) => e.kind === 'Allergy' && e.active).map((e) => e.label);
          return (
            <>
              <Card title="Add a term">
                <div className="stack">
                  <SelectField
                    label="List"
                    value={kind}
                    onChange={(e) => {
                      setKind(e.target.value as CatalogKind);
                      setDraft(blank());
                      setError(undefined);
                    }}
                    options={kinds.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
                  />
                  <TextField label="New term" value={draft.label} error={error} maxLength={80} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
                  <SafetyFields kind={kind} draft={draft} flags={riskFlags} allergies={allergies} onChange={setDraft} />
                  <div>
                    <Button
                      loading={busy}
                      disabled={draft.label.trim().length < 2}
                      onClick={async () => {
                        setBusy(true);
                        setError(undefined);
                        try {
                          await catalogApi.add({ kind, label: draft.label.trim(), riskFlags: draft.riskFlags, drugClass: draft.drugClass.trim() || null, invasive: draft.invasive });
                          toast(`${draft.label.trim()} added to ${KIND_LABEL[kind].toLowerCase()}`);
                          setDraft(blank());
                          refresh();
                        } catch (err) {
                          setError(errorMessage(err));
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Add term
                    </Button>
                  </div>
                </div>
              </Card>
              <Card title={KIND_LABEL[kind]} subtitle={`${rows.filter((r) => r.active).length} active · ${rows.filter((r) => !r.active).length} hidden`} padded={false}>
                <DataTable<CatalogEntry>
                  caption={KIND_LABEL[kind]}
                  rows={rows}
                  rowKey={(r) => r.id}
                  empty={<EmptyState compact bare title="No terms in this list yet" />}
                  columns={[
                    { key: 'label', header: 'Term', kind: 'primary', render: (r) => r.label },
                    {
                      key: 'safety',
                      header: 'Safety',
                      render: (r) =>
                        [r.invasive ? 'Invasive' : null, r.drugClass ? `Allergy group: ${r.drugClass}` : null, ...r.riskFlags.map((f) => FLAG_LABEL[f] ?? f)].filter(Boolean).join(' · ') || '—',
                    },
                    { key: 'status', header: 'Status', render: (r) => (r.active ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Hidden</Badge>) },
                    {
                      key: 'actions',
                      header: 'Actions',
                      render: (r) => (
                        <span className="actions">
                          <Button variant="link" size="sm" aria-label={`Edit ${r.label}`} onClick={() => setEditing(r)}>
                            Edit
                          </Button>
                          <Button variant="link" size="sm" aria-label={`${r.active ? 'Hide' : 'Restore'} ${r.label}`} onClick={() => void toggle(r)}>
                            {r.active ? 'Hide' : 'Restore'}
                          </Button>
                        </span>
                      ),
                    },
                  ]}
                />
              </Card>
              {editing && <EditTermDialog entry={editing} flags={riskFlags} allergies={allergies} onClose={() => setEditing(undefined)} onSaved={refresh} />}
            </>
          );
        }}
      </Async>
    </>
  );
}

function EditTermDialog({ entry, flags, allergies, onClose, onSaved }: { entry: CatalogEntry; flags: string[]; allergies: string[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>({ label: entry.label, riskFlags: entry.riskFlags, drugClass: entry.drugClass ?? '', invasive: entry.invasive });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await catalogApi.update(entry.id, { version: entry.version, label: draft.label.trim(), active: entry.active, riskFlags: draft.riskFlags, drugClass: draft.drugClass.trim() || null, invasive: draft.invasive });
      toast('Term updated');
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Edit ${entry.label}`}
      description="Renaming changes what doctors pick from now on. Records already written keep their original wording."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} disabled={draft.label.trim().length < 2} onClick={() => void save()}>
            Save term
          </Button>
        </>
      }
    >
      <div className="stack">
        <TextField label="Term" value={draft.label} maxLength={80} error={error} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
        <SafetyFields kind={entry.kind} draft={draft} flags={flags} allergies={allergies} onChange={setDraft} />
      </div>
    </Dialog>
  );
}
