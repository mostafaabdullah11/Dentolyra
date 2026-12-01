import { useCallback, useMemo, useState } from 'react';
import { clinic } from '../../data/clinic';
import { formatLongDate, formatTime, todayIso } from '../../data/dates';
import type { Appointment, IsoDate, Patient } from '../../data/types';
import type { Reference } from '../../data/useReference';
import { useAsync } from '../../lib/useAsync';
import { normalizeName, normalizePhone, validateContact } from '../../lib/validation';
import { StatusBadge } from '../../components/domain/StatusBadge';
import { Button, PendingButton, PHASE_FOR } from '../../components/ui/Button';
import { Alert, Summary } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { SlotPicker } from '../booking/SlotPicker';

export type DialogState =
  | { kind: 'none' }
  | { kind: 'details'; appointment: Appointment }
  | { kind: 'book'; patientId?: string; doctorId?: string; date?: IsoDate; time?: string }
  | { kind: 'reschedule'; appointment: Appointment }
  | { kind: 'cancel'; appointment: Appointment }
  | { kind: 'register' }
  | { kind: 'patient'; patient: Patient };

export function useReceptionDialogs() {
  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });
  const close = useCallback(() => setDialog({ kind: 'none' }), []);
  return { dialog, open: setDialog, close };
}

/** Renders whichever reception dialog is open. Data-changing confirmations are pending until Phase 3. */
export function ReceptionDialogs({
  dialog,
  open,
  close,
  reference,
  patients,
}: ReturnType<typeof useReceptionDialogs> & { reference: Reference; patients: Patient[] }) {
  const byId = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);
  switch (dialog.kind) {
    case 'details':
      return <DetailsDialog appointment={dialog.appointment} patient={byId.get(dialog.appointment.patientId)} reference={reference} open={open} close={close} />;
    case 'book':
      return <BookDialog key="book" prefill={dialog} reference={reference} patients={patients} open={open} close={close} />;
    case 'reschedule':
      return <BookDialog key={`re-${dialog.appointment.id}`} reschedule={dialog.appointment} reference={reference} patients={patients} open={open} close={close} />;
    case 'cancel':
      return <CancelDialog appointment={dialog.appointment} patient={byId.get(dialog.appointment.patientId)} close={close} />;
    case 'register':
      return <RegisterDialog patients={patients} close={close} />;
    case 'patient':
      return <PatientDialog patient={dialog.patient} reference={reference} open={open} close={close} />;
    default:
      return null;
  }
}

type Ctl = { open: (d: DialogState) => void; close: () => void };

function DetailsDialog({ appointment: a, patient, reference, open, close }: { appointment: Appointment; patient?: Patient; reference: Reference } & Ctl) {
  const changeable = ['scheduled', 'confirmed', 'checked_in'].includes(a.status);
  return (
    <Dialog
      open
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
          {(a.status === 'scheduled' || a.status === 'confirmed') && <PendingButton phase={PHASE_FOR.reception}>Check in</PendingButton>}
          {a.status === 'checked_in' && <PendingButton phase={PHASE_FOR.reception}>Send to doctor</PendingButton>}
        </>
      }
    >
      <Summary
        items={[
          { label: 'Patient', value: patient ? `${patient.fullName} · ${patient.id}` : a.patientId },
          { label: 'Doctor', value: reference.doctor(a.doctorId)?.name ?? '—' },
          { label: 'Service', value: reference.service(a.serviceId)?.name ?? '—' },
          { label: 'Date & time', value: `${formatLongDate(a.date)} · ${formatTime(a.time)}` },
          { label: 'Status', value: <StatusBadge status={a.status} /> },
          ...(a.cancelReason ? [{ label: 'Cancellation reason', value: a.cancelReason }] : []),
        ]}
      />
      <Alert tone="info" icon="lock">
        Reception sees contact and scheduling details only. Medical notes are private to the doctor.
      </Alert>
    </Dialog>
  );
}

