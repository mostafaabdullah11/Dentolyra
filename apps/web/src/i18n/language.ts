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

/** Tells the browser about language and direction. */
/** The comma of a sentence that is put together from a greeting and a name. */
export const comma = () => (language() === 'ar' ? '، ' : ', ');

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
