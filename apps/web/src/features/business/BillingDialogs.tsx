import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Button, buttonClass } from '../../components/ui/Button';
import { RadioChips } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert } from '../../components/ui/Display';
import { CheckboxField, SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { clinicToday } from '../../data/clinicClock';
import { billingApi, insuranceApi, type InvoiceDetail, type Policy } from '../../data/business';
import { ApiError } from '../../lib/api';
import { amountProblem, formatMoney, fromCents, newRequestId, parseMoney, splitCents, toCents } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';
import { MoneyField, problemOf, useBusinessOptions } from './common';

function useFreshId(open: boolean) {
  const [id, setId] = useState(newRequestId);
  useEffect(() => {
    if (open) setId(newRequestId());
  }, [open]);
  return id;
}

/** Records money the patient pays: for one invoice, or as an advance kept as credit. */
export function PaymentDialog({
  open,
  onClose,
  patientId,
  patientName,
  invoice,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  patientName: string;
  invoice?: { id: string; number: string | null; owed: number };
  onDone: () => void;
}) {
  const options = useBusinessOptions();
  const requestId = useFreshId(open);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; number: string }>();

  useEffect(() => {
    if (!open) return;
    setAmount(invoice && invoice.owed > 0 ? String(invoice.owed) : '');
    setMethod('Cash');
    setReference('');
    setNote('');
    setErrors({});
    setDone(undefined);
    // Only when the dialog opens: the invoice reloads after a payment and must not clear the receipt shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const amountError = amountProblem(amount, { maxCents: invoice ? toCents(invoice.owed) : undefined });
    if (amountError || !method) {
      setErrors({ amount: amountError, method: method ? undefined : 'Choose how the patient paid.' });
      return;
    }
    setBusy(true);
    try {
      const r = await billingApi.pay({ patientId, invoiceId: invoice?.id ?? null, amount: fromCents(parseMoney(amount)!), method, reference: reference.trim() || undefined, note: note.trim() || undefined, requestId });
      setDone({ id: r.paymentId, number: r.number });
      onDone();
    } catch (err) {
      setErrors({ amount: err instanceof ApiError ? err.field('amount') : undefined, form: err instanceof ApiError && err.field('amount') ? undefined : problemOf(err, 'method', 'reference', 'invoiceId') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={done ? 'Payment recorded' : invoice ? `Take a payment for ${invoice.number ?? 'this invoice'}` : 'Take an advance payment'}
      description={done ? undefined : invoice ? `${patientName} owes ${formatMoney(invoice.owed)} on this invoice.` : `${patientName}: the money is kept as credit and used on a later invoice.`}
      footer={
        done ? (
          <>
            <Link to={`/print/receipt/${done.id}`} className={buttonClass('secondary')}>
              <Icon name="printer" size={16} /> Print receipt
            </Link>
            <Button onClick={onClose}>Done</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form="payment-form" loading={busy}>
              Record payment
            </Button>
          </>
        )
      }
    >
      {done ? (
        <Alert tone="success" title={`Receipt ${done.number}`}>
          {formatMoney(fromCents(parseMoney(amount) ?? 0))} received by {method.toLowerCase()}.
        </Alert>
      ) : (
        <form id="payment-form" className="stack" onSubmit={submit} noValidate>
          {errors.form && <Alert tone="error">{errors.form}</Alert>}
          <MoneyField label="Amount received" value={amount} onChange={setAmount} error={errors.amount} />
          <RadioChips label="Paid by" options={options.data?.methods ?? ['Cash']} value={method} onChange={setMethod} error={errors.method} />
          {method && method !== 'Cash' && (
            <TextField label="Reference" hint="Card slip, transfer or wallet number (optional)." value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} />
          )}
          <TextareaField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </form>
      )}
    </Dialog>
  );
}

/** Gives money back: from one payment, or from the patient's credit. Kept in the history with its reason. */
export function RefundDialog({
  open,
  onClose,
  patientId,
  payment,
  credit,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  payment?: { id: string; number: string | null; left: number; insurer?: boolean };
  credit: number;
  onDone: () => void;
}) {
  const options = useBusinessOptions();
  const requestId = useFreshId(open);
  const most = payment ? payment.left : credit;
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('Cash');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; number: string }>();

  useEffect(() => {
    if (!open) return;
    setAmount(most > 0 ? String(most) : '');
    setMethod('Cash');
    setReference('');
    setReason('');
    setErrors({});
    setDone(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const amountError = amountProblem(amount, { maxCents: toCents(most) });
    const reasonError = reason.trim().length < 5 ? 'Say why the money goes back.' : undefined;
    if (amountError || reasonError) {
      setErrors({ amount: amountError, reason: reasonError });
      return;
    }
    setBusy(true);
    try {
      const r = await billingApi.refund({ patientId, paymentId: payment?.id ?? null, amount: fromCents(parseMoney(amount)!), method, reference: reference.trim() || undefined, reason: reason.trim(), requestId });
      setDone({ id: r.refundId, number: r.number });
      onDone();
    } catch (err) {
      setErrors({ form: problemOf(err, 'amount', 'reason', 'method', 'paymentId') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={done ? 'Money given back' : payment ? `Give back money from ${payment.number}` : 'Give back credit'}
      description={done ? undefined : `At most ${formatMoney(most)} can be given back${payment ? ' from this payment' : ' from the credit'}. The original payment stays in the history.`}
      footer={
        done ? (
          <>
            <Link to={`/print/receipt/${done.id}`} className={buttonClass('secondary')}>
              <Icon name="printer" size={16} /> Print refund slip
            </Link>
            <Button onClick={onClose}>Done</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form="refund-form" variant="danger" loading={busy} disabled={most <= 0}>
              Give money back
            </Button>
          </>
        )
      }
    >
      {done ? (
        <Alert tone="success" title={`Refund ${done.number}`}>
          The refund is recorded. Hand over the money and the slip.
        </Alert>
      ) : (
        <form id="refund-form" className="stack" onSubmit={submit} noValidate>
          {errors.form && <Alert tone="error">{errors.form}</Alert>}
          <MoneyField label="Amount to give back" value={amount} onChange={setAmount} error={errors.amount} />
          <RadioChips label="Given back by" options={options.data?.methods ?? ['Cash']} value={method} onChange={setMethod} />
          {method !== 'Cash' && <TextField label="Reference (optional)" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} />}
          <TextareaField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} error={errors.reason} required />
        </form>
      )}
    </Dialog>
  );
}

/** Lowers what the patient is charged on an issued invoice. The invoice itself never changes. */
export function CreditNoteDialog({ open, onClose, invoice, onDone }: { open: boolean; onClose: () => void; invoice: InvoiceDetail; onDone: (d: InvoiceDetail) => void }) {
  const requestId = useFreshId(open);
  const most = invoice.balance.owed + invoice.balance.patientPaid;
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setAmount('');
      setReason('');
      setErrors({});
    }
  }, [open]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const amountError = amountProblem(amount, { maxCents: toCents(most) });
    const reasonError = reason.trim().length < 5 ? 'Say why less is charged.' : undefined;
    if (amountError || reasonError) return setErrors({ amount: amountError, reason: reasonError });
    setBusy(true);
    try {
      onDone(await billingApi.creditNote(invoice.id, fromCents(parseMoney(amount)!), reason.trim(), requestId));
      onClose();
    } catch (err) {
      setErrors({ form: problemOf(err, 'amount', 'reason') });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Credit note"
      description={`Takes an amount off the patient's part of ${invoice.number}. At most ${formatMoney(most)}. If it was already paid, the amount becomes the patient's credit.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="credit-note-form" loading={busy}>
            Record credit note
          </Button>
        </>
      }
    >
      <form id="credit-note-form" className="stack" onSubmit={submit} noValidate>
        {errors.form && <Alert tone="error">{errors.form}</Alert>}
        <MoneyField label="Amount to take off" value={amount} onChange={setAmount} error={errors.amount} />
        <TextareaField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} error={errors.reason} required />
      </form>
    </Dialog>
  );
}

export function UseCreditDialog({ open, onClose, invoice, onDone }: { open: boolean; onClose: () => void; invoice: InvoiceDetail; onDone: (d: InvoiceDetail) => void }) {
  const requestId = useFreshId(open);
  const most = Math.min(invoice.credit, invoice.balance.owed);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setAmount(String(most));
      setError(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = amountProblem(amount, { maxCents: toCents(most) });
    if (problem) return setError(problem);
    setBusy(true);
    try {
      onDone(await billingApi.useCredit(invoice.id, fromCents(parseMoney(amount)!), requestId));
      onClose();
    } catch (err) {
      setError(problemOf(err, 'amount'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Use the patient's credit"
      description={`Credit available: ${formatMoney(invoice.credit)}. Owed on this invoice: ${formatMoney(invoice.balance.owed)}.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="use-credit-form" loading={busy}>
            Use credit
          </Button>
        </>
      }
    >
      <form id="use-credit-form" className="stack" onSubmit={submit} noValidate>
        <MoneyField label="Amount of credit to use" value={amount} onChange={setAmount} error={error} />
      </form>
    </Dialog>
  );
}

const nextMonth = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 1 + n, Math.min(d, last)));
  return t.toISOString().slice(0, 10);
};

