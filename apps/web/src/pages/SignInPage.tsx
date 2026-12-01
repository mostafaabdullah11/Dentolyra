import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { homeFor, pathAllowedFor, ROLES, type Role } from '../auth/roles';
import { Alert } from '../components/ui/Display';
import { Icon, type IconName } from '../components/ui/Icon';
import { Logo } from '../components/ui/Logo';
import { ApiError } from '../lib/api';

const ROLE_INFO: Record<Role, { icon: IconName; title: string; desc: string }> = {
  Doctor: { icon: 'stethoscope', title: 'Doctor', desc: "Today's queue, visits, Diagnosis and sign-off" },
  Reception: { icon: 'desk', title: 'Reception', desc: 'Calendar, registration and check-in' },
  Patient: { icon: 'user', title: 'Patient', desc: 'Appointments and shared care plan' },
};

/**
 * Phase 0/1 development sign-in: pick a synthetic user by role.
 * Phase 2 replaces this with staff credentials and patient email OTP.
 */
export function SignInPage() {
  const { session, endedReason, signInAsDevUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [pending, setPending] = useState<Role | null>(null);
  const [error, setError] = useState<string | null>(null);

  const from = params.get('from');
  const destination = (role: Role) => (from && from.startsWith('/') && pathAllowedFor(role, from) ? from : homeFor(role));

  if (session && !pending) return <Navigate to={homeFor(session.user.role)} replace />;

  async function choose(role: Role) {
    setPending(role);
    setError(null);
    try {
      await signInAsDevUser(role);
      navigate(destination(role), { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError && err.isUnavailable
          ? 'The clinic server is not reachable. Make sure the API is running, then try again.'
          : 'Sign-in failed. Please try again.',
      );
      setPending(null);
    }
  }

  return (
    <div className="auth">
      <main id="main" className="auth__panel stack">
        <div className="auth__head">
          <Logo />
          <h1 style={{ fontSize: 'var(--fs-2xl)' }}>Sign in</h1>
          <p className="muted">Choose how you use Dental Clinic.</p>
        </div>

        {endedReason === 'expired' && (
          <Alert tone="warning" live>
            Your session ended for security. Please sign in again — unsaved work is never auto-submitted.
          </Alert>
        )}

        <Alert tone="info">
          <Icon name="lock" size={18} />
          <span>
            <strong>Development sign-in.</strong> Synthetic users only. Real staff login and patient email verification
            arrive in Phase 2.
          </span>
        </Alert>

        {error && <Alert tone="error">{error}</Alert>}

        <div className="role-choices" role="group" aria-label="Sign in as">
          {ROLES.map((role) => {
            const info = ROLE_INFO[role];
            return (
              <button
                key={role}
                type="button"
                className="role-choice"
                onClick={() => choose(role)}
                disabled={pending !== null}
                aria-busy={pending === role || undefined}
              >
                <span className="role-choice__icon" aria-hidden="true">
                  <Icon name={info.icon} size={22} />
                </span>
                <span>
                  <span className="role-choice__title">{info.title}</span>
                  <br />
                  <span className="role-choice__desc">{info.desc}</span>
                </span>
                <span className="role-choice__go" aria-hidden="true">
                  {pending === role ? <span className="spinner" /> : <Icon name="arrow" />}
                </span>
              </button>
            );
          })}
        </div>

        <p className="muted" style={{ textAlign: 'center', fontSize: 'var(--fs-sm)' }}>
          <Link to="/">Back to the clinic website</Link>
        </p>
      </main>
    </div>
  );
}
