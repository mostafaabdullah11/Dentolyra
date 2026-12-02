import { useEffect } from 'react';
import { formatTime } from '../../data/dates';
import { publicApi } from '../../data/endpoints';
import type { ClockTime, IsoDate } from '../../data/model';
import { useAsync } from '../../lib/useAsync';
import { RadioChips } from '../../components/ui/Choice';
import { ErrorState, LoadingState } from '../../components/ui/States';

/**
 * A doctor's free 30-minute slots on a date, straight from the server. The server re-checks the slot
 * atomically at confirmation, so a time taken meanwhile is reported as a conflict with alternatives.
 */
export function SlotPicker({
  doctorId,
  date,
  value,
  onChange,
  ignoreAppointmentId,
  error,
  refreshKey = 0,
}: {
  doctorId: string;
  date: IsoDate;
  value: ClockTime | '';
  onChange: (time: ClockTime | '') => void;
  ignoreAppointmentId?: string;
  error?: string;
  /** Change to force a reload (e.g. after a conflict). */
  refreshKey?: number;
}) {
  const slots = useAsync(
    () => (doctorId && date ? publicApi.slots(doctorId, date, ignoreAppointmentId) : Promise.resolve({ date, times: [] as string[] })),
    [doctorId, date, ignoreAppointmentId, refreshKey],
  );

  // Clear a selection that is no longer offered after changing doctor/date.
  useEffect(() => {
    if (value && slots.data && !slots.data.times.includes(value)) onChange('');
  }, [slots.data, value, onChange]);

  if (!doctorId || !date) return <p className="field__hint">Choose a doctor and a date to see available times.</p>;
  if (slots.status === 'loading') return <LoadingState label="Loading available times" rows={1} />;
  if (slots.status === 'error') return <ErrorState title="Could not load times" onRetry={slots.reload} />;

  const times = slots.data.times;
  if (!times.length) {
    return (
      <div className="field">
        <span className="field__label">Available times</span>
        <p className="field__hint">No free times on this day. Try another date.</p>
        {error && <span className="field__error">{error}</span>}
      </div>
    );
  }
  return (
    <RadioChips
      label="Available times"
      hint="Only free times are shown."
      options={times}
      value={value}
      onChange={onChange}
      variant="slot"
      renderLabel={formatTime}
      error={error}
    />
  );
}
