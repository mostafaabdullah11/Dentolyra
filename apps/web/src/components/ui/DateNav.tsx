import { useId } from 'react';
import { addDays, formatDay, formatLongDate, todayIso, weekOf } from '../../data/dates';
import type { IsoDate } from '../../data/model';
import { Button } from './Button';
import { Icon } from './Icon';

/** Previous / Today / Next + jump-to-date, by day or by week. */
export function DateNav({ value, onChange, by = 'day' }: { value: IsoDate; onChange: (d: IsoDate) => void; by?: 'day' | 'week' }) {
  const id = useId();
  const step = by === 'week' ? 7 : 1;
  const week = weekOf(value);
  return (
    <div className="date-nav">
      <Button variant="secondary" size="sm" aria-label={`Previous ${by}`} onClick={() => onChange(addDays(value, -step))} icon={<Icon name="chevronLeft" size={16} />} />
      <strong className="date-nav__label" aria-live="polite">
        {by === 'week' ? `${formatDay(week[0]!)} – ${formatDay(week[6]!)}` : formatLongDate(value)}
      </strong>
      <Button variant="secondary" size="sm" aria-label={`Next ${by}`} onClick={() => onChange(addDays(value, step))} icon={<Icon name="chevronRight" size={16} />} />
      <Button variant="soft" size="sm" disabled={by === 'week' ? week.includes(todayIso()) : value === todayIso()} onClick={() => onChange(todayIso())}>
        Today
      </Button>
      <label htmlFor={id} className="visually-hidden">
        Jump to date
      </label>
      <input id={id} type="date" className="input date-nav__input" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </div>
  );
}
