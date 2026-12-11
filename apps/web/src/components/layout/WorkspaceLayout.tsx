import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatches, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import type { Role } from '../../auth/roles';
import { Button } from '../ui/Button';
import { initials } from '../ui/Display';
import { Icon } from '../ui/Icon';
import { Logo } from '../ui/Logo';
import { activeNavItem, NAVIGATION } from './navigation';
import { useDemoMode } from '../../data/clinicClock';

export interface RouteHandle {
  /** Extra breadcrumb for detail pages, e.g. "Patient visit". */
  crumb?: string;
}

/**
 * Shared AppShell for Doctor, Reception and Patient: white sidebar on desktop,
 * drawer opened from the top bar on tablet/phone. Breadcrumb + role indicator always visible.
 */
export function WorkspaceLayout({ role }: { role: Role }) {
  const { session, signOut } = useAuth();
  const demo = useDemoMode();
  const navigate = useNavigate();
  const location = useLocation();
  const matches = useMatches();
  const base = NAVIGATION[role];
  // Staff provisioning is a permission of the primary doctor, not a role: show its page only then.
  const nav =
    role === 'Doctor' && session?.user.canProvisionStaff
      ? {
          ...base,
          items: [
            ...base.items,
            { to: '/doctor/team', label: 'Clinic team', icon: 'users' as const },
            { to: '/doctor/terminology', label: 'Terminology', icon: 'clipboard' as const },
            { to: '/doctor/audit', label: 'Audit log', icon: 'shield' as const },
          ],
        }
      : base;
  const name = session?.user.displayName ?? '';
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);

  const current = activeNavItem(role, location.pathname);
  const detailCrumb = [...matches].reverse().map((m) => (m.handle as RouteHandle | undefined)?.crumb).find(Boolean);

  // Close the drawer after navigating.
  useEffect(() => setDrawerOpen(false), [location.pathname]);

  // Drawer: focus first link on open, Escape closes and returns focus to the menu button.
  useEffect(() => {
    if (!drawerOpen) return;
    sidebarRef.current?.querySelector<HTMLElement>('.ws__nav-link')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  return (
    <div className="ws" data-drawer={drawerOpen ? 'open' : 'closed'}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <aside ref={sidebarRef} id="workspace-nav" className="ws__sidebar" aria-label={nav.label}>
        <div className="ws__brand">
          <Logo to={nav.items[0]!.to} subtitle={nav.label} />
        </div>
        <div className="ws__section-label">Workspace</div>
        <nav className="ws__nav" aria-label={`${nav.label} navigation`}>
          {nav.items.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className="ws__nav-link">
              <Icon name={item.icon} className="ws__nav-icon" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="ws__section-label">Explore</div>
        <nav className="ws__nav" aria-label="Other links">
          <Link to="/" className="ws__nav-link">
            <Icon name="home" className="ws__nav-icon" />
            <span>Public website</span>
          </Link>
          {role !== 'Patient' && (
            <NavLink to={`/${role.toLowerCase()}/account`} className="ws__nav-link">
              <Icon name="lock" className="ws__nav-icon" />
              <span>My account</span>
            </NavLink>
          )}
        </nav>
        <div className="ws__sidebar-foot">
          {demo && <p className="ws__note">Demonstration environment: synthetic data only.</p>}
          <div className="ws__profile">
            <span className="avatar" aria-hidden="true">
              {initials(name)}
            </span>
            <div>
              <strong>{name}</strong>
              <small>{role}</small>
            </div>
          </div>
        </div>
      </aside>
      <div className="ws__backdrop" onClick={() => setDrawerOpen(false)} aria-hidden="true" />

      <div className="ws__body">
        <header className="ws__topbar">
          <div className="ws__topbar-left">
            <button
              ref={menuButtonRef}
              type="button"
              className="icon-btn ws__menu-btn"
              aria-label="Open menu"
              aria-controls="workspace-nav"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen((o) => !o)}
            >
              <Icon name="menu" size={20} />
            </button>
            <nav aria-label="Breadcrumb">
              <ol className="breadcrumb">
                <li className="ws__hide-sm">{nav.label}</li>
                {detailCrumb ? (
                  <>
                    <li>
                      <Link to={current.to}>{current.label}</Link>
                    </li>
                    <li aria-current="page">{detailCrumb}</li>
                  </>
                ) : (
                  <li aria-current="page">{current.label}</li>
                )}
              </ol>
            </nav>
          </div>
          <div className="ws__topbar-right">
            <span className="badge badge--teal ws__hide-sm" title="Your role">
              {role}
            </span>
            <Button
              variant="ghost"
              size="sm"
              icon={<Icon name="logout" size={18} />}
              onClick={() => {
                void signOut('user');
                navigate('/sign-in', { replace: true });
              }}
            >
              Sign out
            </Button>
          </div>
        </header>
        <main id="main" className="ws__main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
