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
});
