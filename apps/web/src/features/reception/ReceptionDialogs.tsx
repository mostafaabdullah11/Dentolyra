import { useCallback, useEffect, useState } from 'react';
import { clinicNow, clinicTimePassed, formatInstant } from '../../data/clinicClock';
import { formatLongDate, formatTime, todayIso } from '../../data/dates';
import { receptionApi } from '../../data/endpoints';
import type { Appointment, AppointmentEvent, ConflictBody, IsoDate, PatientSummary } from '../../data/model';
import type { Reference } from '../../data/useReference';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { normalizeName, normalizePhone, validateContact } from '../../lib/validation';
import { STATUS_LABEL, StatusBadge } from '../../components/domain/StatusBadge';
import { Button } from '../../components/ui/Button';
import { RadioChips } from '../../components/ui/Choice';
import { Alert, Summary } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SearchField, SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { LoadingState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { SlotPicker } from '../booking/SlotPicker';
import { minutesLate, NO_SHOW_FROM } from './queue';
import { TimeOffDialog } from './TimeOffPanel';

export type DialogState =
  | { kind: 'none' }
  | { kind: 'details'; appointment: Appointment }
  | { kind: 'book'; patientId?: string; doctorId?: string; serviceId?: string; date?: IsoDate; time?: string; then?: () => void }
  | { kind: 'reschedule'; appointment: Appointment }
  | { kind: 'cancel'; appointment: Appointment }
  | { kind: 'identity'; appointment: Appointment }
  | { kind: 'register'; prefill?: { name?: string; phone?: string; email?: string }; then?: (p: PatientSummary) => void }
  | { kind: 'patient'; patientId: string }
  | { kind: 'timeoff' };

export function useReceptionDialogs() {
  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });
  const close = useCallback(() => setDialog({ kind: 'none' }), []);
  return { dialog, open: setDialog, close };
}

type Ctl = { open: (d: DialogState) => void; close: () => void; changed: () => void; reference: Reference };

/** Renders the open Reception dialog. `changed` reloads the page data after a successful action. */
export function ReceptionDialogs({ dialog, ...ctl }: ReturnType<typeof useReceptionDialogs> & { changed: () => void; reference: Reference }) {
  switch (dialog.kind) {
    case 'details':
      return <DetailsDialog appointment={dialog.appointment} {...ctl} />;
    case 'book':
      return <BookDialog key="book" prefill={dialog} {...ctl} />;
    case 'reschedule':
      return <RescheduleDialog appointment={dialog.appointment} {...ctl} />;
    case 'cancel':
      return <CancelDialog appointment={dialog.appointment} {...ctl} />;
    case 'identity':
      return <IdentityDialog appointment={dialog.appointment} {...ctl} />;
    case 'register':
      return <RegisterDialog prefill={dialog.prefill} then={dialog.then} {...ctl} />;
    case 'patient':
      return <PatientDialog patientId={dialog.patientId} {...ctl} />;
    case 'timeoff':
      return <TimeOffDialog doctors={ctl.reference.doctors} close={ctl.close} changed={ctl.changed} />;
    default:
      return null;
  }
}

/** One place that runs an appointment action and reports success/failure consistently. */
export function useAppointmentAction(changed: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async (key: string, action: () => Promise<unknown>, success: string) => {
      setBusy(key);
      try {
        await action();
        toast(success);
        changed();
        return true;
      } catch (err) {
        toast(errorMessage(err), 'error');
        if (err instanceof ApiError && err.isConflict) changed();
        return false;
      } finally {
        setBusy(null);
      }
    },
    [toast, changed],
  );
  return { run, busy };
}

