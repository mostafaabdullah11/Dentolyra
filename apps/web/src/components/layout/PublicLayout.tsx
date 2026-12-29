import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { homeFor } from '../../auth/roles';
import { ClinicContacts } from '../domain/ClinicContacts';
import { buttonClass } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { LanguageSwitch } from '../ui/LanguageSwitch';
import { ThemeSwitch } from '../ui/ThemeSwitch';
import { Logo } from '../ui/Logo';
import { useDemoMode, useNeedsSetup } from '../../data/clinicClock';

const SECTIONS = [
  { href: '/', label: 'Home' },
  { href: '/#services', label: 'Services' },
  { href: '/#dentists', label: 'Our dentists' },
  { href: '/#how-it-works', label: 'How to book' },
  { href: '/#for-doctors', label: 'Workspaces' },
  { href: '/#faq', label: 'FAQs' },
];

export function PublicLayout() {
  const { session } = useAuth();
  const demo = useDemoMode();
  const needsSetup = useNeedsSetup();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => setMenuOpen(false), [location.pathname, location.hash]);

  // Scroll to in-page sections for /#hash links (client-side navigation does not do this by itself).
  useEffect(() => {
    if (!location.hash) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView?.({ block: 'start' });
  }, [location.hash, location.pathname]);

  // An empty clinic has no dentist to book and nobody who could sign in: its owner comes first.
  if (needsSetup) return <Navigate to="/setup" replace />;

  return (
    <div className="public">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="public-header">
        <div className="public-container public-header__inner">
          <Logo />
          <button
            type="button"
            className="icon-btn public-menu-btn"
            ref={menuButton}
            aria-label="Menu"
            aria-expanded={menuOpen}
            aria-controls="public-nav"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <Icon name={menuOpen ? 'close' : 'menu'} />
          </button>
          <nav
            id="public-nav"
            className="public-nav"
            aria-label="Main"
            data-open={menuOpen}
            onKeyDown={(event) => {
              if (menuOpen && event.key === 'Escape' && !event.defaultPrevented) {
                setMenuOpen(false);
                menuButton.current?.focus();
              }
            }}
            onClick={(event) => {
              if ((event.target as Element).closest('a')) setMenuOpen(false);
            }}
          >
            {SECTIONS.map((s) => (
              <Link key={s.href} className="public-nav__link" to={s.href} aria-current={location.pathname + location.hash === s.href ? 'location' : undefined}>
                {s.label}
              </Link>
            ))}
            <div className="public-nav__actions">
              <div className="public-nav__prefs">
                <ThemeSwitch />
                <LanguageSwitch />
              </div>
              {session ? (
                <Link className={buttonClass('secondary')} to={homeFor(session.user.role)}>
                  My workspace
                </Link>
              ) : (
                <Link className={buttonClass('ghost')} to="/sign-in">
                  Sign in
                </Link>
              )}
              <Link className={buttonClass('primary')} to="/book">
                <Icon name="calendar" size={18} /> Book Appointment
              </Link>
            </div>
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="public-footer">
        <div className="public-container public-footer__inner">
          <div>
            <Logo />
            <p style={{ marginTop: 'var(--sp-3)', fontSize: 'var(--fs-sm)', maxWidth: '40ch' }}>
              Booking, records and care in one place.
            </p>
            <ClinicContacts />
          </div>
          <div>
            <h2>Patients</h2>
            <Link to="/book">Book an appointment</Link>
            <Link to="/#dentists">Our dentists</Link>
            <Link to="/sign-in?as=patient">Patient sign-in</Link>
          </div>
          <div>
            <h2>Clinic team</h2>
            <Link to="/sign-in">Doctor sign-in</Link>
            <Link to="/sign-in">Reception sign-in</Link>
            <Link to="/#for-doctors">About the workspaces</Link>
          </div>
        </div>
        <div className="public-container public-footer__legal">
          <span>© {new Date().getFullYear()} Dentolyra</span>
          {demo && <span>Demonstration environment with synthetic data. Do not enter real patient information.</span>}
        </div>
      </footer>
    </div>
  );
}
