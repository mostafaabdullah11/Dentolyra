import type { ReactNode } from 'react';
import { ApiError } from '../../lib/api';
import type { AsyncState } from '../../lib/useAsync';
import { Button, cx } from './Button';
import { Icon, type IconName } from './Icon';

/** Shown when a list/page legitimately has nothing yet. Always suggests the next step. */
export function EmptyState({
  title,
  body,
  action,
  icon = 'inbox',
  compact = false,
  bare = false,
}: {
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
  compact?: boolean;
  bare?: boolean;
}) {
  return (
    <div className={cx('state', compact && 'state--compact', bare && 'state--bare')}>
      <div className="state__icon" aria-hidden="true">
        <Icon name={icon} />
      </div>
      <h2 className="state__title">{title}</h2>
      {body && <p className="state__body">{body}</p>}
      {action}
    </div>
  );
}

/** Recoverable failure with a retry action. */
export function ErrorState({
  title = 'Something went wrong',
  body = 'Please try again. If the problem continues, contact the clinic administrator.',
  onRetry,
}: {
  title?: string;
  body?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="state state--error" role="alert">
      <div className="state__icon" aria-hidden="true">
        <Icon name="alert" />
      </div>
      <h2 className="state__title">{title}</h2>
      <p className="state__body">{body}</p>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Skeleton placeholder that mirrors the shape of the coming content. */
export function LoadingState({ label = 'Loading', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="stack">
      <span className="visually-hidden">{label}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ height: 56, width: `${100 - i * 10}%` }} aria-hidden="true" />
      ))}
    </div>
  );
}

/** Renders loading / error / success for a `useAsync` result so every screen behaves the same. */
export function Async<T>({
  state,
  children,
  loadingLabel,
  rows,
}: {
  state: AsyncState<T> & { reload: () => void };
  children: (data: T) => ReactNode;
  loadingLabel?: string;
  rows?: number;
}) {
  if (state.status === 'loading') return <LoadingState label={loadingLabel} rows={rows} />;
  if (state.status === 'error') {
    const body =
      state.error instanceof ApiError && state.error.isForbidden
        ? 'You do not have access to this information.'
        : 'We could not load this information. Check your connection and try again.';
    return <ErrorState title="Could not load" body={body} onRetry={state.reload} />;
  }
  return <>{children(state.data)}</>;
}
