import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { pathAllowedFor, ROLES } from '../auth/roles';
import { NAVIGATION, visibleItems } from '../components/layout/navigation';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import { apiRequest } from '../lib/api';
import { mockApi } from './mockApi';
import { resetReferenceCache } from '../data/useReference';
import { DEFAULT_PERMISSIONS, fakeSession, jsonResponse, renderApp } from './renderApp';
import { beforeEach } from 'vitest';

beforeEach(() => {
  resetReferenceCache();
  mockApi();
});

describe('roles', () => {
  it('has exactly Doctor, Reception, Manager and Patient', () => {
    expect([...ROLES]).toEqual(['Doctor', 'Reception', 'Manager', 'Patient']);
    expect(Object.keys(NAVIGATION)).toEqual(['Doctor', 'Reception', 'Manager', 'Patient']);
  });

  it('only allows redirects within the role’s own area', () => {
    expect(pathAllowedFor('Doctor', '/doctor/patients')).toBe(true);
    expect(pathAllowedFor('Doctor', '/reception')).toBe(false);
    expect(pathAllowedFor('Patient', '/patientx')).toBe(false);
  });
});

describe('public site', () => {
  it('shows the exact product name, booking CTA, services and dentists', async () => {
    renderApp('/');
    expect(screen.getAllByText('Dentolyra').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { level: 1, name: /your smile/i })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /book appointment/i })[0]).toHaveAttribute('href', '/book');
    expect(await screen.findByRole('heading', { name: 'Filling' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Dr. Layla Ahmed' })).toBeInTheDocument();
  });

  it('filters dentists by specialty and deep-links booking', async () => {
    renderApp('/');
    await userEvent.selectOptions(await screen.findByLabelText('Specialty'), 'Orthodontics');
    expect(screen.queryByRole('heading', { name: 'Dr. Layla Ahmed' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /see available times/i })).toHaveAttribute('href', '/book?doctor=d2');
  });

  it('shows a friendly 404', () => {
    renderApp('/no-such-page');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});

describe('route guards', () => {
  it('sends anonymous users to sign-in', async () => {
    renderApp('/doctor', null);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('asks the server who is signed in before deciding', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/auth/session' ? jsonResponse(fakeSession('Reception')) : jsonResponse([]))));
    renderApp('/reception/calendar');
    expect(await screen.findByRole('heading', { level: 1, name: 'Appointment calendar' })).toBeInTheDocument();
  });

  it('blocks a role from another role’s workspace', () => {
    renderApp('/doctor', fakeSession('Patient'));
    expect(screen.getByRole('heading', { name: /not available to your role/i })).toBeInTheDocument();
  });

  it('ends the session when any API call answers 401', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ title: 'Unauthorized' }, 401)));
    function Probe() {
      const { session, endedReason } = useAuth();
      return (
        <div>
          <span>{session ? 'signed-in' : 'signed-out'}</span>
          <span>{endedReason ?? 'none'}</span>
          <button onClick={() => void apiRequest('/api/doctor/queue').catch(() => undefined)}>call</button>
        </div>
      );
    }
    render(
      <AuthProvider initialSession={fakeSession('Doctor')}>
        <Probe />
      </AuthProvider>,
    );
    expect(screen.getByText('signed-in')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'call' }));
    expect(await screen.findByText('signed-out')).toBeInTheDocument();
    expect(screen.getByText('expired')).toBeInTheDocument();
  });
});

describe('sign-in', () => {
  it('signs staff in with email and password and sends the CSRF header', async () => {
    const { fetchMock } = mockApi({ 'POST /api/auth/staff/login': fakeSession('Doctor') });
    renderApp('/sign-in', null);
    await userEvent.type(screen.getByLabelText(/work email/i), 'layla.ahmed@dentalclinic.test');
    await userEvent.type(screen.getByLabelText(/password/i), 'secret-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { level: 1, name: /dr\. ahmed/i })).toBeInTheDocument();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/auth/staff/login') as unknown as [string, RequestInit & { headers: Record<string, string> }];
    const init = call[1];
    expect(init.headers['X-Requested-With']).toBe('DentalClinic');
    expect(init.credentials).toBe('same-origin');
  });

  it('shows the generic error for a failed staff sign-in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ title: 'Sign-in failed', detail: 'Email or password is incorrect, or the account is temporarily locked.' }, 401)));
    renderApp('/sign-in', null);
    await userEvent.type(screen.getByLabelText(/work email/i), 'x@dentalclinic.test');
    await userEvent.type(screen.getByLabelText(/password/i), 'nope');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/incorrect, or the account is temporarily locked/i);
  });

  it('signs a patient in with an emailed one-time code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/patient/request-code') return jsonResponse({ message: 'If this address can receive email, a 6-digit code is on its way.', retryAfterSeconds: null }, 202);
        if (url === '/api/auth/patient/verify') return jsonResponse(fakeSession('Patient'));
        if (url === '/api/portal/me') return jsonResponse({ email: 'maya@example.test', links: [], preferences: {} });
        return jsonResponse(url.startsWith('/api/public/clinic') ? { today: '2026-12-04', now: new Date().toISOString(), timeZone: 'Africa/Cairo' } : []);
      }),
    );
    renderApp('/sign-in?as=patient', null);
    await userEvent.type(screen.getByLabelText(/email address/i), 'maya@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByText(/a 6-digit code is on its way/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /resend code in/i })).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/6-digit code/i), '123456');
    await userEvent.click(screen.getByRole('button', { name: /verify and sign in/i }));
    expect(await screen.findByRole('navigation', { name: 'Patient portal navigation' })).toBeInTheDocument();
  });

  it('explains when the API is not running', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    renderApp('/sign-in', null);
    await userEvent.type(screen.getByLabelText(/work email/i), 'sara.ahmed@dentalclinic.test');
    await userEvent.type(screen.getByLabelText(/password/i), 'whatever1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be reached/i);
  });
});

describe('workspace navigation', () => {
  // Every sidebar link must open a real, implemented screen (no 404 / placeholder).
  // Business items appear only with a permission; with the role defaults every visible item must work.
  for (const role of ROLES) {
    for (const item of visibleItems(NAVIGATION[role].items, DEFAULT_PERMISSIONS[role])) {
      it(`${role}: "${item.label}" renders its screen`, async () => {
        renderApp(item.to, fakeSession(role));
        const main = screen.getByRole('main');
        expect(await within(main).findByRole('heading', { level: 1 })).toBeInTheDocument();
        expect(within(main).queryByText('Page not found')).not.toBeInTheDocument();
        const nav = screen.getByRole('navigation', { name: `${NAVIGATION[role].label} navigation` });
        expect(within(nav).getByRole('link', { name: item.label })).toHaveAttribute('aria-current', 'page');
      });
    }
  }

  it('shows a breadcrumb with the role area and current page', async () => {
    renderApp('/reception/calendar', fakeSession('Reception'));
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByText('Calendar')).toHaveAttribute('aria-current', 'page');
  });

  it('opens and closes the phone menu drawer with Escape', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    renderApp('/patient', fakeSession('Patient'));
    const menu = screen.getByRole('button', { name: 'Open menu' });
    await userEvent.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    await userEvent.keyboard('{Escape}');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveFocus();
  });
});
