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
  durationMinutes: number;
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
  /** Start as an instant, for waiting and late times. */
  startsAt: string;
  endTime: ClockTime;
  durationMinutes: number;
  /** Where the doctor sees patients, e.g. "Room 2". */
  room: string | null;
  /** The chair kept free for this visit (null = the branch has no chairs set up). */
  chairId?: string | null;
  chair?: string | null;
  branchId?: string;
  arrivalReportedAt: string | null;
  checkedInAt: string | null;
  withDoctorAt: string | null;
  completedAt: string | null;
  checkedOutAt: string | null;
  urgent: boolean;
  /** The doctor asked for a next visit in about this many days. */
  nextVisitDays: number | null;
}

export interface PatientSummary {
  id: string;
  code: string;
  fullName: string;
  dateOfBirth: IsoDate | null;
  /** Reception only. */
  phone: string | null;
  email: string | null;
  /** The patient agreed at the clinic to appointment emails at this address. */
  appointmentEmails?: boolean | null;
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
  /** Name of a parent, guardian or carer, from their ID. */
  personName?: string | null;
  verifiedAt: string;
  until?: IsoDate | null;
  ended?: boolean;
  /** The child has grown up: ask whether this access is still wanted. */
  needsReview?: boolean;
}

export interface ConflictBody {
  title: string;
  detail: string;
  alternatives: { date: IsoDate; time: ClockTime }[];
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
  room?: string | null;
  /** After saving: booked appointments that no longer fit these hours. */
  needMoving?: number;
}

/** Days or hours that cannot be booked. doctorId null = the whole clinic. */
export interface TimeOff {
  id: string;
  doctorId: string | null;
  doctorName: string | null;
  from: IsoDate;
  to: IsoDate;
  fromTime: ClockTime | null;
  toTime: ClockTime | null;
  reason: string | null;
}

export interface WaitlistItem {
  id: string;
  patientId: string;
  patientName: string;
  patientCode: string;
  phone: string;
  serviceName: string;
  doctorName: string | null;
  note: string | null;
  /** The booking to bring forward, if the patient already has one. */
  current: { date: IsoDate; time: ClockTime } | null;
  /** The soonest free time that suits this request. */
  offer: { doctorId: string; doctorName: string; date: IsoDate; time: ClockTime } | null;
}

export interface ReceptionFollowUps {
  unlinkedBookings: Appointment[];
  rebook: { appointment: Appointment; phone: string }[];
  referrals: { id: string; destination: string; patientId: string; patientName: string; patientCode: string; phone: string; requestedAt: string | null }[];
  schedule: {
    /** Booked, but the doctor's hours changed or the doctor is away. */
    needsMoving: { appointment: Appointment; phone: string | null; problem: string }[];
    /** The doctor asked for a next visit and none is booked. */
    nextVisits: { appointment: Appointment; phone: string; dueDate: IsoDate }[];
    /** Earlier days still confirmed, waiting or with the doctor. */
    notClosed: Appointment[];
    waitlist: WaitlistItem[];
  };
}
