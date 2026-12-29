/** Empty but correctly shaped answers of the Phase 8 business API, used as mockApi defaults (synthetic data only). */
export const branchMain = { id: 'b1', name: 'Main clinic' };

export const businessOptions = {
  currency: 'EGP',
  methods: ['Cash', 'Card', 'Bank transfer', 'Mobile wallet', 'Cheque'],
  expenseCategories: ['Rent', 'Utilities', 'Supplies and materials', 'Laboratory', 'Equipment', 'Maintenance', 'Marketing', 'Taxes and licences', 'Other'],
  stockCategories: ['Consumables', 'Materials', 'Medicines and anaesthetics', 'Implants', 'Instruments', 'Office', 'Other'],
  labWorks: ['Crown', 'Bridge', 'Veneer', 'Inlay or onlay', 'Full denture', 'Partial denture', 'Denture repair', 'Implant crown', 'Night guard', 'Orthodontic appliance', 'Study models', 'Other'],
  equipmentKinds: ['Autoclave', 'Dental chair', 'X-ray', 'Compressor', 'Curing light', 'Other'],
  equipmentRecords: ['Service', 'Repair', 'Fault', 'Test'],
  sterilizationPrograms: ['134 °C', '121 °C', 'Bowie-Dick or helix test', 'Other'],
  leaveTypes: ['Annual', 'Sick', 'Unpaid', 'Other'],
  branches: [branchMain],
  myBranchId: 'b1',
  doctors: [{ id: 'd1', name: 'Dr. Layla Ahmed' }],
};

export const emptyOverview = {
  date: '2026-12-02',
  received: 0,
  receivedMonth: 0,
  chargedMonth: 0,
  owed: 0,
  insurerOwed: 0,
  credit: 0,
  atWork: 0,
  appointments: { booked: 0, waiting: 0, withDoctor: 0, completed: 0, noShow: 0 },
  attention: {
    unbilled: 0, unbilledAmount: 0, unpriced: 0, lateInstallments: 0, lateInstallmentsAmount: 0, claimsToSend: 0, claimsLate: 0, stockLow: 0, stockExpiring: 0, stockExpired: 0,
    labLate: 0, equipmentOut: 0, equipmentService: 0, sporeTests: 0, forgottenClockOuts: 0,
  },
};

export const emptyFinance = {
  from: '2026-12-01', to: '2026-12-02', charged: 0, invoiced: 0, corrections: 0, received: 0, refunds: 0, fromInsurers: 0, expenses: 0, payroll: 0, result: 0, discounts: 0,
  methods: [], categories: [], doctors: [], work: [], months: [{ month: '2026-12', charged: 0, received: 0, spent: 0 }],
};

export const emptyOperations = {
  from: '2026-12-01', to: '2026-12-02', appointments: 0, completed: 0, cancelled: 0, noShow: 0, noShowRate: null, online: 0, newPatients: 0,
  wait: { measured: 0, median: null, p90: null }, visit: { measured: 0, median: null }, services: [], doctors: [], busy: [], labs: [], sterilization: { cycles: 0, failed: 0 },
};

/** GET defaults by path; undefined when the path is not a business path. */
export function businessDefault(path: string): unknown {
  if (path === '/api/business/options') return businessOptions;
  if (path === '/api/business/prices') return [];
  if (path === '/api/business/patients') return [];
  if (path === '/api/billing/unbilled' || path === '/api/billing/installments') return [];
  if (path === '/api/billing/invoices') return { items: [], more: false };
  if (path === '/api/billing/day') return { date: '2026-12-02', total: 0, methods: [], entries: [] };
  if (path === '/api/insurance/claims') return { items: [], more: false };
  if (path === '/api/insurance/companies') return [];
  if (path === '/api/manage/prices') return { items: [], missing: [] };
  if (path === '/api/manage/expenses') return { month: '2026-12', total: 0, categories: [], items: [] };
  if (path === '/api/manage/branches') return [{ ...branchMain, address: null, phone: null, active: true, version: 1, staff: 4 }];
  if (path === '/api/manage/staff') return { permissions: [], staff: [] };
  if (path === '/api/manage/activity') return { items: [], nextBefore: null };
  if (path === '/api/team/me') return { month: '2026-12', open: null, minutes: 0, days: 0, entries: [], leave: [], payslips: [] };
  if (path === '/api/team/attendance') return { month: '2026-12', staff: [], entries: [], leave: [] };
  if (path === '/api/team/pay' || path === '/api/team/payroll') return [];
  if (path.startsWith('/api/team/payroll/')) return { month: path.slice(-7), status: 'None', over: true, payslips: [], total: 0 };
  if (path === '/api/stock/items') return { branchId: 'b1', items: [] };
  if (path === '/api/stock/suppliers') return [];
  if (path === '/api/lab/orders') return { items: [], more: false };
  if (path === '/api/lab/labs') return [];
  if (path === '/api/equipment') return [];
  if (path === '/api/equipment/cycles') return { items: [], waiting: 0 };
  if (path === '/api/reports/overview') return emptyOverview;
  if (path === '/api/reports/finance') return emptyFinance;
  if (path === '/api/reports/receivables') return { patients: [], insurers: [] };
  if (path === '/api/reports/operations') return emptyOperations;
  if (path.startsWith('/api/doctor/plans/') && path.endsWith('/estimate')) return { insurer: null, severalPolicies: false, options: [] };
  if (path === '/api/portal/bills') return { owed: 0, credit: 0, invoices: [], payments: [] };
  return undefined;
}
