import { useEffect, useState } from 'react';
import { publicApi } from './endpoints';

/**
 * The clinic's own calendar: dates come from the server's clinic time zone, not the browser's,
 * so "today" is the same for every role and device.
 */
let offsetMs = 0;
let timeZone: string | undefined;
let started: Promise<void> | null = null;
let devMailbox = false;
let demoMode = false;

/** True when the server says it runs with synthetic demo data (never assumed). */
export function isDemoMode() {
  return demoMode;
}

/** True only when the API runs with the development mailbox (local demo). */
export function hasDevMailbox() {
  return devMailbox;
}

export function initClinicClock(): Promise<void> {
  started ??= publicApi
    .clinic()
    .then((c) => {
      offsetMs = Date.parse(c.now) - Date.now();
      devMailbox = c.devMailbox === true;
      demoMode = c.demo === true;
      try {
        new Intl.DateTimeFormat('en-CA', { timeZone: c.timeZone }).format(new Date());
        timeZone = c.timeZone;
      } catch {
        timeZone = undefined; // non-IANA zone id: fall back to the device's zone
      }
    })
    .catch(() => {
      started = null; // keep the device clock; retry on next call
    });
  return started;
}

/** Current instant on the clinic clock. */
export function clinicNow(): Date {
  return new Date(Date.now() + offsetMs);
}

/** An instant shown in the clinic's time zone, whatever zone the device is set to: "Dec 20, 2026, 10:00 AM". */
export function formatInstant(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone });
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

/** React hook: the server's demo flag (false until the clinic info has loaded). */
export function useDemoMode() {
  const [demo, setDemo] = useState(demoMode);
  useEffect(() => {
    let active = true;
    void initClinicClock().then(() => active && setDemo(demoMode));
    return () => {
      active = false;
    };
  }, []);
  return demo;
}
