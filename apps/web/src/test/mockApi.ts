import { vi } from 'vitest';
import type { DraftPayload, VisitDetail } from '../data/endpoints';
import type { Appointment } from '../data/model';
import { jsonResponse } from './renderApp';
import { businessDefault } from './businessFixtures';

/** Fixtures shaped exactly like API responses (synthetic). */
export const doctors = [
  { id: 'd1', name: 'Dr. Layla Ahmed', specialty: 'General Dentistry', bio: 'Check-ups and fillings.' },
  { id: 'd2', name: 'Dr. Omar Ali', specialty: 'Orthodontics', bio: 'Braces and aligners.' },
];
export const services = [
  { id: 's1', name: 'Dental consultation', description: 'Assessment.', durationMinutes: 30 },
  { id: 's2', name: 'Filling', description: 'Restorations.', durationMinutes: 60 },
];

const term = (label: string, extra: { riskFlags?: string[]; drugClass?: string; invasive?: boolean } = {}) => ({ label, riskFlags: extra.riskFlags ?? [], drugClass: extra.drugClass ?? null, invasive: extra.invasive ?? false });
const terms = (...labels: string[]) => labels.map((l) => term(l));

/** Active clinical terminology as returned by GET /api/catalog (synthetic, mirrors the server's version-1 seed). */
export const catalogFixture = {
  complaint: terms('Tooth pain', 'Sensitivity', 'Swelling', 'Bleeding gums', 'Broken tooth', 'Jaw discomfort', 'Routine check-up', 'Other'),
  finding: terms('Visible cavity', 'Tenderness', 'Sensitivity to cold', 'Gingival inflammation', 'Fractured restoration', 'Radiographic finding', 'No visible abnormality'),
  assessment: terms('Dental caries', 'Pulpal condition', 'Periodontal condition', 'Tooth fracture', 'Occlusion / orthodontic', 'Preventive review', 'Other'),
  toothFinding: terms('Caries (observed)', 'Restoration present', 'Fracture suspected', 'Missing tooth', 'Needs review'),
  procedure: [...terms('Composite restoration', 'Cleaning / scaling', 'Root canal evaluation', 'Crown planning', 'Extraction assessment', 'Preventive follow-up'), term('Simple extraction', { invasive: true }), term('Other')],
  referral: terms('Orthodontics', 'Oral surgery', 'Imaging review', 'Periodontics', 'General medical review'),
  allergy: terms('Penicillin', 'Latex', 'Local anaesthetic', 'NSAIDs', 'Chlorhexidine', 'Iodine'),
  condition: [term('Diabetes', { riskFlags: ['diabetes'] }), term('Hypertension', { riskFlags: ['cardiac'] }), term('Asthma', { riskFlags: ['asthma'] }), term('Anticoagulant therapy', { riskFlags: ['bleeding'] }), term('Pregnancy', { riskFlags: ['pregnancy'] })],
  medication: [term('Warfarin', { riskFlags: ['bleeding'] }), term('Amoxicillin', { drugClass: 'Penicillin' }), term('Ibuprofen', { drugClass: 'NSAIDs' }), term('Paracetamol')],
};

/** Clinic wall time in winter (UTC+2) as an instant. */
export const cairo = (date: string, time: string) => new Date(`${date}T${time}:00+02:00`).toISOString();

export function appt(over: Partial<Appointment> = {}): Appointment {
  return {
    id: 'a1', reference: 'A-TEST01', date: '2026-12-02', time: '09:00', status: 'Confirmed', doctorId: 'd1', doctorName: 'Dr. Layla Ahmed',
    serviceId: 's1', serviceName: 'Dental consultation', patientId: 'p1', patientName: 'Maya Hassan', patientCode: 'P-1001', reason: 'Tooth pain',
    cancelReason: null, source: 'Reception', contactName: null, contactPhone: null, contactEmail: null, version: 1, visitId: null, visitStatus: null,
    startsAt: cairo(over.date ?? '2026-12-02', over.time ?? '09:00'), endTime: '09:30', durationMinutes: 30, room: null, arrivalReportedAt: null, checkedInAt: null,
    withDoctorAt: null, completedAt: null, checkedOutAt: null, urgent: false, nextVisitDays: null,
    ...over,
  };
}

export const emptyDraftPayload = (): DraftPayload => ({
  historyReviewed: false, complaints: [], category: '', severity: '', tooth: '', findings: [], notes: '',
  toothFindings: [], plan: [], prescriptions: [], referrals: [], completedSteps: [],
  examination: { bpSystolic: null, bpDiastolic: null, pulse: null, facialSymmetry: null, tmj: null, lymphNodes: null, maxOpeningMm: null, extraOralNote: null, softTissue: [], oralHygiene: null, bpe: [] },
});

