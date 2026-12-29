/**
 * Phase 8 business API: billing, insurance, the Manager's settings, team and pay, stock, laboratory work, equipment and
 * reports. The server checks every permission again; these functions only shape requests and responses.
 */
import { api } from '../lib/api';
import type { IsoDate } from './model';
import { locale } from '../i18n/language';

const q = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString();
  return s ? `?${s}` : '';
};

export const PERMISSION = {
  billingView: 'billing.view', billingInvoice: 'billing.invoice', billingCollect: 'billing.collect', billingPrice: 'billing.price', billingRefund: 'billing.refund',
  billingAdjust: 'billing.adjust', insuranceClaims: 'insurance.claims', insuranceManage: 'insurance.manage', pricesManage: 'prices.manage', expensesManage: 'expenses.manage',
  payrollManage: 'payroll.manage', attendanceManage: 'attendance.manage', reportsView: 'reports.view', stockUse: 'stock.use', stockManage: 'stock.manage', labManage: 'lab.manage',
  equipmentLog: 'equipment.log', equipmentManage: 'equipment.manage', settingsManage: 'settings.manage',
} as const;

export interface Named { id: string; name: string }
export interface PatientRef { id: string; code: string; fullName: string }

export interface BusinessOptions {
  currency: string;
  methods: string[];
  expenseCategories: string[];
  stockCategories: string[];
  labWorks: string[];
  equipmentKinds: string[];
  equipmentRecords: string[];
  sterilizationPrograms: string[];
  leaveTypes: string[];
  branches: Named[];
  myBranchId: string;
  doctors: Named[];
}

let optionsCache: Promise<BusinessOptions> | null = null;
export const businessApi = {
  options: () => (optionsCache ??= api.get<BusinessOptions>('/api/business/options').catch((e) => { optionsCache = null; throw e; })),
  resetOptions: () => { optionsCache = null; },
  patients: (term: string) => api.get<(PatientRef & { phone: string | null })[]>(`/api/business/patients${q({ q: term })}`),
  prices: () => api.get<{ id: string; name: string; price: number }[]>('/api/business/prices'),
};

// ---------------- Billing ----------------

export type InvoiceState = 'Draft' | 'Unpaid' | 'PartlyPaid' | 'Paid' | 'WithInsurer' | 'Void';
export type LedgerKind = 'Invoice' | 'Payment' | 'CreditUsed' | 'Refund' | 'CreditNote' | 'Void' | 'InsurerPayment' | 'InsurerToPatient' | 'InsurerWriteOff';

export interface LedgerEntry {
  id: string; kind: LedgerKind; number: string | null; at: string; date: IsoDate; time: string; by: string | null; invoiceId: string | null; invoiceNumber: string | null;
  charge: number; owed: number; insurerOwed: number; cash: number; credit: number; method: string | null; reference: string | null; reason: string | null; refundOfId: string | null;
}
export interface EntryRow { entry: LedgerEntry; refunded: number }

export interface UnbilledWork { stepId: string; patientId: string; procedure: string; tooth: number | null; doneOn: IsoDate; doctorId: string; doctorName: string; branchId: string; priceItemId: string | null; price: number | null }

export interface Policy { id: string; companyId: string; company: string; memberNumber: string; coverPercent: number; yearlyLimit: number | null; validTo: IsoDate | null; active: boolean; version: number; valid: boolean; limitLeft: number | null }

export interface InvoiceRow { id: string; number: string | null; status: InvoiceState; date: IsoDate; patient: PatientRef; summary: string; total: number; owed: number; insurerOwed: number }

export interface Account {
  patient: PatientRef & { phone: string };
  balance: { owed: number; insurerOwed: number; credit: number };
  invoices: InvoiceRow[];
  entries: EntryRow[];
  unbilled: UnbilledWork[];
  policies: Policy[];
}

