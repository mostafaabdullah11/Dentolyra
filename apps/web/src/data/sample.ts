/**
 * SYNTHETIC DATA ONLY. Every person, phone number and record below is fictional.
 * Dates are relative to "today" so the screens always show a realistic day.
 * Replaced by API calls in Phases 3–6 (see ./clinic.ts).
 */
import { addDays, todayIso } from './dates';
import type {
  Appointment,
  ClinicalSummary,
  Doctor,
  FollowUp,
  Patient,
  PatientPreferences,
  Service,
  SharedCareItem,
  SharedDocument,
} from './types';

/** The signed-in development Doctor/Patient map to these sample records until Phase 2 links real identities. */
export const CURRENT_DOCTOR_ID = 'D01';
export const CURRENT_PATIENT_ID = 'P1001';

export const doctors: Doctor[] = [
  { id: 'D01', name: 'Dr. Layla Ahmed', specialty: 'General Dentistry', bio: 'Check-ups, fillings and preventive care.' },
  { id: 'D02', name: 'Dr. Omar Ali', specialty: 'Orthodontics', bio: 'Braces, aligners and bite assessment.' },
  { id: 'D03', name: 'Dr. Nada Karim', specialty: 'Oral Surgery', bio: 'Extractions and implant consultations.' },
];

export const services: Service[] = [
  { id: 'S01', name: 'Dental consultation', description: 'An unhurried assessment and a clear plan.' },
  { id: 'S02', name: 'Cleaning & prevention', description: 'Scaling, polishing and healthy-habit advice.' },
  { id: 'S03', name: 'Filling', description: 'Tooth-coloured restorations planned with your dentist.' },
  { id: 'S04', name: 'Root canal consultation', description: 'Evaluation when tooth pain persists.' },
  { id: 'S05', name: 'Orthodontic consultation', description: 'Braces and aligner options explained.' },
  { id: 'S06', name: 'Implant consultation', description: 'Planning for missing teeth.' },
];

