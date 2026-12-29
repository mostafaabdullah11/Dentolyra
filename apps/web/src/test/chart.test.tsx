import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DraftPayload, PatientChart } from '../data/endpoints';
import type { ChartEvent } from '../features/chart/chartModel';
import { ChartOverTime } from '../features/chart/PatientChartView';
import { MemoryRouter } from 'react-router';
import { radiograph } from './imageFixture';
import { mockApi, visitDetail } from './mockApi';
import { fakeSession, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const savedDraft = (calls: { method: string; url: string; body: unknown }[]) =>
  (calls.filter((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft').at(-1)?.body as { draft: DraftPayload } | undefined)?.draft;

const ev = (over: Partial<ChartEvent>): ChartEvent => ({ tooth: 46, condition: 'caries', surfaces: 'MO', status: 'existing', label: 'Caries (MO)', date: '2026-03-02', visitId: 'old', doctor: 'Dr. Nada Karim', ...over });

describe('Phase 3 — unified dental chart in the visit', () => {
  it('combines signed history with today, records surface entries and adds them to treatment in one click', async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail({
        chartEvents: [ev({}), ev({ tooth: 16, condition: 'crown', surfaces: '', label: 'Crown (Metal-ceramic)', material: 'Metal-ceramic' })],
        openPlannedSteps: [{ id: 's1', procedure: 'Root canal treatment', tooth: 36, plannedAt: null, plannedBy: null }],
      }),
      'PUT /api/visits/v1/draft': { version: 8, updatedAt: '2026-12-02T09:00:00Z', alerts: [] },
    });
    renderApp('/doctor/visits/v1/chart', fakeSession('Doctor'));
    expect(await screen.findByRole('heading', { name: 'Dental chart' })).toBeInTheDocument();
    const grid = screen.getByRole('grid', { name: /adult dental chart/i });
    // History and open planned work are drawn and announced per tooth.
    expect(within(grid).getByRole('button', { name: /tooth 16 .*: crown \(metal-ceramic\)/i })).toBeInTheDocument();
    expect(within(grid).getByRole('button', { name: /tooth 36 .*root canal treatment \(earlier visit\)/i })).toBeInTheDocument();

    await userEvent.click(within(grid).getByRole('button', { name: /^tooth 46/i }));
    const now = screen.getByRole('region', { name: 'Chart of tooth 46' });
    expect(within(now).getByText('Caries (MO)')).toBeInTheDocument();
    expect(within(now).getByText(/since/)).toBeInTheDocument();

    // A surface condition needs a surface.
    await userEvent.click(screen.getByRole('button', { name: 'Add to chart' }));
    expect(screen.getByText('Caries needs at least one surface.')).toBeInTheDocument();

    // Filling on M + O, done today, composite.
    await userEvent.click(screen.getByRole('button', { name: 'Filling' }));
    const surfaces = screen.getByRole('group', { name: 'Surfaces of tooth 46' });
    await userEvent.click(within(surfaces).getByRole('button', { name: 'Mesial' }));
    await userEvent.click(within(surfaces).getByRole('button', { name: 'Occlusal' }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Status' })).getByRole('button', { name: 'Done today' }));
    await userEvent.selectOptions(screen.getByLabelText('Material (optional)'), 'Composite');
    expect(screen.getByText('Tooth 46 · Filling (MO, Composite), done')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add to chart' }));

    // The replay shows the filling replacing the caries it covered; the entry is listed for today.
    expect(within(now).getByText('Filling (MO, Composite), done')).toBeInTheDocument();
    expect(within(now).queryByText('Caries (MO)')).not.toBeInTheDocument();
    expect(within(now).getByText('Today')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add Composite restoration on tooth 46 to treatment' }));
    expect(screen.getByRole('button', { name: 'Add Composite restoration on tooth 46 to treatment' })).toBeDisabled();

    await waitFor(() => expect(savedDraft(calls)?.toothFindings).toHaveLength(1), { timeout: 4000 });
    const draft = savedDraft(calls)!;
    expect(draft.toothFindings[0]).toMatchObject({ tooth: 46, condition: 'filling', surfaces: 'MO', status: 'completed', material: 'Composite', finding: 'Filling (MO, Composite), done' });
    expect(draft.plan).toEqual([{ procedure: 'Composite restoration', tooth: 46, status: 'Completed', shared: false }]);
  });

  it('a mixed dentition shows permanent and primary rows with aligned arrow-key movement', async () => {
    mockApi({ 'GET /api/visits/v1': visitDetail({ patient: { id: 'p1', code: 'P-1001', fullName: 'Child Test', dateOfBirth: '2018-05-01', phone: null, email: null } }) });
    renderApp('/doctor/visits/v1/chart', fakeSession('Doctor'));
    const grid = await screen.findByRole('grid', { name: /mixed \(child and adult\) dental chart/i });
    expect(within(grid).getAllByRole('button')).toHaveLength(52);
    within(grid).getByRole('button', { name: /^tooth 16 /i }).focus();
    await userEvent.keyboard('{ArrowDown}'); // nearest primary tooth below 16 is 55
    expect(within(grid).getByRole('button', { name: /^tooth 55 /i })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}'); // 55 → 85 → 45: the successors of the primary second molars are the second premolars
    expect(within(grid).getByRole('button', { name: /^tooth 45 /i })).toHaveFocus();
  });
});

describe('Phase 3 — chart over time', () => {
  const data: PatientChart = {
    dateOfBirth: '1990-01-01',
    events: [ev({}), ev({ tooth: 28, condition: 'missing', surfaces: '', label: 'Missing' }), ev({ condition: 'filling', status: 'completed', material: 'Composite', label: 'Filling (MO, Composite), done', date: '2026-09-10', visitId: 'v2', doctor: 'Dr. Omar Ali' })],
    teeth: [],
    openWork: [{ tooth: 36, procedure: 'Simple extraction', condition: 'extraction', source: 'plan', title: 'Plan A' }],
  };

  it('shows the latest chart with open work, and compares two dates with a list of changes', async () => {
    render(<ChartOverTime data={data} />);
    expect(screen.getByLabelText('Chart after')).toHaveDisplayValue(/10 Sept? 2026 · Dr. Omar Ali|Sep 10, 2026 · Dr. Omar Ali|2026/);
    const changes = screen.getByRole('region', { name: 'Changes between the two visits' });
    expect(within(changes).getByText('Tooth 46')).toBeInTheDocument();
    expect(within(changes).getByText('+ Filling (MO, Composite), done')).toBeInTheDocument();
    expect(within(changes).getByText('− Caries (MO)')).toBeInTheDocument();
    expect(screen.getAllByRole('grid')).toHaveLength(2);
    const after = screen.getAllByRole('grid')[1]!;
    expect(within(after).getByRole('button', { name: /tooth 36 .*simple extraction \(treatment plan\)/i })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Show open planned work' }));
    expect(within(screen.getAllByRole('grid')[1]!).getByRole('button', { name: /tooth 36 .*: no findings/i })).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Compare with'), '');
    expect(screen.getAllByRole('grid')).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Changes between the two visits' })).not.toBeInTheDocument();
  });

  it('lists the X-rays and photos of the tooth selected on the chart, with the newest two X-rays one click from comparison', async () => {
    const pano = radiograph('pano', 'panoramic', 'Panoramic X-ray', '2024-05-01');
    mockApi({
      'GET /api/doctor/patients/p1/images': {
        patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', dateOfBirth: '1997-06-14', phone: null, email: null },
        images: [
          radiograph('bw-new', 'bitewing', 'Bitewing X-ray', '2026-11-22', { teeth: [14, 15, 16, 17, 44, 45, 46, 47] }),
          radiograph('bw-old', 'bitewing', 'Bitewing X-ray', '2025-11-20', { teeth: [14, 15, 16, 17, 44, 45, 46, 47] }),
          radiograph('pa36', 'periapical', 'Periapical X-ray', '2026-11-22', { teeth: [35, 36, 37] }),
          pano,
        ],
        removed: 0,
      },
    });
    render(
      <MemoryRouter>
        <ChartOverTime data={data} patientId="p1" />
      </MemoryRouter>,
    );
    // Tooth 46 is selected to begin with.
    const box = await screen.findByTestId('tooth-images');
    expect(within(box).getByRole('heading', { name: 'X-rays and photos of 46 (2)' })).toBeInTheDocument();
    expect(within(box).getByRole('link', { name: 'Compare the newest two X-rays' })).toHaveAttribute('href', '/doctor/patients/p1/images/compare?before=bw-old&after=bw-new');
    expect(within(box).getByRole('link', { name: 'Panoramic of May 1, 2024' })).toHaveAttribute('href', '/doctor/patients/p1/images/pano');

    const after = screen.getAllByRole('grid')[1]!;
    await userEvent.click(within(after).getByRole('button', { name: /^tooth 36 /i }));
    const box36 = screen.getByTestId('tooth-images');
    expect(within(box36).getByRole('heading', { name: 'X-rays and photos of 36 (1)' })).toBeInTheDocument();
    expect(within(box36).getByRole('link', { name: 'Periapical Nov 22, 2026: open the image' })).toHaveAttribute('href', '/doctor/patients/p1/images/pa36');
    expect(within(box36).queryByRole('link', { name: 'Compare the newest two X-rays' })).not.toBeInTheDocument();
  });

  it('says so when nothing has been charted', () => {
    render(<ChartOverTime data={{ ...data, events: [], openWork: [] }} />);
    expect(screen.getByText('No charted teeth yet')).toBeInTheDocument();
  });
});
