import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../auth'
import { confirmPushShown, upsertAlert, useAlerts } from '../alerts'
import { isDbId } from '../../lib/incidentClassification'
import { useMissionStore } from '../../state/MissionStore'
import { useIncidentStore } from '../../state/IncidentStore'
import { INCIDENT_PRIORITY_LABEL } from '../../lib/labels'
import { fieldResponderMissionDetailPath } from '../../routes/paths'
import {
  canNotify,
  onPhoneNotificationTap,
  preparePhoneNotifications,
  showPhoneNotification,
} from '../../lib/phoneNotifications'

const SHOWN_KEY = 'rescueeye.notifiedMissions'
/** A mission older than this when the app first sees it is not news: no banner for it. */
const FRESH_MS = 15 * 60 * 1000

function readShown(): Set<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(SHOWN_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

function remember(shown: Set<string>) {
  try {
    window.localStorage.setItem(SHOWN_KEY, JSON.stringify([...shown].slice(-200)))
  } catch {
    // Not remembered: at worst a banner shows again after a restart.
  }
}

/**
 * Shows a phone notification for each new mission dispatched to the signed-in
 * responder (see lib/phoneNotifications.ts), and opens the mission when it is
 * tapped. It then tells the server the notification was shown, which is how
 * Command Staff see "Push: Delivered". Renders nothing; mounted once for the responder app.
 */
export function MissionPhoneNotifier() {
  const { session } = useAuth()
  const { missions } = useMissionStore()
  const { incidents } = useIncidentStore()
  const navigate = useNavigate()
  const shown = useRef<Set<string>>(readShown())
  const queryClient = useQueryClient()
  const { data: alerts } = useAlerts(
    canNotify() && session && isDbId(session.id) ? { recipientId: Number(session.id) } : null,
  )
  /** Incidents this phone really showed a notification for. */
  const [displayed, setDisplayed] = useState<ReadonlySet<string>>(new Set())
  const confirming = useRef(new Set<number>())

  useEffect(() => {
    if (canNotify()) void preparePhoneNotifications()
    return onPhoneNotificationTap((route) => navigate(route))
  }, [navigate])

  useEffect(() => {
    if (!session || !canNotify()) return
    const now = Date.now()
    for (const mission of missions) {
      if (mission.responderUserId !== session.id || mission.status !== 'PENDING') continue
      if (shown.current.has(mission.id)) continue
      shown.current.add(mission.id)
      remember(shown.current)
      const dispatched = Date.parse(mission.dispatchedAt)
      if (Number.isFinite(dispatched) && now - dispatched > FRESH_MS) continue
      const incident = incidents.find((i) => i.id === mission.incidentId)
      const priority = incident ? `${INCIDENT_PRIORITY_LABEL[incident.priority]} priority. ` : ''
      void showPhoneNotification({
        key: mission.id,
        title: 'RescueEye: new mission',
        body: `${priority}Incident ${mission.incidentId}. Tap to accept or decline.`,
        route: fieldResponderMissionDetailPath(mission.id),
      }).then((ok) => {
        if (!ok) return
        setDisplayed((prev) => new Set(prev).add(mission.incidentId))
        // After a lost connection the mission comes back with the snapshot, its alerts do not.
        void queryClient.invalidateQueries({ queryKey: ['alerts'] })
      })
    }
  }, [missions, incidents, session, queryClient])

  // The mission can arrive before its alert does, so this waits for both.
  useEffect(() => {
    for (const incidentId of displayed) {
      const push = alerts?.find((a) => a.alertType === 'PUSH' && String(a.incidentId) === incidentId)
      if (!push || (push.status !== 'SENT' && push.status !== 'FAILED') || confirming.current.has(push.id)) continue
      confirming.current.add(push.id)
      confirmPushShown(push.id)
        .then((updated) => upsertAlert(queryClient, updated))
        .catch(() => confirming.current.delete(push.id)) // tried again when the alerts next change
    }
  }, [alerts, displayed, queryClient])

  return null
}
