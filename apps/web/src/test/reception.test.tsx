import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, formatDay, todayIso, weekOf } from '../data/dates';
import type { Appointment } from '../data/model';
import { resetReferenceCache } from '../data/useReference';
import { deskOrder, minutesLate, placeInLine, waitingInOrder, waitLine } from '../features/reception/queue';
import { appt, emptyDraftPayload, mockApi, visitDetail } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

beforeEach(() => resetReferenceCache());

/** Half a minute past the full minute: exactly on it, a clock that lags a few milliseconds would read one minute less. */
const minutesAgo = (m: number) => new Date(Date.now() - (m + 0.5) * 60_000).toISOString();
/** An appointment of today that started `m` minutes ago (negative = still to come). */
const today = (m: number, over: Partial<Appointment> = {}) => appt({ date: todayIso(), startsAt: minutesAgo(m), ...over });
const confirmed = (p: string, over: Partial<Appointment> = {}) => today(0, { id: p, patientId: p, patientName: p, ...over });
const emptySchedule = { needsMoving: [], nextVisits: [], notClosed: [], waitlist: [] };

describe('waiting queue rules', () => {
  const now = new Date('2026-12-02T08:00:00Z'); // 10:00 clinic time
  const at = (time: string) => new Date(`2026-12-02T${time}:00+02:00`).toISOString();
  const a = (id: string, time: string, over: Partial<Appointment> = {}) => appt({ id, time, startsAt: at(time), ...over });

  it('orders by the moment a patient is both due and here; "see first" wins', () => {
    const early = a('early', '10:30', { status: 'CheckedIn', checkedInAt: at('09:00') }); // came early: waits for their time
    const onTime = a('onTime', '09:30', { status: 'CheckedIn', checkedInAt: at('09:25') });
    const late = a('late', '09:00', { status: 'CheckedIn', checkedInAt: at('09:40') }); // came after the next patient was due
    const urgent = a('urgent', '11:00', { status: 'CheckedIn', checkedInAt: at('09:59'), urgent: true });
    const all = [early, late, onTime];
    expect(waitingInOrder(all).map((x) => x.id)).toEqual(['onTime', 'late', 'early']);
    expect(waitingInOrder([...all, urgent])[0]!.id).toBe('urgent');
    expect(placeInLine(late, all)).toBe(2);
    expect(placeInLine({ ...late, doctorId: 'd2' }, all)).toBeUndefined(); // another doctor's line
  });

  it('says how late or how long, and stays quiet about old days', () => {
    expect(minutesLate(a('x', '09:57'), now)).toBe(0);
    expect(waitLine(a('x', '09:40'), [], now)).toBe('20 min late');
    expect(waitLine(a('x', '10:10', { arrivalReportedAt: at('09:55') }), [], now)).toBe('Says they are here');
    const w = a('x', '09:00', { status: 'CheckedIn', checkedInAt: at('09:15') });
    expect(waitLine(w, [w], now)).toBe('Next · waiting 45 min · came 15 min late');
    const fresh = a('y', '10:00', { status: 'CheckedIn', checkedInAt: at('10:00') });
    expect(waitLine(fresh, [fresh], now)).toBe('Next · waiting under 1 min'); // not "waiting 0 min"
    expect(waitLine(a('z', '10:00', { status: 'WithDoctor', checkedInAt: at('09:55'), withDoctorAt: at('10:00') }), [], now)).toBe('Just sent to doctor');
    const sent = a('z', '09:30', { status: 'WithDoctor', checkedInAt: at('09:25'), withDoctorAt: at('09:35') });
    expect(waitLine(sent, [], now)).toBe('Sent to doctor 25 min ago');
    expect(waitLine({ ...sent, visitStatus: 'Draft' }, [], now)).toBe('For 25 min');
    expect(waitLine(appt({ date: '2026-12-01', startsAt: '2026-12-01T07:00:00Z' }), [], now)).toBe('');
  });

  it('puts people standing at the desk first and leaves out finished visits', () => {
    const list = [
      a('done', '09:00', { status: 'Completed' }),
      a('missed', '09:00', { status: 'NoShow' }),
      a('expected', '10:30'),
      a('here', '11:00', { arrivalReportedAt: at('09:58') }),
      a('waiting', '09:30', { status: 'CheckedIn', checkedInAt: at('09:30') }),
      a('inside', '09:00', { status: 'WithDoctor' }),
    ];
    expect(deskOrder(list).map((x) => x.id)).toEqual(['here', 'waiting', 'inside', 'expected', 'missed']);
  });
});