export function visitDetail(over: Partial<VisitDetail> = {}): VisitDetail {
  return {
    id: 'v1', status: 'Draft', version: 7, isAuthor: true, canAmend: false, openPlannedSteps: [], completedSteps: [], assistantNote: null, updatedAt: '2026-12-02T07:00:00Z', signedAt: null, signedBy: null,
    appointment: appt({ status: 'WithDoctor', visitId: 'v1', visitStatus: 'Draft' }),
    patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null },
    history: { allergyStatus: 'Known', allergies: ['Penicillin'], conditions: [], notes: null, recordedAt: '2026-01-01T00:00:00Z', recordedBy: 'Dr. Layla Ahmed' },
    encounters: [], chartEvents: [], draft: emptyDraftPayload(), amendments: [],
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
      const out = await (typeof match === 'function' ? (match as Handler)(url, init as RequestInit & { body?: string }) : match);
      return out instanceof Response ? out : jsonResponse(out);
    }
    return jsonResponse(defaults(method, url.pathname));
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls };
}

function defaults(method: string, path: string): unknown {
  if (path === '/api/doctor/drugs/check') return { medicines: [], patient: null, alerts: [], taken: [], labelsUpdated: '2026-12-25' };
  if (method !== 'GET') return {};
  const business = businessDefault(path);
  if (business !== undefined) return business;
  if (path === '/api/public/doctors') return doctors;
  if (path === '/api/public/services') return services;
  if (path === '/api/catalog') return catalogFixture;
  if (path === '/api/public/clinic') return { today: '2026-12-02', now: new Date().toISOString(), timeZone: 'Africa/Cairo', slotMinutes: 30 };
  if (path === '/api/public/slots') return { date: '2026-12-03', times: ['09:00', '09:30', '10:00'] };
  if (path === '/api/doctor/queue') return { date: '2026-12-02', appointments: [], safety: {} };
  if (path === '/api/doctor/alerts') return { patients: [], unsigned: [], forms: [], clinic: [] };
  if (path === '/api/doctor/drugs') return { labelsUpdated: '2026-12-25', total: 200, close: false, drugs: [] };
  if (path === '/api/doctor/availability') return { workDays: 127, workStart: '09:00', workEnd: '17:00', breakStart: '13:00', breakEnd: '13:30', room: 'Room 1', needMoving: 0 };
  if (path === '/api/doctor/follow-ups') return { drafts: [], plannedTreatments: [] };
  if (path === '/api/reception/follow-ups') return { unlinkedBookings: [], rebook: [], referrals: [], schedule: { needsMoving: [], nextVisits: [], notClosed: [], waitlist: [] } };
  if (path === '/api/portal/me') return { email: 'maya@example.test', links: [{ patientId: 'p1', fullName: 'Maya Hassan', code: 'P-1001', relationship: 'Self' }], preferences: { appointmentReminders: true, clinicUpdates: false, consentUpdatedAt: null } };
  if (path === '/api/portal/care') return { steps: [], referrals: [] };
  if (path === '/api/portal/profile') return { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: '01000000101', email: 'maya@example.test' };
  if (path.startsWith('/api/doctor/patients/') && path.endsWith('/timeline')) return { events: [], truncated: false, counts: {} };
  if (path.startsWith('/api/doctor/patients/') && path.endsWith('/perio')) return { exams: [] };
  if (/^\/api\/patients\/[^/]+\/forms$/.test(path)) return { hasPortal: true, emailsOn: true, forms: [] };
  if (path === '/api/messages/count') return { waiting: 0 };
  if (path === '/api/portal/messages') return { doctors: [], threads: [] };
  if (path === '/api/portal/waiting') return { messages: 0, forms: 0 };
  if (path === '/api/portal/forms') return { toDo: [], done: [] };
  if (path === '/api/chairs') return { chairs: [], doctors: [] };
  if (path === '/api/services') return services.map((s, i) => ({ ...s, active: true, sortOrder: i }));
  if (path === '/api/auth/staff/two-step') return { available: true, enabled: false, enabledAt: null, required: false, recoveryCodesLeft: 0 };
  if (path === '/api/ops/status') return { version: null, environment: 'Development', databaseMegabytes: 10, lastBackup: null, backupFolder: null, recoveryKeysSaved: null, emailsWaiting: 0, emailsFailed: 0, firstSteps: null, checks: [] };
  if (path.startsWith('/api/staff')) return [];
  if (path.startsWith('/api/visits/') && path.endsWith('/assistant')) return { available: false, model: 'Local model', notes: [] };
  return [];
}