/** Status-appropriate primary action for an appointment row (same labels everywhere). */
export function AppointmentActions({ a, open, changed, compact = false }: { a: Appointment; open: (d: DialogState) => void; changed: () => void; compact?: boolean }) {
  const { run, busy } = useAppointmentAction(changed);
  const name = a.patientName ?? a.contactName ?? 'patient';
  const today = a.date === todayIso();
  return (
    <span className="actions">
      {a.status === 'Confirmed' && !compact && minutesLate(a, clinicNow()) >= NO_SHOW_FROM && (
        <Button variant="secondary" size="sm" loading={busy === 'noshow'} onClick={() => void run('noshow', () => receptionApi.noShow(a.id, a.version), `${name} marked as no-show`)}>
          No-show
        </Button>
      )}
      {a.status === 'NoShow' && today && !compact && (
        <Button variant="soft" size="sm" loading={busy === 'in'} onClick={() => (a.patientId ? void run('in', () => receptionApi.checkIn(a.id, a.version), `${name} checked in`) : open({ kind: 'identity', appointment: a }))}>
          Arrived late
        </Button>
      )}
      {a.status === 'Confirmed' && today &&
        (a.patientId ? (
          <Button variant="soft" size="sm" loading={busy === 'in'} onClick={() => void run('in', () => receptionApi.checkIn(a.id, a.version), `${name} checked in`)}>
            Check in
          </Button>
        ) : (
          <Button variant="soft" size="sm" onClick={() => open({ kind: 'identity', appointment: a })}>
            Check in
          </Button>
        ))}
      {a.status === 'CheckedIn' && (
        <Button variant="soft" size="sm" loading={busy === 'send'} onClick={() => void run('send', () => receptionApi.sendToDoctor(a.id, a.version), `${name} sent to ${a.doctorName}${a.room ? ` · ${a.room}` : ''}`)}>
          Send to doctor
        </Button>
      )}
      {!compact && (
        <Button variant="secondary" size="sm" onClick={() => open({ kind: 'details', appointment: a })} aria-label={`Details for ${name} at ${formatTime(a.time)}`}>
          Details
        </Button>
      )}
    </span>
  );
}

function DetailsDialog({ appointment, open, close, changed, reference }: { appointment: Appointment } & Ctl) {
  const detail = useAsync(() => receptionApi.appointment(appointment.id), [appointment.id]);
  const { run, busy } = useAppointmentAction(changed);
  const a = detail.data?.appointment ?? appointment;
  const changeable = a.status === 'Confirmed' || a.status === 'CheckedIn';
  const startPassed = clinicTimePassed(a.date, a.time);
  const today = a.date === todayIso();
  const doAndClose = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    if (await run(key, fn, msg)) close();
  };
  return (
    <Dialog
      open
      wide
      onClose={close}
      title="Appointment details"
      description="Confirm you have the right patient before changing a booking."
      footer={
        <>
          {changeable && (
            <>
              <Button variant="danger" onClick={() => open({ kind: 'cancel', appointment: a })}>
                Cancel appointment
              </Button>
              <Button variant="secondary" onClick={() => open({ kind: 'reschedule', appointment: a })}>
                Reschedule
              </Button>
            </>
          )}
          {a.status === 'Confirmed' && startPassed && (
            <Button variant="secondary" loading={busy === 'noshow'} onClick={() => void doAndClose('noshow', () => receptionApi.noShow(a.id, a.version), 'Marked as no-show')}>
              Mark no-show
            </Button>
          )}
          {a.status === 'CheckedIn' && (
            <>
              <Button variant="secondary" loading={busy === 'undo'} onClick={() => void doAndClose('undo', () => receptionApi.undoCheckIn(a.id, a.version), 'Check-in undone')}>
                Undo check-in
              </Button>
              <Button variant="secondary" loading={busy === 'urgent'} onClick={() => void doAndClose('urgent', () => receptionApi.setUrgent(a.id, !a.urgent, a.version), a.urgent ? 'Back in the normal order' : 'Moved to the front of the line')}>
                {a.urgent ? 'Normal order' : 'See first'}
              </Button>
            </>
          )}
          {a.status === 'WithDoctor' && (
            <Button variant="secondary" loading={busy === 'back'} onClick={() => void doAndClose('back', () => receptionApi.backToWaiting(a.id, a.version), 'Back in the waiting room')}>
              Back to waiting room
            </Button>
          )}
          {a.status === 'Confirmed' && a.patientId && !startPassed && !today && (
            <Button
              variant="secondary"
              loading={busy === 'earlier'}
              onClick={() => void doAndClose('earlier', () => receptionApi.addToWaitlist({ patientId: a.patientId!, serviceId: a.serviceId, appointmentId: a.id }), 'Added to the waiting list for an earlier time')}
            >
              Wants an earlier time
            </Button>
          )}
          {a.status === 'Confirmed' && today &&
            (a.patientId ? (
              <Button loading={busy === 'in'} onClick={() => void doAndClose('in', () => receptionApi.checkIn(a.id, a.version), 'Patient checked in')}>
                Check in
              </Button>
            ) : (
              <Button onClick={() => open({ kind: 'identity', appointment: a })}>Confirm identity & check in</Button>
            ))}
          {a.status === 'CheckedIn' && (
            <Button loading={busy === 'send'} onClick={() => void doAndClose('send', () => receptionApi.sendToDoctor(a.id, a.version), `Sent to ${a.doctorName}`)}>
              Send to doctor
            </Button>
          )}
        </>
      }
    >
      <Summary
        items={[
          { label: 'Reference', value: a.reference },
          { label: 'Patient', value: a.patientId ? `${a.patientName} · ${a.patientCode}` : <span>{a.contactName} <em className="muted">(identity not yet confirmed)</em></span> },
          ...(a.contactPhone ? [{ label: 'Booking contact', value: `${a.contactPhone}${a.contactEmail ? ` · ${a.contactEmail}` : ''}` }] : []),
          { label: 'Doctor', value: a.doctorName },
          { label: 'Service', value: `${reference.service(a.serviceId)?.name ?? a.serviceName} · ${a.durationMinutes} min` },
          { label: 'Date & time', value: `${formatLongDate(a.date)} · ${formatTime(a.time)}` },
          { label: 'Status', value: <StatusBadge status={a.status} /> },
          ...(a.cancelReason ? [{ label: 'Cancellation reason', value: a.cancelReason }] : []),
          { label: 'Booked via', value: a.source },
        ]}
      />
      <h3>History</h3>
      {detail.status === 'loading' && <LoadingState rows={1} />}
      {detail.data && (
        <ol className="timeline">
          {detail.data.events.map((e, i) => (
            <li key={i}>
              <div className="timeline__title">
                {historyLine(e)}
                {e.reason && <span className="muted"> · {e.reason}</span>}
              </div>
              <div className="timeline__meta">
                {formatInstant(e.at)} · {e.actorType}
              </div>
            </li>
          ))}
        </ol>
      )}
      <Alert tone="info" icon="lock">
        Reception sees contact and scheduling details only. Medical notes are private to the doctor.
      </Alert>
    </Dialog>
  );
}

