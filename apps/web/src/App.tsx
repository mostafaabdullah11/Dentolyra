import { lazy, Suspense } from 'react';
import { Outlet, ScrollRestoration, type RouteObject } from 'react-router';
import { LoadingState } from './components/ui/States';
import { RequireRole } from './auth/RequireRole';
import type { Role } from './auth/roles';
import { PublicLayout } from './components/layout/PublicLayout';
import { WorkspaceLayout, type RouteHandle } from './components/layout/WorkspaceLayout';
import { VisitWorkspacePage } from './features/visit/VisitWorkspace';
import { DoctorAuditPage, DoctorTeamPage } from './pages/doctor/AdminPages';
import { DoctorTerminologyPage } from './pages/doctor/TerminologyPage';
import { DoctorTemplatesPage } from './pages/doctor/TemplatesPage';
import { PlanPage } from './features/plans/PlanPage';
import { ExplainPage } from './features/explain/ExplainPage';
import { ExplanationPrintPage, PerioPrintPage, PlanPrintPage, PrescriptionPrintPage, VisitSummaryPrintPage } from './features/print/PrintPages';
import { VerifyPage } from './pages/public/VerifyPage';
import { DoctorFollowUpsPage, DoctorPatientRecordPage, DoctorPatientsPage, DoctorSchedulePage } from './pages/doctor/DoctorPages';
import { AccountPage } from './pages/AccountPages';
import { DoctorTodayPage } from './pages/doctor/DoctorToday';
import {
  PatientAppointmentsPage,
  PatientBookPage,
  PatientCarePlanPage,
  PatientOverviewPage,
  PatientPrescriptionsPage,
  PatientProfilePage,
} from './pages/patient/PatientPages';
import { PatientImagesPage } from './pages/patient/PatientImages';
import { BookPage } from './pages/public/BookPage';
import { LandingPage } from './pages/public/LandingPage';
import {
  ReceptionCalendarPage,
  ReceptionCheckInPage,
  ReceptionFollowUpsPage,
  ReceptionPatientsPage,
  ReceptionTodayPage,
} from './pages/reception/ReceptionPages';
import { SignInPage } from './pages/SignInPage';
import { ForbiddenPage, NotFoundPage, RouteErrorPage } from './pages/StatusPages';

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
function RootLayout() {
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
      {
        path: 'print',
        element: (
          <RequireRole role="Doctor">
            <Outlet />
          </RequireRole>
        ),
        children: [
          { path: 'prescription/:visitId', element: <PrescriptionPrintPage /> },
          { path: 'visit/:visitId', element: <VisitSummaryPrintPage /> },
          { path: 'plan/:planId', element: <PlanPrintPage /> },
          { path: 'perio/:visitId', element: <PerioPrintPage /> },
          { path: 'explanation/:id', element: <ExplanationPrintPage /> },
        ],
      },

      workspace('Doctor', 'doctor', [
        { index: true, element: <DoctorTodayPage /> },
        { path: 'visits/:visitId/:step?', element: <VisitWorkspacePage />, handle: crumb('Patient visit') },
        { path: 'patients', element: <DoctorPatientsPage /> },
        { path: 'patients/:patientId', element: <DoctorPatientRecordPage />, handle: crumb('Patient record') },
        { path: 'patients/:patientId/explain', element: <ExplainPage />, handle: crumb('Explain to the patient') },
        { path: 'patients/:patientId/scans/:scanId', element: scanViewer, handle: crumb('3D scan') },
        { path: 'patients/:patientId/images/compare', element: imageCompare, handle: crumb('Compare images') },
        { path: 'patients/:patientId/images/:imageId', element: imageViewer, handle: crumb('Image') },
        { path: 'plans/:planId', element: <PlanPage />, handle: crumb('Treatment plan') },
        { path: 'schedule', element: <DoctorSchedulePage /> },
        { path: 'follow-ups', element: <DoctorFollowUpsPage /> },
        { path: 'templates', element: <DoctorTemplatesPage />, handle: crumb('Visit templates') },
        { path: 'team', element: <DoctorTeamPage />, handle: crumb('Clinic team') },
        { path: 'audit', element: <DoctorAuditPage />, handle: crumb('Audit log') },
        { path: 'terminology', element: <DoctorTerminologyPage />, handle: crumb('Clinical terminology') },
        { path: 'account', element: <AccountPage />, handle: crumb('My account') },
      ]),

      workspace('Reception', 'reception', [
        { index: true, element: <ReceptionTodayPage /> },
        { path: 'calendar', element: <ReceptionCalendarPage /> },
        { path: 'patients', element: <ReceptionPatientsPage /> },
        { path: 'check-in', element: <ReceptionCheckInPage /> },
        { path: 'follow-ups', element: <ReceptionFollowUpsPage /> },
        { path: 'account', element: <AccountPage />, handle: crumb('My account') },
      ]),

      workspace('Patient', 'patient', [
        { index: true, element: <PatientOverviewPage /> },
        { path: 'appointments', element: <PatientAppointmentsPage /> },
        { path: 'care-plan', element: <PatientCarePlanPage /> },
        { path: 'prescriptions', element: <PatientPrescriptionsPage /> },
        { path: 'images', element: <PatientImagesPage /> },
        { path: 'images/:shareId', element: portalImageViewer, handle: crumb('Image') },
        { path: 'profile', element: <PatientProfilePage /> },
        { path: 'book', element: <PatientBookPage />, handle: crumb('Book a visit') },
      ]),
    ],
  },
];
