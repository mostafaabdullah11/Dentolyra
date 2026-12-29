import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './Button';
import { plain } from '../../i18n/language';
import { known } from '../../i18n/text';
import { Avatar } from './Avatar';
import { Icon, type IconName } from './Icon';

/** Panel with optional header (title, subtitle, actions), padded body and footer. */
export function Card({
  title,
  subtitle,
  actions,
  footer,
  children,
  className,
  padded = true,
  headingLevel = 2,
  ...rest
}: Omit<HTMLAttributes<HTMLElement>, 'title'> & {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  /** false: children render edge-to-edge (tables, lists). */
  padded?: boolean;
  headingLevel?: 2 | 3;
}) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={cx('card', className)} {...rest}>
      {(title || actions) && (
        <div className="card__head">
          <div>
            {title && <H className="card__title">{title}</H>}
            {subtitle && <p className="card__subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {padded ? <div className="card__body">{children}</div> : children}
      {footer && <div className="card__foot">{footer}</div>}
    </section>
  );
}

export type Tone = 'neutral' | 'info' | 'accent' | 'success' | 'warning' | 'danger' | 'sky';

export function Badge({ tone = 'neutral', dot = true, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) {
  return <span className={cx('badge', `badge--${tone}`, !dot && 'badge--plain')}>{known(children)}</span>;
}

const ALERT_ICON: Record<string, IconName> = { info: 'info', warning: 'alert', error: 'alert', success: 'check' };

export function Alert({
  tone = 'info',
  title,
  children,
  live = false,
  icon,
}: {
  tone?: 'info' | 'warning' | 'error' | 'success';
  title?: ReactNode;
  children?: ReactNode;
  /** Announce politely to assistive tech (async results). Errors are always announced. */
  live?: boolean;
  icon?: IconName;
}) {
  return (
    <div className={cx('alert', `alert--${tone}`)} role={tone === 'error' ? 'alert' : live ? 'status' : undefined}>
      <Icon name={icon ?? ALERT_ICON[tone]} size={18} />
      <div>
        {title && <strong style={{ display: 'block' }}>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className="page-header__title">{title}</h1>
        {subtitle && <p className="page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </header>
  );
}

export type StatTone = 'success' | 'warning' | 'info' | 'danger';
/** The tint behind the icon of a figure, so that a row of them is not one colour. */
const STAT_TONE: Partial<Record<IconName, StatTone>> = { check: 'success', wallet: 'success', clock: 'warning', bell: 'warning', receipt: 'warning', users: 'info', shield: 'info', alert: 'danger' };

export function StatCard({ label, value, hint, icon, tone }: { label: string; value: ReactNode; hint?: string; icon?: IconName; tone?: StatTone }) {
  const tint = tone ?? (icon && STAT_TONE[icon]);
  return (
    <div className="stat">
      {icon && (
        <span className={cx('stat__icon', tint && `stat__icon--${tint}`)} aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
      )}
      <span className="stat__label">{label}</span>
      <strong className={cx('stat__value', typeof value === 'string' && plain(value).length > 7 && 'stat__value--long')}>{known(value)}</strong>
      {hint && <span className="stat__hint">{hint}</span>}
    </div>
  );
}

/** Read-only key/value summary (booking review, profile, appointment details). */
export function Summary({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="summary">
      {items.map((item) => (
        <div className="summary__row" key={item.label}>
          <dt>{item.label}</dt>
          <dd>{known(item.value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Person({ name, meta, size = 'md' }: { name: string; meta?: ReactNode; size?: 'md' | 'lg' }) {
  return (
    <span className="person">
      <Avatar name={name} large={size === 'lg'} />
      <span>
        <span className="person__name">{name}</span>
        {meta && <span className="person__meta">{meta}</span>}
      </span>
    </span>
  );
}

export function Timeline({ items }: { items: { key: string; title: ReactNode; meta?: ReactNode; tone?: 'done' | 'upcoming' }[] }) {
  return (
    <ol className="timeline">
      {items.map((item) => (
        <li key={item.key} data-tone={item.tone}>
          <div className="timeline__title">{item.title}</div>
          {item.meta && <div className="timeline__meta">{item.meta}</div>}
        </li>
      ))}
    </ol>
  );
}
