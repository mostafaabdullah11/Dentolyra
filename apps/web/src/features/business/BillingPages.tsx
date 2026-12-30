import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, buttonClass } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader, StatCard } from '../../components/ui/Display';
import { CheckboxField, SearchField, SelectField, TextareaField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { clinicToday } from '../../data/clinicClock';
import { addDays, formatDate, formatTime } from '../../data/dates';
import {
  billingApi,
  businessApi,
  CLAIM_STATE,
  ENTRY_LABEL,
  INVOICE_STATE,
  PERMISSION as P,
  type Account,
  type EntryRow,
  type InvoiceDetail,
  type InvoiceRow,
  type LineInput,
  type Policy,
} from '../../data/business';
import { ApiError, errorMessage } from '../../lib/api';
import { formatMoney, fromCents, parseMoney } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';
import { CreditNoteDialog, PaymentDialog, PlanDialog, PolicyDialog, RefundDialog, UseCreditDialog } from './BillingDialogs';
import { Facts, Money, PatientPicker, ReasonDialog, useBase, useBusinessOptions, useCan, useTab } from './common';
import { ScrollBox } from '../../components/ui/ScrollBox';

const lateText = (d: string) => (d < clinicToday() ? `${formatDate(d)} · late` : formatDate(d));

function InvoiceTable({ rows, base, caption, showPatient = true }: { rows: InvoiceRow[]; base: string; caption: string; showPatient?: boolean }) {
  return (
    <DataTable
      caption={caption}
      rows={rows}
      rowKey={(r) => r.id}
      empty={<EmptyState title="No invoices here" compact />}
      columns={[
        { key: 'n', header: 'Invoice', kind: 'primary', render: (r) => <Link className="nowrap" to={`${base}/billing/invoices/${r.id}`}>{r.number ?? 'Draft'}</Link> },
        { key: 'd', header: 'Date', render: (r) => <span className="nowrap">{formatDate(r.date)}</span> },
        ...(showPatient ? [{ key: 'p', header: 'Patient', render: (r: InvoiceRow) => <Link to={`${base}/billing/patients/${r.patient.id}`}>{r.patient.fullName}</Link> }] : []),
        { key: 'w', header: 'Work', render: (r) => <span className="muted">{r.summary || '—'}</span> },
        { key: 't', header: 'Total', render: (r) => <Money value={r.total} /> },
        { key: 'o', header: 'Patient owes', render: (r) => (r.owed > 0 ? <Money value={r.owed} strong /> : '—') },
        { key: 's', header: 'State', render: (r) => <Badge tone={INVOICE_STATE[r.status].tone}>{INVOICE_STATE[r.status].label}</Badge> },
      ]}
    />
  );
}

const TABS = ['bill', 'open', 'drafts', 'all', 'plans', 'day'] as const;
type Tab = (typeof TABS)[number];

/** Reception's money desk: work waiting for an invoice, open invoices, installments and today's money. */
export function BillingPage() {
  const base = useBase();
  const navigate = useNavigate();
  const can = useCan();
  const [tab, setTab] = useTab<Tab>(TABS, 'bill');
  return (
    <>
      <PageHeader title="Billing and payments" subtitle={`All amounts in EGP. Finished visits from the billing start date appear under “To bill”.`} />
      <Card title="Open a patient's account" subtitle="Invoices, payments, credit and insurance for one patient.">
        <PatientPicker onPick={(p) => navigate(`${base}/billing/patients/${p.id}`)} />
      </Card>
      <div className="tabs-row">
        <Segmented
          label="Billing lists"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'bill', label: 'To bill' },
            { value: 'open', label: 'Unpaid' },
            { value: 'drafts', label: 'Drafts' },
            { value: 'all', label: 'All invoices' },
            { value: 'plans', label: 'Installments' },
            { value: 'day', label: "Day's money" },
          ]}
        />
      </div>
      {tab === 'bill' && <ToBill base={base} canInvoice={can(P.billingInvoice)} />}
      {(tab === 'open' || tab === 'drafts' || tab === 'all') && <InvoiceList key={tab} show={tab === 'drafts' ? 'draft' : tab} base={base} />}
      {tab === 'plans' && <Installments base={base} />}
      {tab === 'day' && <DaySheet base={base} />}
    </>
  );
}

function ToBill({ base, canInvoice }: { base: string; canInvoice: boolean }) {
  const state = useAsync(() => billingApi.unbilled(), []);
  return (
    <Card title="Finished work to bill" subtitle={canInvoice ? 'Open the account to make the invoice.' : 'You can see this list; making invoices needs the invoice permission.'}>
      <Async state={state} loadingLabel="Loading finished work">
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState title="Nothing waiting" body="All finished work is on an invoice." icon="check" compact />
          ) : (
            <DataTable
              caption="Patients with finished work to bill"
              rows={rows}
              rowKey={(r) => r.patient.id}
              empty={null}
              columns={[
                { key: 'p', header: 'Patient', kind: 'primary', render: (r) => <Link to={`${base}/billing/patients/${r.patient.id}`}>{r.patient.fullName}</Link> },
                { key: 'c', header: 'File number', render: (r) => r.patient.code },
                { key: 'w', header: 'Work', render: (r) => `${r.work.length} item${r.work.length === 1 ? '' : 's'}${r.work.some((w) => w.price === null) ? ' · price missing' : ''}` },
                { key: 'd', header: 'Last done', render: (r) => formatDate(r.lastDoneOn) },
                { key: 't', header: 'At list price', render: (r) => <Money value={r.total} /> },
                { key: 'open', header: 'Actions', kind: 'actions', render: (r) => (
                  <Link className="btn btn--secondary btn--sm" to={`${base}/billing/patients/${r.patient.id}`}>Open account</Link>
                ) },
              ]}
            />
          )
        }
      </Async>
    </Card>
  );
}

