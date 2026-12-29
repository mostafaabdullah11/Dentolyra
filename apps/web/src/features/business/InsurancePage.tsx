import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button } from '../../components/ui/Button';
import { RadioChips, Segmented } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader } from '../../components/ui/Display';
import { SearchField, TextareaField, TextField } from '../../components/ui/Field';
import { Async, EmptyState, LoadingState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { clinicToday, formatInstant } from '../../data/clinicClock';
import { formatDate } from '../../data/dates';
import { CLAIM_STATE, insuranceApi, PERMISSION as P, type Claim, type ClaimDetail } from '../../data/business';
import { formatMoney, fromCents, newRequestId, parseMoney, amountProblem, toCents } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';
import { Facts, Money, MoneyField, problemOf, useBase, useBusinessOptions, useCan, useTab } from './common';

const SHOW = ['open', 'toSend', 'waiting', 'late', 'closed', 'all'] as const;
type Show = (typeof SHOW)[number];

/** Claims to insurers: what to send, what is waiting for an answer or money, and what is late. No electronic sending. */
export function InsurancePage() {
  const base = useBase();
  const [show, setShow] = useTab<Show>(SHOW, 'open');
  const [params, setParams] = useSearchParams();
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(term.trim()), 300);
    return () => window.clearTimeout(t);
  }, [term]);
  const state = useAsync(() => insuranceApi.claims(show, query), [show, query], { keepPrevious: true });
  const open = params.get('claim');
  const setOpen = (id: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (id) n.set('claim', id);
        else n.delete('claim');
        return n;
      },
      { replace: true },
    );
  return (
    <>
      <PageHeader title="Insurance claims" subtitle="A claim is made when an invoice with an insurer share is issued. Send it on paper or by email, then record the answer and the money here." />
      <div className="tabs-row">
        <Segmented
          label="Claims"
          value={show}
          onChange={setShow}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'toSend', label: 'To send' },
            { value: 'waiting', label: 'Waiting' },
            { value: 'late', label: 'Late' },
            { value: 'closed', label: 'Finished' },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>
      <Card actions={<SearchField label="Search claims" value={term} onChange={setTerm} placeholder="Claim, invoice, reference or patient" />} title="Claims">
        <Async state={state} loadingLabel="Loading claims">
          {(data) => (
            <DataTable
              caption="Insurance claims"
              rows={data.items}
              rowKey={(c) => c.id}
              empty={<EmptyState title="No claims here" compact />}
              columns={[
                {
                  key: 'n',
                  header: 'Claim and invoice',
                  kind: 'primary',
                  render: (c) => (
                    <>
                      <Button variant="link" onClick={() => setOpen(c.id)}>
                        {c.number}
                      </Button>
                      <Link className="nowrap block muted" to={`${base}/billing/invoices/${c.invoiceId}`}>
                        {c.invoiceNumber}
                      </Link>
                    </>
                  ),
                },
                {
                  key: 'p',
                  header: 'Patient and insurer',
                  render: (c) => (
                    <>
                      <Link to={`${base}/billing/patients/${c.patient.id}`}>{c.patient.fullName}</Link>
                      <span className="muted block">{c.company}</span>
                    </>
                  ),
                },
                { key: 'a', header: 'Claimed', render: (c) => <Money value={c.amount} /> },
                { key: 'o', header: 'Still owed', render: (c) => (c.owed > 0 ? <Money value={c.owed} strong /> : '—') },
                { key: 'd', header: 'Pay by', render: (c) => (c.dueOn ? c.late ? <Badge tone="danger">{formatDate(c.dueOn)} · late</Badge> : formatDate(c.dueOn) : '—') },
                { key: 's', header: 'State', render: (c) => <Badge tone={CLAIM_STATE[c.status].tone}>{CLAIM_STATE[c.status].label}</Badge> },
              ]}
            />
          )}
        </Async>
      </Card>
      {open && <ClaimDialog id={open} onClose={() => setOpen(null)} onChanged={state.reload} />}
    </>
  );
}

type Step = 'sent' | 'answer' | 'payment' | 'shortfall' | null;

function ClaimDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const state = useAsync(() => insuranceApi.claim(id), [id], { keepPrevious: true });
  const [detail, setDetail] = useState<ClaimDetail>();
  const [step, setStep] = useState<Step>(null);
  const can = useCan();
  const d = detail && detail.claim.id === id ? detail : state.data;
  const updated = (x: ClaimDetail) => {
    setDetail(x);
    setStep(null);
    onChanged();
  };
  return (
    <Dialog open onClose={onClose} wide title={d ? `Claim ${d.claim.number}` : 'Claim'} description={d ? `${d.claim.patient.fullName} · ${d.claim.company} · member ${d.claim.memberNumber}` : undefined}>
      {!d ? (
        state.status === 'error' ? <Alert tone="error">{problemOf(state.error)}</Alert> : <LoadingState label="Loading the claim" rows={3} />
      ) : (
        <div className="stack">
          <div className="row">
            <Badge tone={CLAIM_STATE[d.claim.status].tone}>{CLAIM_STATE[d.claim.status].label}</Badge>
            {d.claim.late && <Badge tone="danger">Payment late</Badge>}
          </div>
          <Facts
            items={[
              ['Claimed', <Money key="a" value={d.claim.amount} strong />],
              ['Approved', d.claim.approved === null ? '—' : <Money value={d.claim.approved} />],
              ['Paid by insurer', <Money key="p" value={d.claim.paid} />],
              ['Insurer still owes', <Money key="o" value={d.claim.owed} strong />],
              ['Sent', d.claim.sentOn ? formatDate(d.claim.sentOn) : 'Not yet'],
              ['Reference', d.claim.reference ?? '—'],
            ]}
          />
          {step === null && can(P.insuranceClaims) && d.claim.status !== 'Closed' && d.claim.status !== 'Cancelled' && (
            <div className="row">
              <Button variant={d.claim.status === 'ToSend' ? 'primary' : 'secondary'} onClick={() => setStep('sent')}>
                {d.claim.status === 'ToSend' ? 'Mark as sent' : 'Sent again'}
              </Button>
              {d.claim.status !== 'ToSend' && (
                <Button variant={d.claim.status === 'Sent' ? 'primary' : 'secondary'} onClick={() => setStep('answer')}>
                  Record answer
                </Button>
              )}
              {d.claim.owed > 0 && d.claim.status !== 'ToSend' && (
                <Button variant={d.claim.status === 'Answered' ? 'primary' : 'secondary'} onClick={() => setStep('payment')}>
                  Insurer paid
                </Button>
              )}
              {d.claim.owed > 0 && d.claim.status === 'Answered' && (
                <Button variant="secondary" onClick={() => setStep('shortfall')}>
                  Insurer will not pay the rest
                </Button>
              )}
            </div>
          )}
          {step === 'sent' && <SentForm claim={d.claim} onDone={updated} onCancel={() => setStep(null)} />}
          {step === 'answer' && <AnswerForm claim={d.claim} onDone={updated} onCancel={() => setStep(null)} />}
          {step === 'payment' && <InsurerPaymentForm claim={d.claim} onDone={updated} onCancel={() => setStep(null)} />}
          {step === 'shortfall' && <ShortfallForm claim={d.claim} canClinic={can(P.billingAdjust)} onDone={updated} onCancel={() => setStep(null)} />}
          <section aria-label="Claim history">
            <h3 className="h-sub">History</h3>
            <ul className="plain-list">
              {d.events.map((e) => (
                <li key={e.id}>
                  <strong>{e.action}</strong>
                  {e.amount !== null && <> · {formatMoney(e.amount)}</>}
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
      )}
    </Dialog>
  );
}

function FormButtons({ busy, label, onCancel }: { busy: boolean; label: string; onCancel: () => void }) {
  return (
    <div className="row">
      <Button type="submit" loading={busy}>
        {label}
      </Button>
      <Button variant="secondary" onClick={onCancel} disabled={busy}>
        Back
      </Button>
    </div>
  );
}

function SentForm({ claim, onDone, onCancel }: { claim: Claim; onDone: (d: ClaimDetail) => void; onCancel: () => void }) {
  const [on, setOn] = useState(clinicToday());
  const [reference, setReference] = useState(claim.reference ?? '');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      onDone(await insuranceApi.sent(claim.id, { on, reference: reference.trim(), version: claim.version }));
    } catch (err) {
      setError(problemOf(err, 'on', 'reference'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack inset" onSubmit={submit} noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="grid-2">
        <TextField label="Sent on" type="date" value={on} max={clinicToday()} onChange={(e) => setOn(e.target.value)} required />
        <TextField label="Insurer reference (optional)" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} />
      </div>
      <FormButtons busy={busy} label="Save" onCancel={onCancel} />
    </form>
  );
}

function AnswerForm({ claim, onDone, onCancel }: { claim: Claim; onDone: (d: ClaimDetail) => void; onCancel: () => void }) {
  const [on, setOn] = useState(clinicToday());
  const [approved, setApproved] = useState(String(claim.amount));
  const [reference, setReference] = useState(claim.reference ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = amountProblem(approved, { allowZero: true, maxCents: toCents(claim.amount) });
    if (problem) return setError(`Approved amount: ${problem}`);
    setBusy(true);
    try {
      onDone(await insuranceApi.answer(claim.id, { on, approved: fromCents(parseMoney(approved)!), reference: reference.trim(), note: note.trim(), version: claim.version }));
    } catch (err) {
      setError(problemOf(err, 'on', 'approved', 'reference', 'note'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack inset" onSubmit={submit} noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="grid-2">
        <TextField label="Answer received on" type="date" value={on} max={clinicToday()} onChange={(e) => setOn(e.target.value)} required />
        <MoneyField label="Approved amount" hint="0 when the claim was turned down." value={approved} onChange={setApproved} allowZero />
      </div>
      <TextField label="Insurer reference (optional)" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} />
      <TextareaField label="Note (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      <FormButtons busy={busy} label="Save answer" onCancel={onCancel} />
    </form>
  );
}

function InsurerPaymentForm({ claim, onDone, onCancel }: { claim: Claim; onDone: (d: ClaimDetail) => void; onCancel: () => void }) {
  const options = useBusinessOptions();
  const [requestId] = useState(newRequestId);
  const [amount, setAmount] = useState(String(claim.approved !== null ? Math.min(claim.owed, Math.max(0, claim.approved - claim.paid)) || claim.owed : claim.owed));
  const [method, setMethod] = useState('Bank transfer');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = amountProblem(amount, { maxCents: toCents(claim.owed) });
    if (problem) return setError(problem);
    setBusy(true);
    try {
      onDone(await insuranceApi.payment(claim.id, { amount: fromCents(parseMoney(amount)!), method, reference: reference.trim(), requestId }));
    } catch (err) {
      setError(problemOf(err, 'amount', 'method', 'reference'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack inset" onSubmit={submit} noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      <MoneyField label="Amount received from the insurer" hint={`At most ${formatMoney(claim.owed)}.`} value={amount} onChange={setAmount} />
      <RadioChips label="Paid by" options={(options.data?.methods ?? []).filter((m) => m !== 'Cash').concat('Cash')} value={method} onChange={setMethod} />
      <TextField label="Reference (optional)" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} />
      <FormButtons busy={busy} label="Record insurer payment" onCancel={onCancel} />
    </form>
  );
}

function ShortfallForm({ claim, canClinic, onDone, onCancel }: { claim: Claim; canClinic: boolean; onDone: (d: ClaimDetail) => void; onCancel: () => void }) {
  const [requestId] = useState(newRequestId);
  const [amount, setAmount] = useState(String(claim.owed));
  const [to, setTo] = useState<'patient' | 'clinic'>('patient');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = amountProblem(amount, { maxCents: toCents(claim.owed) });
    if (problem) return setError(problem);
    if (reason.trim().length < 5) return setError('Say why the insurer does not pay.');
    setBusy(true);
    try {
      onDone(await insuranceApi.shortfall(claim.id, { amount: fromCents(parseMoney(amount)!), to, reason: reason.trim(), requestId }));
    } catch (err) {
      setError(problemOf(err, 'amount', 'to', 'reason'));
    } finally {
      setBusy(false);
    }
  }
  const labels = { patient: 'The patient pays it', clinic: 'The clinic gives it up' } as const;
  return (
    <form className="stack inset" onSubmit={submit} noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      <MoneyField label="Amount the insurer will not pay" value={amount} onChange={setAmount} />
      <RadioChips
        label="Who carries it"
        options={canClinic ? (['patient', 'clinic'] as const) : (['patient'] as const)}
        value={to}
        onChange={setTo}
        renderLabel={(o) => labels[o]}
        hint={canClinic ? undefined : 'Giving it up needs the correction permission.'}
      />
      <TextareaField label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} required />
      <FormButtons busy={busy} label="Save" onCancel={onCancel} />
    </form>
  );
}
