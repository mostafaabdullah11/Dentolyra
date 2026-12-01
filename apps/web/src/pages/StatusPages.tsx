import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { homeFor } from '../auth/roles';
import { buttonClass } from '../components/ui/Button';
import { EmptyState } from '../components/ui/States';

export function NotFoundPage() {
  const { session } = useAuth();
  return (
    <div className="center-page">
      <EmptyState
        icon="search"
        title="Page not found"
        body="The page you were looking for does not exist or has moved."
        action={
          <Link className={buttonClass('primary')} to={session ? homeFor(session.user.role) : '/'}>
            {session ? 'Go to my workspace' : 'Go to home page'}
          </Link>
        }
      />
    </div>
  );
}

export function ForbiddenPage() {
  const { session } = useAuth();
  return (
    <div className="center-page">
      <EmptyState
        icon="lock"
        title="This area is not available to your role"
        body="Each Dental Clinic role only sees what it needs. If you believe this is a mistake, contact the clinic."
        action={
          <Link className={buttonClass('primary')} to={session ? homeFor(session.user.role) : '/sign-in'}>
            {session ? 'Back to my workspace' : 'Sign in'}
          </Link>
        }
      />
    </div>
  );
}

/** Router-level error boundary: never show a blank screen. */
export function RouteErrorPage() {
  return (
    <div className="center-page">
      <EmptyState
        icon="alert"
        title="Something went wrong"
        body="This page could not be displayed. Your data has not been changed."
        action={
          <a className={buttonClass('primary')} href="/">
            Go to home page
          </a>
        }
      />
    </div>
  );
}
