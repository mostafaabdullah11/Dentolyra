/**
 * Typed calls to the Dental Clinic API, grouped by audience. The server enforces every permission;
 * these functions only shape requests and responses.
 */
import { api } from '../lib/api';
import type { LabelQuote } from './drugs';
import type { ClinicContact } from './clinicClock';
import type { ActiveCondition, ChartEvent, DraftChartEntry } from '../features/chart/chartModel';
import type { SpecialtyDef, SpecialtyDraft, SpecialtyEntry, SpecialtyRecord } from '../features/specialty/specialtyModel';
import type {
  Appointment,
  AppointmentEvent,
  Availability,
  BookingConfirmation,
  ClockTime,
  Doctor,
  IsoDate,
  MedicalHistory,
  Medication,
  PatientSummary,
  PortalLink,
  ReceptionFollowUps,
  Service,
  TimeOff,
} from './model';

const q = (params: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '') as [string, string][]).toString();
  return s ? `?${s}` : '';
};

export const publicApi = {
  clinic: () => api.get<{ today: IsoDate; now: string; timeZone: string; slotMinutes: number; demo?: boolean; setup?: boolean; environment?: string; emailEnabled?: boolean; previewInbox?: boolean; contacts?: ClinicContact[] }>('/api/public/clinic'),
  doctors: () => api.get<Doctor[]>('/api/public/doctors'),
  services: () => api.get<Service[]>('/api/public/services'),
  /** `next` is filled only when the day has no free time left. */
  slots: (doctorId: string, date: IsoDate, minutes?: number, ignore?: string) =>
    api.get<{ date: IsoDate; times: ClockTime[]; next?: { date: IsoDate; time: ClockTime }[] }>(`/api/public/slots${q({ doctorId, date, minutes: minutes?.toString(), ignore })}`),
  /** Email is optional contact information (not verified). */
  startBooking: (body: { doctorId: string; serviceId: string; date: IsoDate; time: ClockTime; fullName: string; phone: string; email?: string; reason?: string }) =>
    api.post<{ bookingRequestId: string; expiresAt: string }>('/api/public/booking/start', body),
  confirm: (body: { bookingRequestId: string; date?: IsoDate; time?: ClockTime }) =>
    api.post<BookingConfirmation>('/api/public/booking/confirm', body),
};

export const receptionApi = {
  appointments: (date?: IsoDate, doctorId?: string) => api.get<Appointment[]>(`/api/appointments${q({ date, doctorId })}`),
  appointment: (id: string) => api.get<{ appointment: Appointment; events: AppointmentEvent[] }>(`/api/appointments/${id}`),
  identityCandidates: (id: string) => api.get<PatientSummary[]>(`/api/appointments/${id}/identity-candidates`),
  book: (body: { patientId: string; doctorId: string; serviceId: string; date: IsoDate; time: ClockTime; reason?: string }) => api.post<Appointment>('/api/appointments', body),
  reschedule: (id: string, body: { date: IsoDate; time: ClockTime; reason: string; version: number; doctorId?: string }) => api.post<Appointment>(`/api/appointments/${id}/reschedule`, body),
  cancel: (id: string, reason: string, version: number) => api.post<Appointment>(`/api/appointments/${id}/cancel`, { reason, version }),
  checkIn: (id: string, version: number, patientId?: string) => api.post<Appointment>(`/api/appointments/${id}/check-in`, { version, patientId }),
  sendToDoctor: (id: string, version: number) => api.post<Appointment>(`/api/appointments/${id}/send-to-doctor`, { version }),
  noShow: (id: string, version: number) => api.post<Appointment>(`/api/appointments/${id}/no-show`, { version }),
  undoCheckIn: (id: string, version: number) => api.post<Appointment>(`/api/appointments/${id}/undo-check-in`, { version }),
  backToWaiting: (id: string, version: number) => api.post<Appointment>(`/api/appointments/${id}/back-to-waiting`, { version }),
  setUrgent: (id: string, urgent: boolean, version: number) => api.post<Appointment>(`/api/appointments/${id}/urgent`, { urgent, version }),
  checkOut: (id: string, version: number) => api.post<Appointment>(`/api/appointments/${id}/check-out`, { version }),
  /** Today's finished visits whose patient has not left yet. */
  departures: () => api.get<{ appointment: Appointment; next: { date: IsoDate; time: ClockTime } | null }[]>('/api/reception/departures'),
  addToWaitlist: (body: { patientId: string; serviceId: string; doctorId?: string; appointmentId?: string; note?: string }) => api.post<{ id: string }>('/api/reception/waitlist', body),
  bookFromWaitlist: (id: string, offer: { doctorId: string; date: IsoDate; time: ClockTime }) => api.post<Appointment>(`/api/reception/waitlist/${id}/book`, offer),
  removeFromWaitlist: (id: string) => api.del<void>(`/api/reception/waitlist/${id}`),
  patients: (search = '') => api.get<{ patient: PatientSummary; lastBooking: string | null }[]>(`/api/patients${q({ q: search })}`),
  patient: (id: string) => api.get<{ patient: PatientSummary; appointments: Appointment[]; portalLinks: PortalLink[]; age: number | null }>(`/api/patients/${id}`),
  register: (body: { fullName: string; phone: string; email?: string; appointmentEmails: boolean; dateOfBirth?: string; confirmDistinct: boolean }) => api.post<PatientSummary>('/api/patients', body),
  updateContact: (id: string, body: { fullName: string; phone: string; email?: string; appointmentEmails: boolean }) => api.put<PatientSummary>(`/api/patients/${id}`, body),
  correctIdentity: (id: string, body: { fullName: string; dateOfBirth?: string; reason: string }) => api.put<PatientSummary>(`/api/patients/${id}/identity`, body),
  identityHistory: (id: string) => api.get<IdentityCorrection[]>(`/api/patients/${id}/identity-history`),
  unlinkPortal: (id: string, linkId: string) => api.del<void>(`/api/patients/${id}/portal-links/${linkId}`),
  followUps: () => api.get<ReceptionFollowUps>('/api/reception/follow-ups'),
  markFollowUp: (kind: 'Appointment' | 'Referral', targetId: string, note?: string) => api.post<void>('/api/reception/follow-ups', { kind, targetId, note }),
};

