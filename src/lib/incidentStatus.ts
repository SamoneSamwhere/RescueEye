import { FIELD_RESPONDER_ACTIVE_STATUSES } from './missionStatus'
import type { Detection } from '../types/detection'
import type { Incident, IncidentStatus } from '../types/incident'
import type { Mission } from '../types/mission'

/**
 * Where an incident stands, read from its missions: alerting someone does not
 * dispatch it, a responder accepting does, and it closes by itself once every
 * responder who accepted has completed (the API saves the same thing, see
 * mission_store.finish_incident). Derived rather than stored, so every
 * screen agrees the moment an answer arrives. With no missions to go by (damage,
 * or nobody alerted yet) the saved status stands.
 */
export function incidentStatusOf(incident: Incident, missions: Mission[]): IncidentStatus {
  if (incident.status === 'CLOSED') return 'CLOSED'
  const own = missions.filter((m) => m.incidentId === incident.id)
  if (own.length === 0) return incident.status
  if (rescueCompletedAt(incident.id, missions)) return 'CLOSED'
  if (own.some((m) => m.status === 'ON_SITE' || m.status === 'COMPLETED')) return 'IN_PROGRESS'
  if (own.some((m) => m.status === 'ACCEPTED' || m.status === 'EN_ROUTE')) return 'DISPATCHED'
  return 'OPEN'
}

/**
 * When the last responder who accepted completed the rescue; undefined while
 * anyone is still working it. Alerts nobody answered do not hold it open.
 */
export function rescueCompletedAt(incidentId: string, missions: Mission[]): string | undefined {
  const own = missions.filter((m) => m.incidentId === incidentId)
  if (own.some((m) => FIELD_RESPONDER_ACTIVE_STATUSES.has(m.status))) return undefined
  return own
    .filter((m) => m.status === 'COMPLETED')
    .map((m) => m.completedAt ?? m.dispatchedAt)
    .sort()
    .at(-1)
}

/** A verified casualty no responder has accepted yet: it stays in the review queue. `incident.status` must be the derived one. */
export function isAwaitingResponder(detection: Detection, incident: Incident | null | undefined): boolean {
  return detection.validationStatus === 'VERIFIED' && detection.category === 'CASUALTY' && incident?.status === 'OPEN'
}
