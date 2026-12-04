import { hasDevMailbox } from '../../data/clinicClock';
import { Alert } from './Display';

/**
 * Local demo only: emails are not sent; one-time codes go to the development mailbox.
 * Rendered only when the API reports the development mailbox (never in production).
 */
export function DevMailboxHint() {
  if (!hasDevMailbox()) return null;
  return (
    <Alert tone="warning" icon="info" title="Development mode — no real email is sent">
      Open the{' '}
      <a href="/dev/mailbox" target="_blank" rel="noreferrer">
        development mailbox
      </a>{' '}
      to read the one-time code. In production the code arrives by email.
    </Alert>
  );
}
