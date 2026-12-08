import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom'
import type { RouteObject } from 'react-router-dom'
import { AuthPage } from '../pages/AuthPage'
import { UnauthorizedPage } from '../pages/UnauthorizedPage'
import { SystemAdminDashboardPage } from '../pages/system-admin/SystemAdminDashboardPage'
import { SystemAdminAgencyValidationPage } from '../pages/system-admin/SystemAdminAgencyValidationPage'
import { SystemAdminAgencyValidationDetailPage } from '../pages/system-admin/SystemAdminAgencyValidationDetailPage'
import { SystemAdminAgencyStatusPage } from '../pages/system-admin/SystemAdminAgencyStatusPage'
import { SystemAdminSettingsPage } from '../pages/system-admin/SystemAdminSettingsPage'
import { HelpPage } from '../pages/HelpPage'
import { CommandStaffTeamPage } from '../pages/command-staff/CommandStaffTeamPage'
import { FieldResponderHelpPage } from '../pages/field-responder/FieldResponderHelpPage'
import { CommandStaffDashboardPage } from '../pages/command-staff/CommandStaffDashboardPage'
import { CommandStaffDronesPage } from '../pages/command-staff/CommandStaffDronesPage'
import { CommandStaffMediaLibraryPage } from '../pages/command-staff/CommandStaffMediaLibraryPage'
import { CommandStaffLiveMonitoringPage } from '../pages/command-staff/CommandStaffLiveMonitoringPage'
import { CommandStaffDetectionReviewPage } from '../pages/command-staff/CommandStaffDetectionReviewPage'
import { CommandStaffLogsPage } from '../pages/command-staff/CommandStaffClassificationLogPage'
import { CommandStaffIncidentsPage } from '../pages/command-staff/CommandStaffIncidentsPage'
import { CommandStaffIncidentDetailPage } from '../pages/command-staff/CommandStaffIncidentDetailPage'
import { CommandStaffMapPage } from '../pages/command-staff/CommandStaffMapPage'
import { CommandStaffSettingsPage } from '../pages/command-staff/CommandStaffSettingsPage'
import { FieldResponderHomePage } from '../pages/field-responder/FieldResponderHomePage'
import { FieldResponderMapPage } from '../pages/field-responder/FieldResponderMapPage'
import { FieldResponderProfilePage } from '../pages/field-responder/FieldResponderProfilePage'
import { FieldResponderSettingsPage } from '../pages/field-responder/FieldResponderSettingsPage'
import { FieldResponderNotificationsPage } from '../pages/field-responder/FieldResponderNotificationsPage'
import { FieldResponderMissionDetailPage } from '../pages/field-responder/FieldResponderMissionDetailPage'
import { FieldResponderNavigationPage } from '../pages/field-responder/FieldResponderNavigationPage'
import { AgencyAdminDashboardPage } from '../pages/agency-admin/AgencyAdminDashboardPage'
import { AgencyAdminUserCreationPage } from '../pages/agency-admin/AgencyAdminUserCreationPage'
import { AgencyAdminAccountStatusPage } from '../pages/agency-admin/AgencyAdminAccountStatusPage'
import { AgencyAdminTeamsPage } from '../pages/agency-admin/AgencyAdminTeamsPage'
import { AgencyAdminIncidentHistoryPage } from '../pages/agency-admin/AgencyAdminIncidentHistoryPage'
import { AgencyAdminSettingsPage } from '../pages/agency-admin/AgencyAdminSettingsPage'
import { ProtectedRoute, RootRedirect } from '../features/auth'
import { CommandStaffDataProvider } from '../features/command-staff'
import { MediaUploadsProvider } from '../features/media'
import { OperationsSync } from '../features/operations/OperationsSync'
import { TeamAutoReplace } from '../features/teams/TeamAutoReplace'
import { FieldResponderDataProvider } from '../features/field-responder'
import { MissionPhoneNotifier } from '../features/field-responder/MissionPhoneNotifier'
import { AgencyAdminDataProvider } from '../features/agency-admin'
import { SystemAdminDataProvider } from '../features/system-admin'
import { ROUTES } from '../routes/paths'
import { IS_RESPONDER_APP } from '../lib/appTarget'
import { RootLayout } from './RootLayout'
import { RouteErrorBoundary } from './RouteErrorBoundary'
import { PublicLayout } from './layouts/PublicLayout'
import { SystemAdminLayout } from './layouts/SystemAdminLayout'
import { AgencyAdminLayout } from './layouts/AgencyAdminLayout'
import { CommandStaffLayout } from './layouts/CommandStaffLayout'
import { CasualtyAlertPopup } from '../components/detections'
import { UploadTray } from '../components/media'
import { ServerNotices } from '../components/system/ServerNotices'

const fieldResponderRoutes: RouteObject = {
        element: (
          <ProtectedRoute allowedRoles={['FIELD_RESPONDER']}>
            <FieldResponderDataProvider>
              {/* Banner on the phone for each new mission (Android app only). */}
              <MissionPhoneNotifier />
              <Outlet />
            </FieldResponderDataProvider>
          </ProtectedRoute>
        ),
        children: [
          { path: ROUTES.fieldResponder, element: <FieldResponderHomePage /> },
          { path: ROUTES.fieldResponderMap, element: <FieldResponderMapPage /> },
          { path: ROUTES.fieldResponderProfile, element: <FieldResponderProfilePage /> },
          { path: ROUTES.fieldResponderSettings, element: <FieldResponderSettingsPage /> },
          { path: ROUTES.fieldResponderHelp, element: <FieldResponderHelpPage /> },
          { path: ROUTES.fieldResponderNotifications, element: <FieldResponderNotificationsPage /> },
          { path: ROUTES.fieldResponderMissionDetail, element: <FieldResponderMissionDetailPage /> },
          { path: ROUTES.fieldResponderMissionNavigate, element: <FieldResponderNavigationPage /> },
        ],
      }

