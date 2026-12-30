import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatches, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import type { Role } from '../../auth/roles';
import { Button } from '../ui/Button';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import { LanguageSwitch } from '../ui/LanguageSwitch';
import { ThemeSwitch } from '../ui/ThemeSwitch';
import { Logo } from '../ui/Logo';
import { activeNavItem, NAVIGATION, visibleItems, type NavItem } from './navigation';
import { useDemoMode } from '../../data/clinicClock';
import { AlertsBell } from '../../features/alerts/AlertsBell';
import { QuickFind } from '../../features/find/QuickFind';
import { useWaiting } from '../../features/messages/waiting';
import { useFocusTrap } from '../ui/useFocusTrap';
import { known } from '../../i18n/text';
import { useMedia } from '../../lib/useMedia';

export interface RouteHandle {
  /** Extra breadcrumb for detail pages, e.g. "Patient visit". */
  crumb?: string;
}

/**
 * Shared AppShell for Doctor, Reception, Manager and Patient: a quiet sidebar on desktop, a drawer opened from the
 * top bar on tablet/phone. The bar names the page and who is signed in, with their role; on tablets and phones the
 * person is in the drawer. On a phone the theme, the language and signing out are there too: the bar keeps the search
 * and the alerts.
 */
export function WorkspaceLayout({ role }: { role: Role }) {
  const { session, signOut } = useAuth();
  const demo = useDemoMode();
  const navigate = useNavigate();
  const location = useLocation();
  const matches = useMatches();
  const all = NAVIGATION[role];
  const base = { ...all, items: visibleItems(all.items, session?.user.permissions) };
  // Staff provisioning is a permission of the primary doctor, not a role: show its page only then.
  const nav =
    role === 'Doctor' && session?.user.canProvisionStaff
      ? {
          ...base,
          items: [
            ...base.items,
            { to: '/doctor/team', label: 'Clinic team', icon: 'users' as const, group: 'admin' as const },
            { to: '/doctor/terminology', label: 'Terminology', icon: 'clipboard' as const, group: 'admin' as const },
            { to: '/doctor/consent-forms', label: 'Consent forms', icon: 'form' as const, group: 'admin' as const },
            { to: '/doctor/audit', label: 'Audit log', icon: 'shield' as const, group: 'admin' as const },
            { to: '/doctor/system', label: 'System', icon: 'monitor' as const, group: 'admin' as const },
          ],
        }
      : base;
  const name = session?.user.displayName ?? '';
  const { counts: waiting, status: waitingStatus } = useWaiting(role);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Desktop only: the menu can shrink to a rail of icons, which gives a visit, an image or a chart more room.
  const [rail, setRail] = useState(() => readRail());
  const toggleRail = () =>
    setRail((r) => {
      saveRail(!r);
      return !r;
    });
  const compact = useMedia('(max-width: 1100px)');
  const phone = useMedia('(max-width: 560px)');
  const signOutButton = (
    <Button
      variant="ghost"
      size="sm"
      className="ws__sign-out"
      title="Sign out"
      icon={<Icon name="logout" size={19} />}
      onClick={() => {
        void signOut('user');
        navigate('/sign-in', { replace: true });
      }}
    >
      Sign out
    </Button>
  );
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);

  const current = activeNavItem(role, location.pathname, nav.items);
  // A page that has its own menu item is already named by it.
  const detailCrumb = current.to === location.pathname ? undefined : [...matches].reverse().map((m) => (m.handle as RouteHandle | undefined)?.crumb).find(Boolean);

  const main = useRef<HTMLElement>(null);
  const openedAt = useRef(location.pathname);
  const wasOpen = useRef(false);
  const modal = drawerOpen && compact;
  useFocusTrap(sidebarRef, modal);

  const home = nav.items[0]!.to;
  const compactHome = compact && location.pathname === home;
  const accountPath = role === 'Patient' ? '/patient/profile' : `/${role.toLowerCase()}/account`;
  const title = detailCrumb ?? current.label;
  useEffect(() => {
    document.title = [known(title), known(nav.label), 'Dentolyra'].join(' · ');
  }, [title, nav.label]);

  // Wait for React to remove inert before restoring focus. A route change
  // should put the reader at the new content instead of the old menu trigger.
  useLayoutEffect(() => {
    if (drawerOpen && (!compact || openedAt.current !== location.pathname)) {
      setDrawerOpen(false);
      return;
    }
    if (modal) {
      sidebarRef.current?.querySelector<HTMLElement>('.ws__nav-link')?.focus();
    } else if (wasOpen.current) {
      const target = compact && openedAt.current === location.pathname ? menuButtonRef : main;
      target.current?.focus({ preventScroll: true });
    }
    wasOpen.current = modal;
  }, [modal, compact, drawerOpen, location.pathname]);

  useEffect(() => {
    if (!modal) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [modal]);

  return (
    <div className="ws" data-drawer={modal ? 'open' : 'closed'} data-rail={rail ? 'true' : undefined}>
      <a inert={modal} href="#main" className="skip-link">
        Skip to content
      </a>
      <aside
        role={modal ? 'dialog' : undefined}
        aria-modal={modal || undefined}
        onClick={(event) => {
          const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
          // Other routes close after navigation, so focus can move to the new main region.
          if (modal && link?.pathname === location.pathname && !event.ctrlKey && !event.metaKey) setDrawerOpen(false);
        }}
        ref={sidebarRef} id="workspace-nav" className="ws__sidebar" aria-label={nav.label}>
        <div className="ws__brand">
          {modal && (
            <button type="button" className="icon-btn ws__close" aria-label="Close menu" onClick={() => setDrawerOpen(false)}>
              <Icon name="close" size={20} />
            </button>
          )}
          <Logo to={home} subtitle={nav.label} />
          <button
            type="button"
            className="ws__rail-btn"
            aria-pressed={rail}
            aria-label={rail ? 'Expand menu' : 'Collapse menu'}
            title={rail ? 'Expand menu' : 'Collapse menu'}
            onClick={toggleRail}
          >
            <Icon name="sidebar" size={18} />
          </button>
        </div>
        <nav className="ws__nav" aria-label={`${nav.label} navigation`}>
          {SECTIONS.map(({ group, label }) => {
            const items = nav.items.filter((i) => (i.group ?? 'main') === group);
            if (!items.length) return null;
            return (
              <div key={group} className={`ws__section ws__section--${group}`}>
                <div className="ws__section-label">{label}</div>
                {items.map((item) => (
                  <MenuLink key={item.to} item={item} rail={rail} count={waiting[item.to]} />
                ))}
              </div>
            );
          })}
        </nav>
        <nav className="ws__nav ws__nav--other" aria-label="Other links">
          <div className="ws__section-label">Explore</div>
          <Link to="/" className="ws__nav-link" title={rail ? 'Public website' : undefined}>
            <Icon name="home" className="ws__nav-icon" />
            <span className="ws__nav-text">Public website</span>
          </Link>
          {role !== 'Patient' && (
            <NavLink to={accountPath} className="ws__nav-link" title={rail ? 'My account' : undefined}>
              <Icon name="lock" className="ws__nav-icon" />
              <span className="ws__nav-text">My account</span>
            </NavLink>
          )}
        </nav>
        <div className="ws__sidebar-foot">
          {demo && <p className="ws__note">Demonstration environment: synthetic data only.</p>}
          <Link to={accountPath} className="ws__profile">
            <Avatar name={name} />
            <div className="ws__profile-text">
              <strong>{name}</strong>
              <small>{role}</small>
            </div>
            <Icon name="chevronRight" size={18} />
          </Link>
          {phone && (
            <div className="ws__phone-tools">
              <ThemeSwitch />
              <LanguageSwitch />
              {signOutButton}
            </div>
          )}
        </div>
      </aside>
      <div className="ws__backdrop" onClick={() => setDrawerOpen(false)} aria-hidden="true" />

      <div className="ws__body" inert={modal}>
        <header className="ws__topbar">
          <div className="ws__topbar-left">
            <button
              ref={menuButtonRef}
              type="button"
              className="icon-btn ws__menu-btn"
              aria-label="Open menu"
              aria-controls="workspace-nav"
              aria-expanded={drawerOpen}
              onClick={() => {
                openedAt.current = location.pathname;
                setDrawerOpen(true);
              }}
            >
              <Icon name="menu" size={20} />
            </button>
            {compact && <Logo to={home} markOnly={!compactHome} subtitle={compactHome ? role : undefined} />}
            <nav aria-label="Breadcrumb" className={compactHome ? 'visually-hidden' : undefined}>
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
            {role !== 'Patient' && <QuickFind role={role} items={nav.items} />}
            {!phone && (
              <>
                <ThemeSwitch />
                <LanguageSwitch />
              </>
            )}
            <AlertsBell role={role} waiting={waiting} waitingStatus={waitingStatus} />
            <Link className="ws__me" to={accountPath}>
              <Avatar name={name} />
              <span className="ws__me-text">
                <strong>{name}</strong>
                <small title="Your role">{role}</small>
              </span>
            </Link>
            {!phone && signOutButton}
          </div>
        </header>
        <main ref={main} id="main" className="ws__main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}

const SECTIONS: { group: NonNullable<NavItem['group']> | 'main'; label: string }[] = [
  { group: 'main', label: 'Workspace' },
  { group: 'practice', label: 'Practice' },
  { group: 'admin', label: 'Clinic administration' },
];

/** One menu entry; in the rail its name stays for screen readers and appears as a tooltip. */
function MenuLink({ item, rail, count }: { item: NavItem; rail: boolean; count?: number }) {
  return (
    <NavLink to={item.to} end={item.end} className="ws__nav-link" title={rail ? item.label : undefined}>
      <Icon name={item.icon} className="ws__nav-icon" />
      <span className="ws__nav-text">{item.label}</span>
      {!!count && (
        <span className="ws__count">
          {count}
          <span className="visually-hidden"> waiting</span>
        </span>
      )}
    </NavLink>
  );
}

const RAIL_KEY = 'clinic.sidebar';
function readRail() {
  try {
    return localStorage.getItem(RAIL_KEY) === 'rail';
  } catch {
    return false;
  }
}
function saveRail(rail: boolean) {
  try {
    if (rail) localStorage.setItem(RAIL_KEY, 'rail');
    else localStorage.removeItem(RAIL_KEY);
  } catch {
    /* lasts until the page closes */
  }
}
