import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { mockApi } from './mockApi';
import { renderApp } from './renderApp';

it('explains local delivery and still requires a code in the synthetic preview', async () => {
  const { calls } = mockApi({
    'GET /api/public/clinic': {
      today: '2026-12-02', now: new Date().toISOString(), timeZone: 'Africa/Cairo', slotMinutes: 30,
      demo: true, emailEnabled: true, previewInbox: true,
    },
    'POST /api/auth/patient/request-code': { message: 'Email sent', retryAfterSeconds: 60 },
  });
  renderApp('/sign-in?as=patient', null);
  expect(await screen.findByText(/saves the code on this computer/)).toBeVisible();
  await userEvent.type(screen.getByLabelText('Email address'), 'maya@example.test');
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
  expect(await screen.findByText('.demo/preview-mail')).toBeVisible();
  expect(screen.queryByText('Email sent')).not.toBeInTheDocument();
  expect(screen.getByLabelText('6-digit code')).toHaveValue('');
  expect(calls.some((c) => c.url.endsWith('/patient/verify'))).toBe(false);
});
