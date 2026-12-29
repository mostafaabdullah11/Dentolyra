/** Typed calls for chairs, visit types, online forms, messages, portal access, two-step sign-in, exports and system status. */
import type { Session } from '../auth/AuthContext';
import { language } from '../i18n/language';
import { api } from '../lib/api';
import type { Appointment, IsoDate } from './model';

/* ---------------- Chairs and visit types ---------------- */

export interface Chair {
  id: string;
  name: string;
  branchId: string;
  branch: string | null;
  active: boolean;
  sortOrder: number;
  version: number;
}

export interface ChairDoctor {
  id: string;
  name: string;
  branchId: string;
  chairId: string | null;
}

export const chairApi = {
  list: () => api.get<{ chairs: Chair[]; doctors: ChairDoctor[] }>('/api/chairs'),
  save: (id: string | null, body: { name: string; branchId?: string; active: boolean; sortOrder: number; version: number }) =>
    id ? api.put<{ id: string; bookingsWithoutChair: number }>(`/api/manage/chairs/${id}`, body) : api.post<{ id: string; bookingsWithoutChair: number }>('/api/manage/chairs', body),
  usual: (doctorId: string, chairId: string | null) => api.put<void>('/api/manage/chairs/usual', { doctorId, chairId }),
  change: (appointmentId: string, chairId: string, version: number) => api.put<Appointment>(`/api/appointments/${appointmentId}/chair`, { chairId, version }),
};

export interface VisitType {
  id: string;
  name: string;
  description: string;
  durationMinutes: number;
  active: boolean;
  sortOrder: number;
}

export const visitTypeApi = {
  list: () => api.get<VisitType[]>('/api/services'),
  save: (id: string | null, body: { name: string; description: string; durationMinutes: number; active: boolean }) =>
    id ? api.put<VisitType>(`/api/services/${id}`, body) : api.post<VisitType>('/api/services', body),
};

/* ---------------- Forms and consent ---------------- */

export interface HealthAnswers {
  allergyStatus: 'Known' | 'None' | 'Unknown' | '';
  allergies: string[];
  conditions: string[];
  medicines: string[];
  bloodThinners: 'Yes' | 'No' | 'NotSure' | '';
  pregnant: 'Yes' | 'No' | 'NotSure' | 'NotApplicable' | '';
  smoking: 'Never' | 'Former' | 'Current' | '';
  notes: string | null;
}

export type FormState = 'Waiting' | 'To review' | 'Reviewed' | 'Signed' | 'Withdrawn';

/** A consent form by the title in the language of the page, when it has one in that language. */
export const formTitle = <T extends string | null>(f: { title: T; titleArabic: string | null }): T | string => (language() === 'ar' && f.titleArabic) || f.title;

export interface FormStatus {
  id: string;
  kind: 'Health' | 'Consent';
  title: string | null;
  titleArabic: string | null;
  state: FormState;
  askedOn: IsoDate;
  askedBy: string | null;
  sentOn: IsoDate | null;
  signerName: string | null;
  signerRelationship: string | null;
  version: number;
}

export interface PatientFormFull {
  id: string;
  kind: 'Health' | 'Consent';
  patientId: string;
  patientName: string;
  version: number;
  consent: { title: string; body: string; titleArabic: string | null; bodyArabic: string | null; version: number; sample: boolean } | null;
  answers: HealthAnswers | null;
  signerName: string | null;
  signerRelationship: string | null;
  signature: string | null;
  language: 'en' | 'ar' | null;
  sentAt: string | null;
  withdrawnAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  outcome: string | null;
  unchanged: boolean | null;
}

export interface ConsentForm {
  id: string;
  formKey: string;
  version: number;
  title: string;
  body: string;
  titleArabic: string | null;
  bodyArabic: string | null;
  firstVisit: boolean;
  sample: boolean;
  active: boolean;
  signed: number;
  publishedOn: IsoDate;
  publishedBy: string | null;
}

export interface PortalForms {
  toDo: { id: string; kind: 'Health' | 'Consent'; title: string | null; titleArabic: string | null; askedOn: IsoDate }[];
  done: { id: string; kind: 'Health' | 'Consent'; title: string | null; titleArabic: string | null; sentOn: IsoDate; signerName: string | null; read: boolean; withdrawnOn: IsoDate | null }[];
}