const EVENT_LABEL: Record<string, string> = {
  Created: 'Booked',
  ArrivalReported: 'Patient said they have arrived',
  IdentityConfirmed: 'Identity confirmed, patient record attached',
  IdentityCleared: 'Patient record detached again',
  MovedToFront: 'Moved to the front of the line',
  MovedBack: 'Back in the normal order',
  CheckedOut: 'Visit closed at reception',
};

function historyLine(e: AppointmentEvent) {
  if (e.action === 'Rescheduled' && e.fromStart && e.toStart) return `Rescheduled from ${formatInstant(e.fromStart)} to ${formatInstant(e.toStart)}`;
  if (e.action === 'StatusChanged') return `${STATUS_LABEL[e.fromStatus as Appointment['status']] ?? e.fromStatus} → ${STATUS_LABEL[e.toStatus as Appointment['status']] ?? e.toStatus}`;
  return EVENT_LABEL[e.action] ?? e.action;
}

function PatientPicker({ value, onChange, error, onNew }: { value: string; onChange: (id: string, p?: PatientSummary) => void; error?: string; onNew: () => void }) {
  const [query, setQuery] = useState('');
  const results = useAsync(() => receptionApi.patients(query), [query]);
  return (
    <div className="stack stack--sm">
      <div className="row row--end">
        <div className="field--grow">
          <SearchField label="Find patient" placeholder="Search name, phone or patient ID" value={query} onChange={setQuery} />
        </div>
        <Button variant="secondary" icon={<Icon name="plus" size={18} />} onClick={onNew}>
          New patient
        </Button>
      </div>
      {results.status === 'loading' ? (
        <LoadingState rows={1} />
      ) : (
        <SelectField
          label="Patient"
          required
          placeholder={results.data?.length ? 'Select a patient' : 'No matching patients'}
          value={value}
          error={error}
          onChange={(e) => onChange(e.target.value, results.data?.find((r) => r.patient.id === e.target.value)?.patient)}
          options={(results.data ?? []).map(({ patient: p }) => ({ value: p.id, label: `${p.fullName} · ${p.code} · ${p.phone ?? ''}` }))}
        />
      )}
    </div>
  );
}

