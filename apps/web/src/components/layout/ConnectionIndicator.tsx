import { useAuth } from '../../auth/AuthContext';
import type { Role } from '../../auth/roles';
import { apiRequest } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Icon } from '../ui/Icon';

const STATUS_PATH: Record<Role, string> = {
  Doctor: '/api/doctor/status',
  Reception: '/api/reception/status',
  Patient: '/api/patient/status',
};

/**
 * Confirms the API accepts this role (server-side policy check). A rejected token ends the
 * session via the global 401 handler; network failure shows "Offline" with a retry.
 */
export function ConnectionIndicator({ role }: { role: Role }) {
  const { session } = useAuth();
  const state = useAsync(() => apiRequest(STATUS_PATH[role], { token: session?.token }), [role, session?.token]);

  if (state.status === 'loading') {
    return (
      <span className="conn" role="status">
        <span className="conn__dot conn__dot--pending" aria-hidden="true" /> <span className="conn__label">Connecting…</span>
      </span>
    );
  }
  if (state.status === 'error') {
    return (
      <button type="button" className="conn conn--error" onClick={state.reload} title="The clinic server could not be reached. Click to retry.">
        <Icon name="alert" size={14} /> Offline · Retry
      </button>
    );
  }
  return (
    <span className="conn" role="status" title="Signed in securely; the server confirmed your role.">
      <span className="conn__dot" aria-hidden="true" /> <span className="conn__label">Connected</span>
    </span>
  );
}