export interface InvoiceLine { id: string; description: string; tooth: number | null; quantity: number; unitPrice: number; discount: number; total: number; covered: boolean; insurerShare: number; doctorId: string | null; doctor: string | null; priceItemId: string | null; stepId: string | null }
export interface InstallmentState { id: string; number: number; dueOn: IsoDate; amount: number; left: number; state: 'Paid' | 'Overdue' | 'PartlyPaid' | 'Due' }
export interface InvoiceBalance { charged: number; owed: number; insurerOwed: number; patientPaid: number; insurerPaid: number }

export interface InvoiceDetail {
  id: string; number: string | null; status: InvoiceState; version: number; date: IsoDate; note: string | null; patient: PatientRef; branch: string; createdBy: string | null; issuedBy: string | null;
  policy: Policy | null; lines: InvoiceLine[]; total: number; insurerShare: number; patientShare: number; balance: InvoiceBalance; credit: number; entries: EntryRow[];
  plan: { id: string; amount: number; agreedOn: IsoDate; installments: InstallmentState[] } | null;
  claim: { id: string; number: string; status: ClaimStatus } | null;
  cancelled: { on: IsoDate; by: string | null; reason: string } | null;
}

export interface LineInput { id?: string; description: string; tooth: number | null; quantity: number; unitPrice: number; discount: number; covered: boolean; doctorId: string | null; priceItemId: string | null; stepId: string | null }

export interface DueInstallment { invoiceId: string; invoiceNumber: string | null; patientId: string; patientName: string; patientCode: string; phone: string; number: number; of: number; dueOn: IsoDate; left: number; overdue: boolean }

export interface ReceiptDetail {
  entry: LedgerEntry; patient: PatientRef; invoice: { id: string; number: string | null; total: number } | null; owedThen: number | null; creditThen: number; branch: string;
  refundOf: string | null; refunds: { id: string; number: string; amount: number; on: IsoDate }[];
}

export interface DaySheet {
  date: IsoDate; total: number;
  methods: { method: string; taken: number; givenBack: number; net: number }[];
  entries: { entry: LedgerEntry; patient: PatientRef }[];
}

export const billingApi = {
  account: (patientId: string) => api.get<Account>(`/api/billing/patients/${patientId}`),
  unbilled: () => api.get<{ patient: PatientRef & { phone: string }; lastDoneOn: IsoDate; total: number; work: UnbilledWork[] }[]>('/api/billing/unbilled'),
  noCharge: (stepId: string, reason: string) => api.post<void>('/api/billing/no-charge', { stepId, reason }),
  invoices: (show: string, term?: string, skip = 0) => api.get<{ items: InvoiceRow[]; more: boolean }>(`/api/billing/invoices${q({ show, q: term, skip })}`),
  invoice: (id: string) => api.get<InvoiceDetail>(`/api/billing/invoices/${id}`),
  create: (patientId: string, stepIds: string[]) => api.post<InvoiceDetail>('/api/billing/invoices', { patientId, stepIds }),
  save: (id: string, body: { version: number; note: string; policyId: string | null; lines: LineInput[] }) => api.put<InvoiceDetail>(`/api/billing/invoices/${id}`, body),
  remove: (id: string) => api.del<void>(`/api/billing/invoices/${id}`),
  issue: (id: string, version: number) => api.post<InvoiceDetail>(`/api/billing/invoices/${id}/issue`, { version }),
  creditNote: (id: string, amount: number, reason: string, requestId: string) => api.post<InvoiceDetail>(`/api/billing/invoices/${id}/credit-note`, { amount, reason, requestId }),
  cancel: (id: string, reason: string) => api.post<InvoiceDetail>(`/api/billing/invoices/${id}/cancel`, { reason }),
  pay: (body: { patientId: string; invoiceId: string | null; amount: number; method: string; reference?: string; note?: string; requestId: string }) =>
    api.post<{ paymentId: string; number: string }>('/api/billing/payments', body),
  useCredit: (id: string, amount: number, requestId: string) => api.post<InvoiceDetail>(`/api/billing/invoices/${id}/use-credit`, { amount, requestId }),
  refund: (body: { patientId: string; paymentId: string | null; amount: number; method: string; reference?: string; reason: string; requestId: string }) =>
    api.post<{ refundId: string; number: string }>('/api/billing/refunds', body),
  receipt: (id: string) => api.get<ReceiptDetail>(`/api/billing/payments/${id}`),
  day: (date: IsoDate) => api.get<DaySheet>(`/api/billing/day${q({ date })}`),
  plan: (id: string, installments: { dueOn: IsoDate; amount: number }[]) => api.post<InvoiceDetail>(`/api/billing/invoices/${id}/plan`, { installments }),
  endPlan: (id: string, reason: string) => api.post<InvoiceDetail>(`/api/billing/invoices/${id}/plan/end`, { reason }),
  installments: () => api.get<DueInstallment[]>('/api/billing/installments'),
};

