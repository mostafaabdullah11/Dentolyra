import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Thread, ThreadRow } from '../data/care';
import { mockApi, services } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

vi.mock('../features/plans/SignaturePad', () => ({
  SignaturePad: ({ onChange }: { onChange: (v: string | null) => void }) => (
    <button type="button" onClick={() => onChange('data:image/png;base64,AAAA')}>
      Draw the signature
    </button>
  ),
}));

const patient = { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', phone: '01000000101', dateOfBirth: '1997-06-14', email: null };
const row = (over: Partial<ThreadRow> = {}): ThreadRow => ({
  id: 't1', subject: 'Pain after the filling', to: 'Desk', patientId: 'p1', patientName: 'Maya Hassan', patientCode: 'P-1001', doctorName: null, lastMessageAt: '2026-12-02T07:00:00Z',
  waitingForClinic: true, unread: true, closed: false, preview: 'It hurts when I chew', ...over,
});
const thread = (over: Partial<Thread> = {}): Thread => ({
  id: 't1', subject: 'Pain after the filling', to: 'Desk', patientId: 'p1', patientName: 'Maya Hassan', patientCode: 'P-1001', doctorId: null, doctorName: null, closed: false, waitingForClinic: true, version: 3,
  messages: [{ id: 1, from: 'Patient', senderName: 'Maya Hassan', body: 'It hurts when I chew', sentAt: '2026-12-02T07:00:00Z' }], ...over,
});
const body = (calls: { method: string; url: string; body: unknown }[], key: string) => calls.find((c) => `${c.method} ${c.url}` === key)?.body;

describe('messages', () => {
  it('lets Reception read, answer and pass a medical question on to the dentist', async () => {
    const { calls } = mockApi({ 'GET /api/messages': [row()], 'GET /api/messages/t1': thread() });
    renderApp('/reception/messages', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: /Pain after the filling/ }));
    const list = await screen.findByRole('list', { name: 'Messages' });
    expect(within(list).getByText('It hurts when I chew')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Write a message.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.type(screen.getByLabelText('Your answer'), '  Please come at 10.  ');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(body(calls, 'POST /api/messages/t1/replies')).toEqual({ body: 'Please come at 10.' }));

    await userEvent.click(screen.getByRole('button', { name: /Pass on/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Pass on to a dentist' });
    await userEvent.selectOptions(await within(dialog).findByLabelText('Dentist'), 'd2');
    await userEvent.click(within(dialog).getByRole('button', { name: /^Pass on/ }));
    await waitFor(() => expect(body(calls, 'POST /api/messages/t1/pass-on')).toEqual({ doctorId: 'd2', version: 3 }));
  });

  it('keeps what was typed when sending fails', async () => {
    mockApi({ 'GET /api/messages': [row()], 'GET /api/messages/t1': thread(), 'POST /api/messages/t1/replies': () => jsonResponse({ title: 'Too many messages. Please wait.' }, 429) });
    renderApp('/doctor/messages?thread=t1', fakeSession('Doctor'));
    const box = await screen.findByLabelText('Your answer');
    await userEvent.type(box, 'Rinse with salt water');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/Too many messages|wait/i)).toBeInTheDocument();
    expect(box).toHaveValue('Rinse with salt water');
  });

  it('names the patient when the message was started from their page', async () => {
    const zeinab = { patient: { id: 'p9', code: 'P-1009', fullName: 'Zeinab Last', dateOfBirth: null, phone: null, email: null }, lastVisit: null, nextAppointment: null, emergencyAccessUntil: null };
    const byId = (url: URL) => (url.searchParams.get('q') === 'p9' ? [zeinab] : []);
    const { calls } = mockApi({ 'GET /api/doctor/patients': byId, 'POST /api/messages': { id: 't7' } });
    renderApp('/doctor/messages?to=p9', fakeSession('Doctor'));
    const dialog = await screen.findByRole('dialog', { name: 'New message' });
    expect(await within(dialog).findByText('Zeinab Last · P-1009')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/^Subject/), 'Your X-ray');
    await userEvent.type(within(dialog).getByLabelText(/^Message/), 'It is ready.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(body(calls, 'POST /api/messages')).toMatchObject({ patientId: 'p9', subject: 'Your X-ray', body: 'It is ready.' }));
  });

  it('warns patients that messages are not for emergencies and sends to the chosen dentist', async () => {
    const { calls } = mockApi({ 'GET /api/portal/messages': { doctors: [{ id: 'd1', name: 'Dr. Layla Ahmed' }], threads: [] }, 'POST /api/portal/messages': { id: 't9' }, 'GET /api/portal/messages/t9': thread({ id: 't9', to: 'Doctor', doctorName: 'Dr. Layla Ahmed' }) });
    renderApp('/patient/messages', fakeSession('Patient'));
    expect(await screen.findByText('Not for emergencies')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /new message|write/i }));
    const dialog = await screen.findByRole('dialog', { name: 'New message' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Who should read it?'), 'd1');
    await userEvent.type(within(dialog).getByLabelText(/^Subject/), 'My tooth');
    await userEvent.type(within(dialog).getByLabelText(/^Message/), 'Is this normal?');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(body(calls, 'POST /api/portal/messages')).toMatchObject({ patientId: 'p1', to: 'Doctor', doctorId: 'd1', subject: 'My tooth', body: 'Is this normal?' }));
  });
});

