export type Language = 'en' | 'ar';

const KEY = 'clinic.language';
let current: Language = saved();

/** Read when this file loads, before any other: texts in constants are looked up only once. */
function saved(): Language {
  try {
    return localStorage.getItem(KEY) === 'ar' ? 'ar' : 'en';
  } catch {
    return 'en'; // storage is switched off
  }
}

/** The language of the screens. Fixed while the page is loaded; `switchLanguage` saves the choice and loads the page again. */
export const language = (): Language => current;

/** The comma between two values that stand next to each other: a greeting and a name, a day and a time. */
export const comma = () => (language() === 'ar' ? '، ' : ', ');

/** Tells the browser about language and direction. */
export function applyLanguage() {
  document.documentElement.lang = current;
  document.documentElement.dir = current === 'ar' ? 'rtl' : 'ltr';
}

/** Test hook. */
export function setLanguage(l: Language) {
  current = l;
}

export function switchLanguage(l: Language) {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* the choice lasts until the page closes */
  }
  location.reload();
}

/** For dates and numbers: Western digits in both languages, so times, doses and amounts read the same everywhere. */
export const locale = () => (current === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US');

/**
 * Keeps a date, a time or a number in one piece inside an Arabic line. Digits after a Latin name would otherwise join
 * that name and be read on its other side: "Brufen · 27 ديسمبر" becomes "Brufen · 27" and "ديسمبر".
 */
export const isolate = (text: string) => (current === 'ar' && !/^[\u2066\u2067]/.test(text) ? `${/\p{Script=Arabic}/u.test(text) ? '\u2067' : '\u2066'}${text}\u2069` : text);

/** The same text without those invisible marks: to measure it, or to send it to the server. */
export const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, '');
