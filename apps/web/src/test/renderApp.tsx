import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { routes } from '../App';
import { AuthProvider, type Session } from '../auth/AuthContext';
import type { Role } from '../auth/roles';

/** Display names match the synthetic sample data the dev users map to. */
const NAMES: Record<Role, string> = { Doctor: 'Dr. Layla Ahmed', Reception: 'Sara Ahmed', Patient: 'Maya Hassan' };

export function fakeSession(role: Role): Session {
  return {
    token: `test-token-${role}`,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    user: { id: `test-${role}`, displayName: NAMES[role], role },
  };
}

export function renderApp(path: string, session: Session | null = null) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(
    <AuthProvider initialSession={session}>
      <RouterProvider router={router} />
    </AuthProvider>,
  );
  return { ...utils, router };
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
