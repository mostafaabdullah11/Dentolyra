import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { addDays, formatLongDate, formatTime, todayIso } from '../../data/dates';
import { portalApi, publicApi } from '../../data/endpoints';
import type { BookingConfirmation, ConflictBody, IsoDate } from '../../data/model';
import { useReference } from '../../data/useReference';
import { ApiError, errorMessage } from '../../lib/api';
import { normalizeName, normalizePhone, validateContact } from '../../lib/validation';
import { Button, buttonClass } from '../../components/ui/Button';
import { RadioChips, WizardSteps } from '../../components/ui/Choice';
import { Avatar } from '../../components/ui/Avatar';
import { Alert, Card, Summary } from '../../components/ui/Display';
import { SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async } from '../../components/ui/States';
import { ClinicContacts } from '../../components/domain/ClinicContacts';
import { useEmailEnabled } from '../../data/clinicClock';
import { SlotPicker } from './SlotPicker';

const PUBLIC_STEPS = ['Dentist & visit', 'Date & time', 'Your details', 'Review'] as const;
const PORTAL_STEPS = ['Dentist & visit', 'Date & time', 'Who is it for?', 'Review'] as const;

export interface PortalContext {
  links: { patientId: string; fullName: string; code: string }[];
}

/**
 * Booking for the public site (guest: name and mobile, email optional) and the signed-in patient portal.
 * The server validates the slot atomically; a lost race returns alternatives to pick from.
 */
