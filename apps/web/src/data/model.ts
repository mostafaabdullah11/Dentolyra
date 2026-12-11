/** Types returned by the Dental Clinic API. Dates are clinic-local "yyyy-MM-dd", times "HH:mm". */

export type IsoDate = string;
export type ClockTime = string;

export type AppointmentStatus = 'Confirmed' | 'CheckedIn' | 'WithDoctor' | 'Completed' | 'Cancelled' | 'NoShow';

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

export interface Appointment {
  id: string;
  reference: string;
  date: IsoDate;
  time: ClockTime;
  status: AppointmentStatus;
  doctorId: string;
  doctorName: string;
  serviceId: string;
  serviceName: string;
  patientId: string | null;
  patientName: string | null;
  patientCode: string | null;
  reason: string | null;
  cancelReason: string | null;
  source: 'Reception' | 'Online' | 'Portal';
  /** Reception only. */
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  version: number;
  visitId: string | null;
  visitStatus: 'Draft' | 'Signed' | null;
}

export interface PatientSummary {
  id: string;
  code: string;
  fullName: string;
  dateOfBirth: IsoDate | null;
  /** Reception only. */
  phone: string | null;
  email: string | null;
}

export interface AppointmentEvent {
  at: string;
  actorType: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  fromStart: string | null;
  toStart: string | null;
  reason: string | null;
}

export interface PortalLink {
  id: string;
  email: string;
  relationship: string;
  verifiedAt: string;
}

export interface ConflictBody {
  title: string;
  detail: string;
  alternatives: { date: IsoDate; time: ClockTime }[];
  verified?: boolean;
}

export interface BookingConfirmation {
  reference: string;
  date: IsoDate;
  time: ClockTime;
  doctorName: string;
  serviceName?: string;
  status: string;
}

export type AllergyStatus = 'Unknown' | 'None' | 'Known';

export interface Medication {
  name: string;
  dose: string | null;
  frequency: string | null;
}

export interface MedicalHistory {
  allergyStatus: AllergyStatus;
  allergies: string[];
  conditions: string[];
  /** Current medicines (absent in older fixtures). */
  medications?: Medication[];
  notes: string | null;
  recordedAt: string | null;
  recordedBy: string | null;
}

export interface Availability {
  workDays: number;
  workStart: ClockTime;
  workEnd: ClockTime;
  breakStart: ClockTime | null;
  breakEnd: ClockTime | null;
}

export interface ReceptionFollowUps {
  unlinkedBookings: Appointment[];
  rebook: { appointment: Appointment; phone: string }[];
  referrals: { id: string; destination: string; patientId: string; patientName: string; patientCode: string; phone: string; requestedAt: string | null }[];
}
