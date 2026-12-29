import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { RadioChips, Segmented } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader } from '../../components/ui/Display';
import { SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { clinicToday, formatInstant } from '../../data/clinicClock';
import { formatDate, formatTime } from '../../data/dates';
import { minutesText, monthLabel, PERMISSION as P, teamApi, type AttendanceEntry, type Payslip, type PayrollRun, type PayTerms } from '../../data/business';
import { known } from '../../i18n/text';
import { amountProblem, formatMoney, fromCents, parseMoney } from '../../lib/money';
import { useAsync } from '../../lib/useAsync';
import { Facts, Money, MoneyField, MonthNav, problemOf, ReasonDialog, useBusinessOptions, useCan, useTab } from './common';

const thisMonth = () => clinicToday().slice(0, 7);
const prevMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** What an entry said before it was corrected. The server sends "08:55–16:02", "08:55–open" or "added". */
const earlier = (was: string) => was.split('–').map((x) => (/^\d/.test(x) ? formatTime(x) : known(x))).join('–');

/* ---------------- My work (every staff member, on My account) ---------------- */

export function MyWorkCard() {
  const toast = useToast();
  const state = useAsync(() => teamApi.me(), [], { keepPrevious: true });
  const [busy, setBusy] = useState(false);
  const [leftAt, setLeftAt] = useState('');
  const [error, setError] = useState<string>();
  async function clock(kind: 'in' | 'out') {
    setBusy(true);
    setError(undefined);
    try {
      if (kind === 'in') await teamApi.clockIn();
      else await teamApi.clockOut(state.data?.open?.forgotten ? leftAt : undefined);
      toast(kind === 'in' ? 'Clocked in.' : 'Clocked out.');
      state.reload();
    } catch (err) {
      setError(problemOf(err, 'leftAt', 'branchId'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="My work" subtitle="Clock in when you start and out when you leave. Your hours are for your own record and the payroll.">
      <Async state={state} loadingLabel="Loading your hours">
        {(me) => (
          <div className="stack">
            {error && <Alert tone="error">{error}</Alert>}
            {me.open ? (
              <div className="stack stack--sm">
                {me.open.forgotten ? (
                  <Alert tone="warning" title={`You did not clock out on ${formatDate(me.open.date)}`}>
                    Enter the time you left that day (you clocked in at {formatTime(me.open.time)}).
                  </Alert>
                ) : (
                  <p>
                    <Badge tone="success">At work</Badge> since {formatTime(me.open.time)} · {me.open.branch}
                  </p>
                )}
                <div className="row row--end">
                  {me.open.forgotten && <TextField label="I left at" type="time" value={leftAt} onChange={(e) => setLeftAt(e.target.value)} />}
                  <Button onClick={() => clock('out')} loading={busy}>
                    Clock out
                  </Button>
                </div>
              </div>
            ) : (
              <div>
                <Button onClick={() => clock('in')} loading={busy} icon={<Icon name="clock" size={18} />}>
                  Clock in
                </Button>
              </div>
            )}
            <Facts
              items={[
                [`Hours in ${monthLabel(me.month)}`, minutesText(me.minutes)],
                ['Days worked', String(me.days)],
              ]}
            />
            {me.leave.length > 0 && (
              <p className="muted">
                Leave: {me.leave.map((l) => `${l.type} ${formatDate(l.from)}${l.to !== l.from ? `–${formatDate(l.to)}` : ''}`).join(' · ')}
              </p>
            )}
            {me.payslips.length > 0 && (
              <div>
                <h3 className="h-sub">My payslips</h3>
                <ul className="plain-list">
                  {me.payslips.map((p) => (
                    <li key={p.id} className="row row--between">
                      <Link to={`/print/payslip/${p.id}`}>{monthLabel(p.month)}</Link>
                      <span>
                        <Money value={p.net} /> {p.status === 'Paid' ? <Badge tone="success">Paid {p.paidOn ? formatDate(p.paidOn) : ''}</Badge> : <Badge tone="info">Approved</Badge>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Async>
    </Card>
  );
}

/* ---------------- Team & pay ---------------- */

const TABS = ['hours', 'payroll', 'pay'] as const;
type Tab = (typeof TABS)[number];

export function TeamPayPage() {
  const can = useCan();
  const tabs = [
    can(P.attendanceManage) && { value: 'hours' as const, label: 'Hours and leave' },
    can(P.payrollManage) && { value: 'payroll' as const, label: 'Payroll' },
    can(P.payrollManage) && { value: 'pay' as const, label: 'Salaries' },
  ].filter(Boolean) as { value: Tab; label: string }[];
  const [tab, setTab] = useTab<Tab>(TABS, tabs[0]?.value ?? 'hours');
  const current = tabs.some((t) => t.value === tab) ? tab : tabs[0]?.value;
  return (
    <>
      <PageHeader title="Team, hours and pay" subtitle="Payslips are private: each person sees only their own after approval." />
      {tabs.length > 1 && (
        <div className="tabs-row">
          <Segmented label="Sections" value={current ?? 'hours'} onChange={setTab} options={tabs} />
        </div>
      )}
      {current === 'hours' && <HoursSection />}
      {current === 'payroll' && <PayrollSection />}
      {current === 'pay' && <SalariesSection />}
    </>
  );
}

function HoursSection() {
  const [month, setMonth] = useState(thisMonth());
  const [staffId, setStaffId] = useState<string>();
  const state = useAsync(() => teamApi.attendance(month, staffId), [month, staffId], { keepPrevious: true });
  const [entry, setEntry] = useState<AttendanceEntry | 'new' | null>(null);
  const [remove, setRemove] = useState<AttendanceEntry | null>(null);
  const [leave, setLeave] = useState(false);
  const toast = useToast();
  const person = state.data?.staff.find((s) => s.id === staffId);
  return (
    <>
      <div className="tabs-row row row--between">
        <MonthNav month={month} onChange={setMonth} label={monthLabel} />
        <Button size="sm" variant="secondary" onClick={() => setLeave(true)}>
          Record leave
        </Button>
      </div>
      <Async state={state} loadingLabel="Loading hours">
        {(d) => (
          <div className="stack">
            <Card title={`Hours in ${monthLabel(d.month)}`} subtitle="Hours are for information; pay follows the salary set for each person.">
              <DataTable
                caption="Hours per person"
                rows={d.staff}
                rowKey={(s) => s.id}
                empty={<EmptyState title="No staff" compact />}
                columns={[
                  {
                    key: 'n',
                    header: 'Person',
                    kind: 'primary',
                    render: (s) => (
                      <Button variant="link" onClick={() => setStaffId(s.id)} aria-pressed={s.id === staffId}>
                        {s.fullName}
                      </Button>
                    ),
                  },
                  { key: 'r', header: 'Role', render: (s) => s.role },
                  { key: 'h', header: 'Hours', render: (s) => minutesText(s.minutes) },
                  { key: 'd', header: 'Days', render: (s) => s.days },
                  { key: 'l', header: 'Leave days', render: (s) => s.leaveDays || '—' },
                  { key: 'o', header: 'Now', render: (s) => (s.open ? s.open.forgotten ? <Badge tone="warning">Forgot to clock out {formatDate(s.open.date)}</Badge> : <Badge tone="success">In since {formatTime(s.open.time)}</Badge> : '') },
                ]}
              />
            </Card>
            {person && (
              <Card
                title={`${person.fullName}: entries`}
                subtitle="Corrections keep the earlier times and the reason."
                actions={
                  <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => setEntry('new')}>
                    Add entry
                  </Button>
                }
              >
                <DataTable
                  caption="Attendance entries"
                  rows={d.entries}
                  rowKey={(e) => e.entry.id}
                  empty={<EmptyState title="No entries this month" compact />}
                  columns={[
                    { key: 'd', header: 'Date', kind: 'primary', render: (e) => formatDate(e.entry.date) },
                    { key: 't', header: 'In – out', render: (e) => `${formatTime(e.entry.in)} – ${e.entry.out ? formatTime(e.entry.out) : 'open'}` },
                    { key: 'm', header: 'Time', render: (e) => minutesText(e.entry.minutes) },
                    { key: 'c', header: 'Changes', render: (e) => (e.changes.length ? e.changes.map((c) => `${formatDate(c.on)}: was ${earlier(c.was)} (${c.reason}, ${c.by ?? '—'})`).join('; ') : '') },
                    {
                      key: 'a',
                      header: 'Actions',
                      kind: 'actions',
                      render: (e) => (
                        <div className="row">
                          <Button size="sm" variant="ghost" onClick={() => setEntry(e.entry)}>
                            Correct
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setRemove(e.entry)}>
                            Remove
                          </Button>
                        </div>
                      ),
                    },
                  ]}
                />
              </Card>
            )}
            <Card title="Leave this month">
              {d.leave.length === 0 ? (
                <p className="muted">No leave recorded.</p>
              ) : (
                <ul className="plain-list">
                  {d.leave.map((l) => (
                    <li key={l.leave.id} className="row row--between">
                      <span>
                        <strong>{l.staff}</strong> · {l.leave.type} · {formatDate(l.leave.from)}
                        {l.leave.to !== l.leave.from && ` – ${formatDate(l.leave.to)}`}
                        {l.leave.note && <span className="muted"> · {l.leave.note}</span>}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            await teamApi.cancelLeave(l.leave.id);
                            toast('Leave cancelled.');
                            state.reload();
                          } catch (err) {
                            toast(problemOf(err), 'error');
                          }
                        }}
                      >
                        Cancel
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )}
      </Async>
      {entry && staffId && <EntryDialog staffId={staffId} entry={entry === 'new' ? undefined : entry} onClose={() => setEntry(null)} onDone={state.reload} />}
      {leave && <LeaveDialog staff={state.data?.staff ?? []} onClose={() => setLeave(false)} onDone={state.reload} />}
      <ReasonDialog
        open={remove !== null}
        onClose={() => setRemove(null)}
        title="Remove this entry"
        description="It no longer counts; the history keeps it."
        confirmLabel="Remove entry"
        danger
        onConfirm={async (reason) => {
          await teamApi.removeEntry(remove!.id, reason);
          toast('Entry removed.');
          state.reload();
        }}
      />
    </>
  );
}

function EntryDialog({ staffId, entry, onClose, onDone }: { staffId: string; entry?: AttendanceEntry; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState(entry?.date ?? clinicToday());
  const [inAt, setIn] = useState(entry?.in ?? '09:00');
  const [outAt, setOut] = useState(entry?.out ?? '17:00');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) return setError('Say why it is corrected.');
    setBusy(true);
    try {
      await teamApi.saveEntry(entry?.id ?? null, { staffId, date, in: inAt, out: outAt, reason: reason.trim(), version: entry?.version ?? 0 });
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'date', 'in', 'out', 'reason'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={entry ? 'Correct entry' : 'Add entry'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="entry-form" loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <form id="entry-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Date" type="date" max={clinicToday()} value={date} onChange={(e) => setDate(e.target.value)} />
        <div className="grid-2">
          <TextField label="In" type="time" value={inAt} onChange={(e) => setIn(e.target.value)} />
          <TextField label="Out" type="time" value={outAt} onChange={(e) => setOut(e.target.value)} />
        </div>
        <TextareaField label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} required />
      </form>
    </Dialog>
  );
}

function LeaveDialog({ staff, onClose, onDone }: { staff: { id: string; fullName: string }[]; onClose: () => void; onDone: () => void }) {
  const options = useBusinessOptions();
  const [staffId, setStaffId] = useState('');
  const [type, setType] = useState('Annual');
  const [from, setFrom] = useState(clinicToday());
  const [to, setTo] = useState(clinicToday());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!staffId) return setError('Choose the person.');
    setBusy(true);
    try {
      await teamApi.addLeave({ staffId, type, from, to, note: note.trim() });
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'staffId', 'type', 'from', 'to', 'note'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Record leave"
      description="Unpaid leave lowers the salary on the payslip. Leave does not block the calendar: move bookings separately."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="leave-form" loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <form id="leave-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <SelectField label="Person" value={staffId} placeholder="Choose…" options={staff.map((s) => ({ value: s.id, label: s.fullName }))} onChange={(e) => setStaffId(e.target.value)} />
        <RadioChips label="Type" options={options.data?.leaveTypes ?? ['Annual']} value={type} onChange={setType} />
        <div className="grid-2">
          <TextField label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <TextField label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </div>
        <TextField label="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      </form>
    </Dialog>
  );
}

function PayrollSection() {
  const list = useAsync(() => teamApi.payrolls(), [], { keepPrevious: true });
  const [month, setMonth] = useState(prevMonth(thisMonth()));
  const state = useAsync(() => teamApi.payroll(month), [month], { keepPrevious: true });
  const [run, setRun] = useState<PayrollRun>();
  const [adjust, setAdjust] = useState<Payslip | null>(null);
  const [commission, setCommission] = useState<Payslip | null>(null);
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const toast = useToast();
  useEffect(() => setRun(undefined), [month]);
  const r = run && run.month === month ? run : state.data;
  const changed = (x: PayrollRun) => {
    setRun(x);
    list.reload();
  };
  async function act(work: () => Promise<PayrollRun>, done: string) {
    setBusy(true);
    setError(undefined);
    try {
      changed(await work());
      toast(done);
    } catch (err) {
      setError(problemOf(err));
      state.reload();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="tabs-row">
        <MonthNav month={month} onChange={setMonth} label={monthLabel} />
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {r && (
        <Card
          title={`Payroll ${monthLabel(r.month)}`}
          subtitle={
            r.status === 'None'
              ? 'Not calculated yet.'
              : r.status === 'Draft'
                ? `Draft, calculated ${r.calculatedAt ? formatInstant(r.calculatedAt) : ''}.`
                : r.status === 'Approved'
                  ? `Approved by ${r.approvedBy ?? '—'}. It can no longer change.`
                  : `Paid on ${r.paidOn ? formatDate(r.paidOn) : ''} by ${r.method ?? ''}.`
          }
          actions={
            <div className="row">
              <Badge tone={r.status === 'Paid' ? 'success' : r.status === 'Approved' ? 'info' : r.status === 'Draft' ? 'warning' : 'neutral'}>{r.status === 'None' ? 'Not started' : r.status}</Badge>
              {(r.status === 'None' || r.status === 'Draft') && (
                <Button size="sm" variant={r.recalculate || r.status === 'None' ? 'primary' : 'secondary'} loading={busy} onClick={() => act(() => teamApi.calculate(r.month), 'Payroll calculated.')}>
                  {r.status === 'None' ? 'Calculate' : 'Recalculate'}
                </Button>
              )}
              {r.status === 'Draft' && (
                <Button
                  size="sm"
                  loading={busy}
                  disabled={!r.over || r.recalculate}
                  title={!r.over ? 'A month can be approved after it ends.' : r.recalculate ? 'Recalculate first.' : undefined}
                  onClick={() => window.confirm(`Approve payroll for ${monthLabel(r.month)}? Payslips become visible to each person and cannot change afterwards.`) && act(() => teamApi.approve(r.month, r.version!), 'Payroll approved.')}
                >
                  Approve
                </Button>
              )}
              {r.status === 'Approved' && (
                <Button size="sm" onClick={() => setPaying(true)}>
                  Mark as paid
                </Button>
              )}
            </div>
          }
        >
          {r.status === 'Draft' && r.recalculate && <Alert tone="warning">Something changed since the calculation (the month ended or a salary changed). Recalculate before approving.</Alert>}
          {r.status === 'Draft' && !r.over && <Alert tone="info">This month is not over yet: the figures are a preview.</Alert>}
          {r.payslips.length > 0 && (
            <>
              <DataTable
                caption="Payslips"
                rows={r.payslips}
                rowKey={(p) => p.id}
                empty={null}
                columns={[
                  { key: 'n', header: 'Person', kind: 'primary', render: (p) => <Link to={`/print/payslip/${p.id}`}>{p.staffName}</Link> },
                  { key: 's', header: 'Salary', render: (p) => (p.unpaidLeaveDays ? <span>{formatMoney(p.salary)} <span className="muted block">{p.unpaidLeaveDays} unpaid day{p.unpaidLeaveDays === 1 ? '' : 's'}</span></span> : formatMoney(p.salary)) },
                  {
                    key: 'c',
                    header: 'Commission',
                    render: (p) =>
                      p.commissionPercent ? (
                        <Button variant="link" size="sm" onClick={() => setCommission(p)}>
                          {formatMoney(p.commission)} ({p.commissionPercent}% of {formatMoney(p.commissionBase)})
                        </Button>
                      ) : (
                        '—'
                      ),
                  },
                  { key: 'e', header: 'Extra', render: (p) => (p.extra ? <span title={p.extraReason ?? ''}>{formatMoney(p.extra)}</span> : '—') },
                  { key: 'd', header: 'Deduction', render: (p) => (p.deduction ? <span title={p.deductionReason ?? ''}>{formatMoney(p.deduction)}</span> : '—') },
                  { key: 't', header: 'Net pay', render: (p) => <Money value={p.net} strong /> },
                  { key: 'h', header: 'Hours', render: (p) => minutesText(p.minutesWorked) },
                  {
                    key: 'a',
                    header: 'Actions',
                    kind: 'actions',
                    render: (p) =>
                      r.status === 'Draft' && (
                        <Button size="sm" variant="ghost" onClick={() => setAdjust(p)}>
                          Extra / deduction
                        </Button>
                      ),
                  },
                ]}
              />
              <p>
                Total net pay: <Money value={r.total} strong />
              </p>
            </>
          )}
        </Card>
      )}
      {!r && <Async state={state}>{() => null}</Async>}
      <Card title="Earlier payrolls">
        <Async state={list} loadingLabel="Loading payrolls">
          {(rows) => (
            <DataTable
              caption="Payroll months"
              rows={rows}
              rowKey={(x) => x.month}
              empty={<EmptyState title="No payroll yet" compact />}
              columns={[
                {
                  key: 'm',
                  header: 'Month',
                  kind: 'primary',
                  render: (x) => (
                    <Button variant="link" onClick={() => setMonth(x.month)}>
                      {monthLabel(x.month)}
                    </Button>
                  ),
                },
                { key: 's', header: 'State', render: (x) => x.status },
                { key: 'p', header: 'People', render: (x) => x.people },
                { key: 't', header: 'Net total', render: (x) => <Money value={x.total} /> },
                { key: 'd', header: 'Paid on', render: (x) => (x.paidOn ? formatDate(x.paidOn) : '—') },
              ]}
            />
          )}
        </Async>
      </Card>
      {adjust && r && <AdjustSlipDialog month={r.month} slip={adjust} onClose={() => setAdjust(null)} onDone={changed} />}
      {commission && r && <CommissionDialog month={r.month} slip={commission} onClose={() => setCommission(null)} />}
      {paying && r && <PaidDialog run={r} onClose={() => setPaying(false)} onDone={(x) => (changed(x), toast('Payroll marked as paid.'))} />}
    </>
  );
}

function AdjustSlipDialog({ month, slip, onClose, onDone }: { month: string; slip: Payslip; onClose: () => void; onDone: (r: PayrollRun) => void }) {
  const [extra, setExtra] = useState(slip.extra ? String(slip.extra) : '0');
  const [extraReason, setExtraReason] = useState(slip.extraReason ?? '');
  const [deduction, setDeduction] = useState(slip.deduction ? String(slip.deduction) : '0');
  const [deductionReason, setDeductionReason] = useState(slip.deductionReason ?? '');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const a = amountProblem(extra, { allowZero: true }) ?? amountProblem(deduction, { allowZero: true });
    if (a) return setError(a);
    setBusy(true);
    try {
      onDone(await teamApi.adjust(month, slip.id, { extra: fromCents(parseMoney(extra)!), extraReason: extraReason.trim(), deduction: fromCents(parseMoney(deduction)!), deductionReason: deductionReason.trim() }));
      onClose();
    } catch (err) {
      setError(problemOf(err, 'extra', 'extraReason', 'deduction', 'deductionReason'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${slip.staffName}: extra or deduction`}
      description="Each amount needs a reason; it is printed on the payslip."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="slip-form" loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <form id="slip-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid-2">
          <MoneyField label="Extra" value={extra} onChange={setExtra} allowZero />
          <TextField label="Reason for the extra" value={extraReason} maxLength={200} onChange={(e) => setExtraReason(e.target.value)} />
          <MoneyField label="Deduction" value={deduction} onChange={setDeduction} allowZero />
          <TextField label="Reason for the deduction" value={deductionReason} maxLength={200} onChange={(e) => setDeductionReason(e.target.value)} />
        </div>
      </form>
    </Dialog>
  );
}

function CommissionDialog({ month, slip, onClose }: { month: string; slip: Payslip; onClose: () => void }) {
  const state = useAsync(() => teamApi.commission(month, slip.staffId), [month, slip.staffId]);
  return (
    <Dialog open onClose={onClose} title={`Commission base for ${slip.staffName}`} description={`Money received in ${monthLabel(month)} on this doctor's invoice lines, after refunds.`}>
      <Async state={state} loadingLabel="Loading">
        {(rows) => (
          <DataTable
            caption="Commission base by invoice"
            rows={rows}
            rowKey={(r) => r.invoiceId}
            empty={<EmptyState title="Nothing received this month" compact />}
            columns={[
              { key: 'n', header: 'Invoice', kind: 'primary', render: (r) => r.number ?? '—' },
              { key: 'a', header: 'Received', render: (r) => <Money value={r.amount} /> },
            ]}
          />
        )}
      </Async>
    </Dialog>
  );
}

function PaidDialog({ run, onClose, onDone }: { run: PayrollRun; onClose: () => void; onDone: (r: PayrollRun) => void }) {
  const options = useBusinessOptions();
  const [on, setOn] = useState(clinicToday());
  const [method, setMethod] = useState('Bank transfer');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      onDone(await teamApi.paid(run.month, { on, method, version: run.version! }));
      onClose();
    } catch (err) {
      setError(problemOf(err, 'on', 'method'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Pay ${monthLabel(run.month)}`}
      description={`Net total ${formatMoney(run.total)}. The reports count pay on this date.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="paid-form" loading={busy}>
            Mark as paid
          </Button>
        </>
      }
    >
      <form id="paid-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Paid on" type="date" max={clinicToday()} value={on} onChange={(e) => setOn(e.target.value)} />
        <RadioChips label="Paid by" options={options.data?.methods ?? []} value={method} onChange={setMethod} />
      </form>
    </Dialog>
  );
}

function SalariesSection() {
  const state = useAsync(() => teamApi.pay(), [], { keepPrevious: true });
  const [edit, setEdit] = useState<{ id: string; fullName: string; role: string; current: PayTerms | null } | null>(null);
  return (
    <>
      <Card title="Salaries and commission" subtitle="A change applies from the chosen month. Earlier approved months never change.">
        <Async state={state} loadingLabel="Loading salaries">
          {(rows) => (
            <DataTable
              caption="Pay per person"
              rows={rows}
              rowKey={(r) => r.id}
              empty={<EmptyState title="No staff" compact />}
              columns={[
                { key: 'n', header: 'Person', kind: 'primary', render: (r) => r.fullName },
                { key: 'r', header: 'Role', render: (r) => r.role },
                { key: 's', header: 'Monthly salary', render: (r) => (r.current ? formatMoney(r.current.monthlySalary) : <Badge tone="warning">Not set</Badge>) },
                { key: 'c', header: 'Commission', render: (r) => (r.current?.commissionPercent ? `${r.current.commissionPercent}%` : '—') },
                { key: 'f', header: 'Since', render: (r) => (r.current ? monthLabel(r.current.from) : '—') },
                { key: 'h', header: 'Changes', render: (r) => (r.history.length > 1 ? `${r.history.length - 1} earlier` : '') },
                {
                  key: 'a',
                  header: 'Actions',
                  kind: 'actions',
                  render: (r) => (
                    <Button size="sm" variant="ghost" onClick={() => setEdit(r)}>
                      Change
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Card>
      {edit && <TermsDialog person={edit} onClose={() => setEdit(null)} onDone={state.reload} />}
    </>
  );
}

function TermsDialog({ person, onClose, onDone }: { person: { id: string; fullName: string; role: string; current: PayTerms | null }; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(thisMonth());
  const [salary, setSalary] = useState(person.current ? String(person.current.monthlySalary) : '');
  const [percent, setPercent] = useState(person.current ? String(person.current.commissionPercent) : '0');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const doctor = person.role === 'Doctor';
  async function submit(e: FormEvent) {
    e.preventDefault();
    const a = amountProblem(salary, { allowZero: true });
    if (a) return setError(`Salary: ${a}`);
    const pct = Number(percent);
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(percent.trim()) || pct > 100) return setError('Commission: 0 to 100 percent.');
    setBusy(true);
    try {
      await teamApi.setPay(person.id, { fromMonth: from, monthlySalary: fromCents(parseMoney(salary)!), commissionPercent: doctor ? pct : 0 });
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'fromMonth', 'monthlySalary', 'commissionPercent'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Pay for ${person.fullName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="terms-form" loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <form id="terms-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Applies from month" type="month" value={from} onChange={(e) => setFrom(e.target.value)} />
        <MoneyField label="Monthly salary" value={salary} onChange={setSalary} allowZero />
        {doctor && <TextField label="Commission (% of money received on their work)" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} />}
      </form>
    </Dialog>
  );
}

