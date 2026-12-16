import type { Role } from '../../auth/roles';
import type { IconName } from '../ui/Icon';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  /** Exact match for index routes. */
  end?: boolean;
}

export interface WorkspaceNav {
  /** Short role label under the logo, e.g. "Doctor workspace". */
  label: string;
  items: NavItem[];
}

/**
 * Deliberately short navigation per role — fewer destinations, fewer clicks.
 * Doctor: the visit workspace (history → Diagnosis → odontogram → plan → prescription → review)
 * opens from Today's queue or a patient record, so it is not a separate menu item.
 */
export const NAVIGATION: Record<Role, WorkspaceNav> = {
  Doctor: {
    label: 'Doctor workspace',
    items: [
      { to: '/doctor', end: true, label: 'Today', icon: 'queue' },
      { to: '/doctor/patients', label: 'Patients', icon: 'users' },
      { to: '/doctor/schedule', label: 'Schedule', icon: 'calendar' },
      { to: '/doctor/follow-ups', label: 'Follow-ups', icon: 'bell' },
      { to: '/doctor/templates', label: 'Templates', icon: 'file' },
    ],
  },
  Reception: {
    label: 'Reception desk',
    items: [
      { to: '/reception', end: true, label: 'Today', icon: 'home' },
      { to: '/reception/calendar', label: 'Calendar', icon: 'calendar' },
      { to: '/reception/patients', label: 'Patients', icon: 'users' },
      { to: '/reception/check-in', label: 'Check-in', icon: 'check' },
      { to: '/reception/follow-ups', label: 'Follow-ups', icon: 'phone' },
    ],
  },
  Patient: {
    label: 'Patient portal',
    items: [
      { to: '/patient', end: true, label: 'Overview', icon: 'home' },
      { to: '/patient/appointments', label: 'Appointments', icon: 'calendar' },
      { to: '/patient/care-plan', label: 'Care plan', icon: 'clipboard' },
      { to: '/patient/images', label: 'My images', icon: 'image' },
      { to: '/patient/prescriptions', label: 'Prescriptions', icon: 'file' },
      { to: '/patient/profile', label: 'Profile', icon: 'user' },
    ],
  },
};

/** Best-matching nav item for a path (longest prefix). */
export function activeNavItem(role: Role, pathname: string): NavItem {
  const items = NAVIGATION[role].items;
  return (
    [...items]
      .sort((a, b) => b.to.length - a.to.length)
      .find((i) => pathname === i.to || pathname.startsWith(`${i.to}/`)) ?? items[0]!
  );
}