describe('check-in desk', () => {
  it('offers a no-show for a late patient, and "arrived late" afterwards', async () => {
    const { calls } = mockApi({
      'GET /api/appointments': [confirmed('Late Patient', { startsAt: minutesAgo(20) }), confirmed('On Time'), confirmed('Missed Patient', { status: 'NoShow', startsAt: minutesAgo(60), version: 4 })],
      'POST /api/appointments/Late Patient/no-show': appt({ status: 'NoShow' }),
    });
    renderApp('/reception/check-in', fakeSession('Reception'));
    const late = await screen.findByRole('row', { name: /late patient/i });
    expect(within(late).getByText('20 min late')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /on time/i })).queryByRole('button', { name: 'No-show' })).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('row', { name: /missed patient/i })).getByRole('button', { name: 'Arrived late' }));
    await waitFor(() => expect(calls.find((c) => c.url.includes('Missed%20Patient/check-in'))?.body).toMatchObject({ version: 4 }));
  });

  it('an appointment of another day cannot be checked in', async () => {
    const tomorrow = addDays(todayIso(), 1);
    mockApi({ 'GET /api/appointments': [appt({ date: tomorrow, startsAt: minutesAgo(-1440) })], 'GET /api/appointments/a1': { appointment: appt({ date: tomorrow, startsAt: minutesAgo(-1440) }), events: [] } });
    renderApp('/reception/calendar', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: /Maya Hassan/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Appointment details' });
    expect(within(dialog).queryByRole('button', { name: /check in/i })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Wants an earlier time' })).toBeInTheDocument();
  });

  it('a failed step says why and reloads the list', async () => {
    const { calls } = mockApi({
      'GET /api/appointments': [confirmed('p1', { patientName: 'Maya Hassan', status: 'CheckedIn', checkedInAt: minutesAgo(3) })],
      'POST /api/appointments/p1/send-to-doctor': () => jsonResponse({ title: 'Changed by someone else', detail: 'Someone else changed this appointment. Refresh and try again.' }, 409),
    });
    renderApp('/reception/check-in', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'Send to doctor' }));
    expect(await screen.findByText(/someone else changed this appointment/i)).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.url.startsWith('/api/appointments?')).length).toBeGreaterThan(1));
  });

  it('finds a booking by reference', async () => {
    mockApi({ 'GET /api/appointments': [confirmed('Maya Hassan', { reference: 'A-AAA111' }), confirmed('Karim Adel', { reference: 'A-BBB222' })] });
    renderApp('/reception/check-in', fakeSession('Reception'));
    await screen.findByRole('row', { name: /karim adel/i });
    await userEvent.type(screen.getByLabelText('Find a booking'), 'bbb2');
    expect(screen.queryByRole('row', { name: /maya hassan/i })).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /karim adel/i })).toBeInTheDocument();
  });

  it('"Ready to leave": books the requested next visit and closes the visit in one go', async () => {
    const left = today(60, { id: 'a9', status: 'Completed', patientName: 'Maya Hassan', nextVisitDays: 14, version: 6 });
    let gone = false;
    const { calls } = mockApi({
      'GET /api/appointments': [left],
      'GET /api/reception/departures': () => (gone ? [] : [{ appointment: left, next: null }]),
      'GET /api/patients': [{ patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: null, phone: '01000000101', email: null }, lastBooking: null }],
      'GET /api/public/slots': (url: URL) => ({ date: url.searchParams.get('date'), times: ['09:00', '09:30'], next: [] }),
      'POST /api/appointments': () => jsonResponse(appt({ id: 'a10', date: addDays(todayIso(), 14) }), 201),
      'POST /api/appointments/a9/check-out': () => {
        gone = true;
        return left;
      },
    });
    renderApp('/reception/check-in', fakeSession('Reception'));
    const list = await screen.findByRole('list', { name: 'Ready to leave' });
    expect(within(list).getByText(/wants to see the patient again in 2 weeks/)).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Book next visit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book an appointment' });
    await userEvent.click(await within(dialog).findByRole('radio', { name: /9:30/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm appointment' }));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/appointments/a9/check-out')?.body).toEqual({ version: 6 }));
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/appointments')!.body).toMatchObject({ patientId: 'p1', date: addDays(todayIso(), 14), time: '09:30' });
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Ready to leave' })).not.toBeInTheDocument());
  });
});

