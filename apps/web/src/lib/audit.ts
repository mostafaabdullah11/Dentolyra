import { monthLabel } from '../data/business';
import { formatDate } from '../data/dates';
import type { AuditItem } from '../data/endpoints';
import { known, t } from '../i18n/text';

/**
 * The server records each action under a short code name ("PatientRecordViewed") that never changes, so old and new
 * entries stay comparable. People read what happened in plain words; the code stays in the tooltip.
 * src/test/audit.test.ts checks that every action the server can record has its words here.
 */
const ACTION_LABELS: Record<string, string> = {
  // Signing in and staff accounts
  StaffLogin: 'Signed in',
  StaffLoginFailed: 'Sign-in failed',
  StaffSecondStepFailed: 'Wrong two-step code',
  Logout: 'Signed out',
  StaffProvisioned: 'Created a staff account',
  StaffUpdated: 'Changed a staff account',
  StaffDeactivated: 'Stopped a staff account',
  StaffReactivated: 'Reopened a staff account',
  StaffPasswordChanged: 'Changed their password',
  StaffPasswordReset: 'Set a new password',
  StaffResetRequested: 'Asked for a password code',
  StaffResetRejected: 'Password code refused',
  StaffBranchChanged: 'Changed where a person works',
  PermissionsChanged: 'Changed what a person may do',
  TwoStepEnabled: 'Turned on two-step sign-in',
  TwoStepDisabled: 'Turned off two-step sign-in',
  TwoStepReset: 'Removed two-step sign-in from an account',
  RecoveryCodesReplaced: 'Made new recovery codes',

  // Patients and who may see their record
  PatientRegistered: 'Registered a patient',
  PatientRegisteredSharedPhone: 'Registered a patient with a shared phone',
  PatientContactUpdated: 'Changed a patient’s contact details',
  PatientIdentityCorrected: 'Corrected a patient’s identity details',
  PatientLookup: 'Looked up a file number',
  PatientRecordViewed: 'Opened a patient record',
  PatientChartViewed: 'Viewed the tooth chart',
  PatientPerioViewed: 'Viewed the gum charts',
  PatientSpecialtiesViewed: 'Viewed the specialty records',
  PatientTimelineViewed: 'Viewed the timeline',
  PatientImagesViewed: 'Viewed the list of images',
  PatientScansViewed: 'Viewed the list of 3D scans',
  MedicalHistoryUpdated: 'Changed the medical history',
  MedicineCheck: 'Checked medicines',
  RecordQuestionAsked: 'Asked the record a question',
  RecordExported: 'Exported a patient record',
  EmergencyAccessGranted: 'Used emergency access',
  EmergencyAccessReviewed: 'Reviewed emergency access',
  PortalLinkCreated: 'Gave online access to a record',
  PortalLinkReviewed: 'Confirmed online access to a record',
  PortalLinkRevoked: 'Removed online access to a record',

  // Visits
  VisitOpened: 'Started a visit',
  VisitViewed: 'Opened a visit',
  VisitDraftSaved: 'Saved a visit draft',
  VisitSigned: 'Signed a visit',
  VisitAmended: 'Added to a signed visit',
  EmptyVisitRemoved: 'Removed an empty visit',
  SafetyAlertOverridden: 'Continued after a safety alert',
  SpecialtyRecordSigned: 'Signed a specialty record',
  VisitTemplateApplied: 'Used a visit template',
  VisitTemplateCreated: 'Made a visit template',
  VisitTemplateChanged: 'Changed a visit template',
  SpeechTranscribed: 'Turned speech into text',
  AssistantGenerated: 'Asked AI for a draft note',
  AssistantApproved: 'Approved an AI draft',
  AssistantApprovedEdited: 'Approved an AI draft after changes',
  AssistantDiscarded: 'Discarded an AI draft',
  ExplanationDrafted: 'Drafted an explanation',
  ExplanationApproved: 'Approved an explanation',
  ExplanationApprovedEdited: 'Approved an explanation after changes',
  ExplanationShared: 'Shared an explanation with the patient',
  ExplanationWithdrawn: 'Stopped sharing an explanation',
  ExplanationsViewed: 'Viewed the explanations',

  // Images, scans and printed documents
  ImageUploaded: 'Added an image',
  ImageViewed: 'Opened an image',
  ImageDownloaded: 'Downloaded an image',
  ImageCorrected: 'Corrected an image’s details',
  ImageRemoved: 'Removed an image',
  ImageAnnotationsSaved: 'Saved marks on an image',
  ImageShared: 'Shared an image with the patient',
  ImageShareWithdrawn: 'Stopped sharing an image',
  ScanUploaded: 'Added a 3D scan',
  ScanViewed: 'Opened a 3D scan',
  ScanRemoved: 'Removed a 3D scan',
  DocumentPrinted: 'Printed a document',
  DocumentVerified: 'Document code checked',
  DocumentDetailChecked: 'Detail on a document checked',

  // Treatment plans
  TreatmentPlanCreated: 'Made a treatment plan',
  TreatmentPlanViewed: 'Opened a treatment plan',
  TreatmentPlanChanged: 'Changed a treatment plan',
  TreatmentPlanPresented: 'Presented a treatment plan',
  TreatmentPlanAccepted: 'Recorded that a plan was accepted',
  TreatmentPlanDeclined: 'Recorded that a plan was declined',
  TreatmentPlanRevised: 'Made a new version of a plan',
  TreatmentPlanWithdrawn: 'Withdrew a treatment plan',
  TreatmentConsentWithdrawn: 'Recorded that consent was withdrawn',

  // Appointments, waiting list and the desk
  AppointmentConfirmed: 'Undid a check-in',
  AppointmentCheckedIn: 'Checked a patient in',
  AppointmentWithDoctor: 'Called a patient in',
  AppointmentCompleted: 'Finished an appointment',
  AppointmentCancelled: 'Cancelled an appointment',
  AppointmentNoShow: 'Recorded that a patient did not come',
  AppointmentCheckedOut: 'Checked a patient out',
  AppointmentPriorityChanged: 'Changed the order of the waiting room',
  AppointmentRescheduled: 'Moved an appointment',
  AppointmentChairChanged: 'Changed the chair of an appointment',
  OnlineBookingConfirmed: 'Confirmed an online booking',
  WaitlistAdded: 'Put a patient on the waiting list',
  WaitlistRemoved: 'Took a patient off the waiting list',
  FollowUpHandled: 'Handled a follow-up',

  // What patients do in their portal
  PatientLogin: 'Signed in to the portal',
  PatientCodeRequested: 'Asked for a sign-in code',
  PatientCodeRejected: 'Sign-in code refused',
  ConsentUpdated: 'Changed email choices',
  PortalBookingCreated: 'Booked online',
  PortalBookingCancelled: 'Cancelled online',
  PortalArrivalReported: 'Said they have arrived',
  PortalCareViewed: 'Viewed the care plan',
  PortalPrescriptionsViewed: 'Viewed the prescriptions',
  PortalImagesViewed: 'Viewed the shared images',
  PortalImageOpened: 'Opened a shared image',
  PortalExplanationsViewed: 'Read the explanations',
  PortalRecordDownloaded: 'Downloaded their record',

  // Online forms, consent and messages
  FormsRequested: 'Asked a patient for forms',
  FormRequestCancelled: 'Cancelled a request for a form',
  PatientFormViewed: 'Opened a filled form',
  HealthFormSent: 'Sent health answers',
  HealthFormReviewed: 'Reviewed health answers',
  ConsentFormSigned: 'Signed a consent form',
  ConsentWithdrawnOnline: 'Withdrew a consent',
  ConsentFormPublished: 'Published a consent form',
  ConsentFormSettingsChanged: 'Changed how a consent form is used',
  MessageSent: 'Sent a message',
  MessagesRead: 'Read messages',
  MessageThreadClosed: 'Closed a conversation',
  MessageThreadPassedOn: 'Passed on a conversation',

  // Clinic set-up
  AvailabilityUpdated: 'Changed a doctor’s working hours',
  TimeOffAdded: 'Added time off',
  TimeOffRemoved: 'Removed time off',
  ServiceAdded: 'Added a visit type',
  ServiceChanged: 'Changed a visit type',
  ServiceLengthChanged: 'Changed the length of a visit type',
  ChairAdded: 'Added a chair',
  ChairChanged: 'Changed a chair',
  UsualChairChanged: 'Changed a doctor’s usual chair',
  BranchAdded: 'Added a branch',
  BranchChanged: 'Changed a branch',
  CatalogEntryAdded: 'Added a clinical term',
  CatalogEntryChanged: 'Changed a clinical term',
  AuditViewed: 'Opened the audit log',

  // Money and insurance
  InvoiceDrafted: 'Wrote an invoice draft',
  InvoiceDraftDeleted: 'Deleted an invoice draft',
  InvoiceIssued: 'Issued an invoice',
  InvoiceCancelled: 'Cancelled an invoice',
  CreditNoteIssued: 'Issued a credit note',
  PaymentTaken: 'Took a payment',
  AdvancePaymentTaken: 'Took a payment in advance',
  CreditUsed: 'Used a patient’s credit',
  Refunded: 'Gave money back',
  PaymentPlanAgreed: 'Agreed a payment plan',
  PaymentPlanEnded: 'Ended a payment plan',
  WorkNotCharged: 'Marked work as not charged',
  PriceAdded: 'Added a price',
  PriceChanged: 'Changed a price',
  ExpenseRecorded: 'Recorded an expense',
  ExpenseCancelled: 'Cancelled an expense',
  ReportExported: 'Exported a report',
  InsuranceCompanyAdded: 'Added an insurance company',
  InsuranceCompanyChanged: 'Changed an insurance company',
  PolicyAdded: 'Added an insurance policy',
  PolicyChanged: 'Changed an insurance policy',
  ClaimSent: 'Sent an insurance claim',
  ClaimAnswered: 'Recorded the answer to a claim',
  InsurerPaymentTaken: 'Recorded a payment from an insurer',
  InsurerShareToPatient: 'Moved the insurer’s share to the patient',
  InsurerShareWrittenOff: 'Wrote off the insurer’s share',

  // Team and pay
  PayTermsSet: 'Set pay terms',
  PayrollCalculated: 'Calculated the pay of a month',
  PayslipAdjusted: 'Corrected a payslip',
  PayrollApproved: 'Approved the pay of a month',
  PayrollPaid: 'Recorded that salaries were paid',
  ClockedIn: 'Clocked in',
  ClockedOut: 'Clocked out',
  AttendanceCorrected: 'Corrected working hours',
  AttendanceRemoved: 'Removed a day of attendance',
  LeaveRecorded: 'Recorded leave',
  LeaveCancelled: 'Cancelled leave',

  // Lab, stock and equipment
  LabAdded: 'Added a lab',
  LabChanged: 'Changed a lab',
  LabOrdered: 'Ordered lab work',
  LabOrderChanged: 'Changed a lab order',
  LabOrderMoved: 'Moved a lab order on',
  SupplierAdded: 'Added a supplier',
  SupplierChanged: 'Changed a supplier',
  StockItemAdded: 'Added a stock item',
  StockItemChanged: 'Changed a stock item',
  StockReceived: 'Received stock',
  StockUsed: 'Used stock',
  StockAdjusted: 'Corrected stock',
  StockTransferred: 'Moved stock to another branch',
  LotTraced: 'Traced a batch',
  EquipmentAdded: 'Added equipment',
  EquipmentChanged: 'Changed equipment details',
  EquipmentRecorded: 'Recorded equipment service or fault',
  SterilizationRecorded: 'Recorded a sterilisation cycle',
  SterilizationFailed: 'Recorded a failed sterilisation cycle',
  SporeTestRead: 'Recorded a spore test',

  // The system itself
  BackupVerified: 'Made a backup and checked it',
  RecoveryKeysSaved: 'Saved the recovery keys',
  ClinicEmailConnected: 'Connected the clinic’s email',
  ClinicEmailDisconnected: 'Disconnected the clinic’s email',
  WentLive: 'Deleted the demo and started with real data',
  DemoSeeded: 'Loaded the demo data',
  DemoBusinessSeeded: 'Loaded the demo business data',
};

