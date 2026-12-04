/**
 * Typed calls to the Dental Clinic API, grouped by audience. The server enforces every permission;
 * these functions only shape requests and responses.
 */
import { api } from '../lib/api';
import type {
  Appointment,
  AppointmentEvent,
  Availability,
  BookingConfirmation,
  ClockTime,
  Doctor,
  IsoDate,
  MedicalHistory,
  PatientSummary,
  PortalLink,
  ReceptionFollowUps,
  Service,
} from './model';

const q = (params: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '') as [string, string][]).toString();
  return s ? `?${s}` : '';
};

export const publicApi = {
  clinic: () => api.get<{ today: IsoDate; now: string; timeZone: string; slotMinutes: number; devMailbox?: boolean }>('/api/public/clinic'),
  doctors: () => api.get<Doctor[]>('/api/public/doctors'),
  services: () => api.get<Service[]>('/api/public/services'),
  slots: (doctorId: string, date: IsoDate, ignore?: string) => api.get<{ date: IsoDate; times: ClockTime[] }>(`/api/public/slots${q({ doctorId, date, ignore })}`),
  startBooking: (body: { doctorId: string; serviceId: string; date: IsoDate; time: ClockTime; fullName: string; phone: string; email: string; reason?: string }) =>
    api.post<{ bookingRequestId: string; retryAfterSeconds: number | null; expiresAt: string }>('/api/public/booking/start', body),
  resend: (bookingRequestId: string) => api.post<{ retryAfterSeconds: number | null }>('/api/public/booking/resend', { bookingRequestId }),
  confirm: (body: { bookingRequestId: string; code?: string; date?: IsoDate; time?: ClockTime }) =>
    api.post<BookingConfirmation>('/api/public/booking/confirm', body),
};

export const receptionApi = {
  appointments: (date?: IsoDate, doctorId?: string) => api.get<Appointment[]>(`/api/appointments${q({ date, doctorId })}`),
  appointment: (id: string) => api.get<{ appointment: Appointment; events: AppointmentEvent[] }>(`/api/appointments/${id}`),
  identityCandidates: (id: string) => api.get<PatientSummary[]>(`/api/appointments/${id}/identity-candidates`),
  book: (body: { patientId: string; doctorId: string; serviceId: string; date: IsoDate; time: ClockTime; reason?: string }) => api.post<Appointment>('/api/appointments', body),
  reschedule: (id: string, body: { date: IsoDate; time: ClockTime; reason: string; version: number }) => api.post<Appointment>(`/api/appointments/${id}/reschedule`, body),
  cancel: (id: string, reason: string, version: number) => api.post<Appointment>(`/api/appointments/${id}/cancel`, { reason, version }),
  checkIn: (id: string, version: number, patientId?: string) => api.post<Appointment>(`/api/appointments/${id}/check-in`, { version, patientId }),
  sendToDoctor: (id: string, version: number) => api.post<Appointment>(`/api/appointments/${id}/send-to-doctor`, { version }),
  noShow: (id: string, version: number) => api.post<Appointment>(`/api/appointments/${id}/no-show`, { version }),
  patients: (search = '') => api.get<{ patient: PatientSummary; lastBooking: string | null }[]>(`/api/patients${q({ q: search })}`),
  patient: (id: string) => api.get<{ patient: PatientSummary; appointments: Appointment[]; portalLinks: PortalLink[] }>(`/api/patients/${id}`),
  register: (body: { fullName: string; phone: string; email?: string; dateOfBirth?: string; confirmDistinct: boolean }) => api.post<PatientSummary>('/api/patients', body),
  updateContact: (id: string, body: { fullName: string; phone: string; email?: string }) => api.put<PatientSummary>(`/api/patients/${id}`, body),
  linkPortal: (id: string, email: string, relationship: 'Self' | 'Guardian') =>
    api.post<PortalLink>(`/api/patients/${id}/portal-links`, { email, relationship, identityConfirmed: true }),
  unlinkPortal: (id: string, linkId: string) => api.del<void>(`/api/patients/${id}/portal-links/${linkId}`),
  followUps: () => api.get<ReceptionFollowUps>('/api/reception/follow-ups'),
  markFollowUp: (kind: 'Appointment' | 'Referral', targetId: string, note?: string) => api.post<void>('/api/reception/follow-ups', { kind, targetId, note }),
};