describe('booking and time off', () => {
  it('asks for times that fit the visit, and a full day offers the next free time', async () => {
    const day = addDays(todayIso(), 3);
    const { calls } = mockApi({
      'GET /api/patients': [{ patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: null, phone: '01000000101', email: null }, lastBooking: null }],
      'GET /api/public/slots': (url: URL) =>
        url.searchParams.get('date') === day ? { date: day, times: ['11:00'], next: [] } : { date: url.searchParams.get('date'), times: [], next: [{ date: day, time: '11:00' }] },
      'POST /api/appointments': () => jsonResponse(appt({ date: day, time: '11:00' }), 201),
    });
    renderApp('/reception', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'Book appointment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book an appointment' });
    await userEvent.selectOptions(await within(dialog).findByLabelText(/^Patient/), 'p1');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Doctor/), 'd1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Service'), 's2');
    await waitFor(() => expect(calls.some((c) => c.url.startsWith('/api/public/slots') && c.url.includes('minutes=60'))).toBe(true));
    await userEvent.click(await within(dialog).findByRole('button', { name: `${formatDay(day)} · 11:00 AM` }));
    expect(await within(dialog).findByRole('radio', { name: /11:00/ })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm appointment' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ doctorId: 'd1', serviceId: 's2', date: day, time: '11:00' }));
  });

  it('always shows whom the visit is for, also in a clinic with more patients than the list holds', async () => {
    const person = (id: string, fullName: string) => ({ patient: { id, code: `P-${id}`, fullName, dateOfBirth: null, phone: '01000000101', email: null }, lastBooking: null });
    const all = [...Array.from({ length: 60 }, (_, i) => person(`a${i}`, `Aya Number ${i}`)), person('z1', 'Zeinab Last')];
    const { calls } = mockApi({
      // Like the server: the first fifty names, or one patient by id.
      'GET /api/patients': (url: URL) => {
        const q = (url.searchParams.get('q') ?? '').toLowerCase();
        return all.filter((r) => r.patient.id === q || r.patient.fullName.toLowerCase().includes(q)).slice(0, 50);
      },
      'GET /api/public/slots': (url: URL) => ({ date: url.searchParams.get('date'), times: ['11:00'], next: [] }),
      'POST /api/appointments': () => jsonResponse(appt(), 201),
    });
    renderApp('/reception/patients', fakeSession('Reception'));
    await userEvent.type(await screen.findByLabelText('Search patients'), 'zein');
    await userEvent.click(await screen.findByRole('button', { name: 'Book for Zeinab Last' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book an appointment' });
    await waitFor(() => expect(within(dialog).getByLabelText(/^Patient/)).toHaveDisplayValue(/Zeinab Last/));
    // Looking for somebody else does not hide the chosen one.
    await userEvent.type(within(dialog).getByLabelText('Find patient'), 'Number 57');
    await within(dialog).findByRole('option', { name: /Aya Number 57/ });
    expect(within(dialog).getByLabelText(/^Patient/)).toHaveDisplayValue(/Zeinab Last/);
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Patient/), 'a57');
    await userEvent.clear(within(dialog).getByLabelText('Find patient'));
    await within(dialog).findByRole('option', { name: /Aya Number 1 / });
    expect(within(dialog).getByLabelText(/^Patient/)).toHaveDisplayValue(/Aya Number 57/);
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Doctor/), 'd1');
    await userEvent.click(await within(dialog).findByRole('radio', { name: /11:00/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm appointment' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ patientId: 'a57', doctorId: 'd1' }));
  });

  it('Reception closes the clinic for a day and is told how many bookings need a new time', async () => {
    const { calls } = mockApi({ 'POST /api/time-off': () => jsonResponse({ timeOff: { id: 't1' }, needMoving: 2 }, 201) });
    renderApp('/reception/calendar', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'Time off' }));
    const dialog = await screen.findByRole('dialog', { name: 'Time off & closures' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Block this time' }));
    expect(within(dialog).getByText('Choose a doctor or the whole clinic.')).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText(/who is away/i), 'clinic');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Block this time' }));
    expect(await within(dialog).findByText('2 booked appointments need a new time')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ wholeClinic: true, from: todayIso(), to: todayIso() });
  });

  it('follow-ups list calls with one next step each, and books an offered time', async () => {
    const day = addDays(todayIso(), 2);
    const { calls } = mockApi({
      'GET /api/reception/follow-ups': {
        unlinkedBookings: [], rebook: [], referrals: [],
        schedule: {
          ...emptySchedule,
          needsMoving: [{ appointment: appt({ date: day }), phone: '01000000101', problem: 'The doctor is away' }],
          waitlist: [{ id: 'w1', patientId: 'p2', patientName: 'Karim Adel', patientCode: 'P-1002', phone: '01000000102', serviceName: 'Filling', doctorName: null, note: null, current: null, offer: { doctorId: 'd2', doctorName: 'Dr. Omar Ali', date: day, time: '12:00' } }],
        },
      },
      'POST /api/reception/waitlist/w1/book': () => jsonResponse(appt(), 201),
    });
    renderApp('/reception/follow-ups', fakeSession('Reception'));
    const moving = await screen.findByRole('list', { name: 'Appointments that need a new time' });
    expect(within(moving).getByText(/The doctor is away/)).toBeInTheDocument();
    expect(screen.queryByText('Next visits to book')).not.toBeInTheDocument(); // empty lists stay hidden
    await userEvent.click(within(screen.getByRole('list', { name: 'Waiting list' })).getByRole('button', { name: 'Book this time' }));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/reception/waitlist/w1/book')?.body).toMatchObject({ doctorId: 'd2', date: day, time: '12:00' }));
  });
});

