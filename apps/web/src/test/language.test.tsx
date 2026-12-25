import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../../i18n/list.mjs';
import { serverTexts } from '../../i18n/server.mjs';
import notShown from '../../i18n/not-shown.json';
import { ar, sentences } from '../i18n/ar';
import { applyLanguage, language, setLanguage } from '../i18n/language';
import { known, loadDictionary, t } from '../i18n/text';

const holes = (s: string) => [...s.matchAll(/\{(\d+)(~?)\}/g)];

describe('Arabic dictionary', () => {
  it('has every text of the interface', () => {
    const missing = [...collect('src').keys].filter(([key]) => !(key in ar)).map(([key, at]) => `${at[0]}  ${key}`);
    expect(missing).toEqual([]);
  });

  it('has every message, form label and clinical term of the server, apart from the listed technical ones', () => {
    expect([...serverTexts().keys()].filter((k) => !(k in ar)).sort()).toEqual([...notShown].sort());
  });

  it('keeps every value of a sentence and uses no other', () => {
    const wrong = Object.entries(ar).filter(([en, text]) => {
      const need = holes(en).filter((m) => !m[2]).map((m) => m[1]);
      const have = holes(text).map((m) => m[1]);
      return need.some((n) => !have.includes(n)) || have.some((n) => !holes(en).some((m) => m[1] === n));
    });
    // "point{2}" is the English plural ending.
    expect(wrong.map(([en]) => en)).toEqual(['A {0} needs {1} point{2}.']);
  });
});

describe('Arabic interface', () => {
  let renderApp: (typeof import('./renderApp'))['renderApp'];
  let fakeSession: (typeof import('./renderApp'))['fakeSession'];
  let mockApi: (typeof import('./mockApi'))['mockApi'];

  beforeAll(async () => {
    setLanguage('ar');
    loadDictionary({ ar, sentences });
    applyLanguage();
    // Loaded only now, as the app does: many texts are constants of their module.
    ({ renderApp, fakeSession } = await import('./renderApp'));
    ({ mockApi } = await import('./mockApi'));
  });
  beforeEach(() => void mockApi());
  afterAll(() => {
    setLanguage('en');
    applyLanguage();
  });

  it('sets the page language and direction', () => {
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(document.documentElement).toHaveAttribute('lang', 'ar');
  });

  it('shows the website and the booking in Arabic, with the names as they are', async () => {
    renderApp('/');
    expect(screen.getAllByRole('link', { name: 'احجز موعدًا' })[0]).toHaveAttribute('href', '/book');
    expect(await screen.findByRole('heading', { name: 'Dr. Layla Ahmed' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'حشو' })).toBeInTheDocument();
  });

  it.each(['Doctor', 'Reception', 'Manager', 'Patient'] as const)('shows the %s workspace menu in Arabic', async (role) => {
    renderApp(`/${role.toLowerCase()}`, fakeSession(role));
    await waitFor(() => expect(document.querySelector('.ws__nav')).toBeTruthy());
    for (const link of document.querySelectorAll('.ws__nav-link span')) expect(link.textContent).not.toMatch(/[A-Za-z]{3}/);
    expect(screen.getByRole('button', { name: 'English' })).toBeInTheDocument();
  });

  it('translates stored values and messages of the server where they are shown, never names or notes', () => {
    expect(known('Bank transfer')).toBe('تحويل بنكي');
    expect(known('Penicillin, Latex')).toBe('بنسلين، لاتكس');
    expect(known('Allergies: Penicillin, Latex')).toBe('الحساسية: بنسلين، لاتكس');
    expect(known('At most 200 characters.')).toBe('200 حرف على الأكثر.');
    expect(known('Maya Hassan')).toBe('Maya Hassan');
    expect(known('Patient prefers mornings, not Mild')).toBe('Patient prefers mornings, not Mild');
    expect(t('A new text that nobody translated')).toBe('A new text that nobody translated');
  });

  it('shows a refusal of the server in Arabic', async () => {
    const { apiRequest } = await import('../lib/api');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ title: 'Already paid', detail: 'At most 40 characters.', errors: { name: ['Enter a name.'] } }), { status: 400 })));
    const err = await apiRequest('/api/x').catch((e: unknown) => e as import('../lib/api').ApiError);
    expect((err as Error).message).toBe('40 حرف على الأكثر.');
    expect((err as import('../lib/api').ApiError).field('name')).toBe('أدخل اسمًا.');
  });

  it('saves the choice of language and loads the page again', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    renderApp('/sign-in', null);
    const button = screen.getByRole('button', { name: 'English' });
    expect(button).toHaveAttribute('lang', 'en');
    await userEvent.click(button);
    expect(localStorage.getItem('clinic.language')).toBe('en');
    expect(reload).toHaveBeenCalled();
    expect(language()).toBe('ar'); // until the page is loaded again
    expect(within(document.body).queryByRole('button', { name: 'العربية' })).toBeNull();
  });
});
