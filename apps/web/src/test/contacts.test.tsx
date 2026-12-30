import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { emptyDraftPayload, mockApi, visitDetail } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

// Its own file: the clinic info (with its address and phone) is loaded once per module.
const clinic = {
  today: '2026-12-02', now: new Date().toISOString(), timeZone: 'Africa/Cairo', slotMinutes: 30, emailEnabled: false,
  contacts: [
    { name: 'Main clinic', address: '12 Synthetic Street, Cairo', phone: '+20 2 2555-0100' },
    { name: 'North', address: null, phone: '0225550199 or 0225550198' },
  ],
};

describe('where the clinic is and how to call it', () => {
  it('stands at the foot of every public page, with a number that can be dialled', async () => {
    mockApi({ 'GET /api/public/clinic': clinic });
    renderApp('/', null);
    const foot = within(await screen.findByRole('contentinfo'));
    expect(await foot.findByText('12 Synthetic Street, Cairo')).toBeInTheDocument();
    expect(foot.getByRole('link', { name: '+20 2 2555-0100' })).toHaveAttribute('href', 'tel:+20225550100');
    // Two numbers in one field are shown as the clinic wrote them, not merged into one wrong number.
    expect(foot.getByText('0225550199 or 0225550198')).toBeInTheDocument();
    expect(foot.getAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('tel:'))).toHaveLength(1);
  });

  it('is there when the page says to contact the clinic', async () => {
    mockApi({ 'GET /api/public/clinic': clinic });
    renderApp('/sign-in?as=patient', null);
    expect(await screen.findByText('Patient sign-in is not available yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '+20 2 2555-0100' })).toBeInTheDocument();
    expect(screen.queryByText('12 Synthetic Street, Cairo')).not.toBeInTheDocument(); // the number is enough here
  });

  it('is printed at the top of a document', async () => {
    mockApi({
      'GET /api/public/clinic': clinic,
      'GET /api/visits/v1': visitDetail({
        status: 'Signed', isAuthor: true, signedAt: '2026-12-02T08:30:00Z', signedBy: 'Dr. Layla Ahmed',
        draft: { ...emptyDraftPayload(), prescriptions: [{ medication: 'Paracetamol', instructions: '500 mg when needed', shared: true }] },
      }),
      'POST /api/documents/issue': { code: 'ABCDEFGHJKMN', issuedAt: '2026-12-02T09:00:00Z', issuedBy: 'Dr. Layla Ahmed', verifyPath: '/verify/ABCDEFGHJKMN' },
    });
    renderApp('/print/prescription/v1', fakeSession('Doctor'));
    const head = (await screen.findByText('Dentolyra', { selector: '.print-doc__brand' })).parentElement!;
    expect(head).toHaveTextContent('Main clinic · 12 Synthetic Street, Cairo · +20 2 2555-0100');
    expect(head).toHaveTextContent('North · 0225550199 or 0225550198');
  });
});
