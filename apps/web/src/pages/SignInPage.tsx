import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { homeFor, pathAllowedFor, type Role } from '../auth/roles';
import { AuthFrame } from '../components/layout/AuthFrame';
import { Button, buttonClass } from '../components/ui/Button';
import { Segmented } from '../components/ui/Choice';
import { Alert } from '../components/ui/Display';
import { TextField } from '../components/ui/Field';
import { Icon } from '../components/ui/Icon';
import { ClinicContacts } from '../components/domain/ClinicContacts';
import { useEmailEnabled, useNeedsSetup, usePreviewInbox } from '../data/clinicClock';
import { ApiError, errorMessage } from '../lib/api';
import { isEmail } from '../lib/validation';
import { SecondStepForm } from '../features/account/TwoStep';
import { StaffPasswordReset } from './AccountPages';

type Mode = 'staff' | 'patient';

export function SignInPage() {
  const { session, endedReason } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<Mode>(params.get('as') === 'patient' ? 'patient' : 'staff');
  const [resetting, setResetting] = useState(false);
  const needsSetup = useNeedsSetup();

  const from = params.get('from');
  const destination = (role: Role) => (from && from.startsWith('/') && pathAllowedFor(role, from) ? from : homeFor(role));
  const done = (role: Role) => navigate(destination(role), { replace: true });

  if (session) return <Navigate to={destination(session.user.role)} replace />;
  if (needsSetup) return <Navigate to="/setup" replace />;

  return (
    <AuthFrame
      title="Sign in"
      lead="Clinic staff use their work account. Patients sign in with a code sent by email."
      foot={<Link to="/">Back to the clinic website</Link>}
    >
      {endedReason === 'expired' && (
        <Alert tone="warning" live>
          Your session ended. Please sign in again — your saved work is safe.
        </Alert>
      )}
      <Segmented
        label="I am"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'staff', label: 'Clinic staff' },
          { value: 'patient', label: 'Patient' },
        ]}
      />
      {mode === 'patient' ? (
        <PatientForm onDone={() => done('Patient')} />
      ) : resetting ? (
        <StaffPasswordReset onBack={() => setResetting(false)} />
      ) : (
        <StaffForm onDone={done} onForgot={() => setResetting(true)} />
      )}
    </AuthFrame>
  );
}

function StaffForm({ onDone, onForgot }: { onDone: (role: Role) => void; onForgot: () => void }) {
  const { signInStaff } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [ticket, setTicket] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!isEmail(email) || !password) {
      setError('Enter your work email and password.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const s = await signInStaff(email.trim(), password);
      if ('ticket' in s) {
        setTicket(s.ticket);
        setBusy(false);
      } else onDone(s.user.role);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : errorMessage(err));
      setBusy(false);
    }
  }

  if (ticket)
    return (
      <SecondStepForm
        ticket={ticket}
        onDone={onDone}
        onBack={() => {
          setTicket(undefined);
          setPassword('');
        }}
      />
    );

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <TextField label="Work email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <TextField label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" block loading={busy} loadingLabel="Signing in">
        Sign in
      </Button>
      <div className="row row--between" style={{ alignItems: 'center' }}>
        <p className="field__hint">Accounts are created by the clinic. There is no public staff sign-up.</p>
        <Button variant="link" size="sm" onClick={onForgot}>
          Forgot password?
        </Button>
      </div>
    </form>
  );
}

function PatientForm({ onDone }: { onDone: () => void }) {
  const { requestPatientCode, verifyPatientCode } = useAuth();
  const emailEnabled = useEmailEnabled();
  const previewInbox = usePreviewInbox();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (!isEmail(email)) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const r = await requestPatientCode(email.trim());
      setInfo(r.message);
      setCooldown(r.retryAfterSeconds ?? 60);
      setStep('code');
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? 'Too many requests. Please wait a minute.' : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await verifyPatientCode(email.trim(), code.trim());
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  // Sign-in codes travel by email; without it there is nothing to fill in.
  if (step === 'email' && emailEnabled === false) {
    return (
      <div className="stack">
        <Alert tone="info" icon="info" title="Patient sign-in is not available yet">
          The clinic has not set up sign-in emails. You can book without signing in or contact the clinic for help.
          <ClinicContacts phoneOnly />
        </Alert>
        <Link className={buttonClass('primary', 'md', true)} to="/book">
          <Icon name="calendar" size={18} /> Book an Appointment
        </Link>
      </div>
    );
  }

  if (step === 'email') {
    return (
      <form className="stack" onSubmit={send} noValidate>
        <TextField
          label="Email address"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          hint={previewInbox ? 'Use a test address. This preview saves the code on this computer.' : 'We email you a one-time code. No password needed.'}
        />
        {error && <Alert tone="error">{error}</Alert>}
        <Button type="submit" block loading={busy} loadingLabel="Sending code">
          Send code
        </Button>
        <Alert tone="info" icon="shield">
          Signing in proves you control this email. Your medical records appear only after the clinic has checked your
          identity in person.
        </Alert>
      </form>
    );
  }

  return (
    <form className="stack" onSubmit={verify} noValidate>
      {previewInbox ? (
        <Alert tone="info" live>
          Open the newest message for your test address in the local preview folder.
          <div><bdi dir="ltr">.demo/preview-mail</bdi></div>
        </Alert>
      ) : info && (
        <Alert tone="success" live>
          {info}
        </Alert>
      )}
      <TextField
        label="6-digit code"
        className="otp"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        hint={previewInbox ? 'The preview code expires in 10 minutes.' : `Sent to ${email}. The code expires in 10 minutes.`}
        autoFocus
      />
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" block loading={busy} loadingLabel="Verifying">
        Verify and sign in
      </Button>
      <div className="row row--between" style={{ alignItems: 'center' }}>
        <Button variant="link" size="sm" icon={<Icon name="back" size={14} />} onClick={() => { setStep('email'); setCode(''); setError(undefined); }}>
          Change email
        </Button>
        <Button variant="link" size="sm" disabled={cooldown > 0 || busy} onClick={() => void send()}>
          {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
        </Button>
      </div>
    </form>
  );
}