/** What the entry is about. Printed documents are recorded under the kind of document. */
const SUBJECT_LABELS: Record<string, string> = {
  Appointment: 'Appointment',
  Attendance: 'Working hours',
  Audit: 'Audit log',
  AuthSession: 'Sign-in',
  Branch: 'Branch',
  Catalog: 'Clinical term',
  Chair: 'Chair',
  Clinic: 'Whole clinic',
  ConsentForm: 'Consent form',
  Database: 'Database',
  DentalLab: 'Lab',
  DoctorProfile: 'Doctor',
  Equipment: 'Equipment',
  Expense: 'Expense',
  InsuranceClaim: 'Insurance claim',
  InsuranceCompany: 'Insurance company',
  Invoice: 'Invoice',
  IssuedDocument: 'Printed document',
  LabOrder: 'Lab order',
  Leave: 'Leave',
  LedgerEntry: 'Money entry',
  MailAccount: 'Clinic email',
  MessageThread: 'Conversation',
  OtpChallenge: 'Code by email',
  Patient: 'Patient',
  PatientForm: 'Online form',
  PatientImage: 'Image',
  PatientScan: '3D scan',
  PayTerms: 'Pay terms',
  Payroll: 'Payroll',
  PortalAccount: 'Portal account',
  PriceItem: 'Price',
  Referral: 'Referral',
  Report: 'Report',
  Service: 'Visit type',
  SpecialtyCase: 'Specialty record',
  StaffUser: 'Staff account',
  Sterilization: 'Sterilisation cycle',
  StockItem: 'Stock item',
  StockMovement: 'Stock movement',
  Supplier: 'Supplier',
  TreatmentPlan: 'Treatment plan',
  TreatmentStep: 'Treatment step',
  Visit: 'Visit',
  VisitTemplate: 'Visit template',
  prescription: 'Prescription',
  'visit-summary': 'Visit summary',
  plan: 'Treatment plan',
  'perio-chart': 'Gum chart',
  invoice: 'Invoice',
  receipt: 'Receipt',
};

