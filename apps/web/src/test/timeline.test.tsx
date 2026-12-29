import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PatientTimelineData, TimelineEvent, TimelineType } from '../data/endpoints';
import { appt, mockApi, visitDetail } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const ev = (id: string, type: TimelineType, date: string, title: string, extra: Partial<TimelineEvent> = {}): TimelineEvent => ({
  id, at: `${date}T10:00:00Z`, date, time: '12:00', type, title, detail: null, actor: 'Dr. Layla Ahmed', visitId: null, tone: null, items: [], ...extra,
});

function timeline(events: TimelineEvent[]): PatientTimelineData {
  const counts = { visit: 0, appointment: 0, treatment: 0, specialty: 0, prescription: 0, referral: 0, history: 0, amendment: 0, safety: 0, ai: 0, imaging: 0, admin: 0 };
  for (const e of events) counts[e.type]++;
  return { events, truncated: false, counts };
}

const record = {
  patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null },
  history: { allergyStatus: 'Known', allergies: ['Penicillin'], conditions: [], medications: [], notes: null, recordedAt: null, recordedBy: null },
  historyVersions: 2,
  alerts: [],
  visits: [],
  appointments: [],
  identityCorrections: [],
};

const sample = timeline([
  ev('visit-1', 'visit', '2026-12-02', 'Visit signed · Dental caries · Moderate', { visitId: 'v1', tone: 'success', items: ['Tooth 36: Caries (observed)'] }),
  ev('rx-1', 'prescription', '2026-12-02', 'Prescribed: Amoxicillin 500 mg', { visitId: 'v1', detail: 'Three times daily for 5 days' }),
  ev('hist-2', 'history', '2026-12-02', 'Medical history updated', { tone: 'danger', items: ['Allergy added: Penicillin', 'Medicine started: Warfarin · 5 mg'] }),
  ev('appt-1', 'appointment', '2026-11-20', 'Appointment booked for 2026-12-02 10:00', { actor: 'Online booking', detail: 'Check-up with Dr. Layla Ahmed' }),
  ev('ea-1', 'admin', '2026-11-19', 'Chart opened with emergency access', { actor: 'Dr. Omar Ali', tone: 'warning', detail: 'Reason: covering colleague' }),
]);

describe('Phase 2 — unified patient timeline', () => {
  it('shows every kind of event grouped by day, newest first, with links to the visit', async () => {
    mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/timeline': sample });
    renderApp('/doctor/patients/p1', fakeSession('Doctor'));
    const list = await screen.findByRole('list', { name: 'Patient timeline' });
    const days = within(list).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(days).toHaveLength(3);
    expect(within(list).getByText('Medicine started: Warfarin · 5 mg')).toBeInTheDocument();
    expect(within(list).getByText('Reason: covering colleague')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 'Open visit' })).toHaveAttribute('href', '/doctor/visits/v1');
    expect(screen.getByText('5 events')).toBeInTheDocument();
  });

  it('filters by event type and by search words, and can be cleared', async () => {
    mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/timeline': sample });
    renderApp('/doctor/patients/p1', fakeSession('Doctor'));
    const filters = await screen.findByRole('group', { name: 'Show event types' });
    expect(within(filters).queryByRole('button', { name: /Referrals/ })).not.toBeInTheDocument(); // no events of that type

    await userEvent.click(within(filters).getByRole('button', { name: /Prescriptions/ }));
    await userEvent.click(within(filters).getByRole('button', { name: /Medical history/ }));
    expect(screen.getByText('2 of 5 events match')).toBeInTheDocument();
    expect(screen.queryByText('Chart opened with emergency access')).not.toBeInTheDocument();

    await userEvent.click(within(filters).getByRole('button', { name: /^All/ }));
    await userEvent.type(screen.getByLabelText('Search the timeline'), 'warfarin');
    expect(screen.getByText('1 of 5 events match')).toBeInTheDocument();
    expect(screen.getByText('Medical history updated')).toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText('Search the timeline'));
    await userEvent.type(screen.getByLabelText('Search the timeline'), 'nothing like this');
    expect(screen.getByText('No matching events')).toBeInTheDocument();
  });

  it('pages long timelines and keeps the visit-detail view available', async () => {
    const many = timeline(Array.from({ length: 45 }, (_, i) => ev(`a${i}`, 'appointment', `2026-10-${String((i % 28) + 1).padStart(2, '0')}`, `Event ${i}`)));
    mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/timeline': many });
    renderApp('/doctor/patients/p1', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Show older events (5 more)' }));
    expect(screen.getByText('Event 44')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show older events/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Visit details' }));
    expect(screen.getByRole('heading', { name: 'Visit details' })).toBeInTheDocument();
    expect(screen.getByText('No clinical visits yet')).toBeInTheDocument();
  });
});

describe('Patient record — the visit of today', () => {
  const open = (current: unknown) => {
    const api = mockApi({ 'GET /api/doctor/patients/p1/record': { ...record, current }, 'GET /api/doctor/patients/p1/timeline': sample, 'POST /api/visits': { visitId: 'v1' }, 'GET /api/visits/v1': visitDetail() });
    return { ...api, ...renderApp('/doctor/patients/p1', fakeSession('Doctor')) };
  };
  const now = appt({ status: 'WithDoctor', visitId: null, visitStatus: null });

  it('leads back to a visit that is open already, and does not offer to start it again', async () => {
    open({ ...now, visitId: 'v1', visitStatus: 'Draft' });
    expect(await screen.findByRole('link', { name: 'Continue visit' })).toHaveAttribute('href', '/doctor/visits/v1');
    expect(screen.queryByRole('button', { name: 'Start visit' })).not.toBeInTheDocument();
  });

  it('starts the visit of a patient that Reception has sent in, and offers nothing without one', async () => {
    const { calls, router } = open(now);
    await userEvent.click(await screen.findByRole('button', { name: 'Start visit' }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/doctor\/visits\/v1/));
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/visits')?.body).toEqual({ appointmentId: now.id });
    cleanup();
    open(null);
    expect(await screen.findByRole('heading', { name: 'Maya Hassan' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start visit' })).not.toBeInTheDocument();
  });
});