export const formApi = {
  library: () => api.get<ConsentForm[]>('/api/consent-forms'),
  publish: (body: { formKey?: string; title: string; body: string; titleArabic?: string; bodyArabic?: string; firstVisit: boolean }) => api.post<{ id: string; version: number }>('/api/consent-forms', body),
  settings: (id: string, active: boolean, firstVisit: boolean) => api.put<void>(`/api/consent-forms/${id}`, { active, firstVisit }),
  ofPatient: (patientId: string) => api.get<{ hasPortal: boolean; emailsOn: boolean; forms: FormStatus[] }>(`/api/patients/${patientId}/forms`),
  ask: (patientId: string, body: { firstVisit: boolean; health: boolean; consentFormIds: string[] }) => api.post<{ asked: number }>(`/api/patients/${patientId}/forms`, body),
  open: (patientId: string, id: string) => api.get<PatientFormFull>(`/api/patients/${patientId}/forms/${id}`),
  cancel: (patientId: string, id: string) => api.del<void>(`/api/patients/${patientId}/forms/${id}`),
  toReview: () => api.get<{ id: string; patientId: string; patientName: string; patientCode: string; sentAt: string }[]>('/api/doctor/forms'),
  reviewed: (id: string, version: number) => api.post<void>(`/api/doctor/forms/${id}/review`, { version }),
  portal: (patientId: string) => api.get<PortalForms>(`/api/portal/forms?patientId=${patientId}`),
  portalForm: (id: string) => api.get<PatientFormFull>(`/api/portal/forms/${id}`),
  sendHealth: (body: { formId?: string; patientId: string; answers: HealthAnswers; signerName: string; confirmed: boolean }) => api.post<{ id: string }>('/api/portal/forms/health', body),
  sign: (id: string, body: { signerName: string; signature: string; language: 'en' | 'ar'; agreed: boolean }) => api.post<{ id: string }>(`/api/portal/forms/${id}/sign`, body),
  withdraw: (id: string) => api.post<void>(`/api/portal/forms/${id}/withdraw`),
};

/* ---------------- Messages ---------------- */

export interface ThreadRow {
  id: string;
  subject: string;
  to: 'Desk' | 'Doctor';
  patientId?: string;
  patientName?: string;
  patientCode?: string;
  doctorName: string | null;
  lastMessageAt: string;
  waitingForClinic?: boolean;
  unread: boolean;
  closed: boolean;
  preview: string | null;
}

export interface Thread {
  id: string;
  subject: string;
  to: 'Desk' | 'Doctor';
  patientId: string;
  patientName: string;
  patientCode: string | null;
  doctorId: string | null;
  doctorName: string | null;
  closed: boolean;
  waitingForClinic: boolean;
  version: number;
  messages: { id: number; from: 'Patient' | 'Clinic'; senderName: string; body: string; sentAt: string }[];
}

export const messageApi = {
  list: (box: 'open' | 'closed') => api.get<ThreadRow[]>(`/api/messages?box=${box}`),
  count: () => api.get<{ waiting: number }>('/api/messages/count'),
  open: (id: string) => api.get<Thread>(`/api/messages/${id}`),
  start: (patientId: string, subject: string, body: string) => api.post<{ id: string }>('/api/messages', { patientId, subject, body }),
  reply: (id: string, body: string) => api.post<void>(`/api/messages/${id}/replies`, { body }),
  close: (id: string) => api.post<void>(`/api/messages/${id}/close`),
  passOn: (id: string, doctorId: string, version: number) => api.post<void>(`/api/messages/${id}/pass-on`, { doctorId, version }),
};

export const portalMessageApi = {
  list: (patientId: string) => api.get<{ doctors: { id: string; name: string }[]; threads: ThreadRow[] }>(`/api/portal/messages?patientId=${patientId}`),
  waiting: (patientId: string) => api.get<{ messages: number; forms: number }>(`/api/portal/waiting?patientId=${patientId}`),
  open: (id: string) => api.get<Thread>(`/api/portal/messages/${id}`),
  start: (body: { patientId: string; to: 'Desk' | 'Doctor'; doctorId?: string; subject: string; body: string }) => api.post<{ id: string }>('/api/portal/messages', body),
  reply: (id: string, body: string) => api.post<void>(`/api/portal/messages/${id}/replies`, { body }),
};

/* ---------------- Portal access ---------------- */

export const RELATIONSHIPS = ['Self', 'Parent', 'Guardian', 'Carer'] as const;
export type Relationship = (typeof RELATIONSHIPS)[number];

export const accessApi = {
  link: (patientId: string, body: { email: string; relationship: Relationship; personName?: string; until?: IsoDate; identityConfirmed: boolean; adultConfirmed: boolean }) =>
    api.post<{ id: string }>(`/api/patients/${patientId}/portal-links`, body),
  keep: (patientId: string, linkId: string) => api.post<void>(`/api/patients/${patientId}/portal-links/${linkId}/keep`),
  portal: (patientId: string) =>
    api.get<{ relationship: string; personName: string | null; email: string; since: IsoDate; until: IsoDate | null; mine: boolean }[]>(`/api/portal/access?patientId=${patientId}`),
};

