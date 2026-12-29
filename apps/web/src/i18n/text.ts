import { createElement, Fragment, type ReactNode } from 'react';
import { comma, isolate, language, locale } from './language';

/**
 * Words of the interface. The build (`i18n/extract.mjs`) turns every text written in the source into a call of `t` or
 * `tr` with the English text as the key; `known` translates fixed values and messages that the server sends in English.
 * The dictionary is loaded before the app starts, only when it is needed (`main.tsx`). A text without an Arabic
 * translation shows in English rather than not at all, and a test reports it.
 */
const HOLES = /\{(\d+)~?\}/g;
let words: Record<string, string | undefined> = {};
type Pattern = { key: string; start: string; fixed: string; regex: RegExp; loose: boolean; short: boolean };
let patterns: Pattern[] = [];
let seen = new Map<string, string>();

export function loadDictionary(dictionary: { ar: Record<string, string>; sentences: string[] }) {
  words = dictionary.ar;
  seen = new Map();
  patterns = dictionary.sentences
    .map((key) => {
      const pieces = key.split(HOLES).filter((_, i) => i % 2 === 0);
      const numbers = [...key.matchAll(HOLES)].map((m) => m[1]);
      // {0} twice in one sentence is rare; every hole is read and the first reading counts.
      const source = pieces.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).reduce((all, p, i) => `${all}(?<v${numbers[i - 1]}_${i}>.*?)${p}`);
      const few = pieces.join('').replace(/[^\p{L}]/gu, '').length < 6;
      return { key, start: pieces[0]!, fixed: pieces.reduce((a, b) => (b.length > a.length ? b : a)), regex: new RegExp(`^${source}$`, 's'), loose: few && !pieces[0], short: few && !!pieces[0] && !key.includes(':') && key !== 'Takes {0}' };
    })
    .filter((p) => /\p{L}{2,}/u.test(p.fixed))
    .sort((a, b) => b.key.length - a.key.length);
}

const lookup = (key: string) => (language() === 'ar' ? (words[key] ?? key) : key);
const fill = (text: string, value: (i: string) => string) => text.replace(HOLES, (_, i: string) => value(i));
const ARABIC = /\p{Script=Arabic}/u;
/**
 * Digits in front ("30 minutes", "500 mg") and a full stop or bracket at the end of Latin words ("No complaint.") would
 * be drawn on the wrong side of an Arabic line. Such a value is kept in one piece, line by line.
 */
function inOnePiece(value: string) {
  if (/^\s|\s$/.test(value)) return value; // a part of a longer line: " · with colour"
  const loose = ARABIC.test(value) ? /^\P{L}*\p{N}/u.test(value) : /[\p{L}\p{N}]/u.test(value) && /^\P{L}|[^\p{L}\p{N}]$/u.test(value);
  return loose && language() === 'ar' ? value.split('\n').map((line) => line && isolate(line)).join('\n') : value;
}

export function t(key: string, ...values: unknown[]): string {
  const text = lookup(key);
  return values.length ? fill(text, (i) => inOnePiece(String(values[Number(i)] ?? ''))) : text;
}