describe("doctor's schedule", () => {
  it('shows a week, marks time off and opens a day or a patient', async () => {
    const week = weekOf(todayIso());
    const { calls } = mockApi({
      'GET /api/appointments': [appt({ date: week[1]!, patientName: 'Maya Hassan' }), appt({ id: 'a2', date: week[3]!, time: '11:00', patientName: 'Karim Adel', patientId: 'p2' }), appt({ id: 'a3', date: week[3]!, patientName: 'Gone', status: 'Cancelled' })],
      'GET /api/time-off': [{ id: 't1', doctorId: 'd1', doctorName: 'Dr. Layla Ahmed', from: week[5], to: week[5], fromTime: null, toTime: null, reason: null }],
    });
    renderApp('/doctor/schedule', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Week' }));
    const board = await screen.findByRole('region', { name: 'My week' });
    expect(calls.some((c) => c.url === `/api/appointments?from=${week[0]}&to=${week[6]}`)).toBe(true);
    expect(within(board).getByRole('link', { name: /maya hassan/i })).toHaveAttribute('href', '/doctor/patients/p1');
    expect(within(board).queryByText('Gone')).not.toBeInTheDocument();
    expect(await within(board).findByText('Away')).toBeInTheDocument();
    await userEvent.click(within(board).getByRole('button', { name: `${formatDay(week[3]!)}: open the day` }));
    await waitFor(() => expect(calls.some((c) => c.url === `/api/appointments?from=${week[3]}&to=${week[3]}`)).toBe(true));
  });

  it('a doctor blocks an afternoon of their own', async () => {
    const { calls } = mockApi({ 'POST /api/time-off': () => jsonResponse({ timeOff: { id: 't1' }, needMoving: 0 }, 201) });
    renderApp('/doctor/schedule', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Only part of the day' }));
    expect(screen.queryByLabelText(/who is away/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Block this time' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ wholeClinic: false, from: todayIso(), fromTime: '09:00', toTime: '12:00' }));
  });

  it('only the clinical lead changes visit types', async () => {
    const { calls } = mockApi({ 'PUT /api/services/s1': { id: 's1', name: 'Dental consultation', description: '', durationMinutes: 60 } });
    const other = renderApp('/doctor/schedule', fakeSession('Doctor'));
    await screen.findByText('My time off');
    expect(screen.queryByText('Visit types')).not.toBeInTheDocument();
    other.unmount();
    renderApp('/doctor/schedule', fakeSession('Doctor', true));
    await userEvent.click(await screen.findByRole('button', { name: 'Change Dental consultation' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change Dental consultation' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Duration'), '60');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ name: 'Dental consultation', description: 'Assessment.', durationMinutes: 60, active: true }));
  });

  it('tells the doctor who is next in the waiting room', async () => {
    mockApi({
      'GET /api/doctor/queue': {
        date: todayIso(), safety: {},
        appointments: [confirmed('Second', { status: 'CheckedIn', startsAt: minutesAgo(5), checkedInAt: minutesAgo(5) }), confirmed('First', { status: 'CheckedIn', startsAt: minutesAgo(20), checkedInAt: minutesAgo(25) })],
      },
    });
    renderApp('/doctor', fakeSession('Doctor'));
    expect(await screen.findByRole('heading', { name: 'First is next' })).toBeInTheDocument();
    expect(screen.getByText('Next · waiting 25 min')).toBeInTheDocument();
  });

  it('asks Reception for the next visit when signing', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail({ draft: { ...emptyDraftPayload(), historyReviewed: true, complaints: ['Tooth pain'], category: 'Dental caries', severity: 'Moderate' } }),
      'POST /api/visits/v1/sign': { status: 'Signed', signedAt: '2026-12-02T09:00:00Z' },
    });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    await userEvent.selectOptions(await screen.findByLabelText('Next visit'), 'In 3 months');
    await userEvent.click(screen.getByRole('checkbox', { name: /i confirm these entries belong to/i }));
    await userEvent.click(screen.getByRole('button', { name: /sign & finalize visit/i }));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/visits/v1/sign')?.body).toMatchObject({ nextVisitDays: 90 }));
  });
});

