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
await Promise.all([language() === 'ar' && import('./i18n/ar').then(loadDictionary), initClinicClock()]);
(await import('./start')).start();