// ---------------- Insurance ----------------

export type ClaimStatus = 'ToSend' | 'Sent' | 'Answered' | 'Closed' | 'Cancelled';
export interface Company { id: string; name: string; phone: string | null; email: string | null; paymentDays: number; active: boolean; version: number; patients: number; owed: number }
export interface Claim {
  id: string; number: string; status: ClaimStatus; version: number; amount: number; approved: number | null; paid: number; owed: number; reference: string | null; company: string; memberNumber: string;
  invoiceId: string; invoiceNumber: string | null; patient: PatientRef; createdOn: IsoDate; sentOn: IsoDate | null; answeredOn: IsoDate | null; dueOn: IsoDate | null; late: boolean;
}
export interface ClaimDetail { claim: Claim; events: { id: number; at: string; by: string | null; action: string; amount: number | null; note: string | null }[] }

export const insuranceApi = {
  companies: () => api.get<Company[]>('/api/insurance/companies'),
  saveCompany: (id: string | null, body: { name: string; phone: string; email: string; paymentDays: number; active: boolean; version: number }) =>
    id ? api.put<{ id: string }>(`/api/insurance/companies/${id}`, body) : api.post<{ id: string }>('/api/insurance/companies', body),
  savePolicy: (id: string | null, body: { patientId: string; companyId: string; memberNumber: string; coverPercent: number; yearlyLimit: number | null; validTo: IsoDate | null; active: boolean; version: number }) =>
    id ? api.put<{ id: string }>(`/api/insurance/policies/${id}`, body) : api.post<{ id: string }>('/api/insurance/policies', body),
  claims: (show: string, term?: string, skip = 0) => api.get<{ items: Claim[]; more: boolean }>(`/api/insurance/claims${q({ show, q: term, skip })}`),
  claim: (id: string) => api.get<ClaimDetail>(`/api/insurance/claims/${id}`),
  sent: (id: string, body: { on: IsoDate; reference: string; version: number }) => api.post<ClaimDetail>(`/api/insurance/claims/${id}/sent`, body),
  answer: (id: string, body: { on: IsoDate; approved: number; reference: string; note: string; version: number }) => api.post<ClaimDetail>(`/api/insurance/claims/${id}/answer`, body),
  payment: (id: string, body: { amount: number; method: string; reference: string; requestId: string }) => api.post<ClaimDetail>(`/api/insurance/claims/${id}/payment`, body),
  shortfall: (id: string, body: { amount: number; to: 'patient' | 'clinic'; reason: string; requestId: string }) => api.post<ClaimDetail>(`/api/insurance/claims/${id}/shortfall`, body),
};

// ---------------- Manager settings ----------------

export interface PriceItem { id: string; name: string; price: number; active: boolean; version: number }
export interface Expense {
  id: string; number: string; category: string; description: string; paidTo: string | null; amount: number; paidOn: IsoDate; method: string; reference: string | null; branch: string; recordedBy: string | null;
  cancelled: { by: string | null; on: IsoDate; reason: string } | null;
}
export interface Branch { id: string; name: string; address: string | null; phone: string | null; active: boolean; version: number; staff: number }
export interface PermissionInfo { key: string; group: string; label: string; description: string }
export interface StaffPermissions { id: string; fullName: string; role: string; active: boolean; branchId: string; branch: string; permissions: string[]; defaults: string[]; custom: boolean }

