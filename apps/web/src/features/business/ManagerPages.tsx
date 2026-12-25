import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Button, buttonClass } from '../../components/ui/Button';
import { RadioChips, Segmented } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader, StatCard } from '../../components/ui/Display';
import { SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { clinicToday } from '../../data/clinicClock';
import { formatDate } from '../../data/dates';
import { manageApi, monthLabel, reportsApi, type Expense, type Overview } from '../../data/business';
import { amountProblem, formatMoney, fromCents, newRequestId, parseMoney } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';
import { BusyHeatmap, MonthBars } from './Charts';
import { Money, MoneyField, MonthNav, problemOf, ReasonDialog, useBase, useBusinessOptions, useTab } from './common';
import { ScrollBox } from '../../components/ui/ScrollBox';

/** Branch filter shown only when the practice has more than one branch. */
function BranchFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const options = useBusinessOptions();
  const branches = options.data?.branches ?? [];
  if (branches.length < 2) return null;
  return (
    <select className="input" aria-label="Branch" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">All branches</option>
      {branches.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </select>
  );
}

/* ---------------- Overview ---------------- */

export function ManagerOverviewPage() {
  const [branchId, setBranchId] = useState('');
  const state = useAsync(() => reportsApi.overview(branchId || undefined), [branchId], { keepPrevious: true });
  return (
    <>
      <PageHeader eyebrow="Practice management" title="Today at the clinic" subtitle="Money, work waiting and anything that needs attention. All amounts in EGP." actions={<BranchFilter value={branchId} onChange={setBranchId} />} />
      <Async state={state} loadingLabel="Loading the overview">
        {(o) => <OverviewBody o={o} />}
      </Async>
    </>
  );
}

function OverviewBody({ o }: { o: Overview }) {
  const base = useBase();
  const a = o.attention;
  type Item = { show: boolean; tone: 'danger' | 'warning' | 'info'; text: ReactNode; to: string; action: string };
  const all: Item[] = [
    { show: a.equipmentOut > 0, tone: 'danger', text: `${a.equipmentOut} piece${a.equipmentOut === 1 ? '' : 's'} of equipment out of service`, to: `${base}/supplies?tab=equipment`, action: 'Equipment' },
    { show: a.stockExpired > 0, tone: 'danger', text: `${a.stockExpired} stock item${a.stockExpired === 1 ? '' : 's'} with expired batches to discard`, to: `${base}/supplies`, action: 'Stock' },
    { show: a.unbilled > 0, tone: 'warning', text: `${a.unbilled} finished treatment${a.unbilled === 1 ? '' : 's'} not billed yet (${formatMoney(a.unbilledAmount)} at list price)`, to: `${base}/billing`, action: 'To bill' },
    { show: a.unpriced > 0, tone: 'warning', text: `${a.unpriced} treatment${a.unpriced === 1 ? '' : 's'} ${a.unpriced === 1 ? 'has' : 'have'} no price, so ${a.unpriced === 1 ? 'it' : 'they'} cannot be billed`, to: `${base}/settings`, action: 'Prices' },
    { show: a.lateInstallments > 0, tone: 'warning', text: `${a.lateInstallments} late installment${a.lateInstallments === 1 ? '' : 's'}, ${formatMoney(a.lateInstallmentsAmount)}`, to: `${base}/billing?tab=plans`, action: 'Installments' },
    { show: a.claimsToSend > 0, tone: 'info', text: `${a.claimsToSend} insurance claim${a.claimsToSend === 1 ? '' : 's'} to send`, to: `${base}/insurance?tab=toSend`, action: 'Claims' },
    { show: a.claimsLate > 0, tone: 'warning', text: `${a.claimsLate} insurer payment${a.claimsLate === 1 ? '' : 's'} late`, to: `${base}/insurance?tab=late`, action: 'Claims' },
    { show: a.labLate > 0, tone: 'warning', text: `${a.labLate} lab order${a.labLate === 1 ? '' : 's'} late`, to: `${base}/supplies?tab=lab`, action: 'Lab work' },
    { show: a.sporeTests > 0, tone: 'info', text: `${a.sporeTests} spore test result${a.sporeTests === 1 ? '' : 's'} to record`, to: `${base}/supplies?tab=sterilization`, action: 'Sterilisation' },
    { show: a.stockLow > 0, tone: 'info', text: `${a.stockLow} stock item${a.stockLow === 1 ? '' : 's'} running low`, to: `${base}/supplies`, action: 'Stock' },
    { show: a.stockExpiring > 0, tone: 'info', text: `${a.stockExpiring} stock item${a.stockExpiring === 1 ? '' : 's'} expire${a.stockExpiring === 1 ? 's' : ''} within 60 days`, to: `${base}/supplies`, action: 'Stock' },
    { show: a.equipmentService > 0, tone: 'info', text: `${a.equipmentService} service visit${a.equipmentService === 1 ? '' : 's'} due soon or overdue`, to: `${base}/supplies?tab=equipment`, action: 'Equipment' },
    { show: a.forgottenClockOuts > 0, tone: 'info', text: `${a.forgottenClockOuts} forgotten clock-out${a.forgottenClockOuts === 1 ? '' : 's'}`, to: `${base}/team-pay`, action: 'Hours' },
  ];
  const items = all.filter((i) => i.show);
  return (
    <>
      <div className="stats">
        <StatCard label="Received today" value={formatMoney(o.received)} icon="wallet" />
        <StatCard label="Received this month" value={formatMoney(o.receivedMonth)} hint={`Charged this month ${formatMoney(o.chargedMonth)}`} />
        <StatCard label="Patients owe" value={formatMoney(o.owed)} hint={o.credit > 0 ? `Credit held ${formatMoney(o.credit)}` : undefined} />
        <StatCard label="Insurers owe" value={formatMoney(o.insurerOwed)} icon="shield" />
      </div>
      <div className="grid-main">
        <Card title="Needs attention" subtitle={items.length === 0 ? undefined : 'Most urgent first.'}>
          {items.length === 0 ? (
            <EmptyState title="Nothing needs attention" icon="check" compact bare />
          ) : (
            <ul className="attention-list">
              {items.map((i, n) => (
                <li key={n}>
                  <Badge tone={i.tone}>{i.tone === 'danger' ? 'Now' : i.tone === 'warning' ? 'Soon' : 'Check'}</Badge>
                  <span>{i.text}</span>
                  <Link to={i.to}>{i.action}</Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Appointments today">
          <DayFlow day={o.appointments} atWork={o.atWork} />
        </Card>
      </div>
    </>
  );
}

/**
 * Today's booked visits as one bar that fills from left to right as the day goes: finished, with the doctor, waiting,
 * still expected, and did not come. Darker means further along (one hue, validated as an ordinal ramp in both themes).
 * The list under it says the same in words and numbers, so the colours are never needed to read it.
 */
function DayFlow({ day, atWork }: { day: Overview['appointments']; atWork: number }) {
  const expected = Math.max(0, day.booked - day.waiting - day.withDoctor - day.completed - day.noShow);
  const parts = [
    { key: 'done', label: 'Finished', count: day.completed },
    { key: 'doctor', label: 'With the doctor', count: day.withDoctor },
    { key: 'waiting', label: 'Waiting', count: day.waiting },
    { key: 'expected', label: 'Expected', count: expected },
    { key: 'missed', label: 'Did not come', count: day.noShow },
  ];
  return (
    <div className="day-flow">
      <div className="day-flow__head">
        <p className="day-flow__big">
          <strong>{day.booked}</strong>
          <span>Booked</span>
        </p>
        <p className="day-flow__big day-flow__big--small">
          <strong>{atWork}</strong>
          <span>Staff at work</span>
        </p>
      </div>
      {day.booked > 0 && (
        <div className="day-flow__bar" aria-hidden="true">
          {parts.filter((p) => p.count > 0).map((p) => (
            <span key={p.key} className={`day-flow__part day-flow__part--${p.key}`} style={{ flexGrow: p.count }} title={`${p.label}: ${p.count}`} />
          ))}
        </div>
      )}
      <ul className="day-flow__legend">
        {parts.map((p) => (
          <li key={p.key} className={p.count ? undefined : 'is-zero'}>
            <i className={`day-flow__part--${p.key}`} aria-hidden="true" />
            <span>{p.label}</span>
            <b>{p.count}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- Expenses ---------------- */

export function ExpensesPage() {
  const [month, setMonth] = useState(clinicToday().slice(0, 7));
  const state = useAsync(() => manageApi.expenses(month), [month], { keepPrevious: true });
  const [adding, setAdding] = useState(false);
  const [cancel, setCancel] = useState<Expense | null>(null);
  const toast = useToast();
  return (
    <>
      <PageHeader
        eyebrow="Expenses"
        title="Clinic expenses"
        subtitle="Rent, supplies, salaries paid outside payroll and other costs. A wrong entry is cancelled with a reason, never deleted."
        actions={
          <Button icon={<Icon name="plus" size={18} />} onClick={() => setAdding(true)}>
            Add expense
          </Button>
        }
      />
      <div className="tabs-row">
        <MonthNav month={month} onChange={setMonth} label={monthLabel} />
      </div>
      <Async state={state} loadingLabel="Loading expenses">
        {(d) => (
          <>
            <div className="stats">
              <StatCard label={`Spent in ${monthLabel(d.month)}`} value={formatMoney(d.total)} icon="receipt" />
              {d.categories.slice(0, 3).map((c) => (
                <StatCard key={c.category} label={c.category} value={formatMoney(c.total)} />
              ))}
            </div>
            <Card title="Expenses">
              <DataTable
                caption="Expenses this month"
                rows={d.items}
                rowKey={(e) => e.id}
                empty={<EmptyState title="No expenses this month" compact />}
                columns={[
                  { key: 'n', header: 'Number', kind: 'primary', render: (e) => (e.cancelled ? <s>{e.number}</s> : e.number) },
                  { key: 'd', header: 'Paid on', render: (e) => formatDate(e.paidOn) },
                  { key: 'c', header: 'Category', render: (e) => e.category },
                  { key: 'w', header: 'What', render: (e) => `${e.description}${e.paidTo ? ` · ${e.paidTo}` : ''}` },
                  { key: 'a', header: 'Amount', render: (e) => <Money value={e.amount} /> },
                  { key: 'm', header: 'Method', render: (e) => e.method },
                  { key: 'b', header: 'By', render: (e) => e.recordedBy ?? '—' },
                  {
                    key: 'x',
                    header: 'Actions',
                    kind: 'actions',
                    render: (e) =>
                      e.cancelled ? (
                        <span className="muted" title={e.cancelled.reason}>
                          Cancelled {formatDate(e.cancelled.on)}
                        </span>
                      ) : (
                        <Button size="sm" variant="ghost" onClick={() => setCancel(e)}>
                          Cancel
                        </Button>
                      ),
                  },
                ]}
              />
            </Card>
          </>
        )}
      </Async>
      {adding && <ExpenseDialog onClose={() => setAdding(false)} onDone={state.reload} />}
      <ReasonDialog
        open={cancel !== null}
        onClose={() => setCancel(null)}
        title={`Cancel expense ${cancel?.number ?? ''}`}
        description="It stays in the list as cancelled and no longer counts."
        confirmLabel="Cancel expense"
        danger
        onConfirm={async (reason) => {
          await manageApi.cancelExpense(cancel!.id, reason);
          toast('Expense cancelled.');
          state.reload();
        }}
      />
    </>
  );
}

function ExpenseDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const options = useBusinessOptions();
  const toast = useToast();
  const [requestId] = useState(newRequestId);
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [paidTo, setPaidTo] = useState('');
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(clinicToday());
  const [method, setMethod] = useState('Cash');
  const [reference, setReference] = useState('');
  const [branchId, setBranchId] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!category || description.trim().length < 2) return setError('Choose a category and say what it was for.');
    const problem = amountProblem(amount);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      const r = await manageApi.addExpense({ category, description: description.trim(), paidTo: paidTo.trim(), amount: fromCents(parseMoney(amount)!), paidOn, method, reference: reference.trim(), branchId: branchId || null, requestId });
      toast(`Expense ${r.number} recorded.`);
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'category', 'description', 'paidTo', 'amount', 'paidOn', 'method', 'reference', 'branchId'));
    } finally {
      setBusy(false);
    }
  }
  const branches = options.data?.branches ?? [];
  return (
    <Dialog
      open
      onClose={onClose}
      title="Add expense"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="expense-form" loading={busy}>
            Save expense
          </Button>
        </>
      }
    >
      <form id="expense-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <SelectField label="Category" value={category} placeholder="Choose…" options={(options.data?.expenseCategories ?? []).map((c) => ({ value: c, label: c }))} onChange={(e) => setCategory(e.target.value)} required />
        <TextField label="What for" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} required />
        <div className="grid-2">
          <MoneyField label="Amount" value={amount} onChange={setAmount} />
          <TextField label="Paid on" type="date" max={clinicToday()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} required />
          <TextField label="Paid to (optional)" value={paidTo} maxLength={120} onChange={(e) => setPaidTo(e.target.value)} />
          <TextField label="Reference (optional)" hint="Invoice or receipt number." value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} />
        </div>
        <RadioChips label="Paid by" options={options.data?.methods ?? ['Cash']} value={method} onChange={setMethod} />
        {branches.length > 1 && (
          <SelectField label="Branch" value={branchId} options={[{ value: '', label: 'My branch' }, ...branches.map((b) => ({ value: b.id, label: b.name }))]} onChange={(e) => setBranchId(e.target.value)} />
        )}
      </form>
    </Dialog>
  );
}

/* ---------------- Reports ---------------- */

const SECTIONS = ['finance', 'owed', 'operations'] as const;
type Section = (typeof SECTIONS)[number];

function monthStart(d: string) {
  return `${d.slice(0, 7)}-01`;
}
function shiftMonth(d: string, n: number) {
  const [y, m] = d.split('-').map(Number) as [number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return t.toISOString().slice(0, 10);
}
function lastDay(first: string) {
  const t = new Date(`${shiftMonth(first, 1)}T12:00:00Z`);
  t.setUTCDate(0);
  return t.toISOString().slice(0, 10);
}

export function ReportsPage() {
  const [section, setSection] = useTab<Section>(SECTIONS, 'finance');
  const today = clinicToday();
  const [range, setRange] = useState({ from: monthStart(today), to: today });
  const [branchId, setBranchId] = useState('');
  const presets = [
    { label: 'This month', from: monthStart(today), to: today },
    { label: 'Last month', from: shiftMonth(monthStart(today), -1), to: lastDay(shiftMonth(monthStart(today), -1)) },
    { label: 'Last 6 months', from: shiftMonth(monthStart(today), -5), to: today },
    { label: 'This year', from: `${today.slice(0, 4)}-01-01`, to: today },
  ];
  return (
    <>
      <PageHeader eyebrow="Reports" title="Reports" subtitle="Money is counted when it is received or paid (cash basis). Exports are recorded in the activity log." actions={<BranchFilter value={branchId} onChange={setBranchId} />} />
      <div className="tabs-row">
        <Segmented
          label="Report"
          value={section}
          onChange={setSection}
          options={[
            { value: 'finance', label: 'Money' },
            { value: 'owed', label: 'Who owes' },
            { value: 'operations', label: 'Clinic activity' },
          ]}
        />
      </div>
      {section !== 'owed' && (
        <Card>
          <div className="row row--end">
            <TextField label="From" type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
            <TextField label="To" type="date" value={range.to} min={range.from} max={today} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
            {presets.map((p) => (
              <Button key={p.label} size="sm" variant={range.from === p.from && range.to === p.to ? 'primary' : 'secondary'} onClick={() => setRange({ from: p.from, to: p.to })}>
                {p.label}
              </Button>
            ))}
          </div>
        </Card>
      )}
      {section === 'finance' && <FinanceReportView from={range.from} to={range.to} branchId={branchId} />}
      {section === 'owed' && <OwedReportView branchId={branchId} />}
      {section === 'operations' && <OperationsReportView from={range.from} to={range.to} branchId={branchId} />}
    </>
  );
}

function ExportLink({ kind, from, to, branchId, children }: { kind: 'ledger' | 'expenses' | 'receivables'; from: string; to: string; branchId: string; children: ReactNode }) {
  return (
    <a className={buttonClass('secondary', 'sm')} href={reportsApi.exportUrl(kind, from, to, branchId || undefined)} download>
      <Icon name="download" size={14} /> {children}
    </a>
  );
}

function FinanceReportView({ from, to, branchId }: { from: string; to: string; branchId: string }) {
  const state = useAsync(() => reportsApi.finance(from, to, branchId || undefined), [from, to, branchId], { keepPrevious: true });
  return (
    <Async state={state} loadingLabel="Loading the money report">
      {(r) => (
        <>
          <div className="stats">
            <StatCard label="Received" value={formatMoney(r.received)} hint={r.fromInsurers ? `${formatMoney(r.fromInsurers)} from insurers` : undefined} icon="wallet" />
            <StatCard label="Spent" value={formatMoney(r.expenses + r.payroll)} hint={`Expenses ${formatMoney(r.expenses)} · pay ${formatMoney(r.payroll)}`} icon="receipt" />
            <StatCard label="Result" value={formatMoney(r.result)} hint="Received minus spent" />
            <StatCard label="Charged" value={formatMoney(r.charged)} hint={r.corrections ? `Invoices ${formatMoney(r.invoiced)} · corrections ${formatMoney(r.corrections)}` : undefined} />
          </div>
          <Card title="Per month" subtitle="Charged = invoices minus corrections. Spent = expenses plus pay paid out." actions={<ExportLink kind="ledger" from={from} to={to} branchId={branchId}>Money history (CSV)</ExportLink>}>
            <MonthBars rows={r.months} />
          </Card>
          <div className="grid-2">
            <Card title="Received by method">
              <SimpleTable caption="Received by method" rows={r.methods.map((m) => [m.method, formatMoney(m.total)])} head={['Method', 'Net received']} />
            </Card>
            <Card title="Expenses by category" actions={<ExportLink kind="expenses" from={from} to={to} branchId={branchId}>Expenses (CSV)</ExportLink>}>
              <SimpleTable caption="Expenses by category" rows={r.categories.map((c) => [c.category, formatMoney(c.total)])} head={['Category', 'Spent']} />
            </Card>
            <Card title="By doctor" subtitle="Received = money paid on each doctor's invoice lines (the commission base).">
              <SimpleTable caption="Money by doctor" rows={r.doctors.map((d) => [d.name, formatMoney(d.charged), formatMoney(d.received)])} head={['Doctor', 'Charged', 'Received']} />
            </Card>
            <Card title="Most billed work" subtitle={r.discounts ? `Discounts given: ${formatMoney(r.discounts)}` : undefined}>
              <SimpleTable caption="Most billed work" rows={r.work.map((w) => [w.description, String(w.quantity), formatMoney(w.total)])} head={['Work', 'Times', 'Total']} />
            </Card>
          </div>
        </>
      )}
    </Async>
  );
}

function SimpleTable({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  if (rows.length === 0) return <p className="muted">Nothing in this period.</p>;
  return (
    <ScrollBox label={caption}>
      <table className="table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollBox>
  );
}

function OwedReportView({ branchId }: { branchId: string }) {
  const base = useBase();
  const state = useAsync(() => reportsApi.receivables(branchId || undefined), [branchId], { keepPrevious: true });
  const today = clinicToday();
  return (
    <Async state={state} loadingLabel="Loading who owes">
      {(r) => (
        <>
          <Card title="Patients who owe" subtitle="By the age of the oldest unpaid invoice." actions={<ExportLink kind="receivables" from={today} to={today} branchId={branchId}>Who owes (CSV)</ExportLink>}>
            <DataTable
              caption="Patients who owe"
              rows={r.patients}
              rowKey={(p) => p.id}
              empty={<EmptyState title="Nobody owes anything" icon="check" compact />}
              columns={[
                { key: 'n', header: 'Patient', kind: 'primary', render: (p) => <Link to={`${base}/billing/patients/${p.id}`}>{p.name}</Link> },
                { key: 'p', header: 'Phone', render: (p) => p.phone },
                { key: 'a', header: 'Up to 30 days', render: (p) => (p.days30 ? formatMoney(p.days30) : '—') },
                { key: 'b', header: '31–60', render: (p) => (p.days60 ? formatMoney(p.days60) : '—') },
                { key: 'c', header: '61–90', render: (p) => (p.days90 ? formatMoney(p.days90) : '—') },
                { key: 'd', header: 'Older', render: (p) => (p.older ? <strong>{formatMoney(p.older)}</strong> : '—') },
                { key: 't', header: 'Total', render: (p) => <Money value={p.total} strong /> },
              ]}
            />
          </Card>
          <Card title="Insurers who owe">
            <SimpleTable caption="Insurers who owe" rows={r.insurers.map((i) => [i.company, formatMoney(i.days30), formatMoney(i.days60), formatMoney(i.days90), formatMoney(i.older), formatMoney(i.total)])} head={['Insurer', 'Up to 30 days', '31–60', '61–90', 'Older', 'Total']} />
          </Card>
        </>
      )}
    </Async>
  );
}

function OperationsReportView({ from, to, branchId }: { from: string; to: string; branchId: string }) {
  const state = useAsync(() => reportsApi.operations(from, to, branchId || undefined), [from, to, branchId], { keepPrevious: true });
  const minutes = (m: number | null) => (m === null ? '—' : `${Math.round(m)} min`);
  return (
    <Async state={state} loadingLabel="Loading clinic activity">
      {(r) => (
        <>
          <div className="stats">
            <StatCard label="Appointments" value={r.appointments} hint={`${r.completed} finished · ${r.cancelled} cancelled · ${r.online} booked online`} icon="calendar" />
            <StatCard label="Did not come" value={r.noShowRate === null ? '—' : `${r.noShowRate}%`} hint={`${r.noShow} of the past appointments`} />
            <StatCard label="Waiting time" value={minutes(r.wait.median)} hint={r.wait.measured ? `Middle value of ${r.wait.measured}; 9 in 10 waited at most ${minutes(r.wait.p90)}` : 'Not measured yet'} icon="clock" />
            <StatCard label="New patients" value={r.newPatients} hint={r.visit.median !== null ? `Visits take about ${minutes(r.visit.median)}` : undefined} icon="users" />
          </div>
          <Card title="When the clinic is busy" subtitle="Bookings by weekday and hour, cancelled ones left out.">
            <BusyHeatmap cells={r.busy} />
          </Card>
          <div className="grid-2">
            <Card title="Doctors' time" subtitle="Booked hours against the hours in their weekly schedule, minus time off.">
              <SimpleTable caption="Doctor time use" rows={r.doctors.map((d) => [d.name, String(d.appointments), `${d.bookedHours} h`, `${d.openHours} h`, d.used === null ? '—' : `${d.used}%`])} head={['Doctor', 'Visits', 'Booked', 'Open', 'Used']} />
            </Card>
            <Card title="Services">
              <SimpleTable caption="Services booked" rows={r.services.map((s) => [s.service, String(s.count)])} head={['Service', 'Booked']} />
            </Card>
            <Card title="Labs" subtitle="Work back in this period.">
              <SimpleTable caption="Labs" rows={r.labs.map((l) => [l.lab, String(l.count), `${l.onTime} of ${l.count}`, String(l.returns)])} head={['Lab', 'Back', 'On time', 'Sent back']} />
            </Card>
            <Card title="Sterilisation">
              <p>
                {r.sterilization.cycles} cycle{r.sterilization.cycles === 1 ? '' : 's'}, {r.sterilization.failed === 0 ? 'none failed.' : <strong>{r.sterilization.failed} failed.</strong>}
              </p>
            </Card>
          </div>
        </>
      )}
    </Async>
  );
}

