import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockApi } from './mockApi';
import { renderApp } from './renderApp';

// Its own file: the clinic info (with emailEnabled) is loaded once per module.
const clinic = { today: '2026-12-02', now: new Date().toISOString(), timeZone: 'Africa/Cairo', slotMinutes: 30, emailEnabled: false };

describe('a server without email', () => {
  let calls: ReturnType<typeof mockApi>['calls'];
  beforeEach(() => {
    calls = mockApi({ 'GET /api/public/clinic': clinic }).calls;
  });

  it('says patient sign-in is not available instead of offering a code that cannot arrive', async () => {
    renderApp('/sign-in?as=patient', null);
    expect(await screen.findByText('Patient sign-in is not available yet')).toBeInTheDocument();
    expect(screen.queryByLabelText(/email address/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send code' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Book an Appointment' })).toHaveAttribute('href', '/book');
  });

  it('points staff to the clinical lead instead of an emailed reset code', async () => {
    renderApp('/sign-in', null);
    await userEvent.click(await screen.findByRole('button', { name: 'Forgot password?' }));
    expect(await screen.findByText('Reset by email is not available')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send reset code' })).not.toBeInTheDocument();
    expect(calls.some((c) => c.url.includes('forgot-password'))).toBe(false);
  });
});