export const doctorApi = {
  availability: () => api.get<Availability>('/api/doctor/availability'),
  saveAvailability: (a: Availability) => api.put<Availability>('/api/doctor/availability', a),
  queue: (date?: IsoDate) =>
    api.get<{ date: IsoDate; appointments: Appointment[]; safety: Record<string, MedicalHistory> }>(`/api/doctor/queue${q({ date })}`),
  schedule: (date: IsoDate) => api.get<Appointment[]>(`/api/appointments${q({ date })}`),
};

export const staffApi = {
  list: () => api.get<{ id: string; fullName: string; email: string; role: string; active: boolean; specialty: string | null; canProvisionStaff: boolean }[]>('/api/staff'),
  create: (body: { fullName: string; email: string; role: 'Doctor' | 'Reception'; specialty?: string; temporaryPassword: string }) => api.post<{ id: string }>('/api/staff', body),
};

export const portalApi = {
  me: () =>
    api.get<{
      email: string;
      links: { patientId: string; fullName: string; code: string; relationship: string }[];
      preferences: { appointmentReminders: boolean; clinicUpdates: boolean; consentUpdatedAt: string | null };
    }>('/api/portal/me'),
  appointments: () =>
    api.get<
      {
        id: string;
        reference: string;
        date: IsoDate;
        time: ClockTime;
        status: Appointment['status'];
        doctorId: string;
        doctorName: string;
        serviceId: string;
        serviceName: string;
        patientId: string | null;
        patientName: string | null;
        linked: boolean;
      }[]
    >('/api/portal/appointments'),
  book: (body: { patientId?: string; doctorId: string; serviceId: string; date: IsoDate; time: ClockTime; reason?: string; contactName?: string; contactPhone?: string }) =>
    api.post<BookingConfirmation>('/api/portal/appointments', body),
  reschedule: (id: string, date: IsoDate, time: ClockTime) => api.post<unknown>(`/api/portal/appointments/${id}/reschedule`, { date, time }),
  cancel: (id: string, reason: string) => api.post<void>(`/api/portal/appointments/${id}/cancel`, { reason }),
  care: (patientId: string) =>
    api.get<{
      steps: { id: string; procedure: string; tooth: number | null; status: 'Planned' | 'Completed'; date: IsoDate | null; doctorName: string }[];
      referrals: { id: string; destination: string; status: string; date: IsoDate | null }[];
    }>(`/api/portal/care${q({ patientId })}`),
  prescriptions: (patientId: string) =>
    api.get<{ id: string; medication: string; instructions: string; date: IsoDate; doctorName: string }[]>(`/api/portal/prescriptions${q({ patientId })}`),
  profile: (patientId: string) => api.get<PatientSummary>(`/api/portal/profile${q({ patientId })}`),
  savePreferences: (appointmentReminders: boolean, clinicUpdates: boolean) =>
    api.put<{ appointmentReminders: boolean; clinicUpdates: boolean; consentUpdatedAt: string }>('/api/portal/preferences', { appointmentReminders, clinicUpdates }),
};

export interface DraftPayload {
  historyReviewed: boolean;
  complaints: string[];
  category: string;
  severity: string;
  tooth: string;
  findings: string[];
  notes: string;
  toothFindings: { tooth: number; finding: string; note: string }[];
  plan: { procedure: string; tooth: string; status: 'Planned' | 'Completed'; shared: boolean }[];
  prescriptions: { medication: string; instructions: string; shared: boolean }[];
  referrals: { destination: string; reason: string; shared: boolean }[];
}

export interface Amendment {
  id: string;
  author: string;
  createdAt: string;
  reason: string;
  text: string;
}

