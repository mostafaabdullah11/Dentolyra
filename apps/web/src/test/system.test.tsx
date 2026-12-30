import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

const status = {
  version: '1.0.0', environment: 'Production', databaseMegabytes: 14, lastBackup: '2026-12-29T07:00:00Z', backupFolder: 'C:\\Clinic\\Backups', recoveryKeysSaved: false, emailsWaiting: 2, emailsFailed: 0, firstSteps: null,
  checks: [
    { name: 'Email', ok: false, detail: 'Not connected: patients cannot sign in and nobody gets reminders.' },
    { name: 'Demo data', ok: true, detail: 'None.' },
  ],
};
const none = { managed: false, available: true, working: false, problem: null, address: null, connectedAt: null, connectedBy: null, signInEmail: 'lead@clinic.eg' };
const connected = { ...none, working: true, address: 'our.clinic@gmail.com', connectedAt: '2026-12-29T09:00:00Z', connectedBy: 'Dr. Layla Ahmed' };
const lead = fakeSession('Doctor', true);
const open = (answers: Parameters<typeof mockApi>[0]) => {
  const { calls } = mockApi({ 'GET /api/ops/status': status, 'GET /api/ops/email': none, 'GET /api/ops/demo-data': { present: false }, ...answers });
  return { calls, ...renderApp('/doctor/system', lead) };
};
const card = async (name: string) => (await screen.findByRole('heading', { name })).closest('section')!;

afterEach(() => vi.unstubAllGlobals());