export const manageApi = {
  prices: () => api.get<{ items: PriceItem[]; missing: string[] }>('/api/manage/prices'),
  priceHistory: (id: string) => api.get<{ id: number; oldPrice: number | null; newPrice: number; at: string; by: string | null }[]>(`/api/manage/prices/${id}/history`),
  savePrice: (id: string | null, body: { name: string; price: number; active: boolean; version: number }) =>
    id ? api.put<{ id: string }>(`/api/manage/prices/${id}`, body) : api.post<{ id: string }>('/api/manage/prices', body),
  expenses: (month: string) => api.get<{ month: string; total: number; categories: { category: string; total: number }[]; items: Expense[] }>(`/api/manage/expenses${q({ month })}`),
  addExpense: (body: { category: string; description: string; paidTo: string; amount: number; paidOn: IsoDate; method: string; reference: string; branchId: string | null; requestId: string }) =>
    api.post<{ id: string; number: string }>('/api/manage/expenses', body),
  cancelExpense: (id: string, reason: string) => api.post<void>(`/api/manage/expenses/${id}/cancel`, { reason }),
  branches: () => api.get<Branch[]>('/api/manage/branches'),
  saveBranch: (id: string | null, body: { name: string; address: string; phone: string; active: boolean; version: number }) =>
    id ? api.put<{ id: string }>(`/api/manage/branches/${id}`, body) : api.post<{ id: string }>('/api/manage/branches', body),
  staff: () => api.get<{ permissions: PermissionInfo[]; staff: StaffPermissions[] }>('/api/manage/staff'),
  saveStaff: (id: string, branchId: string, permissions: string[] | null) => api.put<void>(`/api/manage/staff/${id}`, { branchId, permissions }),
  activity: (before?: number) => api.get<{ items: { id: number; at: string; by: string | null; action: string; about: string | null; detail: string | null }[]; nextBefore: number | null }>(`/api/manage/activity${q({ before })}`),
};

// ---------------- Team and pay ----------------

export interface AttendanceEntry { id: string; version: number; date: IsoDate; in: string; out: string | null; minutes: number; branch: string; corrected: boolean }
export interface LeaveItem { id: string; type: string; from: IsoDate; to: IsoDate; note: string | null }
export interface MyWork {
  month: string; open: { id: string; date: IsoDate; time: string; branch: string; forgotten: boolean } | null; minutes: number; days: number; entries: AttendanceEntry[]; leave: LeaveItem[];
  payslips: { id: string; month: string; status: string; net: number; paidOn: IsoDate | null }[];
}
export interface Payslip {
  id: string; staffId: string; staffName: string; role: string; salary: number; commissionBase: number; commissionPercent: number; commission: number; extra: number; extraReason: string | null;
  deduction: number; deductionReason: string | null; net: number; daysWorked: number; minutesWorked: number; leaveDays: number; unpaidLeaveDays: number;
}
export interface PayrollRun {
  month: string; status: 'None' | 'Draft' | 'Approved' | 'Paid'; version?: number; over: boolean; calculatedAt?: string; recalculate?: boolean; approvedBy?: string | null; approvedAt?: string | null;
  paidBy?: string | null; paidOn?: IsoDate | null; method?: string | null; payslips: Payslip[]; total: number;
}
export interface PayTerms { from: string; monthlySalary: number; commissionPercent: number; by: string | null; setAt: string }
export interface AttendanceMonth {
  month: string;
  staff: { id: string; fullName: string; role: string; minutes: number; days: number; leaveDays: number; open: { date: IsoDate; time: string; forgotten: boolean } | null }[];
  entries: { entry: AttendanceEntry; changes: { by: string | null; on: IsoDate; reason: string; was: string }[] }[];
  leave: { leave: LeaveItem; staff: string | null; staffId: string }[];
}

