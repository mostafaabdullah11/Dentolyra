import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader, Summary } from '../../components/ui/Display';
import { CheckboxField, TextField } from '../../components/ui/Field';
import { Icon, type IconName } from '../../components/ui/Icon';
import { Async } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { opsApi, saveFile, type ClinicEmail, type DemoData, type OpsStatus } from '../../data/care';
import { formatInstant, refreshClinicInfo } from '../../data/clinicClock';
import { known } from '../../i18n/text';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import '../../styles/system.css';

/**
 * What the clinic itself needs to run, for the clinical lead: the address its emails come from, its backups, whether
 * everything it depends on works, and the one step from the demo to real use.
 */
export function DoctorSystemPage() {
  const status = useAsync(() => opsApi.status(), [], { keepPrevious: true });
  return (
    <>
      <PageHeader title="System" subtitle="The clinic’s email, its backups, and whether everything the clinic depends on works." />
      <div className="grid-main">
        <div className="stack">
          <DemoCard />
          {status.status === 'success' && status.data.firstSteps && <FirstStepsCard done={status.data.firstSteps} />}
          <EmailCard onChange={status.reload} />
          <Async state={status} loadingLabel="Checking the system">
            {(s) => <StatusCard s={s} onRefresh={status.reload} />}
          </Async>
        </div>
        {status.status === 'success' && <BackupCard s={status.data} onDone={status.reload} />}
      </div>
    </>
  );
}

/* ---------------- The clinic's own address ---------------- */

function EmailCard({ onChange }: { onChange: () => void }) {
  const state = useAsync(() => opsApi.email(), [], { keepPrevious: true });
  const [editing, setEditing] = useState(false);
  const changed = () => {
    setEditing(false);
    state.reload();
    onChange();
    refreshClinicInfo().catch(() => undefined); // the sign-in page of patients asks whether codes can be sent
  };
  return (
    <Async state={state} loadingLabel="Loading the clinic’s email" rows={3}>
      {(e) => (
        <Card
          id="email"
          title="Clinic email"
          subtitle="Sign-in codes, appointment emails and reminders for patients are sent from this address."
          actions={<Badge tone={e.working ? 'success' : 'warning'}>{e.working ? 'Works' : e.address ? 'Needs attention' : 'Not connected'}</Badge>}
        >
          {e.managed ? (
            <p className="muted">The email of this clinic is part of the server’s configuration and is changed there.</p>
          ) : !e.available ? (
            <Alert tone="warning">This server has no encryption key, so an app password cannot be stored safely.</Alert>
          ) : e.address && !editing ? (
            <Connected email={e} onEdit={() => setEditing(true)} onChange={changed} />
          ) : (
            <ConnectForm address={e.address} signInEmail={e.signInEmail} onCancel={e.address ? () => setEditing(false) : undefined} onDone={changed} />
          )}
        </Card>
      )}
    </Async>
  );
}

function Connected({ email, onEdit, onChange }: { email: ClinicEmail; onEdit: () => void; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  async function test() {
    setBusy(true);
    try {
      await opsApi.testEmail();
      toast(`A test message was sent to ${email.address}.`, 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
      onChange();
    }
  }
  return (
    <div className="stack">
      {email.problem && (
        <Alert tone="error" title="Emails are not going out">
          {known(email.problem)}
        </Alert>
      )}
      <Summary
        items={[
          { label: 'Address', value: <bdi dir="ltr">{email.address}</bdi> },
          { label: 'Connected', value: `${formatInstant(email.connectedAt!)}${email.connectedBy ? ` · ${email.connectedBy}` : ''}` },
        ]}
      />
      <div className="row">
        <Button variant="secondary" loading={busy} loadingLabel="Sending" onClick={() => void test()}>
          Send a test message
        </Button>
        <Button variant="secondary" onClick={onEdit}>
          {email.problem ? 'Connect again' : 'Change'}
        </Button>
        <Button variant="ghost" onClick={() => setLeaving(true)}>
          Disconnect
        </Button>
      </div>
      {leaving && <DisconnectDialog onClose={() => setLeaving(false)} onDone={onChange} />}
    </div>
  );
}

function DisconnectDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function disconnect() {
    setBusy(true);
    try {
      await opsApi.disconnectEmail();
      onClose();
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Disconnect the clinic’s email"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Keep it
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void disconnect()}>
            Disconnect
          </Button>
        </>
      }
    >
      <p>Patients cannot sign in and nobody gets appointment emails or reminders until an address is connected again. Emails that are waiting stay waiting.</p>
      {error && <Alert tone="error">{error}</Alert>}
    </Dialog>
  );
}