const ACTOR_LABELS: Record<string, string> = {
  Doctor: 'Doctor',
  Reception: 'Reception',
  Manager: 'Manager',
  Patient: 'Patient',
  Anonymous: 'Not signed in',
  System: 'System',
};

/** Details that the server keeps as short codes. Numbers and names are shown as they are. */
const DETAIL_WORDS: Record<string, string> = {
  TwoStep: 'With a two-step code',
  EmailCode: 'With a code by email',
  Administrator: 'By the lead doctor',
  Invalid: 'Wrong code',
  Expired: 'The code was too old',
  TooManyAttempts: 'Too many wrong codes',
  name: 'Name',
  email: 'Email',
  specialty: 'Specialty',
  'permission-granted': 'May manage staff accounts',
  'permission-removed': 'May no longer manage staff accounts',
  FullName: 'Full name',
  DateOfBirth: 'Date of birth',
  allergy_unknown: 'Allergy status not recorded',
  bp_very_high: 'Very high blood pressure',
  bp_high: 'High blood pressure',
  healing_risk: 'Healing and infection risk',
  cardiac: 'Cardiovascular condition',
  pregnancy: 'Pregnancy recorded',
  'First account': 'First account',
  'unknown code': 'Unknown code',
  'draft updated': 'Draft saved',
  'returned to draft': 'Back to a draft',
  ledger: 'Money history',
  expenses: 'Expenses',
  receivables: 'Who owes',
};

