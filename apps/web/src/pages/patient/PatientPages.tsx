import { useCallback, useId, useState } from 'react';
import { Link } from 'react-router';
import { portalData } from '../../data/clinic';
import { addDays, dayOfMonth, formatDate, formatLongDate, formatMonthShort, formatTime, greeting, todayIso } from '../../data/dates';
import type { Appointment, SharedDocument } from '../../data/types';
import { useReference, type Reference } from '../../data/useReference';
import { useAsync } from '../../lib/useAsync';
import { StatusBadge } from '../../components/domain/StatusBadge';
import { Button, buttonClass, PendingButton, PHASE_FOR } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Badge, Card, PageHeader, StatCard, Summary, Timeline } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { PreviewNotice } from '../../components/ui/PreviewNotice';
import { Async, EmptyState } from '../../components/ui/States';
import { BookingWizard } from '../../features/booking/BookingWizard';
import { SlotPicker } from '../../features/booking/SlotPicker';

const isUpcoming = (a: Appointment, today = todayIso()) => a.date >= today && ['scheduled', 'confirmed'].includes(a.status);

function BookButton() {
  return (
    <Link className={buttonClass('primary')} to="/patient/book">
      <Icon name="plus" size={18} /> Book a visit
    </Link>
  );
}

/* ---------------- Overview ---------------- */
export function PatientOverviewPage() {
  const ref = useReference();
  const state = useAsync(async () => {
    const [profile, appointments, care] = await Promise.all([portalData.profile(), portalData.appointments(), portalData.carePlan()]);
    return { profile, appointments, care };
  }, []);

  return (
    <Async state={state} rows={4}>
      {({ profile, appointments, care }) => {
        const upcoming = appointments.filter((a) => isUpcoming(a));
        const next = upcoming[0];
        const done = care.filter((c) => c.status === 'completed').length;
        return (
          <>
            <PageHeader
              eyebrow="Patient portal"
              title={`${greeting()}, ${profile.fullName.split(' ')[0]}`}
              subtitle="Here is what is coming up in your dental care."
              actions={<BookButton />}
            />
            <div className="stats">
              <StatCard label="Upcoming appointments" value={upcoming.length} hint="Your next visits" icon="calendar" />
              <StatCard label="Completed visits" value={appointments.filter((a) => a.status === 'completed').length} hint="Visit history" icon="check" />
              <StatCard label="Care plan" value={`${done} of ${care.length}`} hint="Steps completed" icon="clipboard" />
            </div>
            <div className="grid-main">
              <div className="stack">
                <Card
                  title="Next appointment"
                  subtitle="What you need before your visit."
                  actions={
                    <Link className="btn btn--link btn--sm" to="/patient/appointments">
                      All appointments <Icon name="arrow" size={14} />
                    </Link>
                  }
                >
                  {next ? (
                    <div className="appt-feature">
                      <div className="date-tile" aria-hidden="true">
                        <small>{formatMonthShort(next.date)}</small>
                        <strong>{dayOfMonth(next.date)}</strong>
                      </div>
                      <div>
                        <h3>{ref.data?.service(next.serviceId)?.name}</h3>
                        <p className="muted">
                          {ref.data?.doctor(next.doctorId)?.name} · {formatLongDate(next.date)} at {formatTime(next.time)}
                        </p>
                        <StatusBadge status={next.status} />
                      </div>
                    </div>
                  ) : (
                    <EmptyState compact bare icon="calendar" title="No upcoming appointments" body="Book a visit when you are ready." action={<BookButton />} />
                  )}
                </Card>
                <Card
                  title="Care progress"
                  subtitle="Treatment information your dentist has shared."
                  actions={
                    <Link className="btn btn--link btn--sm" to="/patient/care-plan">
                      View plan <Icon name="arrow" size={14} />
                    </Link>
                  }
                >
                  <div className="progress" role="progressbar" aria-label="Care plan progress" aria-valuemin={0} aria-valuemax={care.length} aria-valuenow={done}>
                    <span style={{ width: `${care.length ? (done / care.length) * 100 : 0}%` }} />
                  </div>
                  <p className="field__hint" style={{ marginTop: 'var(--sp-2)' }}>
                    {done} of {care.length} steps completed
                  </p>
                </Card>
              </div>
              <div className="stack">
                <Card title="Quick actions">
                  <div className="stack stack--sm">
                    <Link className={buttonClass('secondary', 'md', true)} to="/patient/book">
                      Book a visit
                    </Link>
                    <Link className={buttonClass('secondary', 'md', true)} to="/patient/prescriptions">
                      Shared prescriptions
                    </Link>
                    <Link className={buttonClass('secondary', 'md', true)} to="/patient/profile">
                      Contact preferences
                    </Link>
                  </div>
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
  );
}

/* ---------------- Appointments ---------------- */
type Filter = 'upcoming' | 'past' | 'cancelled' | 'all';

export function PatientAppointmentsPage() {
  const ref = useReference();
  const state = useAsync(() => portalData.appointments(), []);
  const [filter, setFilter] = useState<Filter>('upcoming');
  const [dialog, setDialog] = useState<{ kind: 'reschedule' | 'cancel'; appointment: Appointment } | null>(null);
  const noticeId = useId();
  const today = todayIso();

  return (
    <>
      <PageHeader eyebrow="Your visits" title="Appointments" subtitle="Your next visit and your booking history." actions={<BookButton />} />
      <PreviewNotice id={noticeId} phase={PHASE_FOR.portal} />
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
      <Async state={ref}>
        {(reference) => (
          <Async state={state}>
            {(appointments) => {
              const list = appointments.filter((a) =>
                filter === 'all'
                  ? true
                  : filter === 'upcoming'
                    ? isUpcoming(a, today)
                    : filter === 'past'
                      ? a.status === 'completed' || (a.date < today && a.status !== 'cancelled')
                      : a.status === 'cancelled',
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
                              {reference.service(a.serviceId)?.name} · {reference.doctor(a.doctorId)?.name}
                            </div>
                            <div className="list__meta">
                              {formatLongDate(a.date)} at {formatTime(a.time)} · {a.id}
                            </div>
                            <div style={{ marginTop: 6 }}>
                              <StatusBadge status={a.status} />
                            </div>
                          </div>
                          {isUpcoming(a, today) && (
                            <span className="actions">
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
                  {dialog?.kind === 'reschedule' && <RescheduleDialog appointment={dialog.appointment} reference={reference} onClose={() => setDialog(null)} />}
                  {dialog?.kind === 'cancel' && <CancelDialog appointment={dialog.appointment} reference={reference} onClose={() => setDialog(null)} />}
                </Card>
              );
            }}
          </Async>
        )}
      </Async>
    </>
  );
}

function RescheduleDialog({ appointment: a, reference, onClose }: { appointment: Appointment; reference: Reference; onClose: () => void }) {
  const [date, setDate] = useState(addDays(todayIso(), 1));
  const [time, setTime] = useState('');
  const onTime = useCallback((t: string) => setTime(t), []);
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
          {time ? <PendingButton phase={PHASE_FOR.portal} align="end">Confirm change</PendingButton> : <Button disabled>Confirm change</Button>}
        </>
      }
    >
      <Summary
        items={[
          { label: 'Visit', value: reference.service(a.serviceId)?.name ?? '—' },
          { label: 'Dentist', value: reference.doctor(a.doctorId)?.name ?? '—' },
          { label: 'Current time', value: `${formatDate(a.date)} · ${formatTime(a.time)}` },
        ]}
      />
      <TextField
        label="New date"
        type="date"
        min={addDays(todayIso(), 1)}
        max={addDays(todayIso(), 90)}
        value={date}
        onChange={(e) => {
          setDate(e.target.value);
          setTime('');
        }}
      />
      <SlotPicker doctorId={a.doctorId} date={date} value={time} onChange={onTime} ignoreAppointmentId={a.id} />
    </Dialog>
  );
}

function CancelDialog({ appointment: a, reference, onClose }: { appointment: Appointment; reference: Reference; onClose: () => void }) {
  const [reason, setReason] = useState('');
  return (
    <Dialog
      open
      onClose={onClose}
      title="Cancel appointment"
      description="The clinic's cancellation policy applies."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep booking
          </Button>
          {reason ? (
            <PendingButton phase={PHASE_FOR.portal} variant="danger" align="end">
              Cancel appointment
            </PendingButton>
          ) : (
            <Button variant="danger" disabled>
              Cancel appointment
            </Button>
          )}
        </>
      }
    >
      <Alert tone="warning">
        {reference.service(a.serviceId)?.name} with {reference.doctor(a.doctorId)?.name} on {formatLongDate(a.date)} at {formatTime(a.time)}
      </Alert>
      <SelectField
        label="Reason for cancelling"
        hint="Choose a reason to continue."
        placeholder="Select a reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        options={['Schedule conflict', 'Feeling better', 'Booked by mistake', 'Other'].map((r) => ({ value: r, label: r }))}
      />
    </Dialog>
  );
}

/* ---------------- Care plan ---------------- */
export function PatientCarePlanPage() {
  const state = useAsync(() => portalData.carePlan(), []);
  return (
    <>
      <PageHeader eyebrow="Shared by your dentist" title="My care plan" subtitle="What is completed and what comes next." />
      <div className="grid-main">
        <Card title="Care milestones">
          <Async state={state}>
            {(care) =>
              care.length ? (
                <Timeline
                  items={care.map((c) => ({
                    key: c.id,
                    tone: c.status === 'upcoming' ? 'upcoming' : 'done',
                    title: (
                      <span className="row">
                        {c.title} <Badge tone={c.status === 'completed' ? 'success' : 'warning'}>{c.status === 'completed' ? 'Completed' : 'Upcoming'}</Badge>
                      </span>
                    ),
                    meta: `${c.description}${c.date ? ` · ${formatDate(c.date)}` : ''}`,
                  }))}
                />
              ) : (
                <EmptyState compact bare icon="clipboard" title="Nothing shared yet" body="Your dentist shares your care plan after a visit." />
              )
            }
          </Async>
        </Card>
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
    </>
  );
}

/* ---------------- Prescriptions ---------------- */
export function PatientPrescriptionsPage() {
  const ref = useReference();
  const state = useAsync(() => portalData.sharedDocuments(), []);
  const [open, setOpen] = useState<SharedDocument | null>(null);
  return (
    <>
      <PageHeader eyebrow="Shared by your dentist" title="Prescriptions & instructions" subtitle="Documents your dentist has chosen to share. Read-only." />
      <div className="grid-main">
        <Card title="Shared documents" padded={false}>
          <Async state={state}>
            {(docs) =>
              docs.length ? (
                <ul className="list">
                  {docs.map((d) => (
                    <li key={d.id} className="list__item">
                      <div>
                        <div className="list__title">{d.title}</div>
                        <div className="list__meta">
                          {formatDate(d.date)} · {ref.data?.doctor(d.doctorId)?.name} · {d.id}
                        </div>
                      </div>
                      <Button variant="secondary" size="sm" onClick={() => setOpen(d)}>
                        View details
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact bare icon="file" title="No shared documents" body="Prescriptions appear here after your dentist shares them." />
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
      {open && (
        <Dialog open onClose={() => setOpen(null)} title={open.title} description={`${formatDate(open.date)} · ${ref.data?.doctor(open.doctorId)?.name ?? ''}`} footer={<Button variant="secondary" onClick={() => setOpen(null)}>Close</Button>}>
          <p>{open.summary}</p>
          <Alert tone="warning">Synthetic example — not medical advice or a valid prescription.</Alert>
        </Dialog>
      )}
    </>
  );
}

/* ---------------- Profile ---------------- */
export function PatientProfilePage() {
  const state = useAsync(async () => {
    const [profile, preferences] = await Promise.all([portalData.profile(), portalData.preferences()]);
    return { profile, preferences };
  }, []);
  const [editing, setEditing] = useState(false);
  return (
    <>
      <PageHeader
        eyebrow="Your details"
        title="My profile"
        subtitle="Keep your contact preferences up to date."
        actions={
          <Button variant="secondary" icon={<Icon name="edit" size={18} />} onClick={() => setEditing(true)}>
            Edit preferences
          </Button>
        }
      />
      <Async state={state}>
        {({ profile, preferences }) => (
          <div className="grid-main">
            <Card title="Personal details">
              <Summary
                items={[
                  { label: 'Patient ID', value: profile.id },
                  { label: 'Full name', value: profile.fullName },
                  { label: 'Email', value: profile.email ?? 'Not provided' },
                  { label: 'Mobile', value: profile.phone },
                ]}
              />
              <p className="note">To change identity details, contact the clinic. Changes are verified and recorded.</p>
            </Card>
            <Card title="Communication preferences">
              <Summary
                items={[
                  { label: 'Appointment reminders', value: preferences.appointmentReminders ? 'On' : 'Off' },
                  { label: 'Clinic updates', value: preferences.clinicUpdates ? 'On' : 'Off' },
                ]}
              />
            </Card>
            {editing && <PreferencesDialog initial={preferences} onClose={() => setEditing(false)} />}
          </div>
        )}
      </Async>
    </>
  );
}

function PreferencesDialog({ initial, onClose }: { initial: { appointmentReminders: boolean; clinicUpdates: boolean }; onClose: () => void }) {
  const [prefs, setPrefs] = useState(initial);
  const changed = prefs.appointmentReminders !== initial.appointmentReminders || prefs.clinicUpdates !== initial.clinicUpdates;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Communication preferences"
      description="Choose how the clinic may contact you."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {changed ? <PendingButton phase={PHASE_FOR.portal} align="end">Save preferences</PendingButton> : <Button disabled>Save preferences</Button>}
        </>
      }
    >
      <CheckboxField label="Appointment reminders" checked={prefs.appointmentReminders} onChange={(v) => setPrefs({ ...prefs, appointmentReminders: v })} />
      <CheckboxField label="Optional clinic updates" checked={prefs.clinicUpdates} onChange={(v) => setPrefs({ ...prefs, clinicUpdates: v })} />
      <p className="field__hint">No email or SMS is sent automatically in this version.</p>
    </Dialog>
  );
}

/* ---------------- Book (inside portal) ---------------- */
export function PatientBookPage() {
  const state = useAsync(() => portalData.profile(), []);
  return (
    <>
      <PageHeader eyebrow="New booking" title="Book a visit" subtitle="Your contact details are already on file." />
      <Async state={state}>{(profile) => <BookingWizard mode="patient" profile={profile} />}</Async>
    </>
  );
}
