import type { Detection } from '../types/detection'
import type { Incident, IncidentStatus } from '../types/incident'
import type { Mission } from '../types/mission'

/**
 * Where an incident stands, read from its missions: alerting someone does not
 * dispatch it, a responder accepting does. Derived rather than stored, so every
 * screen agrees the moment an answer arrives. With no missions to go by (damage,
 * or nobody alerted yet) the saved status stands.
 */
export function incidentStatusOf(incident: Incident, missions: Mission[]): IncidentStatus {
  if (incident.status === 'CLOSED') return 'CLOSED'
  const own = missions.filter((m) => m.incidentId === incident.id)
  if (own.length === 0) return incident.status
  if (own.some((m) => m.status === 'ON_SITE' || m.status === 'COMPLETED')) return 'IN_PROGRESS'
  if (own.some((m) => m.status === 'ACCEPTED' || m.status === 'EN_ROUTE')) return 'DISPATCHED'
  return 'OPEN'
}

/** A verified casualty no responder has accepted yet: it stays in the review queue. `incident.status` must be the derived one. */
export function isAwaitingResponder(detection: Detection, incident: Incident | null | undefined): boolean {
  return detection.validationStatus === 'VERIFIED' && detection.category === 'CASUALTY' && incident?.status === 'OPEN'
}
