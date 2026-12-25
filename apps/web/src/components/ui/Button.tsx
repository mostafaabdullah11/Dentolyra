import type { ButtonHTMLAttributes, ReactNode } from 'react';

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
      {children !== undefined && <span className="btn__label">{loading && loadingLabel ? loadingLabel : children}</span>}
      {!loading && iconAfter}
    </button>
  );
}
