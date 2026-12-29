import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { chunks, routes } from '../App';
import { AuthProvider, type Session } from '../auth/AuthContext';
import type { Role } from '../auth/roles';
import { ToastProvider } from '../components/ui/Toast';

// The pages of every workspace are ready before a test starts, so that a page shows at once.
await Promise.all(Object.values(chunks).map((c) => c.preload()));

const NAMES: Record<Role, string> = { Doctor: 'Dr. Layla Ahmed', Reception: 'Sara Ahmed', Manager: 'Mona Farid', Patient: 'maya@example.test' };

/** Role defaults, as the server sends them (Clinic.Domain.Business.Permissions). */
export const DEFAULT_PERMISSIONS: Record<Role, string[]> = {
  Doctor: ['stock.use', 'lab.manage', 'equipment.log'],
  Reception: ['billing.view', 'billing.invoice', 'billing.collect', 'insurance.claims', 'stock.use', 'lab.manage', 'equipment.log'],
  Manager: [
    'billing.view', 'billing.invoice', 'billing.collect', 'billing.price', 'billing.refund', 'billing.adjust', 'insurance.claims', 'insurance.manage', 'prices.manage', 'expenses.manage',
    'payroll.manage', 'attendance.manage', 'reports.view', 'stock.use', 'stock.manage', 'lab.manage', 'equipment.log', 'equipment.manage', 'settings.manage',
  ],
  Patient: [],
};

export function fakeSession(role: Role, canProvisionStaff = false, permissions: string[] = DEFAULT_PERMISSIONS[role]): Session {
  return {
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    user: { id: `test-${role}`, displayName: NAMES[role], role, canProvisionStaff, permissions },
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