export function buildSampleData(today = todayIso()) {
  const patients: Patient[] = [
    { id: 'P1001', fullName: 'Maya Hassan', phone: '01000000101', email: 'maya@example.test', dateOfBirth: '1997-06-14' },
    { id: 'P1002', fullName: 'Omar Maher', phone: '01100000102', email: 'omar@example.test', dateOfBirth: '1991-01-20' },
    { id: 'P1003', fullName: 'Nora Saleh', phone: '01200000103', dateOfBirth: '1990-05-04' },
    { id: 'P1004', fullName: 'Youssef Adel', phone: '01500000104', dateOfBirth: '1984-10-23' },
    { id: 'P1005', fullName: 'Nour Sameh', phone: '01000000105', email: 'nour@example.test', dateOfBirth: '2002-02-07' },
    { id: 'P1006', fullName: 'Karim Fawzi', phone: '01100000106', dateOfBirth: '1994-03-10' },
    { id: 'P1007', fullName: 'Sara Amin', phone: '01200000107', email: 'sara@example.test', dateOfBirth: '1996-08-16' },
    { id: 'P1008', fullName: 'Hana Ali', phone: '01000000101', dateOfBirth: '2012-06-10' }, // shares a family phone with P1001
  ];

  const appointments: Appointment[] = [
    { id: 'A2001', patientId: 'P1001', doctorId: 'D01', serviceId: 'S01', date: today, time: '09:00', status: 'checked_in', reason: 'Pain in lower right molar' },
    { id: 'A2002', patientId: 'P1002', doctorId: 'D01', serviceId: 'S02', date: today, time: '09:30', status: 'with_doctor', reason: 'Routine cleaning' },
    { id: 'A2003', patientId: 'P1003', doctorId: 'D01', serviceId: 'S01', date: today, time: '10:30', status: 'checked_in', reason: 'Sensitivity with cold drinks' },
    { id: 'A2004', patientId: 'P1004', doctorId: 'D01', serviceId: 'S03', date: today, time: '11:30', status: 'confirmed', reason: 'Broken filling' },
    { id: 'A2005', patientId: 'P1005', doctorId: 'D02', serviceId: 'S05', date: today, time: '10:00', status: 'confirmed', reason: 'Orthodontic consultation' },
    { id: 'A2006', patientId: 'P1006', doctorId: 'D01', serviceId: 'S02', date: today, time: '08:30', status: 'completed', reason: 'Routine cleaning' },
    { id: 'A2007', patientId: 'P1007', doctorId: 'D03', serviceId: 'S04', date: today, time: '13:00', status: 'cancelled', reason: 'Tooth pain', cancelReason: 'Patient requested cancellation' },
    { id: 'A2008', patientId: 'P1008', doctorId: 'D03', serviceId: 'S06', date: today, time: '14:00', status: 'scheduled' },
    { id: 'A2009', patientId: 'P1005', doctorId: 'D01', serviceId: 'S01', date: addDays(today, 1), time: '11:30', status: 'confirmed', reason: 'Follow-up visit' },
    { id: 'A2010', patientId: 'P1001', doctorId: 'D01', serviceId: 'S03', date: addDays(today, 7), time: '10:30', status: 'confirmed', reason: 'Planned restoration' },
    { id: 'A1990', patientId: 'P1001', doctorId: 'D03', serviceId: 'S02', date: addDays(today, -21), time: '11:00', status: 'completed' },
    { id: 'A1950', patientId: 'P1001', doctorId: 'D02', serviceId: 'S05', date: addDays(today, -88), time: '14:00', status: 'completed' },
    { id: 'A1940', patientId: 'P1001', doctorId: 'D01', serviceId: 'S01', date: addDays(today, -120), time: '09:30', status: 'cancelled', cancelReason: 'Schedule conflict' },
  ];

  const clinical: ClinicalSummary[] = [
    {
      patientId: 'P1001',
      allergies: ['Penicillin'],
      historyComplete: true,
      medicalHistory: ['No chronic condition recorded', 'Prior composite restoration (tooth 36)', 'No surgical history reported'],
      encounters: [
        { date: addDays(today, -21), title: 'Routine dental cleaning' },
        { date: addDays(today, -88), title: 'Orthodontic assessment' },
        { date: addDays(today, -260), title: 'Composite restoration · tooth 36' },
      ],
    },
    {
      patientId: 'P1002',
      allergies: [],
      historyComplete: true,
      medicalHistory: ['No allergies documented', 'Routine dental check-ups'],
      encounters: [{ date: addDays(today, -170), title: 'Annual check-up' }],
    },
    {
      patientId: 'P1003',
      allergies: ['Latex'],
      historyComplete: true,
      medicalHistory: ['Latex allergy', 'Previous dental sensitivity'],
      encounters: [{ date: addDays(today, -88), title: 'Consultation' }],
    },
    { patientId: 'P1004', allergies: [], historyComplete: false, medicalHistory: [], encounters: [] },
    { patientId: 'P1006', allergies: [], historyComplete: true, medicalHistory: ['No chronic condition recorded'], encounters: [] },
  ];

  const doctorFollowUps: FollowUp[] = [
    { id: 'F1', patientId: 'P1001', task: 'Review after restoration', detail: 'Confirm date with the patient at the next visit', done: false },
    { id: 'F2', patientId: 'P1003', task: 'Check sensitivity progress', detail: 'Clinician-requested review', done: false },
    { id: 'F3', patientId: 'P1004', task: 'Complete medical history', detail: 'History not yet reviewed', done: false },
  ];

  const receptionFollowUps: FollowUp[] = [
    { id: 'R1', patientId: 'P1004', task: 'Confirm upcoming appointment', detail: 'Call before 5 PM', done: false },
    { id: 'R2', patientId: 'P1007', task: 'Offer a new appointment after cancellation', detail: 'Patient asked to be called back', done: false },
    { id: 'R3', patientId: 'P1005', task: 'Confirm follow-up visit', detail: 'Tomorrow 11:30 with Dr. Layla Ahmed', done: true },
  ];

  // Published-to-patient content for CURRENT_PATIENT_ID only.
  const sharedCare: SharedCareItem[] = [
    { id: 'C1', title: 'Consultation & assessment', description: 'Initial assessment completed.', status: 'completed', date: addDays(today, -88) },
    { id: 'C2', title: 'Cleaning & prevention', description: 'Preventive care visit completed.', status: 'completed', date: addDays(today, -21) },
    { id: 'C3', title: 'Planned restoration', description: 'Restoration discussed at your consultation.', status: 'upcoming', date: addDays(today, 7) },
  ];

  const sharedDocuments: SharedDocument[] = [
    {
      id: 'RX-0018',
      title: 'Post-visit care instructions',
      date: addDays(today, -21),
      doctorId: 'D03',
      summary: 'Sample instructions shared by your dentist. Fictional content — not medical advice.',
    },
  ];

  const preferences: PatientPreferences = { appointmentReminders: true, clinicUpdates: false };

  return { patients, appointments, clinical, doctorFollowUps, receptionFollowUps, sharedCare, sharedDocuments, preferences };
}
