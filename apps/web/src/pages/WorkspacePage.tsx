import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import type { Role } from '../auth/roles';
import type { NavItem } from '../components/layout/navigation';
import { Card, PageHeader, Pill } from '../components/ui/Display';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States';
import { apiRequest, ApiError } from '../lib/api';

const STATUS_PATH: Record<Role, string> = {
  Doctor: '/api/doctor/status',
  Reception: '/api/reception/status',
  Patient: '/api/patient/status',
};

type Check = { state: 'loading' } | { state: 'ok' } | { state: 'error'; message: string };

/** Verifies the signed-in role can reach its own protected API area. Demonstrates loading/error/retry states. */
function ConnectionCheck({ role }: { role: Role }) {
  const { session } = useAuth();
  const [check, setCheck] = useState<Check>({ state: 'loading' });

  const run = useCallback(
    (signal?: AbortSignal) => {
      setCheck({ state: 'loading' });
      apiRequest(STATUS_PATH[role], { token: session?.token, signal })
        .then(() => setCheck({ state: 'ok' }))
        .catch((err: unknown) => {
          if ((err as Error).name === 'AbortError') return;
          setCheck({
            state: 'error',
            message:
              err instanceof ApiError && err.isForbidden
                ? 'The server refused access for this role.'
                : 'The clinic server could not be reached.',
          });
        });
    },
    [role, session?.token],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    run(ctrl.signal);
    return () => ctrl.abort();
  }, [run]);

  if (check.state === 'loading') return <LoadingState label="Checking secure connection" rows={1} />;
  if (check.state === 'error') return <ErrorState title="Not connected" body={check.message} onRetry={() => run()} />;
  return (
    <Card>
      <div className="row">
        <Pill tone="success">Connected</Pill>
        <span className="muted">Signed in securely as {role}. The server confirmed access to this workspace.</span>
      </div>
    </Card>
  );
}

/** Honest placeholder for each workspace destination until its phase is implemented. */
export function WorkspacePage({ role, item, isHome }: { role: Role; item: NavItem; isHome: boolean }) {
  return (
    <>
      <PageHeader title={item.label} subtitle={item.description} actions={<Pill tone="info">Phase {item.phase}</Pill>} />
      <div className="stack">
        {isHome && <ConnectionCheck role={role} />}
        <EmptyState
          title="Nothing here yet"
          body={`This screen is built in Phase ${item.phase}. No clinical or personal data is shown in this foundation build.`}
        />
      </div>
    </>
  );
}
