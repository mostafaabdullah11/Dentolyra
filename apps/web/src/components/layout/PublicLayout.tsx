import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { homeFor } from '../../auth/roles';
import { buttonClass } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { LanguageSwitch } from '../ui/LanguageSwitch';
import { ThemeSwitch } from '../ui/ThemeSwitch';
import { Logo } from '../ui/Logo';
import { useDemoMode } from '../../data/clinicClock';

const SECTIONS = [
  { href: '/#services', label: 'Services' },
  { href: '/#dentists', label: 'Our dentists' },
  { href: '/#how-it-works', label: 'How to book' },
  { href: '/#for-doctors', label: 'For doctors' },
];

export function PublicLayout() {
  const { session } = useAuth();
  const demo = useDemoMode();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => setMenuOpen(false), [location.pathname, location.hash]);

  // Scroll to in-page sections for /#hash links (client-side navigation does not do this by itself).
  useEffect(() => {
    if (!location.hash) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView?.({ block: 'start' });
  }, [location.hash, location.pathname]);

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="public-header">
        <div className="public-container public-header__inner">
          <Logo subtitle="Patient-centred dentistry" />
          <button
            type="button"
            className="icon-btn public-menu-btn"
            aria-label="Menu"
            aria-expanded={menuOpen}
            aria-controls="public-nav"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <Icon name={menuOpen ? 'close' : 'menu'} />
          </button>
          <nav id="public-nav" className="public-nav" aria-label="Main" data-open={menuOpen}>
            {SECTIONS.map((s) => (
              <Link key={s.href} className="public-nav__link" to={s.href}>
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
                Book Appointment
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
            <Logo subtitle="Patient-centred dentistry" />
            <p style={{ marginTop: 'var(--sp-3)', fontSize: 'var(--fs-sm)', maxWidth: '40ch' }}>
              Thoughtful dental care, simple appointments and connected patient experiences. A university clinical
              system using synthetic data only.
            </p>
          </div>
          <div>
            <h2>Patients</h2>
            <Link to="/book">Book an appointment</Link>
            <Link to="/#dentists">Our dentists</Link>
            <Link to="/sign-in">Patient sign-in</Link>
          </div>
          <div>
            <h2>Clinic team</h2>
            <Link to="/sign-in">Doctor sign-in</Link>
            <Link to="/sign-in">Reception sign-in</Link>
            <Link to="/#for-doctors">About the workspaces</Link>
          </div>
        </div>
        <div className="public-container public-footer__legal">
          <span>© {new Date().getFullYear()} Dental Clinic · University clinical system</span>
          {demo && <span>Demonstration environment with synthetic data. Do not enter real patient information.</span>}
        </div>
      </footer>
    </>
  );
}
