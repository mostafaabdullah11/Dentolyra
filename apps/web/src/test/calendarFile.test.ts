import { describe, expect, it } from 'vitest';
import { zonedInstant } from '../data/clinicClock';
import { calendarFile } from '../lib/calendarFile';

describe('calendar file for a patient appointment', () => {
  it('turns the clinic wall clock into the right instant, also across summer time', () => {
    expect(zonedInstant('2026-12-30', '10:30', 'Africa/Cairo').toISOString()).toBe('2026-12-30T08:30:00.000Z');
    expect(zonedInstant('2026-12-30', '10:30', 'Europe/London').toISOString()).toBe('2026-12-30T10:30:00.000Z');
    expect(zonedInstant('2026-07-01', '10:30', 'Europe/London').toISOString()).toBe('2026-07-01T09:30:00.000Z');
    expect(zonedInstant('2026-07-01', '10:30', 'America/New_York').toISOString()).toBe('2026-07-01T14:30:00.000Z');
  });

  it('writes a valid, private event: UTC times, escaped text, folded lines, a reminder, no treatment name', () => {
    const visit = { id: 'a1', reference: 'A-ZKCAMU', date: '2026-12-30', time: '10:30', durationMinutes: 45, doctorName: 'Dr. Layla Ahmed' };
    const file = calendarFile(visit, new Date('2026-12-30T08:30:00Z'), new Date('2026-12-23T12:00:00Z'));
    const lines = file.split('\r\n');
    expect(file.endsWith('\r\n')).toBe(true);
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('DTSTART:20261230T083000Z');
    expect(lines).toContain('DTEND:20261230T091500Z');
    expect(lines).toContain('DTSTAMP:20261223T120000Z');
    expect(lines).toContain('UID:a1@dental-clinic.invalid');
    expect(lines).toContain('SUMMARY:Dental Clinic appointment');
    expect(lines).toContain('TRIGGER:-PT2H');
    // RFC 5545: commas escaped, long lines folded at 75 bytes with a leading space.
    const description = file.slice(file.indexOf('DESCRIPTION:'), file.indexOf('\r\nBEGIN:VALARM')).replace(/\r\n /g, '');
    expect(description).toBe('DESCRIPTION:With Dr. Layla Ahmed. Reference A-ZKCAMU. To change or cancel it\\, use the patient portal before the visit starts.');
    for (const line of lines) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(file).not.toMatch(/Filling|consultation|cleaning/i);
  });
});
