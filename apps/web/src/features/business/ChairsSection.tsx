import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card } from '../../components/ui/Display';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { manageApi } from '../../data/business';
import { chairApi, type Chair, type ChairDoctor } from '../../data/care';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { problemOf } from './common';

/** Dental chairs per branch. As soon as a branch has chairs, every booking there needs a free one. */
export function ChairsSection() {
  const toast = useToast();
  const state = useAsync(() => chairApi.list(), [], { keepPrevious: true });
  const [edit, setEdit] = useState<Chair | 'new' | null>(null);
  async function usual(d: ChairDoctor, chairId: string) {
    try {
      await chairApi.usual(d.id, chairId || null);
      toast('Usual chair saved');
      state.reload();
    } catch (err) {
      toast(problemOf(err, 'chairId'), 'error');
    }
  }
  return (
    <>
      <Card
        title="Chairs"
        subtitle="With chairs set up, two patients can never be booked for the same chair at the same time, and a branch takes only as many patients at once as it has chairs."
        actions={
          <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => setEdit('new')}>
            Add chair
          </Button>
        }
      >
        <Async state={state} loadingLabel="Loading chairs">
          {(d) => (
            <DataTable<Chair>
              caption="Chairs"
              rows={d.chairs}
              rowKey={(c) => c.id}
              empty={<EmptyState compact title="No chairs yet" body="Bookings are limited by the dentists’ hours only." />}
              columns={[
                { key: 'n', header: 'Chair', kind: 'primary', render: (c) => c.name },
                { key: 'b', header: 'Branch', render: (c) => c.branch ?? '—' },
                { key: 's', header: 'State', render: (c) => (c.active ? <Badge tone="success">In use</Badge> : <Badge>Not used</Badge>) },
                {
                  key: 'a',
                  header: 'Actions',
                  kind: 'actions',
                  render: (c) => (
                    <Button size="sm" variant="ghost" onClick={() => setEdit(c)} aria-label={`Change ${c.name}`}>
                      Change
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {state.data && state.data.chairs.some((c) => c.active) && (
        <Card title="Usual chairs" subtitle="A booking takes the dentist’s usual chair when it is free, otherwise another one of the branch.">
          <div className="form-grid">
            {state.data.doctors.map((d) => (
              <SelectField
                key={d.id}
                label={d.name}
                value={d.chairId ?? ''}
                placeholder="No usual chair"
                onChange={(e) => void usual(d, e.target.value)}
                options={state.data!.chairs.filter((c) => c.active && c.branchId === d.branchId).map((c) => ({ value: c.id, label: c.name }))}
              />
            ))}
          </div>
        </Card>
      )}
      {edit && <ChairDialog chair={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={state.reload} />}
    </>
  );
}

function ChairDialog({ chair, onClose, onDone }: { chair?: Chair; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const branches = useAsync(() => manageApi.branches(), []);
  const open = (branches.data ?? []).filter((b) => b.active);
  const [branchId, setBranchId] = useState(chair?.branchId ?? '');
  const [name, setName] = useState(chair?.name ?? '');
  const [active, setActive] = useState(chair?.active ?? true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const { bookingsWithoutChair: n } = await chairApi.save(chair?.id ?? null, { name: name.trim(), branchId: branchId || open[0]?.id, active, sortOrder: chair?.sortOrder ?? 0, version: chair?.version ?? 0 });
      toast('Chair saved');
      if (n > 0) toast(`${n} coming booking${n === 1 ? '' : 's'} ${n === 1 ? 'has' : 'have'} no free chair. Move ${n === 1 ? 'it' : 'them'} or add a chair.`, 'error');
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? problemOf(err, 'name', 'branchId', 'sortOrder') : errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={chair ? `Change ${chair.name}` : 'Add chair'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="chair-form" loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <form id="chair-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} required />
        {!chair && <SelectField label="Branch" value={branchId || (open[0]?.id ?? '')} onChange={(e) => setBranchId(e.target.value)} options={open.map((b) => ({ value: b.id, label: b.name }))} />}
        {chair && <CheckboxField label="In use" checked={active} onChange={setActive} />}
        {!chair && <Alert tone="info">Bookings that are already made get a chair automatically. Any that do not fit are counted here and stay booked.</Alert>}
      </form>
    </Dialog>
  );
}
