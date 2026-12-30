import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { Button, buttonClass } from '../../components/ui/Button';
import { RadioChips, Segmented } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader } from '../../components/ui/Display';
import { CheckboxField, SearchField, SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState, LoadingState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { clinicToday, formatInstant, formatInstantDay } from '../../data/clinicClock';
import { addDays, formatDate, formatTime } from '../../data/dates';
import {
  equipmentApi,
  LAB_STATE,
  labApi,
  PERMISSION as P,
  stockApi,
  type Cycle,
  type Equipment,
  type LabOrder,
  type LabOrderDetail,
  type PatientRef,
  type StockBatch,
  type StockItem,
} from '../../data/business';
import { amountProblem, formatMoney, fromCents, newRequestId, parseMoney } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';
import { Facts, MoneyField, PatientPicker, problemOf, useBusinessOptions, useCan, useTab } from './common';
import { comma } from '../../i18n/language';

const TABS = ['stock', 'lab', 'sterilization', 'equipment'] as const;
type Tab = (typeof TABS)[number];

/** Stock with batches and expiry, laboratory work, the sterilisation log and the equipment log. */
export function SuppliesPage() {
  const can = useCan();
  const tabs = [
    can(P.stockUse, P.stockManage) && { value: 'stock' as const, label: 'Stock' },
    can(P.labManage) && { value: 'lab' as const, label: 'Lab work' },
    can(P.equipmentLog, P.equipmentManage) && { value: 'sterilization' as const, label: 'Sterilisation' },
    can(P.equipmentLog, P.equipmentManage) && { value: 'equipment' as const, label: 'Equipment' },
  ].filter(Boolean) as { value: Tab; label: string }[];
  const [tab, setTab] = useTab<Tab>(TABS, tabs[0]?.value ?? 'stock');
  const current = tabs.some((t) => t.value === tab) ? tab : tabs[0]?.value;
  return (
    <>
      <PageHeader title="Lab work, stock and sterilisation" />
      {tabs.length > 1 && (
        <div className="tabs-row">
          <Segmented label="Sections" value={current ?? 'stock'} onChange={setTab} options={tabs} />
        </div>
      )}
      {current === 'stock' && <StockSection />}
      {current === 'lab' && <LabSection />}
      {current === 'sterilization' && <SterilizationSection />}
      {current === 'equipment' && <EquipmentSection />}
      {!current && <EmptyState title="Nothing to show" body="You have no permission for this page." />}
    </>
  );
}

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (work: () => Promise<unknown>, ...fields: string[]) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
      return true;
    } catch (err) {
      setError(problemOf(err, ...fields));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function DialogFooter({ busy, form, label, onClose, danger }: { busy: boolean; form: string; label: string; onClose: () => void; danger?: boolean }) {
  return (
    <>
      <Button variant="secondary" onClick={onClose} disabled={busy}>
        Cancel
      </Button>
      <Button type="submit" form={form} loading={busy} variant={danger ? 'danger' : 'primary'}>
        {label}
      </Button>
    </>
  );
}

const count = (text: string, min = 1) => (/^\d{1,5}$/.test(text.trim()) && Number(text) >= min ? Number(text) : null);

/* ---------------- Stock ---------------- */

function StockSection() {
  const can = useCan();
  const options = useBusinessOptions();
  const [params, setParams] = useSearchParams();
  const branchId = params.get('branch') || undefined;
  const filter = params.get('stock') ?? '';
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };
  const state = useAsync(() => stockApi.items(branchId), [branchId]);
  const [use, setUse] = useState<StockItem | null>(null);
  const [receive, setReceive] = useState<StockItem | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<StockItem | 'new' | null>(null);
  const [suppliers, setSuppliers] = useState(false);
  const [lot, setLot] = useState(false);
  const branches = options.data?.branches ?? [];
  return (
    <>
      <Card
        title="Stock"
        subtitle="Use takes the batch that expires first. Expired stock is never used: discard it."
        actions={
          <div className="row">
            {branches.length > 1 && (
              <select className="input" aria-label="Branch" value={branchId ?? state.data?.branchId ?? ''} onChange={(e) => setParam('branch', e.target.value)}>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            <Button size="sm" variant="secondary" icon={<Icon name="search" size={16} />} onClick={() => setLot(true)}>
              Find a lot
            </Button>
            {can(P.stockManage) && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setSuppliers(true)}>
                  Suppliers
                </Button>
                <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => setEdit('new')}>
                  New item
                </Button>
              </>
            )}
          </div>
        }
      >
        <Segmented
          label="Stock filter"
          value={filter}
          onChange={(v) => setParam('stock', v)}
          options={[
            { value: '', label: 'All' },
            { value: 'low', label: 'Low stock' },
            { value: 'expiring', label: 'Expiring stock' },
            { value: 'expired', label: 'Expired stock' },
          ]}
        />
        <Async state={state} loadingLabel="Loading stock">
          {(data) => (
            <DataTable
              caption="Stock items"
              rows={data.items.filter((i) => {
                if (filter === 'low') return i.low;
                if (filter === 'expiring') return i.expiresSoon;
                if (filter === 'expired') return i.expired > 0;
                return i.active || i.left > 0 || i.expired > 0;
              })}
              rowKey={(i) => i.id}
              empty={<EmptyState title={filter ? "No matching stock items" : "No stock items yet"} compact />}
              columns={[
                {
                  key: 'n',
                  header: 'Item',
                  kind: 'primary',
                  render: (i) => (
                    <Button variant="link" onClick={() => setOpen(i.id)}>
                      {i.name}
                    </Button>
                  ),
                },
                { key: 'c', header: 'Category', render: (i) => i.category },
                {
                  key: 'l',
                  header: 'Left here',
                  render: (i) => (
                    <span>
                      {i.left} {i.unit} {i.low && <Badge tone="warning">Low</Badge>}
                      {i.elsewhere > 0 && <span className="muted block">{i.elsewhere} at other branches</span>}
                    </span>
                  ),
                },
                {
                  key: 'e',
                  header: 'Next expiry',
                  render: (i) => (
                    <span>
                      {i.nextExpiry ? formatDate(i.nextExpiry) : '—'} {i.expiresSoon && <Badge tone="warning">Soon</Badge>}
                      {i.expired > 0 && <Badge tone="danger">{i.expired} expired</Badge>}
                    </span>
                  ),
                },
                {
                  key: 'a',
                  header: 'Actions',
                  kind: 'actions',
                  render: (i) =>
                    i.active && (
                      <div className="row">
                        <Button size="sm" variant="secondary" onClick={() => setUse(i)} disabled={i.left === 0}>
                          Use
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setReceive(i)}>
                          Receive
                        </Button>
                      </div>
                    ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {use && <UseDialog item={use} branchId={branchId} onClose={() => setUse(null)} onDone={state.reload} />}
      {receive && <ReceiveDialog item={receive} branchId={branchId} onClose={() => setReceive(null)} onDone={state.reload} />}
      {open && <ItemDialog id={open} onClose={() => setOpen(null)} onChanged={state.reload} />}
      {edit && <ItemEditDialog item={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={state.reload} />}
      {suppliers && <SuppliersDialog onClose={() => setSuppliers(false)} />}
      {lot && <LotDialog onClose={() => setLot(false)} />}
    </>
  );
}

function UseDialog({ item, branchId, onClose, onDone }: { item: StockItem; branchId?: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const detail = useAsync(() => stockApi.item(item.id), [item.id]);
  const [requestId] = useState(newRequestId);
  const [quantity, setQuantity] = useState('1');
  const [batchId, setBatchId] = useState('');
  const [patient, setPatient] = useState<PatientRef | null>(null);
  const [askPatient, setAskPatient] = useState(item.tracePatient);
  const [reason, setReason] = useState('');
  const { busy, error, setError, run } = useSubmit();
  const usable = (detail.data?.batches ?? []).filter((b) => !b.expired && (!branchId || b.branchId === branchId));
  async function submit(e: FormEvent) {
    e.preventDefault();
    const q = count(quantity);
    if (!q) return setError('How many were used?');
    if (item.tracePatient && (!patient || !batchId)) return setError('This item must be traceable: choose the patient and the lot.');
    if (await run(() => stockApi.use({ itemId: item.id, branchId, quantity: q, batchId: batchId || null, patientId: patient?.id ?? null, reason: reason.trim(), requestId }), 'quantity', 'batchId', 'patientId', 'reason')) {
      toast(`${q} ${item.unit} of ${item.name} used.`);
      onDone();
      onClose();
    }
  }
  return (
    <Dialog open onClose={onClose} title={`Use ${item.name}`} description={`${item.left} ${item.unit} usable here.`} footer={<DialogFooter busy={busy} form="use-form" label="Record use" onClose={onClose} />}>
      <form id="use-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label={`How many (${item.unit})`} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
        <SelectField
          label={item.tracePatient ? 'Lot used' : 'Batch (optional)'}
          value={batchId}
          placeholder={item.tracePatient ? 'Choose the lot…' : undefined}
          options={[...(item.tracePatient ? [] : [{ value: '', label: 'Earliest expiry first' }]), ...usable.map((b) => ({ value: b.id, label: `${b.lot ?? 'No lot'} · ${b.left} left${b.expiresOn ? ` · expires ${formatDate(b.expiresOn)}` : ''}` }))]}
          onChange={(e) => setBatchId(e.target.value)}
          required={item.tracePatient}
        />
        {patient ? (
          <p>
            Patient: <strong>{patient.fullName}</strong> ({patient.code}){' '}
            <Button variant="link" size="sm" onClick={() => setPatient(null)}>
              Change
            </Button>
          </p>
        ) : askPatient ? (
          <PatientPicker label="Patient it was used for" onPick={setPatient} />
        ) : (
          <div>
            <Button variant="link" size="sm" onClick={() => setAskPatient(true)}>
              Link to a patient (optional)
            </Button>
          </div>
        )}
        <TextField label="Note (optional)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
      </form>
    </Dialog>
  );
}

function ReceiveDialog({ item, branchId, onClose, onDone }: { item: StockItem; branchId?: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const suppliers = useAsync(() => stockApi.suppliers(), []);
  const [requestId] = useState(newRequestId);
  const [quantity, setQuantity] = useState('');
  const [lot, setLot] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [cost, setCost] = useState('');
  const { busy, error, setError, run } = useSubmit();
  async function submit(e: FormEvent) {
    e.preventDefault();
    const q = count(quantity);
    if (!q) return setError('How many came?');
    if (item.expires && !expiresOn) return setError('Enter the expiry date on the pack.');
    if (item.tracePatient && !lot.trim()) return setError('This item needs its lot number, so it can be traced.');
    if (cost.trim() && amountProblem(cost, { allowZero: true })) return setError(`Unit cost: ${amountProblem(cost, { allowZero: true })}`);
    if (
      await run(
        () => stockApi.receive({ itemId: item.id, branchId, quantity: q, lot: lot.trim(), expiresOn: expiresOn || null, supplierId: supplierId || null, unitCost: cost.trim() ? fromCents(parseMoney(cost)!) : null, requestId }),
        'quantity',
        'lot',
        'expiresOn',
        'supplierId',
        'unitCost',
      )
    ) {
      toast(`${q} ${item.unit} of ${item.name} received.`);
      onDone();
      onClose();
    }
  }
  return (
    <Dialog open onClose={onClose} title={`Receive ${item.name}`} footer={<DialogFooter busy={busy} form="receive-form" label="Add to stock" onClose={onClose} />}>
      <form id="receive-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid-2">
          <TextField label={`How many (${item.unit})`} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
          <TextField label={item.tracePatient ? 'Lot number' : 'Lot number (optional)'} value={lot} maxLength={60} onChange={(e) => setLot(e.target.value)} required={item.tracePatient} />
        </div>
        <div className="grid-2">
          <TextField label={item.expires ? 'Expires on' : 'Expires on (optional)'} type="date" min={addDays(clinicToday(), 1)} value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} required={item.expires} />
          <MoneyField label="Unit cost (optional)" value={cost} onChange={setCost} required={false} allowZero />
        </div>
        <SelectField
          label="Supplier (optional)"
          value={supplierId}
          options={[{ value: '', label: '—' }, ...(suppliers.data ?? []).filter((s) => s.active).map((s) => ({ value: s.id, label: s.name }))]}
          onChange={(e) => setSupplierId(e.target.value)}
        />
      </form>
    </Dialog>
  );
}

const MOVE_LABEL: Record<string, string> = { Received: 'Received into stock', Used: 'Used', Discarded: 'Discarded', Returned: 'Returned to supplier', Count: 'Count corrected', TransferOut: 'Sent to branch', TransferIn: 'From branch' };

function ItemDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const state = useAsync(() => stockApi.item(id), [id], { keepPrevious: true });
  const [adjust, setAdjust] = useState<StockBatch | null>(null);
  const [transfer, setTransfer] = useState<StockBatch | null>(null);
  const changed = () => {
    state.reload();
    onChanged();
  };
  return (
    <Dialog open onClose={onClose} wide title={state.data?.name ?? 'Stock item'} description={state.data ? `${state.data.category} · counted in ${state.data.unit}` : undefined}>
      <Async state={state} loadingLabel="Loading the item">
        {(d) => (
          <div className="stack">
            <h3 className="h-sub">Batches in stock</h3>
            <DataTable
              caption="Batches"
              rows={d.batches}
              rowKey={(b) => b.id}
              empty={<EmptyState title="Nothing in stock" compact />}
              columns={[
                { key: 'l', header: 'Lot', kind: 'primary', render: (b) => b.lot ?? '—' },
                { key: 'b', header: 'Branch', render: (b) => b.branch },
                { key: 'e', header: 'Expires', render: (b) => (b.expiresOn ? b.expired ? <Badge tone="danger">{formatDate(b.expiresOn)} · expired</Badge> : formatDate(b.expiresOn) : '—') },
                { key: 'q', header: 'Remaining', render: (b) => `${b.left} ${d.unit}` },
                { key: 's', header: 'Supplier', render: (b) => b.supplier ?? '—' },
                {
                  key: 'a',
                  header: 'Actions',
                  kind: 'actions',
                  render: (b) => (
                    <div className="row">
                      <Button size="sm" variant="ghost" onClick={() => setAdjust(b)}>
                        {b.expired ? 'Discard batch' : 'Discard or correct'}
                      </Button>
                      {can(P.stockManage) && (
                        <Button size="sm" variant="ghost" onClick={() => setTransfer(b)}>
                          Transfer
                        </Button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
            <h3 className="h-sub">Last movements</h3>
            <DataTable
              caption="Stock movements"
              rows={d.movements}
              rowKey={(m) => m.id}
              empty={<EmptyState title="No movements yet" compact />}
              columns={[
                { key: 'd', header: 'When', kind: 'time', render: (m) => formatInstant(m.at) },
                { key: 'k', header: 'What', kind: 'primary', render: (m) => MOVE_LABEL[m.kind] ?? m.kind },
                { key: 'c', header: 'Change', render: (m) => (m.change > 0 ? `+${m.change}` : String(m.change)) },
                { key: 'l', header: 'Lot', render: (m) => m.lot ?? '—' },
                { key: 'p', header: 'Patient', render: (m) => (m.patient ? (m.patient.name ? `${m.patient.name} (${m.patient.code})` : m.patient.code) : '—') },
                { key: 'b', header: 'By', render: (m) => m.by ?? '—' },
                { key: 'r', header: 'Note', render: (m) => m.reason ?? '' },
              ]}
            />
          </div>
        )}
      </Async>
      {adjust && <AdjustDialog batch={adjust} unit={state.data?.unit ?? ''} onClose={() => setAdjust(null)} onDone={changed} />}
      {transfer && <TransferDialog batch={transfer} onClose={() => setTransfer(null)} onDone={changed} />}
    </Dialog>
  );
}

function AdjustDialog({ batch, unit, onClose, onDone }: { batch: StockBatch; unit: string; onClose: () => void; onDone: () => void }) {
  const can = useCan();
  const [requestId] = useState(newRequestId);
  const kinds = can(P.stockManage) && !batch.expired ? (['Discarded', 'Count', 'Returned'] as const) : (['Discarded'] as const);
  const [kind, setKind] = useState<'Discarded' | 'Count' | 'Returned'>('Discarded');
  const [quantity, setQuantity] = useState(batch.expired ? String(batch.left) : '');
  const [reason, setReason] = useState(batch.expired ? 'Expired' : '');
  const { busy, error, setError, run } = useSubmit();
  const labels = { Discarded: 'Discard (broken, expired)', Count: 'Correct the count', Returned: 'Return to supplier' } as const;
  async function submit(e: FormEvent) {
    e.preventDefault();
    const q = count(quantity, kind === 'Count' ? 0 : 1);
    if (q === null) return setError(kind === 'Count' ? 'How many did you count?' : `Enter 1 to ${batch.left}.`);
    if (reason.trim().length < 3) return setError('Say why.');
    if (await run(() => stockApi.adjust({ batchId: batch.id, kind, quantity: q, reason: reason.trim(), requestId }), 'quantity', 'reason', 'kind')) {
      onDone();
      onClose();
    }
  }
  return (
    <Dialog open onClose={onClose} title={`Lot ${batch.lot ?? '—'}`} description={`${batch.left} ${unit} left at ${batch.branch}.`} footer={<DialogFooter busy={busy} form="adjust-form" label="Save" onClose={onClose} />}>
      <form id="adjust-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <RadioChips label="What happened" options={kinds} value={kind} onChange={setKind} renderLabel={(k) => labels[k]} />
        <TextField label={kind === 'Count' ? `Counted on the shelf (${unit})` : `How many (${unit})`} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
        <TextField label="Reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} required />
      </form>
    </Dialog>
  );
}

function TransferDialog({ batch, onClose, onDone }: { batch: StockBatch; onClose: () => void; onDone: () => void }) {
  const options = useBusinessOptions();
  const [requestId] = useState(newRequestId);
  const others = (options.data?.branches ?? []).filter((b) => b.id !== batch.branchId);
  const [to, setTo] = useState('');
  const [quantity, setQuantity] = useState(String(batch.left));
  const { busy, error, setError, run } = useSubmit();
  async function submit(e: FormEvent) {
    e.preventDefault();
    const q = count(quantity);
    if (!q || !to) return setError('Choose the branch and how many.');
    if (await run(() => stockApi.transfer({ batchId: batch.id, toBranchId: to, quantity: q, requestId }), 'quantity', 'toBranchId')) {
      onDone();
      onClose();
    }
  }
  return (
    <Dialog open onClose={onClose} title="Move to another branch" footer={<DialogFooter busy={busy} form="transfer-form" label="Transfer" onClose={onClose} />}>
      <form id="transfer-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        {others.length === 0 && <Alert tone="info">There is only one open branch.</Alert>}
        <SelectField label="To branch" value={to} placeholder="Choose…" options={others.map((b) => ({ value: b.id, label: b.name }))} onChange={(e) => setTo(e.target.value)} />
        <TextField label="How many" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
      </form>
    </Dialog>
  );
}

function ItemEditDialog({ item, onClose, onDone }: { item?: StockItem; onClose: () => void; onDone: () => void }) {
  const options = useBusinessOptions();
  const [name, setName] = useState(item?.name ?? '');
  const [category, setCategory] = useState(item?.category ?? '');
  const [unit, setUnit] = useState(item?.unit ?? 'pieces');
  const [lowAt, setLowAt] = useState(String(item?.lowAt ?? 0));
  const [expires, setExpires] = useState(item?.expires ?? true);
  const [trace, setTrace] = useState(item?.tracePatient ?? false);
  const [active, setActive] = useState(item?.active ?? true);
  const { busy, error, setError, run } = useSubmit();
  async function submit(e: FormEvent) {
    e.preventDefault();
    const low = count(lowAt, 0);
    if (low === null) return setError('Warn below: enter a whole number (0 for never).');
    if (await run(() => stockApi.saveItem(item?.id ?? null, { name: name.trim(), category, unit: unit.trim(), lowAt: low, expires, tracePatient: trace, active, version: item?.version ?? 0 }), 'name', 'category', 'unit', 'lowAt')) {
      onDone();
      onClose();
    }
  }
  return (
    <Dialog open onClose={onClose} title={item ? `Change ${item.name}` : 'New stock item'} footer={<DialogFooter busy={busy} form="item-form" label="Save" onClose={onClose} />}>
      <form id="item-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} required />
        <div className="grid-2">
          <SelectField label="Category" value={category} placeholder="Choose…" options={(options.data?.stockCategories ?? []).map((c) => ({ value: c, label: c }))} onChange={(e) => setCategory(e.target.value)} required />
          <TextField label="Counted in" hint="For example pieces, boxes, cartridges." value={unit} maxLength={30} onChange={(e) => setUnit(e.target.value)} required />
        </div>
        <TextField label="Warn when this many or fewer are left" inputMode="numeric" value={lowAt} onChange={(e) => setLowAt(e.target.value)} />
        <CheckboxField label="Has an expiry date" checked={expires} onChange={setExpires} />
        <CheckboxField label="Trace to the patient (implants and similar: lot and patient required on use)" checked={trace} onChange={setTrace} />
        {item && <CheckboxField label="Still on the list" checked={active} onChange={setActive} />}
      </form>
    </Dialog>
  );
}

function SuppliersDialog({ onClose }: { onClose: () => void }) {
  const state = useAsync(() => stockApi.suppliers(), []);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const { busy, error, run } = useSubmit();
  async function add(e: FormEvent) {
    e.preventDefault();
    if (await run(() => stockApi.saveSupplier(null, { name: name.trim(), phone: phone.trim(), active: true, version: 0 }), 'name', 'phone')) {
      setName('');
      setPhone('');
      state.reload();
    }
  }
  return (
    <Dialog open onClose={onClose} title="Suppliers">
      <div className="stack">
        <Async state={state} loadingLabel="Loading suppliers">
          {(rows) => (
            <ul className="plain-list">
              {rows.map((s) => (
                <li key={s.id} className="row row--between">
                  <span>
                    <strong>{s.name}</strong> <span className="muted">{s.phone}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void stockApi.saveSupplier(s.id, { name: s.name, phone: s.phone ?? '', active: !s.active, version: s.version }).then(state.reload)}
                  >
                    {s.active ? 'Stop using' : 'Use again'}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Async>
        <form className="stack inset" onSubmit={add} noValidate>
          {error && <Alert tone="error">{error}</Alert>}
          <div className="grid-2">
            <TextField label="New supplier" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} required />
            <TextField label="Phone (optional)" value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div>
            <Button type="submit" size="sm" loading={busy}>
              Add supplier
            </Button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}

function LotDialog({ onClose }: { onClose: () => void }) {
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const state = useAsync(() => (query.length >= 2 ? stockApi.lots(query) : Promise.resolve(null)), [query]);
  return (
    <Dialog open onClose={onClose} wide title="Find a lot" description="For a recall: where the lot came from, where it is and which patients it was used for. Every search is recorded.">
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(term.trim());
        }}
      >
        <SearchField label="Lot number" value={term} onChange={setTerm} placeholder="Lot number" />
        <Button type="submit" size="sm">
          Search
        </Button>
      </form>
      <Async state={state} loadingLabel="Searching">
        {(rows) =>
          rows === null ? null : rows.length === 0 ? (
            <EmptyState title="No lot found" compact />
          ) : (
            <div className="stack">
              {rows.map((b) => (
                <section key={b.id} className="inset">
                  <strong>
                    {b.item} · lot {b.lot}
                  </strong>
                  <p className="muted">
                    {b.branch} · received {formatDate(b.receivedOn)}
                    {b.expiresOn ? ` · expires ${formatDate(b.expiresOn)}` : ''} · {b.left} {b.unit} left
                  </p>
                  <ul className="plain-list">
                    {b.movements
                      .filter((m) => m.patient)
                      .map((m) => (
                        <li key={m.id}>
                          {formatInstantDay(m.at)}: {Math.abs(m.change)} used for {m.patient!.name ? `${m.patient!.name} (${m.patient!.code})` : m.patient!.code}
                        </li>
                      ))}
                  </ul>
                </section>
              ))}
            </div>
          )
        }
      </Async>
    </Dialog>
  );
}

/* ---------------- Laboratory work ---------------- */

function LabSection() {
  const [show, setShow] = useState<'open' | 'late' | 'done' | 'all'>('open');
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [labs, setLabs] = useState(false);
  const { session } = useAuth();
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(term.trim()), 300);
    return () => window.clearTimeout(t);
  }, [term]);
  const state = useAsync(() => labApi.orders(show, query), [show, query], { keepPrevious: true });
  return (
    <>
      <Card
        title="Lab work"
        subtitle={session?.user.role === 'Doctor' ? 'Your orders to dental laboratories.' : 'Orders to dental laboratories, and whether they are back before the patient’s visit.'}
        actions={
          <div className="row">
            <SearchField label="Search lab orders" value={term} onChange={setTerm} placeholder="Order, patient or lab" />
            <Button size="sm" variant="secondary" onClick={() => setLabs(true)}>
              Labs
            </Button>
            <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => setCreating(true)}>
              New order
            </Button>
          </div>
        }
      >
        <Segmented
          label="Which orders"
          value={show}
          onChange={setShow}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'late', label: 'Late' },
            { value: 'done', label: 'Finished' },
            { value: 'all', label: 'All' },
          ]}
        />
        <Async state={state} loadingLabel="Loading lab orders">
          {(data) => (
            <DataTable
              caption="Lab orders"
              rows={data.items}
              rowKey={(o) => o.id}
              empty={<EmptyState title="No lab orders here" compact />}
              columns={[
                {
                  key: 'n',
                  header: 'Order',
                  kind: 'primary',
                  render: (o) => (
                    <Button variant="link" onClick={() => setOpen(o.id)}>
                      {o.number}
                    </Button>
                  ),
                },
                { key: 'p', header: 'Patient', render: (o) => o.patient.fullName },
                { key: 'w', header: 'Work', render: (o) => `${o.work}${o.teeth.length ? ` · ${o.teeth.join(', ')}` : ''}` },
                { key: 'l', header: 'Lab', render: (o) => o.lab },
                { key: 'd', header: 'Due back', render: (o) => <DueCell order={o} /> },
                { key: 's', header: 'State', render: (o) => <Badge tone={LAB_STATE[o.status].tone}>{LAB_STATE[o.status].label}</Badge> },
              ]}
            />
          )}
        </Async>
      </Card>
      {open && <LabOrderDialog id={open} onClose={() => setOpen(null)} onChanged={state.reload} />}
      {creating && <LabOrderForm onClose={() => setCreating(false)} onDone={(d) => (state.reload(), setCreating(false), setOpen(d.order.id))} />}
      {labs && <LabsDialog onClose={() => setLabs(false)} />}
    </>
  );
}

function DueCell({ order: o }: { order: LabOrder }) {
  return (
    <span>
      {formatDate(o.dueOn)} {o.late && <Badge tone="danger">Late</Badge>}
      {o.notBackInTime && o.nextVisit && <span className="block field__error">Visit on {formatDate(o.nextVisit)} is before it is due</span>}
    </span>
  );
}

const STEP: Record<string, { action: string; label: string }[]> = {
  Ordered: [{ action: 'sent', label: 'Sent to the lab' }],
  Sent: [{ action: 'received', label: 'Back from the lab' }],
  Received: [
    { action: 'fitted', label: 'Given to the patient' },
    { action: 'returned', label: 'Send back for correction' },
  ],
};

function LabOrderDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const state = useAsync(() => labApi.order(id), [id], { keepPrevious: true });
  const [fresh, setFresh] = useState<LabOrderDetail>();
  const [step, setStep] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const d = fresh ?? state.data;
  const done = (x: LabOrderDetail) => {
    setFresh(x);
    setStep(null);
    setEditing(false);
    onChanged();
  };
  if (!d) return <Dialog open onClose={onClose} title="Lab order">{state.status === 'error' ? <Alert tone="error">{problemOf(state.error)}</Alert> : <LoadingState rows={3} />}</Dialog>;
  const o = d.order;
  if (editing) return <LabOrderForm order={o} onClose={() => setEditing(false)} onDone={done} />;
  return (
    <Dialog open onClose={onClose} wide title={`Lab order ${o.number}`} description={`${o.patient.fullName} (${o.patient.code}) · ${o.doctor} · ${d.branch}`}>
      <div className="stack">
        <div className="row">
          <Badge tone={LAB_STATE[o.status].tone}>{LAB_STATE[o.status].label}</Badge>
          {o.late && <Badge tone="danger">Late</Badge>}
          {o.returns > 0 && <Badge tone="warning">Sent back {o.returns}×</Badge>}
          <Link to={`/print/lab/${o.id}`} className={buttonClass('secondary', 'sm')}>
            <Icon name="printer" size={14} /> Lab slip
          </Link>
        </div>
        <Facts
          items={[
            ['Work', o.work],
            ['Teeth', o.teeth.length ? o.teeth.join(', ') : '—'],
            ['Material', o.material ?? '—'],
            ['Shade', o.shade ?? '—'],
            ['Lab', `${o.lab}${o.labPhone ? ` · ${o.labPhone}` : ''}`],
            ['Due back', formatDate(o.dueOn)],
            ['Next visit', o.nextVisit ? formatDate(o.nextVisit) : 'None booked'],
            ['Lab cost', o.cost === null ? '—' : formatMoney(o.cost)],
          ]}
        />
        {o.instructions && <p className="pre-line">{o.instructions}</p>}
        {o.notBackInTime && <Alert tone="warning">The patient’s next visit is before the work is due back. Move the visit or ask the lab.</Alert>}
        {step === null && (o.status === 'Ordered' || o.status === 'Sent' || o.status === 'Received') && (
          <div className="row">
            {STEP[o.status]!.map((s, i) => (
              <Button key={s.action} variant={i === 0 ? 'primary' : 'secondary'} onClick={() => setStep(s.action)}>
                {s.label}
              </Button>
            ))}
            {o.status === 'Ordered' && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Change order
              </Button>
            )}
            <Button variant="ghost" onClick={() => setStep('cancelled')}>
              Cancel order
            </Button>
          </div>
        )}
        {step && <LabStepForm order={o} action={step} onCancel={() => setStep(null)} onDone={done} />}
        <section aria-label="Order history">
          <h3 className="h-sub">History</h3>
          <ul className="plain-list">
            {d.events.map((e) => (
              <li key={e.id}>
                <strong>{e.action}</strong>
                <span className="muted">
                  {' '}
                  · {formatInstant(e.at)} · {e.by ?? '—'}
                </span>
                {e.note && <div className="muted">{e.note}</div>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Dialog>
  );
}

function LabStepForm({ order, action, onCancel, onDone }: { order: LabOrder; action: string; onCancel: () => void; onDone: (d: LabOrderDetail) => void }) {
  const [on, setOn] = useState(clinicToday());
  const [note, setNote] = useState('');
  const [dueOn, setDueOn] = useState(addDays(clinicToday(), 5));
  const [cost, setCost] = useState(order.cost !== null ? String(order.cost) : '');
  const { busy, error, setError, run } = useSubmit();
  const needsNote = action === 'returned' || action === 'cancelled';
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (needsNote && note.trim().length < 3) return setError(action === 'returned' ? 'Say what has to be corrected.' : 'Say why it is cancelled.');
    if (cost.trim() && amountProblem(cost, { allowZero: true })) return setError(`Lab cost: ${amountProblem(cost, { allowZero: true })}`);
    let result: LabOrderDetail | undefined;
    const ok = await run(async () => {
      result = await labApi.step(order.id, {
        action,
        on: action === 'cancelled' ? undefined : on,
        note: note.trim() || undefined,
        dueOn: action === 'returned' ? dueOn : undefined,
        cost: action === 'received' && cost.trim() ? fromCents(parseMoney(cost)!) : undefined,
        version: order.version,
      });
    }, 'on', 'note', 'dueOn', 'cost', 'action');
    if (ok && result) onDone(result);
  }
  return (
    <form className="stack inset" onSubmit={submit} noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      {action !== 'cancelled' && <TextField label="Date" type="date" max={clinicToday()} value={on} onChange={(e) => setOn(e.target.value)} />}
      {action === 'returned' && <TextField label="Must be back by" type="date" min={clinicToday()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} />}
      {action === 'received' && <MoneyField label="Lab cost (optional)" value={cost} onChange={setCost} required={false} allowZero />}
      <TextareaField label={needsNote ? 'Reason' : 'Note (optional)'} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} required={needsNote} />
      <div className="row">
        <Button type="submit" loading={busy} variant={action === 'cancelled' ? 'danger' : 'primary'}>
          Save
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Back
        </Button>
      </div>
    </form>
  );
}

function LabOrderForm({ order, onClose, onDone }: { order?: LabOrder; onClose: () => void; onDone: (d: LabOrderDetail) => void }) {
  const { session } = useAuth();
  const isDoctor = session?.user.role === 'Doctor';
  const options = useBusinessOptions();
  const labs = useAsync(() => labApi.labs(), []);
  const [patient, setPatient] = useState<PatientRef | null>(order?.patient ?? null);
  const [doctorId, setDoctorId] = useState(order?.doctorId ?? '');
  const [labId, setLabId] = useState(order?.labId ?? '');
  const [work, setWork] = useState(order?.work ?? '');
  const [teeth, setTeeth] = useState(order?.teeth.join(', ') ?? '');
  const [material, setMaterial] = useState(order?.material ?? '');
  const [shade, setShade] = useState(order?.shade ?? '');
  const [instructions, setInstructions] = useState(order?.instructions ?? '');
  const [dueOn, setDueOn] = useState(order?.dueOn ?? addDays(clinicToday(), 7));
  const [cost, setCost] = useState(order?.cost != null ? String(order.cost) : '');
  const { busy, error, setError, run } = useSubmit();
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!patient) return setError('Choose the patient.');
    const teethList = teeth.split(/[\s,]+/).filter(Boolean);
    if (teethList.some((t) => !/^[1-8][1-8]$/.test(t))) return setError('Use FDI tooth numbers, like 11 or 46, separated by commas.');
    if (cost.trim() && amountProblem(cost, { allowZero: true })) return setError(`Lab cost: ${amountProblem(cost, { allowZero: true })}`);
    const body = {
      patientId: patient.id,
      doctorId: isDoctor ? null : doctorId || null,
      labId,
      work,
      teeth: teethList.map(Number),
      material: material.trim(),
      shade: shade.trim(),
      instructions: instructions.trim(),
      dueOn,
      cost: cost.trim() ? fromCents(parseMoney(cost)!) : null,
      version: order?.version ?? 0,
    };
    let result: LabOrderDetail | undefined;
    const ok = await run(async () => {
      result = order ? await labApi.update(order.id, body) : await labApi.create(body);
    }, 'patientId', 'doctorId', 'labId', 'work', 'teeth', 'instructions', 'dueOn', 'cost');
    if (ok && result) onDone(result);
  }
  return (
    <Dialog open onClose={onClose} wide title={order ? `Change ${order.number}` : 'New lab order'} footer={<DialogFooter busy={busy} form="lab-form" label={order ? 'Save' : 'Create order'} onClose={onClose} />}>
      <form id="lab-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        {patient ? (
          <p>
            Patient: <strong>{patient.fullName}</strong> ({patient.code}){' '}
            {!order && (
              <Button variant="link" size="sm" onClick={() => setPatient(null)}>
                Change
              </Button>
            )}
          </p>
        ) : (
          <PatientPicker onPick={setPatient} />
        )}
        <div className="grid-2">
          {!isDoctor && (
            <SelectField label="Doctor" value={doctorId} placeholder="Choose…" options={(options.data?.doctors ?? []).map((d) => ({ value: d.id, label: d.name }))} onChange={(e) => setDoctorId(e.target.value)} required />
          )}
          <SelectField
            label="Lab"
            value={labId}
            placeholder="Choose…"
            options={(labs.data ?? []).filter((l) => l.active || l.id === order?.labId).map((l) => ({ value: l.id, label: l.name }))}
            onChange={(e) => setLabId(e.target.value)}
            required
          />
          <SelectField label="Work" value={work} placeholder="Choose…" options={(options.data?.labWorks ?? []).map((w) => ({ value: w, label: w }))} onChange={(e) => setWork(e.target.value)} required />
          <TextField label="Teeth (FDI)" hint="For example 36 or 11, 21." value={teeth} onChange={(e) => setTeeth(e.target.value)} />
          <TextField label="Material (optional)" value={material} maxLength={60} onChange={(e) => setMaterial(e.target.value)} />
          <TextField label="Shade (optional)" value={shade} maxLength={20} onChange={(e) => setShade(e.target.value)} />
          <TextField label="Must be back by" type="date" min={clinicToday()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} required />
          <MoneyField label="Lab cost (optional)" value={cost} onChange={setCost} required={false} allowZero />
        </div>
        <TextareaField label={work === 'Other' ? 'Instructions' : 'Instructions (optional)'} value={instructions} maxLength={600} onChange={(e) => setInstructions(e.target.value)} />
      </form>
    </Dialog>
  );
}

function LabsDialog({ onClose }: { onClose: () => void }) {
  const state = useAsync(() => labApi.labs(), []);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const { busy, error, run } = useSubmit();
  async function add(e: FormEvent) {
    e.preventDefault();
    if (await run(() => labApi.saveLab(null, { name: name.trim(), phone: phone.trim(), active: true, version: 0 }), 'name', 'phone')) {
      setName('');
      setPhone('');
      state.reload();
    }
  }
  return (
    <Dialog open onClose={onClose} title="Dental labs">
      <div className="stack">
        <Async state={state} loadingLabel="Loading labs">
          {(rows) => (
            <ul className="plain-list">
              {rows.map((l) => (
                <li key={l.id} className="row row--between">
                  <span>
                    <strong>{l.name}</strong> <span className="muted">{l.phone}</span>
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => void labApi.saveLab(l.id, { name: l.name, phone: l.phone ?? '', active: !l.active, version: l.version }).then(state.reload)}>
                    {l.active ? 'Stop using' : 'Use again'}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Async>
        <form className="stack inset" onSubmit={add} noValidate>
          {error && <Alert tone="error">{error}</Alert>}
          <div className="grid-2">
            <TextField label="New lab" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} required />
            <TextField label="Phone (optional)" value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div>
            <Button type="submit" size="sm" loading={busy}>
              Add lab
            </Button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}

/* ---------------- Sterilisation ---------------- */

const passText = (v: string) => (v === 'Pass' ? <Badge tone="success">Pass</Badge> : v === 'Fail' ? <Badge tone="danger">Fail</Badge> : v === 'Pending' ? <Badge tone="warning">Waiting</Badge> : <span className="muted">—</span>);

function SterilizationSection() {
  const [waitingOnly, setWaitingOnly] = useState(false);
  const state = useAsync(() => equipmentApi.cycles(waitingOnly ? { show: 'waiting' } : {}), [waitingOnly], { keepPrevious: true });
  const equipment = useAsync(() => equipmentApi.list(), []);
  const [adding, setAdding] = useState(false);
  const [affected, setAffected] = useState<Cycle[] | null>(null);
  const toast = useToast();
  const autoclaves = (equipment.data ?? []).filter((e) => e.kind === 'Autoclave' && e.active);
  async function spore(c: Cycle, result: 'Pass' | 'Fail') {
    if (result === 'Fail' && !window.confirm(`Record that the spore test of ${c.number} FAILED? ${c.equipment} will be taken out of service.`)) return;
    try {
      const r = await equipmentApi.spore(c.id, result);
      if (result === 'Fail') setAffected(r.affected);
      else toast('Spore test recorded as passed.');
      state.reload();
      equipment.reload();
    } catch (err) {
      toast(problemOf(err), 'error');
    }
  }
  return (
    <>
      {autoclaves.filter((a) => a.outOfService).map((a) => (
        <Alert key={a.id} tone="error" title={`${a.name} is out of service`}>
          Do not use it for patient instruments. Record the repair in Equipment, then run a test cycle.
        </Alert>
      ))}
      <Card
        title="Sterilisation log"
        subtitle="Last 30 days. Spore tests waiting for a result are always shown."
        actions={
          <div className="row">
            <CheckboxField label={`Only waiting spore tests${state.data ? ` (${state.data.waiting})` : ''}`} checked={waitingOnly} onChange={setWaitingOnly} />
            <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => setAdding(true)} disabled={autoclaves.length === 0}>
              Record cycle
            </Button>
          </div>
        }
      >
        {equipment.status === 'success' && autoclaves.length === 0 && <Alert tone="info">No autoclave is registered. Add it under Equipment.</Alert>}
        <Async state={state} loadingLabel="Loading cycles">
          {(data) => (
            <DataTable
              caption="Sterilisation cycles"
              rows={data.items}
              rowKey={(c) => c.id}
              empty={<EmptyState title="No cycles recorded" compact />}
              columns={[
                { key: 'n', header: 'Cycle', kind: 'primary', render: (c) => c.number },
                { key: 'd', header: 'When', kind: 'time', render: (c) => `${formatDate(c.date)}${comma()}${formatTime(c.time)}` },
                { key: 'e', header: 'Autoclave', render: (c) => c.equipment },
                { key: 'p', header: 'Program', render: (c) => c.program },
                { key: 'l', header: 'Load', render: (c) => c.load },
                { key: 'm', header: 'Machine', render: (c) => passText(c.machine) },
                { key: 'i', header: 'Indicator', render: (c) => passText(c.indicator) },
                {
                  key: 's',
                  header: 'Spore test',
                  render: (c) =>
                    c.sporeTest === 'Pending' ? (
                      <div className="row">
                        <Button size="sm" variant="secondary" onClick={() => void spore(c, 'Pass')}>
                          Passed
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => void spore(c, 'Fail')}>
                          Failed
                        </Button>
                      </div>
                    ) : (
                      passText(c.sporeTest)
                    ),
                },
                { key: 'b', header: 'By', render: (c) => c.by ?? '—' },
              ]}
            />
          )}
        </Async>
      </Card>
      {adding && <CycleDialog autoclaves={autoclaves} onClose={() => setAdding(false)} onDone={() => (state.reload(), equipment.reload())} />}
      {affected && (
        <Dialog open onClose={() => setAffected(null)} wide title="Spore test failed" description="The autoclave is out of service. These loads were sterilised since the last passed spore test: recall and reprocess the instruments.">
          <ul className="plain-list">
            {affected.map((c) => (
              <li key={c.id}>
                <strong>{c.number}</strong> · {formatDate(c.date)}{comma()}{formatTime(c.time)} · {c.load}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}

function CycleDialog({ autoclaves, onClose, onDone }: { autoclaves: Equipment[]; onClose: () => void; onDone: () => void }) {
  const options = useBusinessOptions();
  const toast = useToast();
  const [equipmentId, setEquipmentId] = useState(autoclaves.find((a) => !a.outOfService)?.id ?? autoclaves[0]?.id ?? '');
  const [program, setProgram] = useState('');
  const [load, setLoad] = useState('');
  const [machine, setMachine] = useState<'Pass' | 'Fail' | ''>('');
  const [indicator, setIndicator] = useState<'Pass' | 'Fail' | ''>('');
  const [sporeTest, setSporeTest] = useState(false);
  const [note, setNote] = useState('');
  const { busy, error, setError, run } = useSubmit();
  const chosen = autoclaves.find((a) => a.id === equipmentId);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!program || !machine || !indicator) return setError('Choose the program and both results.');
    let number = '';
    let passed = true;
    const ok = await run(async () => {
      const r = await equipmentApi.addCycle({ equipmentId, date: clinicToday(), time: '', program, load: load.trim(), machine, indicator, sporeTest, note: note.trim() });
      number = r.number;
      passed = r.passed;
    }, 'equipmentId', 'program', 'load', 'machine', 'indicator', 'time', 'date');
    if (ok) {
      toast(passed ? `Cycle ${number} recorded.` : `Cycle ${number} recorded as FAILED: reprocess the load.`, passed ? 'success' : 'error');
      onDone();
      onClose();
    }
  }
  return (
    <Dialog open onClose={onClose} title="Record a sterilisation cycle" footer={<DialogFooter busy={busy} form="cycle-form" label="Save cycle" onClose={onClose} />}>
      <form id="cycle-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <SelectField label="Autoclave" value={equipmentId} options={autoclaves.map((a) => ({ value: a.id, label: `${a.name}${a.outOfService ? ' (out of service)' : ''}` }))} onChange={(e) => setEquipmentId(e.target.value)} />
        {chosen?.outOfService && <Alert tone="warning">This autoclave is out of service: only a test run can be recorded.</Alert>}
        <RadioChips label="Program" options={options.data?.sterilizationPrograms ?? []} value={program} onChange={setProgram} />
        <TextField label="Load" hint="For example: 2 examination kits, 1 extraction kit." value={load} maxLength={200} onChange={(e) => setLoad(e.target.value)} required />
        <RadioChips label="Machine completed the cycle" options={['Pass', 'Fail'] as const} value={machine} onChange={setMachine} />
        <RadioChips label="Indicator changed colour" options={['Pass', 'Fail'] as const} value={indicator} onChange={setIndicator} />
        <CheckboxField label="A spore test was put in this load (result later)" checked={sporeTest} onChange={setSporeTest} />
        <TextField label="Note (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </form>
    </Dialog>
  );
}

/* ---------------- Equipment ---------------- */

function EquipmentSection() {
  const can = useCan();
  const state = useAsync(() => equipmentApi.list(), [], { keepPrevious: true });
  const [open, setOpen] = useState<Equipment | null>(null);
  const [edit, setEdit] = useState<Equipment | 'new' | null>(null);
  return (
    <>
      <Card
        title="Equipment"
        subtitle="Service dates, faults and repairs. The log is never edited."
        actions={
          can(P.equipmentManage) && (
            <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => setEdit('new')}>
              Add equipment
            </Button>
          )
        }
      >
        <Async state={state} loadingLabel="Loading equipment">
          {(rows) => (
            <DataTable
              caption="Equipment"
              rows={rows.filter((e) => e.active)}
              rowKey={(e) => e.id}
              empty={<EmptyState title="No equipment registered" compact />}
              columns={[
                {
                  key: 'n',
                  header: 'Name',
                  kind: 'primary',
                  render: (e) => (
                    <Button variant="link" onClick={() => setOpen(e)}>
                      {e.name}
                    </Button>
                  ),
                },
                { key: 'k', header: 'Kind', render: (e) => e.kind },
                { key: 'b', header: 'Branch', render: (e) => `${e.branch}${e.location ? ` · ${e.location}` : ''}` },
                {
                  key: 's',
                  header: 'Next service',
                  render: (e) =>
                    e.nextServiceOn ? (
                      <span>
                        {formatDate(e.nextServiceOn)} {e.service === 'Overdue' ? <Badge tone="danger">Overdue</Badge> : e.service === 'Soon' ? <Badge tone="warning">Soon</Badge> : null}
                      </span>
                    ) : (
                      '—'
                    ),
                },
                { key: 'o', header: 'State', render: (e) => (e.outOfService ? <Badge tone="danger">Out of service</Badge> : <Badge tone="success">In use</Badge>) },
                {
                  key: 'a',
                  header: 'Actions',
                  kind: 'actions',
                  render: (e) =>
                    can(P.equipmentManage) && (
                      <Button size="sm" variant="ghost" onClick={() => setEdit(e)}>
                        Change
                      </Button>
                    ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {open && <EquipmentLogDialog equipment={open} onClose={() => setOpen(null)} onChanged={state.reload} />}
      {edit && <EquipmentEditDialog equipment={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={state.reload} />}
    </>
  );
}

const RECORD_LABEL: Record<string, string> = { Service: 'Service visit', Repair: 'Repair', Fault: 'Fault', Test: 'Test' };

function EquipmentLogDialog({ equipment: e, onClose, onChanged }: { equipment: Equipment; onClose: () => void; onChanged: () => void }) {
  const options = useBusinessOptions();
  const state = useAsync(() => equipmentApi.records(e.id), [e.id], { keepPrevious: true });
  const [kind, setKind] = useState('');
  const [on, setOn] = useState(clinicToday());
  const [doneBy, setDoneBy] = useState('');
  const [note, setNote] = useState('');
  const [stop, setStop] = useState(false);
  const { busy, error, setError, run } = useSubmit();
  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!kind || note.trim().length < 3) return setError('Choose what happened and describe it.');
    if (await run(() => equipmentApi.addRecord(e.id, { kind, on, doneBy: doneBy.trim(), note: note.trim(), outOfService: stop }), 'kind', 'on', 'note', 'doneBy')) {
      setKind('');
      setNote('');
      setDoneBy('');
      setStop(false);
      state.reload();
      onChanged();
    }
  }
  return (
    <Dialog open onClose={onClose} wide title={e.name} description={`${e.kind} · ${e.branch}${e.serialNumber ? ` · serial ${e.serialNumber}` : ''}`}>
      <div className="stack">
        {e.outOfService && <Alert tone="error">Out of service. A repair or service record brings it back.</Alert>}
        <form className="stack inset" onSubmit={submit} noValidate>
          {error && <Alert tone="error">{error}</Alert>}
          <RadioChips label="What happened" options={options.data?.equipmentRecords ?? []} value={kind} onChange={setKind} renderLabel={(k) => RECORD_LABEL[k] ?? k} />
          <div className="grid-2">
            <TextField label="Date" type="date" max={clinicToday()} value={on} onChange={(ev) => setOn(ev.target.value)} />
            <TextField label="Done by (optional)" hint="Engineer or company." value={doneBy} maxLength={120} onChange={(ev) => setDoneBy(ev.target.value)} />
          </div>
          <TextareaField label="What was found or done" value={note} maxLength={300} onChange={(ev) => setNote(ev.target.value)} required />
          <CheckboxField label="Take it out of service" checked={stop} onChange={setStop} />
          <div>
            <Button type="submit" size="sm" loading={busy}>
              Add to log
            </Button>
          </div>
        </form>
        <Async state={state} loadingLabel="Loading the log">
          {(rows) => (
            <DataTable
              caption="Equipment log"
              rows={rows}
              rowKey={(r) => String(r.id)}
              empty={<EmptyState title="Nothing recorded yet" compact />}
              columns={[
                { key: 'd', header: 'Date', kind: 'time', render: (r) => formatDate(r.on) },
                { key: 'k', header: 'What', kind: 'primary', render: (r) => RECORD_LABEL[r.kind] ?? r.kind },
                { key: 'n', header: 'Note', render: (r) => r.note },
                { key: 'o', header: 'Stopped', render: (r) => (r.outOfService ? 'Yes' : '') },
                { key: 'b', header: 'Recorded by', render: (r) => r.by ?? '—' },
              ]}
            />
          )}
        </Async>
      </div>
    </Dialog>
  );
}

function EquipmentEditDialog({ equipment: e, onClose, onDone }: { equipment?: Equipment; onClose: () => void; onDone: () => void }) {
  const options = useBusinessOptions();
  const [name, setName] = useState(e?.name ?? '');
  const [kind, setKind] = useState(e?.kind ?? '');
  const [serial, setSerial] = useState(e?.serialNumber ?? '');
  const [branchId, setBranchId] = useState(e?.branchId ?? '');
  const [location, setLocation] = useState(e?.location ?? '');
  const [every, setEvery] = useState(e?.serviceEveryDays ? String(e.serviceEveryDays) : '');
  const [next, setNext] = useState(e?.nextServiceOn ?? '');
  const [active, setActive] = useState(e?.active ?? true);
  const { busy, error, setError, run } = useSubmit();
  useEffect(() => {
    if (!branchId && options.data) setBranchId(options.data.myBranchId);
  }, [options.data, branchId]);
  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (every.trim() && count(every) === null) return setError('Service every: enter a number of days, or leave it empty.');
    if (
      await run(
        () =>
          equipmentApi.save(e?.id ?? null, {
            name: name.trim(),
            kind,
            serialNumber: serial.trim(),
            branchId,
            location: location.trim(),
            serviceEveryDays: every.trim() ? Number(every) : null,
            nextServiceOn: next || null,
            active,
            version: e?.version ?? 0,
          }),
        'name',
        'kind',
        'serialNumber',
        'branchId',
        'location',
        'serviceEveryDays',
        'nextServiceOn',
      )
    ) {
      onDone();
      onClose();
    }
  }
  return (
    <Dialog open onClose={onClose} title={e ? `Change ${e.name}` : 'Add equipment'} footer={<DialogFooter busy={busy} form="equipment-form" label="Save" onClose={onClose} />}>
      <form id="equipment-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Name" value={name} maxLength={80} onChange={(ev) => setName(ev.target.value)} required />
        <div className="grid-2">
          <SelectField label="Kind" value={kind} placeholder="Choose…" options={(options.data?.equipmentKinds ?? []).map((k) => ({ value: k, label: k }))} onChange={(ev) => setKind(ev.target.value)} required />
          <SelectField label="Branch" value={branchId} options={(options.data?.branches ?? []).map((b) => ({ value: b.id, label: b.name }))} onChange={(ev) => setBranchId(ev.target.value)} />
          <TextField label="Serial number (optional)" value={serial} maxLength={60} onChange={(ev) => setSerial(ev.target.value)} />
          <TextField label="Room (optional)" value={location} maxLength={60} onChange={(ev) => setLocation(ev.target.value)} />
          <TextField label="Service every (days, optional)" inputMode="numeric" value={every} onChange={(ev) => setEvery(ev.target.value)} />
          <TextField label="Next service (optional)" type="date" value={next} onChange={(ev) => setNext(ev.target.value)} />
        </div>
        {e && <CheckboxField label="Still in use at the clinic" checked={active} onChange={setActive} />}
      </form>
    </Dialog>
  );
}

