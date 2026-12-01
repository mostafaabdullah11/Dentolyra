import { NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import type { Role } from '../../auth/roles';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Logo } from '../ui/Logo';
import { NAVIGATION } from './navigation';

function initials(name: string) {
  return name
    .replace(/^Dr\.?\s+/i, '')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

/** Shared shell for Doctor, Reception and Patient: sidebar on desktop, tab strip on tablet/mobile. */
export function WorkspaceLayout({ role }: { role: Role }) {
  const { session, signOut } = useAuth();
  const navigate = useNavigate();
  const nav = NAVIGATION[role];
  const name = session?.user.displayName ?? '';

  return (
    <div className="ws">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <aside className="ws__sidebar">
        <Logo light to={nav.items[0].to} />
        <div className="ws__role">{nav.label}</div>
        <nav className="ws__nav" aria-label={nav.label}>
          {nav.items.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className="ws__nav-link">
              <Icon name={item.icon} className="ws__nav-icon" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <p className="ws__sidebar-foot">Synthetic data only</p>
      </aside>

      <div className="ws__body">
        <header className="ws__topbar">
          <span className="ws__mobile-brand">
            <Logo to={nav.items[0].to} />
          </span>
          <div className="ws__user">
            <span className="ws__avatar" aria-hidden="true">
              {initials(name)}
            </span>
            <span className="ws__user-name">
              <strong>{name}</strong>
              <span className="muted"> · {role}</span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              icon={<Icon name="logout" size={18} />}
              onClick={() => {
                signOut('user');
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
