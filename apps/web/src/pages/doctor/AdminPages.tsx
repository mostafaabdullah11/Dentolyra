import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { auditApi, staffApi, type AuditItem, type StaffAccount } from '../../data/endpoints';
import { ApiError, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Button } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Alert, Badge, Card, PageHeader, Person, Summary } from '../../components/ui/Display';
import { Dialog } from '../../components/ui/Dialog';
import { CheckboxField, SelectField, TextField } from '../../components/ui/Field';
import { Async, EmptyState } from '../../components/ui/States';
import { DataTable } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { opsApi, twoStepApi } from '../../data/care';
import { passwordProblem } from '../AccountPages';
import { locale } from '../../i18n/language';

const when = (iso: string) => new Date(iso).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });

/* ---------------- Clinic team: create, edit, deactivate, reset ---------------- */
export function DoctorTeamPage() {
  const toast = useToast();
  const { session } = useAuth();
  const [reload, setReload] = useState(0);
  const state = useAsync(() => staffApi.list(), [reload], { keepPrevious: true });
  const refresh = () => setReload((r) => r + 1);
  const [editing, setEditing] = useState<StaffAccount>();
  const [resetting, setResetting] = useState<StaffAccount>();
  const [deactivating, setDeactivating] = useState<StaffAccount>();
  const [lostPhone, setLostPhone] = useState<StaffAccount>();

  return (
    <>
      <PageHeader
        eyebrow="Staff accounts"
        title="Clinic team"
        subtitle="Create, correct and deactivate Doctor and Reception accounts. Every change is audited; deactivation signs the person out everywhere."
      />
      <div className="grid-main">
        <Card title="Accounts" padded={false}>
          <Async state={state}>
            {(staff) => (
              <ul className="list">
                {staff.map((s) => (
                  <li key={s.id} className="list__item" data-testid={`staff-${s.email}`}>
                    <div className="stack" style={{ gap: 'var(--sp-1)' }}>
                      <Person name={s.fullName} meta={`${s.email}${s.specialty ? ` · ${s.specialty}` : ''}`} />
                      <span className="row" style={{ flexWrap: 'wrap' }}>
                        <Badge tone="teal">{s.role}</Badge>
                        {s.canProvisionStaff && <Badge tone="info">Clinical lead</Badge>}
                        {!s.active && <Badge tone="danger">Deactivated</Badge>}
                        {s.active && s.mustChangePassword && <Badge tone="warning">Temporary password</Badge>}
                        {s.active && (s.twoStep ? <Badge tone="success">Two-step sign-in</Badge> : <Badge>Password only</Badge>)}
                        {s.locked && <Badge tone="warning">Locked after failed sign-ins</Badge>}
                      </span>
                    </div>
                    <span className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      <Button variant="secondary" size="sm" onClick={() => setEditing(s)} aria-label={`Edit ${s.fullName}`}>
                        Edit
                      </Button>
                      {s.id !== session?.user.id && s.active && (
                        <>
                          <Button variant="secondary" size="sm" onClick={() => setResetting(s)} aria-label={`Reset password for ${s.fullName}`}>
                            Reset password
                          </Button>
                          {s.twoStep && (
                            <Button variant="ghost" size="sm" onClick={() => setLostPhone(s)} aria-label={`Remove two-step sign-in of ${s.fullName}`}>
                              Lost phone
                            </Button>
                          )}
                          <Button variant="ghost" size="sm" onClick={() => setDeactivating(s)} aria-label={`Deactivate ${s.fullName}`}>
                            Deactivate
                          </Button>
                        </>
                      )}
                      {!s.active && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={async () => {
                            try {
                              await staffApi.reactivate(s.id);
                              toast(`${s.fullName} can sign in again`);
                              refresh();
                            } catch (err) {
                              toast(errorMessage(err), 'error');
                            }
                          }}
                        >
                          Reactivate
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Async>
        </Card>
        <CreateStaffCard onCreated={refresh} />
      </div>
      {editing && <EditStaffDialog account={editing} self={editing.id === session?.user.id} onClose={() => setEditing(undefined)} onSaved={refresh} />}
      {resetting && <ResetPasswordDialog account={resetting} onClose={() => setResetting(undefined)} onSaved={refresh} />}
      {lostPhone && <LostPhoneDialog account={lostPhone} onClose={() => setLostPhone(undefined)} onSaved={refresh} />}
      {deactivating && <DeactivateDialog account={deactivating} onClose={() => setDeactivating(undefined)} onSaved={refresh} />}
    </>
  );
}

function CreateStaffCard({ onCreated }: { onCreated: () => void }) {
  const toast = useToast();
  const empty = { fullName: '', email: '', role: 'Reception' as 'Doctor' | 'Reception' | 'Manager', specialty: '', temporaryPassword: '' };
  const [form, setForm] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    setErrors({});
    try {
      await staffApi.create({ ...form, specialty: form.role === 'Doctor' ? form.specialty : undefined });
      toast(`${form.fullName} can now sign in and must choose a password`);
      setForm(empty);
      onCreated();
    } catch (err) {
      if (err instanceof ApiError)
        setErrors({ fullName: err.field('fullName'), email: err.field('email'), role: err.field('role'), specialty: err.field('specialty'), temporaryPassword: err.field('temporaryPassword'), form: err.body?.errors ? undefined : err.message });
      else setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Add a staff member">
      <div className="stack">
        <TextField label="Full name" value={form.fullName} error={errors.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
        <TextField label="Work email" type="email" value={form.email} error={errors.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <SelectField
          label="Role"
          value={form.role}
          error={errors.role}
          onChange={(e) => setForm({ ...form, role: e.target.value as 'Doctor' | 'Reception' | 'Manager' })}
          hint={form.role === 'Manager' ? 'Practice manager: money, team, stock and reports. No access to patient records.' : undefined}
          options={[
            { value: 'Reception', label: 'Reception' },
            { value: 'Doctor', label: 'Doctor' },
            { value: 'Manager', label: 'Practice manager' },
          ]}
        />
        {form.role === 'Doctor' && <TextField label="Specialty" value={form.specialty} error={errors.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} />}
        <TextField
          label="Temporary password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters with a number. Share it privately; they must replace it at first sign-in."
          value={form.temporaryPassword}
          error={errors.temporaryPassword}
          onChange={(e) => setForm({ ...form, temporaryPassword: e.target.value })}
        />
        {errors.form && <Alert tone="error">{errors.form}</Alert>}
        <Button loading={busy} onClick={() => void create()}>
          Create account
        </Button>
      </div>
    </Card>
  );
}

function EditStaffDialog({ account, self, onClose, onSaved }: { account: StaffAccount; self: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ fullName: account.fullName, email: account.email, specialty: account.specialty ?? '', canProvisionStaff: account.canProvisionStaff });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setErrors({});
    try {
      await staffApi.update(account.id, { ...form, specialty: account.role === 'Doctor' ? form.specialty : null });
      toast('Account updated');
      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.body?.errors)
        setErrors({ fullName: err.field('fullName'), email: err.field('email'), specialty: err.field('specialty'), canProvisionStaff: err.field('canProvisionStaff') });
      else setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Edit ${account.fullName}`}
      description="Role cannot be changed; create a new account for a different role."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="stack">
        <TextField label="Full name" value={form.fullName} error={errors.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
        <TextField label="Work email" type="email" value={form.email} error={errors.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        {account.role === 'Doctor' && (
          <>
            <TextField label="Specialty" value={form.specialty} error={errors.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} />
            <CheckboxField
              label="Clinical lead: can manage staff accounts and review the audit log"
              checked={form.canProvisionStaff}
              disabled={self}
              onChange={(v) => setForm({ ...form, canProvisionStaff: v })}
            />
            {errors.canProvisionStaff && <Alert tone="error">{errors.canProvisionStaff}</Alert>}
          </>
        )}
        {errors.form && <Alert tone="error">{errors.form}</Alert>}
      </div>
    </Dialog>
  );
}

function ResetPasswordDialog({ account, onClose, onSaved }: { account: StaffAccount; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function save() {
    const problem = passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await staffApi.resetPassword(account.id, password);
      toast(`${account.fullName} was signed out and must choose a new password`);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Reset password for ${account.fullName}`}
      description="They are signed out everywhere and must replace this temporary password at their next sign-in."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            Set temporary password
          </Button>
        </>
      }
    >
      <TextField label="Temporary password" type="password" autoComplete="new-password" hint="Share it privately." value={password} error={error} onChange={(e) => setPassword(e.target.value)} />
    </Dialog>
  );
}

function LostPhoneDialog({ account, onClose, onSaved }: { account: StaffAccount; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function reset() {
    setBusy(true);
    try {
      await twoStepApi.reset(account.id);
      toast(`${account.fullName} signs in with the password only until they set it up again`);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Remove two-step sign-in of ${account.fullName}?`}
      description="Only when the phone and the recovery codes are lost. Check in person that it is really them. They are signed out everywhere."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void reset()}>
            Remove it
          </Button>
        </>
      }
    >
      {error && <Alert tone="error">{error}</Alert>}
    </Dialog>
  );
}

function DeactivateDialog({ account, onClose, onSaved }: { account: StaffAccount; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [warning, setWarning] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function deactivate(confirm: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      await staffApi.deactivate(account.id, confirm);
      toast(`${account.fullName} was deactivated and signed out`);
      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.body?.requiresConfirmation) setWarning(err.message);
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Deactivate ${account.fullName}?`}
      description="They can no longer sign in and are signed out immediately. Their past records and signatures stay unchanged. You can reactivate later."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void deactivate(!!warning)}>
            {warning ? 'Deactivate anyway' : 'Deactivate'}
          </Button>
        </>
      }
    >
      <div className="stack">
        {warning && <Alert tone="warning">{warning}</Alert>}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Dialog>
  );
}

/* ---------------- Audit log (clinical lead) ---------------- */
export function DoctorAuditPage() {
  const [tab, setTab] = useState<'log' | 'emergency' | 'performance' | 'ai' | 'system'>('log');
  return (
    <>
      <PageHeader
        eyebrow="Governance"
        title="Audit log"
        subtitle="Who did what and when. Entries never contain clinical text and cannot be edited or deleted. Opening this page is itself recorded."
        actions={
          <Segmented
            label="View"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'log', label: 'All activity' },
              { value: 'emergency', label: 'Emergency access' },
              { value: 'performance', label: 'Performance' },
              { value: 'ai', label: 'AI' },
              { value: 'system', label: 'System' },
            ]}
          />
        }
      />
      {tab === 'log' ? <AuditLogCard /> : tab === 'emergency' ? <EmergencyAccessCard /> : tab === 'ai' ? <AiProviderCard /> : tab === 'system' ? <SystemCard /> : <PerformanceCard />}
    </>
  );
}

