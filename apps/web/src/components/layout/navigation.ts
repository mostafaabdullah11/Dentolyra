import type { Role } from '../../auth/roles';
import type { IconName } from '../ui/Icon';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  /** Short purpose line shown on the page header. */
  description: string;
  /** Phase in which the real screen arrives (honest placeholder until then). */
  phase: number;
  /** Mark the index route so NavLink matching is exact. */
  end?: boolean;
}

/**
 * Deliberately short navigation per role — fewer destinations, fewer clicks.
 * Doctor: the visit workspace (history, Diagnosis, odontogram, plan, sign) opens from the queue,
 * so it is not a separate menu entry.
 */
export const NAVIGATION: Record<Role, { label: string; items: NavItem[] }> = {
  Doctor: {
    label: 'Doctor workspace',
    items: [
      { to: '/doctor', end: true, label: "Today's queue", icon: 'queue', phase: 4, description: 'Checked-in patients, ready to start a visit.' },
      { to: '/doctor/patients', label: 'Patients', icon: 'users', phase: 4, description: 'Find a patient and review their longitudinal record.' },
      { to: '/doctor/drafts', label: 'Drafts to sign', icon: 'file', phase: 4, description: 'Unsigned visit notes awaiting your review and sign-off.' },
      { to: '/doctor/availability', label: 'My availability', icon: 'calendar', phase: 3, description: 'Working hours and breaks used for booking.' },
    ],
  },
  Reception: {
    label: 'Reception desk',
    items: [
      { to: '/reception', end: true, label: 'Today', icon: 'home', phase: 3, description: "Today's arrivals, check-ins and handoffs to doctors." },
      { to: '/reception/calendar', label: 'Calendar', icon: 'calendar', phase: 3, description: 'Book, reschedule or cancel appointments.' },
      { to: '/reception/patients', label: 'Patients', icon: 'users', phase: 3, description: 'Search or register patients (demographics only).' },
      { to: '/reception/follow-ups', label: 'Follow-ups', icon: 'bell', phase: 3, description: 'Operational follow-ups such as recalls and no-shows.' },
    ],
  },
  Patient: {
    label: 'Patient portal',
    items: [
      { to: '/patient', end: true, label: 'Overview', icon: 'home', phase: 6, description: 'Your next appointment and recent updates.' },
      { to: '/patient/appointments', label: 'Appointments', icon: 'calendar', phase: 6, description: 'View, reschedule or cancel your appointments.' },
      { to: '/patient/care-plan', label: 'Care plan', icon: 'clipboard', phase: 6, description: 'Care plan and prescriptions your dentist has shared with you.' },
      { to: '/patient/profile', label: 'Profile', icon: 'user', phase: 6, description: 'Contact details and consent preferences.' },
    ],
  },
};
