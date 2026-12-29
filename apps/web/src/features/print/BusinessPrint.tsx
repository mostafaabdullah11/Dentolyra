import { useParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { formatDate, formatLongDate, formatTime } from '../../data/dates';
import { billingApi, ENTRY_LABEL, labApi, monthLabel, minutesText, teamApi } from '../../data/business';
import { documentApi } from '../../data/endpoints';
import { formatMoney } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';
import { DocHeader, Field, PrintAsync, PrintFrame, Verification } from './PrintPages';
import { comma } from '../../i18n/language';

/**
 * Printed money documents (Phase 8). Invoices and receipts carry a verification code whose public check shows amounts
 * only, never the work done. Lab slips and payslips are internal papers without a code.
 */
function useHome() {
  const { session } = useAuth();
  return `/${(session?.user.role ?? 'reception').toLowerCase()}`;
}

export function InvoicePrintPage() {
  const { invoiceId = '' } = useParams();
  const home = useHome();
  const back = `${home}/billing/invoices/${invoiceId}`;
  const state = useAsync(() => Promise.all([billingApi.invoice(invoiceId), documentApi.issue('invoice', invoiceId)]), [invoiceId]);
  return (
    <PrintAsync state={state} back={back} label="Preparing the invoice">
      {([d, doc]) => (
        <PrintFrame back={back} size="a4">
          <DocHeader title={d.status === 'Void' ? `Invoice ${d.number} (cancelled)` : `Invoice ${d.number}`} titleAr="فاتورة" />
          <dl className="print-fields">
            <Field en="Patient" ar="المريض">
              {d.patient.fullName} · {d.patient.code}
            </Field>
            <Field en="Date" ar="التاريخ">
              {formatLongDate(d.date)}
            </Field>
            <Field en="Branch" ar="الفرع">
              {d.branch}
            </Field>
            {d.policy && (
              <Field en="Insurance" ar="التأمين">
                {d.policy.company} · {d.policy.memberNumber} · {d.policy.coverPercent}%
              </Field>
            )}
          </dl>
          <table className="print-table">
            <thead>
              <tr>
                <th>Treatment</th>
                <th>Tooth</th>
                <th>Qty</th>
                <th>Price</th>
                <th>Discount</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.description}</td>
                  <td>{l.tooth ?? ''}</td>
                  <td>{l.quantity}</td>
                  <td>{formatMoney(l.unitPrice)}</td>
                  <td>{l.discount ? formatMoney(l.discount) : ''}</td>
                  <td>{formatMoney(l.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="print-fields">
            <Field en="Total" ar="الإجمالي">
              <strong>{formatMoney(d.total)}</strong>
            </Field>
            {d.policy && (
              <Field en="Insurer share" ar="حصة التأمين">
                {formatMoney(d.insurerShare)}
              </Field>
            )}
            <Field en="Patient share" ar="حصة المريض">
              {formatMoney(d.patientShare)}
            </Field>
            <Field en="Paid so far" ar="المدفوع">
              {formatMoney(d.balance.patientPaid)}
            </Field>
            <Field en="Still owed by the patient" ar="المتبقي">
              <strong>{formatMoney(d.balance.owed)}</strong>
            </Field>
          </dl>
          {d.entries.some((e) => e.entry.kind === 'CreditNote') && (
            <p className="print-muted">Corrections: {d.entries.filter((e) => e.entry.kind === 'CreditNote').map((e) => `${e.entry.number} ${formatMoney(-e.entry.charge)}`).join(', ')}</p>
          )}
          {d.plan && (
            <section className="print-section">
              <h2>Payment plan</h2>
              <ul>
                {d.plan.installments.map((i) => (
                  <li key={i.id}>
                    {i.number}. {formatDate(i.dueOn)} · {formatMoney(i.amount)}
                    {i.state === 'Paid' ? ' · paid' : ''}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {d.note && <p>{d.note}</p>}
          <p className="print-muted">All amounts in EGP. No VAT is charged.</p>
          <Verification doc={doc} signedLine={`Issued by ${d.issuedBy ?? 'the clinic'}`} />
        </PrintFrame>
      )}
    </PrintAsync>
  );
}

export function ReceiptPrintPage() {
  const { entryId = '' } = useParams();
  const home = useHome();
  const state = useAsync(() => Promise.all([billingApi.receipt(entryId), documentApi.issue('receipt', entryId)]), [entryId]);
  const backFor = (patientId?: string) => (patientId ? `${home}/billing/patients/${patientId}` : `${home}/billing`);
  return (
    <PrintAsync state={state} back={backFor()} label="Preparing the receipt">
      {([r, doc]) => {
        const e = r.entry;
        const title = e.kind === 'Refund' ? 'Refund' : e.kind === 'CreditNote' ? 'Credit note' : 'Receipt';
        const titleAr = e.kind === 'Refund' ? 'استرداد' : e.kind === 'CreditNote' ? 'إشعار دائن' : 'إيصال';
        return (
          <PrintFrame back={backFor(r.patient.id)} size="a5">
            <DocHeader title={`${title} ${e.number}`} titleAr={titleAr} />
            <dl className="print-fields">
              <Field en="Patient" ar="المريض">
                {r.patient.fullName} · {r.patient.code}
              </Field>
              <Field en="Date" ar="التاريخ">
                {formatLongDate(e.date)}{comma()}{formatTime(e.time)}
              </Field>
              <Field en={e.kind === 'CreditNote' ? 'Amount taken off' : e.kind === 'Refund' ? 'Amount given back' : 'Amount received'} ar="المبلغ">
                <strong>{formatMoney(Math.abs(e.kind === 'CreditNote' ? e.charge : e.cash))}</strong>
              </Field>
              {e.method && (
                <Field en="Method" ar="طريقة الدفع">
                  {e.method}
                  {e.reference ? ` · ${e.reference}` : ''}
                </Field>
              )}
              {r.invoice && (
                <Field en="Invoice" ar="الفاتورة">
                  {r.invoice.number} ({formatMoney(r.invoice.total)})
                </Field>
              )}
              {r.owedThen !== null && (
                <Field en="Still owed on the invoice" ar="المتبقي">
                  {formatMoney(r.owedThen)}
                </Field>
              )}
              {r.creditThen > 0 && (
                <Field en="Credit after this" ar="الرصيد">
                  {formatMoney(r.creditThen)}
                </Field>
              )}
              <Field en="Branch" ar="الفرع">
                {r.branch}
              </Field>
            </dl>
            {e.reason && <p>Reason: {e.reason}</p>}
            {r.refundOf && <p className="print-muted">Refund of {r.refundOf}.</p>}
            {r.refunds.length > 0 && <p className="print-muted">Later given back: {r.refunds.map((x) => `${x.number} ${formatMoney(x.amount)} on ${formatDate(x.on)}`).join(', ')}</p>}
            <p className="print-muted">{ENTRY_LABEL[e.kind]} · all amounts in EGP.</p>
            <Verification doc={doc} signedLine={`Recorded by ${e.by ?? 'the clinic'}`} />
          </PrintFrame>
        );
      }}
    </PrintAsync>
  );
}

export function LabSlipPrintPage() {
  const { orderId = '' } = useParams();
  const home = useHome();
  const back = `${home}/supplies?tab=lab`;
  const state = useAsync(() => labApi.order(orderId), [orderId]);
  return (
    <PrintAsync state={state} back={back} label="Preparing the lab slip">
      {(d) => {
        const o = d.order;
        return (
          <PrintFrame back={back} size="a5">
            <DocHeader title={`Lab order ${o.number}`} />
            <dl className="print-fields">
              <Field en="Lab">{o.lab}</Field>
              <Field en="Due back">{formatLongDate(o.dueOn)}</Field>
              <Field en="Patient">{o.patient.code}</Field>
              <Field en="Doctor">{o.doctor}</Field>
              <Field en="Work">{o.work}</Field>
              <Field en="Teeth (FDI)">{o.teeth.length ? o.teeth.join(', ') : '—'}</Field>
              <Field en="Material">{o.material ?? '—'}</Field>
              <Field en="Shade">{o.shade ?? '—'}</Field>
            </dl>
            {o.instructions && (
              <section className="print-section">
                <h2>Instructions</h2>
                <p className="pre-line">{o.instructions}</p>
              </section>
            )}
            <p className="print-muted">The patient is named by file number only. {d.branch} · ordered {formatDate(o.orderedOn)}.</p>
            <div className="print-signature">Doctor's signature</div>
          </PrintFrame>
        );
      }}
    </PrintAsync>
  );
}

export function PayslipPrintPage() {
  const { slipId = '' } = useParams();
  const home = useHome();
  const back = `${home}/account`;
  const state = useAsync(() => teamApi.payslip(slipId), [slipId]);
  return (
    <PrintAsync state={state} back={back} label="Preparing the payslip">
      {(p) => {
        const s = p.slip;
        return (
          <PrintFrame back={back} size="a5">
            <DocHeader title={`Payslip ${monthLabel(p.month)}`} />
            <dl className="print-fields">
              <Field en="Name">{s.staffName}</Field>
              <Field en="Role">{s.role}</Field>
              <Field en="Branch">{p.branch}</Field>
              <Field en="State">{p.status === 'Paid' ? `Paid ${p.paidOn ? formatDate(p.paidOn) : ''}${p.method ? ` by ${p.method}` : ''}` : p.status}</Field>
            </dl>
            <table className="print-table">
              <tbody>
                <tr>
                  <th>Salary</th>
                  <td>{formatMoney(s.salary)}</td>
                </tr>
                {s.unpaidLeaveDays > 0 && (
                  <tr>
                    <th>Unpaid leave</th>
                    <td>{s.unpaidLeaveDays} day{s.unpaidLeaveDays === 1 ? '' : 's'}, included above</td>
                  </tr>
                )}
                {s.commissionPercent > 0 && (
                  <tr>
                    <th>
                      Commission {s.commissionPercent}% of {formatMoney(s.commissionBase)}
                    </th>
                    <td>{formatMoney(s.commission)}</td>
                  </tr>
                )}
                {s.extra > 0 && (
                  <tr>
                    <th>Extra: {s.extraReason}</th>
                    <td>{formatMoney(s.extra)}</td>
                  </tr>
                )}
                {s.deduction > 0 && (
                  <tr>
                    <th>Deduction: {s.deductionReason}</th>
                    <td>−{formatMoney(s.deduction)}</td>
                  </tr>
                )}
                <tr>
                  <th>Net pay</th>
                  <td>
                    <strong>{formatMoney(s.net)}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="print-muted">
              Worked {s.daysWorked} day{s.daysWorked === 1 ? '' : 's'}, {minutesText(s.minutesWorked)}. Leave {s.leaveDays} day{s.leaveDays === 1 ? '' : 's'}. Confidential.
            </p>
          </PrintFrame>
        );
      }}
    </PrintAsync>
  );
}
