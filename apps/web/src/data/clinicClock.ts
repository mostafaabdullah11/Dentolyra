import { useEffect, useState } from 'react';
import { publicApi } from './endpoints';
import { isolate, locale } from '../i18n/language';

const DAY = { day: 'numeric', month: 'short', year: 'numeric' } as const;
const TIME = { hour: 'numeric', minute: '2-digit' } as const;

/**
 * The clinic's own calendar: dates come from the server's clinic time zone, not the browser's,
 * so "today" is the same for every role and device.
 */
let offsetMs = 0;
let timeZone: string | undefined;
let started: Promise<void> | null = null;
let emailEnabled: boolean | undefined;
let previewInbox = false;
let demoMode = false;
let needsSetup = false;
let contacts: ClinicContact[] = [];

/** Where one branch is and its number; the name only when the clinic has several branches. */
export interface ClinicContact {
  name: string | null;
  address: string | null;
  phone: string | null;
}

/** True when the server says that the invented demo clinic is in its database (never assumed). */
export function isDemoMode() {
  return demoMode;
}

export function initClinicClock(): Promise<void> {
  started ??= refreshClinicInfo().then(
    () => undefined,
    () => {
      started = null; // keep the device clock; retry on next call
    },
  );
  return started;
}

/** Asks again after something changed that the answer tells about: the clinic's email, its first account, or its address. */
export async function refreshClinicInfo() {
  const c = await publicApi.clinic();
  offsetMs = Date.parse(c.now) - Date.now();
  emailEnabled = c.emailEnabled;
  demoMode = c.demo === true;
  previewInbox = demoMode && c.previewInbox === true && emailEnabled === true;
  needsSetup = c.setup === true;
  contacts = c.contacts ?? [];
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: c.timeZone }).format(new Date());
    timeZone = c.timeZone;
  } catch {
    timeZone = undefined; // non-IANA zone id: fall back to the device's zone
  }
  return c;
}

/** Current instant on the clinic clock. */
export function clinicNow(): Date {
  return new Date(Date.now() + offsetMs);
}

/** An instant shown in the clinic's time zone, whatever zone the device is set to: "Dec 20, 2026, 10:00 AM". */
export function formatInstant(iso: string): string {
  return isolate(new Date(iso).toLocaleString(locale(), { ...DAY, ...TIME, timeZone }));
}

/** Only the time of an instant, in the clinic's time zone: "10:00 AM". */
export function formatInstantTime(iso: string): string {
  return isolate(new Date(iso).toLocaleTimeString(locale(), { ...TIME, timeZone }));
}

/** Only the day of an instant, in the clinic's time zone: "Dec 20, 2026". */
export function formatInstantDay(iso: string): string {
  return isolate(new Date(iso).toLocaleDateString(locale(), { ...DAY, timeZone }));
}

/** Today's date (yyyy-MM-dd) in the clinic's time zone. */
export function clinicToday(): string {
  const now = clinicNow();
  if (!timeZone) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** The instant of a wall-clock date and time (yyyy-MM-dd, HH:mm) in a time zone; the device's own zone when none is given. */
export function zonedInstant(date: string, time: string, zone: string | undefined): Date {
  if (!zone) return new Date(`${date}T${time}:00`);
  const wall = Date.parse(`${date}T${time}:00Z`); // the same digits read as UTC
  const offset = (at: number) => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at);
    const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - at;
  };
  // Two passes: the second settles the days the clocks change.
  const first = wall - offset(wall);
  return new Date(wall - offset(first));
}

/** The instant a clinic-local date and time starts, whatever zone the device is set to. */
export function clinicInstant(date: string, time: string): Date {
  return zonedInstant(date, time, timeZone);
}

/** Has a clinic-local date/time already started? */
export function clinicTimePassed(date: string, time: string): boolean {
  if (!timeZone) return new Date(`${date}T${time}:00`).getTime() < clinicNow().getTime();
  // Compare as clinic-local strings (lexicographic on ISO parts).
  const now = clinicNow();
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '00';
  const localNow = `${get('year')}-${get('month')}-${get('day')}T${get('hour') === '24' ? '00' : get('hour')}:${get('minute')}`;
  return `${date}T${time}` < localNow;
}

/** A value of the clinic info: what is known now, and what the server says once it has answered. */
function useClinicInfo<T>(read: () => T): T {
  const [value, setValue] = useState(read);
  useEffect(() => {
    let active = true;
    void initClinicClock().then(() => active && setValue(read));
    return () => {
      active = false;
    };
    // `read` only looks at a variable of this module.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return value;
}

/** React hook: the server's demo flag (false until the clinic info has loaded). */
export const useDemoMode = () => useClinicInfo(() => demoMode);

/** React hook: whether the server can send email (one-time codes, appointment emails); undefined until the clinic info has loaded. */
export const useEmailEnabled = () => useClinicInfo(() => emailEnabled);

/** Only the opt-in local preview saves the sign-in message on this computer. */
export const usePreviewInbox = () => useClinicInfo(() => previewInbox);

/** React hook: the address and phone of the clinic's branches (empty until the clinic info has loaded, or while none is recorded). */
export const useClinicContacts = () => useClinicInfo(() => contacts);

/** React hook: an empty clinic on its own computer, whose first account has to be created (false until the clinic info has loaded). */
export const useNeedsSetup = () => useClinicInfo(() => needsSetup);
