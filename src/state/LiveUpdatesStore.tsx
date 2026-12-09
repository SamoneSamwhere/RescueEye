import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { API_BASE_URL } from '../lib/apiClient'
import { notifySessionExpired, withToken } from '../lib/sessionToken'
import { useAuth } from '../features/auth'
import { useQueryClient } from '@tanstack/react-query'
import { useMissionStore } from './MissionStore'
import { useDetectionStore } from './DetectionStore'
import { getIncidentsByIds } from '../db/incidents'
import { dbIncidentDetectionId, isDbId } from '../lib/incidentClassification'
import { ACTIVE_MISSION_STATUSES } from '../lib/missionStatus'
import { upsertAlert } from '../features/alerts'
import type { AlertRecord } from '../features/alerts'
import type { Mission } from '../types/mission'
import type { Detection } from '../types/detection'

/** A responder's latest GPS fix from their own device, as pushed by the API. */
export interface LiveResponderPosition {
  id: string
  name: string
  lat: number
  lng: number
  /** Epoch ms when the fix was received. */
  updatedAt: number
}

type LiveMessage =
  | {
      type: 'snapshot'
      responders: LiveResponderPosition[]
      missions: Mission[]
      /** Absent from an API that predates it. */
      unattended?: Omit<UnattendedIncident, 'read'>[]
    }
  | { type: 'responder_location'; responder: LiveResponderPosition }
  | { type: 'mission'; mission: Mission }
  | { type: 'alert'; alert: AlertRecord }
  | { type: 'team'; team: unknown }
  | { type: 'system_health'; issues: ServerIssue[] }
  | { type: 'mission_unanswered'; reason: string; mission: Mission; redispatchedTo: string | null }
  | { type: 'casualty_detected'; detection: Detection }
  | { type: 'damage_detected'; detection: Detection }
  | { type: 'detection_located'; detectionId: string; position: Partial<Detection> }
  | { type: 'incident_updated'; incidentId: string; lat?: number; lng?: number }

/** A problem the server reports on its own (api/services/system/health_monitor.py). */
export interface ServerIssue {
  key: string
  severity: 'warning' | 'critical'
  message: string
}

/** A dispatch the server could not hand to anyone else (api/services/response/mission_watch.py). */
export interface UnattendedIncident {
  incidentId: string
  missionId: string
  reason: string
  at: string
  read: boolean
}

/** What the app sends up the socket: this responder's GPS fix. */
export interface OutgoingLocationMessage {
  type: 'location'
  responderId: string
  name: string
  lat: number
  lng: number
  /** The phone's own horizontal accuracy in metres, when it reports one. */
  accuracy?: number
}

interface LiveUpdatesContextValue {
  /** Keyed by responder user id. Only responders whose device has reported. */
  positions: Record<string, LiveResponderPosition>
  connected: boolean
  /** Sends a message if the socket is open; returns false (and sends nothing) otherwise. */
  send: (message: OutgoingLocationMessage) => boolean
  /** Incidents left for Command Staff to assign, newest first, one entry each. */
  unattended: UnattendedIncident[]
  markUnattendedRead: (incidentId: string) => void
  /** Current system problems (feeds down, models not loaded, SMS failing...). */
  issues: ServerIssue[]
  /** Called with every casualty the server queues or refreshes for review; returns an unsubscribe. */
  onServerCasualty: (listener: (detection: Detection) => void) => () => void
}

const LiveUpdatesContext = createContext<LiveUpdatesContextValue | undefined>(undefined)

const LIVE_URL = `${API_BASE_URL.replace(/^http/, 'ws')}/live/ws`
/** Close code the API uses for a missing or rejected token (routers/live.py). */
const UNAUTHORIZED_CLOSE = 4401
const MAX_RETRY_DELAY_MS = 10_000

/**
 * The one WebSocket to the API's /live/ws: responder GPS positions and every
 * mission change, plus alert delivery updates, pushed as they happen. Mission changes go straight into the
 * MissionStore, so every screen that already reads missions updates live;
 * positions are exposed here for the Damage Map and dispatch.
 *
 * Connected only for the roles that use it, and reconnects with backoff — a
 * restarted API or a dropped phone connection must not need a page reload.
 */
