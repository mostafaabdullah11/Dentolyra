import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../../i18n/list.mjs';
import { serverTexts } from '../../i18n/server.mjs';
import notShown from '../../i18n/not-shown.json';
import { ar, sentences } from '../i18n/ar';
import { applyLanguage, language, plain, setLanguage } from '../i18n/language';
import { known, loadDictionary, t } from '../i18n/text';

const holes = (s: string) => [...s.matchAll(/\{(\d+)(~?)\}/g)];

describe('Arabic dictionary', () => {
  it('has every text of the interface', () => {
    const missing = [...collect('src').keys].filter(([key]) => !(key in ar)).map(([key, at]) => `${at[0]}  ${key}`);
    expect(missing).toEqual([]);
  });

  it('has the single words of lists, headings and tables, apart from keys and codes', () => {
    const codes = ['Arrow', 'Backspace', 'Content-Length', 'Content-Type', 'Deflated', 'Delete', 'Escape', 'Tab', 'These answers', 'This only'];
    const short = collect('src').missed.filter((m) => /^[A-Z][a-z]+(?:[ -][A-Za-z]+){0,2}$/.test(m.value) && !(m.value in ar) && !codes.includes(m.value));
    expect(short.map((m) => `${m.file}:${m.line}  ${m.value}`)).toEqual([]);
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
  }, 60_000); // the whole client is loaded here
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
    expect(plain(known('Appointment booked for Jan 3, 2027, 10:30 AM'))).toBe('حُجز موعد في 3 يناير 2027، 10:30 ص');
    expect(plain(known('Dec 6, 2026, 2:00 PM · Filling with Dr. Layla Ahmed'))).toBe('6 ديسمبر 2026، 2:00 م · حشو مع Dr. Layla Ahmed');
    // Only the server's own words change in a line that ends with somebody's note.
    expect(plain(known('Taken Dec 6, 2025 · From the previous dentist, brought by the patient.'))).toBe('التُقطت 6 ديسمبر 2025 · From the previous dentist, brought by the patient.');
    expect(plain(known('From Dec 6, 2026, 2:00 PM · Filling with Dr. Layla Ahmed'))).toBe('من 6 ديسمبر 2026، 2:00 م · حشو مع Dr. Layla Ahmed');
    expect(plain(known('This must be after 8:55 AM, when you clocked in.'))).toBe('يجب أن يكون بعد 8:55 ص، وقت تسجيل الحضور.');
    expect(known('Patient prefers mornings, not Mild')).toBe('Patient prefers mornings, not Mild');
    expect(t('A new text that nobody translated')).toBe('A new text that nobody translated');
  });

  it.each([
    ['Age 36 years (born 1 May 1990)', 'العمر 36 سنة (الميلاد 1 مايو 1990)'],
    ['Takes Warfarin, 5 mg, daily', 'دواء حالي: Warfarin, 5 mg, daily'],
    ['Allergic to Penicillin', 'حساسية من بنسلين'],
    ['Tooth 26: Caries (MO), existing (watch it)', 'السن 26: تسوس (MO)، موجود (watch it)'],
    ['Visit with Dr. Layla Ahmed: complaint: Pain; assessment: Caries, Moderate, tooth 26; performed: Filling (tooth 26); prescribed: Amoxicillin 500 mg', 'زيارة مع Dr. Layla Ahmed: الشكوى: ألم؛ التقييم: تسوس، متوسطة، السن 26؛ نُفذ: حشو (السن 26)؛ وُصف: Amoxicillin 500 mg'],
    ['Prescribed: Amoxicillin 500 mg, one capsule every 8 hours.', 'وُصف: Amoxicillin 500 mg, one capsule every 8 hours.'],
    ['Periapical X-ray of teeth 26, 27: root of 26', 'أشعة ذروية للأسنان 26, 27: root of 26'],
    ['Booked appointment: Filling with Dr. Layla Ahmed at 10:30 AM', 'موعد محجوز: حشو مع Dr. Layla Ahmed الساعة 10:30 ص'],
    ['Treatment plan “Upper right molar”', 'خطة العلاج «Upper right molar»'],
    ['Crown (tooth 26), option “Keep the tooth”', 'تاج (السن 26)، الاختيار «Keep the tooth»'],
    ['Allergy to Latex was recorded on 3 May 2026, but the history of 6 Dec 2026 says no known allergies. Confirm with the patient', 'سُجلت حساسية من لاتكس في 3 مايو 2026، لكن التاريخ الطبي بتاريخ 6 ديسمبر 2026 يذكر أنه لا توجد حساسية معروفة. تأكد من المريض'],
    ['Not documented: the record has no entry about medicines or planned treatment', 'غير موثق: لا يوجد في الملف إدخال عن الأدوية أو علاج مخطط له'],
    ['Not documented: the record does not mention “warfarin” or “aspirin”.', 'غير موثق: لا يذكر الملف «warfarin» أو «aspirin».'],
    ['Not documented: the record does not mention “aspirin”.', 'غير موثق: لا يذكر الملف «aspirin».'],
  ])('writes a fact of the record in Arabic: %s', (english, arabic) => {
    expect(plain(known(english))).toBe(arabic);
  });

  it.each([
    ['Mentions pain, a crown, the number 3, tooth 26, which you have not recorded. Check or remove it before approving.', 'تذكر المسودة ما لم تسجله: ألم، تاج، الرقم 3، السن 26. راجعه أو احذفه قبل الاعتماد.'],
    ['Objective, assessment or plan mention "throbbing", pain, which only the conversation contains. Keep it in Subjective or Patient-reported unless you confirmed it.', 'تذكر الملاحظات أو التقييم أو الخطة ما لم يرد إلا في المحادثة: "throbbing"، ألم. اتركه في «ما يذكره المريض» ما لم تكن تأكدت منه.'],
    ['Conflict: the patient said they have no allergies, but the record lists Penicillin, Latex. Confirm with the patient; nothing in the record was changed.', 'تعارض: قال المريض إنه لا يعاني من حساسية، لكن الملف يذكر بنسلين، لاتكس. تأكد من المريض. لم يتغير شيء في الملف.'],
    ['Conflict: the patient described the left side, but tooth 16 is upper right. Confirm with the patient; nothing in the record was changed.', 'تعارض: وصف المريض جهة اليسار، لكن السن 16 في الفك العلوي جهة اليمين. تأكد من المريض. لم يتغير شيء في الملف.'],
    ['Not in the charting vocabulary: “lovely”, “day”.', 'كلمات لا يعرفها المخطط: «lovely»، «day».'],
    ['Both existing and planned were said for tooth 36.', 'ذُكر للسن 36 أكثر من وضع: موجود ومخطط له.'],
    ['The recording is too long (at most 5 minutes). Record a shorter part.', 'التسجيل طويل جدًا (5 دقيقة على الأكثر). سجّل جزءًا أقصر.'],
    ['The local AI model is not installed on this server. Only the record entries are shown.', 'نموذج الذكاء الاصطناعي المحلي غير مثبت على هذا الخادم. تظهر بنود الملف فقط.'],
  ])('writes a warning of the assistant in Arabic: %s', (english, arabic) => {
    expect(plain(known(english))).toBe(arabic);
  });

  it('shows a refusal of the server in Arabic', async () => {
    const { apiRequest } = await import('../lib/api');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ title: 'Already paid', detail: 'At most 40 characters.', errors: { name: ['Enter a name.'] } }), { status: 400 })));
    const err = await apiRequest('/api/x').catch((e: unknown) => e as import('../lib/api').ApiError);
    // The number in front stays on the right side of the line (invisible direction marks around it).
    expect(plain((err as Error).message)).toBe('40 حرف على الأكثر.');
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
