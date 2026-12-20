import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

describe('Review fixes — server response times for the clinical lead', () => {
  it('shows latency by endpoint and flags slow ones', async () => {
    mockApi({
      'GET /api/audit': { items: [], nextBefore: null },
      'GET /api/audit/actions': [],
      'GET /api/ops/performance': {
        since: '2026-12-12T07:00:00Z',
        slowThresholdMs: 1000,
        routes: [
          { route: 'GET /api/visits/{id:guid}', count: 42, p50: 38, p95: 1450, max: 2210, slow: 3, errors: 0 },
          { route: 'GET /api/doctor/today', count: 90, p50: 12, p95: 40, max: 95, slow: 0, errors: 0 },
        ],
        recentSlow: [{ at: '2026-12-12T08:15:00Z', method: 'GET', route: '/api/visits/{id:guid}', status: 200, ms: 2210 }],
      },
    });
    renderApp('/doctor/audit', fakeSession('Doctor', true));
    await userEvent.click(await screen.findByRole('button', { name: 'Performance' }));
    const table = await screen.findByRole('table', { name: 'Response times by endpoint' });
    const visitRow = within(table).getByText('GET /api/visits/{id:guid}').closest('tr')!;
    expect(within(visitRow).getByText('1450 ms')).toBeInTheDocument();
    expect(within(visitRow).getByText('3 / 0')).toBeInTheDocument();
    const slow = screen.getByRole('table', { name: 'Recent slow requests' });
    expect(within(slow).getByText('2210 ms')).toBeInTheDocument();
  });

  it('says which AI writes drafts and whether clinical text leaves the clinic', async () => {
    const speech = { model: 'Whisper', ok: true };
    let status: unknown = { model: 'Qwen', server: false, external: false, ok: true, message: 'Ready on CPU.', approval: null, speech };
    mockApi({ 'GET /api/audit': { items: [], nextBefore: null }, 'GET /api/audit/actions': [], 'GET /api/ops/ai': () => status });
    renderApp('/doctor/audit', fakeSession('Doctor', true));
    await userEvent.click(await screen.findByRole('button', { name: 'AI' }));
    expect(await screen.findByText('Nothing leaves this computer')).toBeInTheDocument();
    expect(screen.getByText('Ready on CPU.')).toBeInTheDocument();
    status = { model: 'big-model (ai.example.test)', server: true, external: true, ok: false, message: 'The AI server cannot be reached.', approval: 'Clinical lead, 1 Dec 2026', speech };
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Clinical text leaves the clinic')).toBeInTheDocument();
    expect(screen.getByText(/Approval: Clinical lead, 1 Dec 2026/)).toBeInTheDocument();
    expect(screen.getByText('Not available')).toBeInTheDocument();
  });
});