export const teamApi = {
  me: (month?: string) => api.get<MyWork>(`/api/team/me${q({ month })}`),
  clockIn: (branchId?: string) => api.post<void>('/api/team/clock-in', { branchId }),
  clockOut: (leftAt?: string) => api.post<void>('/api/team/clock-out', { leftAt }),
  payslip: (id: string) => api.get<{ month: string; status: string; paidOn: IsoDate | null; method: string | null; branch: string; slip: Payslip }>(`/api/team/payslips/${id}`),
  attendance: (month: string, staffId?: string) => api.get<AttendanceMonth>(`/api/team/attendance${q({ month, staffId })}`),
  saveEntry: (id: string | null, body: { staffId: string; date: IsoDate; in: string; out: string; reason: string; version: number }) =>
    id ? api.put<{ id: string }>(`/api/team/attendance/${id}`, body) : api.post<{ id: string }>('/api/team/attendance', body),
  removeEntry: (id: string, reason: string) => api.post<void>(`/api/team/attendance/${id}/remove`, { reason }),
  addLeave: (body: { staffId: string; type: string; from: IsoDate; to: IsoDate; note: string }) => api.post<{ id: string }>('/api/team/leave', body),
  cancelLeave: (id: string) => api.post<void>(`/api/team/leave/${id}/cancel`),
  pay: () => api.get<{ id: string; fullName: string; role: string; current: PayTerms | null; history: PayTerms[] }[]>('/api/team/pay'),
  setPay: (staffId: string, body: { fromMonth: string; monthlySalary: number; commissionPercent: number }) => api.post<void>(`/api/team/pay/${staffId}`, body),
  payrolls: () => api.get<{ month: string; status: string; people: number; total: number; paidOn: IsoDate | null }[]>('/api/team/payroll'),
  payroll: (month: string) => api.get<PayrollRun>(`/api/team/payroll/${month}`),
  calculate: (month: string) => api.post<PayrollRun>(`/api/team/payroll/${month}/calculate`),
  adjust: (month: string, id: string, body: { extra: number; extraReason: string; deduction: number; deductionReason: string }) => api.put<PayrollRun>(`/api/team/payroll/${month}/payslips/${id}`, body),
  approve: (month: string, version: number) => api.post<PayrollRun>(`/api/team/payroll/${month}/approve`, { version }),
  paid: (month: string, body: { on: IsoDate; method: string; version: number }) => api.post<PayrollRun>(`/api/team/payroll/${month}/paid`, body),
  commission: (month: string, staffId: string) => api.get<{ invoiceId: string; number: string | null; amount: number }[]>(`/api/team/payroll/${month}/commission/${staffId}`),
};

// ---------------- Stock ----------------

export interface StockItem {
  id: string; name: string; category: string; unit: string; lowAt: number; expires: boolean; tracePatient: boolean; active: boolean; version: number;
  left: number; expired: number; elsewhere: number; nextExpiry: IsoDate | null; expiresSoon: boolean; low: boolean;
}
export interface StockBatch { id: string; branchId: string; branch: string; lot: string | null; expiresOn: IsoDate | null; expired: boolean; receivedOn: IsoDate; supplier: string | null; unitCost: number | null; left: number }
export interface StockMovement { id: string; kind: string; change: number; at: string; by: string | null; reason: string | null; lot: string | null; branch: string; patient: { code: string; name: string | null } | null }
export interface Supplier { id: string; name: string; phone: string | null; active: boolean; version: number }

