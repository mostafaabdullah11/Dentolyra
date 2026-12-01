/**
 * Front-end domain types. Shapes are deliberately close to what the API will return in
 * Phases 3–6 so screens do not change when the synthetic data source is replaced.
 */

/** ISO calendar date, e.g. "2026-12-01". */
export type IsoDate = string;
/** 24h clock time, e.g. "09:30". */
export type ClockTime = string;

export type AppointmentStatus =
  | 'scheduled'
  | 'confirmed'
  | 'checked_in'
  | 'with_doctor'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export interface Doctor {
  id: string;
  name: string;
  specialty: string;
  bio: string;
}

export interface Service {
  id: string;
  name: string;
  description: string;
}

/** Demographics only. Visible to Reception and Doctor. Never contains clinical data. */
export interface Patient {
  /** Opaque, immutable identifier. Name/phone are never identity. */
  id: string;
  fullName: string;
  phone: string;
  email?: string;
  dateOfBirth?: IsoDate;
}

export interface Appointment {
  id: string;
  patientId: string;
  doctorId: string;
  serviceId: string;
  date: IsoDate;
  time: ClockTime;
  status: AppointmentStatus;
  /** Patient-stated reason for visit (non-clinical wording). */
  reason?: string;
  cancelReason?: string;
}

/** Doctor-only clinical context. Never sent to Reception or (unpublished) to Patient. */
export interface ClinicalSummary {
  patientId: string;
  allergies: string[];
  /** False when the medical history has not been reviewed/completed yet. */
  historyComplete: boolean;
  medicalHistory: string[];
  encounters: { date: IsoDate; title: string }[];
}

export interface FollowUp {
  id: string;
  patientId: string;
  task: string;
  detail: string;
  done: boolean;
}

/** Items a doctor explicitly published to the patient portal. */
export interface SharedCareItem {
  id: string;
  title: string;
  description: string;
  status: 'completed' | 'upcoming';
  date?: IsoDate;
}

export interface SharedDocument {
  id: string;
  title: string;
  date: IsoDate;
  doctorId: string;
  summary: string;
}

export interface PatientPreferences {
  appointmentReminders: boolean;
  clinicUpdates: boolean;
}
