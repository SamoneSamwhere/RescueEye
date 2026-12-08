import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Archive, Send, Tag, Gauge, Clock, Flame, Users, Download } from 'lucide-react'
import { apiUrl } from '../../lib/apiClient'
import { withToken } from '../../lib/sessionToken'
import { PageHeader } from '../../components/layout'
import { Reveal } from '../../components/landing/Reveal'
import { Panel, Button, PriorityBadge, Badge, DetectionStatusBadge, MissionStatusBadge, EmptyState, DetailField } from '../../components/ui'
import { DetectionMediaPreview } from '../../components/detections'
import { IncidentTimeline } from '../../components/incidents'
import { GeoMapCanvas, MapLegend } from '../../components/map'
import type { IncidentMapMarker, MapMarker, ResponderMapMarker } from '../../components/map'
import { useCommandStaffData } from '../../features/command-staff'
import { useIncidentTimeline } from '../../hooks/useIncidentTimeline'
import { mockDrones } from '../../data/mockDrones'
import { mockUsers } from '../../data/mockUsers'
import { sourceLabelFor } from '../../lib/sourceLabel'
import { cn } from '../../lib/cn'
import { formatDateTime } from '../../lib/formatDateTime'
import {
  DAMAGE_CLASSIFICATION_LABEL,
  DETECTION_CATEGORY_LABEL,
  INCIDENT_STATUS_LABEL,
  SCENE_DAMAGE_LABEL,
  SCENE_SEVERITY_LABEL,
  incidentName,
} from '../../lib/labels'
import type { Detection } from '../../types/detection'

/**
 * The damage classifier's verdict on the scene, e.g. "Fire damage · Critical (97%)".
 * Mock/older damage detections carry only the coarse DamageClassification, so
 * that is shown when there is no scene label rather than claiming nothing.
 */
function sceneDamageText(detection: Detection): string {
  const scene = detection.sceneDamage
  if (scene) {
    const pct = `${Math.round(scene.confidence * 100)}%`
    return scene.label === 'no_damage'
      ? `${SCENE_DAMAGE_LABEL[scene.label]} (${pct})`
      : `${SCENE_DAMAGE_LABEL[scene.label]} · ${SCENE_SEVERITY_LABEL[scene.severity]} (${pct})`
  }
  if (detection.damageClassification) return DAMAGE_CLASSIFICATION_LABEL[detection.damageClassification]
  return 'Not recorded'
}
import { RESPONSE_TEAM_STATUS_LABEL, responseTeamFor } from '../../lib/responseTeams'
import { ROUTES } from '../../routes/paths'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../features/auth'
import { useAlerts, ALERT_TYPE_LABEL, ALERT_STATUS_LABEL, ALERT_STATUS_TONE } from '../../features/alerts'
import type { AlertRecord, AlertType } from '../../features/alerts'
import { getAgencyResponders } from '../../db/incidents'
import { ACTIVE_MISSION_STATUSES } from '../../lib/missionStatus'
import { isDbId } from '../../lib/incidentClassification'
import { incidentDetection } from '../../types/detection'
import { useLiveUpdates } from '../../state/LiveUpdatesStore'

const CHANNEL_ORDER: AlertType[] = ['SMS', 'PUSH', 'DASHBOARD']

/** Each channel's most recent alert to one responder - what Command Staff need to know: did it reach them? */
function latestPerChannel(alerts: AlertRecord[], recipientId: string): AlertRecord[] {
  return CHANNEL_ORDER.flatMap((channel) => {
    const latest = alerts.find((a) => String(a.recipientId) === recipientId && a.alertType === channel)
    return latest ? [latest] : []
  })
}

function positionAge(updatedAt: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - updatedAt) / 1000))
  if (seconds < 10) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  return `${Math.floor(minutes / 60)}h ago`
}

/**
 * The right-hand panel of a row. Side by side, it is exactly as tall as the
 * panel on its left, and a long list scrolls inside it, so every row ends on
 * one line. Stacked, it is as tall as its content.
 */
