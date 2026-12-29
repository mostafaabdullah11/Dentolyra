import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader } from '../../components/ui/Display';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { businessApi, insuranceApi, manageApi, PERMISSION as P, type Branch, type Company, type PermissionInfo, type PriceItem, type StaffPermissions } from '../../data/business';
import { actionLabel, detailLabel, permissionsLabel } from '../../lib/audit';
import { amountProblem, formatMoney, fromCents, parseMoney } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';
import { ChairsSection } from './ChairsSection';
import { Money, MoneyField, problemOf, useCan, useTab } from './common';
import { formatInstant, refreshClinicInfo } from '../../data/clinicClock';

const TABS = ['prices', 'insurers', 'branches', 'chairs', 'people', 'activity'] as const;
type Tab = (typeof TABS)[number];

export function SettingsPage() {
  const can = useCan();
  const tabs = [
    can(P.pricesManage) && { value: 'prices' as const, label: 'Price list' },
    can(P.insuranceManage) && { value: 'insurers' as const, label: 'Insurers' },
    can(P.settingsManage) && { value: 'branches' as const, label: 'Branches' },
    can(P.settingsManage) && { value: 'chairs' as const, label: 'Chairs' },
    can(P.settingsManage) && { value: 'people' as const, label: 'People and permissions' },
    can(P.settingsManage) && { value: 'activity' as const, label: 'Activity' },
  ].filter(Boolean) as { value: Tab; label: string }[];
  const [tab, setTab] = useTab<Tab>(TABS, tabs[0]?.value ?? 'prices');
  const current = tabs.some((t) => t.value === tab) ? tab : tabs[0]?.value;
  return (
    <>
      <PageHeader title="Practice settings" subtitle="Changes are kept in the activity log." />
      {tabs.length > 1 && (
        <div className="tabs-row">
          <Segmented label="Settings" value={current ?? 'prices'} onChange={setTab} options={tabs} />
        </div>
      )}
      {current === 'prices' && <PricesSection />}
      {current === 'insurers' && <InsurersSection />}
      {current === 'branches' && <BranchesSection />}
      {current === 'chairs' && <ChairsSection />}
      {current === 'people' && <PeopleSection />}
      {current === 'activity' && <ActivitySection />}
    </>
  );
}

function FormFooter({ busy, form, onClose, label = 'Save' }: { busy: boolean; form: string; onClose: () => void; label?: string }) {
  return (
    <>
      <Button variant="secondary" onClick={onClose} disabled={busy}>
        Cancel
      </Button>
      <Button type="submit" form={form} loading={busy}>
        {label}
      </Button>
    </>
  );
}

/* ---------------- Prices ---------------- */

