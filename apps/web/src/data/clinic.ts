/**
 * Data access for every screen. In Phase 1 these read synthetic data; later phases replace
 * each body with `apiRequest(...)` while keeping the same signatures, so screens stay unchanged.
 * All functions are async on purpose: screens already handle loading and error states.
 */
import { dailySlots, todayIso } from './dates';
import { buildSampleData, CURRENT_DOCTOR_ID, CURRENT_PATIENT_ID, doctors, services } from './sample';
import type { Appointment, AppointmentStatus, ClinicalSummary, ClockTime, Doctor, IsoDate, Patient, Service } from './types';

const data = buildSampleData();
const copy = <T,>(v: T): T => structuredClone(v);
const byTime = (a: Appointment, b: Appointment) => (a.date + a.time).localeCompare(b.date + b.time);

/** Statuses that occupy a slot and block a new booking. */
const ACTIVE: AppointmentStatus[] = ['scheduled', 'confirmed', 'checked_in', 'with_doctor'];

export const clinic = {
  async listDoctors(): Promise<Doctor[]> {
    return copy(doctors);
  },
  async listServices(): Promise<Service[]> {
    return copy(services);
  },
  async listAppointments(filter: { date?: IsoDate; doctorId?: string; patientId?: string } = {}): Promise<Appointment[]> {
    return copy(
      data.appointments
        .filter(
          (a) =>
            (!filter.date || a.date === filter.date) &&
            (!filter.doctorId || a.doctorId === filter.doctorId) &&
            (!filter.patientId || a.patientId === filter.patientId),
        )
        .sort(byTime),
    );
  },
  async getAppointment(id: string): Promise<Appointment | undefined> {
    return copy(data.appointments.find((a) => a.id === id));
  },
  async listPatients(query = ''): Promise<Patient[]> {
    const q = query.trim().toLowerCase();
    return copy(
      data.patients
        .filter((p) => !q || [p.fullName, p.id, p.phone, p.email ?? ''].join(' ').toLowerCase().includes(q))
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    );
  },
  async getPatient(id: string): Promise<Patient | undefined> {
    return copy(data.patients.find((p) => p.id === id));
  },
  /** Booked (blocking) times for a doctor on a date. The server re-checks atomically at confirmation (Phase 3). */
  async busyTimes(doctorId: string, date: IsoDate, ignoreAppointmentId?: string): Promise<ClockTime[]> {
    return data.appointments
      .filter((a) => a.doctorId === doctorId && a.date === date && a.id !== ignoreAppointmentId && ACTIVE.includes(a.status))
      .map((a) => a.time);
  },
  slots(): ClockTime[] {
    return dailySlots();
  },
  async listReceptionFollowUps() {
    return copy(data.receptionFollowUps);
  },
};

/** Doctor-only clinical reads. In Phase 4 these require the DoctorOnly API policy. */
export const doctorData = {
  currentDoctorId: CURRENT_DOCTOR_ID,
  async todayQueue(): Promise<Appointment[]> {
    return clinic.listAppointments({ date: todayIso(), doctorId: CURRENT_DOCTOR_ID });
  },
  async clinicalSummary(patientId: string): Promise<ClinicalSummary> {
    const found = data.clinical.find((c) => c.patientId === patientId);
    // Unknown history is shown as "not reviewed", never guessed.
    return copy(found ?? { patientId, allergies: [], historyComplete: false, medicalHistory: [], encounters: [] });
  },
  async listFollowUps() {
    return copy(data.doctorFollowUps);
  },
};

/** Patient portal reads: only the signed-in patient's own, doctor-published data. */
export const portalData = {
  async profile(): Promise<Patient> {
    return copy(data.patients.find((p) => p.id === CURRENT_PATIENT_ID)!);
  },
  async appointments(): Promise<Appointment[]> {
    return clinic.listAppointments({ patientId: CURRENT_PATIENT_ID });
  },
  async carePlan() {
    return copy(data.sharedCare);
  },
  async sharedDocuments() {
    return copy(data.sharedDocuments);
  },
  async preferences() {
    return copy(data.preferences);
  },
};

export type { Appointment, Doctor, Patient, Service };
