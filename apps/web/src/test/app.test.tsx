import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { pathAllowedFor, ROLES } from '../auth/roles';
import { NAVIGATION } from '../components/layout/navigation';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

describe('roles', () => {
  it('has exactly Doctor, Reception and Patient', () => {
    expect([...ROLES]).toEqual(['Doctor', 'Reception', 'Patient']);
    expect(Object.keys(NAVIGATION)).toEqual(['Doctor', 'Reception', 'Patient']);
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
    expect(screen.getAllByText('Dental Clinic').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { level: 1, name: /better dental care/i })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /book appointment/i })[0]).toHaveAttribute('href', '/book');
    expect(await screen.findByRole('heading', { name: 'Filling' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Dr. Layla Ahmed' })).toBeInTheDocument();
  });

  it('filters dentists by specialty and deep-links booking', async () => {
    renderApp('/');
    await userEvent.selectOptions(await screen.findByLabelText('Specialty'), 'Orthodontics');
    expect(screen.queryByRole('heading', { name: 'Dr. Layla Ahmed' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /see available times/i })).toHaveAttribute('href', '/book?doctor=D02');
  });

  it('shows a friendly 404', () => {
    renderApp('/no-such-page');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});

describe('route guards', () => {
  it('sends anonymous users to sign-in', () => {
    renderApp('/doctor');
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('blocks a role from another role’s workspace', () => {
    renderApp('/doctor', fakeSession('Patient'));
    expect(screen.getByRole('heading', { name: /not available to your role/i })).toBeInTheDocument();
  });

  it('confirms the server accepted the role', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ status: 'ready' }));
    vi.stubGlobal('fetch', fetchMock);
    renderApp('/doctor', fakeSession('Doctor'));
    expect(await screen.findByText('Connected')).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/doctor/status');
    expect(init.headers.Authorization).toBe('Bearer test-token-Doctor');
  });

  it('shows offline with retry when the server is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(jsonResponse({ status: 'ready' })));
    renderApp('/reception', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: /offline/i }));
    expect(await screen.findByText('Connected')).toBeInTheDocument();
  });

  it('ends the session when the server rejects the token', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ title: 'Unauthorized' }, 401)));
    renderApp('/patient', fakeSession('Patient'));
    expect(await screen.findByText(/your session ended for security/i)).toBeInTheDocument();
  });
});

describe('sign-in', () => {
  it('signs in as a synthetic doctor and lands on Today', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/dev/session' ? jsonResponse(fakeSession('Doctor')) : jsonResponse({ status: 'ready' }))));
    renderApp('/sign-in');
    await userEvent.click(screen.getByRole('button', { name: /doctor/i }));
    expect(await screen.findByRole('heading', { level: 1, name: /dr\. ahmed/i })).toBeInTheDocument();
  });

  it('ignores a ?from= target that belongs to another role', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/dev/session' ? jsonResponse(fakeSession('Patient')) : jsonResponse({ status: 'ready' }))));
    renderApp('/sign-in?from=%2Fdoctor%2Fpatients');
    await userEvent.click(screen.getByRole('button', { name: /patient/i }));
    expect(await screen.findByRole('heading', { level: 1, name: /maya/i })).toBeInTheDocument();
  });

  it('explains when the API is not running', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    renderApp('/sign-in');
    await userEvent.click(screen.getByRole('button', { name: /reception/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not reachable/i);
  });
});

describe('workspace navigation', () => {
  // Every sidebar link must open a real, implemented screen (no 404 / placeholder).
  for (const role of ROLES) {
    for (const item of NAVIGATION[role].items) {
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
    renderApp('/patient', fakeSession('Patient'));
    const menu = screen.getByRole('button', { name: 'Open menu' });
    await userEvent.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveFocus();
  });
});