/**
 * The Android app: sign-in plus the Field Responder screens, nothing else. The
 * landing page and organization sign-up are website-only, so "/" goes straight
 * to sign-in (which forwards a signed-in responder to their home).
 */
const responderAppRouter = () =>
  createBrowserRouter([
    {
      element: <RootLayout />,
      errorElement: <RouteErrorBoundary />,
      children: [
        {
          element: <PublicLayout />,
          children: [
            { path: ROUTES.login, element: <AuthPage /> },
            { path: ROUTES.unauthorized, element: <UnauthorizedPage /> },
          ],
        },
        fieldResponderRoutes,
        { path: '*', element: <Navigate to={ROUTES.login} replace /> },
      ],
    },
  ])

const websiteRouter = () =>
  createBrowserRouter([
  {
    element: <RootLayout />,
    // Covers every route beneath it: without an errorElement React Router
    // falls back to its own developer-facing screen.
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        element: <PublicLayout />,
        children: [
          { path: '/', element: <RootRedirect /> },
          { path: ROUTES.login, element: <AuthPage /> },
          { path: ROUTES.signup, element: <Navigate to={`${ROUTES.login}?mode=signup`} replace /> },
          { path: ROUTES.unauthorized, element: <UnauthorizedPage /> },
        ],
      },
      {
        element: (
          <ProtectedRoute allowedRoles={['SYSTEM_ADMIN']}>
            <SystemAdminDataProvider>
              <SystemAdminLayout />
            </SystemAdminDataProvider>
          </ProtectedRoute>
        ),
        children: [
          { path: ROUTES.systemAdmin, element: <SystemAdminDashboardPage /> },
          { path: ROUTES.systemAdminAgencyValidation, element: <SystemAdminAgencyValidationPage /> },
          { path: ROUTES.systemAdminAgencyValidationDetail, element: <SystemAdminAgencyValidationDetailPage /> },
          { path: ROUTES.systemAdminAgencyStatus, element: <SystemAdminAgencyStatusPage /> },
          { path: ROUTES.systemAdminSettings, element: <SystemAdminSettingsPage /> },
          { path: ROUTES.systemAdminHelp, element: <HelpPage /> },
        ],
      },
      {
        element: (
          <ProtectedRoute allowedRoles={['AGENCY_ADMIN']}>
            <AgencyAdminDataProvider>
              <AgencyAdminLayout />
            </AgencyAdminDataProvider>
          </ProtectedRoute>
        ),
        children: [
          { path: ROUTES.agencyAdmin, element: <AgencyAdminDashboardPage /> },
          { path: ROUTES.agencyAdminUserCreation, element: <AgencyAdminUserCreationPage /> },
          { path: ROUTES.agencyAdminAccountStatus, element: <AgencyAdminAccountStatusPage /> },
          { path: ROUTES.agencyAdminTeams, element: <AgencyAdminTeamsPage /> },
          { path: ROUTES.agencyAdminIncidentHistory, element: <AgencyAdminIncidentHistoryPage /> },
          { path: ROUTES.agencyAdminSettings, element: <AgencyAdminSettingsPage /> },
          { path: ROUTES.agencyAdminHelp, element: <HelpPage /> },
        ],
      },
      {
        element: (
          <ProtectedRoute allowedRoles={['COMMAND_STAFF']}>
            <CommandStaffDataProvider>
              {/* Around the pages, so an upload carries on when the operator leaves the Media Library. */}
              <MediaUploadsProvider>
                <CommandStaffLayout />
                <UploadTray />
              </MediaUploadsProvider>
              {/* Outside the pages, so a casualty pops up wherever the operator is. */}
              <CasualtyAlertPopup />
              <ServerNotices />
              <OperationsSync />
              <TeamAutoReplace />
            </CommandStaffDataProvider>
          </ProtectedRoute>
        ),
        children: [
          { path: ROUTES.commandStaff, element: <CommandStaffDashboardPage /> },
          { path: ROUTES.commandStaffDrones, element: <CommandStaffDronesPage /> },
          { path: ROUTES.commandStaffMediaLibrary, element: <CommandStaffMediaLibraryPage /> },
          { path: ROUTES.commandStaffLiveMonitoring, element: <CommandStaffLiveMonitoringPage /> },
          { path: ROUTES.commandStaffDetections, element: <CommandStaffDetectionReviewPage /> },
          { path: ROUTES.commandStaffLogs, element: <CommandStaffLogsPage /> },
          { path: ROUTES.commandStaffIncidents, element: <CommandStaffIncidentsPage /> },
          { path: ROUTES.commandStaffIncidentDetail, element: <CommandStaffIncidentDetailPage /> },
          { path: ROUTES.commandStaffMap, element: <CommandStaffMapPage /> },
          { path: ROUTES.commandStaffSettings, element: <CommandStaffSettingsPage /> },
          { path: ROUTES.commandStaffHelp, element: <HelpPage /> },
          { path: ROUTES.commandStaffTeam, element: <CommandStaffTeamPage /> },
        ],
      },
      fieldResponderRoutes,
    ],
  },
])

export const router = IS_RESPONDER_APP ? responderAppRouter() : websiteRouter()
