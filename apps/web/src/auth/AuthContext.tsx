import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiRequest, setUnauthorizedHandler } from '../lib/api';
import { isRole, type Role } from './roles';

export interface SessionUser {
  id: string;
  displayName: string;
  role: Role;
}

export interface Session {
  token: string;
  expiresAt: string;
  user: SessionUser;
}

export type SignOutReason = 'user' | 'expired';

interface AuthState {
  session: Session | null;
  /** Why the last session ended — lets the sign-in page explain an expiry. */
  endedReason: SignOutReason | null;
  /** Phase 0/1 development sign-in as a synthetic user. Replaced in Phase 2. */
  signInAsDevUser: (role: Role) => Promise<Session>;
  signOut: (reason?: SignOutReason) => void;
}

const STORAGE_KEY = 'dental-clinic.session';
const AuthContext = createContext<AuthState | null>(null);

function isExpired(s: Session) {
  return Date.parse(s.expiresAt) <= Date.now();
}

/**
 * Session is kept in sessionStorage (cleared when the tab closes).
 * Phase 2 will revisit storage (e.g. HttpOnly cookie) together with real login.
 * Note: the client-side role only drives navigation; the API enforces every permission.
 */
export function loadStoredSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (!parsed?.token || !isRole(parsed.user?.role) || isExpired(parsed)) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    sessionStorage.removeItem(STORAGE_KEY);
    return null;
  }
}

export function storeSession(session: Session | null) {
  if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  else sessionStorage.removeItem(STORAGE_KEY);
}

export function AuthProvider({ children, initialSession }: { children: ReactNode; initialSession?: Session | null }) {
  const [session, setSession] = useState<Session | null>(() =>
    initialSession !== undefined ? initialSession : loadStoredSession(),
  );
  const [endedReason, setEndedReason] = useState<SignOutReason | null>(null);

  const signOut = useCallback((reason: SignOutReason = 'user') => {
    storeSession(null);
    setSession(null);
    setEndedReason(reason);
  }, []);

  const signInAsDevUser = useCallback(async (role: Role) => {
    const next = await apiRequest<Session>('/api/dev/session', { method: 'POST', body: { role } });
    if (!isRole(next.user?.role) || next.user.role !== role) throw new Error('Unexpected session role from server.');
    storeSession(next);
    setSession(next);
    setEndedReason(null);
    return next;
  }, []);

  // Any 401 on an authenticated call means the token is no longer valid.
  useEffect(() => {
    setUnauthorizedHandler(() => signOut('expired'));
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  // Proactively end the session at its expiry time.
  useEffect(() => {
    if (!session) return;
    const ms = Date.parse(session.expiresAt) - Date.now();
    const timer = window.setTimeout(() => signOut('expired'), Math.min(Math.max(ms, 0), 2 ** 31 - 1));
    return () => window.clearTimeout(timer);
  }, [session, signOut]);

  const value = useMemo(
    () => ({ session, endedReason, signInAsDevUser, signOut }),
    [session, endedReason, signInAsDevUser, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.');
  return ctx;
}
