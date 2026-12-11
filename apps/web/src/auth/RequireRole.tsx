import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { LoadingState } from '../components/ui/States';
import { ForcedPasswordChange } from '../pages/AccountPages';
import { useAuth } from './AuthContext';
import type { Role } from './roles';

/**
 * Client-side route guard for navigation/UX only.
 * Real enforcement happens on the API (role policies); never rely on this for security.
 */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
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
    return <Navigate to={`/sign-in?from=${from}${role === 'Patient' ? '&as=patient' : ''}`} replace />;
  }
  if (session.user.role !== role) {
    return <Navigate to="/forbidden" replace />;
  }
  if (session.user.mustChangePassword) return <ForcedPasswordChange />;
  return <>{children}</>;
}
