import type { Appointment } from '../../data/model';
import { t } from '../../i18n/text';

/** Late enough to mention it. */
const LATE_FROM = 5;
/** Beyond this, a forgotten visit of an earlier day: waiting and late times say nothing any more. */
const STALE_FROM = 12 * 60;
/** Late enough to offer "No-show" directly in the list. */
export const NO_SHOW_FROM = 15;

const minutesBetween = (from: string | number, to: string | number) => Math.floor((new Date(to).getTime() - new Date(from).getTime()) / 60_000);

/** Minutes a patient is late: against now while expected, or against the moment they checked in. 0 = not (noticeably) late. */
export function minutesLate(a: Appointment, now: Date): number {
  const at = a.status === 'Confirmed' ? now.getTime() : a.checkedInAt;
  if (at === null) return 0;
  const late = minutesBetween(a.startsAt, at);
  return late >= LATE_FROM && late < STALE_FROM ? late : 0;
}

/** The moment a waiting patient was both due and here: arriving early does not jump the queue, arriving late does not hold it up. */
const turn = (a: Appointment) => Math.max(new Date(a.startsAt).getTime(), a.checkedInAt ? new Date(a.checkedInAt).getTime() : 0);

/** The waiting room in the order patients should be seen: moved-to-front first, then by turn. */
export function waitingInOrder(list: Appointment[]): Appointment[] {
  return list.filter((a) => a.status === 'CheckedIn').sort((a, b) => Number(b.urgent) - Number(a.urgent) || turn(a) - turn(b));
}

/** Place in the doctor's line, 1 = next. Undefined when not waiting. */
export function placeInLine(a: Appointment, all: Appointment[]): number | undefined {
  const i = waitingInOrder(all.filter((x) => x.doctorId === a.doctorId)).findIndex((x) => x.id === a.id);
  return i < 0 ? undefined : i + 1;
}

const duration = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

/** One short line that says what Reception or the doctor should know now. Empty when there is nothing to say. */
export function waitLine(a: Appointment, all: Appointment[], now: Date): string {
  if (minutesBetween(a.startsAt, now.getTime()) >= STALE_FROM) return '';
  const late = minutesLate(a, now);
  switch (a.status) {
    case 'Confirmed':
      return [a.arrivalReportedAt && 'Says they are here', late && `${duration(late)} late`].filter(Boolean).join(' · ');
    case 'CheckedIn': {
      const waited = a.checkedInAt ? Math.max(0, minutesBetween(a.checkedInAt, now.getTime())) : 0;
      return [a.urgent ? 'First in line' : placeInLine(a, all) === 1 ? t('Next') : `${placeInLine(a, all)} in line`, waited < 1 ? 'waiting under 1 min' : `waiting ${duration(waited)}`, late && `came ${duration(late)} late`].filter(Boolean).join(' · ');
    }
    case 'WithDoctor': {
      if (!a.withDoctorAt) return '';
      const spent = Math.max(0, minutesBetween(a.withDoctorAt, now.getTime()));
      if (!a.visitStatus) return spent < 1 ? t('Just sent to doctor') : t('Sent to doctor {0} ago', duration(spent));
      return spent < 1 ? 'Just started' : `For ${duration(spent)}`;
    }
    default:
      return '';
  }
}

const ORDER: Record<Appointment['status'], number> = { CheckedIn: 1, WithDoctor: 2, Confirmed: 3, NoShow: 4, Completed: 5, Cancelled: 6 };

/** The check-in desk list: people standing at the desk first, then the waiting room in order, with the doctor, expected, and missed. */
export function deskOrder(list: Appointment[]): Appointment[] {
  const waiting = waitingInOrder(list);
  const rank = (a: Appointment) => (a.status === 'Confirmed' && a.arrivalReportedAt ? 0 : ORDER[a.status]);
  return list
    .filter((a) => a.status !== 'Completed' && a.status !== 'Cancelled')
    .sort((a, b) => rank(a) - rank(b) || (a.status === 'CheckedIn' && b.status === 'CheckedIn' ? waiting.indexOf(a) - waiting.indexOf(b) : a.startsAt.localeCompare(b.startsAt)));
}