describe('patient portal', () => {
  it('"I\'m here" appears only when possible and tells Reception', async () => {
    const mine = { id: 'a1', reference: 'A-TEST01', date: todayIso(), time: '23:30', status: 'Confirmed', doctorId: 'd1', doctorName: 'Dr. Layla Ahmed', serviceId: 's1', serviceName: 'Dental consultation', patientId: 'p1', patientName: 'Maya Hassan', linked: true, durationMinutes: 30 };
    let here = false;
    const { calls } = mockApi({
      'GET /api/portal/appointments': () => [{ ...mine, arrivalReported: here, canReportArrival: !here }, { ...mine, id: 'a2', reference: 'A-LATER', date: addDays(todayIso(), 9), arrivalReported: false, canReportArrival: false }],
      'POST /api/portal/appointments/a1/arrived': () => {
        here = true;
        return new Response(null, { status: 204 });
      },
    });
    renderApp('/patient/appointments', fakeSession('Patient'));
    const buttons = await screen.findAllByRole('button', { name: 'I’m here' });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]!);
    expect(await screen.findByText(/Reception knows you are here\. Please take a seat/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I’m here' })).not.toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('greets a parent by their own name and says which child each thing is about', async () => {
    const child = (patientId: string, fullName: string) => ({ patientId, fullName, code: 'P-1001', relationship: 'Parent', personName: 'Heba Samir Nassar' });
    const next = { id: 'a1', reference: 'A-TEST01', date: addDays(todayIso(), 3), time: '16:00', status: 'Confirmed', doctorId: 'd1', doctorName: 'Dr. Mariam Nabil', serviceId: 's1', serviceName: 'Paediatric dentistry', patientId: 'p2', patientName: 'Yassin Tarek Nassar', linked: true, durationMinutes: 30, arrivalReported: false, canReportArrival: false };
    mockApi({
      'GET /api/portal/me': { email: 'heba@example.test', links: [child('p1', 'Jana Tarek Nassar'), child('p2', 'Yassin Tarek Nassar')], preferences: { appointmentReminders: true, clinicUpdates: true, consentUpdatedAt: null } },
      'GET /api/portal/appointments': [next],
    });
    const { unmount } = renderApp('/patient', fakeSession('Patient'));
    expect(await screen.findByRole('heading', { level: 1, name: /^Good \w+, Heba$/ })).toBeInTheDocument();
    expect(await screen.findByText(/Paediatric dentistry\s*· for Yassin Tarek Nassar/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Care progress · Jana Tarek Nassar' })).toBeInTheDocument();
    unmount();
    // The choice of the record names the children only: "Jana (parent)" would call the child the parent.
    renderApp('/patient/bills', fakeSession('Patient'));
    const choice = await screen.findByLabelText('Viewing records for');
    expect(within(choice).getAllByRole('option').map((o) => o.textContent)).toEqual(['Jana Tarek Nassar', 'Yassin Tarek Nassar']);
  });
});