export const stockApi = {
  items: (branchId?: string) => api.get<{ branchId: string; items: StockItem[] }>(`/api/stock/items${q({ branchId })}`),
  item: (id: string) => api.get<Omit<StockItem, 'left' | 'expired' | 'elsewhere' | 'nextExpiry' | 'expiresSoon' | 'low'> & { batches: StockBatch[]; movements: StockMovement[] }>(`/api/stock/items/${id}`),
  lots: (term: string) => api.get<{ id: string; item: string; unit: string; lot: string; branch: string; expiresOn: IsoDate | null; receivedOn: IsoDate; left: number; movements: StockMovement[] }[]>(`/api/stock/lots${q({ q: term })}`),
  suppliers: () => api.get<Supplier[]>('/api/stock/suppliers'),
  saveSupplier: (id: string | null, body: { name: string; phone: string; active: boolean; version: number }) =>
    id ? api.put<{ id: string }>(`/api/stock/suppliers/${id}`, body) : api.post<{ id: string }>('/api/stock/suppliers', body),
  saveItem: (id: string | null, body: { name: string; category: string; unit: string; lowAt: number; expires: boolean; tracePatient: boolean; active: boolean; version: number }) =>
    id ? api.put<{ id: string }>(`/api/stock/items/${id}`, body) : api.post<{ id: string }>('/api/stock/items', body),
  receive: (body: { itemId: string; branchId?: string; quantity: number; lot: string; expiresOn: IsoDate | null; supplierId: string | null; unitCost: number | null; requestId: string }) => api.post<void>('/api/stock/receive', body),
  use: (body: { itemId: string; branchId?: string; quantity: number; batchId: string | null; patientId: string | null; reason: string; requestId: string }) => api.post<void>('/api/stock/use', body),
  adjust: (body: { batchId: string; kind: 'Discarded' | 'Returned' | 'Count'; quantity: number; reason: string; requestId: string }) => api.post<void>('/api/stock/adjust', body),
  transfer: (body: { batchId: string; toBranchId: string; quantity: number; requestId: string }) => api.post<void>('/api/stock/transfer', body),
};

// ---------------- Laboratory work ----------------

export type LabStatus = 'Ordered' | 'Sent' | 'Received' | 'Fitted' | 'Cancelled';
export interface LabOrder {
  id: string; number: string; version: number; status: LabStatus; patient: PatientRef; doctorId: string; doctor: string; labId: string; lab: string; labPhone: string | null; work: string; teeth: number[];
  material: string | null; shade: string | null; instructions: string | null; dueOn: IsoDate; sentOn: IsoDate | null; receivedOn: IsoDate | null; fittedOn: IsoDate | null; orderedOn: IsoDate; returns: number;
  cost: number | null; late: boolean; nextVisit: IsoDate | null; notBackInTime: boolean;
}
export interface LabOrderDetail { order: LabOrder; branch: string; events: { id: number; at: string; by: string | null; action: string; note: string | null }[] }
export interface LabOrderInput { patientId: string; doctorId: string | null; labId: string; work: string; teeth: number[]; material: string; shade: string; instructions: string; dueOn: IsoDate; cost: number | null; version: number }

export const labApi = {
  labs: () => api.get<(Named & { phone: string | null; active: boolean; version: number })[]>('/api/lab/labs'),
  saveLab: (id: string | null, body: { name: string; phone: string; active: boolean; version: number }) => (id ? api.put<{ id: string }>(`/api/lab/labs/${id}`, body) : api.post<{ id: string }>('/api/lab/labs', body)),
  orders: (show: string, term?: string) => api.get<{ items: LabOrder[]; more: boolean }>(`/api/lab/orders${q({ show, q: term })}`),
  order: (id: string) => api.get<LabOrderDetail>(`/api/lab/orders/${id}`),
  create: (body: LabOrderInput) => api.post<LabOrderDetail>('/api/lab/orders', body),
  update: (id: string, body: LabOrderInput) => api.put<LabOrderDetail>(`/api/lab/orders/${id}`, body),
  step: (id: string, body: { action: string; on?: IsoDate; note?: string; dueOn?: IsoDate; cost?: number | null; version: number }) => api.post<LabOrderDetail>(`/api/lab/orders/${id}/step`, body),
};