function BookDialog({ prefill, open, close, changed, reference }: { prefill: Extract<DialogState, { kind: 'book' }> } & Ctl) {
  const toast = useToast();
  const [patientId, setPatientId] = useState(prefill.patientId ?? '');
  const [doctorId, setDoctorId] = useState(prefill.doctorId ?? '');
  const [serviceId, setServiceId] = useState(prefill.serviceId ?? reference.services[0]?.id ?? '');
  const [date, setDate] = useState(prefill.date ?? todayIso());
  const [time, setTime] = useState(prefill.time ?? '');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [conflict, setConflict] = useState<ConflictBody>();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const onTime = useCallback((t: string) => setTime(t), []);

  async function waitlist() {
    if (!patientId) {
      setErrors({ patient: 'Select a patient.' });
      return;
    }
    setBusy(true);
    try {
      await receptionApi.addToWaitlist({ patientId, serviceId, doctorId: doctorId || undefined, note: reason.trim() || undefined });
      toast('Added to the waiting list. Free times appear under Follow-ups.');
      changed();
      close();
    } catch (err) {
      setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  async function submit(alt?: { date: string; time: string }) {
    const e: Record<string, string | undefined> = {};
    if (!patientId) e.patient = 'Select a patient.';
    if (!doctorId) e.doctor = 'Select a doctor.';
    if (!alt && !time) e.time = 'Select an available time.';
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;
    setBusy(true);
    try {
      const a = await receptionApi.book({ patientId, doctorId, serviceId, date: alt?.date ?? date, time: alt?.time ?? time, reason: reason.trim() || undefined });
      toast(`Booked ${a.patientName} with ${a.doctorName} · ${formatLongDate(a.date)} ${formatTime(a.time)}`);
      prefill.then?.();
      changed();
      close();
    } catch (err) {
      if (err instanceof ApiError && err.isConflict) {
        setConflict(err.body as unknown as ConflictBody);
        setRefresh((n) => n + 1);
      } else setErrors({ form: errorMessage(err), time: err instanceof ApiError ? err.field('time') : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      wide
      onClose={close}
      title="Book an appointment"
      description="Select a patient, a doctor and an available time."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button loading={busy} loadingLabel="Booking" onClick={() => void submit()}>
            Confirm appointment
          </Button>
        </>
      }
    >
      <PatientPicker
        value={patientId}
        onChange={(id) => setPatientId(id)}
        error={errors.patient}
        onNew={() => open({ kind: 'register', then: (p) => open({ ...prefill, kind: 'book', patientId: p.id }) })}
      />
      <div className="form-grid">
        <SelectField label="Doctor" required placeholder="Choose a doctor" value={doctorId} error={errors.doctor} onChange={(e) => setDoctorId(e.target.value)} options={reference.doctors.map((d) => ({ value: d.id, label: `${d.name} · ${d.specialty}` }))} />
        <SelectField label="Service" value={serviceId} onChange={(e) => setServiceId(e.target.value)} options={reference.services.map((s) => ({ value: s.id, label: `${s.name} · ${s.durationMinutes} min` }))} />
        <TextField label="Date" type="date" min={todayIso()} value={date} onChange={(e) => { setDate(e.target.value); setTime(''); }} />
        <TextField label="Reason (optional)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <SlotPicker doctorId={doctorId} date={date} minutes={reference.service(serviceId)?.durationMinutes} value={time} onChange={onTime} onDate={setDate} error={errors.time} refreshKey={refresh} />
      <div>
        <Button variant="link" size="sm" disabled={busy} onClick={() => void waitlist()}>
          No suitable time? Add to the waiting list
        </Button>
      </div>
      {conflict && <ConflictAlert conflict={conflict} onPick={(a) => void submit(a)} />}
      {errors.form && <Alert tone="error">{errors.form}</Alert>}
    </Dialog>
  );
}

function ConflictAlert({ conflict, onPick }: { conflict: ConflictBody; onPick: (a: { date: string; time: string }) => void }) {
  return (
    <Alert tone="warning" title={conflict.title}>
      <p style={{ margin: '0 0 8px' }}>{conflict.detail}</p>
      <div className="row">
        {conflict.alternatives.map((a) => (
          <Button key={a.date + a.time} variant="secondary" size="sm" onClick={() => onPick(a)}>
            {a.date === todayIso() ? 'Today' : formatLongDate(a.date).split(',')[1]} · {formatTime(a.time)}
          </Button>
        ))}
      </div>
    </Alert>
  );
}

const RESCHEDULE_REASONS = ['Patient asked to change', 'Doctor unavailable', 'Clinic schedule change', 'Other reason'];

function RescheduleDialog({ appointment: a, close, changed, reference }: { appointment: Appointment } & Ctl) {
  const toast = useToast();
  const [doctorId, setDoctorId] = useState(a.doctorId);
  const [date, setDate] = useState(a.date < todayIso() ? todayIso() : a.date);
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<ConflictBody>();
  const [refresh, setRefresh] = useState(0);
  const onTime = useCallback((t: string) => setTime(t), []);

  async function submit(alt?: { date: string; time: string }) {
    const e = { time: !alt && !time ? 'Select a new time.' : undefined, reason: reason ? undefined : 'Choose a reason.' };
    setErrors(e);
    if (e.time || e.reason) return;
    setBusy(true);
    try {
      const r = await receptionApi.reschedule(a.id, { date: alt?.date ?? date, time: alt?.time ?? time, reason, version: a.version, doctorId });
      toast(`Rescheduled to ${formatLongDate(r.date)} ${formatTime(r.time)}`);
      changed();
      close();
    } catch (err) {
      if (err instanceof ApiError && err.isConflict && err.body?.alternatives) {
        setConflict(err.body as unknown as ConflictBody);
        setRefresh((n) => n + 1);
      } else setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      wide
      onClose={close}
      title="Reschedule appointment"
      description={`${a.patientName ?? a.contactName} with ${a.doctorName}`}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Keep current time
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            Save new time
          </Button>
        </>
      }
    >
      <Summary items={[{ label: 'Current time', value: `${formatLongDate(a.date)} · ${formatTime(a.time)}` }]} />
      <div className="form-grid">
        <SelectField label="Doctor" value={doctorId} onChange={(e) => { setDoctorId(e.target.value); setTime(''); }} options={reference.doctors.map((d) => ({ value: d.id, label: d.name }))} />
        <TextField label="New date" type="date" min={todayIso()} value={date} onChange={(e) => { setDate(e.target.value); setTime(''); }} />
      </div>
      <SlotPicker doctorId={doctorId} date={date} minutes={a.durationMinutes} value={time} onChange={onTime} onDate={setDate} ignoreAppointmentId={a.id} error={errors.time} refreshKey={refresh} />
      <RadioChips label="Reason" options={RESCHEDULE_REASONS} value={reason} onChange={setReason} error={errors.reason} />
      {conflict && <ConflictAlert conflict={conflict} onPick={(x) => void submit(x)} />}
      {errors.form && <Alert tone="error">{errors.form}</Alert>}
    </Dialog>
  );
}

const CANCEL_REASONS = ['Patient requested cancellation', 'Doctor unavailable', 'Duplicate booking', 'Other reason'];
const LEFT = 'Left before being seen';

function CancelDialog({ appointment: a, close, changed }: { appointment: Appointment } & Ctl) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!reason) {
      setError('Choose a cancellation reason.');
      return;
    }
    setBusy(true);
    try {
      await receptionApi.cancel(a.id, reason, a.version);
      toast('Appointment cancelled. The time is free again.');
      changed();
      close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={close}
      title="Cancel appointment"
      description="The time becomes available to other patients. The booking stays in the history."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Keep appointment
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void submit()}>
            Confirm cancellation
          </Button>
        </>
      }
    >
      <Alert tone="warning">
        Cancel the booking for <strong>{a.patientName ?? a.contactName}</strong> on {formatLongDate(a.date)} at {formatTime(a.time)}?
      </Alert>
      <RadioChips label="Reason" options={a.status === 'CheckedIn' ? [LEFT, ...CANCEL_REASONS] : CANCEL_REASONS} value={reason} onChange={setReason} error={error} />
    </Dialog>
  );
}

