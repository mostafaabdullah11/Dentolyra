import { useEffect, useState } from 'react';
import type { Role } from '../../auth/roles';
import { messageApi, portalMessageApi } from '../../data/care';
import { portalApi } from '../../data/endpoints';
import { useInterval } from '../../lib/useInterval';

const EVENT = 'clinic:waiting';

/** Tells the menu that something was read, answered or sent, so its numbers are fetched again. */
export const announceWaiting = () => window.dispatchEvent(new Event(EVENT));

/** Numbers for the menu, by path: open questions (staff), unread answers and forms to fill in (patient). */
export function useWaiting(role: Role): Record<string, number> {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [tick, setTick] = useState(0);
  useInterval(() => setTick((t) => t + 1), 60_000);
  useEffect(() => {
    const again = () => setTick((t) => t + 1);
    window.addEventListener(EVENT, again);
    return () => window.removeEventListener(EVENT, again);
  }, []);
  useEffect(() => {
    if (role === 'Manager') return;
    let active = true;
    async function load(): Promise<Record<string, number>> {
      if (role !== 'Patient') return { [`/${role.toLowerCase()}/messages`]: (await messageApi.count()).waiting };
      const { links } = await portalApi.me();
      const all = await Promise.all(links.map((l) => portalMessageApi.waiting(l.patientId)));
      return { '/patient/messages': all.reduce((n, w) => n + w.messages, 0), '/patient/forms': all.reduce((n, w) => n + w.forms, 0) };
    }
    // A missing number is not worth an error message: the pages themselves report problems.
    load().then(
      (c) => active && setCounts(c),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [role, tick]);
  return counts;
}
