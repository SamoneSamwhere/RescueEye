import { Sparkles, CheckCircle2, XCircle, Send, Archive, UserCheck, UserX, Navigation, MapPin, Flag } from 'lucide-react'
import { DETECTION_CATEGORY_LABEL } from './labels'
import { damageResult } from './incidentClassification'
import { rescueCompletedAt } from './incidentStatus'
import type { IncidentTimelineEvent } from '../components/incidents'
import type { NameOf } from '../hooks/usePeopleNames'
import type { Detection, DetectionCategory } from '../types/detection'
import type { Incident } from '../types/incident'
import type { Mission } from '../types/mission'

export type ActivityKind = 'DETECTED' | 'CONFIRMED' | 'REJECTED' | 'NOTIFIED' | 'RESPONDER_UPDATE' | 'CLOSED'

export const ACTIVITY_KIND_LABEL: Record<ActivityKind, string> = {
  DETECTED: 'AI detections',
  CONFIRMED: 'Incident confirmed',
  REJECTED: 'Detection rejected',
  NOTIFIED: 'Responders notified',
  RESPONDER_UPDATE: 'Responder updates',
  CLOSED: 'Incident closed',
}

/** A timeline entry plus what the cross-incident log needs to filter and link it. */
export interface ActivityEvent extends IncidentTimelineEvent {
  id: string
  kind: ActivityKind
  /** Absent for detections that never became an incident (pending or rejected). */
  incidentId?: string
  detectionId: string
  /** Who did it: a person's name, or 'AI' for the detector. Empty when the name is not known. */
  actor: string
  /** What the AI saw, on DETECTED entries. */
  category?: DetectionCategory
}

/** "Closed by Ana Cruz", or just "Closed" when the name is not known. */
const by = (what: string, name: string | undefined) => (name ? `${what} by ${name}` : what)

function detectedEvent(detection: Detection, sourceLabel: string): ActivityEvent {
  const damage = damageResult(detection)
  return {
    id: `${detection.id}-detected`,
    kind: 'DETECTED',
    detectionId: detection.id,
    actor: 'AI',
    category: detection.category,
    icon: Sparkles,
    label: `${DETECTION_CATEGORY_LABEL[detection.category]} detected by AI`,
    detail: [
      damage?.type,
      damage?.severity,
      `${Math.round((damage?.confidence ?? detection.confidence) * 100)}% confidence`,
      damage?.correctedTo ? `corrected to ${damage.correctedTo}` : null,
      sourceLabel,
    ]
      .filter(Boolean)
      .join(' · '),
    timestamp: detection.detectedAt,
    tone: 'ai',
  }
}

/** One responder's progress through a mission, after the initial dispatch. */
function responderUpdates(mission: Mission, incidentId: string, detectionId: string, nameOf: NameOf): ActivityEvent[] {
  const who = nameOf(mission.responderUserId) ?? 'A responder'
  const steps: [string | undefined, string, ActivityEvent['icon']][] = [
    [mission.acceptedAt, `${who} accepted`, UserCheck],
    [mission.declinedAt, `${who} declined`, UserX],
    [mission.enRouteAt, `${who} is en route`, Navigation],
    [mission.onSiteAt, `${who} is on site`, MapPin],
    [mission.completedAt, `${who} completed the mission`, Flag],
    [mission.cancelledAt, `${who} was no longer needed`, UserX],
  ]
  return steps
    .filter((step): step is [string, string, ActivityEvent['icon']] => !!step[0])
    .map(([timestamp, label, icon]) => ({
      id: `${mission.id}-${label}`,
      kind: 'RESPONDER_UPDATE' as const,
      actor: who,
      incidentId,
      detectionId,
      icon,
      label,
      timestamp,
      tone: 'human' as const,
    }))
}

/**
 * Everything that happened to one detection / incident, oldest first.
 *
 * Responders alerted together are one entry ("4 responders alerted") rather
 * than one per person, and mission ids are left out — they mean nothing to the
 * reader. `detailed` adds each responder's progress (accepted, en route, ...)
 * for the Logs feed; the incident page keeps the short version.
 */
export function buildIncidentEvents(
  detection: Detection,
  incident: Incident | null,
  missions: Mission[],
  sourceLabel: string,
  detailed: boolean,
  nameOf: NameOf,
): ActivityEvent[] {
  const events: ActivityEvent[] = [detectedEvent(detection, sourceLabel)]

  if (!incident) {
    if (detection.validationStatus === 'REJECTED' && detection.reviewedAt) {
      events.push({
        id: `${detection.id}-rejected`,
        kind: 'REJECTED',
        detectionId: detection.id,
        actor: nameOf(detection.reviewedByUserId) ?? '',
        icon: XCircle,
        label: by('Detection rejected', nameOf(detection.reviewedByUserId)),
        detail: detection.reviewerNotes,
        timestamp: detection.reviewedAt,
        tone: 'human',
      })
    }
    return events
  }

  events.push({
    id: `${incident.id}-confirmed`,
    kind: 'CONFIRMED',
    actor: nameOf(incident.verifiedByUserId) ?? '',
    incidentId: incident.id,
    detectionId: detection.id,
    icon: CheckCircle2,
    label: by('Incident confirmed', nameOf(incident.verifiedByUserId)),
    detail: detection.reviewerNotes,
    timestamp: incident.verifiedAt,
    tone: 'human',
  })

  const incidentMissions = missions.filter((m) => m.incidentId === incident.id)

  // Group by dispatch minute: one "Alert" action creates a mission per responder
  // at (nearly) the same instant, and that is one event to the person reading.
  const batches = new Map<string, Mission[]>()
  for (const mission of incidentMissions) {
    const key = mission.dispatchedAt.slice(0, 16)
    batches.set(key, [...(batches.get(key) ?? []), mission])
  }
  for (const [key, batch] of batches) {
    const names = batch.map((m) => nameOf(m.responderUserId)).filter((name) => name !== undefined)
    events.push({
      id: `${incident.id}-notified-${key}`,
      kind: 'NOTIFIED',
      actor: nameOf(batch[0].dispatchedByUserId) ?? '',
      incidentId: incident.id,
      detectionId: detection.id,
      icon: Send,
      label: batch.length === 1 ? `${names[0] ?? 'A responder'} alerted` : `${batch.length} responders alerted`,
      detail: batch.length > 1 ? names.join(', ') || undefined : undefined,
      timestamp: batch.reduce((earliest, m) => (m.dispatchedAt < earliest ? m.dispatchedAt : earliest), batch[0].dispatchedAt),
      tone: 'human',
    })
  }

  if (detailed) {
    for (const mission of incidentMissions) events.push(...responderUpdates(mission, incident.id, detection.id, nameOf))
  }

  if (incident.status === 'CLOSED' && incident.closedAt) {
    events.push({
      id: `${incident.id}-closed`,
      kind: 'CLOSED',
      actor: nameOf(incident.closedByUserId) ?? '',
      incidentId: incident.id,
      detectionId: detection.id,
      icon: Archive,
      label: by('Incident closed', nameOf(incident.closedByUserId)),
      detail: rescueCompletedAt(incident.id, missions) ? 'Every responder who accepted completed the rescue.' : undefined,
      timestamp: incident.closedAt,
      tone: 'human',
    })
  }

  return events.sort((a, b) => a.timestamp.localeCompare(b.timestamp))
}