/** "StockReceived" → "Stock received": for a code that has no words here yet. */
const spaced = (code: string) => {
  const words = code.replace(/[_-]/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const actionLabel = (code: string) => ACTION_LABELS[code] ?? spaced(code);
export const hasActionLabel = (code: string) => code in ACTION_LABELS;

/**
 * Who did it. A sign-in is recorded a moment before the person counts as signed in: when it worked, the account says who
 * it was. A failed attempt proves nothing about who tried, so it stays "Not signed in".
 */
export function actorLabel(r: AuditItem): string {
  if (r.actorName) return r.actorName;
  if (r.action === 'StaffLogin' && r.staffName) return r.staffName;
  if (r.action === 'PatientLogin') return ACTOR_LABELS.Patient!;
  return ACTOR_LABELS[r.actorType] ?? r.actorType;
}

/** "Patient P-1001", "Staff account · Sara Ahmed", or the kind of thing with the start of its number in the database. */
export function subjectLabel(r: AuditItem): string {
  const kind = SUBJECT_LABELS[r.entity] ?? spaced(r.entity);
  if (r.patientCode) return `${kind} ${r.patientCode}`;
  if (r.staffName) return r.staffName === actorLabel(r) ? kind : `${kind} · ${r.staffName}`;
  return r.entityId ? `${kind} ${r.entityId.slice(0, 8)}` : kind;
}

/** Details in words: codes, field lists, versions, counts and months. References that only a computer can read are left out. */
export function detailLabel(detail: string | null): string {
  if (!detail || /^(grant|template):|^superseded by /.test(detail)) return '';
  const [, version] = /^version (\d+)$/.exec(detail) ?? [];
  if (version) return t('Version {0}', version);
  const [, forms] = /^(\d+) form\(s\)$/.exec(detail) ?? [];
  if (forms) return forms === '1' ? t('One form') : t('{0} forms', forms);
  const [, options] = /^(\d+) option\(s\)$/.exec(detail) ?? [];
  if (options) return options === '1' ? t('One option') : t('{0} options', options);
  const [, parts] = /^(\d+) installments$/.exec(detail) ?? [];
  if (parts) return t('{0} installments', parts);
  const [, before, after] = /^(\d+) → (\d+) minutes$/.exec(detail) ?? [];
  if (before && after) return t('From {0} to {1} minutes', before, after);
  const [, report, from, to] = /^(\w+) (\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d)$/.exec(detail) ?? [];
  if (report && from && to) return t('{0}, {1} to {2}', DETAIL_WORDS[report] ?? spaced(report), formatDate(from), formatDate(to));
  if (/^\d{4}-\d\d$/.test(detail)) return monthLabel(detail);
  const words = detail.split(',');
  if (words.every((w) => w in DETAIL_WORDS)) return words.map((w) => DETAIL_WORDS[w]!).join(' · ');
  // "Procedure:Composite filling", "endodontics:Completed"
  const [, group, rest] = /^([A-Za-z]+):(\S.*)$/.exec(detail) ?? [];
  if (group && rest) return `${known(spaced(group))}: ${known(rest)}`;
  return known(detail);
}

/** "+billing.refund -stock.manage" in the names that the list of permissions uses. */
export function permissionsLabel(detail: string, names: Map<string, string>): string {
  const named = (sign: string) =>
    detail
      .split(' ')
      .filter((p) => p.startsWith(sign))
      .map((p) => known(names.get(p.slice(1)) ?? p.slice(1)))
      .join(' · ');
  const given = named('+');
  const taken = named('-');
  return [given && t('Added: {0}', given), taken && t('Removed: {0}', taken)].filter(Boolean).join('\n');
}
