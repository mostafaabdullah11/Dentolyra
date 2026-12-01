import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './Button';

export function Card({ title, children, className, ...rest }: HTMLAttributes<HTMLElement> & { title?: ReactNode }) {
  return (
    <section className={cx('card', className)} {...rest}>
      {title && <h2 className="card__title">{title}</h2>}
      {children}
    </section>
  );
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx('pill', `pill--${tone}`)}>{children}</span>;
}

export function Alert({
  tone = 'info',
  children,
  live = false,
}: {
  tone?: Exclude<Tone, 'neutral' | 'danger'> | 'error';
  children: ReactNode;
  /** Announce politely to assistive tech (use for async results). */
  live?: boolean;
}) {
  return (
    <div className={cx('alert', `alert--${tone}`)} role={tone === 'error' ? 'alert' : live ? 'status' : undefined}>
      {children}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1 className="page-header__title">{title}</h1>
        {subtitle && <p className="page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  );
}
