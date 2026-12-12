import { useCallback, useState } from 'react';
import { useBeforeUnload, useBlocker } from 'react-router';
import { Button } from './Button';
import { Dialog } from './Dialog';

/**
 * Stops in-app navigation and tab closing while a form has unsaved changes, and asks what to do.
 * Use one per page (React Router supports a single active blocker).
 */
export function LeaveGuard({ when, what, onSave }: { when: boolean; what: string; onSave?: () => Promise<boolean> }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname);
  const [saving, setSaving] = useState(false);
  useBeforeUnload(
    useCallback(
      (e: BeforeUnloadEvent) => {
        if (when) e.preventDefault();
      },
      [when],
    ),
  );
  return (
    <Dialog
      open={blocker.state === 'blocked'}
      onClose={() => blocker.reset?.()}
      title="Leave without saving?"
      description={`You have changes to ${what} that are not saved.`}
      footer={
        <>
          <Button variant="secondary" onClick={() => blocker.reset?.()}>
            Keep editing
          </Button>
          <Button variant="danger" onClick={() => blocker.proceed?.()}>
            Discard changes
          </Button>
          {onSave && (
            <Button
              loading={saving}
              onClick={async () => {
                setSaving(true);
                const ok = await onSave();
                setSaving(false);
                if (ok) blocker.proceed?.();
                else blocker.reset?.();
              }}
            >
              Save and leave
            </Button>
          )}
        </>
      }
    >
      <p>If you leave now, these changes are lost.</p>
    </Dialog>
  );
}
