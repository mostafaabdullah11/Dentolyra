import { clinicNow, clinicToday } from './clinicClock';
import type { ClockTime, IsoDate } from './model';
import { isolate, language, locale } from '../i18n/language';

const pad = (n: number) => String(n).padStart(2, '0');

export function toIsoDate(d: Date): IsoDate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Today in the clinic's time zone (server-synchronised). */
export function todayIso(): IsoDate {
  return clinicToday();
}

/** Noon avoids DST edge cases when shifting calendar days. */
function atNoon(date: IsoDate) {
  return new Date(`${date}T12:00:00`);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = atNoon(date);
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

export function formatLongDate(date: IsoDate) {
  return isolate(atNoon(date).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
}

export function formatDate(date: IsoDate) {
  return isolate(atNoon(date).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }));
}

export function formatMonthShort(date: IsoDate) {
  return atNoon(date).toLocaleDateString(locale(), { month: 'short' });
}

export function dayOfMonth(date: IsoDate) {
  return atNoon(date).getDate();
}

/** "14:30" → "2:30 PM" */
export function formatTime(time: ClockTime) {
  const [h, m] = time.split(':').map(Number);
  const suffix = language() === 'ar' ? (h >= 12 ? 'م' : 'ص') : h >= 12 ? 'PM' : 'AM';
  return isolate(`${((h + 11) % 12) + 1}:${pad(m)} ${suffix}`);
}

export function ageFrom(dateOfBirth: IsoDate | undefined, today = todayIso()) {
  if (!dateOfBirth) return undefined;
  const [y, m, d] = dateOfBirth.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

/** The seven days from Sunday that contain this date. */
export function weekOf(date: IsoDate): IsoDate[] {
  const sunday = addDays(date, -atNoon(date).getDay());
  return Array.from({ length: 7 }, (_, i) => addDays(sunday, i));
}

/** "Mon 21 Dec" */
export function formatDay(date: IsoDate) {
  const d = atNoon(date);
  return isolate(`${d.toLocaleDateString(locale(), { weekday: 'short' })} ${d.getDate()} ${d.toLocaleDateString(locale(), { month: 'short' })}`);
}

/** V1 default: 30-minute slots in configured working hours (09:00–17:00). */
export function dailySlots(start = 9, end = 17): ClockTime[] {
  const slots: ClockTime[] = [];
  for (let h = start; h < end; h++) {
    slots.push(`${pad(h)}:00`, `${pad(h)}:30`);
  }
  return slots;
}

export function greeting(now = clinicNow()) {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
