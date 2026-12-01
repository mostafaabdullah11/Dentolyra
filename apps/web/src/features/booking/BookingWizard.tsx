import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { addDays, formatLongDate, formatTime, todayIso } from '../../data/dates';
import type { Patient } from '../../data/types';
import { useReference } from '../../data/useReference';
import { Button, PendingButton, PHASE_FOR } from '../../components/ui/Button';
import { RadioChips, WizardSteps } from '../../components/ui/Choice';
import { Alert, Card, initials, Summary } from '../../components/ui/Display';
import { SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async } from '../../components/ui/States';
import { normalizeName, normalizePhone, validateContact } from '../../lib/validation';
import { SlotPicker } from './SlotPicker';

const STEPS_PUBLIC = ['Dentist & visit', 'Date & time', 'Your details', 'Review'] as const;
const STEPS_PATIENT = ['Dentist & visit', 'Date & time', 'Review'] as const;

/**
 * Booking flow for the public site (guest) and the signed-in patient portal.
 * Every step validates for real; only the final confirmation (email OTP + atomic slot check)
 * is pending until Phases 2–3.
 */
export function BookingWizard({ mode, initialDoctorId = '', profile }: { mode: 'public' | 'patient'; initialDoctorId?: string; profile?: Patient }) {
  const ref = useReference();
  const steps = mode === 'public' ? STEPS_PUBLIC : STEPS_PATIENT;
  const [step, setStep] = useState(0);
  const [doctorId, setDoctorId] = useState(initialDoctorId);
  const [serviceId, setServiceId] = useState('S01');
  const [date, setDate] = useState(addDays(todayIso(), 1));
  const [time, setTime] = useState('');
  const [contact, setContact] = useState({ name: profile?.fullName ?? '', phone: profile?.phone ?? '', email: profile?.email ?? '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const onTime = useCallback((t: string) => setTime(t), []);

  const minDate = addDays(todayIso(), 1);
  const maxDate = addDays(todayIso(), 90);
  const isReview = step === steps.length - 1;

  function next() {
    const e: Record<string, string | undefined> = {};
    if (step === 0 && !doctorId) e.doctor = 'Choose a dentist to continue.';
    if (step === 1) {
      if (!date || date < minDate || date > maxDate) e.date = 'Choose a date within the next 90 days.';
      if (!time) e.time = 'Choose an available time.';
    }
    if (mode === 'public' && step === 2) Object.assign(e, validateContact(contact, true));
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;
    if (mode === 'public' && step === 2) {
      setContact((c) => ({ name: normalizeName(c.name), phone: normalizePhone(c.phone), email: c.email.trim().toLowerCase() }));
    }
    setStep((s) => Math.min(s + 1, steps.length - 1));
  }

  return (
    <Async state={ref} loadingLabel="Loading dentists">
      {(r) => {
        const doctor = r.doctor(doctorId);
        const service = r.service(serviceId);
        return (
          <Card padded className="booking">
            <WizardSteps steps={steps} current={step} />
            <h2 className="booking__title">{steps[step]}</h2>

            {step === 0 && (
              <div className="stack">
                <RadioChips
                  label="Choose a dentist"
                  options={r.doctors.map((d) => d.id)}
                  value={doctorId}
                  onChange={(id) => {
                    setDoctorId(id);
                    setTime('');
                  }}
                  variant="card"
                  error={errors.doctor}
                  renderLabel={(id) => {
                    const d = r.doctor(id)!;
                    return (
                      <span className="doctor-option">
                        <span className="avatar avatar--sky" aria-hidden="true">
                          {initials(d.name)}
                        </span>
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
                  options={r.services.map((s) => ({ value: s.id, label: s.name }))}
                />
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
                  }}
                  className="field--date"
                />
                <SlotPicker doctorId={doctorId} date={date} value={time} onChange={onTime} error={errors.time} />
              </div>
            )}

            {mode === 'public' && step === 2 && (
              <div className="stack">
                <div className="form-grid">
                  <TextField
                    className="span-2"
                    label="Full name"
                    required
                    autoComplete="name"
                    value={contact.name}
                    error={errors.name}
                    onChange={(e) => setContact({ ...contact, name: e.target.value })}
                  />
                  <TextField
                    label="Mobile number"
                    required
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    hint="11 digits, e.g. 010 1234 5678"
                    value={contact.phone}
                    error={errors.phone}
                    onChange={(e) => setContact({ ...contact, phone: e.target.value })}
                  />
                  <TextField
                    label="Email for verification"
                    required
                    type="email"
                    autoComplete="email"
                    hint="We send a one-time code here before confirming."
                    value={contact.email}
                    error={errors.email}
                    onChange={(e) => setContact({ ...contact, email: e.target.value })}
                  />
                </div>
                <Alert tone="info" icon="shield">
                  A phone number is contact information, <strong>not your patient ID</strong>. Medical records are
                  never opened with a name and phone number alone.
                </Alert>
              </div>
            )}

            {isReview && (
              <div className="stack">
                <Summary
                  items={[
                    { label: 'Dentist', value: doctor?.name ?? '—' },
                    { label: 'Visit', value: service?.name ?? '—' },
                    { label: 'Date', value: formatLongDate(date) },
                    { label: 'Time', value: time ? formatTime(time) : '—' },
                    { label: 'Name', value: contact.name },
                    { label: 'Email', value: contact.email || '—' },
                  ]}
                />
                <Alert tone="warning" title="Not booked yet">
                  {mode === 'public'
                    ? 'Email verification arrives in Phase 2 and confirmed booking in Phase 3. Until then no appointment is created and no email is sent.'
                    : 'Confirmed booking arrives in Phase 3. No appointment is created yet.'}
                </Alert>
              </div>
            )}

            <div className="booking__actions">
              {step > 0 ? (
                <Button variant="secondary" icon={<Icon name="back" size={18} />} onClick={() => setStep((s) => s - 1)}>
                  Back
                </Button>
              ) : (
                <Link to={mode === 'public' ? '/' : '/patient'} className="btn btn--secondary">
                  Cancel
                </Link>
              )}
              {isReview ? (
                <PendingButton phase={PHASE_FOR.booking} align="end" icon={<Icon name="check" size={18} />}>
                  {mode === 'public' ? 'Verify email & confirm' : 'Confirm booking'}
                </PendingButton>
              ) : (
                <Button onClick={next} iconAfter={<Icon name="arrow" size={18} />}>
                  Continue
                </Button>
              )}
            </div>
          </Card>
        );
      }}
    </Async>
  );
}
