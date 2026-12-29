import type { Role } from '../../auth/roles';
import { PERMISSION as P } from '../../data/business';
import type { IconName } from '../ui/Icon';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  /** Exact match for index routes. */
  end?: boolean;
  /** Shown only with at least one of these business permissions (navigation only; the API checks again). */
  need?: string[];
  /** Menu section: the daily work, the business pages, or the clinical lead's administration. */
  group?: 'practice' | 'admin';
}

export interface WorkspaceNav {
  /** Short role label under the logo, e.g. "Doctor workspace". */
  label: string;
  items: NavItem[];
}

/** Business pages (Phase 8). Every staff workspace has them; each person sees the ones their permissions allow. */
export function businessItems(base: string): NavItem[] {
  return [
    { to: `${base}/billing`, label: 'Billing', icon: 'wallet', need: [P.billingView], group: 'practice' },
    { to: `${base}/insurance`, label: 'Insurance claims', icon: 'shield', need: [P.insuranceClaims, P.insuranceManage], group: 'practice' },
    { to: `${base}/expenses`, label: 'Expenses', icon: 'receipt', need: [P.expensesManage], group: 'practice' },
    { to: `${base}/team-pay`, label: 'Team & pay', icon: 'clock', need: [P.attendanceManage, P.payrollManage], group: 'practice' },
    { to: `${base}/supplies`, label: 'Lab & supplies', icon: 'cube', need: [P.stockUse, P.stockManage, P.labManage, P.equipmentLog, P.equipmentManage], group: 'practice' },
    { to: `${base}/reports`, label: 'Reports', icon: 'chart', need: [P.reportsView], group: 'practice' },
    { to: `${base}/settings`, label: 'Settings', icon: 'grid', need: [P.settingsManage, P.pricesManage, P.insuranceManage], group: 'practice' },
  ];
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
      { to: '/doctor/messages', label: 'Messages', icon: 'mail' },
      { to: '/doctor/medicines', label: 'Medicines', icon: 'pill' },
      { to: '/doctor/templates', label: 'Templates', icon: 'file' },
      ...businessItems('/doctor'),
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
      { to: '/reception/messages', label: 'Messages', icon: 'mail' },
      ...businessItems('/reception'),
    ],
  },
  Manager: {
    label: 'Practice management',
    items: [{ to: '/manager', end: true, label: 'Overview', icon: 'home' }, ...businessItems('/manager')],
  },
  Patient: {
    label: 'Patient portal',
    items: [
      { to: '/patient', end: true, label: 'Overview', icon: 'home' },
      { to: '/patient/appointments', label: 'Appointments', icon: 'calendar' },
      { to: '/patient/messages', label: 'Messages', icon: 'mail' },
      { to: '/patient/forms', label: 'Forms', icon: 'form' },
      { to: '/patient/care-plan', label: 'Care plan', icon: 'clipboard' },
      { to: '/patient/images', label: 'My images', icon: 'image' },
      { to: '/patient/prescriptions', label: 'Prescriptions', icon: 'file' },
      { to: '/patient/bills', label: 'Bills', icon: 'receipt' },
      { to: '/patient/profile', label: 'Profile', icon: 'user' },
    ],
  },
};

/** The items this person may open: items without `need`, and those with at least one granted permission. */
export function visibleItems(items: NavItem[], permissions: readonly string[] | undefined): NavItem[] {
  return items.filter((i) => !i.need || i.need.some((p) => permissions?.includes(p)));
}

/** Best-matching nav item for a path (longest prefix). */
export function activeNavItem(role: Role, pathname: string, items: NavItem[] = NAVIGATION[role].items): NavItem {
  return (
    [...items]
      .sort((a, b) => b.to.length - a.to.length)
      .find((i) => pathname === i.to || pathname.startsWith(`${i.to}/`)) ?? items[0]!
  );
}
