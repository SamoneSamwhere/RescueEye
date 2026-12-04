import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { mockMissions } from '../data/mockMissions'
import { demoSeed } from '../lib/demoMode'
import { api, ApiError } from '../lib/apiClient'
import type { Mission } from '../types/mission'

interface MissionStoreContextValue {
  missions: Mission[]
  addMission: (mission: Mission) => void
  updateMission: (missionId: string, patch: Partial<Mission>) => void
  /**
   * Applies a mission state received from the backend (see LiveUpdatesStore).
   * Does not write back — it *is* the backend's copy.
   */
  applyRemoteMission: (mission: Mission) => void
}

const MissionStoreContext = createContext<MissionStoreContextValue | undefined>(undefined)

/**
 * Mission changes made with no connection - a responder pressing Accept or
 * Arrived where there is no signal - are kept on the device and sent when it
 * comes back, instead of being lost. Only the latest state of each mission is
 * kept. A change the server refuses (not a connection problem) is dropped.
 */
const OUTBOX_KEY = 'rescueeye.missionOutbox'

function readOutbox(): Record<string, Mission> {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '{}') as Record<string, Mission>
  } catch {
    return {}
  }
}

function writeOutbox(outbox: Record<string, Mission>) {
  try {
    if (Object.keys(outbox).length === 0) localStorage.removeItem(OUTBOX_KEY)
    else localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox))
  } catch {
    // Storage full or blocked: the change is lost as before, nothing else breaks.
  }
}

function isOffline(error: unknown) {
  return error instanceof ApiError && error.status === 0
}

async function sendMission(mission: Mission): Promise<'sent' | 'offline' | 'refused'> {
  try {
    await api.put(`/missions/${encodeURIComponent(mission.id)}`, mission)
    return 'sent'
  } catch (error) {
    if (isOffline(error)) return 'offline'
    console.warn(`[missions] the API refused ${mission.id}`, error)
    return 'refused'
  }
}

let flushing = false

/** Sends whatever was kept while offline, oldest change first per mission. */
export async function flushMissionOutbox() {
  if (flushing) return
  flushing = true
  try {
    for (const mission of Object.values(readOutbox())) {
      const result = await sendMission(mission)
      if (result === 'offline') break
      const outbox = readOutbox()
      // Only clear it if no newer change for this mission was queued meanwhile.
      if (outbox[mission.id] && JSON.stringify(outbox[mission.id]) === JSON.stringify(mission)) {
        delete outbox[mission.id]
        writeOutbox(outbox)
      }
    }
  } finally {
    flushing = false
  }
}

/** Best-effort: the backend being down must not block a responder's button press. */
function writeBack(mission: Mission) {
  void sendMission(mission).then((result) => {
    if (result === 'offline') {
      writeOutbox({ ...readOutbox(), [mission.id]: mission })
    } else if (result === 'sent') {
      void flushMissionOutbox()
    }
  })
}

/**
 * Single shared source of truth for Mission records, mounted once at the
 * app root above every role's routes. Command Staff and Field Responder
 * each have their own scoped data provider, but both read/write through
 * this store instead of each forking their own local copy of mockMissions.
 *
 * Every local change (dispatch, accept, decline, start navigation, arrive
 * on-site, rescue complete) is written back to the API as it happens, which
 * pushes it over WebSocket to every other open screen; those arrive here
 * through applyRemoteMission.
 */
export function MissionStoreProvider({ children }: { children: ReactNode }) {
  const [missions, setMissions] = useState<Mission[]>(() => demoSeed(mockMissions))
  // updateMission needs the full mission to write back, not just the patch.
  const missionsRef = useRef(missions)
  useEffect(() => {
    missionsRef.current = missions
  })

  // Send changes kept while offline as soon as the connection is back, and
  // keep trying quietly in case the 'online' event never fires (a weak signal).
  useEffect(() => {
    void flushMissionOutbox()
    const onOnline = () => void flushMissionOutbox()
    window.addEventListener('online', onOnline)
    const timer = setInterval(onOnline, 20_000)
    return () => {
      window.removeEventListener('online', onOnline)
      clearInterval(timer)
    }
  }, [])

  function addMission(mission: Mission) {
    setMissions((prev) => [...prev, mission])
    missionsRef.current = [...missionsRef.current, mission]
    writeBack(mission)
  }

  function updateMission(missionId: string, patch: Partial<Mission>) {
    const current = missionsRef.current.find((mission) => mission.id === missionId)
    if (!current) return
    const next = { ...current, ...patch }
    setMissions((prev) => prev.map((mission) => (mission.id === missionId ? { ...mission, ...patch } : mission)))
    missionsRef.current = missionsRef.current.map((mission) => (mission.id === missionId ? next : mission))
    writeBack(next)
  }

  function applyRemoteMission(mission: Mission) {
    setMissions((prev) =>
      prev.some((m) => m.id === mission.id) ? prev.map((m) => (m.id === mission.id ? mission : m)) : [...prev, mission],
    )
  }

  return (
    <MissionStoreContext.Provider value={{ missions, addMission, updateMission, applyRemoteMission }}>
      {children}
    </MissionStoreContext.Provider>
  )
}

export function useMissionStore() {
  const ctx = useContext(MissionStoreContext)
  if (!ctx) {
    throw new Error('useMissionStore must be used within a MissionStoreProvider')
  }
  return ctx
}