/** Time off and clinic closures. A doctor sees and changes their own; Reception everyone's. */
export const timeOffApi = {
  list: () => api.get<TimeOff[]>('/api/time-off'),
  add: (body: { doctorId?: string; wholeClinic: boolean; from: IsoDate; to: IsoDate; fromTime?: ClockTime; toTime?: ClockTime; reason?: string }) =>
    api.post<{ timeOff: TimeOff; needMoving: number }>('/api/time-off', body),
  remove: (id: string) => api.del<void>(`/api/time-off/${id}`),
};

export const doctorApi = {
  availability: () => api.get<Availability>('/api/doctor/availability'),
  saveAvailability: (a: Availability) => api.put<Availability>('/api/doctor/availability', a),
  queue: (date?: IsoDate) =>
    api.get<{ date: IsoDate; appointments: Appointment[]; safety: Record<string, MedicalHistory> }>(`/api/doctor/queue${q({ date })}`),
  schedule: (from: IsoDate, to: IsoDate) => api.get<Appointment[]>(`/api/appointments${q({ from, to })}`),
  /** Clinical lead only: how long a new booking of this service takes. */
};

export interface StaffAccount {
  id: string;
  fullName: string;
  email: string;
  role: string;
  active: boolean;
  specialty: string | null;
  canProvisionStaff: boolean;
  mustChangePassword: boolean;
  deactivatedAt: string | null;
  passwordChangedAt: string | null;
  locked: boolean;
  /** Two-step sign-in is on. */
  twoStep?: boolean;
}

export const staffApi = {
  list: () => api.get<StaffAccount[]>('/api/staff'),
  update: (id: string, body: { fullName: string; email: string; specialty?: string | null; canProvisionStaff?: boolean }) => api.put<{ id: string }>(`/api/staff/${id}`, body),
  deactivate: (id: string, confirm: boolean) => api.post<void>(`/api/staff/${id}/deactivate`, { confirm }),
  reactivate: (id: string) => api.post<void>(`/api/staff/${id}/reactivate`),
  resetPassword: (id: string, temporaryPassword: string) => api.post<void>(`/api/staff/${id}/reset-password`, { temporaryPassword }),
  create: (body: { fullName: string; email: string; role: 'Doctor' | 'Reception' | 'Manager'; specialty?: string; temporaryPassword: string }) => api.post<{ id: string }>('/api/staff', body),
};

export const accountApi = {
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post<{ user: { id: string; displayName: string; role: string; canProvisionStaff: boolean; mustChangePassword: boolean }; expiresAt: string }>(
      '/api/auth/staff/change-password',
      { currentPassword, newPassword },
    ),
  forgotPassword: (email: string) => api.post<{ message: string }>('/api/auth/staff/forgot-password', { email }),
  resetPassword: (email: string, code: string, newPassword: string) => api.post<{ message: string }>('/api/auth/staff/reset-password', { email, code, newPassword }),
};

export interface AuditItem {
  id: number;
  at: string;
  actorType: string;
  actorName: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  patientCode: string | null;
  /** Name of the staff account when the subject is a staff user (e.g. sign-ins, account changes). */
  staffName?: string | null;
  detail: string | null;
}

export interface EmergencyGrant {
  id: string;
  doctorName: string;
  patientId: string;
  patientCode: string;
  patientName: string;
  reason: string;
  grantedAt: string;
  expiresAt: string;
  active: boolean;
}

/** API latency since the server started (route templates only). */
export interface PerformanceSnapshot {
  since: string;
  slowThresholdMs: number;
  routes: { route: string; count: number; p50: number; p95: number; max: number; slow: number; errors: number }[];
  recentSlow: { at: string; method: string; route: string; status: number; ms: number }[];
}

export interface AiProviderStatus {
  model: string;
  /** A configured server instead of the model inside the API. */
  server: boolean;
  /** Text is sent to another computer. */
  external: boolean;
  ok: boolean;
  message: string;
  approval: string | null;
  speech: { model: string; ok: boolean };
}

/** Clinical lead only. */
export const auditApi = {
  list: (filters: { action?: string; from?: IsoDate; to?: IsoDate; who?: string; before?: number }) =>
    api.get<{ items: AuditItem[]; nextBefore: number | null }>(
      `/api/audit${q({ action: filters.action, actorId: filters.who, from: filters.from, to: filters.to, before: filters.before?.toString(), take: '50' })}`,
    ),
  actions: () => api.get<string[]>('/api/audit/actions'),
  emergencyAccess: () => api.get<EmergencyGrant[]>('/api/audit/emergency-access'),
  performance: () => api.get<PerformanceSnapshot>('/api/ops/performance'),
  ai: () => api.get<AiProviderStatus>('/api/ops/ai'),
};