export function BookingWizard({
  mode,
  initialDoctorId = '',
  initialServiceId = '',
  initialDate = '',
  portal,
}: {
  mode: 'public' | 'portal';
  initialDoctorId?: string;
  /** From a service of the home page; an unknown one is ignored. */
  initialServiceId?: string;
  initialDate?: IsoDate;
  portal?: PortalContext;
}) {
  const ref = useReference();
  const emailEnabled = useEmailEnabled();
  const steps = mode === 'public' ? PUBLIC_STEPS : PORTAL_STEPS;
  const [step, setStep] = useState(0);
  const [doctorId, setDoctorId] = useState(initialDoctorId);
  const [serviceId, setServiceId] = useState(initialServiceId);
  const [date, setDate] = useState(() => (/^\d{4}-\d{2}-\d{2}$/.test(initialDate) && initialDate >= todayIso() && initialDate <= addDays(todayIso(), 90) ? initialDate : addDays(todayIso(), 1)));
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [contact, setContact] = useState({ name: '', phone: '', email: '' });
  const [patientId, setPatientId] = useState(portal?.links[0]?.patientId ?? '');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState<string>();
  const [conflict, setConflict] = useState<ConflictBody>();
  const [confirmed, setConfirmed] = useState<BookingConfirmation>();
  const [slotRefresh, setSlotRefresh] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    const region = heading.current?.closest('.booking');
    const moved = previousStep.current !== step;
    previousStep.current = step;
    if (!region) return;
    if (conflict) {
      region.querySelector<HTMLElement>('.booking-conflict')?.focus();
    } else if (Object.values(errors).some(Boolean)) {
      const target = region.querySelector<HTMLElement>(
        'input[aria-invalid="true"], [role="radiogroup"][aria-describedby] button[tabindex="0"], .booking-problem',
      );
      (target ?? heading.current)?.focus();
    } else if (moved) heading.current?.focus();
  }, [errors, step, conflict]);

  const onTime = useCallback((t: string) => setTime(t), []);

  useEffect(() => {
    if (ref.data?.services[0] && !ref.data.service(serviceId)) setServiceId(ref.data.services[0].id);
  }, [ref.data, serviceId]);

  const minDate = addDays(todayIso(), mode === 'public' ? 0 : 0);
  const maxDate = addDays(todayIso(), 90);
  const usingLinks = mode === 'portal' && (portal?.links.length ?? 0) > 0;

  function fail(err: unknown) {
    if (err instanceof ApiError && err.isConflict && Array.isArray(err.body?.alternatives)) {
      setConflict(err.body as unknown as ConflictBody);
      setSlotRefresh((n) => n + 1);
      return;
    }
    if (err instanceof ApiError && err.body?.errors) {
      setErrors({
        time: err.field('time'),
        name: err.field('fullName') ?? err.field('contactName'),
        phone: err.field('phone'),
        email: err.field('email'),
        form: err.message,
      });
      return;
    }
    setErrors({ form: errorMessage(err) });
  }

  async function next() {
    const e: Record<string, string | undefined> = {};
    if (step === 0 && !doctorId) e.doctor = 'Choose a dentist to continue.';
    if (step === 1) {
      if (!date || date < minDate || date > maxDate) e.date = 'Choose a date within the next 90 days.';
      if (!time) e.time = 'Choose an available time.';
    }
    if (step === 2 && mode === 'public') Object.assign(e, validateContact(contact, false));
    if (step === 2 && mode === 'portal' && !usingLinks) Object.assign(e, validateContact({ ...contact, email: '' }, false));
    if (step === 2 && usingLinks && !patientId) e.patient = 'Choose who the visit is for.';
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;

    if (mode === 'public' && step === 2) {
      setBusy(true);
      setConflict(undefined);
      try {
        const res = await publicApi.startBooking({
          doctorId,
          serviceId,
          date,
          time,
          fullName: normalizeName(contact.name),
          phone: normalizePhone(contact.phone),
          email: contact.email.trim().toLowerCase() || undefined,
          reason: reason.trim() || undefined,
        });
        setRequestId(res.bookingRequestId);
        setStep(3);
      } catch (err) {
        fail(err);
        if (err instanceof ApiError && err.isConflict) setStep(1);
      } finally {
        setBusy(false);
      }
      return;
    }
    setStep((s) => s + 1);
  }

  async function confirmPublic(alternative?: { date: IsoDate; time: string }) {
    if (!requestId) return;
    setBusy(true);
    setErrors({});
    try {
      const res = await publicApi.confirm({ bookingRequestId: requestId, date: alternative?.date, time: alternative?.time });
      setConfirmed(res);
      setConflict(undefined);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function confirmPortal(alternative?: { date: IsoDate; time: string }) {
    setBusy(true);
    setErrors({});
    try {
      const res = await portalApi.book({
        doctorId,
        serviceId,
        date: alternative?.date ?? date,
        time: alternative?.time ?? time,
        reason: reason.trim() || undefined,
        ...(usingLinks ? { patientId } : { contactName: normalizeName(contact.name), contactPhone: normalizePhone(contact.phone) }),
      });
      setConfirmed(res);
      setConflict(undefined);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  if (confirmed) {
    return (
      <Card className="booking">
        <div className="booking-done" role="status">
          <span className="booking-done__icon" aria-hidden="true">
            <Icon name="check" size={28} />
          </span>
          <h2>Your appointment is confirmed</h2>
          <p className="muted">
            {confirmed.doctorName} · {formatLongDate(confirmed.date)} at {formatTime(confirmed.time)}
          </p>
          <p className="booking-done__ref">
            Booking reference <strong>{confirmed.reference}</strong>
          </p>
          {mode === 'public' && (
            <p className="muted">
              {contact.email.trim() && emailEnabled ? `We will email the details to ${contact.email.trim().toLowerCase()}.` : 'Keep this reference. To change or cancel the visit, call the clinic.'}
            </p>
          )}
          <ClinicContacts />
          <Alert tone="info" icon="shield">
            {mode === 'public'
              ? 'Please bring an ID to your visit. Your booking does not open any medical record; the clinic confirms your identity at check-in.'
              : 'You can see and manage this appointment in your portal.'}
          </Alert>
          <Link className={buttonClass('primary')} to={mode === 'public' ? '/' : '/patient/appointments'}>
            {mode === 'public' ? 'Back to home' : 'View my appointments'}
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <Async state={ref} loadingLabel="Loading dentists">
      {(r) => {
        const doctor = r.doctor(doctorId);
        const service = r.service(serviceId);
        const isLast = step === steps.length - 1;
        return (
          <Card className="booking">
            <WizardSteps steps={steps} current={step} />
            <h2 ref={heading} tabIndex={-1} className="booking__title">{steps[step]}</h2>

            {conflict && (
              <div className="booking-conflict" tabIndex={-1} role="group" aria-label={conflict.title}>
                <Alert tone="warning" title={conflict.title}>
                  <p style={{ margin: '0 0 8px' }}>{conflict.detail}</p>
                  {conflict.alternatives.length > 0 && (
                    <div className="row" role="group" aria-label="Alternative times">
                      {conflict.alternatives.map((a) => (
                        <Button
                          key={a.date + a.time}
                          variant="secondary"
                          size="sm"
                          loading={busy}
                          onClick={() => {
                            setDate(a.date);
                            setTime(a.time);
                            if (mode === 'public' && step === 3) void confirmPublic(a);
                            else if (mode === 'portal' && isLast) void confirmPortal(a);
                            else setConflict(undefined);
                          }}
                        >
                          {formatLongDate(a.date).split(',').slice(0, 2).join(',')} · {formatTime(a.time)}
                        </Button>
                      ))}
                    </div>
                  )}
                </Alert>
              </div>
            )}

            {step === 0 && (
              <div className="stack">
                <RadioChips
                  label="Choose a dentist"
                  options={r.doctors.map((d) => d.id)}
                  value={doctorId}
                  variant="card"
                  onChange={(id) => {
                    setDoctorId(id);
                    setTime('');
                  }}
                  error={errors.doctor}
                  renderLabel={(id) => {
                    const d = r.doctor(id)!;
                    return (
                      <span className="doctor-option">
                        <Avatar name={d.name} />
                        <span>
                          <strong>{d.name}</strong>
                          <small>{d.specialty}</small>
                        </span>
                      </span>
                    );
                  }}
                />
                <SelectField
                  label="What is the visit for?"
                  hint="Not sure? Choose Dental consultation and your dentist will guide you."
                  value={serviceId}
                  onChange={(e) => setServiceId(e.target.value)}
                  options={r.services.map((s) => ({ value: s.id, label: `${s.name} · ${s.durationMinutes} min` }))}
                />
                <TextField label="Anything we should know? (optional)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} hint="For example: pain in a lower tooth." />
              </div>
            )}

            {step === 1 && (
              <div className="stack">
                <TextField
                  label="Appointment date"
                  type="date"
                  min={minDate}
                  max={maxDate}
                  value={date}
                  error={errors.date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setTime('');
                    setConflict(undefined);
                  }}
                  className="field--date"
                />
                <SlotPicker doctorId={doctorId} date={date} minutes={service?.durationMinutes} value={time} onChange={onTime} onDate={setDate} error={errors.time} refreshKey={slotRefresh} />
              </div>
            )}

            {step === 2 && mode === 'public' && (
              <div className="stack">
                <div className="form-grid">
                  <TextField className="span-2" label="Full name" required autoComplete="name" value={contact.name} error={errors.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
                  <TextField label="Mobile number" required type="tel" inputMode="numeric" autoComplete="tel" hint="11 digits, e.g. 010 1234 5678" value={contact.phone} error={errors.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
                  <TextField label="Email (optional)" type="email" autoComplete="email" hint="For the confirmation and a reminder. You can leave it empty." value={contact.email} error={errors.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
                </div>
                <Alert tone="info" icon="shield">
                  A phone number is contact information, <strong>not your patient ID</strong>. Medical records are never opened with a name and phone number alone.
                </Alert>
              </div>
            )}

            {step === 2 && mode === 'portal' && (
              <div className="stack">
                {usingLinks ? (
                  <RadioChips
                    label="Who is the visit for?"
                    variant="card"
                    options={portal!.links.map((l) => l.patientId)}
                    value={patientId}
                    onChange={setPatientId}
                    error={errors.patient}
                    renderLabel={(id) => {
                      const l = portal!.links.find((x) => x.patientId === id)!;
                      return (
                        <span className="doctor-option">
                          <Avatar name={l.fullName} />
                          <span>
                            <strong>{l.fullName}</strong>
                            <small>{l.code}</small>
                          </span>
                        </span>
                      );
                    }}
                  />
                ) : (
                  <>
                    <Alert tone="info">Your account is not linked to a patient record yet, so we need a name and mobile number for this booking.</Alert>
                    <div className="form-grid">
                      <TextField className="span-2" label="Full name" required value={contact.name} error={errors.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
                      <TextField label="Mobile number" required type="tel" inputMode="numeric" value={contact.phone} error={errors.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
                    </div>
                  </>
                )}
              </div>
            )}

            {step === 3 && mode === 'public' && (
              <div className="stack">
                <Summary
                  items={[
                    { label: 'Dentist', value: doctor?.name ?? '—' },
                    { label: 'Visit', value: service?.name ?? '—' },
                    { label: 'Date', value: formatLongDate(date) },
                    { label: 'Time', value: time ? formatTime(time) : '—' },
                    { label: 'Name', value: normalizeName(contact.name) },
                    { label: 'Mobile', value: normalizePhone(contact.phone) },
                    { label: 'Email', value: contact.email.trim() || 'Not given' },
                  ]}
                />
                <p className="muted">Check the details, then confirm. The time is booked only when you confirm.</p>
              </div>
            )}

            {step === 3 && mode === 'portal' && (
              <Summary
                items={[
                  { label: 'Dentist', value: doctor?.name ?? '—' },
                  { label: 'Visit', value: service?.name ?? '—' },
                  { label: 'Date', value: formatLongDate(date) },
                  { label: 'Time', value: time ? formatTime(time) : '—' },
                  { label: 'For', value: usingLinks ? portal!.links.find((l) => l.patientId === patientId)?.fullName ?? '—' : contact.name },
                ]}
              />
            )}

            {errors.form && <div className="booking-problem" tabIndex={-1}><Alert tone="error">{errors.form}</Alert></div>}

            <div className="booking__actions">
              {step > 0 ? (
                <Button variant="secondary" icon={<Icon name="back" size={18} />} disabled={busy} onClick={() => { setStep((s) => s - 1); setConflict(undefined); setErrors({}); }}>
                  Back
                </Button>
              ) : (
                <Link to={mode === 'public' ? '/' : '/patient'} className="btn btn--secondary">
                  Cancel
                </Link>
              )}
              {!isLast ? (
                <Button onClick={() => void next()} loading={busy} iconAfter={<Icon name="arrow" size={18} />}>
                  Continue
                </Button>
              ) : (
                <Button onClick={() => void (mode === 'public' ? confirmPublic() : confirmPortal())} loading={busy} loadingLabel="Booking" icon={<Icon name="check" size={18} />}>
                  Confirm booking
                </Button>
              )}
            </div>
          </Card>
        );
      }}
    </Async>
  );
}
