/**
 * Directions put together from choices instead of typed. The text is English like the rest of the record (the choices are
 * shown in the language of the page), and the doctor can still change every word of it.
 */
export interface Directions {
  strength: string;
  amount: string;
  times: string;
  when: string[];
  days: string;
}

export const NO_DIRECTIONS: Directions = { strength: '', amount: '', times: '', when: [], days: '' };
export const AMOUNTS = ['1 tablet', '2 tablets', '1 capsule', '5 ml', 'Rinse with 15 ml'] as const;
export const TIMES = ['once a day', 'twice a day', 'every 8 hours', 'every 6 hours'] as const;
export const WHEN = ['before food', 'after food', 'before sleep', 'if needed'] as const;
export const DAYS = ['3 days', '5 days', '7 days', '10 days', '14 days'] as const;

export function writeDirections({ strength, amount, times, when, days }: Directions) {
  const dose = [amount, times, ...WHEN.filter((w) => when.includes(w))].filter(Boolean).join(' ');
  const line = [strength.trim(), dose, days && ['for', days].join(' ')].filter(Boolean).join(', ');
  return line ? `${line[0]!.toUpperCase()}${line.slice(1)}.` : '';
}

/** A medicine is taken before or after food, never both: the last choice counts. */
export function chooseWhen(before: string[], next: string[]) {
  const added = next.find((w) => !before.includes(w));
  const other = added === 'before food' ? 'after food' : added === 'after food' ? 'before food' : null;
  return next.filter((w) => w !== other);
}
