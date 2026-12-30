import { initClinicClock } from './data/clinicClock';
import { applyLanguage, language } from './i18n/language';
import { loadDictionary } from './i18n/text';
import { startTheme } from './lib/theme';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/pages.css';
import './styles/perio.css';
import './styles/section.css';
import './styles/scans.css';
import './styles/imaging.css';
import './styles/specialty.css';
import './styles/business.css';
import './styles/messages.css';
import './styles/medicines.css';
import './styles/rtl.css';

applyLanguage();
startTheme();

// The dictionary comes before the screens: many of their texts are constants that are read only once, on loading.
// The clinic calendar is synchronised meanwhile (it falls back to the device clock if the API is unreachable).
const clock = initClinicClock();
const root = document.getElementById('root')!;
const pending = window.setTimeout(() => {
  const message = document.createElement('p');
  message.setAttribute('role', 'status');
  message.className = 'boot-status';
  message.textContent = language() === 'ar' ? 'جارٍ تحضير العيادة…' : 'Preparing your workspace…';
  root.replaceChildren(message);
}, 250);

try {
  if (language() === 'ar') await import('./i18n/ar').then(loadDictionary);
  const [app] = await Promise.all([import('./start'), clock]);
  app.start();
} catch (error) {
  root.textContent = language() === 'ar' ? 'تعذّر تحميل الصفحة. أعد المحاولة.' : 'Unable to load the page. Please reload to try again.';
  throw error;
} finally {
  window.clearTimeout(pending);
}