function AuditLogCard() {
  const actions = useAsync(() => auditApi.actions(), []);
  const staff = useAsync(() => staffApi.list(), []);
  const [filters, setFilters] = useState<{ action?: string; who?: string; from?: string; to?: string }>({});
  const [pages, setPages] = useState<AuditItem[][]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const first = useAsync(async () => {
    const r = await auditApi.list(filters);
    setPages([r.items]);
    setNext(r.nextBefore);
    return r;
  }, [filters.action, filters.who, filters.from, filters.to]);

  async function more() {
    if (next === null) return;
    setLoadingMore(true);
    try {
      const r = await auditApi.list({ ...filters, before: next });
      setPages((p) => [...p, r.items]);
      setNext(r.nextBefore);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <Card padded={false}>
      <div className="card__body form-grid form-grid--4">
        <SelectField
          label="Person"
          placeholder="Everyone"
          value={filters.who ?? ''}
          onChange={(e) => setFilters({ ...filters, who: e.target.value || undefined })}
          options={(staff.data ?? []).map((s) => ({ value: s.id, label: s.fullName }))}
        />
        <SelectField
          label="Action"
          placeholder="All actions"
          value={filters.action ?? ''}
          onChange={(e) => setFilters({ ...filters, action: e.target.value || undefined })}
          options={(actions.data ?? []).map((a) => ({ value: a, label: a }))}
        />
        <TextField label="From" type="date" value={filters.from ?? ''} onChange={(e) => setFilters({ ...filters, from: e.target.value || undefined })} />
        <TextField label="To" type="date" value={filters.to ?? ''} onChange={(e) => setFilters({ ...filters, to: e.target.value || undefined })} />
      </div>
      <Async state={first} loadingLabel="Loading audit entries">
        {() => (
          <>
            <DataTable<AuditItem>
              caption="Audit entries, newest first"
              rows={pages.flat()}
              rowKey={(r) => String(r.id)}
              empty={<EmptyState compact bare icon="shield" title="No entries match these filters" />}
              columns={[
                { key: 'at', header: 'When', kind: 'time', render: (r) => when(r.at) },
                { key: 'who', header: 'Who', kind: 'primary', render: (r) => r.actorName ?? r.actorType },
                { key: 'action', header: 'Action', render: (r) => r.action },
                {
                  key: 'subject',
                  header: 'Subject',
                  render: (r) => (r.patientCode ? `Patient ${r.patientCode}` : r.staffName ? `Staff account · ${r.staffName}` : r.entityId ? `${r.entity} ${r.entityId.slice(0, 8)}` : r.entity),
                },
                { key: 'detail', header: 'Detail', render: (r) => r.detail ?? '' },
              ]}
            />
            {next !== null && (
              <div className="card__body">
                <Button variant="secondary" loading={loadingMore} onClick={() => void more()}>
                  Load older entries
                </Button>
              </div>
            )}
          </>
        )}
      </Async>
    </Card>
  );
}

function EmergencyAccessCard() {
  const state = useAsync(() => auditApi.emergencyAccess(), []);
  return (
    <Card title="Emergency (break-glass) access" subtitle="Doctors who opened a chart without a care relationship, with the reason they gave. Each grant lasts 4 hours." padded={false}>
      <Async state={state}>
        {(rows) => (
          <DataTable
            caption="Emergency access grants"
            rows={rows}
            rowKey={(r) => r.id}
            empty={<EmptyState compact bare icon="shield" title="No emergency access has been used" />}
            columns={[
              { key: 'when', header: 'Granted', kind: 'time', render: (r) => when(r.grantedAt) },
              { key: 'doctor', header: 'Doctor', kind: 'primary', render: (r) => r.doctorName },
              { key: 'patient', header: 'Patient', render: (r) => <Link to={`/doctor/patients/${r.patientId}`}>{`${r.patientName} · ${r.patientCode}`}</Link> },
              { key: 'reason', header: 'Reason', render: (r) => r.reason },
              { key: 'state', header: 'Status', render: (r) => (r.active ? <Badge tone="warning">Active</Badge> : <Badge tone="neutral">Expired</Badge>) },
            ]}
          />
        )}
      </Async>
    </Card>
  );
}

/** Which AI writes drafts and where the text goes. Changed only in the server's configuration. */
function AiProviderCard() {
  const state = useAsync(() => auditApi.ai(), []);
  return (
    <Async state={state} loadingLabel="Asking the AI provider" rows={3}>
      {(ai) => (
        <Card
          title="AI provider"
          subtitle="Set in the server’s configuration, not here. Every draft needs a dentist’s approval, whichever provider writes it."
          actions={
            <Button variant="secondary" size="sm" onClick={state.reload}>
              Check again
            </Button>
          }
        >
          <div className="stack stack--sm">
            <Summary
              items={[
                { label: 'Drafts and answers', value: ai.model },
                { label: 'Status', value: <Badge tone={ai.ok ? 'success' : 'warning'}>{ai.ok ? 'Ready' : 'Not available'}</Badge> },
                { label: 'Details', value: ai.message },
                { label: 'Voice input', value: `${ai.speech.model}, on this computer${ai.speech.ok ? '' : ' (not installed)'}` },
              ]}
            />
            {ai.external ? (
              <Alert tone="warning" title="Clinical text leaves the clinic">
                Text without names is sent to this outside service. Approval: {ai.approval}
              </Alert>
            ) : (
              <Alert tone="info" icon="shield" title="Nothing leaves this computer">
                {ai.server ? 'A separate AI server on this computer is used.' : 'The model runs inside the clinic’s own server.'}
              </Alert>
            )}
          </div>
        </Card>
      )}
    </Async>
  );
}

/** Is everything the clinic depends on set up and working? */
function SystemCard() {
  const state = useAsync(() => opsApi.status(), []);
  return (
    <Async state={state}>
      {(s) => (
        <Card
          title="System status"
          subtitle={`Version ${s.version ?? '—'} · ${s.environment}`}
          actions={
            <Button variant="secondary" size="sm" onClick={state.reload}>
              Check again
            </Button>
          }
        >
          <div className="stack">
            <ul className="list list--boxed">
              {s.checks.map((c) => (
                <li key={c.name} className="list__item">
                  <div>
                    <div className="list__title">{c.name}</div>
                    <div className="list__meta">{c.detail}</div>
                  </div>
                  <Badge tone={c.ok ? 'success' : 'warning'}>{c.ok ? 'Fine' : 'Needs attention'}</Badge>
                </li>
              ))}
            </ul>
            <Summary
              items={[
                { label: 'Last verified backup', value: s.lastBackup ? when(s.lastBackup) : 'Never' },
                { label: 'Database size', value: `${s.databaseMegabytes} MB` },
                { label: 'Emails waiting', value: s.emailsWaiting },
                { label: 'Emails given up', value: s.emailsFailed },
              ]}
            />
          </div>
        </Card>
      )}
    </Async>
  );
}

/** Server response times by endpoint since the API started — used to watch for slow screens (e.g. opening a visit). */
function PerformanceCard() {
  const state = useAsync(() => auditApi.performance(), []);
  return (
    <Async state={state}>
      {(p) => (
        <div className="stack">
          <Card
            title="Server response times"
            subtitle={`Since the API started (${when(p.since)}). Server time only, by endpoint; requests over ${p.slowThresholdMs / 1000} s count as slow. No patient details are kept.`}
            padded={false}
            actions={
              <Button variant="secondary" size="sm" onClick={state.reload}>
                Refresh
              </Button>
            }
          >
            <DataTable
              caption="Response times by endpoint"
              rows={p.routes}
              rowKey={(r) => r.route}
              empty={<EmptyState compact bare icon="activity" title="No requests recorded yet" />}
              columns={[
                { key: 'route', header: 'Endpoint', kind: 'primary', render: (r) => <code className="hash">{r.route}</code> },
                { key: 'count', header: 'Requests', render: (r) => r.count },
                { key: 'p50', header: 'Typical', render: (r) => `${r.p50} ms` },
                { key: 'p95', header: '95th percentile', render: (r) => (r.p95 >= p.slowThresholdMs ? <Badge tone="warning">{r.p95} ms</Badge> : `${r.p95} ms`) },
                { key: 'max', header: 'Slowest', render: (r) => `${r.max} ms` },
                { key: 'slow', header: 'Slow / errors', render: (r) => `${r.slow} / ${r.errors}` },
              ]}
            />
          </Card>
          <Card title="Recent slow requests" padded={false}>
            <DataTable
              caption="Recent slow requests"
              rows={p.recentSlow}
              rowKey={(r) => `${r.at}-${r.route}`}
              empty={<EmptyState compact bare icon="check" title="No slow requests" body={`Nothing has taken longer than ${p.slowThresholdMs / 1000} s.`} />}
              columns={[
                { key: 'at', header: 'When', kind: 'time', render: (r) => when(r.at) },
                { key: 'route', header: 'Endpoint', kind: 'primary', render: (r) => <code className="hash">{`${r.method} ${r.route}`}</code> },
                { key: 'status', header: 'Result', render: (r) => r.status },
                { key: 'ms', header: 'Time', render: (r) => `${r.ms} ms` },
              ]}
            />
          </Card>
        </div>
      )}
    </Async>
  );
}
