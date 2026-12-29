import laylaLarge from '../../assets/images/layla-ahmed.webp';
import laylaSmall from '../../assets/images/layla-ahmed-small.webp';
import nadaLarge from '../../assets/images/nada-karim.webp';
import nadaSmall from '../../assets/images/nada-karim-small.webp';
import omarLarge from '../../assets/images/omar-ali.webp';
import omarSmall from '../../assets/images/omar-ali-small.webp';
import { useDemoMode } from '../../data/clinicClock';
import { cx } from './Button';

/** Illustrative portraits for the three dentists of the demonstration. A real clinic's people are never given a stranger's face. */
const DEMO_PORTRAITS: Record<string, { small: string; large: string }> = {
  'Dr. Layla Ahmed': { small: laylaSmall, large: laylaLarge },
  'Dr. Nada Karim': { small: nadaSmall, large: nadaLarge },
  'Dr. Omar Ali': { small: omarSmall, large: omarLarge },
};

/** The demo portrait of this dentist, only when the server says that it runs with demo data. */
export function usePortrait(name: string | undefined, size: 'small' | 'large' = 'small'): string | undefined {
  const demo = useDemoMode();
  return demo && name ? DEMO_PORTRAITS[name]?.[size] : undefined;
}

export function initials(name: string) {
  return name
    .replace(/^Dr\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

/** A person's round picture, or the initials when there is none. Decorative: the name is always written beside it. */
export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  const portrait = usePortrait(name);
  const className = cx('avatar', large && 'avatar--lg');
  return portrait ? (
    <img className={className} src={portrait} alt="" width={large ? 56 : 40} height={large ? 56 : 40} decoding="async" />
  ) : (
    <span className={className} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
