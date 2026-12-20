import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExplainDraft, ExplainPageData, SavedExplanation } from '../data/endpoints';
import { mockApi } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const URL_ = '/api/doctor/patients/p1/explanations';
const source = { kind: 'found' as const, text: 'Caries (O) (tooth 36)', date: '3 December 2026', source: 'Visit of 3 Dec 2026, Dr. Layla Ahmed', link: '/doctor/visits/v1' };
const page = (extra: Partial<ExplainPageData> = {}): ExplainPageData => ({
  patient: { id: 'p1', fullName: 'Maya Hassan', code: 'P-1001' },
  aiAvailable: true,
  maxItems: 2,
  hasPortal: true,
  facts: [
    { ...source, key: 'k1', conflict: null, explained: true },
    { ...source, key: 'k2', kind: 'planned', text: 'Crown (tooth 36)', conflict: 'Two open plans for tooth 36 disagree', explained: true },
    { ...source, key: 'k3', kind: 'done', text: 'Gingivectomy (tooth 22)', conflict: null, explained: false },
  ],
  saved: [],
  ...extra,
});
const draft = (extra: Partial<ExplainDraft> = {}): ExplainDraft => ({
  draft: 'sealed', language: 'en', standard: 'Your record shows a cavity on your lower left back tooth (tooth 36).', worded: 'There is a cavity on your lower left back tooth (tooth 36).',
  model: 'Local model', generationMs: 900, gaps: ['Costs, risks, alternatives and the number of visits are not in the text. Explain them yourself.'], sources: [source], problem: null, ...extra,
});
const saved = (extra: Partial<SavedExplanation> = {}): SavedExplanation => ({
  id: 'x1', language: 'en', text: 'There is a cavity on your tooth 36.', model: 'Local model', editedByDoctor: true, approvedAt: '2026-12-04T10:00:00Z', approvedBy: 'Dr. Layla Ahmed',
  sources: [source], sharedAt: null, withdrawnAt: null, firstViewedAt: null, ...extra,
});
const open = (handlers: Record<string, unknown>) => {
  const api = mockApi({ [`GET ${URL_}`]: page(), ...handlers });
  renderApp('/doctor/patients/p1/explain', fakeSession('Doctor'));
  return api;
};
const write = () => userEvent.click(screen.getByRole('button', { name: 'Write explanation' }));

describe('explanations for the patient', () => {
  it('goes from chosen entries to an edited text that is saved only when the dentist approves it', async () => {
    const { calls } = open({ [`POST ${URL_}/draft`]: draft(), [`POST ${URL_}`]: saved() });
    expect(await screen.findByRole('button', { name: 'Write explanation' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Caries (O) (tooth 36)' }));
    await write();
    const text = await screen.findByRole('textbox', { name: 'Explanation (English)' });
    expect(text).toHaveValue('There is a cavity on your lower left back tooth (tooth 36).');
    expect(screen.getByText(/worded by Local model and checked against the record/)).toBeInTheDocument();
    expect(screen.getByText(/Costs, risks, alternatives/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Sources' })).getByRole('link')).toHaveAttribute('href', '/doctor/visits/v1');
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/explanations'))).toBe(false);

    await userEvent.type(text, ' See you soon.');
    // Each wording keeps its own edits.
    await userEvent.click(screen.getByRole('button', { name: 'Standard wording' }));
    expect(screen.getByRole('textbox', { name: 'Explanation (English)' })).toHaveValue(draft().standard);
    await userEvent.click(screen.getByRole('button', { name: 'AI wording' }));
    expect(screen.getByText('Edited by you')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve and save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/explanations'))?.body).toEqual({ draft: 'sealed', text: 'There is a cavity on your lower left back tooth (tooth 36). See you soon.', usedAi: true }));
  });

  it('writes Egyptian Arabic right to left and says that it is not AI', async () => {
    const { calls } = open({ [`POST ${URL_}/draft`]: draft({ language: 'ar', standard: 'مكتوب في ملفك: تسوّس في الضرس الكبير (رقم 36).', worded: null, model: null, gaps: [] }) });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Caries (O) (tooth 36)' }));
    await userEvent.click(screen.getByRole('button', { name: 'العربية (مصري)' }));
    await write();
    const text = await screen.findByRole('textbox', { name: 'Explanation (Egyptian Arabic)' });
    expect(text).toHaveAttribute('dir', 'rtl');
    expect(text).toHaveAttribute('lang', 'ar');
    expect(screen.getByText(/fixed Egyptian Arabic wording, not AI/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'AI wording' })).not.toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/draft'))?.body).toEqual({ keys: ['k1'], language: 'ar', ai: false });
  });

  it('marks disagreeing and unexplained entries, limits the choice and keeps the text when saving fails', async () => {
    open({
      [`POST ${URL_}/draft`]: draft({ worded: null, model: null, problem: 'The AI model failed, so this is the clinic’s standard wording.' }),
      [`POST ${URL_}`]: () => jsonResponse({ title: 'The record has changed and an entry you chose is no longer current.' }, 409),
    });
    expect(await screen.findByText(/Two open plans for tooth 36 disagree\. Sort this out/)).toBeInTheDocument();
    expect(screen.getByText(/no standard explanation, add your own words/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Caries (O) (tooth 36)' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Crown (tooth 36)' }));
    expect(screen.getByRole('checkbox', { name: 'Gingivectomy (tooth 22)' })).toBeDisabled();
    await write();
    expect(await screen.findByText(/The AI model failed/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve and save' }));
    expect(await screen.findByText(/The record has changed/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Explanation (English)' })).toHaveValue(draft().standard);
  });

  it('stops a running request and shows nothing from it', async () => {
    open({ [`POST ${URL_}/draft`]: () => new Promise(() => undefined) });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Caries (O) (tooth 36)' }));
    await write();
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    expect(screen.getByRole('button', { name: 'Write explanation' })).toBeEnabled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows an approved explanation in the portal only on request, and withdraws it', async () => {
    let state: Partial<SavedExplanation> = {};
    const { calls } = open({
      [`GET ${URL_}`]: () => page({ saved: [saved(state)] }),
      'POST /api/doctor/explanations/x1/share': () => ((state = { sharedAt: '2026-12-04T11:00:00Z' }), jsonResponse(null)),
      'POST /api/doctor/explanations/x1/withdraw': () => ((state = { ...state, withdrawnAt: '2026-12-05T11:00:00Z' }), jsonResponse(null)),
    });
    expect(await screen.findByText(/AI wording \(Local model\), edited by the dentist/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Print' })).toHaveAttribute('href', '/print/explanation/x1');
    expect(calls.some((c) => c.url.includes('/share'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Show in patient portal' }));
    expect(await screen.findByText('In the portal')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw from the portal' }));
    expect(await screen.findByText('Withdrawn')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show in patient portal' })).not.toBeInTheDocument();
  });
});