/** Google's own pages open in a new tab, so that this one keeps what was typed. */
const GooglePage = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="link-out" href={href} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
);

function ConnectForm({ address: current, signInEmail, onCancel, onDone }: { address: string | null; signInEmail: string; onCancel?: () => void; onDone: () => void }) {
  const toast = useToast();
  const [address, setAddress] = useState(current ?? '');
  const [appPassword, setAppPassword] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ address?: string; appPassword?: string; password?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const r = await opsApi.connectEmail({ address: address.trim(), appPassword, password });
      toast(`Connected. A test message was sent to ${r.address}.`, 'success');
      onDone();
    } catch (err) {
      setErrors(
        err instanceof ApiError && err.body?.errors
          ? { address: err.field('address'), appPassword: err.field('appPassword'), password: err.field('password') }
          : { form: errorMessage(err) },
      );
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <ol className="guide">
        <li>
          <h3>Turn on 2-Step Verification</h3>
          <p>In the clinic’s Google account. Google gives app passwords only to accounts that have it.</p>
          <GooglePage href="https://myaccount.google.com/signinoptions/twosv">Open Google’s 2-Step Verification</GooglePage>
        </li>
        <li>
          <h3>Create an app password</h3>
          <p>Name it “Dentolyra”. Google then shows 16 letters, only once: copy them.</p>
          <GooglePage href="https://myaccount.google.com/apppasswords">Open Google’s app passwords</GooglePage>
        </li>
        <li>
          <h3>Enter it here</h3>
          <div className="stack">
            <TextField
              label="Gmail address"
              type="email"
              autoComplete="off"
              hint="A personal Gmail account. Accounts of a school or company often do not allow app passwords."
              value={address}
              error={errors.address}
              onChange={(e) => setAddress(e.target.value)}
            />
            {/* Not the clinic's sign-in password: browsers must neither fill it in nor offer to save it. */}
            <TextField
              label="App password"
              type="password"
              autoComplete="one-time-code"
              hint="The 16 letters from Google, not the normal Google password. Stored encrypted and never shown again."
              value={appPassword}
              error={errors.appPassword}
              onChange={(e) => setAppPassword(e.target.value)}
            />
            {/* Tells the browser whose password comes next. Without it, it writes the saved sign-in address into the Gmail field above. */}
            <input type="text" name="username" autoComplete="username" value={signInEmail} readOnly hidden />
            <TextField
              label="Your Dentolyra password"
              type="password"
              autoComplete="current-password"
              hint="Sign-in codes pass through this mailbox, so we check that it is you."
              value={password}
              error={errors.password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </li>
      </ol>
      {errors.form && <Alert tone="error">{errors.form}</Alert>}
      <div className="row">
        <Button type="submit" loading={busy} loadingLabel="Asking Google" disabled={!address.trim() || !appPassword || !password}>
          Connect and send a test message
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/* ---------------- Backups ---------------- */

function BackupCard({ s, onDone }: { s: OpsStatus; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [keys, setKeys] = useState(false);
  async function backUp() {
    setBusy(true);
    try {
      await opsApi.backup();
      toast('The backup was made, restored and compared.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
      onDone();
    }
  }
  return (
    <Card title="Backups">
      <div className="stack">
        <div>
          <p className="muted">Last verified backup</p>
          <p className="figure">{s.lastBackup ? formatInstant(s.lastBackup) : 'Never'}</p>
        </div>
        {s.backupFolder ? (
          <>
            <p className="muted">Made every day while the computer is on: encrypted, then restored and compared before it counts.</p>
            <div>
              <p className="muted">Folder</p>
              <code className="path" dir="ltr">
                {s.backupFolder}
              </code>
            </div>
            <Button variant="secondary" loading={busy} loadingLabel="Making and checking it" onClick={() => void backUp()}>
              Back up now
            </Button>
            <Alert tone={s.recoveryKeysSaved === false ? 'warning' : 'info'} icon="shield" title="If this computer is lost">
              You need two things from another place: a copy of this folder, and the recovery keys. Nobody can open a backup without them.
            </Alert>
            {s.recoveryKeysSaved != null && (
              <Button variant={s.recoveryKeysSaved ? 'ghost' : 'secondary'} icon={<Icon name="download" size={18} />} onClick={() => setKeys(true)}>
                {s.recoveryKeysSaved ? 'Save the recovery keys again' : 'Save the recovery keys'}
              </Button>
            )}
            {keys && <RecoveryKeysDialog onClose={() => setKeys(false)} onDone={onDone} />}
          </>
        ) : (
          <p className="muted">This server makes no backups by itself. Start the clinic with start-clinic, which sets them up.</p>
        )}
      </div>
    </Card>
  );
}

function RecoveryKeysDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const file = await opsApi.recoveryKeys(password);
      saveFile(file.text, file.name, 'text/plain;charset=utf-8');
      onClose();
      onDone();
    } catch (err) {
      setError((err instanceof ApiError && err.field('password')) || errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Save the recovery keys"
      description="A small text file that opens the backups on another computer."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="recovery-keys" loading={busy} disabled={!password}>
            Save the file
          </Button>
        </>
      }
    >
      <form id="recovery-keys" className="stack" onSubmit={submit} noValidate>
        <p>Whoever has it and a backup can read every patient record. Print it, or move it to a USB stick in a locked place, and then delete it from this computer.</p>
        <TextField label="Your password" type="password" autoComplete="current-password" value={password} error={error} onChange={(e) => setPassword(e.target.value)} />
      </form>
    </Dialog>
  );
}

/* ---------------- Is everything working? ---------------- */

function StatusCard({ s, onRefresh }: { s: OpsStatus; onRefresh: () => void }) {
  return (
    <Card
      title="System status"
      subtitle={`Version ${s.version ?? '—'} · ${s.environment}`}
      actions={
        <Button variant="secondary" size="sm" onClick={onRefresh}>
          Check again
        </Button>
      }
    >
      <div className="stack">
        <ul className="list list--boxed">
          {s.checks.map((c) => (
            <li key={c.name} className="list__item">
              <div className="check-line">
                <div className="list__title">{known(c.name)}</div>
                <div className="list__meta">{known(c.detail)}</div>
              </div>
              <Badge tone={c.ok ? 'success' : 'warning'}>{c.ok ? 'Fine' : 'Needs attention'}</Badge>
            </li>
          ))}
        </ul>
        <Summary
          items={[
            { label: 'Database size', value: `${s.databaseMegabytes} MB` },
            { label: 'Emails waiting', value: s.emailsWaiting },
            { label: 'Emails given up', value: s.emailsFailed },
          ]}
        />
      </div>
    </Card>
  );
}

/* ---------------- The first days ---------------- */

/** A new clinic, until its first patient: what only the clinic itself can decide. */
function FirstStepsCard({ done }: { done: NonNullable<OpsStatus['firstSteps']> }) {
  const steps: { to: string; icon: IconName; label: string; hint: string; done?: boolean }[] = [
    { to: '/doctor/schedule', icon: 'calendar', label: 'Your working hours', hint: 'Patients can book in them. They start as 9:00 to 17:00, Friday off.' },
    { to: '/doctor/settings?tab=branches', icon: 'pin', label: 'Address and phone', hint: 'Patients see them on the website, in emails and on prints.', done: done.contact },
    { to: '/doctor/settings', icon: 'wallet', label: 'Price list', hint: 'Used on invoices and on the estimates of treatment plans.', done: done.prices },
    { to: '/doctor/consent-forms', icon: 'form', label: 'Consent forms', hint: 'Patients sign them online. Every text needs your approval first.', done: done.forms },
    { to: '/doctor/team', icon: 'users', label: 'Your team', hint: 'An account for each colleague, never a shared one.', done: done.team },
  ];
  return (
    <Card title="Before your first patient" padded={false}>
      <ul className="list">
        {steps.map((s) => (
          <li key={s.to}>
            <Link to={s.to} className="list__item first-step">
              <span className="first-step__icon" aria-hidden="true">
                <Icon name={s.icon} size={20} />
              </span>
              <span className="check-line">
                <span className="list__title">{s.label}</span>
                <span className="list__meta">{s.hint}</span>
              </span>
              {s.done !== undefined && <Badge tone={s.done ? 'success' : 'neutral'}>{s.done ? 'Done' : 'Not yet'}</Badge>}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Only while the invented demo clinic is in the database. */
function DemoCard() {
  const state = useAsync(() => opsApi.demoData(), []);
  const [open, setOpen] = useState(false);
  if (state.status !== 'success' || !state.data.present) return null;
  const d = state.data;
  return (
    <Card title="This is still the demo clinic" subtitle="Its patients are invented, and other people may know the password of its accounts. Remove all of it before the first real patient.">
      <div className="stack">
        <Summary
          items={[
            { label: 'Patients', value: d.patients },
            { label: 'Appointments', value: d.appointments },
            { label: 'Staff accounts', value: d.staff },
          ]}
        />
        {d.ready ? (
          <div>
            <Button onClick={() => setOpen(true)}>Start with real data</Button>
          </div>
        ) : (
          <Alert tone="info">Start the clinic with start-clinic on its own computer: it sets up the backup that is made first, and the page where the first account is created.</Alert>
        )}
        {open && <GoLiveDialog demo={d} onClose={() => setOpen(false)} />}
      </div>
    </Card>
  );
}

function GoLiveDialog({ demo, onClose }: { demo: DemoData; onClose: () => void }) {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [understood, setUnderstood] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ password?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const added = [
    demo.addedPatients > 0 && `Patients: ${demo.addedPatients}`,
    demo.addedAppointments > 0 && `Appointments: ${demo.addedAppointments}`,
    demo.addedStaff > 0 && `Staff accounts: ${demo.addedStaff}`,
  ].filter(Boolean);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError({});
    try {
      await opsApi.goLive(password, understood);
    } catch (err) {
      setError(err instanceof ApiError && err.field('password') ? { password: err.field('password') } : { form: errorMessage(err) });
      setBusy(false);
      return;
    }
    // The clinic is empty now and this account is gone with the demo: the next page creates the first real one.
    await refreshClinicInfo().catch(() => undefined);
    await signOut('user');
    navigate('/setup', { replace: true });
  }

  return (
    <Dialog
      open
      onClose={busy ? () => undefined : onClose}
      title="Start with real data"
      description="The demo is deleted for good. A backup is made first."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" type="submit" form="go-live" loading={busy} loadingLabel="Making a backup, then deleting" disabled={!understood || !password}>
            Delete the demo and start
          </Button>
        </>
      }
    >
      <form id="go-live" className="stack" onSubmit={submit} noValidate>
        {added.length > 0 && (
          <Alert tone="warning" title="Entered after the demo was loaded">
            {added.join(' · ')}. These are deleted as well.
          </Alert>
        )}
        <dl className="fate">
          <div>
            <dt>Deleted</dt>
            <dd>Every patient, appointment, visit, image, invoice, price and message, and every account, also yours.</dd>
          </div>
          <div>
            <dt>Kept</dt>
            <dd>The clinic’s email, the visit types, the lists of diagnoses, treatments and medicines, the example consent texts (switched off), and the audit log.</dd>
          </div>
          <div>
            <dt>Next</dt>
            <dd>You create your own account on this computer, with your own name, email address and password.</dd>
          </div>
        </dl>
        <CheckboxField checked={understood} onChange={setUnderstood} label="I understand that everything entered so far is deleted." />
        <TextField label="Your password" type="password" autoComplete="current-password" value={password} error={error.password} onChange={(e) => setPassword(e.target.value)} />
        {error.form && <Alert tone="error">{error.form}</Alert>}
      </form>
    </Dialog>
  );
}