/** Splits what is owed into dated installments. States (paid, late) follow from the payments. */
export function PlanDialog({ open, onClose, invoice, onDone }: { open: boolean; onClose: () => void; invoice: InvoiceDetail; onDone: (d: InvoiceDetail) => void }) {
  const owedCents = toCents(invoice.balance.owed);
  const [count, setCount] = useState('3');
  const [first, setFirst] = useState(clinicToday());
  const [rows, setRows] = useState<{ dueOn: string; amount: string }[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const build = (n: number, start: string) => splitCents(owedCents, n).map((c, i) => ({ dueOn: nextMonth(start, i), amount: fromCents(c).toFixed(2) }));
  useEffect(() => {
    if (open) {
      setCount('3');
      setFirst(clinicToday());
      setRows(build(3, clinicToday()));
      setError(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const sum = rows.reduce((s, r) => s + (parseMoney(r.amount) ?? 0), 0);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (rows.some((r) => parseMoney(r.amount) === null || parseMoney(r.amount) === 0)) return setError('Every installment needs an amount above zero.');
    if (sum !== owedCents) return setError(`The installments add up to ${formatMoney(fromCents(sum))}, but ${formatMoney(invoice.balance.owed)} is owed.`);
    setBusy(true);
    try {
      onDone(await billingApi.plan(invoice.id, rows.map((r) => ({ dueOn: r.dueOn, amount: fromCents(parseMoney(r.amount)!) }))));
      onClose();
    } catch (err) {
      setError(problemOf(err, 'installments'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={invoice.plan ? 'Replace the payment plan' : 'Payment plan'}
      description={`Split the ${formatMoney(invoice.balance.owed)} still owed into dated parts. Payments are applied to the earliest part first.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="plan-form" loading={busy}>
            Agree plan
          </Button>
        </>
      }
    >
      <form id="plan-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid-2">
          <SelectField
            label="Number of installments"
            value={count}
            options={Array.from({ length: 23 }, (_, i) => ({ value: String(i + 2), label: String(i + 2) }))}
            onChange={(e) => {
              setCount(e.target.value);
              setRows(build(Number(e.target.value), first));
            }}
          />
          <TextField
            label="First payment on"
            type="date"
            value={first}
            min={clinicToday()}
            onChange={(e) => {
              setFirst(e.target.value);
              if (e.target.value) setRows(build(Number(count), e.target.value));
            }}
          />
        </div>
        <table className="table plan-table">
          <caption className="visually-hidden">Installments</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Due on</th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>
                  <input className="input" type="date" aria-label={`Installment ${i + 1} date`} value={r.dueOn} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, dueOn: e.target.value } : x)))} />
                </td>
                <td>
                  <input className="input" inputMode="decimal" aria-label={`Installment ${i + 1} amount`} value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={sum === owedCents ? 'muted' : 'field__error'}>
          Total {formatMoney(fromCents(sum))} of {formatMoney(invoice.balance.owed)}
        </p>
      </form>
    </Dialog>
  );
}

/** Adds or changes a patient's insurance policy. Policies are never deleted: they are switched off. */
export function PolicyDialog({ open, onClose, patientId, policy, onDone }: { open: boolean; onClose: () => void; patientId: string; policy?: Policy; onDone: () => void }) {
  const companies = useAsync(() => (open ? insuranceApi.companies() : Promise.resolve([])), [open]);
  const [companyId, setCompanyId] = useState('');
  const [member, setMember] = useState('');
  const [cover, setCover] = useState('');
  const [limit, setLimit] = useState('');
  const [validTo, setValidTo] = useState('');
  const [active, setActive] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setCompanyId(policy?.companyId ?? '');
    setMember(policy?.memberNumber ?? '');
    setCover(policy ? String(policy.coverPercent) : '');
    setLimit(policy?.yearlyLimit != null ? String(policy.yearlyLimit) : '');
    setValidTo(policy?.validTo ?? '');
    setActive(policy?.active ?? true);
    setError(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const activeCompanies = useMemo(() => (companies.data ?? []).filter((c) => c.active || c.id === policy?.companyId), [companies.data, policy]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const pct = Number(cover);
    if (!companyId) return setError('Choose the insurance company.');
    if (member.trim().length < 2) return setError('Enter the member number from the card.');
    if (!/^\d{1,3}$/.test(cover.trim()) || pct < 1 || pct > 100) return setError('The insurer pays 1 to 100 percent.');
    if (limit.trim() && amountProblem(limit)) return setError(`Yearly limit: ${amountProblem(limit)}`);
    setBusy(true);
    try {
      await insuranceApi.savePolicy(policy?.id ?? null, {
        patientId,
        companyId,
        memberNumber: member.trim(),
        coverPercent: pct,
        yearlyLimit: limit.trim() ? fromCents(parseMoney(limit)!) : null,
        validTo: validTo || null,
        active,
        version: policy?.version ?? 0,
      });
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'companyId', 'memberNumber', 'coverPercent', 'yearlyLimit', 'validTo'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={policy ? 'Change insurance' : 'Add insurance'}
      description="The insurer's share is worked out on each invoice from these details."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="policy-form" loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <form id="policy-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        {companies.status === 'success' && activeCompanies.length === 0 && <Alert tone="warning">No insurance company is set up yet. The manager adds them in Settings.</Alert>}
        <SelectField
          label="Insurance company"
          value={companyId}
          placeholder="Choose…"
          options={activeCompanies.map((c) => ({ value: c.id, label: c.name }))}
          onChange={(e) => setCompanyId(e.target.value)}
          required
        />
        <TextField label="Member number" value={member} onChange={(e) => setMember(e.target.value)} maxLength={40} required />
        <div className="grid-2">
          <TextField label="Insurer pays (%)" inputMode="numeric" value={cover} onChange={(e) => setCover(e.target.value)} required />
          <MoneyField label="Yearly limit (optional)" value={limit} onChange={setLimit} required={false} />
        </div>
        <TextField label="Valid until (optional)" type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
        <CheckboxField label="Policy in use" checked={active} onChange={setActive} />
      </form>
    </Dialog>
  );
}
