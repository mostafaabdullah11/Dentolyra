import { Link, Outlet } from 'react-router';
import { buttonClass } from '../ui/Button';
import { Logo } from '../ui/Logo';

export function PublicLayout() {
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="public-header">
        <div className="public-header__inner">
          <Logo />
          <nav className="public-nav" aria-label="Main">
            <a className="public-nav__link public-nav__link--secondary" href="/#services">
              Services
            </a>
            <Link className="public-nav__link" to="/sign-in">
              Sign in
            </Link>
            <Link className={buttonClass('primary')} to="/book">
              Book Appointment
            </Link>
          </nav>
        </div>
      </header>
      <main id="main" className="public-main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="public-footer">
        <div className="public-footer__inner">
          <span>© {new Date().getFullYear()} Dental Clinic · University clinical system</span>
          <span>Demonstration environment — synthetic data only</span>
        </div>
      </footer>
    </>
  );
}
