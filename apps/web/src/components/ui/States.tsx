import type { ReactNode } from 'react';
import { Button } from './Button';
import { Icon } from './Icon';

/** Shown when a list/page legitimately has nothing yet. Always suggests the next step. */
export function EmptyState({ title, body, action }: { title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state">
      <div className="state__icon" aria-hidden="true">
        <Icon name="inbox" />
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
        <div key={i} className="skeleton" style={{ height: 56, width: `${100 - i * 12}%` }} aria-hidden="true" />
      ))}
    </div>
  );
}
