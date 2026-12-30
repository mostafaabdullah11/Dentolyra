import { listOf, t } from '../../i18n/text';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { addDays, formatDate, formatLongDate, formatTime, greeting, todayIso } from '../../data/dates';
import { formatInstant } from '../../data/clinicClock';
import { portalApi } from '../../data/endpoints';
import type { ConflictBody } from '../../data/model';
import { ApiError, errorMessage } from '../../lib/api';
import { saveCalendarFile } from '../../lib/calendarFile';
import { useAsync } from '../../lib/useAsync';
import { Avatar } from '../../components/ui/Avatar';
import { LogoMark } from '../../components/ui/Logo';
import { ClinicContacts } from '../../components/domain/ClinicContacts';
import { StatusBadge } from '../../components/domain/StatusBadge';
import { Button, buttonClass } from '../../components/ui/Button';
import { RadioChips, Segmented } from '../../components/ui/Choice';
import { Alert, Badge, Card, PageHeader, StatCard, Summary, Timeline } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { BookingWizard } from '../../features/booking/BookingWizard';
import { SlotPicker } from '../../features/booking/SlotPicker';
import { PortalExplanations } from '../../features/explain/PortalExplanations';
import { PortalPlans } from '../../features/plans/PortalPlans';
import { RELATIONSHIP_LABEL } from '../../features/access/PortalAccess';
import { useWaiting } from '../../features/messages/waiting';
import { accessApi, opsApi, saveJson } from '../../data/care';
import { comma } from '../../i18n/language';

export type Me = Awaited<ReturnType<typeof portalApi.me>>;
type PortalAppointment = Awaited<ReturnType<typeof portalApi.appointments>>[number];

/** The patient's most frequent next steps, one tap each. */
const QUICK_LINKS: { to: string; icon: 'calendarPlus' | 'pill' | 'mail'; label: string; hint: string }[] = [
  { to: '/patient/book', icon: 'calendarPlus', label: 'Book a visit', hint: 'Choose a dentist and a time that suits you' },
  { to: '/patient/prescriptions', icon: 'pill', label: 'Shared prescriptions', hint: 'Medicines your dentist shared with you' },
  { to: '/patient/profile', icon: 'mail', label: 'Contact preferences', hint: 'How and when the clinic contacts you' },
];

const isUpcoming = (a: PortalAppointment) => a.date >= todayIso() && a.status === 'Confirmed';

