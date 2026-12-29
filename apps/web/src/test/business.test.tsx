import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { NAVIGATION, visibleItems } from '../components/layout/navigation';
import { businessApi, type InvoiceDetail } from '../data/business';
import { amountProblem, formatMoney, parseMoney, splitCents } from '../lib/money';
import { emptyFinance, emptyOperations, emptyOverview } from './businessFixtures';
import { mockApi } from './mockApi';
import { DEFAULT_PERMISSIONS, fakeSession, jsonResponse, renderApp } from './renderApp';

beforeEach(() => {
  businessApi.resetOptions();
  mockApi();
});

describe('money maths (whole piastres, never floating point)', () => {
  it('parses amounts with at most two decimals and refuses anything else', () => {
    expect(parseMoney('250')).toBe(25000);
    expect(parseMoney('250.5')).toBe(25050);
    expect(parseMoney('0.10')).toBe(10);
    expect(parseMoney('1,234.56')).toBe(123456);
    expect(parseMoney('0.1 ')).toBe(10);
    for (const bad of ['', 'abc', '1.234', '-5', '1e3', '10000000', '12.']) expect(parseMoney(bad)).toBeNull();
  });

  it('splits exactly, the extra piastres going to the first parts (same rule as the server)', () => {
    expect(splitCents(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitCents(100, 7).reduce((a, b) => a + b, 0)).toBe(100);
    expect(splitCents(5, 2)).toEqual([3, 2]);
  });

  it('formats in EGP with two decimals and explains bad input', () => {
    expect(formatMoney(1234.5)).toBe('EGP\u00a01,234.50');
    expect(formatMoney(0.1 + 0.2)).toBe('EGP\u00a00.30');
    expect(amountProblem('0')).toMatch(/above zero/);
    expect(amountProblem('0', { allowZero: true })).toBeUndefined();
    expect(amountProblem('600', { maxCents: 50000 })).toBe('At most EGP\u00a0500.00.');
  });
});

describe('navigation follows the permissions', () => {
  const labels = (role: 'Doctor' | 'Reception' | 'Manager', perms: string[]) => visibleItems(NAVIGATION[role].items, perms).map((i) => i.label);

  it('gives each role its default business pages', () => {
    expect(labels('Doctor', DEFAULT_PERMISSIONS.Doctor)).toContain('Lab & supplies');
    expect(labels('Doctor', DEFAULT_PERMISSIONS.Doctor)).not.toContain('Billing');
    expect(labels('Reception', DEFAULT_PERMISSIONS.Reception)).toEqual(expect.arrayContaining(['Billing', 'Insurance claims', 'Lab & supplies']));
    expect(labels('Reception', DEFAULT_PERMISSIONS.Reception)).not.toContain('Reports');
    expect(labels('Manager', DEFAULT_PERMISSIONS.Manager)).toEqual(['Overview', 'Billing', 'Insurance claims', 'Expenses', 'Team & pay', 'Lab & supplies', 'Reports', 'Settings']);
  });

  it('shows an extra page when the manager grants it', async () => {
    renderApp('/reception/reports', fakeSession('Reception', false, [...DEFAULT_PERMISSIONS.Reception, 'reports.view']));
    const nav = screen.getByRole('navigation', { name: 'Reception desk navigation' });
    expect(within(nav).getByRole('link', { name: 'Reports' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('the manager has no clinical pages', () => {
    const items = NAVIGATION.Manager.items.map((i) => i.to);
    expect(items.some((to) => /patients|visits|schedule|follow-ups|templates/.test(to))).toBe(false);
  });

  it('sends a manager away from clinical screens', async () => {
    renderApp('/doctor/patients', fakeSession('Manager'));
    expect(await screen.findByText(/not available to your role/i)).toBeInTheDocument();
  });
});

const issued: InvoiceDetail = {
  id: 'inv1',
  number: 'INV-2026-00007',
  status: 'Unpaid',
  version: 3,
  date: '2026-12-02',
  note: null,
  patient: { id: 'p1', code: 'P-1001', fullName: 'Maya Hassan' },
  branch: 'Main clinic',
  createdBy: 'Sara Ahmed',
  issuedBy: 'Sara Ahmed',
  policy: null,
  lines: [{ id: 'l1', description: 'Composite filling', tooth: 36, quantity: 1, unitPrice: 600, discount: 0, total: 600, covered: true, insurerShare: 0, doctorId: 'd1', doctor: 'Dr. Layla Ahmed', priceItemId: 'pi1', stepId: 's1' }],
  total: 600,
  insurerShare: 0,
  patientShare: 600,
  balance: { charged: 600, owed: 500, insurerOwed: 0, patientPaid: 100, insurerPaid: 0 },
  credit: 0,
  entries: [],
  plan: null,
  claim: null,
  cancelled: null,
};

describe('taking a payment on an invoice', () => {
  it('refuses more than is owed before sending, then records it once with a request id', async () => {
    const { calls } = mockApi({
      'GET /api/billing/invoices/inv1': issued,
      'POST /api/billing/payments': () => jsonResponse({ paymentId: 'pay1', number: 'RCP-2026-00011' }, 201),
    });
    renderApp('/reception/billing/invoices/inv1', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'Take payment' }));
    const dialog = await screen.findByRole('dialog');
    const amount = within(dialog).getByLabelText(/amount received/i);
    expect(amount).toHaveValue('500');
    await userEvent.clear(amount);
    await userEvent.type(amount, '500.01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(await within(dialog).findByText(/At most EGP 500.00/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.clear(amount);
    await userEvent.type(amount, '200.50');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Card' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(await within(dialog).findByText('Receipt RCP-2026-00011')).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toMatchObject({ patientId: 'p1', invoiceId: 'inv1', amount: 200.5, method: 'Card' });
    expect((post.body as { requestId: string }).requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(within(dialog).getByRole('link', { name: /print receipt/i })).toHaveAttribute('href', '/print/receipt/pay1');
  });

  it('sends the same request id again after a failed attempt, so the payment is never recorded twice', async () => {
    let attempt = 0;
    const { calls } = mockApi({
      'GET /api/billing/invoices/inv1': issued,
      'POST /api/billing/payments': () => (++attempt === 1 ? jsonResponse({ title: 'Server error' }, 503) : jsonResponse({ paymentId: 'pay1', number: 'RCP-2026-00011' }, 201)),
    });
    renderApp('/reception/billing/invoices/inv1', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'Take payment' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(await within(dialog).findByText('Receipt RCP-2026-00011')).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === 'POST').map((c) => (c.body as { requestId: string }).requestId);
    expect(posts).toHaveLength(2);
    expect(posts[0]).toBe(posts[1]);
  });

  it('hides corrections from someone without the correction permission', async () => {
    mockApi({ 'GET /api/billing/invoices/inv1': issued });
    renderApp('/reception/billing/invoices/inv1', fakeSession('Reception'));
    await screen.findByRole('button', { name: 'Take payment' });
    expect(screen.queryByRole('button', { name: /credit note/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cancel invoice/i })).not.toBeInTheDocument();
  });

  it('cancelling needs a reason and is sent with it', async () => {
    const { calls } = mockApi({
      'GET /api/billing/invoices/inv1': issued,
      'POST /api/billing/invoices/inv1/cancel': { ...issued, status: 'Void', version: 4, cancelled: { on: '2026-12-02', by: 'Mona Farid', reason: 'Billed twice' } },
    });
    renderApp('/manager/billing/invoices/inv1', fakeSession('Manager'));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel invoice' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel invoice' }));
    expect(await within(dialog).findByText(/short reason/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/reason/i), 'Billed twice');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel invoice' }));
    expect(await screen.findByText(/Cancelled on/)).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/cancel'))?.body).toEqual({ reason: 'Billed twice' });
  });

  it('a payment plan must add up to what is owed', async () => {
    const { calls } = mockApi({ 'GET /api/billing/invoices/inv1': issued, 'POST /api/billing/invoices/inv1/plan': { ...issued, version: 4 } });
    renderApp('/reception/billing/invoices/inv1', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'Payment plan' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Installment 1 amount')).toHaveValue('166.67');
    expect(within(dialog).getByLabelText('Installment 3 amount')).toHaveValue('166.66');
    await userEvent.clear(within(dialog).getByLabelText('Installment 3 amount'));
    await userEvent.type(within(dialog).getByLabelText('Installment 3 amount'), '100');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Agree plan' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/add up to EGP 433.34, but EGP 500.00 is owed/);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('draft invoices', () => {
  const draft: InvoiceDetail = { ...issued, number: null, status: 'Draft', balance: { charged: 0, owed: 0, insurerOwed: 0, patientPaid: 0, insurerPaid: 0 } };

  it('Reception keeps list prices; the insurer-share change on issue is explained', async () => {
    const { calls } = mockApi({
      'GET /api/billing/invoices/inv1': draft,
      'GET /api/billing/patients/p1': { patient: { ...issued.patient, phone: '0100' }, balance: { owed: 0, insurerOwed: 0, credit: 0 }, invoices: [], entries: [], unbilled: [], policies: [] },
      'POST /api/billing/invoices/inv1/issue': () => jsonResponse({ title: "The insurer's share changed", detail: "Another invoice used part of the yearly limit. The insurer's share is now EGP 100.00. Check the invoice and issue it again." }, 409),
    });
    renderApp('/reception/billing/invoices/inv1', fakeSession('Reception'));
    expect(await screen.findByLabelText('Line 1 price')).toBeDisabled();
    expect(screen.getByLabelText('Line 1 discount')).toBeDisabled();
    expect(screen.getByText(/You can use list prices/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Issue invoice' }));
    expect(await screen.findByText(/insurer's share is now EGP 100.00/)).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/issue'))?.body).toEqual({ version: 3 });
  });

  it('a manager can set a discount; a discount above the line is refused before saving', async () => {
    const { calls } = mockApi({
      'GET /api/billing/invoices/inv1': draft,
      'GET /api/billing/patients/p1': { patient: { ...issued.patient, phone: '0100' }, balance: { owed: 0, insurerOwed: 0, credit: 0 }, invoices: [], entries: [], unbilled: [], policies: [] },
    });
    renderApp('/manager/billing/invoices/inv1', fakeSession('Manager'));
    const discount = await screen.findByLabelText('Line 1 discount');
    expect(discount).toBeEnabled();
    await userEvent.type(discount, '700');
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/discount cannot be more than the line/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});

describe('manager screens', () => {
  it('the overview lists what needs attention with links to act on it', async () => {
    mockApi({ 'GET /api/reports/overview': { ...emptyOverview, owed: 1250, attention: { ...emptyOverview.attention, unbilled: 3, unbilledAmount: 1800, equipmentOut: 1, claimsToSend: 2 } } });
    renderApp('/manager', fakeSession('Manager'));
    expect(await screen.findByText(/1 piece of equipment out of service/)).toBeInTheDocument();
    expect(screen.getByText(/3 finished treatments not billed yet \(EGP 1,800.00/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Claims' })).toHaveAttribute('href', '/manager/insurance?tab=toSend');
    expect(screen.getByText('EGP 1,250.00')).toBeInTheDocument();
  });

  it('the money report has a chart with a table alternative', async () => {
    mockApi({
      'GET /api/reports/finance': { ...emptyFinance, received: 900, result: 400, expenses: 500, months: [{ month: '2026-11', charged: 1000, received: 700, spent: 300 }, { month: '2026-12', charged: 400, received: 200, spent: 200 }] },
    });
    renderApp('/manager/reports', fakeSession('Manager'));
    expect(await screen.findByRole('img', { name: /Charged, received and spent per month/ })).toBeInTheDocument();
    await userEvent.click(screen.getByText('Show as a table'));
    const table = screen.getByRole('table', { name: 'Money per month' });
    expect(within(table).getByText('EGP 700.00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Money history \(CSV\)/ })).toHaveAttribute('href', expect.stringContaining('/api/reports/export/ledger?from='));
  });

  it('the activity report shows a busy-hours heatmap', async () => {
    mockApi({ 'GET /api/reports/operations': { ...emptyOperations, busy: [{ day: 0, hour: 10, count: 4 }, { day: 1, hour: 11, count: 1 }] } });
    renderApp('/manager/reports?tab=operations', fakeSession('Manager'));
    expect(await screen.findByRole('img', { name: /Bookings by weekday and hour/ })).toBeInTheDocument();
    expect(screen.getByText(/most: 4 in one hour/)).toBeInTheDocument();
  });

  it('a manager account cannot be given a smaller set of permissions', async () => {
    mockApi({
      'GET /api/manage/staff': {
        permissions: [{ key: 'billing.view', group: 'Billing', label: 'See billing', description: 'Accounts and invoices.' }],
        staff: [{ id: 'm1', fullName: 'Mona Farid', role: 'Manager', active: true, branchId: 'b1', branch: 'Main clinic', permissions: ['billing.view'], defaults: ['billing.view'], custom: false }],
      },
    });
    renderApp('/manager/settings?tab=people', fakeSession('Manager'));
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/always has every business permission/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /See billing/ })).not.toBeInTheDocument();
  });
});

describe('supplies and sterilisation', () => {
  it('a traceable item cannot be used without the patient and the lot', async () => {
    const item = { id: 'i1', name: 'Implant 4.0 x 10', category: 'Implants', unit: 'pieces', lowAt: 1, expires: true, tracePatient: true, active: true, version: 1, left: 3, expired: 0, elsewhere: 0, nextExpiry: '2027-06-01', expiresSoon: false, low: false };
    const { calls } = mockApi({
      'GET /api/stock/items': { branchId: 'b1', items: [item] },
      'GET /api/stock/items/i1': { ...item, batches: [{ id: 'bt1', branchId: 'b1', branch: 'Main clinic', lot: 'LOT-77', expiresOn: '2027-06-01', expired: false, receivedOn: '2026-11-01', supplier: null, unitCost: null, left: 3 }], movements: [] },
    });
    renderApp('/reception/supplies', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'Use' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record use' }));
    expect(await within(dialog).findByText(/must be traceable/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a failed spore test lists the loads to recall', async () => {
    const cycle = { id: 'c1', number: 'STE-2026-00003', equipmentId: 'e1', equipment: 'Autoclave A', date: '2026-12-01', time: '10:00', program: '134 °C', load: '3 kits', machine: 'Pass', indicator: 'Pass', sporeTest: 'Pending', note: null, passed: true, by: 'Sara Ahmed', sporeReadBy: null, sporeReadOn: null };
    mockApi({
      'GET /api/equipment/cycles': { items: [cycle], waiting: 1 },
      'GET /api/equipment': [{ id: 'e1', name: 'Autoclave A', kind: 'Autoclave', serialNumber: null, branchId: 'b1', branch: 'Main clinic', location: null, serviceEveryDays: null, nextServiceOn: null, lastServiceOn: null, service: null, outOfService: false, active: true, version: 1 }],
      'POST /api/equipment/cycles/c1/spore-test': { result: 'Fail', affected: [cycle, { ...cycle, id: 'c0', number: 'STE-2026-00002', load: '2 kits' }] },
    });
    const confirm = window.confirm;
    window.confirm = () => true;
    try {
      renderApp('/reception/supplies?tab=sterilization', fakeSession('Reception'));
      await userEvent.click(await screen.findByRole('button', { name: 'Failed' }));
      const dialog = await screen.findByRole('dialog', { name: 'Spore test failed' });
      expect(within(dialog).getByText(/STE-2026-00002/)).toBeInTheDocument();
    } finally {
      window.confirm = confirm;
    }
  });
});

describe('my work and my bills', () => {
  it('a forgotten clock-out asks for the time the person left', async () => {
    const { calls } = mockApi({
      'GET /api/team/me': { month: '2026-12', open: { id: 'a1', date: '2026-12-01', time: '09:02', branch: 'Main clinic', forgotten: true }, minutes: 0, days: 0, entries: [], leave: [], payslips: [] },
      'POST /api/team/clock-out': () => new Response(null, { status: 204 }),
    });
    renderApp('/reception/account', fakeSession('Reception'));
    expect(await screen.findByText(/You did not clock out on/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('I left at'), '17:30');
    await userEvent.click(screen.getByRole('button', { name: 'Clock out' }));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/team/clock-out')?.body).toEqual({ leftAt: '17:30' }));
  });

  it('the patient sees invoices, installments and payments, read-only', async () => {
    mockApi({
      'GET /api/portal/bills': {
        owed: 300,
        credit: 0,
        invoices: [
          {
            id: 'inv1', number: 'INV-2026-00007', date: '2026-12-02', cancelled: false, total: 600, charged: 600, insurerOwed: 0, insurerPaid: 0, paid: 300, owed: 300,
            lines: [{ description: 'Composite filling', tooth: 36, quantity: 1, total: 600 }],
            installments: [
              { id: 'x1', number: 1, dueOn: '2026-12-02', amount: 300, left: 0, state: 'Paid' },
              { id: 'x2', number: 2, dueOn: '2027-01-02', amount: 300, left: 300, state: 'Due' },
            ],
          },
        ],
        payments: [{ id: 'pay1', number: 'RCP-2026-00011', date: '2026-12-02', amount: 300, method: 'Cash' }],
      },
    });
    renderApp('/patient/bills', fakeSession('Patient'));
    expect(await screen.findByText('Invoice INV-2026-00007')).toBeInTheDocument();
    expect(screen.getByText('EGP 300.00 to pay')).toBeInTheDocument();
    expect(screen.getByText(/Installment 2/)).toBeInTheDocument();
    expect(screen.getByText('RCP-2026-00011')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pay/i })).not.toBeInTheDocument();
  });
});
