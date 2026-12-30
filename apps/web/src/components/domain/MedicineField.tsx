import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { drugApi, type DrugBrief } from '../../data/drugs';
import { drugKind, writtenName } from '../../features/drugs/drugKind';
import { known } from '../../i18n/text';
import { cx } from '../ui/Button';
import { Icon } from '../ui/Icon';

interface Option {
  key: string;
  value: string;
  detail?: string | null;
}

/**
 * A medicine by its generic name or a brand: suggestions come from the drug reference and the clinic's own list, and any
 * other text may still be written. A misspelled name brings the names that are near it. Arrow keys choose, Enter takes the
 * choice, Escape closes the list.
 */
export function MedicineField({
  label,
  hint,
  error,
  value,
  onChange,
  onPick,
  onLeave,
  clinicList = NONE,
  placeholder,
  autoFocus,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  value: string;
  onChange: (text: string) => void;
  /** Called when a suggestion is chosen, or on Enter with the text as it is. */
  onPick?: (text: string) => void;
  /** Called with the text when the field loses the focus. */
  onLeave?: (text: string) => void;
  clinicList?: readonly string[];
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [matches, setMatches] = useState<{ text: string; close: boolean; drugs: DrugBrief[] }>();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const list = useRef<HTMLUListElement>(null);
  const text = value.trim();
  // Never let a quick Enter choose a suggestion for the previous spelling.
  const found = open && matches?.text === text ? matches : NOTHING;

  useEffect(() => {
    if (!open || text.length < 2) {
      setMatches(undefined);
      return;
    }
    let current = true;
    const timer = window.setTimeout(() => {
      // Without the reference the field still works as a plain text field with the clinic's own list.
      drugApi.search(text).then(
        (r) => {
          if (!current) return;
          setActive(-1);
          setMatches({ text, close: r.close, drugs: r.drugs });
        },
        () => current && setMatches(undefined),
      );
    }, 140);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text, open]);

  const low = text.toLowerCase();
  const own = low.length < 2 ? [] : clinicList.filter((m) => m.toLowerCase().includes(low) && !found.drugs.some((d) => d.name.toLowerCase() === m.toLowerCase())).slice(0, 4);
  const close = found.close && !own.length; // a name of the clinic's list is a real hit: no need to ask
  const options: Option[] = [
    ...(found.close && own.length ? [] : found.drugs).slice(0, 8).map((d) => ({ key: d.id, value: writtenName(d), detail: drugKind(d) })),
    ...own.map((m) => ({ key: `own-${m}`, value: m, detail: 'Clinic list' })),
  ].filter((o) => o.value.toLowerCase() !== low);
  const shown = open && options.length > 0;

  const pick = (option: Option) => {
    onChange(option.value);
    setOpen(false);
    setActive(-1);
    onPick?.(option.value);
  };
  const move = (to: number) => {
    const next = (to + options.length) % options.length;
    setActive(next);
    list.current?.children[next]?.scrollIntoView?.({ block: 'nearest' });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' && options.length) {
      e.preventDefault();
      setOpen(true);
      move(active + 1);
    } else if (e.key === 'ArrowUp' && shown) {
      e.preventDefault();
      move(active <= 0 ? options.length - 1 : active - 1);
    } else if (e.key === 'Enter' && shown && options[active]) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === 'Enter' && onPick && text) {
      e.preventDefault();
      setOpen(false);
      onPick(text);
    } else if (e.key === 'Escape' && shown) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="field medicine-field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="medicine-field__box">
        <span className="medicine-field__icon" aria-hidden="true">
          <Icon name="pill" size={18} />
        </span>
        <input
          id={id}
          className="input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls={`${id}-list`}
          aria-activedescendant={shown && active >= 0 ? `${id}-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={cx(hint ? `${id}-hint` : undefined, error ? `${id}-error` : undefined) || undefined}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onBlur={() => {
            setOpen(false);
            onLeave?.(value);
          }}
          onKeyDown={onKey}
        />
        {shown && (
          <div className="medicine-field__list">
            {close && <p aria-hidden="true">Did you mean</p>}
            <ul ref={list} id={`${id}-list`} role="listbox" aria-label={close ? 'Did you mean' : label}>
              {options.map((o, i) => (
                <li
                  key={o.key}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? 'is-active' : undefined}
                  onPointerDown={(e) => {
                    e.preventDefault(); // keeps the focus in the field
                    pick(o);
                  }}
                >
                  <span>{o.value}</span>
                  {o.detail && <small>{known(o.detail)}</small>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {hint && (
        <span id={`${id}-hint`} className="field__hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} className="field__error">
          {error}
        </span>
      )}
    </div>
  );
}

const NONE: readonly string[] = [];
const NOTHING = { close: false, drugs: [] };
