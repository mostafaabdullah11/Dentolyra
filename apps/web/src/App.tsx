import { lazy, Suspense, useEffect } from 'react';
import { Outlet, ScrollRestoration, useLocation, type RouteObject } from 'react-router';
import { known } from './i18n/text';
import { LoadingState } from './components/ui/States';
import { RequireRole } from './auth/RequireRole';
import type { Role } from './auth/roles';
import { PublicLayout } from './components/layout/PublicLayout';
import { WorkspaceLayout, type RouteHandle } from './components/layout/WorkspaceLayout';
import { VerifyPage } from './pages/public/VerifyPage';
import { chunk } from './pages/chunk';
import { BookPage } from './pages/public/BookPage';
import { LandingPage } from './pages/public/LandingPage';
import { SignInPage } from './pages/SignInPage';
import { STAFF_ROLES } from './auth/roles';
import { ForbiddenPage, NotFoundPage, RouteErrorPage } from './pages/StatusPages';

// Each workspace is its own download: a visitor of the public website gets none of them.
export const chunks = {
  staff: chunk(() => import('./pages/staffPages')),
  doctor: chunk(() => import('./pages/doctorPages')),
  print: chunk(() => import('./pages/printPages')),
  portal: chunk(() => import('./pages/portalPages')),
};
const { staff, doctor, print, portal } = chunks;

const crumb = (text: string): RouteHandle => ({ crumb: text });

// The scan viewer brings three.js and its loaders: loaded only when a scan is opened.
const ScanViewerPage = lazy(() => import('./features/scans/ScanViewer'));
// The image viewer brings the DICOM decoder: loaded only when an image is opened.
const ImageViewerPage = lazy(() => import('./features/imaging/ImageViewer'));
const imageViewer = (
  <Suspense fallback={<LoadingState label="Loading the image viewer" rows={3} />}>
    <ImageViewerPage />
  </Suspense>
);
// Comparison of two images (Phase 4c): the same decoder and renderer as the viewer, in its own chunk.
const ImageComparePage = lazy(() => import('./features/imaging/ImageCompare'));
const imageCompare = (
  <Suspense fallback={<LoadingState label="Loading the comparison" rows={3} />}>
    <ImageComparePage />
  </Suspense>
);
// The patient's image viewer (Phase 4d): the same decoder and renderer, in its own chunk.
const PortalImageViewerPage = lazy(() => import('./features/imaging/PortalImageViewer'));
const portalImageViewer = (
  <Suspense fallback={<LoadingState label="Loading the image" rows={3} />}>
    <PortalImageViewerPage />
  </Suspense>
);
const scanViewer = (
  <Suspense fallback={<LoadingState label="Loading the 3D viewer" rows={3} />}>
    <ScanViewerPage />
  </Suspense>
);

/** Business pages (Phase 8) under every staff workspace; each page shows what the person's permissions allow. */
const businessRoutes: RouteObject[] = [
  { path: 'billing', element: staff.page('BillingPage') },
  { path: 'billing/patients/:patientId', element: staff.page('PatientAccountPage'), handle: crumb('Patient account') },
  { path: 'billing/invoices/:invoiceId', element: staff.page('InvoicePage'), handle: crumb('Invoice') },
  { path: 'insurance', element: staff.page('InsurancePage') },
  { path: 'expenses', element: staff.page('ExpensesPage') },
  { path: 'team-pay', element: staff.page('TeamPayPage') },
  { path: 'supplies', element: staff.page('SuppliesPage') },
  { path: 'reports', element: staff.page('ReportsPage') },
  { path: 'settings', element: staff.page('SettingsPage') },
];

function workspace(role: Role, path: string, children: RouteObject[]): RouteObject {
  return {
    path,
    element: (
      <RequireRole role={role}>
        <WorkspaceLayout role={role} />
      </RequireRole>
    ),
    children: [...children, { path: '*', element: <NotFoundPage /> }],
  };
}

/** Single route table, shared by the browser router (main.tsx) and memory routers in tests. */
/**
 * Scroll position per page path: a new page opens at the top (so a patient's name and a page's title are never left
 * scrolled out of view by the previous page), going back returns to where you were, and changing only the query
 * (e.g. the record's view tabs) keeps the position.
 */
const publicTitles: Record<string, string> = {
  book: 'Book a visit', verify: 'Verify a document', forbidden: 'Access denied',
  'sign-in': 'Sign in', setup: 'Open your clinic', prescription: 'Prescription', visit: 'Visit summary',
  plan: 'Treatment plan', perio: 'Periodontal chart', explanation: 'Explanation',
  invoice: 'Invoice', receipt: 'Receipt', lab: 'Lab slip', payslip: 'Payslip',
};

function RootLayout() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    const [, area, page] = pathname.split('/');
    if (['doctor', 'patient', 'reception', 'manager'].includes(area)) return;
    const name = area === 'sign-in' && new URLSearchParams(search).get('as') === 'patient'
      ? 'Patient sign-in'
      : publicTitles[area === 'print' ? page : area] ?? 'Page not found';
    document.title = area ? `${known(name)} · Dentolyra` : 'Dentolyra';
  }, [pathname, search]);
  return (
    <>
      <ScrollRestoration getKey={(location) => location.pathname} />
      <Outlet />
    </>
  );
}

