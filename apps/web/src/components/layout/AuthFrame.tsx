import type { ReactNode } from 'react';
import orbitDark from '../../assets/images/orbit-dark.webp';
import orbitLight from '../../assets/images/orbit-light.webp';
import { LanguageSwitch } from '../ui/LanguageSwitch';
import { Logo } from '../ui/Logo';
import { ThemeSwitch } from '../ui/ThemeSwitch';

/** The page of signing in and of what may come right after it (a new password, a second step): the form, and a quiet picture beside it. */
export function AuthFrame({ title, lead, children, foot }: { title: string; lead: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth__bar">
        <Logo />
        <div className="auth__tools">
          <ThemeSwitch />
          <LanguageSwitch />
        </div>
      </div>
      <div className="auth__box">
        <main id="main" className="auth__panel stack">
          <div className="auth__head">
            <h1>{title}</h1>
            <p className="muted">{lead}</p>
          </div>
          {children}
          {foot && <div className="auth__foot">{foot}</div>}
        </main>
        <div className="auth__art" aria-hidden="true">
          <Orbit />
        </div>
      </div>
    </div>
  );
}

/** The clinic's picture: a molar in a ribbon of light, drawn once for each theme. */
export function Orbit({ eager = false }: { eager?: boolean }) {
  return (
    <span className="orbit">
      <img className="orbit__light" src={orbitLight} alt="" width={720} height={720} decoding="async" loading={eager ? 'eager' : 'lazy'} />
      <img className="orbit__dark" src={orbitDark} alt="" width={720} height={720} decoding="async" loading="lazy" />
    </span>
  );
}
