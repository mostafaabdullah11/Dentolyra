import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/ui/Button';
import { Alert, Card, PageHeader } from '../components/ui/Display';
import { TextField } from '../components/ui/Field';
import { Logo } from '../components/ui/Logo';
import { DevMailboxHint } from '../components/ui/DevMailboxHint';
import { accountApi } from '../data/endpoints';
import { ApiError, errorMessage } from '../lib/api';
import { isEmail } from '../lib/validation';
import { TwoStepCard } from '../features/account/TwoStep';
import { MyWorkCard } from '../features/business/TeamPages';
import { LanguageSwitch } from '../components/ui/LanguageSwitch';
import { ThemeSwitch } from '../components/ui/ThemeSwitch';

/** Same rule as the server (Passwords.Validate); the server remains the authority. */
export function passwordProblem(pw: string): string | undefined {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Use letters and at least one number.';
  return undefined;
}

export function ChangePasswordForm({ onDone }: { onDone?: () => void }) {
  const { changePassword } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ current?: string; next?: string; confirm?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(next);
    const local = {
      current: current ? undefined : 'Enter your current password.',
      next: problem,
      confirm: next !== confirm ? 'The two new passwords do not match.' : undefined,
    };
    if (local.current || local.next || local.confirm) {
      setErrors(local);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await changePassword(current, next);
      setDone(true);
      setCurrent('');
      setNext('');
      setConfirm('');
      onDone?.();
    } catch (err) {
      if (err instanceof ApiError && err.body?.errors) setErrors({ current: err.field('currentPassword'), next: err.field('newPassword') });
      else setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <TextField label="Current password" type="password" autoComplete="current-password" value={current} error={errors.current} onChange={(e) => setCurrent(e.target.value)} />
      <TextField
        label="New password"
        type="password"
        autoComplete="new-password"
        hint="At least 10 characters, with letters and a number."
        value={next}
        error={errors.next}
        onChange={(e) => setNext(e.target.value)}
      />
      <TextField label="Repeat new password" type="password" autoComplete="new-password" value={confirm} error={errors.confirm} onChange={(e) => setConfirm(e.target.value)} />
      {errors.form && <Alert tone="error">{errors.form}</Alert>}
      {done && (
        <Alert tone="success" live>
          Password changed. Your other sessions were signed out.
        </Alert>
      )}
      <div>
        <Button type="submit" loading={busy} loadingLabel="Saving password">
          Change password
        </Button>
      </div>
    </form>
  );
}

/** Shown instead of the workspace while a temporary password is in use (the API blocks other calls too). */
export function ForcedPasswordChange() {
  const { session, signOut } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="auth">
      <div className="auth__tools">
        <ThemeSwitch />
        <LanguageSwitch />
      </div>
      <main id="main" className="auth__panel stack">
        <div className="auth__head">
          <Logo />
          <h1 style={{ fontSize: 'var(--fs-2xl)' }}>Choose your own password</h1>
          <p className="muted">
            {session?.user.displayName}, you signed in with a temporary password. Choose a private password before you continue.
          </p>
        </div>
        <Card>
          <ChangePasswordForm />
        </Card>
        <p className="muted" style={{ textAlign: 'center', fontSize: 'var(--fs-sm)' }}>
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              void signOut('user');
              navigate('/sign-in', { replace: true });
            }}
          >
            Sign out
          </Button>
        </p>
      </main>
    </div>
  );
}

export function AccountPage() {
  const { session } = useAuth();
  return (
    <>
      <PageHeader eyebrow="My account" title="Account and password" subtitle={`Signed in as ${session?.user.displayName ?? ''}.`} />
      <div className="grid-main">
        <Card title="Change password" subtitle="Changing your password signs you out on every other device.">
          <ChangePasswordForm />
        </Card>
        <div className="stack">
          <TwoStepCard />
          <Alert tone="info" icon="shield" title="Forgot your password?">
            Use “Forgot password” on the sign-in page to receive a one-time code by email, or ask the clinical lead to reset it.
          </Alert>
        </div>
      </div>
      <MyWorkCard />
    </>
  );
}

/** Staff password recovery by emailed one-time code (sign-in page). */
export function StaffPasswordReset({ onBack }: { onBack: () => void }) {
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function request(e: FormEvent) {
    e.preventDefault();
    if (!isEmail(email)) {
      setError('Enter your work email.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      setInfo((await accountApi.forgotPassword(email.trim())).message);
      setStep('code');
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? 'Too many requests. Please wait a minute.' : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reset(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    const problem = passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      setInfo((await accountApi.resetPassword(email.trim(), code.trim(), password)).message);
      setStep('done');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (step === 'done')
    return (
      <div className="stack">
        <Alert tone="success" live>
          {info}
        </Alert>
        <Button block onClick={onBack}>
          Back to sign in
        </Button>
      </div>
    );

  return step === 'email' ? (
    <form className="stack" onSubmit={request} noValidate>
      <TextField label="Work email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} hint="We email a one-time code to active staff accounts." />
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" block loading={busy} loadingLabel="Sending code">
        Send reset code
      </Button>
      <Button variant="link" size="sm" onClick={onBack}>
        Back to sign in
      </Button>
    </form>
  ) : (
    <form className="stack" onSubmit={reset} noValidate>
      {info && (
        <Alert tone="info" live>
          {info}
        </Alert>
      )}
      <TextField label="6-digit code" className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      <TextField label="New password" type="password" autoComplete="new-password" hint="At least 10 characters, with letters and a number." value={password} onChange={(e) => setPassword(e.target.value)} />
      {error && <Alert tone="error">{error}</Alert>}
      <DevMailboxHint />
      <Button type="submit" block loading={busy} loadingLabel="Resetting password">
        Set new password
      </Button>
      <Button variant="link" size="sm" onClick={onBack}>
        Back to sign in
      </Button>
    </form>
  );
}
