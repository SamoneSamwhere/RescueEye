import { useState } from 'react'
import type { ReactNode } from 'react'
import { ImageOff } from 'lucide-react'
import { Modal, MissionStatusBadge, PriorityBadge } from '../ui'
import { ZoomableViewer } from '../detections/ZoomableViewer'
import { apiUrl } from '../../lib/apiClient'
import { withToken } from '../../lib/sessionToken'
import { formatDateTime } from '../../lib/formatDateTime'
import { incidentName } from '../../lib/labels'
import type { Incident } from '../../types/incident'
import type { LocatedDetection } from '../../types/detection'
import type { Mission } from '../../types/mission'

interface MissionDetailsModalProps {
  mission: Mission
  incident: Incident
  detection: LocatedDetection
  /** Everyone alerted for it who did not decline, this responder included. */
  teamSize: number
  onClose: () => void
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="shrink-0 text-foreground-secondary">{label}</dt>
      <dd className="text-right font-medium text-foreground">{children}</dd>
    </div>
  )
}

/**
 * The incident's details, for a responder who wants them: the picture and what
 * Command Staff wrote first. Opened from the mission screen, which itself only
 * shows the map and the next step.
 */
export function MissionDetailsModal({ mission, incident, detection, teamSize, onClose }: MissionDetailsModalProps) {
  const [pictureGone, setPictureGone] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const name = incidentName(incident.id, detection.category, detection.damageClassification)
  const picture = detection.snapshotUrl ?? withToken(apiUrl(`/missions/${mission.id}/snapshot`))

  return (
    <>
      <Modal open onClose={onClose} title="Incident Details" closeOnEscape={!zoomed}>
        <div className="flex flex-col gap-4 py-1 text-base">
          {pictureGone ? (
            <div className="flex h-28 flex-col items-center justify-center gap-2 rounded-lg border border-border bg-surface-secondary text-sm text-foreground-secondary">
              <ImageOff className="size-6 text-foreground-muted" />
              No picture available
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setZoomed(true)}
              aria-label="Enlarge the picture"
              className="h-52 w-full overflow-hidden rounded-lg border border-border bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <img
                src={picture}
                alt={`What the drone saw: ${name}`}
                className="size-full object-contain"
                onError={() => setPictureGone(true)}
              />
            </button>
          )}

          <div className="flex items-center justify-between gap-3">
            <p className="text-lg font-bold text-foreground">{name}</p>
            <PriorityBadge priority={incident.priority} />
          </div>

          <div className="rounded-lg border border-border-strong bg-surface-secondary px-4 py-3">
            <p className="text-sm text-foreground-secondary">Notes from Command Staff</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-foreground">
              {detection.reviewerNotes || 'No notes.'}
            </p>
          </div>

          <dl className="divide-y divide-border border-y border-border text-sm">
            <Row label="Your status">
              <MissionStatusBadge status={mission.status} />
            </Row>
            <Row label="Verified">{formatDateTime(incident.verifiedAt)}</Row>
            <Row label="You were alerted">{formatDateTime(mission.dispatchedAt)}</Row>
            <Row label="Location">
              <span className="tabular-nums">
                {detection.location.lat.toFixed(5)}, {detection.location.lng.toFixed(5)}
              </span>
            </Row>
            <Row label="Responders alerted">{teamSize}</Row>
          </dl>
        </div>
      </Modal>

      <ZoomableViewer open={zoomed} onClose={() => setZoomed(false)} title={name}>
        <img src={picture} alt={name} draggable={false} className="max-h-[calc(100vh-9rem)] max-w-[92vw] rounded-md object-contain" />
      </ZoomableViewer>
    </>
  )
}