describe('forms before the visit', () => {
  it('sends the health answers, including a medicine that was typed but not added', async () => {
    const { calls } = mockApi({ 'GET /api/portal/forms': { toDo: [{ id: 'f1', kind: 'Health', title: null, titleArabic: null, askedOn: '2026-12-01' }], done: [] }, 'POST /api/portal/forms/health': { id: 'f1' } });
    renderApp('/patient/forms', fakeSession('Patient'));
    await userEvent.click(await screen.findByRole('button', { name: 'Fill in' }));
    const group = (name: RegExp) => within(screen.getByRole('radiogroup', { name }));
    await userEvent.click(group(/Any allergies/).getByRole('radio', { name: 'No' }));
    await userEvent.click(group(/thins the blood/).getByRole('radio', { name: 'Yes' }));
    await userEvent.click(group(/Pregnant/).getByRole('radio', { name: 'No' }));
    await userEvent.click(group(/Smoking/).getByRole('radio', { name: 'Never' }));
    await userEvent.type(screen.getByLabelText(/^Medicines taken now/), 'Warfarin');
    await userEvent.click(screen.getByRole('checkbox', { name: /answers are correct/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Send to my dentist' }));
    await waitFor(() =>
      expect(body(calls, 'POST /api/portal/forms/health')).toMatchObject({ formId: 'f1', patientId: 'p1', confirmed: true, signerName: 'Maya Hassan', answers: { allergyStatus: 'None', medicines: ['Warfarin'], bloodThinners: 'Yes', pregnant: 'No', smoking: 'Never' } }),
    );
  });

  it('shows the answer that the server refused next to its question', async () => {
    mockApi({ 'POST /api/portal/forms/health': () => jsonResponse({ title: 'Check the form', errors: { allergyStatus: ['Say whether there are allergies.'] } }, 400) });
    renderApp('/patient/forms', fakeSession('Patient'));
    await userEvent.click(await screen.findByRole('button', { name: 'Update my health answers' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send to my dentist' }));
    expect(await screen.findByText('Say whether there are allergies.')).toBeInTheDocument();
  });

  it('signs a consent form only after reading, agreeing and signing', async () => {
    const form = {
      id: 'f2', kind: 'Consent', patientId: 'p1', patientName: 'Maya Hassan', version: 1, consent: { title: 'Consent to treatment', body: 'I agree to be treated.', titleArabic: 'موافقة', bodyArabic: 'أوافق على العلاج.', version: 1, sample: true },
      answers: null, signerName: null, signerRelationship: null, signature: null, language: null, sentAt: null, withdrawnAt: null, reviewedAt: null, reviewedBy: null, outcome: null, unchanged: null,
    };
    const { calls } = mockApi({ 'GET /api/portal/forms': { toDo: [{ id: 'f2', kind: 'Consent', title: 'Consent to treatment', titleArabic: 'موافقة', askedOn: '2026-12-01' }], done: [] }, 'GET /api/portal/forms/f2': form, 'POST /api/portal/forms/f2/sign': { id: 'f2' } });
    renderApp('/patient/forms', fakeSession('Patient'));
    await userEvent.click(await screen.findByRole('button', { name: 'Read and sign' }));
    expect(await screen.findByText(/Sample text for demonstration/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign' }));
    expect(await screen.findByText('Tick the box to say that you read and agree.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /I have read this text/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign' }));
    expect(await screen.findByText('Sign in the box.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    // The language that is signed is the one on the screen.
    await userEvent.click(screen.getByRole('button', { name: 'العربية', pressed: false }));
    expect(screen.getByRole('region', { name: 'Text of the form' })).toHaveTextContent('أوافق على العلاج.');
    await userEvent.click(screen.getByRole('button', { name: 'Draw the signature' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign' }));
    await waitFor(() => expect(body(calls, 'POST /api/portal/forms/f2/sign')).toEqual({ signerName: 'Maya Hassan', signature: 'data:image/png;base64,AAAA', language: 'ar', agreed: true }));
  });
});

describe('two-step sign-in', () => {
  it('asks for the code after the password and accepts a recovery code instead', async () => {
    const doctor = fakeSession('Doctor');
    const { calls } = mockApi({ 'POST /api/auth/staff/login': { twoStep: true, ticket: 'k1' }, 'POST /api/auth/staff/login/code': doctor });
    const { router } = renderApp('/sign-in', null);
    await userEvent.type(await screen.findByLabelText(/^Email|^Work email/), 'layla.ahmed@dentalclinic.test');
    await userEvent.type(screen.getByLabelText(/^Password/), 'secret-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await userEvent.type(await screen.findByLabelText('6-digit code'), '12ab3');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter the 6 digits from your app.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'I do not have my phone' }));
    await userEvent.type(screen.getByLabelText('Recovery code'), 'ABCD-EFGH-JKLM');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/doctor'));
    expect(body(calls, 'POST /api/auth/staff/login/code')).toEqual({ ticket: 'k1', code: 'ABCD-EFGH-JKLM' });
  });

  it('shows the recovery codes once and only finishes when they are saved', async () => {
    const session = fakeSession('Doctor');
    mockApi({ 'POST /api/auth/staff/two-step/start': { key: 'ABCD EFGH', uri: 'otpauth://totp/x?secret=ABCDEFGH' }, 'POST /api/auth/staff/two-step/enable': { recoveryCodes: ['AAAA-BBBB-CCCC', 'DDDD-EEEE-FFFF'], session } });
    renderApp('/doctor/account', session);
    await userEvent.click(await screen.findByRole('button', { name: 'Set up' }));
    await userEvent.type(screen.getByLabelText(/^Your password/), 'secret-password');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('ABCD EFGH')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn on' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/^Code shown by the app/), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(within(await screen.findByRole('list', { name: 'Recovery codes' })).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /printed or written/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('AAAA-BBBB-CCCC')).not.toBeInTheDocument();
  });

  it('keeps an account that must set it up out of the workspace', async () => {
    mockApi();
    const s = fakeSession('Doctor');
    renderApp('/doctor/patients', { ...s, user: { ...s.user, mustSetUpTwoStep: true } });
    expect(await screen.findByRole('heading', { name: 'Set up two-step sign-in' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: /Doctor workspace/ })).not.toBeInTheDocument();
  });
});

describe('portal access, chairs and visit types', () => {
  it('links a carer only after the ID check, with an end date', async () => {
    const { calls } = mockApi({ 'GET /api/patients': [{ patient, lastBooking: null }], 'GET /api/patients/p1': { patient, appointments: [], portalLinks: [], age: 82 }, 'POST /api/patients/p1/portal-links': { id: 'l1' } });
    renderApp('/reception/patients', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'View Maya Hassan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Patient profile' });
    await userEvent.type(await within(dialog).findByLabelText('Portal email'), 'carer@example.test');
    await userEvent.selectOptions(within(dialog).getByLabelText('Relationship'), 'Carer');
    await userEvent.type(within(dialog).getByLabelText(/^Name on this person/), 'Samir Hassan');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Link portal access' }));
    expect(await within(dialog).findByText(/Confirm that you checked/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /I checked this person/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Link portal access' }));
    await waitFor(() => expect(body(calls, 'POST /api/patients/p1/portal-links')).toMatchObject({ email: 'carer@example.test', relationship: 'Carer', personName: 'Samir Hassan', identityConfirmed: true }));
  });

  it('adds a chair and reports coming bookings that have none', async () => {
    const { calls } = mockApi({ 'GET /api/manage/branches': [{ id: 'b1', name: 'Main clinic', active: true, version: 1 }], 'POST /api/manage/chairs': { id: 'c1', bookingsWithoutChair: 2 } });
    renderApp('/manager/settings?tab=chairs', fakeSession('Manager'));
    await userEvent.click(await screen.findByRole('button', { name: 'Add chair' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add chair' });
    await within(dialog).findByRole('option', { name: 'Main clinic' });
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Chair 1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/2 coming bookings have no free chair\. Move them or add a chair\./)).toBeInTheDocument();
    expect(body(calls, 'POST /api/manage/chairs')).toMatchObject({ name: 'Chair 1', branchId: 'b1', active: true });
  });

  it('changes the length of a visit type', async () => {
    const { calls } = mockApi({ 'PUT /api/services/s2': { ...services[1], durationMinutes: 90, active: true, sortOrder: 1 } });
    renderApp('/doctor/schedule', fakeSession('Doctor', true));
    await userEvent.click(await screen.findByRole('button', { name: 'Change Filling' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change Filling' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Duration'), '90');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body(calls, 'PUT /api/services/s2')).toMatchObject({ name: 'Filling', durationMinutes: 90, active: true }));
  });
});
