import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { LoadingState } from '../components/ui/States';
import { RequiredTwoStep } from '../features/account/TwoStep';
import { ForcedPasswordChange } from '../pages/AccountPages';
import { useAuth } from './AuthContext';
import type { Role } from './roles';

/**
 * Client-side route guard for navigation/UX only.
 * Real enforcement happens on the API (role policies); never rely on this for security.
 */
export function RequireRole({ role, children }: { role: Role | Role[]; children: ReactNode }) {
  const roles = Array.isArray(role) ? role : [role];
  const { session } = useAuth();
  const location = useLocation();

  if (session === undefined) {
    return (
      <div className="center-page">
        <LoadingState label="Checking your session" rows={1} />
      </div>
    );
  }
  if (!session) {
    const from = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/sign-in?from=${from}${roles.includes('Patient') ? '&as=patient' : ''}`} replace />;
  }
  if (!roles.includes(session.user.role)) {
    return <Navigate to="/forbidden" replace />;
  }
  if (session.user.mustChangePassword) return <ForcedPasswordChange />;
  if (session.user.mustSetUpTwoStep) return <RequiredTwoStep />;
  return <>{children}</>;
}
