import { Badge, Card, PageHeader, StatCard } from '../../components/ui/Display';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { formatDate } from '../../data/dates';
import { portalApi } from '../../data/endpoints';
import { patientMoneyApi } from '../../data/business';
import { formatMoney } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';
import { NotLinked, PatientSwitcher, useLinkedPatient } from './PatientPages';

/** The patient's own invoices, payments and installments. Read-only; payments are made at the clinic. */
export function PatientBillsPage() {
  const me = useAsync(() => portalApi.me(), []);
  const { link, choose } = useLinkedPatient(me.data);
  const bills = useAsync(() => (link ? patientMoneyApi.bills(link.patientId) : Promise.resolve(null)), [link?.patientId]);
  return (
    <>
      <PageHeader
        eyebrow="Your account"
        title="Bills and payments"
        subtitle="Invoices from the clinic and what you have paid. Pay at the reception desk."
        actions={me.data && <PatientSwitcher me={me.data} value={link?.patientId} onChange={choose} />}
      />
      <Async state={me}>
        {() =>
          !link ? (
            <NotLinked />
          ) : (
            <Async state={bills} loadingLabel="Loading your bills">
              {(b) =>
                b && (
                  <>
                    <div className="stats">
                      <StatCard label="You owe" value={formatMoney(b.owed)} icon="wallet" />
                      {b.credit > 0 && <StatCard label="Your credit" value={formatMoney(b.credit)} hint="Used on your next invoice, or given back on request." />}
                    </div>
                    {b.invoices.length === 0 ? (
                      <EmptyState title="No invoices yet" compact />
                    ) : (
                      b.invoices.map((i) => (
                        <Card
                          key={i.id}
                          title={`Invoice ${i.number}`}
                          subtitle={formatDate(i.date)}
                          actions={i.cancelled ? <Badge>Cancelled</Badge> : i.owed > 0 ? <Badge tone="warning">{formatMoney(i.owed)} to pay</Badge> : <Badge tone="success">Paid</Badge>}
                        >
                          <ul className="plain-list">
                            {i.lines.map((l, n) => (
                              <li key={n} className="row row--between">
                                <span>
                                  {l.description}
                                  {l.tooth ? ` · tooth ${l.tooth}` : ''}
                                  {l.quantity > 1 ? ` × ${l.quantity}` : ''}
                                </span>
                                <span>{formatMoney(l.total)}</span>
                              </li>
                            ))}
                          </ul>
                          <dl className="facts">
                            <div>
                              <dt>Total</dt>
                              <dd>{formatMoney(i.total)}</dd>
                            </div>
                            {i.charged !== i.total && (
                              <div>
                                <dt>After corrections</dt>
                                <dd>{formatMoney(i.charged)}</dd>
                              </div>
                            )}
                            {i.insurerOwed + i.insurerPaid > 0 && (
                              <div>
                                <dt>Insurance</dt>
                                <dd>
                                  {formatMoney(i.insurerPaid)} paid{i.insurerOwed > 0 ? `, ${formatMoney(i.insurerOwed)} expected` : ''}
                                </dd>
                              </div>
                            )}
                            <div>
                              <dt>You paid</dt>
                              <dd>{formatMoney(i.paid)}</dd>
                            </div>
                          </dl>
                          {i.installments && (
                            <ul className="plain-list" aria-label="Installments">
                              {i.installments.map((s) => (
                                <li key={s.id} className="row row--between">
                                  <span>
                                    Installment {s.number} · {formatDate(s.dueOn)}
                                  </span>
                                  <span>
                                    {formatMoney(s.amount)} {s.state === 'Paid' ? <Badge tone="success">Paid</Badge> : s.state === 'Overdue' ? <Badge tone="danger">Late</Badge> : s.state === 'PartlyPaid' ? <Badge tone="info">{formatMoney(s.left)} left</Badge> : null}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </Card>
                      ))
                    )}
                    <Card title="Payments">
                      <DataTable
                        caption="Your payments"
                        rows={b.payments}
                        rowKey={(p) => p.id}
                        empty={<EmptyState title="No payments yet" compact />}
                        columns={[
                          { key: 'd', header: 'Date', kind: 'time', render: (p) => formatDate(p.date) },
                          { key: 'n', header: 'Receipt', kind: 'primary', render: (p) => p.number },
                          { key: 'a', header: 'Amount', render: (p) => formatMoney(p.amount) },
                          { key: 'm', header: 'Method', render: (p) => p.method },
                        ]}
                      />
                    </Card>
                  </>
                )
              }
            </Async>
          )
        }
      </Async>
    </>
  );
}
