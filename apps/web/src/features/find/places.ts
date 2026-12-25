import type { Role } from '../../auth/roles';
import { visibleItems, type NavItem } from '../../components/layout/navigation';
import type { IconName } from '../../components/ui/Icon';
import { PERMISSION as P } from '../../data/business';

/** Sections inside the business pages, so that "payroll" or "lab" is found directly. */
export function subPages(base: string, granted: readonly string[] | undefined): NavItem[] {
  const all: NavItem[] = [
    { to: `${base}/billing?tab=open`, label: 'Billing: unpaid invoices', icon: 'wallet', need: [P.billingView] },
    { to: `${base}/billing?tab=all`, label: 'Billing: all invoices', icon: 'wallet', need: [P.billingView] },
    { to: `${base}/billing?tab=plans`, label: 'Billing: installments', icon: 'wallet', need: [P.billingView] },
    { to: `${base}/billing?tab=day`, label: "Billing: day's money", icon: 'wallet', need: [P.billingView] },
    { to: `${base}/supplies?tab=stock`, label: 'Supplies: stock', icon: 'cube', need: [P.stockUse, P.stockManage] },
    { to: `${base}/supplies?tab=lab`, label: 'Supplies: lab work', icon: 'cube', need: [P.labManage] },
    { to: `${base}/supplies?tab=sterilization`, label: 'Supplies: sterilisation', icon: 'cube', need: [P.equipmentLog, P.equipmentManage] },
    { to: `${base}/supplies?tab=equipment`, label: 'Supplies: equipment', icon: 'cube', need: [P.equipmentLog, P.equipmentManage] },
    { to: `${base}/team-pay?tab=hours`, label: 'Team: hours and leave', icon: 'clock', need: [P.attendanceManage] },
    { to: `${base}/team-pay?tab=payroll`, label: 'Team: payroll', icon: 'clock', need: [P.payrollManage] },
    { to: `${base}/settings?tab=prices`, label: 'Settings: price list', icon: 'grid', need: [P.pricesManage] },
    { to: `${base}/settings?tab=insurers`, label: 'Settings: insurers', icon: 'grid', need: [P.insuranceManage] },
    { to: `${base}/settings?tab=people`, label: 'Settings: people and permissions', icon: 'grid', need: [P.settingsManage] },
    { to: `${base}/settings?tab=chairs`, label: 'Settings: chairs', icon: 'grid', need: [P.settingsManage] },
    { to: `${base}/settings?tab=branches`, label: 'Settings: branches', icon: 'grid', need: [P.settingsManage] },
  ];
  return visibleItems(all, granted);
}

export function quickActions(role: Role): { label: string; to: string; icon: IconName }[] {
  if (role === 'Reception')
    return [
      { label: 'Register a patient', to: '/reception/patients?open=register', icon: 'plus' },
      { label: 'Book a visit', to: '/reception/calendar?open=book', icon: 'plus' },
      { label: 'Walk-in booking', to: '/reception/check-in?open=walk-in', icon: 'plus' },
    ];
  return [];
}

/** Case, Arabic vowel marks and the forms of alef, ya and ta marbuta do not matter when looking for a page. */
export const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');

/** Every typed word is somewhere in the label. */
export const matches = (label: string, typed: string) => {
  const l = plain(label);
  return plain(typed)
    .split(/\s+/)
    .every((w) => l.includes(w));
};
