import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SafetyAlert } from '../data/endpoints';
import { catalogFixture, emptyDraftPayload, mockApi, visitDetail } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const conflict: SafetyAlert = {
  code: 'allergy_conflict:amoxicillin',
  level: 'high',
  title: 'Amoxicillin conflicts with a recorded allergy (Penicillin)',
  detail: 'The patient’s record lists this allergy.',
  sources: ['Amoxicillin', 'Penicillin'],
  requiresAcknowledgement: true,
};
const caution: SafetyAlert = { code: 'cardiac', level: 'caution', title: 'Cardiovascular condition', detail: 'Check blood pressure.', sources: ['Hypertension'], requiresAcknowledgement: false };

const readyDraft = () => ({
  ...emptyDraftPayload(),
  historyReviewed: true,
  complaints: ['Tooth pain'],
  category: 'Dental caries',
  severity: 'Moderate',
  prescriptions: [{ medication: 'Amoxicillin', instructions: '500 mg three times daily', shared: false }],
});

describe('Phase 2 — rule-based safety checks', () => {
  it('shows alerts in the visit, labelled as rules rather than AI', async () => {
    mockApi({ 'GET /api/visits/v1': visitDetail({ alerts: [conflict, caution] }) });
    renderApp('/doctor/visits/v1/history', fakeSession('Doctor'));
    const panel = await screen.findByRole('region', { name: 'Safety checks' });
    expect(within(panel).getByText('Rule-based · not AI')).toBeInTheDocument();
    expect(within(panel).getByText(conflict.title)).toBeInTheDocument();
    expect(within(panel).getByText('From: Hypertension')).toBeInTheDocument();
  });

  it('a high alert must be acknowledged with a reason before signing, and the reason is sent', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail({ alerts: [conflict], draft: readyDraft() }),
      'POST /api/visits/v1/sign': { status: 'Signed', signedAt: '2026-12-02T09:00:00Z' },
    });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    const acks = await screen.findByRole('region', { name: 'Safety acknowledgements' });
    await userEvent.click(screen.getByRole('checkbox', { name: /i confirm these entries belong to/i }));
    const sign = screen.getByRole('button', { name: /sign & finalize visit/i });
    expect(sign).toBeDisabled();

    await userEvent.type(within(acks).getByLabelText(/reason for proceeding/i), 'Tolerated amoxicillin last year');
    expect(sign).toBeEnabled();
    await userEvent.click(sign);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/visits/v1/sign')).toBe(true));
    expect(calls.find((c) => c.url === '/api/visits/v1/sign')!.body).toEqual({
      version: 7,
      confirmed: true,
      acknowledgements: [{ code: conflict.code, reason: 'Tolerated amoxicillin last year' }],
    });
  });

  it('a signed visit lists the alerts that were acknowledged, with reasons', async () => {
    mockApi({
      'GET /api/visits/v1': visitDetail({
        status: 'Signed', signedAt: '2026-12-02T08:00:00Z', signedBy: 'Dr. Layla Ahmed', draft: readyDraft(),
        safetyAcknowledgements: [{ code: conflict.code, title: conflict.title, reason: 'Specialist cleared it', acknowledgedAt: '2026-12-02T08:00:00Z' }],
      }),
    });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    const section = await screen.findByRole('region', { name: 'Safety alerts acknowledged at signing' });
    expect(within(section).getByText('Reason: Specialist cleared it')).toBeInTheDocument();
  });

  it('records current medicines with the medical history and refreshes the alerts', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail(),
      'PUT /api/doctor/patients/p1/history': {
        allergyStatus: 'Known', allergies: ['Penicillin'], conditions: [], medications: [{ name: 'Warfarin', dose: '3 mg', frequency: 'Once daily' }],
        notes: null, recordedAt: '2026-12-02T09:00:00Z', recordedBy: 'Dr. Layla Ahmed',
      },
      'GET /api/visits/v1/alerts': [{ code: 'bleeding_risk', level: 'caution', title: 'Bleeding risk', detail: 'Check the plan.', sources: ['Warfarin'], requiresAcknowledgement: false }],
    });
    renderApp('/doctor/visits/v1/history', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: /update allergies, conditions & medicines/i }));
    await userEvent.type(screen.getByLabelText('Medicine'), 'Warfarin');
    await userEvent.type(screen.getByLabelText('Dose'), '3 mg');
    await userEvent.type(screen.getByLabelText('How often'), 'Once daily');
    await userEvent.click(screen.getByRole('button', { name: 'Add medicine' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save history' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url === '/api/doctor/patients/p1/history')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ medications: [{ name: 'Warfarin', dose: '3 mg', frequency: 'Once daily' }] });
    expect(await screen.findAllByText('Bleeding risk')).not.toHaveLength(0);
  });

  it('procedure choices come from the configurable terminology and mark invasive ones', async () => {
    mockApi({ 'GET /api/visits/v1': visitDetail() });
    renderApp('/doctor/visits/v1/treatment', fakeSession('Doctor'));
    const select = await screen.findByLabelText('Treatment / next step');
    expect(within(select).getByRole('option', { name: 'Simple extraction (invasive)' })).toBeInTheDocument();
    expect(within(select).getAllByRole('option').length).toBe(catalogFixture.procedure.length + 1); // + placeholder
  });
});

describe('Phase 2 — terminology management', () => {
  const entry = (over: Record<string, unknown>) => ({ id: 'c1', kind: 'Procedure', label: 'Simple extraction', active: true, sortOrder: 10, riskFlags: [], drugClass: null, invasive: true, updatedAt: '2026-12-01T00:00:00Z', version: 3, ...over });

  it('the clinical lead adds a term and hides another; other doctors do not see the page in navigation', async () => {
    const { calls } = mockApi({
      'GET /api/catalog/manage': { kinds: ['Procedure', 'Medication'], riskFlags: ['bleeding', 'antiresorptive'], entries: [entry({}), entry({ id: 'c2', kind: 'Medication', label: 'Warfarin', invasive: false, riskFlags: ['bleeding'] })] },
      'POST /api/catalog/manage': entry({ id: 'c3', label: 'Pulpotomy', invasive: false }),
      'PUT /api/catalog/manage/c1': entry({ active: false, version: 4 }),
    });
    renderApp('/doctor/terminology', fakeSession('Doctor', true));
    expect(await screen.findByRole('heading', { name: 'Clinical terminology' })).toBeInTheDocument();
    expect(screen.getByText('Demonstration content')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Simple extraction' })).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: 'Warfarin' })).not.toBeInTheDocument(); // another list

    await userEvent.type(screen.getByLabelText('New term'), 'Pulpotomy');
    await userEvent.click(screen.getByRole('button', { name: 'Add term' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/catalog/manage')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ kind: 'Procedure', label: 'Pulpotomy', riskFlags: [], drugClass: null, invasive: false });

    await userEvent.click(screen.getByRole('button', { name: 'Hide Simple extraction' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ version: 3, active: false, invasive: true });

    await userEvent.selectOptions(screen.getByLabelText('List'), 'Medication');
    expect(screen.getByLabelText('Allergy group')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Bleeding risk' })).toBeInTheDocument();
  });

  it('only the clinical lead sees Terminology in the navigation', async () => {
    mockApi();
    renderApp('/doctor', fakeSession('Doctor'));
    const nav = await screen.findByRole('navigation', { name: /doctor workspace navigation/i });
    expect(within(nav).queryByRole('link', { name: 'Terminology' })).not.toBeInTheDocument();
  });
});
