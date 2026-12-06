import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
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
 * tapped. Renders nothing; mounted once for the responder app.
 */
export function MissionPhoneNotifier() {
  const { session } = useAuth()
  const { missions } = useMissionStore()
  const { incidents } = useIncidentStore()
  const navigate = useNavigate()
  const shown = useRef<Set<string>>(readShown())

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
      })
    }
  }, [missions, incidents, session])

  return null
}
