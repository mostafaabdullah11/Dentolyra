import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { language } from '../../i18n/language';
import { known } from '../../i18n/text';
import { Icon } from './Icon';

/**
 * Guided multi-select chips (toggle buttons) — routine documentation without typing.
 */
export function ChipMultiSelect({
  label,
  hint,
  options,
  value,
  onChange,
  disabled,
}: {
  label: ReactNode;
  hint?: ReactNode;
  options: readonly string[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const labelId = useId();
  return (
    <div className="field">
      <span id={labelId} className="field__label">
        {label}
      </span>
      {hint && <span className="field__hint">{hint}</span>}
      <div className="chip-group" role="group" aria-labelledby={labelId}>
        {options.map((opt) => {
          const selected = value.includes(opt);
          return (
            <button
              key={opt}
              type="button"
              className="chip"
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => onChange(selected ? value.filter((v) => v !== opt) : [...value, opt])}
            >
              {selected && <Icon name="check" size={14} className="chip__tick" />}
              {known(opt)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Single-choice radio group rendered as chips or time slots.
 * Arrow keys move between options (roving tabindex), as for native radios.
 */
export function RadioChips<T extends string>({
  label,
  hint,
  options,
  value,
  onChange,
  variant = 'chip',
  disabledOptions = [],
  disabled,
  error,
  renderLabel,
  labelHidden = false,
}: {
  label: ReactNode;
  hint?: ReactNode;
  options: readonly T[];
  value: T | '';
  onChange: (next: T) => void;
  variant?: 'chip' | 'slot' | 'card';
  disabledOptions?: readonly T[];
  disabled?: boolean;
  error?: string;
  renderLabel?: (option: T) => ReactNode;
  labelHidden?: boolean;
}) {
  const labelId = useId();
  const errorId = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.filter((o) => !disabledOptions.includes(o));
  const focusTarget = value && enabled.includes(value) ? value : enabled[0];

  function onKeyDown(e: KeyboardEvent, current: T) {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const forward = language() === 'ar' ? 'ArrowLeft' : 'ArrowRight';
    const dir = e.key === forward || e.key === 'ArrowDown' ? 1 : -1;
    const idx = enabled.indexOf(current);
    const next = enabled[(idx + dir + enabled.length) % enabled.length];
    if (next === undefined) return;
    onChange(next);
    refs.current[options.indexOf(next)]?.focus();
  }

  return (
    <div className="field">
      <span id={labelId} className={labelHidden ? 'visually-hidden' : 'field__label'}>
        {label}
      </span>
      {hint && <span className="field__hint">{hint}</span>}
      <div
        className={variant === 'slot' ? 'slots' : variant === 'card' ? 'choice-cards' : 'chip-group'}
        role="radiogroup"
        aria-labelledby={labelId}
        aria-describedby={error ? errorId : undefined}
        aria-invalid={error ? true : undefined}
      >
        {options.map((opt, i) => {
          const isDisabled = disabled || disabledOptions.includes(opt);
          const checked = value === opt;
          return (
            <button
              key={opt}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              className={variant === 'card' ? 'choice-card' : variant}
              disabled={isDisabled}
              tabIndex={opt === focusTarget ? 0 : -1}
              onClick={() => onChange(opt)}
              onKeyDown={(e) => onKeyDown(e, opt)}
            >
              {renderLabel ? renderLabel(opt) : known(opt)}
            </button>
          );
        })}
      </div>
      {error && (
        <span id={errorId} className="field__error">
          {error}
        </span>
      )}
    </div>
  );
}

/** Compact filter switch (e.g. Upcoming / Past / Cancelled). */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  // On a phone a long row scrolls sideways: the chosen part is brought into view, and the page stays where it is.
  useEffect(() => {
    const row = group.current;
    const strip = row?.parentElement;
    if (!row || !strip || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      const chosen = row.querySelector('[aria-pressed="true"]');
      if (!chosen || strip.scrollWidth <= strip.clientWidth) return;
      const box = strip.getBoundingClientRect();
      const part = chosen.getBoundingClientRect();
      if (part.left < box.left) strip.scrollLeft += part.left - box.left - 12;
      else if (part.right > box.right) strip.scrollLeft += part.right - box.right + 12;
    });
    watch.observe(row); // answers at once, and again when the font arrives or the phone is turned
    return () => watch.disconnect();
  }, [value]);
  return (
    <div ref={group} className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** On or off, for a setting that is saved the moment it changes. The label is read out; the page shows it beside the switch. */
export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

/** Progress indicator for multi-step flows (booking). */
export function WizardSteps({ steps, current }: { steps: readonly string[]; current: number }) {
  return (
    <ol className="wizard" aria-label={`Step ${current + 1} of ${steps.length}`}>
      {steps.map((s, i) => (
        <li key={s} data-state={i < current ? 'done' : i === current ? 'current' : 'todo'} aria-current={i === current ? 'step' : undefined}>
          <span>
            {i + 1}. {known(s)}
          </span>
        </li>
      ))}
    </ol>
  );
}