describe('System page of the clinical lead', () => {
  it('connects the clinic’s Gmail address and never keeps the app password on screen', async () => {
    let state: object = none;
    let answer: unknown = jsonResponse({ errors: { appPassword: ['Google did not accept this address with this app password. Check both, or create a new app password.'] } }, 400);
    const { calls } = open({ 'GET /api/ops/email': () => state, 'PUT /api/ops/email': () => answer });
    const email = within(await card('Clinic email'));
    expect(email.getByText('Not connected')).toBeInTheDocument();
    expect(email.getByRole('link', { name: /app passwords/ })).toHaveAttribute('href', 'https://myaccount.google.com/apppasswords');
    const connect = email.getByRole('button', { name: 'Connect and send a test message' });
    expect(connect).toBeDisabled();

    await userEvent.type(email.getByLabelText(/^Gmail address/), 'our.clinic@gmail.com');
    // The browser's password manager looks for an address next to the password: it finds this one and leaves the Gmail field alone.
    expect(document.querySelector('#email input[autocomplete="username"]')).toHaveValue('lead@clinic.eg');
    const secret = email.getByLabelText(/^App password/);
    expect(secret).toHaveAttribute('type', 'password'); // it must not show on a screenshot
    await userEvent.type(secret, 'abcd efgh ijkl mnop');
    await userEvent.type(email.getByLabelText(/^Your Dentolyra password/), 'my-own-password-1');
    await userEvent.click(connect);
    expect(await email.findByText(/Google did not accept this address/)).toBeInTheDocument();

    state = connected;
    answer = connected;
    await userEvent.click(connect);
    expect(await screen.findByText('Connected. A test message was sent to our.clinic@gmail.com.')).toBeInTheDocument();
    expect(await email.findByText('our.clinic@gmail.com')).toBeInTheDocument();
    expect(email.queryByLabelText(/^App password/)).not.toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({ address: 'our.clinic@gmail.com', appPassword: 'abcd efgh ijkl mnop', password: 'my-own-password-1' });
  });

  it('says why a connected address stopped working, and offers to connect it again', async () => {
    const problem = 'Google no longer accepts the saved app password. This happens when the Google password is changed. Create a new app password and connect the address again.';
    open({ 'GET /api/ops/email': { ...connected, working: false, problem } });
    const email = within(await card('Clinic email'));
    expect(email.getByRole('alert')).toHaveTextContent('Emails are not going out');
    expect(email.getByText(problem)).toBeInTheDocument();
    await userEvent.click(email.getByRole('button', { name: 'Connect again' }));
    expect(email.getByLabelText(/^Gmail address/)).toHaveValue('our.clinic@gmail.com');
    await userEvent.click(email.getByRole('button', { name: 'Cancel' }));
    expect(email.getByRole('button', { name: 'Send a test message' })).toBeInTheDocument();
  });

  it('disconnects only after saying what stops', async () => {
    let state: object = connected;
    const { calls } = open({
      'GET /api/ops/email': () => state,
      'DELETE /api/ops/email': () => {
        state = none;
        return new Response(null, { status: 204 });
      },
    });
    const email = within(await card('Clinic email'));
    await userEvent.click(email.getByRole('button', { name: 'Disconnect' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Patients cannot sign in and nobody gets appointment emails/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(dialog.getByRole('button', { name: 'Disconnect' }));
    expect(await email.findByLabelText(/^Gmail address/)).toHaveValue('');
  });

  it('leaves an address alone that belongs to the server’s configuration', async () => {
    open({ 'GET /api/ops/email': { ...none, managed: true, working: true } });
    const email = within(await card('Clinic email'));
    expect(email.getByText(/part of the server’s configuration/)).toBeInTheDocument();
    expect(email.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows the checks and makes a backup now', async () => {
    const { calls } = open({ 'POST /api/ops/backup': { file: 'dental-clinic-20261229-1000.dcbak' } });
    expect(within(await card('System status')).getByText('Not connected: patients cannot sign in and nobody gets reminders.')).toBeInTheDocument();
    const backups = within(await card('Backups'));
    expect(backups.getByText('C:\\Clinic\\Backups')).toBeInTheDocument();
    await userEvent.click(backups.getByRole('button', { name: 'Back up now' }));
    expect(await screen.findByText('The backup was made, restored and compared.')).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('/api/ops/status')).length).toBeGreaterThan(1); // the time of the last backup is read again
  });

  it('hands out the recovery keys as a file, only for the own password', async () => {
    let refused = true;
    const saved: Blob[] = [];
    const names: string[] = [];
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: (b: Blob) => (saved.push(b), 'blob:keys'), revokeObjectURL: () => undefined }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    open({
      'POST /api/ops/recovery-keys': () =>
        refused ? jsonResponse({ errors: { password: ['The password is incorrect.'] } }, 400) : { name: 'Dentolyra recovery keys 2026-12-29.txt', text: 'backup-passphrase = x' },
    });
    await userEvent.click(within(await card('Backups')).getByRole('button', { name: 'Save the recovery keys' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Your password'), 'my-own-password-1');
    await userEvent.click(dialog.getByRole('button', { name: 'Save the file' }));
    expect(await dialog.findByText('The password is incorrect.')).toBeInTheDocument();
    expect(saved).toHaveLength(0);
    refused = false;
    await userEvent.click(dialog.getByRole('button', { name: 'Save the file' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(names).toEqual(['Dentolyra recovery keys 2026-12-29.txt']);
    expect(saved).toHaveLength(1);
    click.mockRestore();
  });

  it('tells a new clinic what only it can decide', async () => {
    open({ 'GET /api/ops/status': { ...status, firstSteps: { contact: false, prices: false, forms: false, team: true } } });
    const steps = within(await card('Before your first patient'));
    expect(steps.getByRole('link', { name: /Address and phone.*Not yet/ })).toHaveAttribute('href', '/doctor/settings?tab=branches');
    expect(steps.getByRole('link', { name: /Price list.*Not yet/ })).toHaveAttribute('href', '/doctor/settings');
    expect(steps.getByRole('link', { name: /Your team.*Done/ })).toHaveAttribute('href', '/doctor/team');
  });

  const demo = { present: true, ready: true, patients: 8, appointments: 18, staff: 5, addedPatients: 0, addedAppointments: 3, addedStaff: 0 };

  it('removes the demo only with the own password and on purpose, then opens the page of the first account', async () => {
    let live = false;
    const clinic = { today: '2026-12-29', now: new Date().toISOString(), timeZone: 'Africa/Cairo', slotMinutes: 30 };
    let refused = true;
    const { calls, router } = open({
      'GET /api/ops/demo-data': demo,
      'GET /api/public/clinic': () => ({ ...clinic, demo: !live, setup: live }),
      'POST /api/ops/go-live': () => {
        if (refused) return jsonResponse({ errors: { password: ['The password is incorrect.'] } }, 400);
        live = true;
        return { backup: 'dental-clinic-20261229-1000.dcbak' };
      },
    });
    await userEvent.click(within(await card('This is still the demo clinic')).getByRole('button', { name: 'Start with real data' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Appointments: 3. These are deleted as well.')).toBeInTheDocument(); // bookings somebody made since
    const start = dialog.getByRole('button', { name: 'Delete the demo and start' });
    await userEvent.type(dialog.getByLabelText('Your password'), 'my-own-password-1');
    expect(start).toBeDisabled();
    await userEvent.click(dialog.getByRole('checkbox'));
    await userEvent.click(start);
    expect(await dialog.findByText('The password is incorrect.')).toBeInTheDocument();
    refused = false;
    await userEvent.click(start);
    expect(await screen.findByRole('heading', { name: 'Open your clinic' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/setup');
    expect(calls.filter((c) => c.url.endsWith('/go-live')).at(-1)!.body).toEqual({ password: 'my-own-password-1', understood: true });
  });

  it('does not offer it on a server that cannot make the backup first', async () => {
    open({ 'GET /api/ops/demo-data': { ...demo, ready: false } });
    const box = within(await card('This is still the demo clinic'));
    expect(box.queryByRole('button')).not.toBeInTheDocument();
    expect(box.getByText(/Start the clinic with start-clinic on its own computer/)).toBeInTheDocument();
  });

  it('is in the menu of the clinical lead only', async () => {
    open({});
    expect(within(await screen.findByRole('complementary', { name: 'Doctor workspace' })).getByRole('link', { name: 'System' })).toHaveAttribute('href', '/doctor/system');
  });

  it('warns the lead from every page when the clinic itself has a problem', async () => {
    mockApi({ 'GET /api/doctor/alerts': { patients: [], unsigned: [], forms: [], clinic: [{ title: 'Backup', detail: 'The last backup did not work. Earlier ones are still there; the reason is in the server\'s log.' }] } });
    renderApp('/doctor/patients', lead);
    await userEvent.click(await screen.findByRole('button', { name: 'Alerts: 1' }));
    const line = within(screen.getByRole('dialog', { name: 'Alerts' })).getByRole('link', { name: /The last backup did not work/ });
    expect(line).toHaveAttribute('href', '/doctor/system');
  });
});

describe('First account of an empty clinic', () => {
  const clinic = (setup: boolean) => ({ today: '2026-12-29', now: new Date().toISOString(), timeZone: 'Africa/Cairo', slotMinutes: 30, setup });

  it('checks the entries, creates the account and opens the system page', async () => {
    const { calls } = mockApi({ 'GET /api/public/clinic': clinic(true), 'GET /api/ops/status': status, 'GET /api/ops/email': none, 'GET /api/ops/demo-data': { present: false }, 'POST /api/setup': lead });
    const { router } = renderApp('/setup', null);
    const create = await screen.findByRole('button', { name: 'Create my account' });
    await userEvent.type(screen.getByLabelText(/^Full name/), 'Dr. First Owner');
    await userEvent.type(screen.getByLabelText(/^Email address/), 'owner@clinic.eg');
    await userEvent.type(screen.getByLabelText(/^Password/), 'a-long-own-passphrase-7');
    await userEvent.type(screen.getByLabelText(/^Repeat password/), 'something-else-7');
    await userEvent.click(create);
    expect(screen.getByText('Enter the specialty.')).toBeInTheDocument();
    expect(screen.getByText('The two passwords do not match.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.type(screen.getByLabelText(/^Specialty/), 'General Dentistry');
    await userEvent.clear(screen.getByLabelText(/^Repeat password/));
    await userEvent.type(screen.getByLabelText(/^Repeat password/), 'a-long-own-passphrase-7');
    await userEvent.click(create);
    await waitFor(() => expect(router.state.location.pathname).toBe('/doctor/system'));
    expect(calls.find((c) => c.url.endsWith('/api/setup'))!.body).toEqual({ fullName: 'Dr. First Owner', email: 'owner@clinic.eg', specialty: 'General Dentistry', password: 'a-long-own-passphrase-7' });
  });

  it('is not there once the clinic has accounts', async () => {
    mockApi({ 'GET /api/public/clinic': clinic(false) });
    const { router } = renderApp('/setup', null);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/sign-in');
  });
});
