import { useEffect } from 'react';
import { clinic } from '../../data/clinic';
import { formatTime } from '../../data/dates';
import type { ClockTime, IsoDate } from '../../data/types';
import { useAsync } from '../../lib/useAsync';
import { RadioChips } from '../../components/ui/Choice';
import { LoadingState } from '../../components/ui/States';

/**
 * Shows a doctor's 30-minute slots for a date; booked slots are disabled.
 * Display only — the server re-checks the slot atomically at confirmation (Phase 3).
 */
export function SlotPicker({
  doctorId,
  date,
  value,
  onChange,
  ignoreAppointmentId,
  error,
}: {
  doctorId: string;
  date: IsoDate;
  value: ClockTime | '';
  onChange: (time: ClockTime | '') => void;
  ignoreAppointmentId?: string;
  error?: string;
}) {
  const busy = useAsync(
    () => (doctorId && date ? clinic.busyTimes(doctorId, date, ignoreAppointmentId) : Promise.resolve([])),
    [doctorId, date, ignoreAppointmentId],
  );
  const slots = clinic.slots();

  // Clear a selection that became unavailable after changing doctor/date.
  useEffect(() => {
    if (value && busy.data?.includes(value)) onChange('');
  }, [busy.data, value, onChange]);

  if (!doctorId || !date) {
    return <p className="field__hint">Choose a doctor and a date to see available times.</p>;
  }
  if (busy.status === 'loading') return <LoadingState label="Loading available times" rows={1} />;

  const free = slots.length - (busy.data?.length ?? 0);
  return (
    <RadioChips
      label="Available times"
      hint={free > 0 ? 'Crossed-out times are already booked.' : 'This doctor is fully booked on this day. Try another date.'}
      options={slots}
      value={value}
      onChange={onChange}
      variant="slot"
      disabledOptions={busy.data ?? []}
      renderLabel={formatTime}
      error={error}
    />
  );
}
