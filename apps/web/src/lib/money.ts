/**
 * Money in the browser is counted in whole piastres (integers), never in floating point. Amounts arrive from the API as
 * JSON numbers with at most two decimals and are shown with two decimals in one currency.
 */
export const CURRENCY = 'EGP';
export const MAX_AMOUNT_CENTS = 999_999_999;

export const toCents = (amount: number) => Math.round(amount * 100);
export const fromCents = (cents: number) => cents / 100;

const format = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "EGP 1,234.50", with a space that never ends a line, so an amount is not torn apart in a narrow column. */
export function formatMoney(amount: number | null | undefined, currency = CURRENCY) {
  return `${currency}\u00a0${format.format(fromCents(toCents(amount ?? 0)))}`;
}

/** "1234.5" → 123450. Null when it is not a valid amount (letters, more than two decimals, too large). */
export function parseMoney(text: string): number | null {
  const t = text.trim().replace(/,/g, '');
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return cents <= MAX_AMOUNT_CENTS ? cents : null;
}

/** Message for an amount field, or undefined when it is fine. */
export function amountProblem(text: string, { allowZero = false, maxCents }: { allowZero?: boolean; maxCents?: number } = {}) {
  const cents = parseMoney(text);
  if (cents === null) return 'Enter an amount like 250 or 250.50.';
  if (!allowZero && cents === 0) return 'Enter an amount above zero.';
  if (maxCents !== undefined && cents > maxCents) return `At most ${formatMoney(fromCents(maxCents))}.`;
  return undefined;
}

/** Equal parts that add up exactly: 100.00 in 3 → 33.34, 33.33, 33.33 (same rule as the server). */
export function splitCents(cents: number, parts: number): number[] {
  const each = Math.floor(cents / parts);
  const extra = cents - each * parts;
  return Array.from({ length: parts }, (_, i) => each + (i < extra ? 1 : 0));
}

/** A new id per action, so a double click or a retry is recorded once by the server. */
export const newRequestId = () => crypto.randomUUID();
