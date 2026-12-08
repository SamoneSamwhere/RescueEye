import type { ReactNode } from 'react'
import { DetectionStatusBadge, PriorityBadge } from '../ui'
import { formatDateTime } from '../../lib/formatDateTime'
import { DETECTION_CATEGORY_LABEL } from '../../lib/labels'
import { damageResult } from '../../lib/incidentClassification'
import { DetectionMediaPreview } from '../detections/DetectionMediaPreview'
import type { Detection } from '../../types/detection'
import type { Incident } from '../../types/incident'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="shrink-0 text-foreground-secondary">{label}</dt>
      <dd className="text-right text-foreground">{children}</dd>
    </div>
  )
}

interface LogDetailsProps {
  detection: Detection
  incident: Incident | null
  reviewerName?: string
  isLiveFeed: boolean
}

/** The detection behind a log entry: the picture, what the AI saw, and what was decided. */
export function LogDetails({ detection, incident, reviewerName, isLiveFeed }: LogDetailsProps) {
  const damage = damageResult(detection)
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
      <DetectionMediaPreview
        category={detection.category}
        confidence={detection.confidence}
        boundingBox={detection.boundingBox}
        isLiveFeed={isLiveFeed}
        snapshotUrl={detection.snapshotUrl}
        compact
      />

      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto text-base font-semibold text-foreground">
            {DETECTION_CATEGORY_LABEL[detection.category]}
            {damage ? ` — ${damage.correctedTo ?? damage.type}` : ''}
          </span>
          {incident ? <PriorityBadge priority={incident.priority} /> : null}
          <DetectionStatusBadge status={detection.validationStatus} />
        </div>

        <dl className="flex flex-col divide-y divide-border border-y border-border">
          {damage ? <Row label="AI classification">{damage.type}</Row> : null}
          {damage?.severity ? <Row label="Severity">{damage.severity}</Row> : null}
          {damage?.correctedTo ? <Row label="Corrected at review">{damage.correctedTo}</Row> : null}
          <Row label="AI confidence">{Math.round((damage?.confidence ?? detection.confidence) * 100)}%</Row>
          <Row label="Seen">{formatDateTime(detection.detectedAt)}</Row>
          <Row label="Location">
            {detection.location
              ? `${detection.location.lat.toFixed(4)}, ${detection.location.lng.toFixed(4)}`
              : 'Unlocated'}
          </Row>
          {detection.locationAssignedAt ? (
            <Row label="Location assigned">
              {detection.locationAssignedByName ? `${detection.locationAssignedByName}, ` : ''}
              {formatDateTime(detection.locationAssignedAt)}
            </Row>
          ) : null}
          {detection.reviewedAt ? (
            <Row label="Reviewed">
              {reviewerName ? `${reviewerName}, ` : ''}
              {formatDateTime(detection.reviewedAt)}
            </Row>
          ) : null}
          {detection.reviewerNotes ? <Row label="Notes">{detection.reviewerNotes}</Row> : null}
        </dl>
      </div>
    </div>
  )
}