export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        element: <PublicLayout />,
        children: [
          { index: true, element: <LandingPage /> },
          { path: 'book', element: <BookPage /> },
          { path: 'verify', element: <VerifyPage /> },
          { path: 'verify/:code', element: <VerifyPage /> },
          { path: 'forbidden', element: <ForbiddenPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
      { path: 'sign-in', element: <SignInPage /> },
      { path: 'setup', element: staff.page('SetupPage') },
      {
        path: 'print',
        element: (
          <RequireRole role={STAFF_ROLES}>
            <Outlet />
          </RequireRole>
        ),
        children: [
          {
            element: (
              <RequireRole role="Doctor">
                <Outlet />
              </RequireRole>
            ),
            children: [
              { path: 'prescription/:visitId', element: print.page('PrescriptionPrintPage') },
              { path: 'visit/:visitId', element: print.page('VisitSummaryPrintPage') },
              { path: 'plan/:planId', element: print.page('PlanPrintPage') },
              { path: 'perio/:visitId', element: print.page('PerioPrintPage') },
              { path: 'explanation/:id', element: print.page('ExplanationPrintPage') },
            ],
          },
          { path: 'invoice/:invoiceId', element: print.page('InvoicePrintPage') },
          { path: 'receipt/:entryId', element: print.page('ReceiptPrintPage') },
          { path: 'lab/:orderId', element: print.page('LabSlipPrintPage') },
          { path: 'payslip/:slipId', element: print.page('PayslipPrintPage') },
        ],
      },

      workspace('Doctor', 'doctor', [
        { index: true, element: doctor.page('DoctorTodayPage') },
        { path: 'visits/:visitId/:step?', element: doctor.page('VisitWorkspacePage'), handle: crumb('Patient visit') },
        { path: 'patients', element: doctor.page('DoctorPatientsPage') },
        { path: 'patients/:patientId', element: doctor.page('DoctorPatientRecordPage'), handle: crumb('Patient record') },
        { path: 'patients/:patientId/explain', element: doctor.page('ExplainPage'), handle: crumb('Explain to the patient') },
        { path: 'patients/:patientId/scans/:scanId', element: scanViewer, handle: crumb('3D scan') },
        { path: 'patients/:patientId/images/compare', element: imageCompare, handle: crumb('Compare images') },
        { path: 'patients/:patientId/images/:imageId', element: imageViewer, handle: crumb('Image') },
        { path: 'plans/:planId', element: doctor.page('PlanPage'), handle: crumb('Treatment plan') },
        { path: 'schedule', element: doctor.page('DoctorSchedulePage') },
        { path: 'follow-ups', element: doctor.page('DoctorFollowUpsPage') },
        { path: 'messages', element: staff.page('StaffMessagesPage') },
        { path: 'consent-forms', element: staff.page('ConsentLibraryPage'), handle: crumb('Consent forms') },
        { path: 'medicines', element: doctor.page('MedicinesPage') },
        { path: 'templates', element: doctor.page('DoctorTemplatesPage'), handle: crumb('Visit templates') },
        { path: 'team', element: doctor.page('DoctorTeamPage'), handle: crumb('Clinic team') },
        { path: 'system', element: doctor.page('DoctorSystemPage'), handle: crumb('System') },
        { path: 'audit', element: doctor.page('DoctorAuditPage'), handle: crumb('Audit log') },
        { path: 'terminology', element: doctor.page('DoctorTerminologyPage'), handle: crumb('Clinical terminology') },
        { path: 'account', element: staff.page('AccountPage'), handle: crumb('My account') },
        ...businessRoutes,
      ]),

      workspace('Reception', 'reception', [
        { index: true, element: staff.page('ReceptionTodayPage') },
        { path: 'calendar', element: staff.page('ReceptionCalendarPage') },
        { path: 'patients', element: staff.page('ReceptionPatientsPage') },
        { path: 'check-in', element: staff.page('ReceptionCheckInPage') },
        { path: 'follow-ups', element: staff.page('ReceptionFollowUpsPage') },
        { path: 'messages', element: staff.page('StaffMessagesPage') },
        { path: 'account', element: staff.page('AccountPage'), handle: crumb('My account') },
        ...businessRoutes,
      ]),

      workspace('Manager', 'manager', [
        { index: true, element: staff.page('ManagerOverviewPage') },
        { path: 'account', element: staff.page('AccountPage'), handle: crumb('My account') },
        ...businessRoutes,
      ]),

      workspace('Patient', 'patient', [
        { index: true, element: portal.page('PatientOverviewPage') },
        { path: 'appointments', element: portal.page('PatientAppointmentsPage') },
        { path: 'messages', element: portal.page('PatientMessagesPage') },
        { path: 'forms', element: portal.page('PatientFormsPage') },
        { path: 'care-plan', element: portal.page('PatientCarePlanPage') },
        { path: 'prescriptions', element: portal.page('PatientPrescriptionsPage') },
        { path: 'images', element: portal.page('PatientImagesPage') },
        { path: 'images/:shareId', element: portalImageViewer, handle: crumb('Image') },
        { path: 'bills', element: portal.page('PatientBillsPage') },
        { path: 'profile', element: portal.page('PatientProfilePage') },
        { path: 'book', element: portal.page('PatientBookPage'), handle: crumb('Book a visit') },
      ]),
    ],
  },
];
