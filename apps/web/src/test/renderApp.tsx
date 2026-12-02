import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { routes } from '../App';
import { AuthProvider, type Session } from '../auth/AuthContext';
import type { Role } from '../auth/roles';
import { ToastProvider } from '../components/ui/Toast';

const NAMES: Record<Role, string> = { Doctor: 'Dr. Layla Ahmed', Reception: 'Sara Ahmed', Patient: 'maya@example.test' };

export function fakeSession(role: Role, canProvisionStaff = false): Session {
  return {
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    user: { id: `test-${role}`, displayName: NAMES[role], role, canProvisionStaff },
  };
}

/** Renders the real route table. `session: null` = signed out; omitted = ask the (mocked) API. */
export function renderApp(path: string, session?: Session | null) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(
    <AuthProvider initialSession={session}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AuthProvider>,
  );
  return { ...utils, router };
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
