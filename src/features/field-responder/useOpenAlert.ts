import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../auth'
import { markAlertRead, upsertAlert } from '../alerts'
import type { AlertRecord } from '../alerts'
import { useToast } from '../toast'
import { useMissionStore } from '../../state/MissionStore'
import { fieldResponderMissionDetailPath } from '../../routes/paths'

/** Opens the mission an alert is about and marks the alert read; for the bell and the Notifications page. */
export function useOpenAlert(): (alert: AlertRecord) => void {
  const { session } = useAuth()
  const { missions } = useMissionStore()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const toast = useToast()

  return (alert) => {
    if (!session) return
    if (alert.status !== 'READ') {
      // Not waited for: on a weak signal the mission must still open at once.
      markAlertRead(alert.id, Number(session.id))
        .then((updated) => upsertAlert(queryClient, updated))
        .catch(() => undefined)
    }
    const mission = missions
      .filter((m) => m.responderUserId === session.id && m.incidentId === String(alert.incidentId))
      .sort((a, b) => b.dispatchedAt.localeCompare(a.dispatchedAt))[0]
    if (mission) navigate(fieldResponderMissionDetailPath(mission.id))
    else toast.info('This mission is no longer assigned to you.', 'Mission unavailable')
  }
}