export function LiveUpdatesProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const { applyRemoteMission } = useMissionStore()
  const queryClient = useQueryClient()
  const [positions, setPositions] = useState<Record<string, LiveResponderPosition>>({})
  const [connected, setConnected] = useState(false)
  const [issues, setIssues] = useState<ServerIssue[]>([])
  const [unattended, setUnattended] = useState<UnattendedIncident[]>([])
  const socketRef = useRef<WebSocket | null>(null)
  const casualtyListeners = useRef(new Set<(detection: Detection) => void>())

  const applyMission = useRef(applyRemoteMission)
  const { updateDetection } = useDetectionStore()
  const patchDetection = useRef(updateDetection)
  useEffect(() => {
    applyMission.current = applyRemoteMission
    patchDetection.current = updateDetection
  })

  // Agency Admins need it too: the missions in Incident History only arrive over this socket.
  const enabled =
    session?.role === 'COMMAND_STAFF' || session?.role === 'FIELD_RESPONDER' || session?.role === 'AGENCY_ADMIN'

  useEffect(() => {
    if (!enabled) return
    let socket: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    let stopped = false

    /** A responder's device knows an incident's place from its own copy; keep that copy right. */
    function moveIncident(incidentId: string, lat: number, lng: number) {
      patchDetection.current(dbIncidentDetectionId(incidentId), { location: { lat, lng } })
    }

    /** A location corrected while this device was offline was never pushed to it. */
    async function recheckIncidents(missions: Mission[]) {
      const active = missions.filter((m) => ACTIVE_MISSION_STATUSES.has(m.status) && isDbId(m.incidentId))
      try {
        const rows = await getIncidentsByIds([...new Set(active.map((m) => Number(m.incidentId)))])
        if (!stopped) rows.forEach((row) => moveIncident(String(row.id), row.lat, row.lng))
      } catch {
        // Still offline: the next reconnect tries again.
      }
    }

    function handle(message: LiveMessage) {
      if (message.type === 'snapshot') {
        setPositions(Object.fromEntries(message.responders.map((r) => [r.id, r])))
        message.missions.forEach((m) => applyMission.current(m))
        void recheckIncidents(message.missions)
        const waiting = message.unattended
        if (waiting) {
          // Warnings sent while this page was closed; ones already opened stay read.
          setUnattended((prev) =>
            waiting.map((w) => ({
              ...w,
              read: prev.some((p) => p.missionId === w.missionId && p.read),
            })),
          )
        }
      } else if (message.type === 'responder_location') {
        setPositions((prev) => ({ ...prev, [message.responder.id]: message.responder }))
      } else if (message.type === 'mission') {
        applyMission.current(message.mission)
      } else if (message.type === 'alert') {
        // Delivery status (SENT/DELIVERED/FAILED/READ) for Command Staff, and new alerts for the responder.
        upsertAlert(queryClient, message.alert)
      } else if (message.type === 'team') {
        // A team was formed, changed or disbanded on some console: refetch.
        void queryClient.invalidateQueries({ queryKey: ['teams'] })
      } else if (message.type === 'mission_unanswered') {
        const { incidentId, id: missionId } = message.mission
        setUnattended((prev) => {
          const rest = prev.filter((u) => u.incidentId !== incidentId)
          // Someone else was alerted automatically: nothing for Command Staff to do.
          if (message.redispatchedTo) return rest
          return [{ incidentId, missionId, reason: message.reason, at: new Date().toISOString(), read: false }, ...rest]
        })
      } else if (message.type === 'system_health') {
        setIssues(message.issues)
      } else if (message.type === 'detection_located') {
        patchDetection.current(message.detectionId, message.position)
      } else if (message.type === 'incident_updated') {
        if (message.lat != null && message.lng != null) moveIncident(message.incidentId, message.lat, message.lng)
      } else if (message.type === 'casualty_detected' || message.type === 'damage_detected') {
        casualtyListeners.current.forEach((listener) => listener(message.detection))
      }
    }

    function open() {
      // Browsers can't put a header on a WebSocket, so the token goes in the URL.
      socket = new WebSocket(withToken(LIVE_URL))
      socketRef.current = socket
      socket.onopen = () => {
        attempt = 0
        setConnected(true)
      }
      socket.onmessage = (event) => {
        try {
          handle(JSON.parse(event.data) as LiveMessage)
        } catch {
          // A malformed message is dropped; the next one is independent of it.
        }
      }
      socket.onclose = (event) => {
        setConnected(false)
        if (stopped) return
        if (event.code === UNAUTHORIZED_CLOSE) {
          notifySessionExpired()
          return
        }
        retryTimer = setTimeout(open, Math.min(MAX_RETRY_DELAY_MS, 1000 * 2 ** attempt++))
      }
      socket.onerror = () => socket?.close()
    }

    open()
    return () => {
      stopped = true
      clearTimeout(retryTimer)
      socket?.close()
      socketRef.current = null
      setConnected(false)
      setUnattended([])
    }
    // Reconnect as whoever is now signed in.
  }, [enabled, session?.id, queryClient])

  function send(message: OutgoingLocationMessage): boolean {
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify(message))
    return true
  }

  const markUnattendedRead = (incidentId: string) =>
    setUnattended((prev) => prev.map((u) => (u.incidentId === incidentId ? { ...u, read: true } : u)))

  const onServerCasualty = useCallback((listener: (detection: Detection) => void) => {
    casualtyListeners.current.add(listener)
    return () => {
      casualtyListeners.current.delete(listener)
    }
  }, [])

  return (
    <LiveUpdatesContext.Provider value={{ positions, connected, send, issues, unattended, markUnattendedRead, onServerCasualty }}>
      {children}
    </LiveUpdatesContext.Provider>
  )
}

export function useLiveUpdates() {
  const ctx = useContext(LiveUpdatesContext)
  if (!ctx) {
    throw new Error('useLiveUpdates must be used within a LiveUpdatesProvider')
  }
  return ctx
}
