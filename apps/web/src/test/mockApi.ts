import { vi } from 'vitest';
import type { DraftPayload, VisitDetail } from '../data/endpoints';
import type { Appointment } from '../data/model';
import { jsonResponse } from './renderApp';

/** Fixtures shaped exactly like API responses (synthetic). */
export const doctors = [
  { id: 'd1', name: 'Dr. Layla Ahmed', specialty: 'General Dentistry', bio: 'Check-ups and fillings.' },
  { id: 'd2', name: 'Dr. Omar Ali', specialty: 'Orthodontics', bio: 'Braces and aligners.' },
];
export const services = [
  { id: 's1', name: 'Dental consultation', description: 'Assessment.' },
  { id: 's2', name: 'Filling', description: 'Restorations.' },
];

export function appt(over: Partial<Appointment> = {}): Appointment {
  return {
    id: 'a1', reference: 'A-TEST01', date: '2026-12-02', time: '09:00', status: 'Confirmed', doctorId: 'd1', doctorName: 'Dr. Layla Ahmed',
    serviceId: 's1', serviceName: 'Dental consultation', patientId: 'p1', patientName: 'Maya Hassan', patientCode: 'P-1001', reason: 'Tooth pain',
    cancelReason: null, source: 'Reception', contactName: null, contactPhone: null, contactEmail: null, version: 1, visitId: null, visitStatus: null,
    ...over,
  };
}

export const emptyDraftPayload = (): DraftPayload => ({
  historyReviewed: false, complaints: [], category: '', severity: '', tooth: '', findings: [], notes: '',
  toothFindings: [], plan: [], prescriptions: [], referrals: [], completedSteps: [],
});

export function visitDetail(over: Partial<VisitDetail> = {}): VisitDetail {
  return {
    id: 'v1', status: 'Draft', version: 7, isAuthor: true, canAmend: false, openPlannedSteps: [], completedSteps: [], assistantNote: null, updatedAt: '2026-12-02T07:00:00Z', signedAt: null, signedBy: null,
    appointment: appt({ status: 'WithDoctor', visitId: 'v1', visitStatus: 'Draft' }),
    patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null },
    history: { allergyStatus: 'Known', allergies: ['Penicillin'], conditions: [], notes: null, recordedAt: '2026-01-01T00:00:00Z', recordedBy: 'Dr. Layla Ahmed' },
    encounters: [], chartHistory: [], draft: emptyDraftPayload(), amendments: [],
    ...over,
  };
}

type Handler = (url: URL, init: RequestInit & { body?: string }) => unknown | Response;

/**
 * Installs a fetch mock. `routes` keys are "METHOD /path" (path without query) or "METHOD /path/*" prefixes.
 * Unmatched GETs return sensible empty data so every screen can render.
 */
export function mockApi(routes: Record<string, Handler | unknown> = {}) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://localhost');
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, url: url.pathname + url.search, body });
    const key = `${method} ${url.pathname}`;
    const match = routes[key] ?? Object.entries(routes).find(([k]) => k.endsWith('*') && key.startsWith(k.slice(0, -1)))?.[1];
    if (match !== undefined) {
      const out = typeof match === 'function' ? (match as Handler)(url, init as RequestInit & { body?: string }) : match;
      return out instanceof Response ? out : jsonResponse(out);
    }
    return jsonResponse(defaults(method, url.pathname));
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls };
}

function defaults(method: string, path: string): unknown {
  if (method !== 'GET') return {};
  if (path === '/api/public/doctors') return doctors;
  if (path === '/api/public/services') return services;
  if (path === '/api/public/clinic') return { today: '2026-12-02', now: new Date().toISOString(), timeZone: 'Africa/Cairo', slotMinutes: 30 };
  if (path === '/api/public/slots') return { date: '2026-12-03', times: ['09:00', '09:30', '10:00'] };
  if (path === '/api/doctor/queue') return { date: '2026-12-02', appointments: [], safety: {} };
  if (path === '/api/doctor/availability') return { workDays: 127, workStart: '09:00', workEnd: '17:00', breakStart: '13:00', breakEnd: '13:30' };
  if (path === '/api/doctor/follow-ups') return { drafts: [], plannedTreatments: [] };
  if (path === '/api/reception/follow-ups') return { unlinkedBookings: [], rebook: [], referrals: [] };
  if (path === '/api/portal/me') return { email: 'maya@example.test', links: [{ patientId: 'p1', fullName: 'Maya Hassan', code: 'P-1001', relationship: 'Self' }], preferences: { appointmentReminders: true, clinicUpdates: false, consentUpdatedAt: null } };
  if (path === '/api/portal/care') return { steps: [], referrals: [] };
  if (path === '/api/portal/profile') return { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: '01000000101', email: 'maya@example.test' };
  if (path.startsWith('/api/staff')) return [];
  if (path.startsWith('/api/visits/') && path.endsWith('/assistant')) return { available: false, model: 'Local model', notes: [] };
  return [];
}
