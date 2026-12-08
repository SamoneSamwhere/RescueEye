import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowRight, MapPin, MapPinned } from 'lucide-react'
import { Button, Panel, EmptyState, PriorityBadge, DetectionStatusBadge, Badge } from '../ui'
import { formatDateTime } from '../../lib/formatDateTime'
import { DETECTION_CATEGORY_LABEL, DAMAGE_CLASSIFICATION_LABEL, INCIDENT_PRIORITY_LABEL, INCIDENT_STATUS_LABEL } from '../../lib/labels'
import type { IncidentPriority } from '../../types/incident'
import { RESPONDER_STATUS_LABEL } from '../../lib/missionStatus'
import { ROUTES, commandStaffIncidentDetailPath } from '../../routes/paths'
import { GeolocationBadge } from '../detections/GeolocationBadge'
import type { DetectionMapMarker, IncidentMapMarker, MapMarker } from './types'
import type { MissionStatus } from '../../types/mission'

interface DetailRowProps {
  label: string
  children: ReactNode
}

function DetailRow({ label, children }: DetailRowProps) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="shrink-0 text-sm text-foreground-secondary">{label}</span>
      <span className="text-right text-sm text-foreground">{children}</span>
    </div>
  )
}

interface DetectionRowsProps {
  marker: IncidentMapMarker | DetectionMapMarker
  onEditLocation?: (detectionId: string) => void
}

/** What the AI saw, where it is, and who says so. */
function DetectionRows({ marker, onEditLocation }: DetectionRowsProps) {
  const { detection, location } = marker
  const closed = marker.kind === 'INCIDENT' && marker.status === 'CLOSED'
  return (
    <>
      {detection ? (
        <>
          <DetailRow label="Detection ID">
            <span className="break-all">{marker.detectionId}</span>
          </DetailRow>
          <DetailRow label="Confidence">{Math.round(detection.confidence * 100)}%</DetailRow>
          <DetailRow label="Detected">{formatDateTime(detection.detectedAt)}</DetailRow>
        </>
      ) : null}
      <DetailRow label="Latitude">{location.lat.toFixed(6)}</DetailRow>
      <DetailRow label="Longitude">{location.lng.toFixed(6)}</DetailRow>
      {detection ? (
        <>
          <DetailRow label="Location status">
            <GeolocationBadge status={detection.geolocationStatus} />
          </DetailRow>
          {detection.assignedAt ? (
            <DetailRow label="Assigned by">
              {detection.assignedByName ?? 'Command Staff'}
              <span className="block text-xs text-foreground-secondary">{formatDateTime(detection.assignedAt)}</span>
            </DetailRow>
          ) : null}
          {onEditLocation && !closed ? (
            <Button variant="outline" onClick={() => onEditLocation(marker.detectionId)}>
              <MapPin className="size-4" />
              Edit Location
            </Button>
          ) : null}
        </>
      ) : null}
    </>
  )
}

const DRONE_METHOD_LABEL: Record<string, string> = {
  sdk: 'DJI Mobile SDK',
  remote_id: 'Remote ID',
  mavlink: 'MAVLink',
  gps: 'GPS',
  push: 'telemetry bridge',
}

const RESPONDER_STATUS_TONE: Record<MissionStatus, 'neutral' | 'success' | 'warning' | 'info'> = {
  PENDING: 'warning',
  ACCEPTED: 'info',
  DECLINED: 'neutral',
  EN_ROUTE: 'info',
  ON_SITE: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
}

interface MarkerDetailPanelProps {
  marker: MapMarker | null
  /** Command Staff can jump to the full incident record; Field Responders have no route for it, so hide the link there. */
  showIncidentLink?: boolean
  /** Command Staff only: re-prioritise an open incident from the map. */
  onChangePriority?: (incidentId: string, priority: IncidentPriority) => void
  /** Command Staff only: correct where a detection is. */
  onEditLocation?: (detectionId: string) => void
  /** Shows a Back button and no card frame, for use inside another panel. */
  onBack?: () => void
}

