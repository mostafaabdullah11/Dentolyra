import { useEffect } from 'react';
import { formatDay, formatTime } from '../../data/dates';
import { publicApi } from '../../data/endpoints';
import type { ClockTime, IsoDate } from '../../data/model';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { RadioChips } from '../../components/ui/Choice';
import { ErrorState, LoadingState } from '../../components/ui/States';

/**
 * The times on a date at which a visit of this length fits, straight from the server. The server re-checks the slot
 * atomically at confirmation, so a time taken meanwhile is reported as a conflict with alternatives.
 */
export function SlotPicker({
  doctorId,
  date,
  value,
  onChange,
  minutes,
  onDate,
  ignoreAppointmentId,
  error,
  refreshKey = 0,
}: {
  doctorId: string;
  date: IsoDate;
  value: ClockTime | '';
  onChange: (time: ClockTime | '') => void;
  /** Length of the visit (default 30). */
  minutes?: number;
  /** Lets a full day offer the next free times on other days. */
  onDate?: (date: IsoDate) => void;
  ignoreAppointmentId?: string;
  error?: string;
  /** Change to force a reload (e.g. after a conflict). */
  refreshKey?: number;
}) {
  const slots = useAsync(
    () => (doctorId && date ? publicApi.slots(doctorId, date, minutes, ignoreAppointmentId) : Promise.resolve({ date, times: [], next: [] })),
    [doctorId, date, minutes, ignoreAppointmentId, refreshKey],
  );

  // Clear a selection that is no longer offered after changing doctor/date.
  useEffect(() => {
    // (Only once the new day has loaded: the old day's list says nothing about a time just picked on another day.)
    if (value && slots.data && slots.data.date === date && !slots.data.times.includes(value)) onChange('');
  }, [slots.data, date, value, onChange]);

  if (!doctorId || !date) return <p className="field__hint">Choose a doctor and a date to see available times.</p>;
  if (slots.status === 'loading') return <LoadingState label="Loading available times" rows={1} />;
  if (slots.status === 'error') return <ErrorState title="Could not load times" onRetry={slots.reload} />;

  const times = slots.data.times;
  if (!times.length) {
    const next = slots.data.next ?? [];
    return (
      <div className="field">
        <span className="field__label">Available times</span>
        <p className="field__hint">No free times on this day. {onDate && next.length ? 'Next free times:' : 'Try another date.'}</p>
        {onDate && next.length > 0 && (
          <div className="row" role="group" aria-label="Next free times">
            {next.map((n) => (
              <Button
                key={n.date + n.time}
                variant="secondary"
                size="sm"
                onClick={() => {
                  onDate(n.date);
                  onChange(n.time);
                }}
              >
                {formatDay(n.date)} · {formatTime(n.time)}
              </Button>
            ))}
          </div>
        )}
        {error && <span className="field__error booking-problem" tabIndex={-1}>{error}</span>}
      </div>
    );
  }
  return (
    <RadioChips
      label="Available times"
      hint={minutes && minutes > 30 ? `Only times with ${minutes} free minutes are shown.` : 'Only free times are shown.'}
      options={times}
      value={value}
      onChange={onChange}
      variant="slot"
      renderLabel={formatTime}
      error={error}
    />
  );
}
