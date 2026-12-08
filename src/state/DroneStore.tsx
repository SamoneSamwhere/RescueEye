import { createContext, useContext, useState } from 'react'
import type { ReactNode } from 'react'
import { mockDrones } from '../data/mockDrones'
import { demoSeed } from '../lib/demoMode'
import type { Drone } from '../types/drone'

interface DroneStoreContextValue {
  drones: Drone[]
  addDrone: (drone: Drone) => void
  updateDrone: (droneId: string, patch: Partial<Drone>) => void
  removeDrone: (droneId: string) => void
}

const DroneStoreContext = createContext<DroneStoreContextValue | undefined>(undefined)

/**
 * Single shared source of truth for demo Drone records, mounted at the app
 * root so they survive moving between pages. Which drones are streaming comes
 * from the API (features/media/droneFeeds.ts).
 */
export function DroneStoreProvider({ children }: { children: ReactNode }) {
  const [drones, setDrones] = useState<Drone[]>(() => demoSeed(mockDrones))

  function addDrone(drone: Drone) {
    setDrones((prev) => [...prev, drone])
  }

  function updateDrone(droneId: string, patch: Partial<Drone>) {
    setDrones((prev) => prev.map((drone) => (drone.id === droneId ? { ...drone, ...patch } : drone)))
  }

  function removeDrone(droneId: string) {
    setDrones((prev) => prev.filter((drone) => drone.id !== droneId))
  }

  return (
    <DroneStoreContext.Provider value={{ drones, addDrone, updateDrone, removeDrone }}>
      {children}
    </DroneStoreContext.Provider>
  )
}

export function useDroneStore() {
  const ctx = useContext(DroneStoreContext)
  if (!ctx) {
    throw new Error('useDroneStore must be used within a DroneStoreProvider')
  }
  return ctx
}