function SidePanel({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0 xl:relative">
      <Panel title={title} actions={actions} className="xl:absolute xl:inset-0">
        <div className="flex flex-col xl:h-full xl:overflow-y-auto">{children}</div>
      </Panel>
    </div>
  )
}

export function CommandStaffIncidentDetailPage() {
  const { incidentId } = useParams<{ incidentId: string }>()
  const { incidents, detections, missions, mediaAssets, closeIncident } = useCommandStaffData()

  const incident = incidents.find((i) => i.id === incidentId) ?? null
  const detection = incident ? (incidentDetection(detections, incident.detectionId) ?? null) : null
  const team = incident ? responseTeamFor(missions, incident.id) : null

  const sourceLabel = detection ? sourceLabelFor(detection.mediaAssetId, mediaAssets, mockDrones) : ''
  const timelineEvents = useIncidentTimeline(incident, detection, missions, sourceLabel)

  // Delivery status of every alert sent for this incident, kept live over the WebSocket.
  const { session } = useAuth()
  const { positions, connected } = useLiveUpdates()
  const [selectedMapMarkerId, setSelectedMapMarkerId] = useState<string | null>(null)
  const { data: alerts = [] } = useAlerts(incident && isDbId(incident.id) ? { incidentId: Number(incident.id) } : null)
  const { data: dbResponders = [] } = useQuery({
    queryKey: ['agencyResponders', session?.agencyId],
    queryFn: () => getAgencyResponders(Number(session?.agencyId)),
    enabled: isDbId(session?.agencyId),
    staleTime: 60_000,
  })
  const responderName = (userId: string) => {
    const row = dbResponders.find((r) => String(r.id) === userId)
    return (
      mockUsers.find((u) => u.id === userId)?.name ??
      (row ? [row.firstName, row.lastName].filter(Boolean).join(' ') || row.name : null) ??
      'Unknown responder'
    )
  }

  const trackingMarkers = useMemo<MapMarker[]>(() => {
    if (!incident || !detection) return []
    const incidentMarker: IncidentMapMarker = {
      kind: 'INCIDENT',
      id: `incident-marker-${incident.id}`,
      location: detection.location,
      incidentId: incident.id,
      priority: incident.priority,
      status: incident.status,
      detectionId: detection.id,
      detectionCategory: detection.category,
      damageClassification: detection.damageClassification,
      verifiedAt: incident.verifiedAt,
    }
    const responderMarkers: ResponderMapMarker[] = (team?.members ?? [])
      .filter((member) => ACTIVE_MISSION_STATUSES.has(member.status))
      .flatMap((member) => {
        const position = positions[member.responderUserId]
        if (!position) return []
        return [
          {
            kind: 'RESPONDER',
            id: `responder-marker-${member.responderUserId}`,
            location: { lat: position.lat, lng: position.lng },
            responderId: member.responderUserId,
            name: position.name || responderName(member.responderUserId),
            accountStatus: 'ACTIVE',
            missionId: member.id,
            missionStatus: member.status,
            missionIncidentPriority: incident.priority,
          },
        ]
      })
    return [incidentMarker, ...responderMarkers]
  }, [incident, detection, team, positions, dbResponders])

  if (!incident || !detection) {
    return (
      <>
        <PageHeader title="Incident Not Found" />
        <div className="px-4 py-4">
          <EmptyState title="This incident could not be found" description="It may not exist in your agency." />
        </div>
      </>
    )
  }

  // The responders alerted for this incident form its response team. It can
  // be closed once the team is done: someone finished, and nobody is still out.
  // Damage gets no team (older ones may have one), so it only waits for anyone still out.
  const isDamage = detection.category === 'DAMAGE'
  const canClose = team?.status !== 'ACTIVE'

  const showTeam = !isDamage || !!team

  function handleCloseIncident() {
    if (!incident) return
    closeIncident(incident.id)
  }

  return (
    <>
      <PageHeader
        title={incidentName(incident.id, detection.category, detection.damageClassification)}
        description={`Verified ${formatDateTime(incident.verifiedAt)}`}
        actions={
          <div className="flex items-center gap-4">
            {/^d+$/.test(incident.id) ? (
              // The after-action timeline (api/routers/reports.py): every dispatch,
              // alert delivery and responder step, with times and names.
              <a
                href={withToken(apiUrl(`/reports/incidents/${incident.id}.csv`))}
                download={`incident-${incident.id}-report.csv`}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground-secondary hover:text-foreground"
              >
                <Download className="size-4" />
                Download report (CSV)
              </a>
            ) : null}
            <Link
              to={ROUTES.commandStaffIncidents}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground-secondary hover:text-foreground"
            >
              <ArrowLeft className="size-4" />
              Back to Incidents
            </Link>
          </div>
        }
      />

      <div className="flex flex-col gap-4 px-4 py-4">
        <Reveal className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <PriorityBadge priority={incident.priority} />
            <Badge tone="neutral">{INCIDENT_STATUS_LABEL[incident.status] ?? incident.status}</Badge>
            <DetectionStatusBadge status={detection.validationStatus} />
          </div>
          {incident.status === 'CLOSED' ? null : isDamage ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={!canClose}
              title={canClose ? undefined : 'Available once the response team has finished — no member still on a mission'}
              onClick={handleCloseIncident}
            >
              <Archive className="size-3.5" />
              Close Incident
            </Button>
          ) : (
            <p className="text-xs text-foreground-secondary">Closes once every responder who accepted completes the rescue.</p>
          )}
        </Reveal>

        <Reveal
          delayMs={100}
          className={cn('grid grid-cols-1 gap-4', showTeam && 'xl:grid-cols-2')}
        >
          <Panel title={showTeam ? 'Live Responder Map' : 'Incident Location'}>
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-foreground-secondary">
                  {showTeam
                    ? `${trackingMarkers.filter((marker) => marker.kind === 'RESPONDER').length} of ${
                        team?.members.filter((member) => ACTIVE_MISSION_STATUSES.has(member.status)).length ?? 0
                      } active responders sharing location`
                    : 'Incident location'}
                </p>
                <Badge tone={connected ? 'success' : 'warning'}>
                  {connected ? 'Live updates connected' : 'Live updates offline'}
                </Badge>
              </div>
              <GeoMapCanvas
                markers={trackingMarkers}
                selectedId={selectedMapMarkerId}
                onSelect={(marker) => setSelectedMapMarkerId(marker.id)}
                className="h-[22rem]"
              />
              <MapLegend showDetections={false} showDrones={false} />
              <p className="text-xs text-foreground-muted">
                {connected
                  ? 'Responder markers update as their devices share GPS. The incident marker shows the destination.'
                  : 'Showing the latest positions received. Responder locations may be out of date while offline.'}
              </p>
            </div>
          </Panel>

          {showTeam ? (
            <SidePanel title="Response Team">
              {team ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-foreground-muted">
                      Formed {formatDateTime(team.formedAt)} · {team.members.length}{' '}
                      {team.members.length === 1 ? 'member' : 'members'}
                    </p>
                    <Badge tone={team.status === 'ACTIVE' ? 'info' : team.status === 'COMPLETED' ? 'success' : 'warning'}>
                      {RESPONSE_TEAM_STATUS_LABEL[team.status]}
                    </Badge>
                  </div>
                  {team.members.length > 0 ? (
                    <ul className="flex flex-col divide-y divide-border">
                      {team.members.map((member) => {
                        const position = positions[member.responderUserId]
                        return (
                          <li key={member.id} className="flex flex-col gap-1.5 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                                <Users className="size-4 text-foreground-muted" />
                                {responderName(member.responderUserId)}
                              </p>
                              <MissionStatusBadge status={member.status} />
                            </div>
                            <p className="pl-5.5 text-xs text-foreground-muted">
                              {position ? `GPS updated ${positionAge(position.updatedAt)}` : 'No live GPS location received'}
                            </p>
                            {latestPerChannel(alerts, member.responderUserId).length > 0 ? (
                              <div className="flex flex-wrap items-center gap-1.5 pl-5.5" aria-label="Alert delivery">
                                {latestPerChannel(alerts, member.responderUserId).map((alert) => (
                                  <Badge key={alert.id} tone={ALERT_STATUS_TONE[alert.status]} className="text-[11px]">
                                    {ALERT_TYPE_LABEL[alert.alertType]}: {ALERT_STATUS_LABEL[alert.status]}
                                  </Badge>
                                ))}
                              </div>
                            ) : null}
                          </li>
                        )
                      })}
                    </ul>
                  ) : null}
                  {team.declined.length > 0 ? (
                    <p className="text-xs text-foreground-muted">
                      Declined:{' '}
                      {team.declined
                        .map((m) => responderName(m.responderUserId))
                        .join(', ')}
                    </p>
                  ) : null}
                  {team.status === 'NEEDS_RESPONDERS' && !isDamage ? (
                    <p className="text-xs text-foreground-muted">
                      Everyone alerted declined — alert more responders from Detection Review.
                    </p>
                  ) : null}
                  {incident.status !== 'CLOSED' && !isDamage ? (
                    <Link
                      to={ROUTES.commandStaffDetections}
                      state={{ selectDetectionId: incident.detectionId, focusAlertResponders: true }}
                      className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-accent hover:underline"
                    >
                      <Send className="size-3.5" />
                      Add responders from Detection Review
                    </Link>
                  ) : null}
                </div>
              ) : (
                <EmptyState
                  icon={Send}
                  title="No response team yet"
                  description="Alert the nearest available Field Responders from Detection Review — they become this incident's response team."
                  action={
                    <Link
                      to={ROUTES.commandStaffDetections}
                      state={{ selectDetectionId: incident.detectionId, focusAlertResponders: true }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-accent-border bg-accent-subtle px-3 py-2 text-sm font-medium text-accent transition-colors hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    >
                      <Send className="size-3.5" />
                      Alert Responders
                    </Link>
                  }
                />
              )}
            </SidePanel>
          ) : null}
        </Reveal>

        <Reveal delayMs={200} className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Panel title="Detection Evidence">
            <div className="flex flex-col gap-4">
              <div className="flex h-72 flex-col">
                <DetectionMediaPreview
                  key={detection.id}
                  category={detection.category}
                  confidence={detection.confidence}
                  boundingBox={detection.boundingBox}
                  snapshotUrl={detection.snapshotUrl}
                  isLiveFeed={sourceLabel.startsWith('Live Feed')}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <DetailField icon={Tag} label="Detection Type" value={DETECTION_CATEGORY_LABEL[detection.category]} />
                <DetailField icon={Gauge} label="Confidence Score" value={`${Math.round(detection.confidence * 100)}%`} />
                <DetailField icon={Clock} label="Detected" value={formatDateTime(detection.detectedAt)} />
                <DetailField icon={CheckCircle2} label="Verification Status" value={detection.validationStatus} />
                <DetailField icon={Flame} label="Scene / Damage" value={sceneDamageText(detection)} />
              </div>
              {detection.reviewerNotes ? (
                <p className="rounded-md bg-surface-secondary px-3 py-2 text-sm text-foreground">{detection.reviewerNotes}</p>
              ) : null}
            </div>
          </Panel>

          <SidePanel
            title="Incident Timeline"
            actions={
              <Link to={ROUTES.commandStaffLogs} className="text-xs font-medium normal-case tracking-normal text-accent hover:underline">
                Full activity in Logs
              </Link>
            }
          >
            <IncidentTimeline events={timelineEvents} />
          </SidePanel>
        </Reveal>
      </div>
    </>
  )
}
