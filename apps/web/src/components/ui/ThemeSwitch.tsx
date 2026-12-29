import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { setThemeChoice, useTheme, type ThemeChoice } from '../../lib/theme';
import { cx } from './Button';
import { Icon, type IconName } from './Icon';

const OPTIONS: { value: ThemeChoice; label: string; icon: IconName }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'auto', label: 'Same as this device', icon: 'monitor' },
];

/**
 * Light, dark, or the device's own setting (the default). A small menu: the arrow keys move between the three choices,
 * Escape closes it and gives the focus back to the button.
 */
export function ThemeSwitch({ className, withLabel = false }: { className?: string; withLabel?: boolean }) {
  const { choice, shown } = useTheme();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];

  useEffect(() => {
    if (!open) return;
    (items().find((i) => i.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus();
    const outside = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === 'Tab') setOpen(false);
  };

  const pick = (value: ThemeChoice) => {
    setThemeChoice(value);
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div className={cx('theme-switch', className)}>
      <button
        ref={button}
        type="button"
        className="btn btn--ghost btn--sm theme-switch__button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Colour theme"
        title="Colour theme"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={shown === 'dark' ? 'moon' : 'sun'} size={18} />
        {withLabel && <span className="btn__label">Colour theme</span>}
      </button>
      {open && (
        <div ref={menu} role="menu" aria-label="Colour theme" className="theme-switch__menu" onKeyDown={onKey}>
          {OPTIONS.map((o) => (
            <button key={o.value} type="button" role="menuitemradio" tabIndex={-1} aria-checked={choice === o.value} className="theme-switch__item" onClick={() => pick(o.value)}>
              <Icon name={o.icon} size={18} />
              <span>{o.label}</span>
              {choice === o.value && <Icon name="check" size={16} className="theme-switch__tick" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
