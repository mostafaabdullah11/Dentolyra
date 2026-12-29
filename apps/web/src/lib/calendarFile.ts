import { clinicInstant } from '../data/clinicClock';
import { plain } from '../i18n/language';
import { t } from '../i18n/text';

/** What a calendar entry needs from an appointment. */
export interface CalendarVisit {
  id: string;
  reference: string;
  date: string;
  time: string;
  durationMinutes: number;
  doctorName: string;
}

/** RFC 5545 text: backslash, semicolon, comma and line breaks escaped. */
const escape = (s: string) => plain(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** UTC in the basic format: 20261223T080000Z. */
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Lines longer than 75 bytes go on with a space at the start of the next line, never inside a character. */
function fold(line: string): string {
  const out: string[] = [];
  let part = '';
  let bytes = 0;
  for (const ch of line) {
    const size = new TextEncoder().encode(ch).length;
    if (bytes + size > (out.length ? 74 : 75)) {
      out.push(part);
      part = '';
      bytes = 0;
    }
    part += ch;
    bytes += size;
  }
  out.push(part);
  return out.join('\r\n ');
}

/**
 * A calendar file (.ics) for one appointment, made on the device: nothing is sent anywhere. The title says only
 * "Dental Clinic appointment", because calendars are often shared; the treatment is left out on purpose.
 */
export function calendarFile(v: CalendarVisit, start: Date = clinicInstant(v.date, v.time), now: Date = new Date()): string {
  const end = new Date(start.getTime() + v.durationMinutes * 60_000);
  const title = t('Dental Clinic appointment');
  const about = t('With {0}. Reference {1}. To change or cancel it, use the patient portal before the visit starts.', v.doctorName, v.reference);
  /* i18n: as is */
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Dental Clinic//Patient portal//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${v.id}@dental-clinic.invalid`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${escape(title)}`,
    `DESCRIPTION:${escape(about)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT2H',
    `DESCRIPTION:${escape(title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** Saves the file; the device opens it with its own calendar app. */
export function saveCalendarFile(v: CalendarVisit) {
  const url = URL.createObjectURL(new Blob([calendarFile(v)], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `dental-clinic-${v.reference}.ics`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