/** Online bookings carry no PatientId: Reception confirms identity, choosing a chart or registering a new one. */
function IdentityDialog({ appointment: a, open, close, changed }: { appointment: Appointment } & Ctl) {
  const candidates = useAsync(() => receptionApi.identityCandidates(a.id), [a.id]);
  const { run, busy } = useAppointmentAction(changed);
  const [choice, setChoice] = useState('');
  const [error, setError] = useState<string>();
  const checkIn = async (patientId: string) => {
    if (await run('in', () => receptionApi.checkIn(a.id, a.version, patientId), 'Identity confirmed and patient checked in')) close();
  };
  return (
    <Dialog
      open
      wide
      onClose={close}
      title="Confirm identity"
      description="This was booked online. Check the person's ID, then choose their record or register them."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            icon={<Icon name="plus" size={18} />}
            onClick={() => open({ kind: 'register', prefill: { name: a.contactName ?? '', phone: a.contactPhone ?? '', email: a.contactEmail ?? '' }, then: (p) => void checkIn(p.id) })}
          >
            Register as new patient
          </Button>
          <Button loading={busy === 'in'} onClick={() => (choice ? void checkIn(choice) : setError('Choose the matching record, or register a new patient.'))}>
            Confirm & check in
          </Button>
        </>
      }
    >
      <Summary
        items={[
          { label: 'Booked as', value: a.contactName ?? '—' },
          { label: 'Contact', value: `${a.contactPhone ?? ''}${a.contactEmail ? ` · ${a.contactEmail}` : ''}` },
          { label: 'Appointment', value: `${formatLongDate(a.date)} · ${formatTime(a.time)} · ${a.doctorName}` },
        ]}
      />
      <Alert tone="info" icon="shield">
        Never choose a record because the phone or email matches — families share them. Confirm name and date of birth from an ID.
      </Alert>
      {candidates.status === 'loading' && <LoadingState rows={2} />}
      {candidates.data && candidates.data.length > 0 ? (
        <RadioChips
          label="Possible existing records"
          variant="card"
          options={candidates.data.map((p) => p.id)}
          value={choice}
          onChange={(v) => {
            setChoice(v);
            setError(undefined);
          }}
          error={error}
          renderLabel={(id) => {
            const p = candidates.data!.find((x) => x.id === id)!;
            return (
              <span className="doctor-option">
                <span>
                  <strong>{p.fullName}</strong>
                  <small>
                    {p.code} · born {p.dateOfBirth ?? 'not recorded'} · {p.phone}
                  </small>
                </span>
              </span>
            );
          }}
        />
      ) : (
        candidates.data && <p className="muted">No existing records match this booking. Register the patient.</p>
      )}
      {error && !candidates.data?.length && <span className="field__error">{error}</span>}
    </Dialog>
  );
}

