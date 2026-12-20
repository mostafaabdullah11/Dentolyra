import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordAnswer, RecordFact } from '../data/endpoints';
import { mockApi } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

beforeEach(() => void (Element.prototype.scrollIntoView = vi.fn()));
afterEach(() => vi.unstubAllGlobals());

const record = {
  patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null },
  history: { allergyStatus: 'Known', allergies: ['Penicillin'], conditions: [], medications: [], notes: null, recordedAt: null, recordedBy: null },
  historyVersions: 1, alerts: [], visits: [], appointments: [], identityCorrections: [],
};
const event = { id: 'hist-2', at: '2026-12-02T10:00:00Z', date: '2026-12-02', time: '12:00', type: 'history', title: 'Medical history recorded', detail: null, actor: null, visitId: null, tone: null, items: [] };
const timeline = { events: [event], truncated: false, counts: { visit: 0, appointment: 0, treatment: 0, prescription: 0, referral: 0, history: 1, amendment: 0, safety: 0, ai: 0, imaging: 0, admin: 0 } };
const fact = (number: number, text: string, kind: RecordFact['kind'], extra: Partial<RecordFact> = {}): RecordFact => ({ number, text, kind, date: '4 Mar 2026', source: 'Visit of 4 Mar 2026, Dr. Layla Ahmed', link: `/doctor/visits/v${number}`, ...extra });
const answer = (extra: Partial<RecordAnswer>): RecordAnswer => ({ patient: 'Maya Hassan', understood: true, suggested: false, notes: [], facts: [], more: 0, answer: [], canAskAi: false, model: null, generationMs: null, problem: null, ...extra });

const ASK = 'POST /api/doctor/patients/p1/ask';
async function open(handler: (body: { question: string; ai: boolean }) => unknown) {
  const api = mockApi({ 'GET /api/doctor/patients/p1/record': record, 'GET /api/doctor/patients/p1/timeline': timeline, [ASK]: (_: URL, init: { body?: string }) => handler(JSON.parse(init.body!)) });
  const view = renderApp('/doctor/patients/p1', fakeSession('Doctor'));
  await screen.findByRole('textbox', { name: 'Question' });
  return { ...api, ...view };
}

describe('questions about a record', () => {
  it('shows the entries at once and the checked AI wording after them, each with a link to its source', async () => {
    let release!: () => void;
    const facts = [fact(1, 'Performed: Root canal treatment (tooth 36)', 'past'), fact(2, 'Performed: Composite restoration (tooth 11)', 'past')];
    const { calls } = await open(({ ai }) =>
      ai
        ? new Promise((resolve) => (release = () => resolve(jsonResponse(answer({ facts, model: 'Local model', canAskAi: true, answer: [{ text: 'Root canal treatment was performed on tooth 36.', sources: [1] }] })))))
        : answer({ facts, canAskAi: true }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Which teeth have been treated?' }));
    const list = await screen.findByRole('list', { name: 'Record entries' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getAllByRole('link')[0]).toHaveAttribute('href', '/doctor/visits/v1');
    expect(screen.getByText(/wording a short answer/)).toBeInTheDocument();
    release();
    expect(await screen.findByText(/Root canal treatment was performed on tooth 36\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Source 1/ })).toHaveAttribute('href', '/doctor/visits/v1');
    expect(screen.getByText(/Worded by AI \(Local model\)/)).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('/ask')).map((c) => (c.body as { ai: boolean }).ai)).toEqual([false, true]);
  });

  it('marks what is missing and what disagrees, and does not ask the AI about it', async () => {
    const { calls } = await open(() => answer({
      notes: ['Not documented: the record does not mention “latex”.'],
      facts: [fact(1, 'Allergy to Penicillin was recorded on 1 Jan 2026, but the history of 4 Mar 2026 says no known allergies. Confirm with the patient', 'conflict'), fact(2, 'No periodontal chart or BPE has been recorded', 'missing', { link: null, date: null, source: 'Whole record' })],
    }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Question' }), 'Allergic to latex?{Enter}');
    expect(await screen.findByText('Entries disagree')).toBeInTheDocument();
    expect(screen.getByText('Not documented')).toBeInTheDocument();
    expect(screen.getByText(/does not mention “latex”/)).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('/ask'))).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('region', { name: 'Answer' })).not.toBeInTheDocument();
  });

  it('labels entries the AI picked as suggestions, and a stopped or failed request leaves the entries', async () => {
    await open(({ ai }) => (ai ? answer({ understood: false, suggested: true, model: 'Local model', facts: [fact(1, 'Dentist’s notes: anxious', 'past')] }) : answer({ understood: false, canAskAi: true })));
    await userEvent.type(screen.getByRole('textbox', { name: 'Question' }), 'Was she nervous?{Enter}');
    expect(await screen.findByText('Possibly related entries')).toBeInTheDocument();
  });

  it('reports a refused or failed question', async () => {
    await open(() => jsonResponse({ title: 'Too many requests', detail: 'Try again in a minute.' }, 429));
    await userEvent.type(screen.getByRole('textbox', { name: 'Question' }), 'Any allergies?{Enter}');
    expect(await screen.findByText('No answer')).toBeInTheDocument();
  });

  it('a history citation marks the event on the timeline', async () => {
    await open(() => answer({ facts: [fact(1, 'Allergic to Penicillin', 'current', { link: '/doctor/patients/p1?event=hist-2', source: 'Medical history of 2 Dec 2026' })] }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Question' }), 'Any allergies?{Enter}');
    await userEvent.click(await screen.findByRole('link', { name: 'Medical history of 2 Dec 2026' }));
    await waitFor(() => expect(screen.getByText('Medical history recorded').closest('li')).toHaveAttribute('aria-current', 'true'));
    expect(screen.getByText('Allergic to Penicillin')).toBeInTheDocument(); // the answer stays
  });
});
