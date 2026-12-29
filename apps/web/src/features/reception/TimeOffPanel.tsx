import { useState } from 'react';
import { formatDay, formatTime, todayIso } from '../../data/dates';
import { timeOffApi } from '../../data/endpoints';
import type { Doctor, IsoDate, TimeOff } from '../../data/model';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Alert } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { Async } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { comma } from '../../i18n/language';

const CLINIC = 'clinic';

export function timeOffLabel(o: TimeOff) {
  const days = o.from === o.to ? formatDay(o.from) : `${formatDay(o.from)} – ${formatDay(o.to)}`;
  return o.fromTime && o.toTime ? `${days}${comma()}${formatTime(o.fromTime)} – ${formatTime(o.toTime)}` : days;
}

/** Time off that covers (part of) a day for a doctor; clinic closures count for everyone. */
export const offOn = (list: TimeOff[], doctorId: string, date: IsoDate) => list.filter((o) => (o.doctorId === null || o.doctorId === doctorId) && o.from <= date && date <= o.to);

/**
 * Add and remove time that cannot be booked. With `doctors` (Reception) it covers any doctor or the whole clinic;
 * without it (a doctor's own schedule) only the signed-in doctor.
 */
export function TimeOffPanel({ doctors, onChanged }: { doctors?: Doctor[]; onChanged?: () => void }) {
  const toast = useToast();
  const list = useAsync(() => timeOffApi.list(), [], { keepPrevious: true });
  const [who, setWho] = useState('');
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [part, setPart] = useState(false);
  const [times, setTimes] = useState({ from: '09:00', to: '12:00' });
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState<number>();
  const single = from === to;

  async function add() {
    if (doctors && !who) {
      setErrors({ who: 'Choose a doctor or the whole clinic.' });
      return;
    }
    setBusy(true);
    setErrors({});
    setMoved(undefined);
    try {
      const r = await timeOffApi.add({
        doctorId: doctors && who !== CLINIC ? who : undefined,
        wholeClinic: who === CLINIC,
        from,
        to,
        ...(part && single ? { fromTime: times.from, toTime: times.to } : {}),
        reason: reason.trim() || undefined,
      });
      toast('Saved. This time can no longer be booked.');
      setMoved(r.needMoving);
      setReason('');
      list.reload();
      onChanged?.();
    } catch (err) {
      setErrors(err instanceof ApiError && err.body?.errors ? { who: err.field('doctorId'), from: err.field('from'), to: err.field('to'), time: err.field('fromTime') } : { form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  async function remove(o: TimeOff) {
    try {
      await timeOffApi.remove(o.id);
      toast('Removed. This time can be booked again.');
      list.reload();
      onChanged?.();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <div className="stack">
      <div className="form-grid">
        {doctors && (
          <SelectField
            className="span-2"
            label="Who is away?"
            required
            placeholder="Choose"
            value={who}
            error={errors.who}
            onChange={(e) => setWho(e.target.value)}
            options={[{ value: CLINIC, label: 'Whole clinic (holiday or closure)' }, ...doctors.map((d) => ({ value: d.id, label: d.name }))]}
          />
        )}
        <TextField label="First day" type="date" min={todayIso()} value={from} error={errors.from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} />
        <TextField label="Last day" type="date" min={from} value={to} error={errors.to} onChange={(e) => setTo(e.target.value)} />
      </div>
      {single && <CheckboxField checked={part} onChange={setPart} label="Only part of the day" />}
      {single && part && (
        <div className="form-grid">
          <TextField label="From" type="time" step={1800} value={times.from} error={errors.time} onChange={(e) => setTimes({ ...times, from: e.target.value })} />
          <TextField label="To" type="time" step={1800} value={times.to} onChange={(e) => setTimes({ ...times, to: e.target.value })} />
        </div>
      )}
      <TextField label="Reason (optional)" hint="Staff only. Patients just see no free times." maxLength={120} value={reason} onChange={(e) => setReason(e.target.value)} />
      {errors.form && <Alert tone="error">{errors.form}</Alert>}
      <div>
        <Button loading={busy} onClick={() => void add()}>
          Block this time
        </Button>
      </div>
      {!!moved && (
        <Alert tone="warning" live title={`${moved} booked ${moved === 1 ? 'appointment needs' : 'appointments need'} a new time`}>
          Nothing was moved automatically. {doctors ? 'They are listed under Follow-ups.' : 'Reception sees them under Follow-ups and calls the patients.'}
        </Alert>
      )}
      <Async state={list} rows={1}>
        {(items) =>
          items.length ? (
            <ul className="list list--boxed" aria-label="Planned time off">
              {items.map((o) => (
                <li key={o.id} className="list__item">
                  <div>
                    <div className="list__title">
                      {o.doctorId === null ? 'Clinic closed' : doctors ? `${o.doctorName} away` : 'Away'} · {timeOffLabel(o)}
                    </div>
                    {o.reason && <div className="list__meta">{o.reason}</div>}
                  </div>
                  {(doctors || o.doctorId !== null) && (
                    <Button variant="link" size="sm" aria-label={`Remove ${timeOffLabel(o)}`} onClick={() => void remove(o)}>
                      Remove
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No time off planned.</p>
          )
        }
      </Async>
    </div>
  );
}

export function TimeOffDialog({ doctors, close, changed }: { doctors: Doctor[]; close: () => void; changed: () => void }) {
  return (
    <Dialog open wide onClose={close} title="Time off & closures" description="Block days or hours that cannot be booked." footer={<Button variant="secondary" onClick={close}>Close</Button>}>
      <TimeOffPanel doctors={doctors} onChanged={changed} />
    </Dialog>
  );
}