function InvoiceList({ show, base }: { show: string; base: string }) {
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const [skip, setSkip] = useState(0);
  useEffect(() => {
    const t = window.setTimeout(() => {
      setQuery(term.trim());
      setSkip(0);
    }, 300);
    return () => window.clearTimeout(t);
  }, [term]);
  const state = useAsync(() => billingApi.invoices(show, query, skip), [show, query, skip], { keepPrevious: true });
  return (
    <Card
      title={show === 'open' ? 'Invoices with money owed' : show === 'draft' ? 'Draft invoices' : 'All invoices'}
      actions={<SearchField label="Search invoices" value={term} onChange={setTerm} placeholder="Number, patient or file" />}
    >
      <Async state={state} loadingLabel="Loading invoices">
        {(data) => (
          <>
            <InvoiceTable rows={data.items} base={base} caption="Invoices" />
            {(skip > 0 || data.more) && (
              <div className="row row--between">
                <Button variant="secondary" size="sm" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - 50))}>
                  Newer
                </Button>
                <Button variant="secondary" size="sm" disabled={!data.more} onClick={() => setSkip(skip + 50)}>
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

function Installments({ base }: { base: string }) {
  const state = useAsync(() => billingApi.installments(), []);
  return (
    <Card title="Installments late or due this week" subtitle="Call the patient or take the payment on the invoice.">
      <Async state={state} loadingLabel="Loading installments">
        {(rows) => (
          <DataTable
            caption="Installments due"
            rows={rows}
            rowKey={(r) => `${r.invoiceId}-${r.number}`}
            empty={<EmptyState title="Nothing due this week" icon="check" compact />}
            columns={[
              { key: 'p', header: 'Patient', kind: 'primary', render: (r) => <Link to={`${base}/billing/patients/${r.patientId}`}>{r.patientName}</Link> },
              { key: 'ph', header: 'Phone', render: (r) => <a href={`tel:${r.phone}`}>{r.phone}</a> },
              { key: 'i', header: 'Invoice', render: (r) => <Link className="nowrap" to={`${base}/billing/invoices/${r.invoiceId}`}>{r.invoiceNumber}</Link> },
              { key: 'n', header: 'Part', render: (r) => `${r.number} of ${r.of}` },
              { key: 'd', header: 'Due', render: (r) => (r.overdue ? <Badge tone="danger">{lateText(r.dueOn)}</Badge> : formatDate(r.dueOn)) },
              { key: 'l', header: 'Left to pay', render: (r) => <Money value={r.left} strong /> },
            ]}
          />
        )}
      </Async>
    </Card>
  );
}

function DaySheet({ base }: { base: string }) {
  const [date, setDate] = useState(clinicToday());
  const state = useAsync(() => billingApi.day(date), [date]);
  return (
    <Card
      title="Money of the day"
      subtitle="What came in and went back, by method: what should be in the drawer and the card machine."
      actions={
        <div className="row">
          <Button variant="secondary" size="sm" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">
            ‹
          </Button>
          <input className="input input--date" type="date" aria-label="Day" value={date} max={clinicToday()} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <Button variant="secondary" size="sm" onClick={() => setDate(addDays(date, 1))} disabled={date >= clinicToday()} aria-label="Next day">
            ›
          </Button>
        </div>
      }
    >
      <Async state={state} loadingLabel="Loading the day">
        {(d) => (
          <div className="stack">
            <div className="stats">
              <StatCard label="Net for the day" value={formatMoney(d.total)} icon="wallet" />
              {d.methods.map((m) => (
                <StatCard key={m.method} label={m.method} value={formatMoney(m.net)} hint={m.givenBack > 0 ? `${formatMoney(m.taken)} in · ${formatMoney(m.givenBack)} back` : undefined} />
              ))}
            </div>
            <DataTable
              caption="Money in and out on this day"
              rows={d.entries}
              rowKey={(r) => r.entry.id}
              empty={<EmptyState title="No money recorded on this day" compact />}
              columns={[
                { key: 't', header: 'Time', kind: 'time', render: (r) => r.entry.time },
                { key: 'n', header: 'Number', kind: 'primary', render: (r) => (r.entry.number ? <Link className="nowrap" to={`/print/receipt/${r.entry.id}`}>{r.entry.number}</Link> : '—') },
                { key: 'p', header: 'Patient', render: (r) => <Link to={`${base}/billing/patients/${r.patient.id}`}>{r.patient.fullName}</Link> },
                { key: 'k', header: 'What', render: (r) => ENTRY_LABEL[r.entry.kind] },
                { key: 'm', header: 'Method', render: (r) => r.entry.method },
                { key: 'a', header: 'Amount', render: (r) => <Money value={r.entry.cash} signed /> },
                { key: 'b', header: 'By', render: (r) => r.entry.by ?? '—' },
              ]}
            />
          </div>
        )}
      </Async>
    </Card>
  );
}

/* ---------------- One patient's account ---------------- */

export function PatientAccountPage() {
  const { patientId = '' } = useParams();
  const state = useAsync(() => billingApi.account(patientId), [patientId], { keepPrevious: true });
  return (
    <Async state={state} loadingLabel="Loading the account">
      {(a) => <AccountView account={a} reload={state.reload} />}
    </Async>
  );
}

function AccountView({ account: a, reload }: { account: Account; reload: () => void }) {
  const base = useBase();
  const can = useCan();
  const toast = useToast();
  const navigate = useNavigate();
  const [paying, setPaying] = useState(false);
  const [refund, setRefund] = useState<{ id: string; number: string | null; left: number } | 'credit' | null>(null);
  const [policy, setPolicy] = useState<Policy | 'new' | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [free, setFree] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pricedIds = a.unbilled.filter((w) => w.price !== null).map((w) => w.stepId);

  async function createInvoice() {
    setBusy(true);
    setError(undefined);
    try {
      const d = await billingApi.create(a.patient.id, chosen);
      navigate(`${base}/billing/invoices/${d.id}`);
    } catch (err) {
      setError(errorMessage(err));
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Patient account"
        title={a.patient.fullName}
        subtitle={`${a.patient.code} · ${a.patient.phone}`}
        actions={
          <div className="row">
            {can(P.billingCollect) && (
              <Button icon={<Icon name="wallet" size={18} />} onClick={() => setPaying(true)}>
                Advance payment
              </Button>
            )}
            {can(P.billingRefund) && a.balance.credit > 0 && (
              <Button variant="secondary" onClick={() => setRefund('credit')}>
                Give back credit
              </Button>
            )}
          </div>
        }
      />
      <div className="stats">
        <StatCard label="Patient owes" value={formatMoney(a.balance.owed)} icon="wallet" />
        <StatCard label="Insurer owes" value={formatMoney(a.balance.insurerOwed)} icon="shield" />
        <StatCard label="Credit" value={formatMoney(a.balance.credit)} hint={a.balance.credit > 0 ? 'Paid in advance or given back on a correction.' : undefined} icon="check" />
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="grid-main">
        <div className="stack">
          <Card
            title="Finished work to bill"
            subtitle="Signed visits only, at today's list price."
            actions={
              can(P.billingInvoice) && (
                <Button size="sm" disabled={chosen.length === 0} loading={busy} onClick={createInvoice}>
                  Make invoice ({chosen.length})
                </Button>
              )
            }
          >
            {a.unbilled.length === 0 ? (
              <EmptyState title="Nothing to bill" compact bare />
            ) : (
              <ul className="work-list">
                {a.unbilled.map((w) => (
                  <li key={w.stepId}>
                    {can(P.billingInvoice) && w.price !== null ? (
                      <CheckboxField
                        label={`${w.procedure}${w.tooth ? ` · tooth ${w.tooth}` : ''}`}
                        checked={chosen.includes(w.stepId)}
                        onChange={(on) => setChosen(on ? [...chosen, w.stepId] : chosen.filter((x) => x !== w.stepId))}
                      />
                    ) : (
                      <strong>
                        {w.procedure}
                        {w.tooth ? ` · tooth ${w.tooth}` : ''}
                      </strong>
                    )}
                    <span className="muted">
                      {formatDate(w.doneOn)} · {w.doctorName}
                    </span>
                    <span>{w.price === null ? <Badge tone="warning">No price yet</Badge> : <Money value={w.price} />}</span>
                    {can(P.billingPrice) && (
                      <Button variant="link" size="sm" onClick={() => setFree(w.stepId)}>
                        Not charged
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {can(P.billingInvoice) && pricedIds.length > 1 && (
              <Button variant="link" size="sm" onClick={() => setChosen(chosen.length === pricedIds.length ? [] : pricedIds)}>
                {chosen.length === pricedIds.length ? 'Choose none' : 'Choose all'}
              </Button>
            )}
          </Card>
          <Card title="Invoices">
            <InvoiceTable rows={a.invoices} base={base} caption="Invoices of this patient" showPatient={false} />
          </Card>
          <Card title="Money history" subtitle="Every amount stays in the history. Corrections are new lines, never edits.">
            <History
              rows={a.entries}
              base={base}
              onRefund={can(P.billingRefund) ? (r) => setRefund({ id: r.entry.id, number: r.entry.number, left: r.entry.cash - r.refunded }) : undefined}
            />
          </Card>
        </div>
        <div className="stack">
          <Card
            title="Insurance"
            actions={
              can(P.insuranceClaims) && (
                <Button size="sm" variant="secondary" onClick={() => setPolicy('new')}>
                  Add
                </Button>
              )
            }
          >
            {a.policies.length === 0 ? (
              <p className="muted">No insurance recorded.</p>
            ) : (
              <ul className="plain-list">
                {a.policies.map((p) => (
                  <li key={p.id}>
                    <div className="row row--between">
                      <strong>{p.company}</strong>
                      {p.valid ? <Badge tone="success">Valid</Badge> : <Badge tone="neutral">{p.active ? 'Expired' : 'Not in use'}</Badge>}
                    </div>
                    <Facts
                      items={[
                        ['Member', p.memberNumber],
                        ['Pays', `${p.coverPercent}%`],
                        ['Yearly limit', p.yearlyLimit === null ? 'None' : `${formatMoney(p.limitLeft)} left of ${formatMoney(p.yearlyLimit)}`],
                        ['Valid until', p.validTo ? formatDate(p.validTo) : 'No end date'],
                      ]}
                    />
                    {can(P.insuranceClaims) && (
                      <Button size="sm" variant="link" onClick={() => setPolicy(p)}>
                        Change
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      <PaymentDialog open={paying} onClose={() => setPaying(false)} patientId={a.patient.id} patientName={a.patient.fullName} onDone={reload} />
      <RefundDialog
        open={refund !== null}
        onClose={() => setRefund(null)}
        patientId={a.patient.id}
        payment={refund && refund !== 'credit' ? refund : undefined}
        credit={a.balance.credit}
        onDone={reload}
      />
      <PolicyDialog open={policy !== null} onClose={() => setPolicy(null)} patientId={a.patient.id} policy={policy && policy !== 'new' ? policy : undefined} onDone={reload} />
      <ReasonDialog
        open={free !== null}
        onClose={() => setFree(null)}
        title="Do not charge this work"
        description="It leaves the list of work to bill. The reason is kept."
        confirmLabel="Not charged"
        minLength={5}
        onConfirm={async (reason) => {
          await billingApi.noCharge(free!, reason);
          toast('Marked as not charged.');
          reload();
        }}
      />
    </>
  );
}

function History({ rows, base, onRefund, oneInvoice }: { rows: EntryRow[]; base: string; onRefund?: (r: EntryRow) => void; oneInvoice?: boolean }) {
  return (
    <DataTable
      caption="Money history"
      rows={rows}
      rowKey={(r) => r.entry.id}
      empty={<EmptyState title="No money recorded yet" compact />}
      columns={[
        { key: 'd', header: 'Date', kind: 'time', render: (r) => (
          <>
            {formatDate(r.entry.date)}
            <span className="muted block">{formatTime(r.entry.time)}</span>
          </>
        ) },
        {
          key: 'k',
          header: 'What',
          kind: 'primary',
          render: (r) => (
            <span>
              {ENTRY_LABEL[r.entry.kind]}
              {r.entry.number && (
                <>
                  {' '}
                  <Link className="nowrap" to={`/print/receipt/${r.entry.id}`}>{r.entry.number}</Link>
                </>
              )}
              {r.entry.reason && <span className="muted block">{r.entry.reason}</span>}
            </span>
          ),
        },
        ...(oneInvoice ? [] : [{ key: 'i', header: 'Invoice', render: (r: EntryRow) => (r.entry.invoiceId ? <Link className="nowrap" to={`${base}/billing/invoices/${r.entry.invoiceId}`}>{r.entry.invoiceNumber}</Link> : '—') }]),
        {
          key: 'c',
          header: 'Money',
          render: (r) =>
            r.entry.cash !== 0 ? (
              <span>
                <Money value={r.entry.cash} signed /> {r.entry.method && <span className="muted">{r.entry.method}</span>}
                {r.refunded > 0 && <span className="muted block">{formatMoney(r.refunded)} given back</span>}
              </span>
            ) : (
              '—'
            ),
        },
        { key: 'o', header: 'Owed change', render: (r) => (r.entry.owed !== 0 ? <Money value={r.entry.owed} signed /> : '—') },
        { key: 'b', header: 'By', render: (r) => r.entry.by ?? '—' },
        ...(onRefund && rows.some((r) => r.entry.kind === 'Payment' && r.entry.cash - r.refunded > 0)
          ? [
              {
                key: 'a',
                header: 'Actions',
                kind: 'actions' as const,
                render: (r: EntryRow) =>
                  r.entry.kind === 'Payment' && r.entry.cash - r.refunded > 0 ? (
                    <Button size="sm" variant="ghost" onClick={() => onRefund(r)}>
                      Give back
                    </Button>
                  ) : null,
              },
            ]
          : []),
      ]}
    />
  );
}

/* ---------------- One invoice ---------------- */

export function InvoicePage() {
  const { invoiceId = '' } = useParams();
  const state = useAsync(() => billingApi.invoice(invoiceId), [invoiceId], { keepPrevious: true });
  const [fresh, setFresh] = useState<InvoiceDetail>();
  useEffect(() => setFresh(undefined), [invoiceId]);
  return (
    <Async state={state} loadingLabel="Loading the invoice">
      {(d) => {
        const inv = fresh && fresh.id === d.id && fresh.version >= d.version ? fresh : d;
        return inv.status === 'Draft' ? <DraftEditor invoice={inv} onSaved={setFresh} reload={state.reload} /> : <IssuedInvoice invoice={inv} onChanged={setFresh} reload={state.reload} />;
      }}
    </Async>
  );
}

interface EditLine {
  key: string;
  id?: string;
  description: string;
  tooth: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  covered: boolean;
  doctorId: string;
  priceItemId: string | null;
  stepId: string | null;
}

const toEdit = (d: InvoiceDetail): EditLine[] =>
  d.lines.map((l) => ({
    key: l.id,
    id: l.id,
    description: l.description,
    tooth: l.tooth ? String(l.tooth) : '',
    quantity: String(l.quantity),
    unitPrice: l.unitPrice.toFixed(2),
    discount: l.discount ? l.discount.toFixed(2) : '',
    covered: l.covered,
    doctorId: l.doctorId ?? '',
    priceItemId: l.priceItemId,
    stepId: l.stepId,
  }));

const lineCents = (l: EditLine) => {
  const q = Number(l.quantity) || 0;
  return q * (parseMoney(l.unitPrice) ?? 0) - (l.discount.trim() ? (parseMoney(l.discount) ?? 0) : 0);
};

function DraftEditor({ invoice, onSaved, reload }: { invoice: InvoiceDetail; onSaved: (d: InvoiceDetail) => void; reload: () => void }) {
  const base = useBase();
  const can = useCan();
  const toast = useToast();
  const navigate = useNavigate();
  const options = useBusinessOptions();
  const prices = useAsync(() => businessApi.prices(), []);
  const account = useAsync(() => billingApi.account(invoice.patient.id), [invoice.patient.id]);
  const [lines, setLines] = useState<EditLine[]>(() => toEdit(invoice));
  const [note, setNote] = useState(invoice.note ?? '');
  const [policyId, setPolicyId] = useState(invoice.policy?.id ?? '');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | 'issue' | 'delete' | null>(null);
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState('');
  const freePrice = can(P.billingPrice);
  const editable = can(P.billingInvoice);

  useEffect(() => {
    setLines(toEdit(invoice));
    setNote(invoice.note ?? '');
    setPolicyId(invoice.policy?.id ?? '');
    setDirty(false);
  }, [invoice]);

  const change = (key: string, patch: Partial<EditLine>) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setDirty(true);
  };
  const total = lines.reduce((s, l) => s + lineCents(l), 0);
  const validPolicies = (account.data?.policies ?? []).filter((p) => p.valid);

  function addLine(value: string) {
    if (!value) return;
    const item = prices.data?.find((p) => p.id === value);
    setLines((ls) => [
      ...ls,
      {
        key: crypto.randomUUID(),
        description: item?.name ?? '',
        tooth: '',
        quantity: '1',
        unitPrice: item ? item.price.toFixed(2) : '',
        discount: '',
        covered: true,
        doctorId: '',
        priceItemId: item?.id ?? null,
        stepId: null,
      },
    ]);
    setAdding('');
    setDirty(true);
  }

  function payload(): LineInput[] | string {
    for (const [i, l] of lines.entries()) {
      const n = `Line ${i + 1}`;
      if (!l.description.trim()) return `${n}: say what it is for.`;
      if (!/^\d{1,3}$/.test(l.quantity) || Number(l.quantity) < 1 || Number(l.quantity) > 100) return `${n}: the number must be 1 to 100.`;
      if (parseMoney(l.unitPrice) === null) return `${n}: enter a price like 250 or 250.50.`;
      if (l.discount.trim() && parseMoney(l.discount) === null) return `${n}: enter the discount like 50 or 50.25.`;
      if (lineCents(l) < 0) return `${n}: the discount cannot be more than the line itself.`;
      if (l.tooth && !/^[1-8][1-8]$/.test(l.tooth)) return `${n}: use an FDI tooth number such as 36.`;
    }
    return lines.map((l) => ({
      id: l.id,
      description: l.description.trim(),
      tooth: l.tooth ? Number(l.tooth) : null,
      quantity: Number(l.quantity),
      unitPrice: fromCents(parseMoney(l.unitPrice)!),
      discount: l.discount.trim() ? fromCents(parseMoney(l.discount)!) : 0,
      covered: l.covered,
      doctorId: l.doctorId || null,
      priceItemId: l.priceItemId,
      stepId: l.stepId,
    }));
  }

  async function save(): Promise<InvoiceDetail | null> {
    const body = payload();
    if (typeof body === 'string') {
      setError(body);
      return null;
    }
    const d = await billingApi.save(invoice.id, { version: invoice.version, note: note.trim(), policyId: policyId || null, lines: body });
    onSaved(d);
    setDirty(false);
    return d;
  }

  async function run(kind: 'save' | 'issue') {
    setBusy(kind);
    setError(undefined);
    try {
      const saved = dirty ? await save() : invoice;
      if (!saved) return;
      if (kind === 'issue') {
        if (saved.lines.length === 0) {
          setError('Add at least one line.');
          return;
        }
        const d = await billingApi.issue(saved.id, saved.version);
        toast(`Invoice ${d.number} issued.`);
        onSaved(d);
      } else toast('Draft saved.');
    } catch (err) {
      setError(err instanceof ApiError && err.field('lines') ? `${err.message} ${Object.values(err.body?.errors ?? {}).flat().join(' ')}` : errorMessage(err));
      if (err instanceof ApiError && err.status === 409) reload();
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!window.confirm('Delete this draft? The work goes back to the list to bill.')) return;
    setBusy('delete');
    try {
      await billingApi.remove(invoice.id);
      toast('Draft deleted.');
      navigate(`${base}/billing/patients/${invoice.patient.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Draft invoice"
        title={invoice.patient.fullName}
        subtitle={
          <>
            <Link to={`${base}/billing/patients/${invoice.patient.id}`}>{invoice.patient.code} · account</Link> · {invoice.branch} · started by {invoice.createdBy ?? '—'}
          </>
        }
        actions={
          editable && (
            <div className="row">
              <Button variant="ghost" onClick={remove} loading={busy === 'delete'} icon={<Icon name="trash" size={16} />}>
                Delete draft
              </Button>
              <Button variant="secondary" onClick={() => run('save')} loading={busy === 'save'} disabled={!dirty}>
                Save draft
              </Button>
              <Button onClick={() => run('issue')} loading={busy === 'issue'}>
                Issue invoice
              </Button>
            </div>
          )
        }
      />
      {error && <Alert tone="error">{error}</Alert>}
      {!freePrice && editable && <Alert tone="info">You can use list prices. Another price or a discount needs the manager.</Alert>}
      <Card title="Lines" subtitle="Issued invoices can no longer change: check the lines before issuing.">
        <ScrollBox label="Invoice lines">
          <table className="table invoice-edit">
            <caption className="visually-hidden">Invoice lines</caption>
            <thead>
              <tr>
                <th scope="col">Work</th>
                <th scope="col">Tooth</th>
                <th scope="col">Qty</th>
                <th scope="col">Price</th>
                <th scope="col">Discount</th>
                <th scope="col">Doctor</th>
                {policyId && <th scope="col">Insured</th>}
                <th scope="col">Line total</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const locked = !editable || (!freePrice && l.priceItemId !== null);
                return (
                  <tr key={l.key}>
                    <td>
                      <input className="input" aria-label={`Line ${i + 1} work`} value={l.description} maxLength={200} disabled={!editable || !!l.stepId} onChange={(e) => change(l.key, { description: e.target.value })} />
                    </td>
                    <td>
                      <input className="input input--xs" aria-label={`Line ${i + 1} tooth`} inputMode="numeric" value={l.tooth} disabled={!editable || !!l.stepId} onChange={(e) => change(l.key, { tooth: e.target.value })} />
                    </td>
                    <td>
                      <input className="input input--xs" aria-label={`Line ${i + 1} quantity`} inputMode="numeric" value={l.quantity} disabled={locked} onChange={(e) => change(l.key, { quantity: e.target.value })} />
                    </td>
                    <td>
                      <input className="input input--sm" aria-label={`Line ${i + 1} price`} inputMode="decimal" value={l.unitPrice} disabled={locked || (!freePrice && l.priceItemId === null)} onChange={(e) => change(l.key, { unitPrice: e.target.value })} />
                    </td>
                    <td>
                      <input className="input input--sm" aria-label={`Line ${i + 1} discount`} inputMode="decimal" value={l.discount} disabled={!editable || !freePrice} onChange={(e) => change(l.key, { discount: e.target.value })} />
                    </td>
                    <td>
                      <select className="input" aria-label={`Line ${i + 1} doctor`} value={l.doctorId} disabled={!editable || !!l.stepId} onChange={(e) => change(l.key, { doctorId: e.target.value })}>
                        <option value="">—</option>
                        {(options.data?.doctors ?? []).map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    {policyId && (
                      <td>
                        <input type="checkbox" aria-label={`Line ${i + 1} insured`} checked={l.covered} disabled={!editable} onChange={(e) => change(l.key, { covered: e.target.checked })} />
                      </td>
                    )}
                    <td className="num">
                      {formatMoney(fromCents(lineCents(l)))}
                      {editable && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove line ${i + 1}`}
                          onClick={() => {
                            setLines(lines.filter((x) => x.key !== l.key));
                            setDirty(true);
                          }}
                        >
                          <Icon name="trash" size={16} />
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollBox>
        {lines.length === 0 && <p className="muted">No lines yet.</p>}
        {editable && (
          <div className="row">
            <SelectField
              label="Add from the price list"
              value={adding}
              placeholder="Choose an item…"
              options={[...(prices.data ?? []).map((p) => ({ value: p.id, label: `${p.name} · ${formatMoney(p.price)}` })), ...(freePrice ? [{ value: 'free', label: 'Other (type it)' }] : [])]}
              onChange={(e) => addLine(e.target.value)}
            />
          </div>
        )}
      </Card>
      <div className="grid-2">
        <Card title="Insurance">
          {validPolicies.length === 0 ? (
            <p className="muted">No valid insurance: the patient pays the whole invoice.</p>
          ) : (
            <SelectField
              label="Bill part to the insurer"
              value={policyId}
              disabled={!editable}
              options={[{ value: '', label: 'No insurance on this invoice' }, ...validPolicies.map((p) => ({ value: p.id, label: `${p.company} · ${p.coverPercent}%${p.limitLeft !== null ? ` · ${formatMoney(p.limitLeft)} left this year` : ''}` }))]}
              onChange={(e) => {
                setPolicyId(e.target.value);
                setDirty(true);
              }}
            />
          )}
          <TextareaField label="Note on the invoice (optional)" value={note} disabled={!editable} maxLength={300} onChange={(e) => (setNote(e.target.value), setDirty(true))} />
        </Card>
        <Card title="Totals">
          <Facts
            items={[
              ['Total', <Money key="t" value={fromCents(total)} strong />],
              ['Insurer share', dirty ? <span className="muted">Worked out when saved</span> : <Money value={invoice.insurerShare} />],
              ['Patient share', dirty ? <span className="muted">Worked out when saved</span> : <Money value={invoice.patientShare} strong />],
            ]}
          />
          {dirty && <p className="field__hint">Unsaved changes. Issuing saves them first.</p>}
        </Card>
      </div>
    </>
  );
}

function IssuedInvoice({ invoice: d, onChanged, reload }: { invoice: InvoiceDetail; onChanged: (d: InvoiceDetail) => void; reload: () => void }) {
  const base = useBase();
  const can = useCan();
  const toast = useToast();
  const [dialog, setDialog] = useState<'pay' | 'credit' | 'note' | 'cancel' | 'plan' | 'endPlan' | null>(null);
  const [refund, setRefund] = useState<{ id: string; number: string | null; left: number } | null>(null);
  const voided = d.status === 'Void';
  const refresh = () => {
    reload();
  };
  const state = INVOICE_STATE[d.status];
  const owed = d.balance.owed;
  const showDiscount = useMemo(() => d.lines.some((l) => l.discount > 0), [d.lines]);

  return (
    <>
      <PageHeader
        eyebrow={`Invoice ${d.number}`}
        title={d.patient.fullName}
        subtitle={
          <>
            <Link to={`${base}/billing/patients/${d.patient.id}`}>{d.patient.code} · account</Link> · {formatDate(d.date)} · {d.branch} · issued by {d.issuedBy ?? '—'}
          </>
        }
        actions={
          <div className="row">
            <Badge tone={state.tone}>{state.label}</Badge>
            <Link to={`/print/invoice/${d.id}`} className={buttonClass('secondary')}>
              <Icon name="printer" size={16} /> Print
            </Link>
            {!voided && can(P.billingCollect) && owed > 0 && <Button onClick={() => setDialog('pay')}>Take payment</Button>}
          </div>
        }
      />
      {d.cancelled && (
        <Alert tone="warning" title={`Cancelled on ${formatDate(d.cancelled.on)} by ${d.cancelled.by ?? '—'}`}>
          {d.cancelled.reason}. Anything paid became the patient's credit.
        </Alert>
      )}
      <div className="stats">
        <StatCard label="Total" value={formatMoney(d.total)} />
        <StatCard label="Patient still owes" value={formatMoney(owed)} icon="wallet" />
        <StatCard label="Insurer still owes" value={formatMoney(d.balance.insurerOwed)} icon="shield" />
        <StatCard label="Paid so far" value={formatMoney(d.balance.patientPaid + d.balance.insurerPaid)} hint={d.balance.insurerPaid > 0 ? `${formatMoney(d.balance.insurerPaid)} by the insurer` : undefined} />
      </div>
      <div className="grid-main">
        <div className="stack">
          <Card title="Lines">
            <DataTable
              caption="Invoice lines"
              rows={d.lines}
              rowKey={(l) => l.id}
              empty={null}
              columns={[
                { key: 'w', header: 'Work', kind: 'primary', render: (l) => `${l.description}${l.tooth ? ` · tooth ${l.tooth}` : ''}` },
                { key: 'q', header: 'Qty', render: (l) => l.quantity },
                { key: 'p', header: 'Price', render: (l) => <Money value={l.unitPrice} /> },
                ...(showDiscount ? [{ key: 'x', header: 'Discount', render: (l: InvoiceDetail['lines'][number]) => (l.discount ? <Money value={l.discount} /> : '—') }] : []),
                { key: 'd', header: 'Doctor', render: (l) => l.doctor ?? '—' },
                ...(d.policy ? [{ key: 'i', header: 'Insurer', render: (l: InvoiceDetail['lines'][number]) => (l.covered ? <Money value={l.insurerShare} /> : 'Not covered') }] : []),
                { key: 't', header: 'Total', render: (l) => <Money value={l.total} strong /> },
              ]}
            />
            <Facts
              items={[
                ['Total', <Money key="t" value={d.total} strong />],
                ...(d.policy ? ([[`Insurer (${d.policy.company}, ${d.policy.coverPercent}%)`, <Money key="i" value={d.insurerShare} />]] as [string, ReactNode][]) : []),
                ['Patient share', <Money key="p" value={d.patientShare} strong />],
              ]}
            />
            {d.note && <p className="muted">Note: {d.note}</p>}
          </Card>
          <Card title="Money on this invoice">
            <History rows={d.entries} base={base} oneInvoice onRefund={can(P.billingRefund) && !voided ? (r) => setRefund({ id: r.entry.id, number: r.entry.number, left: r.entry.cash - r.refunded }) : undefined} />
          </Card>
        </div>
        <div className="stack">
          {!voided && (
            <Card title="Actions">
              <div className="stack stack--sm">
                {can(P.billingCollect) && d.credit > 0 && owed > 0 && (
                  <Button variant="secondary" onClick={() => setDialog('credit')}>
                    Use credit ({formatMoney(d.credit)})
                  </Button>
                )}
                {can(P.billingCollect) && owed > 0 && (
                  <Button variant="secondary" onClick={() => setDialog('plan')}>
                    {d.plan ? 'Replace payment plan' : 'Payment plan'}
                  </Button>
                )}
                {can(P.billingAdjust) && d.balance.owed + d.balance.patientPaid > 0 && (
                  <Button variant="secondary" onClick={() => setDialog('note')}>
                    Credit note (charge less)
                  </Button>
                )}
                {can(P.billingAdjust) && (
                  <Button variant="danger" onClick={() => setDialog('cancel')} disabled={d.balance.insurerPaid > 0} title={d.balance.insurerPaid > 0 ? 'The insurer has paid: give that back first.' : undefined}>
                    Cancel invoice
                  </Button>
                )}
                {!can(P.billingCollect, P.billingAdjust) && <p className="muted">You can view this invoice.</p>}
              </div>
            </Card>
          )}
          {d.plan && (
            <Card
              title="Payment plan"
              subtitle={`Agreed ${formatDate(d.plan.agreedOn)} for ${formatMoney(d.plan.amount)}`}
              actions={
                can(P.billingCollect) && (
                  <Button variant="link" size="sm" onClick={() => setDialog('endPlan')}>
                    End plan
                  </Button>
                )
              }
            >
              <ul className="plain-list">
                {d.plan.installments.map((i) => (
                  <li key={i.id} className="row row--between">
                    <span>
                      {i.number}. {formatDate(i.dueOn)}
                    </span>
                    <span>
                      <Money value={i.amount} />{' '}
                      <Badge tone={i.state === 'Paid' ? 'success' : i.state === 'Overdue' ? 'danger' : i.state === 'PartlyPaid' ? 'info' : 'neutral'}>
                        {i.state === 'PartlyPaid' ? `${formatMoney(i.left)} left` : i.state === 'Overdue' ? 'Late' : i.state}
                      </Badge>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {d.claim && (
            <Card title="Insurance claim">
              <p>
                <Link to={`${base}/insurance?claim=${d.claim.id}`}>{d.claim.number}</Link> <Badge tone={CLAIM_STATE[d.claim.status].tone}>{CLAIM_STATE[d.claim.status].label}</Badge>
              </p>
            </Card>
          )}
        </div>
      </div>
      <PaymentDialog open={dialog === 'pay'} onClose={() => setDialog(null)} patientId={d.patient.id} patientName={d.patient.fullName} invoice={{ id: d.id, number: d.number, owed }} onDone={refresh} />
      <UseCreditDialog open={dialog === 'credit'} onClose={() => setDialog(null)} invoice={d} onDone={(x) => (onChanged(x), toast('Credit used.'))} />
      <CreditNoteDialog open={dialog === 'note'} onClose={() => setDialog(null)} invoice={d} onDone={(x) => (onChanged(x), toast('Credit note recorded.'))} />
      <PlanDialog open={dialog === 'plan'} onClose={() => setDialog(null)} invoice={d} onDone={(x) => (onChanged(x), toast('Payment plan agreed.'))} />
      <RefundDialog open={refund !== null} onClose={() => setRefund(null)} patientId={d.patient.id} payment={refund ?? undefined} credit={d.credit} onDone={refresh} />
      <ReasonDialog
        open={dialog === 'cancel'}
        onClose={() => setDialog(null)}
        title={`Cancel invoice ${d.number}`}
        description="The invoice stays in the history as cancelled. Its work can be billed again, any open claim is cancelled and anything the patient paid becomes credit."
        confirmLabel="Cancel invoice"
        danger
        minLength={5}
        onConfirm={async (reason) => {
          onChanged(await billingApi.cancel(d.id, reason));
          toast('Invoice cancelled.');
        }}
      />
      <ReasonDialog
        open={dialog === 'endPlan'}
        onClose={() => setDialog(null)}
        title="End the payment plan"
        description="What is owed stays owed; it is no longer split into installments."
        confirmLabel="End plan"
        onConfirm={async (reason) => {
          onChanged(await billingApi.endPlan(d.id, reason));
          toast('Payment plan ended.');
        }}
      />
    </>
  );
}

/** Small dialog to choose a patient, then open their account (used from Reception's lists). */
export function OpenAccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const base = useBase();
  const navigate = useNavigate();
  return (
    <Dialog open={open} onClose={onClose} title="Open a patient's account">
      <PatientPicker autoFocus onPick={(p) => navigate(`${base}/billing/patients/${p.id}`)} />
    </Dialog>
  );
}

