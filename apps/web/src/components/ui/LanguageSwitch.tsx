import { language, switchLanguage } from '../../i18n/language';
import { cx } from './Button';
import { Icon } from './Icon';

/* Each name in its own language. i18n: as is */
const NAMES = { en: 'English', ar: 'العربية' };

/** Changes the language of the screens. The button is written in the language that it switches to. */
export function LanguageSwitch({ className }: { className?: string }) {
  const arabic = language() === 'ar';
  return (
    <button type="button" className={cx('btn', 'btn--ghost', 'btn--sm', 'language-switch', className)} lang={arabic ? 'en' : 'ar'} onClick={() => switchLanguage(arabic ? 'en' : 'ar')}>
      <Icon name="globe" size={18} />
      <span>{NAMES[arabic ? 'en' : 'ar']}</span>
    </button>
  );
}