function PricesSection() {
  const state = useAsync(() => manageApi.prices(), [], { keepPrevious: true });
  const [edit, setEdit] = useState<PriceItem | { name: string } | null>(null);
  const [history, setHistory] = useState<PriceItem | null>(null);
  return (
    <>
      <Async state={state} loadingLabel="Loading the price list">
        {(d) => (
          <>
            {d.missing.length > 0 && (
              <Alert tone="warning" title={`${d.missing.length} treatment${d.missing.length === 1 ? '' : 's'} ${d.missing.length === 1 ? 'has' : 'have'} no price`}>
                Finished work without a price cannot be put on an invoice.
                <ul className="chip-list">
                  {d.missing.map((m) => (
                    <li key={m}>
                      <Button size="sm" variant="secondary" icon={<Icon name="plus" size={14} />} onClick={() => setEdit({ name: m })}>
                        {`Set price: ${m}`}
                      </Button>
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
            <Card
              title="Price list"
              subtitle="New invoices use today's price. Issued invoices keep the price they were made with."
              actions={
                <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => setEdit({ name: '' })}>
                  Add price
                </Button>
              }
            >
              <DataTable
                caption="Price list"
                rows={d.items}
                rowKey={(p) => p.id}
                empty={<EmptyState title="No prices yet" compact />}
                columns={[
                  { key: 'n', header: 'Treatment', kind: 'primary', render: (p) => p.name },
                  { key: 'p', header: 'Price', render: (p) => <Money value={p.price} strong /> },
                  { key: 's', header: 'State', render: (p) => (p.active ? <Badge tone="success">In use</Badge> : <Badge>Not used</Badge>) },
                  {
                    key: 'a',
                    header: 'Actions',
                    kind: 'actions',
                    render: (p) => (
                      <div className="row">
                        <Button size="sm" variant="ghost" onClick={() => setEdit(p)}>
                          Change
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setHistory(p)}>
                          History
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
            </Card>
          </>
        )}
      </Async>
      {edit && <PriceDialog item={edit} onClose={() => setEdit(null)} onDone={() => (state.reload(), businessApi.resetOptions())} />}
      {history && <PriceHistoryDialog item={history} onClose={() => setHistory(null)} />}
    </>
  );
}

function PriceDialog({ item, onClose, onDone }: { item: PriceItem | { name: string }; onClose: () => void; onDone: () => void }) {
  const existing = 'id' in item ? item : undefined;
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(existing ? String(existing.price) : '');
  const [active, setActive] = useState(existing?.active ?? true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function submit(e: FormEvent) {
    e.preventDefault();
    const a = amountProblem(price, { allowZero: true });
    if (a) return setError(a);
    setBusy(true);
    try {
      await manageApi.savePrice(existing?.id ?? null, { name: name.trim(), price: fromCents(parseMoney(price)!), active, version: existing?.version ?? 0 });
      toast('Price saved.');
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'name', 'price'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onClose={onClose} title={existing ? `Change ${existing.name}` : 'Add price'} description="Use the same name as the treatment doctors record, so finished work finds its price." footer={<FormFooter busy={busy} form="price-form" onClose={onClose} />}>
      <form id="price-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Treatment" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} required />
        <MoneyField label="Price" value={price} onChange={setPrice} allowZero />
        {existing && <CheckboxField label="In use" checked={active} onChange={setActive} />}
      </form>
    </Dialog>
  );
}

function PriceHistoryDialog({ item, onClose }: { item: PriceItem; onClose: () => void }) {
  const state = useAsync(() => manageApi.priceHistory(item.id), [item.id]);
  return (
    <Dialog open onClose={onClose} title={`Price history: ${item.name}`}>
      <Async state={state} loadingLabel="Loading">
        {(rows) => (
          <DataTable
            caption="Price changes"
            rows={rows}
            rowKey={(r) => String(r.id)}
            empty={<EmptyState title="No changes" compact />}
            columns={[
              { key: 'd', header: 'When', kind: 'time', render: (r) => formatInstant(r.at) },
              { key: 'o', header: 'Before', render: (r) => (r.oldPrice === null ? 'New' : formatMoney(r.oldPrice)) },
              { key: 'n', header: 'After', kind: 'primary', render: (r) => formatMoney(r.newPrice) },
              { key: 'b', header: 'By', render: (r) => r.by ?? '—' },
            ]}
          />
        )}
      </Async>
    </Dialog>
  );
}

/* ---------------- Insurers ---------------- */

function InsurersSection() {
  const state = useAsync(() => insuranceApi.companies(), [], { keepPrevious: true });
  const [edit, setEdit] = useState<Company | 'new' | null>(null);
  return (
    <>
      <Card
        title="Insurance companies"
        subtitle="Payment days decide when a sent claim counts as late."
        actions={
          <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => setEdit('new')}>
            Add insurer
          </Button>
        }
      >
        <Async state={state} loadingLabel="Loading insurers">
          {(rows) => (
            <DataTable
              caption="Insurance companies"
              rows={rows}
              rowKey={(c) => c.id}
              empty={<EmptyState title="No insurers yet" compact />}
              columns={[
                { key: 'n', header: 'Name', kind: 'primary', render: (c) => c.name },
                { key: 'c', header: 'Contact', render: (c) => [c.phone, c.email].filter(Boolean).join(' · ') || '—' },
                { key: 'd', header: 'Pays within', render: (c) => `${c.paymentDays} days` },
                { key: 'p', header: 'Patients', render: (c) => c.patients },
                { key: 'o', header: 'Owes', render: (c) => <Money value={c.owed} /> },
                { key: 's', header: 'State', render: (c) => (c.active ? <Badge tone="success">In use</Badge> : <Badge>Not used</Badge>) },
                {
                  key: 'a',
                  header: 'Actions',
                  kind: 'actions',
                  render: (c) => (
                    <Button size="sm" variant="ghost" onClick={() => setEdit(c)}>
                      Change
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {edit && <CompanyDialog company={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={state.reload} />}
    </>
  );
}

function CompanyDialog({ company, onClose, onDone }: { company?: Company; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(company?.name ?? '');
  const [phone, setPhone] = useState(company?.phone ?? '');
  const [email, setEmail] = useState(company?.email ?? '');
  const [days, setDays] = useState(String(company?.paymentDays ?? 30));
  const [active, setActive] = useState(company?.active ?? true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{1,3}$/.test(days)) return setError('Pays within: a number of days.');
    setBusy(true);
    try {
      await insuranceApi.saveCompany(company?.id ?? null, { name: name.trim(), phone: phone.trim(), email: email.trim(), paymentDays: Number(days), active, version: company?.version ?? 0 });
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'name', 'phone', 'email', 'paymentDays'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onClose={onClose} title={company ? `Change ${company.name}` : 'Add insurer'} footer={<FormFooter busy={busy} form="company-form" onClose={onClose} />}>
      <form id="company-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} required />
        <div className="grid-2">
          <TextField label="Phone (optional)" value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} />
          <TextField label="Email (optional)" type="email" value={email} maxLength={120} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <TextField label="Pays within (days)" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        {company && <CheckboxField label="In use" checked={active} onChange={setActive} />}
      </form>
    </Dialog>
  );
}

/* ---------------- Branches ---------------- */

function BranchesSection() {
  const state = useAsync(() => manageApi.branches(), [], { keepPrevious: true });
  const [edit, setEdit] = useState<Branch | 'new' | null>(null);
  return (
    <>
      <Card
        title="Branches"
        subtitle="Each person, booking, invoice and stock batch belongs to one branch. A branch with staff, coming bookings or stock cannot be closed."
        actions={
          <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => setEdit('new')}>
            Add branch
          </Button>
        }
      >
        <Async state={state} loadingLabel="Loading branches">
          {(rows) => (
            <DataTable
              caption="Branches"
              rows={rows}
              rowKey={(b) => b.id}
              empty={null}
              columns={[
                { key: 'n', header: 'Name', kind: 'primary', render: (b) => b.name },
                { key: 'a', header: 'Address', render: (b) => b.address ?? '—' },
                { key: 'p', header: 'Phone', render: (b) => b.phone ?? '—' },
                { key: 's', header: 'Staff', render: (b) => b.staff },
                { key: 'x', header: 'State', render: (b) => (b.active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>) },
                {
                  key: 'e',
                  header: 'Actions',
                  kind: 'actions',
                  render: (b) => (
                    <Button size="sm" variant="ghost" onClick={() => setEdit(b)}>
                      Change
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {edit && <BranchDialog branch={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={() => (state.reload(), businessApi.resetOptions(), void refreshClinicInfo().catch(() => undefined))} />}
    </>
  );
}

function BranchDialog({ branch, onClose, onDone }: { branch?: Branch; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(branch?.name ?? '');
  const [address, setAddress] = useState(branch?.address ?? '');
  const [phone, setPhone] = useState(branch?.phone ?? '');
  const [active, setActive] = useState(branch?.active ?? true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await manageApi.saveBranch(branch?.id ?? null, { name: name.trim(), address: address.trim(), phone: phone.trim(), active, version: branch?.version ?? 0 });
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'name', 'address', 'phone', 'active'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onClose={onClose} title={branch ? `Change ${branch.name}` : 'Add branch'} footer={<FormFooter busy={busy} form="branch-form" onClose={onClose} />}>
      <form id="branch-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required />
        <TextField label="Address (optional)" value={address} maxLength={200} onChange={(e) => setAddress(e.target.value)} />
        <TextField label="Phone (optional)" type="tel" hint="Patients see the address and the phone on the website, in emails and on prints." value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} />
        {branch && <CheckboxField label="This branch is open" checked={active} onChange={setActive} />}
      </form>
    </Dialog>
  );
}

/* ---------------- People and permissions ---------------- */

function PeopleSection() {
  const state = useAsync(() => manageApi.staff(), [], { keepPrevious: true });
  const [edit, setEdit] = useState<StaffPermissions | null>(null);
  return (
    <>
      <Card title="People and permissions" subtitle="Permissions open business pages only; they never open patient records. The manager always has every business permission and no clinical access. New accounts are made by the clinical lead.">
        <Async state={state} loadingLabel="Loading people">
          {(d) => (
            <DataTable
              caption="Staff permissions"
              rows={d.staff}
              rowKey={(s) => s.id}
              empty={null}
              columns={[
                { key: 'n', header: 'Person', kind: 'primary', render: (s) => (s.active ? s.fullName : <s>{s.fullName}</s>) },
                { key: 'r', header: 'Role', render: (s) => s.role },
                { key: 'b', header: 'Branch', render: (s) => s.branch },
                { key: 'p', header: 'Permissions', render: (s) => (s.role === 'Manager' ? 'All' : `${s.permissions.length}${s.custom ? ' (changed)' : ' (role default)'}`) },
                {
                  key: 'a',
                  header: 'Actions',
                  kind: 'actions',
                  render: (s) => (
                    <Button size="sm" variant="ghost" onClick={() => setEdit(s)}>
                      Change
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {edit && state.data && <PersonDialog person={edit} info={state.data.permissions} onClose={() => setEdit(null)} onDone={state.reload} />}
    </>
  );
}

function PersonDialog({ person, info, onClose, onDone }: { person: StaffPermissions; info: PermissionInfo[]; onClose: () => void; onDone: () => void }) {
  const { session } = useAuth();
  const branches = useAsync(() => manageApi.branches(), []);
  const [branchId, setBranchId] = useState(person.branchId);
  const [chosen, setChosen] = useState<string[]>(person.permissions);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const manager = person.role === 'Manager';
  const self = session?.user.id === person.id;
  const isManager = session?.user.role === 'Manager';
  useEffect(() => setChosen(person.permissions), [person]);
  const groups = [...new Set(info.map((i) => i.group))];
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      // The server stores a set equal to the role defaults as "defaults".
      await manageApi.saveStaff(person.id, branchId, manager ? null : chosen);
      toast(same(chosen, person.permissions) ? 'Saved.' : 'Saved. It applies at once; the person sees changed menus after signing in again.');
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'branchId', 'permissions'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onClose={onClose} wide title={person.fullName} description={`${person.role}${person.branch ? ` · ${person.branch}` : ''}`} footer={<FormFooter busy={busy} form="person-form" onClose={onClose} />}>
      <form id="person-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <SelectField
          label="Branch"
          hint={person.role === 'Doctor' ? 'Bookings from tomorrow on move with the doctor.' : undefined}
          value={branchId}
          options={(branches.data ?? []).filter((b) => b.active || b.id === person.branchId).map((b) => ({ value: b.id, label: b.name }))}
          onChange={(e) => setBranchId(e.target.value)}
        />
        {manager ? (
          <Alert tone="info">A manager always has every business permission and never clinical access.</Alert>
        ) : self && !isManager ? (
          <Alert tone="info">You cannot change your own permissions.</Alert>
        ) : (
          <>
            <div className="row row--between">
              <strong>Permissions</strong>
              <Button size="sm" variant="link" onClick={() => setChosen(person.defaults)}>
                Use the {person.role.toLowerCase()} defaults
              </Button>
            </div>
            {groups.map((g) => (
              <fieldset key={g} className="perm-group">
                <legend>{g}</legend>
                {info
                  .filter((i) => i.group === g)
                  .map((i) => {
                    const locked = !isManager && (i.key === P.settingsManage || i.key === P.payrollManage);
                    return (
                      <CheckboxField
                        key={i.key}
                        label={
                          <span>
                            {i.label}
                            {person.defaults.includes(i.key) && <span className="muted"> · default</span>}
                            <span className="muted block">{i.description}</span>
                          </span>
                        }
                        checked={chosen.includes(i.key)}
                        disabled={locked}
                        onChange={(on) => setChosen(on ? [...chosen, i.key] : chosen.filter((k) => k !== i.key))}
                      />
                    );
                  })}
              </fieldset>
            ))}
          </>
        )}
      </form>
    </Dialog>
  );
}

/* ---------------- Activity ---------------- */

function ActivitySection() {
  const [before, setBefore] = useState<number | undefined>();
  const [pages, setPages] = useState<number[]>([]);
  const state = useAsync(() => manageApi.activity(before), [before], { keepPrevious: true });
  const people = useAsync(() => manageApi.staff(), []);
  const rights = new Map((people.data?.permissions ?? []).map((p) => [p.key, p.label]));
  return (
    <Card title="Activity" subtitle="Who did what with money, stock, pay, settings and permissions. Clinical work is in the clinical audit log.">
      <Async state={state} loadingLabel="Loading activity">
        {(d) => (
          <>
            <DataTable
              caption="Business activity"
              rows={d.items}
              rowKey={(a) => String(a.id)}
              empty={<EmptyState title="No activity yet" compact />}
              columns={[
                { key: 't', header: 'When', kind: 'time', render: (a) => formatInstant(a.at) },
                { key: 'b', header: 'Who', render: (a) => a.by ?? 'System' },
                { key: 'a', header: 'What', kind: 'primary', render: (a) => <span title={a.action}>{actionLabel(a.action)}</span> },
                {
                  key: 'd',
                  header: 'Detail',
                  render: (a) => {
                    const detail = a.action === 'PermissionsChanged' && a.detail ? permissionsLabel(a.detail, rights) : detailLabel(a.detail);
                    const lines = [a.about, detail].filter(Boolean).join('\n');
                    return lines && <span className="pre-line">{lines}</span>; // a card on a phone leaves out what is empty
                  },
                },
              ]}
            />
            {(pages.length > 0 || d.nextBefore !== null) && (
              <div className="row row--between">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pages.length === 0}
                  onClick={() => {
                    const p = [...pages];
                    p.pop();
                    setPages(p);
                    setBefore(p[p.length - 1]);
                  }}
                >
                  Newer
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={d.nextBefore === null}
                  onClick={() => {
                    setPages([...pages, d.nextBefore!]);
                    setBefore(d.nextBefore!);
                  }}
                >
                  Older
                </Button>
              </div>
            )}
          </>
        )}
      </Async>
    </Card>
  );
}
