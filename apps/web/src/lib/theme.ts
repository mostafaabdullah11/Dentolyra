import { useSyncExternalStore } from 'react';

/** The colour theme a person chose; "auto" follows the device (the default). public/theme.js applies it before the first paint. */
export type ThemeChoice = 'light' | 'dark' | 'auto';

const KEY = 'clinic.theme';
const listeners = new Set<() => void>();
const darkMedia = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

export function themeChoice(): ThemeChoice {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

/** The theme on the screen now. */
export function shownTheme(choice: ThemeChoice = themeChoice()): 'light' | 'dark' {
  return choice === 'auto' ? (darkMedia()?.matches ? 'dark' : 'light') : choice;
}

export function applyTheme(choice: ThemeChoice = themeChoice()) {
  const theme = shownTheme(choice);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#141417' : '#ffffff');
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    if (choice === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    /* the choice lasts until the page closes */
  }
  // A short cross-fade of the colours only; nothing moves.
  const root = document.documentElement;
  root.classList.add('theme-switching');
  applyTheme(choice);
  window.setTimeout(() => root.classList.remove('theme-switching'), 260);
  listeners.forEach((l) => l());
}

let started = false;
/** Follows the device while the choice is "auto", and prints on white paper whatever the theme. */
export function startTheme() {
  applyTheme();
  if (started) return;
  started = true;
  darkMedia()?.addEventListener('change', () => {
    if (themeChoice() === 'auto') applyTheme('auto');
    listeners.forEach((l) => l());
  });
  window.addEventListener('beforeprint', () => (document.documentElement.dataset.theme = 'light'));
  window.addEventListener('afterprint', () => applyTheme());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The choice and the theme it shows now: "auto" changes its look when the device changes, without a new choice. */
export function useTheme(): { choice: ThemeChoice; shown: 'light' | 'dark' } {
  const [choice, shown] = useSyncExternalStore(subscribe, () => `${themeChoice()}|${shownTheme()}`, () => 'auto|light').split('|');
  return { choice: choice as ThemeChoice, shown: shown as 'light' | 'dark' };
}
