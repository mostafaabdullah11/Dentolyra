import { createElement, Fragment, type ReactNode } from 'react';
import { language, locale } from './language';

/**
 * Words of the interface. The build (`i18n/extract.mjs`) turns every text written in the source into a call of `t` or
 * `tr` with the English text as the key; `known` translates fixed values and messages that the server sends in English.
 * The dictionary is loaded before the app starts, only when it is needed (`main.tsx`). A text without an Arabic
 * translation shows in English rather than not at all, and a test reports it.
 */
const HOLES = /\{(\d+)~?\}/g;
let words: Record<string, string | undefined> = {};
let patterns: { key: string; start: string; fixed: string; regex: RegExp; loose: boolean }[] = [];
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
      return { key, start: pieces[0]!, fixed: pieces.reduce((a, b) => (b.length > a.length ? b : a)), regex: new RegExp(`^${source}$`, 's'), loose: !pieces[0] && pieces.join('').replace(/[^\p{L}]/gu, '').length < 6 };
    })
    .filter((p) => /\p{L}{2,}/u.test(p.fixed))
    .sort((a, b) => b.key.length - a.key.length);
}

const lookup = (key: string) => (language() === 'ar' ? (words[key] ?? key) : key);
const fill = (text: string, value: (i: string) => string) => text.replace(HOLES, (_, i: string) => value(i));

export function t(key: string, ...values: unknown[]): string {
  const text = lookup(key);
  return values.length ? fill(text, (i) => String(values[Number(i)] ?? '')) : text;
}

/** The same for text that contains elements: "Signed by {0}" with a link or bold name inside. */
export function tr(key: string, ...values: ReactNode[]): ReactNode {
  const text = lookup(key);
  const parts: ReactNode[] = [];
  let from = 0;
  for (const m of text.matchAll(HOLES)) {
    if (m.index > from) parts.push(text.slice(from, m.index));
    parts.push(values[Number(m[1])]);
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
  const text = words[value] ?? sentence(value) ?? piece(value);
  if (seen.size > 5000) seen.clear();
  seen.set(value, text);
  return text as T;
}

/** Only a single fixed word or phrase, for values that may also be someone's own text. */
export function word<T>(value: T): T {
  return language() === 'ar' && typeof value === 'string' && Object.hasOwn(words, value) ? (words[value] as T) : value;
}

function sentence(value: string): string | undefined {
  for (const p of patterns) {
    if (!value.startsWith(p.start) || !value.includes(p.fixed)) continue;
    const m = p.regex.exec(value);
    if (!m) continue;
    const holes: Record<string, string> = {};
    for (const [name, text] of Object.entries(m.groups ?? {})) holes[name.slice(1).split('_')[0]!] ??= text ?? '';
    // "{0} with {1}" fits almost any text: only when it begins with a fixed value ("Filling with Dr. …").
    if (p.loose && !(Object.hasOwn(words, holes[0] ?? '') && (/^Dr\.? /.test(holes[1] ?? '') || Object.hasOwn(words, holes[1] ?? '')))) continue;
    return fill(words[p.key]!, (i) => piece(holes[i] ?? ''));
  }
  return undefined;
}

/** Joins that keep their meaning in Arabic punctuation. */
const JOINS: Record<string, string> = { ', ': '، ', '; ': '؛ ', ' → ': ' ← ' };
const SERVER_DATE = /^(?:([A-Z][a-z]{2}) (\d{1,2}), (\d{4})|(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}))$/;

/** One fact that the server put together from fixed words: "Filling (MO, Composite), planned", "5 May 2026". */
function piece(value: string): string {
  const whole = words[value] ?? date(value) ?? facts(value);
  if (whole !== undefined) return whole;
  // Several facts in one line, some of them somebody's own words: each is translated on its own.
  return value.includes(' · ') ? value.split(' · ').map((p) => words[p] ?? date(p) ?? sentence(p) ?? facts(p) ?? p).join(' · ') : value;
}

function date(value: string): string | undefined {
  const m = SERVER_DATE.exec(value);
  if (!m) return undefined;
  const at = new Date(`${m[2] ?? m[4]} ${m[1] ?? m[5]} ${m[3] ?? m[6]} 12:00`);
  return Number.isNaN(at.getTime()) ? undefined : at.toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Translates only when every part is a fixed word, a number or a short code such as "MO"; otherwise it may be someone's own text. */
function facts(value: string): string | undefined {
  let some = false;
  const parts = value.split(/( · |; |, |: | \(|\)| → )/).map((p, i) => {
    if (i % 2) return JOINS[p] ?? p;
    // Already in Arabic, a number, or a short code.
    if (!/[A-Za-z]{2}/.test(p) || /^[A-Z]{1,4}$/.test(p)) return p;
    const numbers = p.match(/\d+(?:\.\d+)?/g) ?? [];
    let n = 0;
    const text = words[p] ?? date(p) ?? words[p.replace(/\d+(?:\.\d+)?/g, '#')]?.replace(/#/g, () => numbers[n++] ?? '');
    if (text !== undefined) some = true;
    return text;
  });
  return some && parts.every((p) => p !== undefined) ? parts.join('') : undefined;
}
