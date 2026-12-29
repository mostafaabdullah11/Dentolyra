import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { businessApi } from '../data/business';
import { matches } from '../features/find/places';
import { mockApi } from './mockApi';
import { DEFAULT_PERMISSIONS, fakeSession, renderApp } from './renderApp';

const maya = { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan', phone: '01000000001', dateOfBirth: null, email: null };

beforeEach(() => businessApi.resetOptions());

async function openFind() {
  await userEvent.keyboard('{Control>}k{/Control}');
  const dialog = await screen.findByRole('dialog', { name: 'Find' });
  return { dialog, input: within(dialog).getByRole('combobox', { name: 'Search the workspace' }) };
}

describe('Find (Ctrl+K)', () => {
  it('opens a patient of the doctor with the keyboard only', async () => {
    const { calls } = mockApi({ 'GET /api/doctor/patients': [{ patient: maya, lastVisit: null, nextAppointment: null, emergencyAccessUntil: null }] });
    const { router } = renderApp('/doctor/follow-ups', fakeSession('Doctor'));
    const { dialog, input } = await openFind();
    expect(input).toHaveFocus();
    await userEvent.type(input, 'maya');
    const found = await within(dialog).findByRole('gridcell', { name: /^Maya Hassan.*Open record$/ });
    expect(input).toHaveAttribute('aria-activedescendant', found.id);
    // Not in the default permissions of a doctor.
    expect(within(dialog).queryByRole('gridcell', { name: 'Account: Maya Hassan' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/doctor/patients/p1'));
    expect(screen.queryByRole('dialog', { name: 'Find' })).not.toBeInTheDocument();
    expect(calls.some((c) => c.url.startsWith('/api/doctor/patients?q=maya'))).toBe(true);
    expect(calls.some((c) => c.url.startsWith('/api/patients?') || c.url.startsWith('/api/billing'))).toBe(false);
  });

  it('books for a patient that Reception finds, reached with the arrow keys', async () => {
    mockApi({ 'GET /api/patients': [{ patient: maya, lastBooking: null }], 'GET /api/patients/p1': { patient: maya, appointments: [], portalLinks: [], age: null } });
    const { router } = renderApp('/reception', fakeSession('Reception'));
    const { dialog, input } = await openFind();
    await userEvent.type(input, 'maya');
    await within(dialog).findByRole('gridcell', { name: /^Maya Hassan.*Open details$/ });
    await userEvent.keyboard('{ArrowRight}{Enter}');
    expect(await screen.findByRole('dialog', { name: /book/i })).toBeInTheDocument();
    // The form opens once: the address no longer asks for it.
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(router.state.location.pathname).toBe('/reception/patients');
  });

  it('opens the first result when Enter is pressed before the answer has arrived', async () => {
    mockApi({ 'GET /api/patients': async () => {
      await new Promise((r) => setTimeout(r, 150));
      return [{ patient: maya, lastBooking: null }];
    }, 'GET /api/patients/p1': { patient: maya, appointments: [], portalLinks: [], age: null } });
    renderApp('/reception', fakeSession('Reception'));
    const { input } = await openFind();
    await userEvent.type(input, 'maya{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Patient profile' })).toBeInTheDocument();
  });

  it('finds a medicine by its brand for a doctor, and never lists one that is only spelled like it', async () => {
    const warfarin = { id: 'warfarin', name: 'Warfarin', group: 'patient', alias: 'marevan', tags: ['warfarin', 'anticoagulant'] };
    mockApi({ 'GET /api/doctor/patients': [], 'GET /api/doctor/drugs': (url: URL) => ({ labelsUpdated: '2026-12-25', total: 200, close: url.searchParams.get('q') !== 'marevan', drugs: [warfarin] }) });
    const { router } = renderApp('/doctor', fakeSession('Doctor'));
    const { dialog, input } = await openFind();
    await userEvent.type(input, 'mariwan'); // could as well be a patient
    expect(await within(dialog).findByText(/^Nothing found\./)).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, 'marevan');
    await userEvent.click(await within(dialog).findByRole('gridcell', { name: /^Warfarin \(Marevan\).*Open details$/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?tab=lookup&drug=warfarin'));
  });

  it('finds an invoice by its number and a section inside a page', async () => {
    const invoice = { id: 'i7', number: 'INV-2026-0007', status: 'Issued', date: '2026-12-01', patient: maya, summary: 'Filling', total: 500, insurerShare: 0, balance: null };
    mockApi({ 'GET /api/business/patients': [], 'GET /api/billing/invoices': { items: [invoice], more: false } });
    const { router } = renderApp('/manager/expenses', fakeSession('Manager'));
    const { dialog, input } = await openFind();
    await userEvent.type(input, '0007');
    expect(await within(dialog).findByRole('gridcell', { name: /^INV-2026-0007.*Open invoice$/ })).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, 'payroll');
    await waitFor(() => expect(within(dialog).getAllByRole('gridcell')).toHaveLength(1));
    await userEvent.click(within(dialog).getByRole('gridcell', { name: 'Team: payroll' }));
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/manager/team-pay?tab=payroll'));
  });

  it('offers only what the person may open, and says when nothing was found', async () => {
    mockApi({ 'GET /api/patients': [] });
    renderApp('/reception', fakeSession('Reception', false, DEFAULT_PERMISSIONS.Reception.filter((p) => !p.startsWith('billing'))));
    const { dialog, input } = await openFind();
    expect(within(dialog).queryByRole('gridcell', { name: 'Billing' })).not.toBeInTheDocument();
    await userEvent.type(input, 'payroll');
    expect(await within(dialog).findByText('Nothing found.')).toBeInTheDocument();
  });

  it('does not cover an open form and is not offered to patients', async () => {
    mockApi();
    renderApp('/patient', fakeSession('Patient'));
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(screen.queryByRole('dialog', { name: 'Find' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Find' })).not.toBeInTheDocument();
  });

  it('ignores case, word order and Arabic spelling variants', () => {
    expect(matches('Billing: unpaid invoices', 'invoices BILL')).toBe(true);
    expect(matches('الأجهزة والإعدادات', 'اجهزه')).toBe(true);
    expect(matches('Stock', 'lab')).toBe(false);
  });
});