export interface VisitDetail {
  id: string;
  status: 'Draft' | 'Signed';
  version: number;
  isAuthor: boolean;
  updatedAt: string;
  signedAt: string | null;
  signedBy: string | null;
  appointment: Appointment;
  patient: PatientSummary;
  history: MedicalHistory;
  encounters: { date: IsoDate; title: string; doctor: string }[];
  chartHistory: { tooth: number; finding: string; date: IsoDate }[];
  draft: DraftPayload;
  amendments: Amendment[];
}

export interface VisitSummary {
  id: string;
  appointmentId: string;
  status: 'Draft' | 'Signed';
  date: IsoDate;
  doctorName: string;
  signedAt: string | null;
  signedBy: string | null;
  draft: DraftPayload;
  amendments: Amendment[];
}

const toServerDraft = (d: DraftPayload) => ({
  ...d,
  tooth: d.tooth ? Number(d.tooth) : null,
  plan: d.plan.map((p) => ({ ...p, tooth: p.tooth ? Number(p.tooth) : null })),
});

export const clinicalApi = {
  patients: (search = '') =>
    api.get<{ patient: PatientSummary; lastVisit: string | null; nextAppointment: string | null }[]>(`/api/doctor/patients${q({ q: search })}`),
  record: (patientId: string) =>
    api.get<{ patient: PatientSummary; history: MedicalHistory; historyVersions: number; visits: VisitSummary[]; appointments: Appointment[] }>(`/api/doctor/patients/${patientId}/record`),
  saveHistory: (patientId: string, h: { allergyStatus: MedicalHistory['allergyStatus']; allergies: string[]; conditions: string[]; notes?: string }) =>
    api.put<MedicalHistory>(`/api/doctor/patients/${patientId}/history`, h),
  followUps: () =>
    api.get<{
      drafts: { visitId: string; appointmentId: string; patientId: string; patientName: string; patientCode: string; updatedAt: string }[];
      plannedTreatments: { stepId: string; procedure: string; tooth: number | null; patientId: string; patientName: string; patientCode: string; plannedAt: string | null; nextAppointment: string | null }[];
    }>('/api/doctor/follow-ups'),
  openVisit: (appointmentId: string) => api.post<{ visitId: string }>('/api/visits', { appointmentId }),
  visit: (id: string) => api.get<VisitDetail>(`/api/visits/${id}`),
  saveDraft: (id: string, version: number, draft: DraftPayload) => api.put<{ version: number; updatedAt: string }>(`/api/visits/${id}/draft`, { version, draft: toServerDraft(draft) }),
  sign: (id: string, version: number) => api.post<{ status: string; signedAt: string }>(`/api/visits/${id}/sign`, { version, confirmed: true }),
  amend: (id: string, reason: string, text: string) => api.post<{ id: string }>(`/api/visits/${id}/amendments`, { reason, text }),
};

export interface AssistantNote {
  id: string;
  status: 'Generated' | 'Approved' | 'Discarded';
  model: string;
  generatedAt: string;
  generationMs: number;
  summary: string;
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  missingInformation: string[];
  suggestedQuestions: string[];
  safetyWarnings: string[];
  editedByDoctor: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
}

export type AssistantEdit = Pick<AssistantNote, 'summary' | 'subjective' | 'objective' | 'assessment' | 'plan' | 'missingInformation' | 'suggestedQuestions'>;

/** Local AI clinical assistant (doctor only; output needs the doctor's approval). */
export const assistantApi = {
  status: (visitId: string) => api.get<{ available: boolean; model: string; notes: AssistantNote[] }>(`/api/visits/${visitId}/assistant`),
  generate: (visitId: string) => api.post<AssistantNote>(`/api/visits/${visitId}/assistant/generate`),
  approve: (visitId: string, noteId: string, edit: AssistantEdit) => api.put<AssistantNote>(`/api/visits/${visitId}/assistant/${noteId}/approve`, edit),
  discard: (visitId: string, noteId: string) => api.post<void>(`/api/visits/${visitId}/assistant/${noteId}/discard`),
};
