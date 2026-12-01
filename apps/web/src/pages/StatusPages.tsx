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

/** Public booking entry. The verified booking flow (email OTP + slot hold) is Phase 3. */
export function BookPage() {
  return (
    <div className="section">
      <EmptyState
        title="Online booking is coming soon"
        body="Booking with email verification and real doctor availability is built in a later phase. No appointment has been created."
        action={
          <Link className={buttonClass('secondary')} to="/">
            Back to home
          </Link>
        }
      />
    </div>
  );
}
