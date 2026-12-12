import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DraftPayload } from '../data/endpoints';
import { emptyDraftPayload, mockApi, visitDetail } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const savedDraft = (calls: { method: string; url: string; body: unknown }[]) =>
  (calls.filter((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft').at(-1)?.body as { draft: DraftPayload } | undefined)?.draft;

describe('Phase 2 — structured examination and SOAP view', () => {
  it('records vital signs and soft tissues; a half-entered blood pressure is never sent', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail(),
      'PUT /api/visits/v1/draft': { version: 8, updatedAt: '2026-12-02T09:00:00Z', alerts: [] },
    });
    renderApp('/doctor/visits/v1/exam', fakeSession('Doctor'));
    expect(await screen.findByRole('heading', { name: 'Examination' })).toBeInTheDocument();
    expect(screen.getByText('Step 2 of 7')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Systolic (mmHg)'), '135');
    expect(await screen.findByText('Enter both systolic and diastolic pressure.')).toBeInTheDocument();
    expect(await screen.findByText('Not saved · check examination values', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(savedDraft(calls)).toBeUndefined();

    await userEvent.type(screen.getByLabelText('Diastolic (mmHg)'), '85');
    const tongue = screen.getByRole('group', { name: 'Tongue finding' });
    await userEvent.click(within(tongue).getByRole('button', { name: 'Abnormal' }));
    expect(screen.getByText('Describe each abnormal soft-tissue finding.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Describe tongue finding'), 'Ulcer 3 mm');
    await userEvent.click(screen.getByRole('button', { name: 'Mark remaining sites normal' }));
    await userEvent.selectOptions(screen.getByLabelText('Upper right (18–14)'), '3*');

    await waitFor(() => expect(savedDraft(calls)?.examination.softTissue).toHaveLength(7), { timeout: 4000 });
    const exam = savedDraft(calls)!.examination;
    expect(exam.bpSystolic).toBe(135);
    expect(exam.bpDiastolic).toBe(85);
    expect(exam.softTissue.find((t) => t.site === 'Tongue')).toEqual({ site: 'Tongue', status: 'Abnormal', note: 'Ulcer 3 mm' });
    expect(exam.softTissue.filter((t) => t.status === 'Normal')).toHaveLength(6);
    expect(exam.bpe).toEqual(['3*', '', '', '', '', '']);
  });

  it('shows the rule-based blood-pressure alert returned by the server', async () => {
    mockApi({
      'GET /api/visits/v1': visitDetail({
        draft: { ...emptyDraftPayload(), examination: { ...emptyDraftPayload().examination, bpSystolic: 186, bpDiastolic: 112 } },
        alerts: [{ code: 'bp_very_high', level: 'high', title: 'Very high blood pressure (186/112 mmHg)', detail: 'Recheck after rest.', sources: ['186/112'], requiresAcknowledgement: true }],
      }),
    });
    renderApp('/doctor/visits/v1/exam', fakeSession('Doctor'));
    const check = await screen.findByRole('region', { name: 'Blood pressure check' });
    expect(within(check).getByText('Very high blood pressure (186/112 mmHg)')).toBeInTheDocument();
    expect(within(check).getByText('Rule-based · not AI')).toBeInTheDocument();
  });

  it('the review offers a SOAP view of the same entries, and a signed visit says when the history changed since', async () => {
    const draft: DraftPayload = {
      ...emptyDraftPayload(),
      historyReviewed: true,
      complaints: ['Tooth pain'],
      category: 'Dental caries',
      severity: 'Moderate',
      tooth: '36',
      plan: [{ procedure: 'Composite restoration', tooth: '36', status: 'Completed', shared: false }],
      examination: { ...emptyDraftPayload().examination, bpSystolic: 128, bpDiastolic: 80, oralHygiene: 'Fair', softTissue: [{ site: 'Lips', status: 'Normal', note: null }] },
    };
    mockApi({
      'GET /api/visits/v1': visitDetail({ status: 'Signed', signedAt: '2026-12-02T08:00:00Z', signedBy: 'Dr. Layla Ahmed', draft, historyChangedSinceSigning: true }),
    });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    expect(await screen.findByText('Medical history has changed since signing')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'SOAP note' }));
    const soap = screen.getByRole('region', { name: 'SOAP note' });
    const objective = within(soap).getByRole('region', { name: 'Objective' });
    expect(within(objective).getByText('BP 128/80 mmHg')).toBeInTheDocument();
    expect(within(objective).getByText(/No abnormality: Lips\. Not examined: Buccal mucosa/)).toBeInTheDocument();
    expect(within(objective).getAllByText('Not recorded').length).toBeGreaterThan(0); // BPE
    expect(within(soap).getByRole('region', { name: 'Plan' })).toHaveTextContent('Performed: Composite restoration (tooth 36)');
    expect(within(soap).getByRole('region', { name: 'Subjective' })).toHaveTextContent('Penicillin');
  });
});

describe('Review fixes — unexamined areas are prompted, never forced', () => {
  it('lists what was not recorded on the Review step, links to it, and still allows signing', async () => {
    const draft = {
      ...emptyDraftPayload(),
      historyReviewed: true,
      complaints: ['Toothache'],
      category: 'Dental caries',
      examination: { ...emptyDraftPayload().examination, bpSystolic: 120, bpDiastolic: 80, softTissue: [{ site: 'Tongue', status: 'Normal' as const, note: null }], oralHygiene: 'Good' },
    };
    mockApi({ 'GET /api/visits/v1': visitDetail({ draft }) });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    const box = await screen.findByRole('region', { name: 'Not recorded in this visit' });
    const items = within(box).getAllByRole('link').map((a) => a.textContent);
    expect(items).toEqual(['Extra-oral examination (face, TMJ, lymph nodes, mouth opening)', 'Soft tissues: 6 of 7 sites not examined', 'Periodontal screening (BPE)', 'Dental chart (no tooth findings)']);
    expect(within(box).getByRole('link', { name: 'Periodontal screening (BPE)' })).toHaveAttribute('href', '/doctor/visits/v1/exam');
    expect(within(box).getByText(/Nothing here is required/)).toBeInTheDocument();
    // Not a blocker: once the identity is confirmed the visit can be signed.
    expect(screen.queryByText('Before you sign')).not.toBeInTheDocument();
  });
});