function BookDialog({
  prefill,
  reschedule,
  reference,
  patients,
  open,
  close,
}: {
  prefill?: Extract<DialogState, { kind: 'book' }>;
  reschedule?: Appointment;
  reference: Reference;
  patients: Patient[];
} & Ctl) {
  const [patientId, setPatientId] = useState(reschedule?.patientId ?? prefill?.patientId ?? '');
  const [doctorId, setDoctorId] = useState(reschedule?.doctorId ?? prefill?.doctorId ?? '');
  const [serviceId, setServiceId] = useState(reschedule?.serviceId ?? 'S01');
  const [date, setDate] = useState(prefill?.date ?? reschedule?.date ?? todayIso());
  const [time, setTime] = useState(prefill?.time ?? '');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [checked, setChecked] = useState(false);
  const onTime = useCallback((t: string) => setTime(t), []);

  function validate() {
    const e: Record<string, string | undefined> = {};
    if (!patientId) e.patient = 'Select a patient.';
    if (!doctorId) e.doctor = 'Select a doctor.';
    if (!date || date < todayIso()) e.date = 'Select today or a future date.';
    if (!time) e.time = 'Select an available time.';
    setErrors(e);
    setChecked(!Object.values(e).some(Boolean));
  }

  const patient = patients.find((p) => p.id === patientId);
  return (
    <Dialog
      open
      wide
      onClose={close}
      title={reschedule ? 'Reschedule appointment' : 'Book an appointment'}
      description={reschedule ? `Choose a new time for ${patient?.fullName ?? 'this patient'}.` : 'Select a patient, doctor and an available time.'}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          {checked ? (
            <PendingButton phase={PHASE_FOR.booking} align="end">
              {reschedule ? 'Save new time' : 'Confirm appointment'}
            </PendingButton>
          ) : (
            <Button onClick={validate}>Check details</Button>
          )}
        </>
      }
    >
      <div className="form-grid">
        {reschedule ? (
          <div className="span-2">
            <Summary items={[{ label: 'Patient', value: `${patient?.fullName} · ${patient?.id}` }, { label: 'Current time', value: `${formatLongDate(reschedule.date)} · ${formatTime(reschedule.time)}` }]} />
          </div>
        ) : (
          <div className="span-2 row row--end">
            <SelectField
              className="field--grow"
              label="Patient"
              required
              placeholder="Select a patient"
              value={patientId}
              error={errors.patient}
              onChange={(e) => setPatientId(e.target.value)}
              options={patients.map((p) => ({ value: p.id, label: `${p.fullName} · ${p.id} · ${p.phone}` }))}
            />
            <Button variant="secondary" icon={<Icon name="plus" size={18} />} onClick={() => open({ kind: 'register' })}>
              New patient
            </Button>
          </div>
        )}
        <SelectField
          label="Doctor"
          required
          placeholder="Choose a doctor"
          value={doctorId}
          error={errors.doctor}
          onChange={(e) => {
            setDoctorId(e.target.value);
            setChecked(false);
          }}
          options={reference.doctors.map((d) => ({ value: d.id, label: `${d.name} · ${d.specialty}` }))}
        />
        <SelectField label="Service" value={serviceId} onChange={(e) => setServiceId(e.target.value)} options={reference.services.map((s) => ({ value: s.id, label: s.name }))} />
        <TextField
          label="Date"
          type="date"
          min={todayIso()}
          value={date}
          error={errors.date}
          onChange={(e) => {
            setDate(e.target.value);
            setTime('');
            setChecked(false);
          }}
        />
      </div>
      <SlotPicker
        doctorId={doctorId}
        date={date}
        value={time}
        onChange={(t) => {
          onTime(t);
          setChecked(false);
        }}
        ignoreAppointmentId={reschedule?.id}
        error={errors.time}
      />
      {checked && (
        <Alert tone="success" live>
          Details look complete. The server re-checks the slot at confirmation to prevent double booking.
        </Alert>
      )}
    </Dialog>
  );
}

const CANCEL_REASONS = ['Patient requested cancellation', 'Doctor unavailable', 'Duplicate booking', 'Other reason'];

function CancelDialog({ appointment: a, patient, close }: { appointment: Appointment; patient?: Patient; close: () => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  return (
    <Dialog
      open
      onClose={close}
      title="Cancel appointment"
      description="The time becomes available to other patients."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Keep appointment
          </Button>
          {reason ? (
            <PendingButton phase={PHASE_FOR.reception} variant="danger" align="end">
              Confirm cancellation
            </PendingButton>
          ) : (
            <Button variant="danger" onClick={() => setError('Select a cancellation reason.')}>
              Confirm cancellation
            </Button>
          )}
        </>
      }
    >
      <Alert tone="warning">
        Cancel the booking for <strong>{patient?.fullName}</strong> on {formatLongDate(a.date)} at {formatTime(a.time)}?
      </Alert>
      <SelectField
        label="Reason"
        required
        placeholder="Choose a reason"
        value={reason}
        error={!reason ? error : undefined}
        onChange={(e) => setReason(e.target.value)}
        options={CANCEL_REASONS.map((r) => ({ value: r, label: r }))}
      />
    </Dialog>
  );
}