const PRIORITIES: IncidentPriority[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']

/** A card of its own, or, with onBack, a page inside the panel it is shown in. */
function Frame({ title, onBack, children }: { title: string; onBack?: () => void; children: ReactNode }) {
  if (!onBack) return <Panel title={title}>{children}</Panel>
  return (
    <>
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to the list"
          className="flex size-8 cursor-pointer items-center justify-center rounded-md text-foreground-secondary transition-colors hover:bg-surface-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <ArrowLeft className="size-4" />
        </button>
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      </div>
      <div className="p-4">{children}</div>
    </>
  )
}

export function MarkerDetailPanel({
  marker,
  showIncidentLink = true,
  onChangePriority,
  onEditLocation,
  onBack,
}: MarkerDetailPanelProps) {
  if (!marker) {
    return (
      <Frame onBack={onBack} title="Marker Details">
        <EmptyState icon={MapPinned} title="No marker selected" description="Select a marker on the map to view its details." />
      </Frame>
    )
  }

  if (marker.kind === 'DRONE') {
    const sourceText =
      marker.source === 'drone_gps'
        ? `Drone GPS (${DRONE_METHOD_LABEL[marker.method] ?? marker.method})`
        : marker.source === 'pilot'
          ? `Pilot's phone${marker.pilotName ? ` — ${marker.pilotName}` : ''}`
          : 'Simulated (demo mode)'
    return (
      <Frame onBack={onBack} title="Drone">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-foreground">{marker.label}</span>
            <Badge tone={marker.streaming ? 'success' : 'neutral'}>{marker.streaming ? 'Streaming' : 'Not streaming'}</Badge>
          </div>
          <DetailRow label="Position from">{sourceText}</DetailRow>
          <DetailRow label="Accuracy">
            {marker.source === 'simulated' ? '—' : `±${Math.round(marker.accuracyM)} m`}
          </DetailRow>
          {marker.altitudeM != null ? <DetailRow label="Altitude">{Math.round(marker.altitudeM)} m</DetailRow> : null}
          {marker.headingDeg != null ? <DetailRow label="Heading">{Math.round(marker.headingDeg)}°</DetailRow> : null}
          <DetailRow label="Updated">{marker.ageS < 2 ? 'just now' : `${Math.round(marker.ageS)} s ago`}</DetailRow>
          {marker.source === 'pilot' ? (
            <p className="text-xs text-foreground-muted">
              This drone sends no GPS of its own, so it is shown around its pilot. It is somewhere inside the circle.
            </p>
          ) : null}
        </div>
      </Frame>
    )
  }

  if (marker.kind === 'INCIDENT') {
    const detectionTypeLabel = marker.damageClassification
      ? `${DETECTION_CATEGORY_LABEL[marker.detectionCategory]} — ${DAMAGE_CLASSIFICATION_LABEL[marker.damageClassification]}`
      : DETECTION_CATEGORY_LABEL[marker.detectionCategory]

    return (
      <Frame onBack={onBack} title="Incident">
        <div className="flex flex-col gap-3">
          <p className="text-base font-semibold text-foreground">{detectionTypeLabel}</p>
          <div className="flex items-center gap-2 border-b border-border pb-3">
            <PriorityBadge priority={marker.priority} />
            <Badge tone={marker.status === 'CLOSED' ? 'neutral' : 'info'}>{INCIDENT_STATUS_LABEL[marker.status]}</Badge>
          </div>
          {onChangePriority && marker.status !== 'CLOSED' ? (
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor={`priority-${marker.incidentId}`}
                className="text-sm text-foreground-secondary"
              >
                Priority
              </label>
              <select
                id={`priority-${marker.incidentId}`}
                value={marker.priority}
                onChange={(event) => onChangePriority(marker.incidentId, event.target.value as IncidentPriority)}
                className="rounded-md border border-border-strong bg-surface-secondary px-2 py-1 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {INCIDENT_PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <DetailRow label="Verified">{formatDateTime(marker.verifiedAt)}</DetailRow>
          <DetectionRows marker={marker} onEditLocation={onEditLocation} />
          {showIncidentLink ? (
            <Link
              to={commandStaffIncidentDetailPath(marker.incidentId)}
              className="mt-1 flex items-center justify-center gap-1.5 rounded-md border border-accent bg-accent px-3 py-2 text-sm font-medium text-foreground-inverse hover:bg-accent-hover"
            >
              Open incident
              <ArrowRight className="size-3.5" />
            </Link>
          ) : null}
        </div>
      </Frame>
    )
  }

  if (marker.kind === 'DETECTION') {
    const detectionTypeLabel = marker.damageClassification
      ? `${DETECTION_CATEGORY_LABEL[marker.category]} — ${DAMAGE_CLASSIFICATION_LABEL[marker.damageClassification]}`
      : DETECTION_CATEGORY_LABEL[marker.category]

    return (
      <Frame onBack={onBack} title="AI Detection">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">{detectionTypeLabel}</span>
            <DetectionStatusBadge status={marker.validationStatus} />
          </div>
          <DetectionRows marker={marker} onEditLocation={onEditLocation} />
          {marker.validationStatus === 'PENDING' ? (
            <Link
              to={ROUTES.commandStaffDetections}
              state={{ selectDetectionId: marker.detectionId }}
              className="flex items-center justify-center gap-1.5 rounded-md border border-accent bg-accent px-3 py-2 text-sm font-medium text-foreground-inverse hover:bg-accent-hover"
            >
              Review detection
              <ArrowRight className="size-3.5" />
            </Link>
          ) : null}
        </div>
      </Frame>
    )
  }

  return (
    <Frame onBack={onBack} title="Field Responder">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-foreground">{marker.name}</span>
          <Badge tone={marker.accountStatus === 'ACTIVE' ? 'success' : 'neutral'}>
            {marker.accountStatus === 'ACTIVE' ? 'Active' : 'Inactive'}
          </Badge>
        </div>
        <DetailRow label="Location">
          {marker.location.lat.toFixed(4)}, {marker.location.lng.toFixed(4)}
        </DetailRow>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-foreground-secondary">Status</span>
          {marker.missionStatus ? (
            <Badge tone={RESPONDER_STATUS_TONE[marker.missionStatus]}>{RESPONDER_STATUS_LABEL[marker.missionStatus]}</Badge>
          ) : (
            <Badge tone="neutral">Available</Badge>
          )}
        </div>
        {marker.missionIncidentPriority ? (
          <DetailRow label="Incident Priority">
            <PriorityBadge priority={marker.missionIncidentPriority} />
          </DetailRow>
        ) : null}
      </div>
    </Frame>
  )
}