export const portalApi = {
  me: () =>
    api.get<{
      email: string;
      links: { patientId: string; fullName: string; code: string; relationship: string; personName?: string | null }[];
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
        durationMinutes: number;
        arrivalReported: boolean;
        canReportArrival: boolean;
      }[]
    >('/api/portal/appointments'),
  book: (body: { patientId?: string; doctorId: string; serviceId: string; date: IsoDate; time: ClockTime; reason?: string; contactName?: string; contactPhone?: string }) =>
    api.post<BookingConfirmation>('/api/portal/appointments', body),
  reschedule: (id: string, date: IsoDate, time: ClockTime) => api.post<unknown>(`/api/portal/appointments/${id}/reschedule`, { date, time }),
  cancel: (id: string, reason: string) => api.post<void>(`/api/portal/appointments/${id}/cancel`, { reason }),
  arrived: (id: string) => api.post<void>(`/api/portal/appointments/${id}/arrived`),
  care: (patientId: string) =>
    api.get<{
      steps: { id: string; procedure: string; tooth: number | null; status: 'Planned' | 'Completed'; date: IsoDate | null; doctorName: string }[];
      referrals: { id: string; destination: string; status: string; date: IsoDate | null }[];
      /** Presented or accepted treatment plans (older servers may omit it). */
      plans?: PortalPlan[];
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
  /** Chart entries of this visit (unified chart model, see features/chart/chartModel.ts). */
  toothFindings: DraftChartEntry[];
  plan: { procedure: string; tooth: string; status: 'Planned' | 'Completed'; shared: boolean; /** Set when this step carries out an accepted treatment-plan item. */ planItemId?: string | null }[];
  prescriptions: { medication: string; instructions: string; shared: boolean }[];
  referrals: { destination: string; reason: string; shared: boolean }[];
  /** Ids of steps planned in earlier signed visits that were done in this visit. */
  completedSteps: string[];
  /** Structured examination (null fields = not examined). */
  examination: Examination;
  /** Six-site periodontal chart of this visit (Phase 3c); null = none. */
  perio?: PerioChart | null;
  /** Specialist care recorded in this visit (Phase 7). The server returns it beside the draft (VisitDetail.specialty). */
  specialty?: SpecialtyDraft[];
}

/** Six-site periodontal chart (Phase 3c). Sites per tooth: DB, B, MB, DL, L, ML; null = not recorded. See features/perio/perioModel.ts. */
export interface PerioTooth {
  tooth: number;
  pd: (number | null)[];
  /** Gingival margin to CEJ in mm: positive = recession (apical), negative = margin coronal to the CEJ. */
  recession: (number | null)[];
  bleeding: boolean[];
  suppuration: boolean[];
  plaque: boolean[];
  mobility: number | null;
  /** Grade 0–3 per furcation entrance (see furcationSites); empty when the tooth has none or none was recorded. */
  furcation: (number | null)[];
}

export interface PerioChart {
  teeth: PerioTooth[];
  note: string | null;
}

/** Plain figures from a chart (server- and client-computed alike); no diagnosis, stage or grade. */
export interface PerioSummary {
  teeth: number;
  sitesProbed: number;
  meanPd: number | null;
  meanCal: number | null;
  pd4Plus: number;
  pd6Plus: number;
  bleedingPercent: number | null;
  plaquePercent: number | null;
  suppurationSites: number;
  maxPd: number | null;
  maxInterdentalCal: number | null;
  mobileTeeth: number;
  furcationTeeth: number;
}

/** A signed visit's periodontal chart. */
export interface PerioExam {
  visitId: string;
  date: IsoDate;
  doctorName: string;
  chart: PerioChart;
  summary: PerioSummary;
}

export interface SoftTissueFinding {
  site: string;
  status: 'Normal' | 'Abnormal';
  note: string | null;
}

export interface Examination {
  bpSystolic: number | null;
  bpDiastolic: number | null;
  pulse: number | null;
  facialSymmetry: string | null;
  tmj: string | null;
  lymphNodes: string | null;
  maxOpeningMm: number | null;
  extraOralNote: string | null;
  softTissue: SoftTissueFinding[];
  oralHygiene: string | null;
  /** BPE code per sextant (UR, UA, UL, LL, LA, LR); empty array = not recorded. */
  bpe: string[];
}

export interface OpenPlannedStep {
  id: string;
  procedure: string;
  tooth: number | null;
  plannedAt: string | null;
  plannedBy: string | null;
}

export interface CompletedStep {
  stepId: string;
  procedure: string;
  tooth: number | null;
  completedAt: string;
}

/** Doctor-approved AI note, shown with the record and labelled as AI-assisted. */
export interface RecordAssistantNote {
  id: string;
  label: string;
  model: string;
  summary: string;
  subjective: string;
  /** What the patient said in the conversation (scribe); empty for older notes. */
  patientReported?: string[];
  objective: string;
  assessment: string;
  plan: string;
  editedByDoctor: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
}

export interface IdentityCorrection {
  field: 'FullName' | 'DateOfBirth';
  oldValue: string | null;
  newValue: string | null;
  reason: string;
  changedAt: string;
  changedBy: string | null;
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
  canAmend: boolean;
  openPlannedSteps: OpenPlannedStep[];
  /** Open items of the patient's accepted treatment plans (author's draft only). */
  openPlanItems?: OpenPlanItem[];
  completedSteps: CompletedStep[];
  assistantNote: RecordAssistantNote | null;
  updatedAt: string;
  signedAt: string | null;
  signedBy: string | null;
  appointment: Appointment;
  patient: PatientSummary;
  history: MedicalHistory;
  encounters: { date: IsoDate; title: string; doctor: string }[];
  /** Chart entries of signed visits before this one, in signing order (replayed with features/chart/chartModel.ts). */
  chartEvents: ChartEvent[];
  draft: DraftPayload;
  /** The latest periodontal chart signed before this visit (for comparison); null when there is none. */
  previousPerio?: PerioExam | null;
  /** Specialist care recorded in this visit (older servers may omit it). */
  specialty?: SpecialtyEntry[];
  /** Specialty records from signed visits that this draft can continue (author's draft only). */
  specialtyRecords?: SpecialtyRecord[];
  amendments: Amendment[];
  /** Rule-based safety prompts for this visit (server-computed; refreshed on every draft save). */
  alerts?: SafetyAlert[];
  /** High alerts the doctor overrode when signing, with reasons (frozen with the signed visit). */
  safetyAcknowledgements?: SafetyAcknowledgement[];
  /** Signed visits show the history they were signed with; true when the patient's history changed since. */
  historyChangedSinceSigning?: boolean;
}

export interface SafetyAlert {
  code: string;
  level: 'high' | 'caution' | 'info';
  title: string;
  detail: string;
  sources: string[];
  requiresAcknowledgement: boolean;
  /** For interactions between medicines: the sentences of the official labels behind the prompt. */
  quotes?: LabelQuote[] | null;
}

export interface SafetyAcknowledgement {
  code: string;
  title: string;
  reason: string;
  acknowledgedAt: string;
}

export type CatalogKind = 'Complaint' | 'Finding' | 'Assessment' | 'ToothFinding' | 'Procedure' | 'Referral' | 'Allergy' | 'Condition' | 'Medication';

export interface CatalogTerm {
  label: string;
  riskFlags: string[];
  drugClass: string | null;
  invasive: boolean;
}

/** Active terminology, keyed by camel-cased kind ("procedure", "toothFinding", …). */
export type Catalog = Record<'complaint' | 'finding' | 'assessment' | 'toothFinding' | 'procedure' | 'referral' | 'allergy' | 'condition' | 'medication', CatalogTerm[]>;

export interface CatalogEntry extends CatalogTerm {
  id: string;
  kind: CatalogKind;
  active: boolean;
  sortOrder: number;
  updatedAt: string;
  version: number;
}

export const catalogApi = {
  active: () => api.get<Catalog>('/api/catalog'),
  manage: () => api.get<{ kinds: CatalogKind[]; riskFlags: string[]; entries: CatalogEntry[] }>('/api/catalog/manage'),
  add: (entry: { kind: CatalogKind; label: string; riskFlags: string[]; drugClass: string | null; invasive: boolean }) => api.post<CatalogEntry>('/api/catalog/manage', entry),
  update: (id: string, entry: { version: number; label: string; active: boolean; riskFlags: string[]; drugClass: string | null; invasive: boolean; sortOrder?: number }) =>
    api.put<CatalogEntry>(`/api/catalog/manage/${id}`, entry),
};

export interface VisitSummary {
  id: string;
  appointmentId: string;
  status: 'Draft' | 'Signed';
  date: IsoDate;
  doctorName: string;
  signedAt: string | null;
  signedBy: string | null;
  draft: DraftPayload;
  specialty?: SpecialtyEntry[];
  completedSteps: CompletedStep[];
  assistantNote: RecordAssistantNote | null;
  amendments: Amendment[];
}

const toServerDraft = (d: DraftPayload) => ({
  ...d,
  tooth: d.tooth ? Number(d.tooth) : null,
  plan: d.plan.map((p) => ({ ...p, tooth: p.tooth ? Number(p.tooth) : null })),
  // null on the server means "leave unchanged", so a cleared chart is sent as an empty one.
  perio: d.perio ?? { teeth: [], note: null },
  // Likewise: a record that is not listed is removed from this visit.
  specialty: d.specialty ?? [],
});

export type TimelineType = 'visit' | 'appointment' | 'treatment' | 'specialty' | 'prescription' | 'referral' | 'history' | 'amendment' | 'safety' | 'ai' | 'imaging' | 'admin';
export interface TimelineEvent {
  id: string;
  at: string;
  /** Clinic-local date (yyyy-MM-dd) and time (HH:mm). */
  date: string;
  time: string;
  type: TimelineType;
  title: string;
  detail: string | null;
  actor: string | null;
  visitId: string | null;
  tone: 'success' | 'warning' | 'danger' | 'sky' | null;
  items: string[];
}
export interface PatientTimelineData {
  events: TimelineEvent[];
  truncated: boolean;
  counts: Record<TimelineType, number>;
}

export const clinicalApi = {
  patients: (search = '') =>
    api.get<{ patient: PatientSummary; lastVisit: string | null; nextAppointment: string | null; emergencyAccessUntil: string | null }[]>(`/api/doctor/patients${q({ q: search })}`),
  record: (patientId: string) =>
    api.get<{
      patient: PatientSummary;
      history: MedicalHistory;
      historyVersions: number;
      alerts?: SafetyAlert[];
      visits: VisitSummary[];
      appointments: Appointment[];
      /** The appointment whose visit this doctor can start or go on with now. */
      current: Appointment | null;
      identityCorrections: IdentityCorrection[];
    }>(`/api/doctor/patients/${patientId}/record`),
  timeline: (patientId: string) => api.get<PatientTimelineData>(`/api/doctor/patients/${patientId}/timeline`),
  chart: (patientId: string) => api.get<PatientChart>(`/api/doctor/patients/${patientId}/chart`),
  perio: (patientId: string) => api.get<{ exams: PerioExam[] }>(`/api/doctor/patients/${patientId}/perio`),
  lookup: (code: string) => api.get<{ id: string; code: string; fullName: string; hasAccess: boolean }>(`/api/doctor/patients/lookup${q({ code })}`),
  emergencyAccess: (patientId: string, reason: string) => api.post<{ id: string; expiresAt: string }>(`/api/doctor/patients/${patientId}/emergency-access`, { reason }),
  saveHistory: (patientId: string, h: { allergyStatus: MedicalHistory['allergyStatus']; allergies: string[]; conditions: string[]; medications?: Medication[]; notes?: string; fromFormId?: string }) =>
    api.put<MedicalHistory>(`/api/doctor/patients/${patientId}/history`, h),
  followUps: () =>
    api.get<{
      drafts: { visitId: string; appointmentId: string; patientId: string; patientName: string; patientCode: string; updatedAt: string }[];
      plannedTreatments: { stepId: string; procedure: string; tooth: number | null; patientId: string; patientName: string; patientCode: string; plannedAt: string | null; nextAppointment: string | null }[];
      /** Specialist care you saw last: running, waiting for work or a result, or due for review. */
      specialties?: SpecialtyFollowUp[];
    }>('/api/doctor/follow-ups'),
  openVisit: (appointmentId: string) => api.post<{ visitId: string }>('/api/visits', { appointmentId }),
  visit: (id: string) => api.get<VisitDetail>(`/api/visits/${id}`),
  saveDraft: (id: string, version: number, draft: DraftPayload) =>
    api.put<{ version: number; updatedAt: string; alerts?: SafetyAlert[] }>(`/api/visits/${id}/draft`, { version, draft: toServerDraft(draft) }),
  alerts: (id: string) => api.get<SafetyAlert[]>(`/api/visits/${id}/alerts`),
  sign: (id: string, version: number, acknowledgements: { code: string; reason: string }[] = [], nextVisitDays?: number) =>
    api.post<{ status: string; signedAt: string }>(`/api/visits/${id}/sign`, { version, confirmed: true, acknowledgements, nextVisitDays }),
  amend: (id: string, reason: string, text: string) => api.post<{ id: string }>(`/api/visits/${id}/amendments`, { reason, text }),
};

/* ---------------- Specialist care (Phase 7) ---------------- */
export interface SpecialtyFollowUp {
  record: SpecialtyRecord;
  patientId: string;
  patientName: string;
  patientCode: string;
  nextAppointment: string | null;
}

/** Facts for a periodontal diagnosis: attachment loss (last signed chart) beside bone levels measured on X-rays. No stage is derived. */
export interface PerioEvidenceData {
  exam: { visitId: string; date: IsoDate; doctorName: string; summary: PerioSummary } | null;
  missingTeeth: number[];
  teeth: {
    tooth: number;
    maxPd: number | null;
    interdentalCal: number | null;
    mobility: number | null;
    furcation: number | null;
    bone: { percent: number; imageId: string; imageKind: string; takenOn: IsoDate } | null;
  }[];
}

/** Entries are saved with the visit draft (clinicalApi.saveDraft); these read the forms and the patient's records. */
export const specialtyApi = {
  forms: () => api.get<SpecialtyDef[]>('/api/doctor/specialties'),
  records: (patientId: string) => api.get<{ records: SpecialtyRecord[]; /** Reception checked a guardian’s identity on this day (null = none on file). */ guardianVerifiedOn?: IsoDate | null }>(`/api/doctor/patients/${patientId}/specialties`),
  perioEvidence: (patientId: string) => api.get<PerioEvidenceData>(`/api/doctor/patients/${patientId}/perio-evidence`),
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
  /** What the patient said in the conversation the doctor entered (the conversation itself is never stored). */
  patientReported: string[];
  fromConversation: boolean;
  /** Scribe: drafted statements nobody made; removed from the note, listed until the doctor approves. */
  leftOut: string[];
  safetyWarnings: string[];
  editedByDoctor: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
}

export type AssistantEdit = Pick<AssistantNote, 'summary' | 'subjective' | 'objective' | 'assessment' | 'plan' | 'missingInformation' | 'suggestedQuestions' | 'patientReported'>;

/** AI clinical assistant (doctor only; output needs the doctor's approval). */
export const assistantApi = {
  status: (visitId: string) => api.get<{ available: boolean; unavailable?: string | null; external?: boolean; model: string; notes: AssistantNote[] }>(`/api/visits/${visitId}/assistant`),
  // Local AI generation can take minutes on a CPU; the server enforces its own queue and generation limits.
  // The optional conversation is sent for this generation only; the server never stores it.
  generate: (visitId: string, transcript?: string, signal?: AbortSignal) =>
    api.post<AssistantNote>(`/api/visits/${visitId}/assistant/generate`, transcript?.trim() ? { transcript } : undefined, { timeoutMs: 0, signal }),
  approve: (visitId: string, noteId: string, edit: AssistantEdit) => api.put<AssistantNote>(`/api/visits/${visitId}/assistant/${noteId}/approve`, edit),
  discard: (visitId: string, noteId: string) => api.post<void>(`/api/visits/${visitId}/assistant/${noteId}/discard`),
};

/* ---------------- Voice input (Phase 5d) ---------------- */
export interface SpeechLine {
  text: string;
  /** Seconds into the recording. */
  start: number;
  end: number;
  /** The recogniser had low confidence: check this line. */
  unsure: boolean;
  /** A guess; the dentist corrects it. */
  speaker: 'doctor' | 'patient';
}

export interface ChartCommandResult {
  commands: { tooth: number; condition: string; surfaces: string; status: 'existing' | 'planned' | 'completed'; material: string | null; finding: string; heard: string; statusAssumed: boolean }[];
  notUnderstood: { heard: string; reason: string }[];
}

/** Local speech-to-text (visit author only). Recordings and recognised text are never stored by the server. */
export const speechApi = {
  status: (visitId: string) => api.get<{ available: boolean; model: string; runtime: string | null; maxConversationSeconds: number; maxChartSeconds: number }>(`/api/visits/${visitId}/speech`),
  transcribe: (visitId: string, purpose: 'conversation' | 'chart', language: 'auto' | 'ar' | 'en', consent: boolean, wav: Blob, signal?: AbortSignal) =>
    api.post<{ lines: SpeechLine[]; language: string | null; seconds: number; ms: number }>(`/api/visits/${visitId}/speech/transcribe?purpose=${purpose}&language=${language}&consent=${consent}`, undefined, { file: wav, timeoutMs: 0, signal }),
  chartCommands: (visitId: string, text: string) => api.post<ChartCommandResult>(`/api/visits/${visitId}/speech/chart-commands`, { text }),
};

/** One documented fact; `link` opens the place it comes from. */
export interface RecordFact {
  number: number;
  text: string;
  kind: 'current' | 'past' | 'planned' | 'missing' | 'conflict';
  date: string | null;
  source: string;
  link: string | null;
}
export interface RecordAnswer {
  patient: string;
  understood: boolean;
  /** The facts were picked by the AI, not found by the rules. */
  suggested: boolean;
  notes: string[];
  facts: RecordFact[];
  more: number;
  answer: { text: string; sources: number[] }[];
  canAskAi: boolean;
  /** The AI is an outside service, not on this clinic's computer. */
  external?: boolean;
  model: string | null;
  generationMs: number | null;
  problem: string | null;
}

/** Questions about one patient's record; neither question nor answer is stored. */
export const recordQuestionApi = {
  ask: (patientId: string, question: string, ai: boolean, signal?: AbortSignal) => api.post<RecordAnswer>(`/api/doctor/patients/${patientId}/ask`, { question, ai }, { timeoutMs: ai ? 0 : undefined, signal }),
};

/* ---------------- Explanations for the patient (Phase 5f) ---------------- */
export interface ExplainFact {
  key: string;
  kind: 'found' | 'noted' | 'planned' | 'proposed' | 'done';
  text: string;
  date: string | null;
  source: string;
  link: string;
  /** The record disagrees about this tooth. */
  conflict: string | null;
  /** The clinic has a fixed plain-language text for this term. */
  explained: boolean;
}
export interface ExplainSource {
  kind: ExplainFact['kind'];
  text: string;
  date: string | null;
  source: string;
  link: string;
}
/** Not stored on the server: `draft` is sealed and goes back with the approval. */
export interface ExplainDraft {
  draft: string;
  language: 'en' | 'ar';
  standard: string;
  /** Null when the AI was not used or its wording was not good enough. */
  worded: string | null;
  model: string | null;
  generationMs: number | null;
  gaps: string[];
  sources: ExplainSource[];
  problem: string | null;
}
export interface SavedExplanation {
  id: string;
  language: 'en' | 'ar';
  text: string;
  model: string | null;
  editedByDoctor: boolean;
  approvedAt: string;
  approvedBy: string;
  sources: ExplainSource[];
  sharedAt: string | null;
  withdrawnAt: string | null;
  firstViewedAt: string | null;
}
export interface ExplainPageData {
  patient: { id: string; fullName: string; code: string };
  aiAvailable: boolean;
  aiExternal?: boolean;
  maxItems: number;
  hasPortal: boolean;
  facts: ExplainFact[];
  saved: SavedExplanation[];
}
export interface PortalExplanation {
  id: string;
  language: 'en' | 'ar';
  text: string;
  writtenOn: string;
  sharedOn: string;
  dentist: string;
  isNew: boolean;
}
export const explanationApi = {
  page: (patientId: string) => api.get<ExplainPageData>(`/api/doctor/patients/${patientId}/explanations`),
  draft: (patientId: string, keys: string[], language: 'en' | 'ar', signal?: AbortSignal) =>
    api.post<ExplainDraft>(`/api/doctor/patients/${patientId}/explanations/draft`, { keys, language, ai: language === 'en' }, { timeoutMs: 0, signal }),
  approve: (patientId: string, draft: string, text: string, usedAi: boolean) => api.post<SavedExplanation>(`/api/doctor/patients/${patientId}/explanations`, { draft, text, usedAi }),
  one: (id: string) => api.get<{ patient: ExplainPageData['patient']; explanation: SavedExplanation }>(`/api/doctor/explanations/${id}`),
  share: (id: string) => api.post<void>(`/api/doctor/explanations/${id}/share`),
  withdraw: (id: string) => api.post<void>(`/api/doctor/explanations/${id}/withdraw`),
  portal: (patientId: string) => api.get<PortalExplanation[]>(`/api/portal/explanations?patientId=${encodeURIComponent(patientId)}`),
};

/* ---------------- Visit templates (Phase 2d) ---------------- */
export interface TemplateContent {
  complaints: string[];
  findings: string[];
  category: string | null;
  severity: string | null;
  notes: string | null;
  plan: { procedure: string; onVisitTooth: boolean; status: 'Planned' | 'Completed' }[];
  prescriptions: { medication: string; instructions: string }[];
  referrals: string[];
  softTissuesNormal: boolean;
  oralHygiene: string | null;
}

export interface VisitTemplate {
  id: string;
  name: string;
  description: string | null;
  scope: 'personal' | 'clinic';
  owner: string | null;
  canEdit: boolean;
  active: boolean;
  usageCount: number;
  lastUsedAt: string | null;
  updatedAt: string;
  updatedBy: string | null;
  version: number;
  content: TemplateContent;
}

export const templateApi = {
  list: () => api.get<VisitTemplate[]>('/api/templates'),
  manage: () => api.get<VisitTemplate[]>('/api/templates/manage'),
  create: (t: { name: string; description: string | null; scope: VisitTemplate['scope']; content: TemplateContent }) => api.post<VisitTemplate>('/api/templates', t),
  update: (id: string, t: { version: number; name: string; description: string | null; active: boolean; content?: TemplateContent }) => api.put<VisitTemplate>(`/api/templates/${id}`, t),
  applied: (visitId: string, templateId: string) => api.post<void>(`/api/visits/${visitId}/templates/${templateId}/applied`),
};

/* ---------------- Multi-visit treatment plans (Phase 2e) ---------------- */
export type PlanStatus = 'Draft' | 'Presented' | 'Accepted' | 'Declined' | 'Superseded' | 'Withdrawn' | 'ConsentWithdrawn';
export const WITHDRAWAL_METHODS = ['In person', 'By phone', 'In writing'] as const;
export interface ConsentWithdrawal {
  signerName: string;
  signerRelationship: string;
  method: (typeof WITHDRAWAL_METHODS)[number];
  reason: string;
  signature: string | null;
  itemsDone: number;
  itemsNotDone: number;
  recordedAt: string;
  recordedBy: string | null;
  contentHash: string;
  integrity: 'verified' | 'mismatch';
}
export interface ConsentWithdrawalInput {
  signerName: string;
  signerRelationship: (typeof SIGNER_RELATIONSHIPS)[number];
  method: (typeof WITHDRAWAL_METHODS)[number];
  reason: string;
  consequencesExplained: boolean;
  signature: string | null;
}
export const PLAN_PHASES = ['Urgent care', 'Disease control', 'Definitive treatment', 'Maintenance'] as const;
export const PLAN_PRIORITIES = ['Urgent', 'High', 'Routine', 'Elective'] as const;
export const SIGNER_RELATIONSHIPS = ['Patient', 'Parent', 'Guardian', 'Representative'] as const;
export type PlanPriority = (typeof PLAN_PRIORITIES)[number];

export interface PlanItemProgress {
  state: 'open' | 'inVisit' | 'done';
  visitId: string | null;
  date: IsoDate | null;
  doctor: string | null;
}

export interface PlanItem {
  id: string;
  /** 1–4, see PLAN_PHASES. */
  phase: number;
  priority: PlanPriority;
  procedure: string;
  tooth: number | null;
  estimatedVisits: number;
  note: string | null;
  progress: PlanItemProgress;
}

export interface PlanOption {
  id: string;
  title: string;
  recommended: boolean;
  benefits: string | null;
  considerations: string | null;
  items: PlanItem[];
  summary: { items: number; visits: number; teeth: number[]; phases: number[]; invasive: string[] };
  alerts: SafetyAlert[];
}

export interface PlanConsent {
  decision: 'Accepted' | 'Declined';
  optionId: string | null;
  signerName: string;
  signerRelationship: string;
  discussedRisks: boolean;
  discussedAlternatives: boolean;
  questionsAnswered: boolean;
  consentText: string;
  signature: string;
  recordedAt: string;
  recordedBy: string | null;
  contentHash: string;
  integrity: 'verified' | 'mismatch';
}

export interface TreatmentPlan {
  id: string;
  patientId: string;
  patient: { id: string; fullName: string; code: string };
  title: string;
  notes: string | null;
  status: PlanStatus;
  version: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
  presentedAt: string | null;
  decidedAt: string | null;
  acceptedOptionId: string | null;
  revisesPlanId: string | null;
  revisedBy: string | null;
  canEdit: boolean;
  options: PlanOption[];
  progress: { done: number; total: number } | null;
  consent: PlanConsent | null;
  withdrawal?: ConsentWithdrawal | null;
  consentTemplates: { accept: string; decline: string; doctor: string };
}

export interface PlanListItem {
  id: string;
  title: string;
  status: PlanStatus;
  updatedAt: string;
  createdBy: string | null;
  presentedAt: string | null;
  decidedAt: string | null;
  options: number;
  acceptedOption: string | null;
  progress: { done: number; total: number } | null;
}

export interface OpenPlanItem {
  id: string;
  planId: string;
  planTitle: string;
  procedure: string;
  tooth: number | null;
  phase: number;
  priority: PlanPriority;
}

export interface PlanItemInput {
  phase: number;
  priority: PlanPriority;
  procedure: string;
  tooth: number | null;
  estimatedVisits: number;
  note: string | null;
}
export interface PlanOptionInput {
  title: string;
  recommended: boolean;
  benefits: string | null;
  considerations: string | null;
  items: PlanItemInput[];
}

export interface PlanDecisionInput {
  decision: 'Accepted' | 'Declined';
  optionId: string | null;
  signerName: string;
  signerRelationship: (typeof SIGNER_RELATIONSHIPS)[number];
  discussedRisks: boolean;
  discussedAlternatives: boolean;
  questionsAnswered: boolean;
  signature: string;
}

export interface PortalPlan {
  id: string;
  title: string;
  notes: string | null;
  status: 'Presented' | 'Accepted' | 'ConsentWithdrawn';
  presentedOn: IsoDate | null;
  decidedOn: IsoDate | null;
  acceptedOptionId: string | null;
  options: {
    id: string;
    title: string;
    recommended: boolean;
    benefits: string | null;
    considerations: string | null;
    items: { id: string; phase: string; procedure: string; tooth: number | null; estimatedVisits: number; done: boolean; completedOn: IsoDate | null }[];
  }[];
}

export const planApi = {
  list: (patientId: string) => api.get<PlanListItem[]>(`/api/doctor/patients/${patientId}/plans`),
  create: (patientId: string, title: string) => api.post<TreatmentPlan>(`/api/doctor/patients/${patientId}/plans`, { title }),
  get: (id: string) => api.get<TreatmentPlan>(`/api/doctor/plans/${id}`),
  update: (id: string, body: { version: number; title: string; notes: string | null; options: PlanOptionInput[] }) => api.put<TreatmentPlan>(`/api/doctor/plans/${id}`, body),
  present: (id: string, version: number) => api.post<TreatmentPlan>(`/api/doctor/plans/${id}/present`, { version }),
  returnToDraft: (id: string, version: number) => api.post<TreatmentPlan>(`/api/doctor/plans/${id}/return-to-draft`, { version }),
  decide: (id: string, version: number, body: PlanDecisionInput) => api.post<TreatmentPlan>(`/api/doctor/plans/${id}/decision`, { version, ...body }),
  revise: (id: string, version: number) => api.post<TreatmentPlan>(`/api/doctor/plans/${id}/revise`, { version }),
  withdraw: (id: string, version: number) => api.post<void>(`/api/doctor/plans/${id}/withdraw`, { version }),
  withdrawConsent: (id: string, version: number, body: ConsentWithdrawalInput) => api.post<TreatmentPlan>(`/api/doctor/plans/${id}/withdraw-consent`, { version, ...body }),
};

/** Fills the server's consent wording exactly as the server does when it stores the record. */
export function fillConsent(template: string, signer: string, relationship: string, patient: string, doctor: string, option: string | null) {
  return template
    .replaceAll('{signer}', signer)
    .replaceAll('{relationship}', relationship.toLowerCase())
    .replaceAll('{patient}', patient)
    .replaceAll('{doctor}', doctor)
    .replaceAll('{option}', option ?? '');
}

/* ---------------- Printed documents and verification (Phase 2f) ---------------- */
export type DocumentKind = 'prescription' | 'visit-summary' | 'plan' | 'perio-chart' | 'invoice' | 'receipt';
export interface IssuedDocument {
  code: string;
  issuedAt: string;
  issuedBy: string | null;
  verifyPath: string;
}
export interface DocumentCheck {
  kind: DocumentKind;
  status: 'valid' | 'changed';
  issuedOn: IsoDate;
  issuedBy: string | null;
  clinic: string;
  title: string | null;
  documentDate: IsoDate | null;
  doctor: string | null;
  /** Non-identifying counts ("2 medicine(s)"). */
  facts: string[];
  /** Details a reader may confirm from the paper (never revealed). */
  canConfirm: ConfirmField[];
}
export type ConfirmField = 'patient' | 'birthDate' | 'medicine';
export const documentApi = {
  issue: (kind: DocumentKind, entityId: string) => api.post<IssuedDocument>('/api/documents/issue', { kind, entityId }),
  verify: (code: string) => api.get<DocumentCheck>(`/api/public/verify/${encodeURIComponent(code)}`),
  confirm: (code: string, field: ConfirmField, value: string) =>
    api.post<{ match: boolean; againstCurrentRecord: boolean }>(`/api/public/verify/${encodeURIComponent(code)}/confirm`, { field, value }),
};
/** Shows a 12-character code in readable groups: ABCD-EFGH-JKMN. */
export const formatCode = (code: string) => code.replace(/(.{4})(?=.)/g, '$1-');

/** The unified dental chart of a patient (signed visits only) plus open planned work that names a tooth. */
export interface PatientChart {
  dateOfBirth: string | null;
  events: ChartEvent[];
  teeth: { tooth: number; conditions: ActiveCondition[] }[];
  openWork: { tooth: number; procedure: string; condition: string | null; source: 'visit' | 'plan'; title: string }[];
}