function RegisterDialog({ patients, close }: { patients: Patient[]; close: () => void }) {
  const [form, setForm] = useState({ name: '', phone: '', email: '', dob: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [distinct, setDistinct] = useState(false);
  const [valid, setValid] = useState(false);

  const phone = normalizePhone(form.phone);
  const samePhone = phone.length >= 11 ? patients.filter((p) => p.phone === phone) : [];
  const exactDuplicate = samePhone.find((p) => p.fullName.toLowerCase() === normalizeName(form.name).toLowerCase());

  function update(patch: Partial<typeof form>) {
    setForm((f) => ({ ...f, ...patch }));
    setValid(false);
  }

  function check() {
    const e: Record<string, string | undefined> = validateContact(form, false);
    if (form.dob && form.dob > todayIso()) e.dob = 'Date of birth cannot be in the future.';
    if (exactDuplicate) e.name = `${exactDuplicate.fullName} (${exactDuplicate.id}) is already registered with this phone. Open their record instead.`;
    else if (samePhone.length && !distinct) e.distinct = 'Confirm this is a different person who shares the phone number.';
    setErrors(e);
    setValid(!Object.values(e).some(Boolean));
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
          {valid ? (
            <PendingButton phase={PHASE_FOR.reception} align="end">
              Register patient
            </PendingButton>
          ) : (
            <Button onClick={check}>Check details</Button>
          )}
        </>
      }
    >
      <div className="form-grid">
        <TextField className="span-2" label="Full name" required hint="As shown on the patient's identification." value={form.name} error={errors.name} onChange={(e) => update({ name: e.target.value })} />
        <TextField label="Mobile number" required type="tel" inputMode="numeric" hint="11 digits" value={form.phone} error={errors.phone} onChange={(e) => update({ phone: e.target.value })} />
        <TextField label="Email (optional)" type="email" value={form.email} error={errors.email} onChange={(e) => update({ email: e.target.value })} />
        <TextField label="Date of birth (optional)" type="date" max={todayIso()} value={form.dob} error={errors.dob} onChange={(e) => update({ dob: e.target.value })} />
      </div>
      <Alert tone="info" icon="shield">
        A phone number is contact information, <strong>not a patient identity</strong>. Family members may share one.
      </Alert>
      {samePhone.length > 0 && !exactDuplicate && (
        <div className="stack stack--sm" aria-live="polite">
          <Alert tone="warning" title={`Possible existing patient${samePhone.length > 1 ? 's' : ''} with this phone`}>
            {samePhone.map((p) => `${p.fullName} (${p.id})`).join(', ')}. Never merge patients on a phone number alone.
          </Alert>
          <CheckboxField
            checked={distinct}
            onChange={(v) => {
              setDistinct(v);
              setValid(false);
            }}
            label="I confirm this is a different person who shares this phone number."
          />
          {errors.distinct && !distinct && <span className="field__error">{errors.distinct}</span>}
        </div>
      )}
      {valid && (
        <Alert tone="success" live>
          Details look complete.
        </Alert>
      )}
    </Dialog>
  );
}

function PatientDialog({ patient: p, reference, open, close }: { patient: Patient; reference: Reference } & Ctl) {
  const history = useAsync(() => clinic.listAppointments({ patientId: p.id }), [p.id]);
  return (
    <Dialog
      open
      wide
      onClose={close}
      title="Patient profile"
      description="Reception view — clinical information is not shown."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Close
          </Button>
          <Button icon={<Icon name="plus" size={18} />} onClick={() => open({ kind: 'book', patientId: p.id })}>
            Book for patient
          </Button>
        </>
      }
    >
      <Summary
        items={[
          { label: 'Patient', value: p.fullName },
          { label: 'Patient ID', value: p.id },
          { label: 'Mobile', value: p.phone },
          { label: 'Email', value: p.email ?? 'Not provided' },
          { label: 'Date of birth', value: p.dateOfBirth ?? 'Not recorded' },
        ]}
      />
      <h3>Appointment history</h3>
      {history.status === 'success' && history.data.length ? (
        <ul className="list list--boxed">
          {[...history.data].reverse().map((a) => (
            <li key={a.id} className="list__item">
              <div>
                <div className="list__title">
                  {formatLongDate(a.date)} · {formatTime(a.time)}
                </div>
                <div className="list__meta">
                  {reference.doctor(a.doctorId)?.name} · {reference.service(a.serviceId)?.name}
                </div>
              </div>
              <StatusBadge status={a.status} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{history.status === 'loading' ? 'Loading…' : 'No appointments yet.'}</p>
      )}
    </Dialog>
  );
}
