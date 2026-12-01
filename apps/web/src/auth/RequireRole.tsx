import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from './AuthContext';
import type { Role } from './roles';

/**
 * Client-side route guard for navigation/UX only.
 * Real enforcement happens on the API (role policies); never rely on this for security.
 */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { session } = useAuth();
  const location = useLocation();

  if (!session) {
    const from = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/sign-in?from=${from}`} replace />;
  }
  if (session.user.role !== role) {
    return <Navigate to="/forbidden" replace />;
  }
  return <>{children}</>;
}
