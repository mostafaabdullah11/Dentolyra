import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import type { Role } from '../../auth/roles';
import { Button } from '../../components/ui/Button';
import { Alert, Badge, Card } from '../../components/ui/Display';
import { CheckboxField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Logo } from '../../components/ui/Logo';
import { QrCode } from '../../components/ui/QrCode';
import { Async } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { twoStepApi } from '../../data/care';
import { formatInstant } from '../../data/clinicClock';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { problemOf } from '../business/common';
import '../../styles/messages.css';
import { LanguageSwitch } from '../../components/ui/LanguageSwitch';
import { ThemeSwitch } from '../../components/ui/ThemeSwitch';

/** Second page of the staff sign-in: the code from the authenticator app, or one recovery code. */
export function SecondStepForm({ ticket, onDone, onBack }: { ticket: string; onDone: (role: Role) => void; onBack: () => void }) {
  const { signInStaffCode } = useAuth();
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (recovery ? code.replace(/[^a-z0-9]/gi, '').length !== 12 : !/^\d{6}$/.test(code)) return setError(recovery ? 'Enter one of your recovery codes.' : 'Enter the 6 digits from your app.');
    setBusy(true);
    setError(undefined);
    try {
      const s = await signInStaffCode(ticket, code.trim());
      onDone(s.user.role);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <p className="muted">{recovery ? 'Each recovery code works once.' : 'Open your authenticator app and enter the code for Dental Clinic.'}</p>
      {recovery ? (
        <TextField key="recovery" label="Recovery code" autoComplete="off" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
      ) : (
        <TextField key="code" label="6-digit code" className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      )}
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" block loading={busy} loadingLabel="Signing in">
        Sign in
      </Button>
      <div className="row row--between">
        <Button variant="link" size="sm" icon={<Icon name="back" size={14} />} onClick={onBack}>
          Back
        </Button>
        <Button
          variant="link"
          size="sm"
          onClick={() => {
            setRecovery(!recovery);
            setCode('');
            setError(undefined);
          }}
        >
          {recovery ? 'Use the app instead' : 'I do not have my phone'}
        </Button>
      </div>
    </form>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="stack">
      <Alert tone="warning" title="Save these recovery codes now">
        They let you sign in when your phone is lost. Each works once, and they are not shown again. Keep them away from this computer.
      </Alert>
      <ul className="recovery-codes" aria-label="Recovery codes" dir="ltr">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <CheckboxField checked={saved} onChange={setSaved} label="I have printed or written them down." />
      <div>
        <Button disabled={!saved} onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** Password → scan the code → enter the first code → recovery codes. */
export function TwoStepSetup({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
  const { acceptSession } = useAuth();
  const [password, setPassword] = useState('');
  const [secret, setSecret] = useState<{ key: string; uri: string }>();
  const [code, setCode] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof twoStepApi.enable>>>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function run(e: FormEvent, action: () => Promise<void>) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (err) {
      setError(problemOf(err, 'password', 'code'));
    } finally {
      setBusy(false);
    }
  }
  if (result)
    return (
      <RecoveryCodes
        codes={result.recoveryCodes}
        onDone={() => {
          // Only now: with the required set-up, the new session replaces this screen by the workspace.
          acceptSession(result.session);
          onDone();
        }}
      />
    );
  if (!secret)
    return (
      <form className="stack" onSubmit={(e) => void run(e, async () => setSecret(await twoStepApi.start(password)))} noValidate>
        <p className="muted">You need an authenticator app on your phone, for example Aegis, FreeOTP, Google Authenticator or Microsoft Authenticator.</p>
        <TextField label="Your password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <Alert tone="error">{error}</Alert>}
        <div className="row">
          <Button type="submit" loading={busy} disabled={!password}>
            Continue
          </Button>
          {onCancel && (
            <Button variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      </form>
    );
  return (
    <form className="stack" onSubmit={(e) => void run(e, async () => setResult(await twoStepApi.enable(code)))} noValidate>
      <div className="two-step__setup">
        <QrCode value={secret.uri} size={184} label="Code to scan with the authenticator app" />
        <div className="stack stack--sm">
          <p>Scan this with the app. If you cannot scan it, type this key into the app:</p>
          <p className="two-step__key" dir="ltr">
            {secret.key}
          </p>
        </div>
      </div>
      <TextField label="Code shown by the app" className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      {error && <Alert tone="error">{error}</Alert>}
      <div className="row">
        <Button type="submit" loading={busy} disabled={code.length !== 6}>
          Turn on
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/** My account: switch two-step sign-in on or off, and get new recovery codes. */
export function TwoStepCard() {
  const toast = useToast();
  const state = useAsync(() => twoStepApi.status(), [], { keepPrevious: true });
  const [mode, setMode] = useState<'setup' | 'off' | 'codes' | null>(null);
  const [codes, setCodes] = useState<string[]>();
  const close = () => {
    setMode(null);
    setCodes(undefined);
    state.reload();
  };
  return (
    <Card title="Two-step sign-in" subtitle="A code from your phone protects your account even when someone learns your password.">
      <Async state={state} rows={1}>
        {(s) =>
          codes ? (
            <RecoveryCodes codes={codes} onDone={close} />
          ) : mode === 'setup' ? (
            <TwoStepSetup
              onDone={() => {
                toast('Two-step sign-in is on');
                close();
              }}
              onCancel={close}
            />
          ) : mode ? (
            <ConfirmForm
              label={mode === 'off' ? 'Turn off' : 'Get new codes'}
              danger={mode === 'off'}
              onCancel={close}
              onConfirm={async (password, code) => {
                if (mode === 'off') {
                  await twoStepApi.disable(password, code);
                  toast('Two-step sign-in is off');
                  close();
                } else setCodes((await twoStepApi.recoveryCodes(password, code)).recoveryCodes);
              }}
            />
          ) : (
            <div className="stack stack--sm">
              <div className="row">
                {s.enabled ? <Badge tone="success">On</Badge> : <Badge tone="warning">Off</Badge>}
                {s.enabled && s.enabledAt && <span className="muted">Since {formatInstant(s.enabledAt)}</span>}
              </div>
              {s.enabled && s.recoveryCodesLeft <= 2 && <Alert tone="warning">Only {s.recoveryCodesLeft} recovery code{s.recoveryCodesLeft === 1 ? '' : 's'} left. Get new ones.</Alert>}
              {!s.available && <Alert tone="warning">This server has no encryption key, so two-step sign-in cannot be set up.</Alert>}
              <div className="row">
                {!s.enabled && (
                  <Button disabled={!s.available} onClick={() => setMode('setup')}>
                    Set up
                  </Button>
                )}
                {s.enabled && (
                  <>
                    <Button variant="secondary" onClick={() => setMode('codes')}>
                      New recovery codes
                    </Button>
                    {!s.required && (
                      <Button variant="ghost" onClick={() => setMode('off')}>
                        Turn off
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          )
        }
      </Async>
    </Card>
  );
}

function ConfirmForm({ label, danger, onConfirm, onCancel }: { label: string; danger: boolean; onConfirm: (password: string, code: string) => Promise<void>; onCancel: () => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await onConfirm(password, code);
    } catch (err) {
      setError(problemOf(err, 'password', 'code'));
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <TextField label="Your password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <TextField label="Code from the app, or a recovery code" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
      {error && <Alert tone="error">{error}</Alert>}
      <div className="row">
        <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy} disabled={!password || !code}>
          {label}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Shown instead of the workspace when the clinic requires two-step sign-in and this account does not have it yet. */
export function RequiredTwoStep() {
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
          <h1 style={{ fontSize: 'var(--fs-2xl)' }}>Set up two-step sign-in</h1>
          <p className="muted">{session?.user.displayName}, your clinic requires a second step for every staff account. It takes about two minutes.</p>
        </div>
        <Card>
          <TwoStepSetup onDone={() => undefined} />
        </Card>
        <p style={{ textAlign: 'center' }}>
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
