import type { ReactNode } from 'react';
import { Alert } from './Display';

/**
 * Page-level, visible explanation of which actions are not connected yet.
 * PendingButtons on the page reference it through `describedBy={id}`.
 */
export function PreviewNotice({ id, phase, children }: { id: string; phase: number; children?: ReactNode }) {
  return (
    <div id={id} className="preview-notice">
      <Alert tone="info" icon="clock">
        {children ?? 'You can explore every screen and form here.'} Actions that change data connect to the clinic server in{' '}
        <strong>Phase {phase}</strong>; until then nothing is saved.
      </Alert>
    </div>
  );
}
