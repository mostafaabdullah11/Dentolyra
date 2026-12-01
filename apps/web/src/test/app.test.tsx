import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROLES, pathAllowedFor } from '../auth/roles';
import { TextField } from '../components/ui/Field';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('roles', () => {
  it('has exactly Doctor, Reception and Patient', () => {
    expect([...ROLES]).toEqual(['Doctor', 'Reception', 'Patient']);
  });

  it('only allows redirects within the role’s own area', () => {
    expect(pathAllowedFor('Doctor', '/doctor/drafts')).toBe(true);
    expect(pathAllowedFor('Doctor', '/reception')).toBe(false);
    expect(pathAllowedFor('Patient', '/patientx')).toBe(false);
  });
});

describe('public site', () => {
  it('shows the exact product name and a primary booking action', () => {
    renderApp('/');
    expect(screen.getAllByText('Dental Clinic').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: /book appointment/i })[0]).toHaveAttribute('href', '/book');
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

  it('opens the doctor workspace and confirms the server connection', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ area: 'doctor', role: 'Doctor', status: 'ready' }));
    vi.stubGlobal('fetch', fetchMock);

    renderApp('/doctor', fakeSession('Doctor'));

    expect(screen.getByRole('heading', { name: "Today's queue" })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Doctor workspace' })).toBeInTheDocument();
    expect(await screen.findByText('Connected')).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/doctor/status');
    expect(init.headers.Authorization).toBe('Bearer test-token-Doctor');
  });

  it('shows a retryable error when the server is unreachable', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse({ status: 'ready' }));
    vi.stubGlobal('fetch', fetchMock);

    renderApp('/reception', fakeSession('Reception'));
    expect(await screen.findByRole('heading', { name: 'Not connected' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Connected')).toBeInTheDocument();
  });

  it('ends the session when the server rejects the token', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ title: 'Unauthorized' }, 401)));

    renderApp('/patient', fakeSession('Patient'));
    expect(await screen.findByText(/your session ended for security/i)).toBeInTheDocument();
  });
});

describe('sign-in', () => {
  it('signs in as a synthetic doctor and lands on the queue', async () => {
    const session = fakeSession('Doctor');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url === '/api/dev/session' ? jsonResponse(session) : jsonResponse({ status: 'ready' }))),
    );

    renderApp('/sign-in');
    await userEvent.click(screen.getByRole('button', { name: /doctor/i }));

    expect(await screen.findByRole('heading', { name: "Today's queue" })).toBeInTheDocument();
  });

  it('ignores a ?from= target that belongs to another role', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/api/dev/session' ? jsonResponse(fakeSession('Patient')) : jsonResponse({ status: 'ready' }),
      ),
    );

    renderApp('/sign-in?from=%2Fdoctor%2Fdrafts');
    await userEvent.click(screen.getByRole('button', { name: /patient/i }));

    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
  });

  it('explains when the API is not running', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    renderApp('/sign-in');
    await userEvent.click(screen.getByRole('button', { name: /reception/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/not reachable/i);
  });
});

describe('TextField', () => {
  it('links its error message for assistive technology', () => {
    render(<TextField label="Email" hint="We send a code here" error="Enter a valid email" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('We send a code here Enter a valid email');
  });
});