function RegisterDialog({ prefill, then, close, changed }: { prefill?: { name?: string; phone?: string; email?: string }; then?: (p: PatientSummary) => void } & Ctl) {
  const toast = useToast();
  const [form, setForm] = useState({ name: prefill?.name ?? '', phone: prefill?.phone ?? '', email: prefill?.email ?? '', dob: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [candidates, setCandidates] = useState<{ list: PatientSummary[]; exact: boolean; detail: string }>();
  const [distinct, setDistinct] = useState(false);
  const [busy, setBusy] = useState(false);

  const update = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (patch.phone !== undefined || patch.name !== undefined) {
      setCandidates(undefined);
      setDistinct(false);
    }
  };

  async function submit() {
    const e: Record<string, string | undefined> = validateContact(form, false);
    if (form.dob && form.dob > todayIso()) e.dob = 'Date of birth cannot be in the future.';
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;
    setBusy(true);
    try {
      const p = await receptionApi.register({
        fullName: normalizeName(form.name),
        phone: normalizePhone(form.phone),
        email: form.email.trim() || undefined,
        dateOfBirth: form.dob || undefined,
        confirmDistinct: distinct,
      });
      toast(`${p.fullName} registered as ${p.code}`);
      changed();
      if (then) then(p);
      else close();
    } catch (err) {
      if (err instanceof ApiError && err.isConflict && Array.isArray(err.body?.candidates)) {
        setCandidates({ list: err.body!.candidates as PatientSummary[], exact: !err.body!.requiresConfirmation, detail: err.message });
      } else if (err instanceof ApiError) {
        setErrors({ name: err.field('fullName'), phone: err.field('phone'), email: err.field('email'), dob: err.field('dateOfBirth'), form: err.body?.errors ? undefined : err.message });
      } else setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={close}
      title="Register a patient"
      description="Quick registration — essential details only."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button loading={busy} disabled={candidates?.exact || (!!candidates && !distinct)} onClick={() => void submit()}>
            Register patient
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <TextField className="span-2" label="Full name" required hint="As shown on the patient's ID." value={form.name} error={errors.name} onChange={(e) => update({ name: e.target.value })} />
        <TextField label="Mobile number" required type="tel" inputMode="numeric" hint="11 digits" value={form.phone} error={errors.phone} onChange={(e) => update({ phone: e.target.value })} />
        <TextField label="Email (optional)" type="email" value={form.email} error={errors.email} onChange={(e) => update({ email: e.target.value })} />
        <TextField label="Date of birth (optional)" type="date" max={todayIso()} value={form.dob} error={errors.dob} onChange={(e) => update({ dob: e.target.value })} />
      </div>
      <Alert tone="info" icon="shield">
        A phone number is contact information, <strong>not a patient identity</strong>. Family members may share one.
      </Alert>
      {candidates && (
        <div className="stack stack--sm" aria-live="polite">
          <Alert tone={candidates.exact ? 'error' : 'warning'} title={candidates.exact ? 'Already registered' : 'Possible existing patient with this phone'}>
            {candidates.list.map((p) => `${p.fullName} (${p.code}${p.dateOfBirth ? `, born ${p.dateOfBirth}` : ''})`).join(', ')}.{' '}
            {candidates.exact ? 'Open their record instead of creating a duplicate.' : 'Never merge patients on a phone number alone.'}
          </Alert>
          {!candidates.exact && <CheckboxField checked={distinct} onChange={setDistinct} label="I checked the ID: this is a different person who shares this phone number." />}
        </div>
      )}
      {errors.form && <Alert tone="error">{errors.form}</Alert>}
    </Dialog>
  );
}

/** Name / date-of-birth correction: needs a documented reason; earlier values are kept in an audited history. */
function IdentityCorrection({ patientId, fullName, dateOfBirth, onSaved }: { patientId: string; fullName: string; dateOfBirth: string; onSaved: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ fullName, dateOfBirth, reason: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const history = useAsync(() => receptionApi.identityHistory(patientId), [patientId, editing]);

  async function save() {
    setBusy(true);
    setErrors({});
    try {
      await receptionApi.correctIdentity(patientId, { fullName: form.fullName, dateOfBirth: form.dateOfBirth || undefined, reason: form.reason });
      toast('Identity corrected; the previous values are kept in the history');
      setEditing(false);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.body?.errors)
        setErrors({ fullName: err.field('fullName'), dateOfBirth: err.field('dateOfBirth'), reason: err.field('reason') });
      else setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="subcard stack stack--sm" aria-label="Identity">
      <div className="row row--between" style={{ alignItems: 'center' }}>
        <h3>Identity</h3>
        {!editing && (
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              setForm({ fullName, dateOfBirth, reason: '' });
              setEditing(true);
            }}
          >
            Correct name or date of birth
          </Button>
        )}
      </div>
      {editing && (
        <>
          <div className="form-grid">
            <TextField label="Full name" value={form.fullName} error={errors.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
            <TextField label="Date of birth" type="date" value={form.dateOfBirth} error={errors.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} />
          </div>
          <TextField
            label="Reason for correction"
            hint="For example: “Spelling corrected from national ID card”."
            value={form.reason}
            error={errors.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
          />
          {errors.form && <Alert tone="error">{errors.form}</Alert>}
          <div className="row">
            <Button variant="secondary" size="sm" loading={busy} onClick={() => void save()}>
              Save correction
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </>
      )}
      {!!history.data?.length && (
        <ul className="list" aria-label="Identity correction history">
          {history.data.map((h) => (
            <li key={`${h.field}-${h.changedAt}`} className="list__item">
              <div>
                <div className="list__title">
                  {h.field === 'FullName' ? 'Name' : 'Date of birth'}: {h.oldValue ?? '—'} → {h.newValue ?? '—'}
                </div>
                <div className="list__meta">
                  {h.reason} · {h.changedBy}, {new Date(h.changedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PatientDialog({ patientId, open, close, changed }: { patientId: string } & Ctl) {
  const toast = useToast();
  const data = useAsync(() => receptionApi.patient(patientId), [patientId]);
  const [contact, setContact] = useState<{ phone: string; email: string }>();
  const [link, setLink] = useState({ email: '', relationship: 'Self' as 'Self' | 'Guardian', confirmed: false });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (data.data && !contact) setContact({ phone: data.data.patient.phone ?? '', email: data.data.patient.email ?? '' });
  }, [data.data, contact]);

  async function saveContact() {
    if (!data.data || !contact) return;
    setBusy('contact');
    try {
      await receptionApi.updateContact(patientId, { fullName: data.data.patient.fullName, phone: normalizePhone(contact.phone), email: contact.email.trim() || undefined });
      toast('Contact details updated');
      data.reload();
      changed();
    } catch (err) {
      setErrors({ phone: err instanceof ApiError ? err.field('phone') : undefined, email: err instanceof ApiError ? err.field('email') : errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  async function addLink() {
    if (!link.confirmed) {
      setErrors({ link: 'Confirm you checked the patient’s ID in person.' });
      return;
    }
    setBusy('link');
    try {
      await receptionApi.linkPortal(patientId, link.email.trim(), link.relationship);
      toast('Portal access linked');
      setLink({ email: '', relationship: 'Self', confirmed: false });
      setErrors({});
      data.reload();
    } catch (err) {
      setErrors({ link: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog
      open
      wide
      onClose={close}
      title="Patient profile"
      description="Reception view — clinical information is not shown here."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Close
          </Button>
          <Button icon={<Icon name="plus" size={18} />} onClick={() => open({ kind: 'book', patientId })}>
            Book for patient
          </Button>
        </>
      }
    >
      {data.status === 'loading' && <LoadingState rows={3} />}
      {data.data && contact && (
        <>
          <Summary
            items={[
              { label: 'Patient', value: data.data.patient.fullName },
              { label: 'Patient ID', value: data.data.patient.code },
              { label: 'Date of birth', value: data.data.patient.dateOfBirth ?? 'Not recorded' },
            ]}
          />
          <IdentityCorrection
            patientId={patientId}
            fullName={data.data.patient.fullName}
            dateOfBirth={data.data.patient.dateOfBirth ?? ''}
            onSaved={() => {
              data.reload();
              changed();
            }}
          />
          <section className="subcard stack stack--sm">
            <h3>Contact details</h3>
            <div className="form-grid">
              <TextField label="Mobile number" value={contact.phone} error={errors.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              <TextField label="Email" type="email" value={contact.email} error={errors.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
            </div>
            <div>
              <Button variant="secondary" size="sm" loading={busy === 'contact'} onClick={() => void saveContact()}>
                Save contact details
              </Button>
            </div>
          </section>
          <section className="subcard stack stack--sm">
            <h3>Patient portal access</h3>
            {data.data.portalLinks.length ? (
              <ul className="list list--boxed">
                {data.data.portalLinks.map((l) => (
                  <li key={l.id} className="list__item">
                    <div>
                      <div className="list__title">{l.email}</div>
                      <div className="list__meta">
                        {l.relationship} · verified {new Date(l.verifiedAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}
                      </div>
                    </div>
                    <Button
                      variant="link"
                      size="sm"
                      onClick={async () => {
                        await receptionApi.unlinkPortal(patientId, l.id);
                        toast('Portal access removed');
                        data.reload();
                      }}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No portal account is linked. The patient sees bookings only, not records.</p>
            )}
            <div className="form-grid">
              <TextField label="Portal email" type="email" value={link.email} onChange={(e) => setLink({ ...link, email: e.target.value })} />
              <SelectField
                label="Relationship"
                value={link.relationship}
                onChange={(e) => setLink({ ...link, relationship: e.target.value as 'Self' | 'Guardian' })}
                options={[
                  { value: 'Self', label: 'The patient themself' },
                  { value: 'Guardian', label: 'Parent / guardian' },
                ]}
              />
            </div>
            <CheckboxField checked={link.confirmed} onChange={(v) => setLink({ ...link, confirmed: v })} label="I checked this person’s ID in person and they may see this patient’s shared records." />
            {errors.link && <span className="field__error">{errors.link}</span>}
            <div>
              <Button variant="secondary" size="sm" loading={busy === 'link'} disabled={!link.email} onClick={() => void addLink()}>
                Link portal access
              </Button>
            </div>
          </section>
          <h3>Appointments</h3>
          {data.data.appointments.length ? (
            <ul className="list list--boxed">
              {data.data.appointments.map((a) => (
                <li key={a.id} className="list__item">
                  <div>
                    <div className="list__title">
                      {formatLongDate(a.date)} · {formatTime(a.time)}
                    </div>
                    <div className="list__meta">
                      {a.doctorName} · {a.serviceName}
                    </div>
                  </div>
                  <StatusBadge status={a.status} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No appointments yet.</p>
          )}
        </>
      )}
    </Dialog>
  );
}
