import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const staffRow = (over: Record<string, unknown> = {}) => ({
  id: 's2', fullName: 'Sara Ahmed', email: 'sara.ahmed@dentalclinic.test', role: 'Reception', active: true, specialty: null,
  canProvisionStaff: false, mustChangePassword: false, deactivatedAt: null, passwordChangedAt: null, locked: false, ...over,
});

describe('Phase 1 — accounts', () => {
  it('a temporary password blocks the workspace until a new password is chosen', async () => {
    const session = fakeSession('Reception');
    session.user.mustChangePassword = true;
    const { calls } = mockApi({
      'POST /api/auth/staff/change-password': { user: { ...session.user, mustChangePassword: false }, expiresAt: session.expiresAt },
    });
    renderApp('/reception', session);
    expect(await screen.findByRole('heading', { name: /choose your own password/i })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: /reception desk navigation/i })).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Current password'), 'TempPassw0rd!');
    await userEvent.type(screen.getByLabelText('New password'), 'short');
    await userEvent.type(screen.getByLabelText('Repeat new password'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Use at least 10 characters.')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/api/auth/staff/change-password')).toBe(false);

    await userEvent.clear(screen.getByLabelText('New password'));
    await userEvent.clear(screen.getByLabelText('Repeat new password'));
    await userEvent.type(screen.getByLabelText('New password'), 'MyOwnPassw0rd');
    await userEvent.type(screen.getByLabelText('Repeat new password'), 'MyOwnPassw0rd');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('navigation', { name: /reception desk navigation/i })).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/api/auth/staff/change-password')!.body).toEqual({ currentPassword: 'TempPassw0rd!', newPassword: 'MyOwnPassw0rd' });
  });

  it('staff can recover a forgotten password with an emailed code', async () => {
    const { calls } = mockApi({
      'GET /api/auth/session': () => jsonResponse({ title: 'Unauthorized' }, 401),
      'POST /api/auth/staff/forgot-password': { message: 'If this is an active staff account, a 6-digit code is on its way.' },
      'POST /api/auth/staff/reset-password': { message: 'Your password was changed. Sign in with the new password.' },
    });
    renderApp('/sign-in', null);
    await userEvent.click(await screen.findByRole('button', { name: 'Forgot password?' }));
    await userEvent.type(screen.getByLabelText('Work email'), 'sara.ahmed@dentalclinic.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset code' }));
    expect(await screen.findByText(/a 6-digit code is on its way/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('6-digit code'), '123456');
    await userEvent.type(screen.getByLabelText('New password'), 'Recovered2026x');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText(/your password was changed/i)).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/api/auth/staff/reset-password')!.body).toEqual({ email: 'sara.ahmed@dentalclinic.test', code: '123456', newPassword: 'Recovered2026x' });
  });

  it('when email is not configured the reason is shown, not a fake success', async () => {
    mockApi({
      'POST /api/auth/staff/forgot-password': () =>
        jsonResponse({ title: 'Email unavailable', detail: 'Email delivery is not configured on this server, so no code could be sent. Please contact the clinic.' }, 503),
    });
    renderApp('/sign-in', null);
    await userEvent.click(await screen.findByRole('button', { name: 'Forgot password?' }));
    await userEvent.type(screen.getByLabelText('Work email'), 'sara.ahmed@dentalclinic.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset code' }));
    expect(await screen.findByText(/email delivery is not configured/i)).toBeInTheDocument();
  });

  it('the clinical lead can deactivate an account after confirming upcoming bookings', async () => {
    let attempts = 0;
    const { calls } = mockApi({
      'GET /api/staff': [staffRow({ id: 'test-Doctor', fullName: 'Dr. Layla Ahmed', role: 'Doctor', canProvisionStaff: true }), staffRow({ id: 'd9', fullName: 'Dr. Leaving Soon', role: 'Doctor', email: 'leaving@dentalclinic.test' })],
      'POST /api/staff/d9/deactivate': () =>
        ++attempts === 1
          ? jsonResponse({ title: 'Doctor has upcoming appointments', detail: '2 upcoming appointment(s) stay booked with this doctor.', requiresConfirmation: true, upcomingAppointments: 2 }, 409)
          : new Response(null, { status: 204 }),
    });
    renderApp('/doctor/team', fakeSession('Doctor', true));
    // No self-deactivation control.
    const self = await screen.findByTestId('staff-sara.ahmed@dentalclinic.test');
    expect(self).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate Dr. Layla Ahmed' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Deactivate Dr. Leaving Soon' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    expect(await within(dialog).findByText(/2 upcoming appointment/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate anyway' }));
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/staff/d9/deactivate').map((c) => c.body)).toEqual([{ confirm: false }, { confirm: true }]));
  });

  it('only the clinical lead sees the team and audit pages in navigation', async () => {
    mockApi();
    const { unmount } = renderApp('/doctor', fakeSession('Doctor', false));
    const nav = await screen.findByRole('navigation', { name: /doctor workspace navigation/i });
    expect(within(nav).queryByRole('link', { name: 'Audit log' })).not.toBeInTheDocument();
    unmount();
    renderApp('/doctor', fakeSession('Doctor', true));
    const leadNav = await screen.findByRole('navigation', { name: /doctor workspace navigation/i });
    expect(within(leadNav).getByRole('link', { name: 'Audit log' })).toBeInTheDocument();
    expect(within(leadNav).getByRole('link', { name: 'Clinic team' })).toBeInTheDocument();
  });

  it('the audit page lists entries and emergency-access reasons', async () => {
    mockApi({
      'GET /api/audit': { items: [{ id: 9, at: '2026-12-02T08:00:00Z', actorType: 'Doctor', actorName: 'Dr. Omar Ali', action: 'EmergencyAccessGranted', entity: 'Patient', entityId: 'p1', patientCode: 'P-1001', detail: null }], nextBefore: null },
      'GET /api/audit/actions': ['EmergencyAccessGranted', 'StaffLogin'],
      'GET /api/audit/emergency-access': [{ id: 'g1', doctorName: 'Dr. Omar Ali', patientId: 'p1', patientCode: 'P-1001', patientName: 'Maya Hassan', reason: 'Covering for Dr. Layla, acute pain', grantedAt: '2026-12-02T08:00:00Z', expiresAt: '2026-12-02T12:00:00Z', active: true }],
    });
    renderApp('/doctor/audit', fakeSession('Doctor', true));
    expect(await screen.findByText('Patient P-1001')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Emergency access' }));
    expect(await screen.findByText('Covering for Dr. Layla, acute pain')).toBeInTheDocument();
  });
});

describe('Phase 1 — clinical access and identity', () => {
  it('a chart outside the doctor’s care offers emergency access with a required reason', async () => {
    let allowed = false;
    const { calls } = mockApi({
      'GET /api/doctor/patients/p9/record': () =>
        allowed
          ? { patient: { id: 'p9', code: 'P-1099', fullName: 'Walk In', dateOfBirth: null, phone: null, email: null }, history: { allergyStatus: 'Unknown', allergies: [], conditions: [], notes: null, recordedAt: null, recordedBy: null }, historyVersions: 0, visits: [], appointments: [], identityCorrections: [] }
          : jsonResponse({ title: 'Forbidden' }, 403),
      'POST /api/doctor/patients/p9/emergency-access': () => {
        allowed = true;
        return { id: 'g1', expiresAt: new Date(Date.now() + 4 * 3600_000).toISOString() };
      },
    });
    renderApp('/doctor/patients/p9', fakeSession('Doctor'));
    expect(await screen.findByRole('heading', { name: /not in your care/i })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Reason for access'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Open with emergency access' }));
    expect(await screen.findByText(/at least 10 characters/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Reason for access'), ' — covering colleague');
    await userEvent.click(screen.getByRole('button', { name: 'Open with emergency access' }));
    expect(await screen.findByRole('heading', { name: 'Walk In' })).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ reason: 'short — covering colleague' });
  });

  it('reception corrects a name with a reason and sees the history', async () => {
    const { calls } = mockApi({
      'GET /api/patients/p1': { patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hasan', dateOfBirth: '1997-06-14', phone: '01000000101', email: null }, appointments: [], portalLinks: [] },
      'GET /api/patients/p1/identity-history': [],
      'PUT /api/patients/p1/identity': { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: '01000000101', email: null },
      'GET /api/patients': [{ patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hasan', dateOfBirth: '1997-06-14', phone: '01000000101', email: null }, lastBooking: null }],
    });
    renderApp('/reception/patients', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'View Maya Hasan' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('button', { name: /correct name or date of birth/i }));
    const name = within(dialog).getByLabelText('Full name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Maya Hassan');
    await userEvent.type(within(dialog).getByLabelText('Reason for correction'), 'Spelling from national ID');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url === '/api/patients/p1/identity')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', reason: 'Spelling from national ID' });
  });
});
