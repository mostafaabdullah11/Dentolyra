import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { homeFor } from '../auth/roles';
import { AuthFrame } from '../components/layout/AuthFrame';
import { Button } from '../components/ui/Button';
import { Alert } from '../components/ui/Display';
import { TextField } from '../components/ui/Field';
import { Async } from '../components/ui/States';
import { opsApi } from '../data/care';
import { refreshClinicInfo } from '../data/clinicClock';
import { ApiError, errorMessage } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { isEmail } from '../lib/validation';
import { passwordProblem } from './AccountPages';

/**
 * The first page of an empty clinic, on the clinic's own computer: the account of the person who runs it. The server
 * offers it once and nowhere else.
 */
export function SetupPage() {
  const { session } = useAuth();
  // Always a fresh answer, also for the pages that lead here: somebody may have created the account in another tab.
  const state = useAsync(refreshClinicInfo, []);
  if (session) return <Navigate to={session.user.canProvisionStaff ? '/doctor/system' : homeFor(session.user.role)} replace />;
  return (
    <AuthFrame title="Open your clinic" lead="The clinic is empty and ready. Create your own account first: it runs the clinic, and with it you add your colleagues.">
      <Async state={state} rows={4}>
        {(c) => (c.setup ? <FirstAccount /> : <Navigate to="/sign-in" replace />)}
      </Async>
    </AuthFrame>
  );
}

type Values = { fullName: string; email: string; specialty: string; password: string; repeat: string };

function FirstAccount() {
  const { acceptSession } = useAuth();
  const [v, setV] = useState<Values>({ fullName: '', email: '', specialty: '', password: '', repeat: '' });
  const [errors, setErrors] = useState<Partial<Values> & { form?: string }>({});
  const [busy, setBusy] = useState(false);
  const field = (name: keyof Values) => ({ value: v[name], error: errors[name], onChange: (e: { target: { value: string } }) => setV({ ...v, [name]: e.target.value }) });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problems = {
      fullName: v.fullName.trim().length < 3 ? 'Enter the full name.' : undefined,
      email: isEmail(v.email.trim()) ? undefined : 'Enter a valid email address.',
      specialty: v.specialty.trim() ? undefined : 'Enter the specialty.',
      password: passwordProblem(v.password),
      repeat: v.password === v.repeat ? undefined : 'The two passwords do not match.',
    };
    setErrors(problems);
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    try {
      const session = await opsApi.setUp({ fullName: v.fullName.trim(), email: v.email.trim(), specialty: v.specialty.trim(), password: v.password });
      await refreshClinicInfo().catch(() => undefined);
      acceptSession(session); // SetupPage then opens the workspace
    } catch (err) {
      setErrors(
        err instanceof ApiError && err.body?.errors
          ? { fullName: err.field('fullName'), email: err.field('email'), specialty: err.field('specialty'), password: err.field('password') }
          : { form: errorMessage(err) },
      );
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <TextField label="Full name" autoComplete="name" hint="As patients and colleagues see it, with your title." {...field('fullName')} />
      <TextField label="Email address" type="email" autoComplete="username" hint="You sign in with it." {...field('email')} />
      <TextField label="Specialty" autoComplete="off" hint="For example: General Dentistry." {...field('specialty')} />
      <TextField label="Password" type="password" autoComplete="new-password" hint="At least 10 characters, with letters and a number." {...field('password')} />
      <TextField label="Repeat password" type="password" autoComplete="new-password" {...field('repeat')} />
      {errors.form && <Alert tone="error">{errors.form}</Alert>}
      <Button type="submit" block loading={busy} loadingLabel="Creating your account">
        Create my account
      </Button>
    </form>
  );
}