/* ---------------- Two-step sign-in ---------------- */

export interface TwoStepStatus {
  available: boolean;
  enabled: boolean;
  enabledAt: string | null;
  required: boolean;
  recoveryCodesLeft: number;
}

export const twoStepApi = {
  status: () => api.get<TwoStepStatus>('/api/auth/staff/two-step'),
  start: (password: string) => api.post<{ key: string; uri: string }>('/api/auth/staff/two-step/start', { password }),
  enable: (code: string) => api.post<{ recoveryCodes: string[]; session: Session }>('/api/auth/staff/two-step/enable', { code }),
  disable: (password: string, code: string) => api.post<void>('/api/auth/staff/two-step/disable', { password, code }),
  recoveryCodes: (password: string, code: string) => api.post<{ recoveryCodes: string[] }>('/api/auth/staff/two-step/recovery-codes', { password, code }),
  reset: (staffId: string) => api.post<void>(`/api/staff/${staffId}/two-step/reset`),
};

/* ---------------- Export and system status ---------------- */

export interface OpsStatus {
  version: string | null;
  environment: string;
  databaseMegabytes: number;
  lastBackup: string | null;
  /** Where this server keeps its daily backups; null when it makes none by itself. */
  backupFolder: string | null;
  /** Whether somebody took a copy of the keys that open the backups; null on a server whose keys are not looked after here. */
  recoveryKeysSaved: boolean | null;
  emailsWaiting: number;
  emailsFailed: number;
  /** What a new clinic has decided already; null once its first patient is registered. */
  firstSteps: { contact: boolean; prices: boolean; forms: boolean; team: boolean } | null;
  checks: { name: string; ok: boolean; detail: string }[];
}

/** The clinic's own Gmail address. The app password is stored encrypted and never sent back. */
export interface ClinicEmail {
  /** Part of the server's configuration, so it cannot be changed in the app. */
  managed: boolean;
  /** False on a server without an encryption key: an app password cannot be kept safely there. */
  available: boolean;
  working: boolean;
  problem: string | null;
  address: string | null;
  connectedAt: string | null;
  connectedBy: string | null;
  /** The address the clinical lead signs in with here. */
  signInEmail: string;
}

/** What is in the invented demo clinic. `added` counts what people entered after it was loaded. */
export interface DemoData {
  patients: number;
  appointments: number;
  staff: number;
  addedPatients: number;
  addedAppointments: number;
  addedStaff: number;
  /** Whether this server can make the backup that comes first and show the page of the first account. */
  ready: boolean;
}

/** A backup is restored and compared before it counts, so it takes longer than other requests. */
const BACKUP_TIMEOUT_MS = 15 * 60_000;

export const opsApi = {
  status: () => api.get<OpsStatus>('/api/ops/status'),
  email: () => api.get<ClinicEmail>('/api/ops/email'),
  connectEmail: (body: { address: string; appPassword: string; password: string }) => api.put<ClinicEmail>('/api/ops/email', body),
  testEmail: () => api.post<void>('/api/ops/email/test'),
  disconnectEmail: () => api.del<void>('/api/ops/email'),
  backup: () => api.post<{ file: string }>('/api/ops/backup', undefined, { timeoutMs: BACKUP_TIMEOUT_MS }),
  recoveryKeys: (password: string) => api.post<{ name: string; text: string }>('/api/ops/recovery-keys', { password }),
  demoData: () => api.get<({ present: true } & DemoData) | { present: false }>('/api/ops/demo-data'),
  goLive: (password: string, understood: boolean) => api.post<{ backup: string }>('/api/ops/go-live', { password, understood }, { timeoutMs: BACKUP_TIMEOUT_MS }),
  /** The first account of an empty clinic, on the clinic's own computer. */
  setUp: (body: { fullName: string; email: string; specialty: string; password: string }) => api.post<Session>('/api/setup', body, { quiet401: true }),
  doctorExport: (patientId: string) => api.get<object>(`/api/doctor/patients/${patientId}/fhir`),
  portalExport: (patientId: string) => api.get<object>(`/api/portal/fhir?patientId=${patientId}`),
};

/** Saves a record export as a file on this computer. */
export const saveJson = (data: object, name: string) => saveFile(JSON.stringify(data, null, 2), name, 'application/fhir+json');

export function saveFile(content: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