/** The same for text that contains elements: "Signed by {0}" with a link or bold name inside. */
export function tr(key: string, ...values: ReactNode[]): ReactNode {
  const text = lookup(key);
  const parts: ReactNode[] = [];
  let from = 0;
  for (const m of text.matchAll(HOLES)) {
    if (m.index > from) parts.push(text.slice(from, m.index));
    const value = values[Number(m[1])];
    parts.push(typeof value === 'string' || typeof value === 'number' ? inOnePiece(String(value)) : value);
    from = m.index + m[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return createElement(Fragment, null, ...parts);
}

/**
 * A stored value ("Bank transfer"), a list of them ("Mild, Moderate") or a message of the server ("Paid in full on
 * 3 May") in the reader's language. Anything the dictionary does not know, such as a name or a note, stays as it is.
 */
export function known<T>(value: T): T {
  if (language() !== 'ar' || typeof value !== 'string' || !/[A-Za-z]{2}/.test(value)) return value;
  const before = seen.get(value);
  if (before !== undefined) return before as T;
  const found = words[value] ?? sentence(value) ?? pair(value) ?? piece(value);
  const text = found === value ? inOnePiece(value) : found;
  if (seen.size > 5000) seen.clear();
  seen.set(value, text);
  return text as T;
}

/** Names in a row, such as medicines or allergies: each in the reader's language when it is a fixed word, and none torn apart by its neighbours. */
export const listOf = (names: readonly string[]) => names.map((n) => isolate(known(n))).join(comma());

/** Only a single fixed word or phrase, for values that may also be someone's own text. */
export function word<T>(value: T): T {
  if (language() !== 'ar' || typeof value !== 'string') return value;
  return (Object.hasOwn(words, value) ? words[value] : inOnePiece(value)) as T;
}

/** Someone's own sentences, such as a note: never translated, only kept in one piece. */
export function own<T>(value: T): T {
  return typeof value === 'string' ? (inOnePiece(value) as T) : value;
}

function sentence(value: string, fits?: (p: Pattern) => boolean): string | undefined {
  for (const p of patterns) {
    if ((fits && !fits(p)) || !value.startsWith(p.start) || !value.includes(p.fixed)) continue;
    const m = p.regex.exec(value);
    if (!m) continue;
    const holes: Record<string, string> = {};
    for (const [name, text] of Object.entries(m.groups ?? {})) holes[name.slice(1).split('_')[0]!] ??= text ?? '';
    // "{0} with {1}" fits almost any text: only when it begins with a fixed value ("Filling with Dr. …").
    if (p.loose && !(Object.hasOwn(words, holes[0] ?? '') && (/^Dr\.? /.test(holes[1] ?? '') || Object.hasOwn(words, holes[1] ?? '')))) continue;
    // "From {0}" may be the start of somebody's note ("From the previous dentist"): only with a date, a number or a fixed value.
    if (p.short && !settled(holes[0] ?? '')) continue;
    return fill(words[p.key]!, (i) => {
      const hole = holes[i] ?? '';
      const text = words[capital(hole)] ?? piece(hole);
      // Somebody's own words stay; only the quotes around them become Arabic ones, also between two: “lovely”, “day”.
      return text === hole ? inOnePiece(hole.replaceAll('”, “', '»، «').replaceAll('“', '«').replaceAll('”', '»')) : text;
    });
  }
  return undefined;
}

/** Sentences such as "{0} with {1}" ask for a fixed value first: safe for a part of a longer line. */
const loose = (p: Pattern) => p.loose;
/** A whole sentence inside another one: "Conflict: the patient mentioned an allergy, but the record …. Confirm …". */
const complete = (p: Pattern) => p.key.endsWith('.');

const settled = (value: string) => !/[a-z]{2}/.test(value) || (words[capital(value)] ?? date(value) ?? facts(value)) !== undefined;

/** Inside a sentence the server writes a fixed word small: "3D scan added: lower jaw". */
const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** Two medicines and what they do together: "Ibuprofen + Warfarin 5 mg: serious bleeding". The names stay as they were written. */
function pair(value: string): string | undefined {
  const m = /^(.+? \+ .+?): (.+)$/.exec(value);
  const effect = m && (words[m[2]!] ?? words[capital(m[2]!)]);
  return effect ? `${m[1]}: ${effect}` : undefined;
}

/** Joins that keep their meaning in Arabic punctuation. */
const JOINS: Record<string, string> = { ', ': '، ', '; ': '؛ ', ' → ': ' ← ' };
const SERVER_DATE = /^(?:([A-Z][a-z]{2,8}) (\d{1,2}), (\d{4})|(\d{1,2}) ([A-Z][a-z]{2,8}) (\d{4}))(?:, (\d{1,2}:\d{2} [AP]M))?$/;
const SERVER_TIME = /^(\d{1,2}:\d{2}) ([AP])M$/;

/** Between two facts of one line: "Taken 5 May 2026 · with colour", "complaint: Pain; performed: Filling". */
const NEXT_FACT = /( · |; (?=\p{L}[\p{L} -]{2,30}: ))/u;

/** One fact that the server put together from fixed words: "Filling (MO, Composite), planned", "5 May 2026". */
function piece(value: string): string {
  const whole = words[value] ?? date(value) ?? facts(value) ?? sentence(value, loose) ?? either(value) ?? sentence(capital(value), complete);
  if (whole !== undefined) return whole;
  // Several facts in one line, some of them somebody's own words: each is translated on its own.
  const parts = value.split(NEXT_FACT);
  if (parts.length === 1) return withOwnWords(value) ?? value;
  return parts.map((p, i) => (i % 2 ? (JOINS[p] ?? p) : (words[p] ?? date(p) ?? sentence(p) ?? sentence(capital(p)) ?? facts(p) ?? withOwnWords(p) ?? inOnePiece(p)))).join('');
}

/** "medicines or referrals", "Existing and Planned": every part is a fixed word. What somebody typed stands in quotes and stays. */
const BETWEEN: Record<string, string> = { ' or ': ' أو ', ' and ': ' و' };
function either(value: string): string | undefined {
  const parts = value.split(/( or | and )/).map((p, i) => (i % 2 ? BETWEEN[p] : (words[p] ?? words[capital(p)] ?? (/^“[^”]+”$/.test(p) ? `«${p.slice(1, -1)}»` : undefined))));
  return parts.length > 1 && parts.every((p) => p !== undefined) ? parts.join('') : undefined;
}

/** "Caries (MO), existing (watch it)", "Periapical X-ray: root of 26": the fixed words in front, somebody's own words behind them. */
function withOwnWords(value: string): string | undefined {
  for (let at = value.length; at > 0; ) {
    at = Math.max(value.lastIndexOf(': ', at - 1), value.endsWith(')') ? value.lastIndexOf(' (', at - 1) : -1);
    const front = at > 0 ? (words[value.slice(0, at)] ?? facts(value.slice(0, at))) : undefined;
    if (front === undefined) continue;
    const rest = value.slice(at + 2);
    return value[at] === ':' ? `${front}: ${words[rest] ?? facts(rest) ?? inOnePiece(rest)}` : `${front} (${inOnePiece(rest.slice(0, -1))})`;
  }
  return undefined;
}

/** A day, a time of the clock, or both: "Jan 3, 2027", "10:30 AM", "Jan 3, 2027, 10:30 AM". */
function date(value: string): string | undefined {
  const clock = SERVER_TIME.exec(value);
  if (clock) return isolate(`${clock[1]} ${clock[2] === 'A' ? 'ص' : 'م'}`);
  const m = SERVER_DATE.exec(value);
  if (!m) return undefined;
  const at = new Date(`${m[2] ?? m[4]} ${m[1] ?? m[5]} ${m[3] ?? m[6]} 12:00`);
  if (Number.isNaN(at.getTime())) return undefined;
  const day = isolate(at.toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }));
  return m[7] ? `${day}، ${date(m[7])}` : day;
}

/** Translates only when every part is a fixed word, a number or a short code such as "MO"; otherwise it may be someone's own text. */
function facts(value: string): string | undefined {
  let some = false;
  const parts = value.split(/( · |; |, |: | \(|\)| → )/).map((p, i) => {
    if (i % 2) return JOINS[p] ?? p;
    // Already in Arabic, a number, a short code, or a word quoted from a conversation.
    if (!/[A-Za-z]{2}/.test(p) || /^[A-Z]{1,4}$/.test(p) || /^"[^"]+"$/.test(p)) return p;
    const numbers = p.match(/\d+(?:\.\d+)?/g) ?? [];
    const counted = p.replace(/\d+(?:\.\d+)?/g, '#');
    let n = 0;
    const text = words[p] ?? date(p) ?? (words[counted] ?? words[capital(counted)])?.replace(/#/g, () => numbers[n++] ?? '');
    if (text !== undefined) some = true;
    return text;
  });
  return some && parts.every((p) => p !== undefined) ? parts.join('') : undefined;
}