/** "I'm here": shown from two hours before a visit of today. Reception sees it at once and still checks the patient in. */
function ArrivalButton({ a, changed }: { a: PortalAppointment; changed: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!a.canReportArrival) return null;
  async function arrived() {
    setBusy(true);
    try {
      await portalApi.arrived(a.id);
      toast('Thank you. Reception knows you are here.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
      changed();
    }
  }
  return (
    <Button size="sm" loading={busy} onClick={() => void arrived()}>
      I’m here
    </Button>
  );
}

const Arrived = ({ a }: { a: PortalAppointment }) =>
  a.arrivalReported && a.status === 'Confirmed' ? <span className="appt-state__line">Reception knows you are here. Please take a seat.</span> : null;

export function BookButton() {
  return (
    <Link className={buttonClass('primary')} to="/patient/book">
      <Icon name="plus" size={18} /> Book a visit
    </Link>
  );
}

/** The linked chart being viewed (?patient=…), defaulting to the first verified link. */
export function useLinkedPatient(me: Me | undefined) {
  const [params, setParams] = useSearchParams();
  const requested = params.get('patient');
  const link = me?.links.find((l) => l.patientId === requested) ?? me?.links[0];
  const choose = useCallback((id: string) => setParams({ patient: id }, { replace: true }), [setParams]);
  return { link, choose };
}

export function PatientSwitcher({ me, value, onChange }: { me: Me; value?: string; onChange: (id: string) => void }) {
  if (me.links.length < 2) return null;
  return (
    <SelectField
      className="field--narrow"
      label="Viewing records for"
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      options={me.links.map((l) => ({ value: l.patientId, label: l.relationship === 'Self' ? t('{0} (you)', l.fullName) : l.fullName }))}
    />
  );
}

export function NotLinked({ children }: { children?: ReactNode }) {
  return (
    <EmptyState
      icon="shield"
      title="Your records are not linked yet"
      body={
        children ??
        'Signing in proves you control this email, but medical information is only shown after the clinic checks your identity in person. Ask Reception at your next visit to link your account.'
      }
      action={<BookButton />}
    />
  );
}

/* ---------------- Overview ---------------- */
export function PatientOverviewPage() {
  const me = useAsync(() => portalApi.me(), []);
  const appts = useAsync(() => portalApi.appointments(), [], { keepPrevious: true });
  const { link } = useLinkedPatient(me.data);
  const care = useAsync(() => (link ? portalApi.care(link.patientId) : Promise.resolve(null)), [link?.patientId]);
  const { counts: waiting } = useWaiting('Patient');
  const forms = waiting['/patient/forms'] ?? 0;
  const messages = waiting['/patient/messages'] ?? 0;

  return (
    <Async state={me} rows={4}>
      {(account) => {
        // A parent is greeted by their own name, as checked at the desk, not by the child's.
        const person = account.links.find((l) => l.relationship === 'Self')?.fullName ?? account.links.find((l) => l.personName)?.personName;
        const name = person?.split(' ')[0];
        const several = account.links.length > 1;
        return (
          <>
            <PageHeader title={greeting() + (name ? comma() + name : '')} subtitle="Here is what is coming up in your dental care." actions={appts.status === 'error' ? <BookButton /> : undefined} />
            {!account.links.length && (
              <div className="preview-notice">
                <Alert tone="info" icon="shield" title="Account not linked to a patient record">
                  You can book and manage appointments made with <strong>{account.email}</strong>. Your clinical information appears after Reception verifies your identity.
                </Alert>
              </div>
            )}
            {(forms > 0 || messages > 0) && (
              <div className="preview-notice">
                <Alert tone="warning" icon="bell" title="Waiting for you">
                  <span className="row">
                    {forms > 0 && <Link to="/patient/forms">{forms} form{forms === 1 ? '' : 's'} to fill in</Link>}
                    {messages > 0 && <Link to="/patient/messages">{messages} new message{messages === 1 ? '' : 's'}</Link>}
                  </span>
                </Alert>
              </div>
            )}
            <Async state={appts} rows={3}>
              {(list) => {
                const upcoming = list.filter(isUpcoming);
                const next = upcoming[0];
                const steps = care.data?.steps ?? [];
                const done = steps.filter((s) => s.status === 'Completed').length;
                return (
                  <>
                    <div className="grid-main">
                      <div className="stack">
                        {next ? (
                          <section className="next-card next-visit" aria-labelledby="next-visit-title">
                            <LogoMark className="next-card__mark" />
                            <div className="next-visit__top">
                              <h2 id="next-visit-title" className="next-card__label">
                                Next appointment
                              </h2>
                              <StatusBadge status={next.status} />
                            </div>
                            <p className="next-visit__when">
                              {formatLongDate(next.date)}, at {formatTime(next.time)}
                            </p>
                            <p className="next-visit__who">
                              <Avatar name={next.doctorName ?? ''} large />
                              <span>
                                <strong>{next.doctorName}</strong>
                                {next.serviceName}
                                {several && next.patientName ? ` · for ${next.patientName}` : ''}
                              </span>
                            </p>
                            <div className="next-visit__foot">
                              <ArrivalButton a={next} changed={appts.reload} />
                              <Link className="btn btn--on-night btn--sm" to="/patient/appointments">
                                All appointments
                              </Link>
                              <span>Ref {next.reference}</span>
                              <Arrived a={next} />
                              <Link className="btn btn--on-night btn--sm book-later" to="/patient/book">
                                <Icon name="plus" size={16} /> Book a visit
                              </Link>
                            </div>
                          </section>
                        ) : (
                          <Card title="Next appointment">
                            <EmptyState compact bare icon="calendar" title="No upcoming appointments" body="Book a visit when you are ready." action={<BookButton />} />
                          </Card>
                        )}
                        <div className="stats">
                          <StatCard label="Upcoming appointments" value={upcoming.length} hint="Your next visits" icon="calendar" />
                          <StatCard label="Completed visits" value={list.filter((a) => a.status === 'Completed').length} hint="Visit history" icon="check" />
                          <StatCard label="Care plan" value={account.links.length ? t('{0} of {1}', done, steps.length) : '—'} hint="Steps your dentist shared" icon="clipboard" />
                        </div>
                        {account.links.length > 0 && (
                          <Card
                            title={several && link ? `Care progress · ${link.fullName}` : 'Care progress'}
                            subtitle="Treatment information your dentist has shared."
                            actions={
                              <Link className="btn btn--link btn--sm" to="/patient/care-plan">
                                View plan <Icon name="arrow" size={14} />
                              </Link>
                            }
                          >
                            {steps.length ? (
                              <>
                                <div className="progress" role="progressbar" aria-label="Care plan progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
                                  <span style={{ width: `${(done / steps.length) * 100}%` }} />
                                </div>
                                <p className="field__hint" style={{ marginTop: 'var(--sp-2)' }}>
                                  {done} of {steps.length} steps completed
                                </p>
                              </>
                            ) : (
                              <p className="muted">Nothing shared yet.</p>
                            )}
                          </Card>
                        )}
                      </div>
                      <div className="stack">
                        <Card title="Quick actions" padded={false}>
                          <ul className="quick-links">
                            {QUICK_LINKS.map((q) => (
                              <li key={q.to}>
                                <Link to={q.to}>
                                  <span className="quick-links__icon" aria-hidden="true">
                                    <Icon name={q.icon} size={20} />
                                  </span>
                                  <span>
                                    <span className="quick-links__label">{q.label}</span>
                                    <span className="quick-links__hint">{q.hint}</span>
                                  </span>
                                  <Icon name="chevronRight" size={18} />
                                </Link>
                              </li>
                            ))}
                          </ul>
                        </Card>
                        <Alert tone="info" icon="shield" title="Your privacy">
                          Only information your dentist chooses to share appears here. Private clinical notes stay with your dentist.
                        </Alert>
                      </div>
                    </div>
                  </>
                );
              }}
            </Async>
          </>
        );
      }}
    </Async>
  );
}

/* ---------------- Appointments ---------------- */
type Filter = 'upcoming' | 'past' | 'cancelled' | 'all';

export function PatientAppointmentsPage() {
  const [reload, setReload] = useState(0);
  const state = useAsync(() => portalApi.appointments(), [reload], { keepPrevious: true });
  const [filter, setFilter] = useState<Filter>('upcoming');
  const [dialog, setDialog] = useState<{ kind: 'reschedule' | 'cancel'; appointment: PortalAppointment } | null>(null);
  const changed = () => setReload((r) => r + 1);

  return (
    <>
      <PageHeader title="Appointments" subtitle="Your next visit and your booking history." actions={<BookButton />} />
      <div style={{ marginBottom: 'var(--sp-4)' }}>
        <Segmented
          label="Show appointments"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'past', label: 'Past' },
            { value: 'cancelled', label: 'Cancelled' },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>
      <Async state={state}>
        {(appointments) => {
          const today = todayIso();
          const list = appointments.filter((a) =>
            filter === 'all' ? true : filter === 'upcoming' ? isUpcoming(a) : filter === 'past' ? a.status === 'Completed' || a.status === 'NoShow' || (a.date < today && a.status !== 'Cancelled') : a.status === 'Cancelled',
          );
          if (filter === 'past' || filter === 'all') list.reverse();
          return (
            <Card padded={false}>
              {list.length ? (
                <ul className="list">
                  {list.map((a) => (
                    <li key={a.id} className="list__item">
                      <div>
                        <div className="list__title">
                          {a.serviceName} · {a.doctorName}
                        </div>
                        <div className="list__meta">
                          {formatLongDate(a.date)} at {formatTime(a.time)} · Ref {a.reference}
                          {a.patientName ? ` · for ${a.patientName}` : ''}
                        </div>
                        <div className="row" style={{ marginTop: 6 }}>
                          <StatusBadge status={a.status} />
                          <Arrived a={a} />
                        </div>
                      </div>
                      {isUpcoming(a) && (
                        <span className="actions">
                          <ArrivalButton a={a} changed={changed} />
                          <Button variant="ghost" size="sm" icon={<Icon name="calendarPlus" size={16} />} onClick={() => saveCalendarFile(a)} aria-label={`Add to calendar: ${formatLongDate(a.date)}`}>
                            Add to calendar
                          </Button>
                          <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: 'reschedule', appointment: a })}>
                            Reschedule
                          </Button>
                          <Button variant="danger" size="sm" onClick={() => setDialog({ kind: 'cancel', appointment: a })}>
                            Cancel
                          </Button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact bare icon="calendar" title="No appointments here" body="Choose another filter or book a new visit." />
              )}
            </Card>
          );
        }}
      </Async>
      <p className="field__hint" style={{ marginTop: 'var(--sp-3)' }}>
        Online changes are possible until the appointment starts. For anything else, please call the clinic.
      </p>
      <ClinicContacts />
      {dialog?.kind === 'reschedule' && <RescheduleDialog appointment={dialog.appointment} onClose={() => setDialog(null)} onDone={changed} />}
      {dialog?.kind === 'cancel' && <CancelDialog appointment={dialog.appointment} onClose={() => setDialog(null)} onDone={changed} />}
    </>
  );
}

function RescheduleDialog({ appointment: a, onClose, onDone }: { appointment: PortalAppointment; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(a.date > todayIso() ? a.date : addDays(todayIso(), 1));
  const [time, setTime] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState<ConflictBody>();
  const [refresh, setRefresh] = useState(0);
  const onTime = useCallback((t: string) => setTime(t), []);

  async function save(alt?: { date: string; time: string }) {
    if (!alt && !time) {
      setError('Choose a new time.');
      return;
    }
    setBusy(true);
    try {
      await portalApi.reschedule(a.id, alt?.date ?? date, alt?.time ?? time);
      toast('Appointment moved');
      onDone();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.isConflict && err.body?.alternatives) {
        setConflict(err.body as unknown as ConflictBody);
        setRefresh((r) => r + 1);
      } else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Reschedule appointment"
      description="Choose another time with the same dentist."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep original
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            Confirm change
          </Button>
        </>
      }
    >
      <Summary
        items={[
          { label: 'Visit', value: a.serviceName },
          { label: 'Dentist', value: a.doctorName },
          { label: 'Current time', value: `${formatDate(a.date)} · ${formatTime(a.time)}` },
        ]}
      />
      <TextField label="New date" type="date" min={todayIso()} max={addDays(todayIso(), 90)} value={date} onChange={(e) => { setDate(e.target.value); setTime(''); }} />
      <SlotPicker doctorId={a.doctorId} date={date} minutes={a.durationMinutes} value={time} onChange={onTime} onDate={setDate} error={error} refreshKey={refresh} />
      {conflict && (
        <Alert tone="warning" title={conflict.title}>
          <div className="row">
            {conflict.alternatives.map((x) => (
              <Button key={x.date + x.time} variant="secondary" size="sm" onClick={() => void save(x)}>
                {formatDate(x.date)} · {formatTime(x.time)}
              </Button>
            ))}
          </div>
        </Alert>
      )}
    </Dialog>
  );
}

function CancelDialog({ appointment: a, onClose, onDone }: { appointment: PortalAppointment; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function submit() {
    if (!reason) {
      setError('Choose a reason to continue.');
      return;
    }
    setBusy(true);
    try {
      await portalApi.cancel(a.id, reason);
      toast('Appointment cancelled');
      onDone();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Cancel appointment"
      description="The time becomes available to other patients."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep booking
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void submit()}>
            Cancel appointment
          </Button>
        </>
      }
    >
      <Alert tone="warning">
        {a.serviceName} with {a.doctorName} on {formatLongDate(a.date)} at {formatTime(a.time)}
      </Alert>
      <RadioChips label="Reason for cancelling" options={['Schedule conflict', 'Feeling better', 'Booked by mistake', 'Other']} value={reason} onChange={setReason} error={error} />
    </Dialog>
  );
}

/* ---------------- Care plan ---------------- */
export function PatientCarePlanPage() {
  const me = useAsync(() => portalApi.me(), []);
  const { link, choose } = useLinkedPatient(me.data);
  const care = useAsync(() => (link ? portalApi.care(link.patientId) : Promise.resolve(null)), [link?.patientId]);
  return (
    <>
      <PageHeader title="My care plan" subtitle="What is completed and what comes next." actions={me.data && <PatientSwitcher me={me.data} value={link?.patientId} onChange={choose} />} />
      <Async state={me}>
        {() =>
          !link ? (
            <NotLinked />
          ) : (
            <div className="grid-main">
              <div className="stack">
              <PortalExplanations patientId={link.patientId} />
              {care.data?.plans?.length ? <PortalPlans plans={care.data.plans} /> : null}
              <Card title={`Care milestones · ${link.fullName}`}>
                <Async state={care}>
                  {(c) =>
                    c && (c.steps.length || c.referrals.length) ? (
                      <Timeline
                        items={[
                          ...c.steps.map((s) => ({
                            key: s.id,
                            tone: (s.status === 'Planned' ? 'upcoming' : 'done') as 'upcoming' | 'done',
                            title: (
                              <span className="row">
                                {s.procedure}
                                {s.tooth ? ` · tooth ${s.tooth}` : ''} <Badge tone={s.status === 'Completed' ? 'success' : 'warning'}>{s.status === 'Completed' ? 'Completed' : 'Planned'}</Badge>
                              </span>
                            ),
                            meta: `${s.doctorName}${s.date ? ` · ${formatDate(s.date)}` : ''}`,
                          })),
                          ...c.referrals.map((r) => ({
                            key: r.id,
                            tone: 'upcoming' as const,
                            title: (
                              <span className="row">
                                Referral to {r.destination} <Badge tone={r.status === 'Arranged' ? 'success' : 'warning'}>{r.status === 'Arranged' ? 'Arranged' : 'To arrange'}</Badge>
                              </span>
                            ),
                            meta: r.date ? formatDate(r.date) : undefined,
                          })),
                        ]}
                      />
                    ) : (
                      <EmptyState compact bare icon="clipboard" title="Nothing shared yet" body="Your dentist shares your care plan after a visit." />
                    )
                  }
                </Async>
              </Card>
              </div>
              <div className="stack">
                <Alert tone="info" icon="shield" title="Shared information only">
                  Clinical reasoning, private notes and internal alerts are not shown in your portal.
                </Alert>
                <Card title="Questions about your plan?">
                  <p className="muted" style={{ marginBottom: 'var(--sp-3)' }}>
                    Your dentist explains options, risks and next steps at your consultation.
                  </p>
                  <Link className={buttonClass('secondary')} to="/patient/book">
                    Book a follow-up
                  </Link>
                </Card>
              </div>
            </div>
          )
        }
      </Async>
    </>
  );
}

/* ---------------- Prescriptions ---------------- */
export function PatientPrescriptionsPage() {
  const me = useAsync(() => portalApi.me(), []);
  const { link, choose } = useLinkedPatient(me.data);
  const rx = useAsync(() => (link ? portalApi.prescriptions(link.patientId) : Promise.resolve([])), [link?.patientId]);
  const [open, setOpen] = useState<Awaited<ReturnType<typeof portalApi.prescriptions>>[number] | null>(null);
  return (
    <>
      <PageHeader title="Prescriptions & instructions" subtitle="Prescriptions your dentist has signed and shared. Read-only." actions={me.data && <PatientSwitcher me={me.data} value={link?.patientId} onChange={choose} />} />
      <Async state={me}>
        {() =>
          !link ? (
            <NotLinked />
          ) : (
            <div className="grid-main">
              <Card title="Shared prescriptions" padded={false}>
                <Async state={rx}>
                  {(list) =>
                    list.length ? (
                      <ul className="list">
                        {list.map((p) => (
                          <li key={p.id} className="list__item">
                            <div>
                              <div className="list__title">{p.medication}</div>
                              <div className="list__meta">
                                {formatDate(p.date)} · {p.doctorName}
                              </div>
                            </div>
                            <Button variant="secondary" size="sm" onClick={() => setOpen(p)}>
                              View details
                            </Button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <EmptyState compact bare icon="file" title="No shared prescriptions" body="Prescriptions appear here after your dentist signs and shares them." />
                    )
                  }
                </Async>
              </Card>
              <Card title="Need a new prescription?">
                <p className="muted" style={{ marginBottom: 'var(--sp-3)' }}>
                  Only your dentist can prescribe, change or approve prescriptions.
                </p>
                <Link className={buttonClass('secondary')} to="/patient/book">
                  Book a consultation
                </Link>
              </Card>
            </div>
          )
        }
      </Async>
      {open && (
        <Dialog open onClose={() => setOpen(null)} title={open.medication} description={`${formatDate(open.date)} · ${open.doctorName}`} footer={<Button variant="secondary" onClick={() => setOpen(null)}>Close</Button>}>
          <Summary items={[{ label: 'Instructions', value: open.instructions }]} />
          <Alert tone="info">Follow your dentist’s instructions. Contact the clinic if anything is unclear.</Alert>
        </Dialog>
      )}
    </>
  );
}

/* ---------------- Profile & consent ---------------- */
export function PatientProfilePage() {
  const toast = useToast();
  const me = useAsync(() => portalApi.me(), []);
  const { link, choose } = useLinkedPatient(me.data);
  const profile = useAsync(() => (link ? portalApi.profile(link.patientId) : Promise.resolve(null)), [link?.patientId]);
  const [prefs, setPrefs] = useState<{ appointmentReminders: boolean; clinicUpdates: boolean }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (me.data && !prefs) setPrefs({ appointmentReminders: me.data.preferences.appointmentReminders, clinicUpdates: me.data.preferences.clinicUpdates });
  }, [me.data, prefs]);

  async function save() {
    if (!prefs) return;
    setBusy(true);
    try {
      await portalApi.savePreferences(prefs.appointmentReminders, prefs.clinicUpdates);
      toast('Preferences saved');
      me.reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="My profile" subtitle="Your account, linked records and contact preferences." actions={me.data && <PatientSwitcher me={me.data} value={link?.patientId} onChange={choose} />} />
      <Async state={me}>
        {(account) => (
          <div className="grid-main">
            <div className="stack">
              <Card title="Account">
                <Summary
                  items={[
                    { label: 'Sign-in email', value: account.email },
                    { label: 'Linked records', value: account.links.length ? listOf(account.links.map((l) => `${l.fullName} (${l.code})`)) : 'None yet' },
                  ]}
                />
              </Card>
              {link && (
                <Card title={`Personal details · ${link.fullName}`}>
                  <Async state={profile}>
                    {(p) =>
                      p && (
                        <Summary
                          items={[
                            { label: 'Patient ID', value: p.code },
                            { label: 'Full name', value: p.fullName },
                            { label: 'Date of birth', value: p.dateOfBirth ? formatDate(p.dateOfBirth) : 'Not recorded' },
                            { label: 'Mobile', value: p.phone ?? '—' },
                            { label: 'Email', value: p.email ?? 'Not provided' },
                          ]}
                        />
                      )
                    }
                  </Async>
                  <p className="note">To change identity or contact details, please ask Reception. Changes are verified and recorded.</p>
                </Card>
              )}
              {link && <AccessCard key={link.patientId} patientId={link.patientId} code={link.code} />}
              {!link && <NotLinked />}
            </div>
            <Card title="Communication preferences">
              {prefs && (
                <div className="stack">
                  <CheckboxField label="Appointment reminders by email" checked={prefs.appointmentReminders} onChange={(v) => setPrefs({ ...prefs, appointmentReminders: v })} />
                  <CheckboxField label="Tell me by email about new messages and forms" checked={prefs.clinicUpdates} onChange={(v) => setPrefs({ ...prefs, clinicUpdates: v })} />
                  <p className="field__hint">
                    {account.preferences.consentUpdatedAt
                      ? `Last changed ${formatInstant(account.preferences.consentUpdatedAt)}.`
                      : 'Not set yet.'}{' '}
                    With reminders on, we email you when a visit is booked, moved or cancelled, the day before it, and when your next visit is due. With clinic updates on, we email you when a message or a form is waiting here. Emails never contain medical details.
                  </p>
                  <div>
                    <Button loading={busy} onClick={() => void save()}>
                      Save preferences
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          </div>
        )}
      </Async>
    </>
  );
}

/** Who else can open this record online, and a copy of it to take away. */
function AccessCard({ patientId, code }: { patientId: string; code: string }) {
  const toast = useToast();
  const access = useAsync(() => accessApi.portal(patientId), [patientId]);
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      saveJson(await opsApi.portalExport(patientId), `${code}-record.json`);
      toast('Downloaded. Keep the file in a safe place.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Card title="Who can see this record online" subtitle="Each person was checked by the clinic. To remove someone, ask Reception." padded={false}>
        <Async state={access} rows={1}>
          {(people) => (
            <ul className="list">
              {people.map((p) => (
                <li key={p.email + p.since} className="list__item">
                  <div>
                    <div className="list__title" dir="auto">
                      {p.mine ? 'You' : (p.personName ?? RELATIONSHIP_LABEL[p.relationship] ?? p.relationship)}
                    </div>
                    <div className="list__meta">
                      {RELATIONSHIP_LABEL[p.relationship] ?? p.relationship} · {p.email} · since {formatDate(p.since)}
                      {p.until ? ` · until ${formatDate(p.until)}` : ''}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Async>
      </Card>
      <Card title="Take a copy with you" subtitle="Everything shared with you here, in a standard format (HL7 FHIR) that another clinic can read.">
        <Button variant="secondary" loading={busy} icon={<Icon name="download" size={16} />} onClick={() => void download()}>
          Download my record
        </Button>
      </Card>
    </>
  );
}

/* ---------------- Book (inside portal) ---------------- */
export function PatientBookPage() {
  const me = useAsync(() => portalApi.me(), []);
  return (
    <>
      <PageHeader title="Book a visit" subtitle="Choose a dentist and a time. You are already verified." />
      <Async state={me}>{(account) => <BookingWizard mode="portal" portal={{ links: account.links }} />}</Async>
    </>
  );
}
