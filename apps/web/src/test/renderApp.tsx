import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { AppRoutes } from '../App';
import { AuthProvider, type Session } from '../auth/AuthContext';
import type { Role } from '../auth/roles';

export function fakeSession(role: Role): Session {
  return {
    token: `test-token-${role}`,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    user: { id: `test-${role}`, displayName: `Sample ${role}`, role },
  };
}

export function renderApp(path: string, session: Session | null = null) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider initialSession={session}>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
