import type { Session } from '../../auth/AuthContext';
import { reportsApi, type Overview } from '../../data/business';

// Share only concurrent requests in the same session. A new branch or any
// completed fetch must never reuse a previous set of financial figures.
const pending = new WeakMap<Session, Promise<Overview>>();

export function overviewFor(session: Session | null | undefined, branchId?: string) {
  if (!session || branchId) return reportsApi.overview(branchId);
  const current = pending.get(session);
  if (current) return current;
  const request = reportsApi.overview().finally(() => pending.delete(session));
  pending.set(session, request);
  return request;
}