// ---------------- Equipment and sterilisation ----------------

export interface Equipment {
  id: string; name: string; kind: string; serialNumber: string | null; branchId: string; branch: string; location: string | null; serviceEveryDays: number | null; nextServiceOn: IsoDate | null;
  lastServiceOn: IsoDate | null; service: 'Overdue' | 'Soon' | 'Ok' | null; outOfService: boolean; active: boolean; version: number;
}
export interface Cycle {
  id: string; number: string; equipmentId: string; equipment: string; date: IsoDate; time: string; program: string; load: string; machine: string; indicator: string; sporeTest: string; note: string | null;
  passed: boolean; by: string | null; sporeReadBy: string | null; sporeReadOn: IsoDate | null;
}

export const equipmentApi = {
  list: () => api.get<Equipment[]>('/api/equipment'),
  save: (id: string | null, body: { name: string; kind: string; serialNumber: string; branchId: string; location: string; serviceEveryDays: number | null; nextServiceOn: IsoDate | null; active: boolean; version: number }) =>
    id ? api.put<{ id: string }>(`/api/equipment/${id}`, body) : api.post<{ id: string }>('/api/equipment', body),
  records: (id: string) => api.get<{ id: number; kind: string; on: IsoDate; doneBy: string | null; note: string; outOfService: boolean; by: string | null; recordedAt: string }[]>(`/api/equipment/${id}/records`),
  addRecord: (id: string, body: { kind: string; on: IsoDate; doneBy: string; note: string; outOfService: boolean }) => api.post<void>(`/api/equipment/${id}/records`, body),
  cycles: (params: { from?: IsoDate; to?: IsoDate; show?: string }) => api.get<{ items: Cycle[]; waiting: number }>(`/api/equipment/cycles${q(params)}`),
  addCycle: (body: { equipmentId: string; date: IsoDate; time: string; program: string; load: string; machine: string; indicator: string; sporeTest: boolean; note: string }) =>
    api.post<{ id: string; number: string; passed: boolean }>('/api/equipment/cycles', body),
  spore: (id: string, result: 'Pass' | 'Fail') => api.post<{ result: string; affected: Cycle[] }>(`/api/equipment/cycles/${id}/spore-test`, { result }),
};

// ---------------- Reports ----------------

export interface Overview {
  date: IsoDate; received: number; receivedMonth: number; chargedMonth: number; owed: number; insurerOwed: number; credit: number; atWork: number;
  appointments: { booked: number; waiting: number; withDoctor: number; completed: number; noShow: number };
  attention: {
    unbilled: number; unbilledAmount: number; unpriced: number; lateInstallments: number; lateInstallmentsAmount: number; claimsToSend: number; claimsLate: number; stockLow: number;
    stockExpiring: number; stockExpired: number; labLate: number; equipmentOut: number; equipmentService: number; sporeTests: number; forgottenClockOuts: number;
  };
}
export interface FinanceReport {
  from: IsoDate; to: IsoDate; charged: number; invoiced: number; corrections: number; received: number; refunds: number; fromInsurers: number; expenses: number; payroll: number; result: number; discounts: number;
  methods: { method: string; total: number }[]; categories: { category: string; total: number }[]; doctors: { name: string; charged: number; received: number }[];
  work: { description: string; quantity: number; total: number; discount: number }[]; months: { month: string; charged: number; received: number; spent: number }[];
}
export interface Receivables {
  patients: { id: string; code: string; name: string; phone: string; days30: number; days60: number; days90: number; older: number; total: number; oldestOn: IsoDate }[];
  insurers: { company: string; days30: number; days60: number; days90: number; older: number; total: number }[];
}
export interface OperationsReport {
  from: IsoDate; to: IsoDate; appointments: number; completed: number; cancelled: number; noShow: number; noShowRate: number | null; online: number; newPatients: number;
  wait: { measured: number; median: number | null; p90: number | null }; visit: { measured: number; median: number | null };
  services: { service: string; count: number }[]; doctors: { name: string; appointments: number; bookedHours: number; openHours: number; used: number | null }[];
  busy: { day: number; hour: number; count: number }[]; labs: { lab: string; count: number; onTime: number; returns: number }[]; sterilization: { cycles: number; failed: number };
}

