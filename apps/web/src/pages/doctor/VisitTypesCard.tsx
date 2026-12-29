import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card } from '../../components/ui/Display';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { visitTypeApi, type VisitType } from '../../data/care';
import { resetReferenceCache } from '../../data/useReference';
import { useAsync } from '../../lib/useAsync';
import { problemOf } from '../../features/business/common';

const LENGTHS = [30, 60, 90, 120, 150, 180, 210, 240];

/** Clinical lead: what patients can book, and how long each visit takes. */
export function VisitTypesCard() {
  const state = useAsync(() => visitTypeApi.list(), [], { keepPrevious: true });
  const [edit, setEdit] = useState<VisitType | 'new' | null>(null);
  return (
    <>
      <Card
        title="Visit types"
        subtitle="For the whole clinic. New bookings use a changed length at once; booked appointments keep theirs."
        actions={
          <Button size="sm" variant="secondary" icon={<Icon name="plus" size={16} />} onClick={() => setEdit('new')}>
            Add visit type
          </Button>
        }
        padded={false}
      >
        <Async state={state} rows={2}>
          {(rows) => (
            <DataTable<VisitType>
              caption="Visit types"
              rows={rows}
              rowKey={(s) => s.id}
              empty={<EmptyState compact bare icon="calendar" title="No visit types yet" body="Nobody can book until there is at least one." />}
              columns={[
                { key: 'n', header: 'Visit type', kind: 'primary', render: (s) => s.name },
                { key: 'l', header: 'Duration', render: (s) => `${s.durationMinutes} minutes` },
                { key: 'x', header: 'State', render: (s) => (s.active ? <Badge tone="success">Offered</Badge> : <Badge>Not offered</Badge>) },
                {
                  key: 'a',
                  header: 'Actions',
                  kind: 'actions',
                  render: (s) => (
                    <Button size="sm" variant="ghost" onClick={() => setEdit(s)} aria-label={`Change ${s.name}`}>
                      Change
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {edit && <VisitTypeDialog type={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={state.reload} />}
    </>
  );
}

function VisitTypeDialog({ type, onClose, onDone }: { type?: VisitType; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(type?.name ?? '');
  const [description, setDescription] = useState(type?.description ?? '');
  const [minutes, setMinutes] = useState(type?.durationMinutes ?? 30);
  const [active, setActive] = useState(type?.active ?? true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const s = await visitTypeApi.save(type?.id ?? null, { name: name.trim(), description: description.trim(), durationMinutes: minutes, active });
      toast(`${s.name} saved · ${s.durationMinutes} minutes`);
      resetReferenceCache();
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'name', 'description', 'durationMinutes'));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={type ? `Change ${type.name}` : 'Add visit type'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="visit-type-form" loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <form id="visit-type-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} required />
        <TextField label="What is it for? (shown on the website)" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
        <SelectField label="Duration" value={String(minutes)} onChange={(e) => setMinutes(Number(e.target.value))} options={LENGTHS.map((m) => ({ value: String(m), label: `${m} minutes` }))} />
        {type && <CheckboxField label="Offered for new bookings" checked={active} onChange={setActive} />}
      </form>
    </Dialog>
  );
}
