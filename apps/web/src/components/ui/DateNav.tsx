import { useId } from 'react';
import { addDays, formatLongDate, todayIso } from '../../data/dates';
import type { IsoDate } from '../../data/model';
import { Button } from './Button';
import { Icon } from './Icon';

/** Previous / Today / Next + jump-to-date. */
export function DateNav({ value, onChange }: { value: IsoDate; onChange: (d: IsoDate) => void }) {
  const id = useId();
  return (
    <div className="date-nav">
      <Button variant="secondary" size="sm" aria-label="Previous day" onClick={() => onChange(addDays(value, -1))} icon={<Icon name="chevronLeft" size={16} />} />
      <strong className="date-nav__label" aria-live="polite">
        {formatLongDate(value)}
      </strong>
      <Button variant="secondary" size="sm" aria-label="Next day" onClick={() => onChange(addDays(value, 1))} icon={<Icon name="chevronRight" size={16} />} />
      <Button variant="soft" size="sm" disabled={value === todayIso()} onClick={() => onChange(todayIso())}>
        Today
      </Button>
      <label htmlFor={id} className="visually-hidden">
        Jump to date
      </label>
      <input id={id} type="date" className="input date-nav__input" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </div>
  );
}
