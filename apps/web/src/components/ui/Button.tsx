import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'link' | 'danger';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  /** Shows a spinner, disables the button and announces the busy state. */
  loading?: boolean;
  loadingLabel?: string;
  icon?: ReactNode;
  iconAfter?: ReactNode;
}

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', block = false) {
  return cx('btn', `btn--${variant}`, size === 'sm' && 'btn--sm', block && 'btn--block');
}

export function Button({
  variant = 'primary',
  size = 'md',
  block,
  loading = false,
  loadingLabel,
  icon,
  iconAfter,
  disabled,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(buttonClass(variant, size, block), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="spinner" aria-hidden="true" /> : icon}
      {children !== undefined && <span>{loading && loadingLabel ? loadingLabel : children}</span>}
      {!loading && iconAfter}
    </button>
  );
}

/** Which phase connects each kind of server action. Single source for honest "not yet" notes. */
export const PHASE_FOR = {
  booking: 3,
  reception: 3,
  clinical: 4,
  portal: 6,
} as const;

export function pendingText(phase: number) {
  return `Connects to the clinic server in Phase ${phase}. Nothing is saved yet.`;
}

/**
 * An action whose server side is not built yet. It stays focusable (aria-disabled, not disabled)
 * so keyboard and screen-reader users can discover *why* it is unavailable. Clicking does nothing.
 */
export function PendingButton({
  phase,
  children,
  variant = 'primary',
  size = 'md',
  icon,
  block,
  note = 'inline',
  describedBy,
  align = 'start',
}: {
  phase: number;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  block?: boolean;
  /** 'inline' renders the reason under the button; 'none' relies on `describedBy` (e.g. a page-level notice). */
  note?: 'inline' | 'none';
  describedBy?: string;
  align?: 'start' | 'end';
}) {
  const noteId = useId();
  const button = (
    <button
      type="button"
      className={buttonClass(variant, size, block)}
      aria-disabled="true"
      aria-describedby={note === 'inline' ? noteId : describedBy}
      title={pendingText(phase)}
      onClick={(e) => e.preventDefault()}
    >
      {icon}
      <span>{children}</span>
    </button>
  );
  if (note === 'none') return button;
  return (
    <span className={cx('pending', align === 'end' && 'pending--end')}>
      {button}
      <span id={noteId} className="pending__note">
        <Icon name="clock" size={12} /> Available in Phase {phase}
      </span>
    </span>
  );
}