export const reportsApi = {
  overview: (branchId?: string) => api.get<Overview>(`/api/reports/overview${q({ branchId })}`),
  finance: (from: IsoDate, to: IsoDate, branchId?: string) => api.get<FinanceReport>(`/api/reports/finance${q({ from, to, branchId })}`),
  receivables: (branchId?: string) => api.get<Receivables>(`/api/reports/receivables${q({ branchId })}`),
  operations: (from: IsoDate, to: IsoDate, branchId?: string) => api.get<OperationsReport>(`/api/reports/operations${q({ from, to, branchId })}`),
  exportUrl: (kind: 'ledger' | 'expenses' | 'receivables', from: IsoDate, to: IsoDate, branchId?: string) => `/api/reports/export/${kind}${q({ from, to, branchId })}`,
};

// ---------------- Patients: estimate and own bills ----------------

export interface PlanEstimate {
  insurer: { company: string; coverPercent: number; limitLeft: number | null } | null;
  severalPolicies: boolean;
  options: { optionId: string; total: number; insurer: number; patient: number; unpriced: string[] }[];
}
export interface PortalBills {
  owed: number; credit: number;
  invoices: {
    id: string; number: string; date: IsoDate; cancelled: boolean; total: number; charged: number; insurerOwed: number; insurerPaid: number; paid: number; owed: number;
    lines: { description: string; tooth: number | null; quantity: number; total: number }[]; installments: InstallmentState[] | null;
  }[];
  payments: { id: string; number: string; date: IsoDate; amount: number; method: string }[];
}

export const patientMoneyApi = {
  estimate: (planId: string) => api.get<PlanEstimate>(`/api/doctor/plans/${planId}/estimate`),
  bills: (patientId: string) => api.get<PortalBills>(`/api/portal/bills${q({ patientId })}`),
};

// ---------------- Words ----------------

export const INVOICE_STATE: Record<InvoiceState, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'sky' }> = {
  Draft: { label: 'Draft', tone: 'neutral' },
  Unpaid: { label: 'Unpaid', tone: 'warning' },
  PartlyPaid: { label: 'Partly paid', tone: 'info' },
  Paid: { label: 'Paid', tone: 'success' },
  WithInsurer: { label: 'Waiting for insurer', tone: 'sky' },
  Void: { label: 'Cancelled', tone: 'danger' },
};

export const ENTRY_LABEL: Record<LedgerKind, string> = {
  Invoice: 'Invoice issued', Payment: 'Payment', CreditUsed: 'Credit used', Refund: 'Money given back', CreditNote: 'Credit note', Void: 'Invoice cancelled',
  InsurerPayment: 'Insurer paid', InsurerToPatient: 'Insurer share moved to patient', InsurerWriteOff: 'Insurer share given up',
};

export const CLAIM_STATE: Record<ClaimStatus, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'sky' }> = {
  ToSend: { label: 'To send', tone: 'warning' },
  Sent: { label: 'Waiting for answer', tone: 'info' },
  Answered: { label: 'Answered', tone: 'sky' },
  Closed: { label: 'Finished', tone: 'success' },
  Cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const LAB_STATE: Record<LabStatus, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'sky' }> = {
  Ordered: { label: 'Not sent yet', tone: 'warning' },
  Sent: { label: 'At the lab', tone: 'info' },
  Received: { label: 'Back in the clinic', tone: 'accent' },
  Fitted: { label: 'Finished', tone: 'success' },
  Cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const minutesText = (m: number) => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
export const monthLabel = (month: string) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
export function addMonths(month: string, n: number) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
