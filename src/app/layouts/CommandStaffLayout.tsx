import { useMemo, useState } from 'react'
import { Outlet, useNavigate } from 'react-router-dom'
import { AppShell } from '../../components/layout'
import { PageTransition } from '../../components/layout/PageTransition'
import { Button, Modal } from '../../components/ui'
import { useAuth } from '../../features/auth'
import { COMMAND_STAFF_NAV_ITEMS, useCommandStaffData } from '../../features/command-staff'
import { isUnfinished, useMediaUploads } from '../../features/media'
import { formatDateTime } from '../../lib/formatDateTime'
import { ACTIVE_MISSION_STATUSES } from '../../lib/missionStatus'
import { useLiveUpdates } from '../../state/LiveUpdatesStore'
import { useMissionStore } from '../../state/MissionStore'
import type { AppNotification } from '../../types/notification'
import { ROUTES } from '../../routes/paths'

const RECENT_NOTIFICATIONS_LIMIT = 5

const UNATTENDED_WHY: Record<string, string> = {
  declined: 'the dispatch was declined',
  alerts_failed: 'the alerts could not reach the responder',
  no_answer: 'the dispatch was not answered',
}

/**
 * Persistent Command Staff shell — mounted once for the whole role, not per page, so the
 * sidebar/topbar never remount (and the scroll container never resets) when navigating between
 * Command Staff pages. Only the routed page content inside PageTransition swaps and fades.
 */
export function CommandStaffLayout() {
  const { session, logout } = useAuth()
  const uploading = useMediaUploads().jobs.some(isUnfinished)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const { notifications: sharedNotifications } = useCommandStaffData()

  const { unattended, markUnattendedRead } = useLiveUpdates()
  const { missions } = useMissionStore()
  const navigate = useNavigate()

  // Dropped once someone is on it: another responder, or the first one answering after all.
  const needResponder: AppNotification[] = unattended
    .filter(
      (u) =>
        !missions.some(
          (m) =>
            m.incidentId === u.incidentId &&
            (ACTIVE_MISSION_STATUSES.has(m.status) || m.status === 'COMPLETED') &&
            !(m.id === u.missionId && m.status === 'PENDING'),
        ),
    )
    .map((u) => ({
      id: `unattended-${u.incidentId}`,
      title: `Incident ${u.incidentId} needs a responder: ${UNATTENDED_WHY[u.reason] ?? UNATTENDED_WHY.no_answer}.`,
      timestamp: formatDateTime(u.at),
      read: u.read,
      type: 'MISSION_STATUS_CHANGED',
      onOpen: () => {
        markUnattendedRead(u.incidentId)
        navigate(ROUTES.commandStaffMap)
      },
    }))

  const recent = useMemo(
    () =>
      [...sharedNotifications]
        .sort((a, b) => b.sentAt.localeCompare(a.sentAt))
        .slice(0, RECENT_NOTIFICATIONS_LIMIT)
        .map((n) => ({ id: n.id, title: n.message, timestamp: n.sentAt, read: n.read, type: n.type })),
    [sharedNotifications],
  )

  if (!session) return null

  return (
    <AppShell
      user={{ name: session.name, role: session.role, agencyName: session.agencyName }}
      navItems={COMMAND_STAFF_NAV_ITEMS}
      notifications={[...needResponder, ...recent]}
      onLogout={() => (uploading ? setConfirmSignOut(true) : logout())}
    >
      <PageTransition>
        <Outlet />
      </PageTransition>
      <Modal
        open={confirmSignOut}
        onClose={() => setConfirmSignOut(false)}
        title="Video still uploading"
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmSignOut(false)}>
              Keep uploading
            </Button>
            <Button variant="danger" onClick={logout}>
              Sign out anyway
            </Button>
          </>
        }
      >
        Signing out cancels it, and you would have to upload the video again.
      </Modal>
    </AppShell>
  )
}
