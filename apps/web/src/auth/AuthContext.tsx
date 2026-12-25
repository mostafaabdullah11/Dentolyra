import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, apiRequest, setUnauthorizedHandler } from '../lib/api';
import { isRole, type Role } from './roles';
import { draftBackup } from '../features/visit/draftBackup';

export interface SessionUser {
  id: string;
  displayName: string;
  role: Role;
  canProvisionStaff: boolean;
  /** Signed in with a temporary password: must choose their own before working. */
  mustChangePassword?: boolean;
  /** The clinic requires two-step sign-in and this account has not set it up yet. */
  mustSetUpTwoStep?: boolean;
  /** Business permissions (Phase 8), read from the server at sign-in. Navigation only: the API checks every one again. */
  permissions?: string[];
}

export interface Session {
  expiresAt: string;
  user: SessionUser;
}

export type SignOutReason = 'user' | 'expired';

interface AuthState {
  /** undefined while the initial session check runs. */
  session: Session | null | undefined;
  endedReason: SignOutReason | null;
  /** Signs in, or answers with a ticket when a second step is needed. */
  signInStaff: (email: string, password: string) => Promise<Session | { ticket: string }>;
  signInStaffCode: (ticket: string, code: string) => Promise<Session>;
  /** Takes over a session the server has just issued (after setting up two-step sign-in). */
  acceptSession: (session: Session) => Session;
  requestPatientCode: (email: string) => Promise<{ message: string; retryAfterSeconds: number | null }>;
  verifyPatientCode: (email: string, code: string) => Promise<Session>;
  signOut: (reason?: SignOutReason) => Promise<void>;
  /** Staff: change own password; the server issues a fresh session. */
  changePassword: (currentPassword: string, newPassword: string) => Promise<Session>;
}

const AuthContext = createContext<AuthState | null>(null);

function validSession(s: Session | null | undefined): s is Session {
  return !!s && isRole(s.user?.role) && Date.parse(s.expiresAt) > Date.now();
}

/**
 * The session lives in an HttpOnly cookie managed by the API; this context only mirrors who is signed in.
 * Client-side role checks drive navigation only — the API enforces every permission.
 */
export function AuthProvider({ children, initialSession }: { children: ReactNode; initialSession?: Session | null }) {
  const [session, setSession] = useState<Session | null | undefined>(initialSession);
  const [endedReason, setEndedReason] = useState<SignOutReason | null>(null);

  useEffect(() => {
    if (initialSession !== undefined) return;
    let active = true;
    apiRequest<Session>('/api/auth/session', { quiet401: true })
      .then((s) => active && setSession(validSession(s) ? s : null))
      .catch(() => active && setSession(null));
    return () => {
      active = false;
    };
  }, [initialSession]);

  const accept = useCallback((s: Session) => {
    if (!validSession(s)) throw new Error('Unexpected session from server.');
    setSession(s);
    setEndedReason(null);
    return s;
  }, []);

  const signInStaff = useCallback(
    async (email: string, password: string) => {
      const r = await api.post<Session | { twoStep: true; ticket: string }>('/api/auth/staff/login', { email, password }, { quiet401: true });
      return 'ticket' in r ? { ticket: r.ticket } : accept(r);
    },
    [accept],
  );

  const signInStaffCode = useCallback(
    async (ticket: string, code: string) => accept(await api.post<Session>('/api/auth/staff/login/code', { ticket, code }, { quiet401: true })),
    [accept],
  );

  const requestPatientCode = useCallback(
    (email: string) => api.post<{ message: string; retryAfterSeconds: number | null }>('/api/auth/patient/request-code', { email }),
    [],
  );

  const verifyPatientCode = useCallback(
    async (email: string, code: string) => accept(await api.post<Session>('/api/auth/patient/verify', { email, code }, { quiet401: true })),
    [accept],
  );

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) =>
      accept(await api.post<Session>('/api/auth/staff/change-password', { currentPassword, newPassword })),
    [accept],
  );

  const signOut = useCallback(async (reason: SignOutReason = 'user') => {
    // A deliberate sign-out leaves nothing clinical behind in this tab (an expired session keeps the backup for the same doctor).
    if (reason === 'user') draftBackup.clearAll();
    setSession(null);
    setEndedReason(reason);
    try {
      await api.post('/api/auth/logout', undefined, { quiet401: true });
    } catch {
      /* already signed out on the server */
    }
  }, []);

  // Any 401 on an authenticated call means the session ended (expired, revoked, signed out elsewhere).
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSession((current) => {
        if (current) setEndedReason('expired');
        return null;
      });
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // End the session in the UI at its expiry time.
  useEffect(() => {
    if (!session) return;
    const ms = Date.parse(session.expiresAt) - Date.now();
    const timer = window.setTimeout(() => void signOut('expired'), Math.min(Math.max(ms, 0), 2 ** 31 - 1));
    return () => window.clearTimeout(timer);
  }, [session, signOut]);

  const value = useMemo(
    () => ({ session, endedReason, signInStaff, signInStaffCode, acceptSession: accept, requestPatientCode, verifyPatientCode, signOut, changePassword }),
    [session, endedReason, signInStaff, signInStaffCode, accept, requestPatientCode, verifyPatientCode, signOut, changePassword],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.');
  return ctx;
}
