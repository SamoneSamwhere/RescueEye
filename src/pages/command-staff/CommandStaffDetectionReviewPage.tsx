import { useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { PageHeader } from '../../components/layout'
import { Reveal } from '../../components/landing/Reveal'
import {
  DetectionQueueList,
  DetectionDetailPanel,
  PinpointLocationModal,
  VerifyDispatchModal,
  RejectDetectionModal,
} from '../../components/detections'
import type { EnrichedDetection, VerifyDispatchSubmit } from '../../components/detections'
import type { LocationFilter } from '../../components/detections/DetectionQueueList'
import { useAuth } from '../../features/auth'
import { useCommandStaffData } from '../../features/command-staff'
import { useToast } from '../../features/toast'
import { useResponderCandidates } from '../../hooks/useResponderCandidates'
import { mockDrones } from '../../data/mockDrones'
import { mockUsers } from '../../data/mockUsers'
import { sourceLabelFor } from '../../lib/sourceLabel'
import { responseTeamFor } from '../../lib/responseTeams'
import type { ResponseTeam } from '../../lib/responseTeams'
import { isAwaitingResponder } from '../../lib/incidentStatus'
import { suggestPriority } from '../../lib/priority'
import { useCasualtyAssessment, TEAM_SIZE_LABEL } from '../../features/assessment/useCasualtyAssessment'
import { membersOfOtherTeams, nearestTeam, useAddBackup, useTeams } from '../../features/teams/useTeams'
import type { DetectionValidationStatus } from '../../types/detection'
import { hasLocation } from '../../types/detection'
import { commandStaffIncidentDetailPath } from '../../routes/paths'

type StatusFilter = DetectionValidationStatus | 'ALL'

/**
 * Only detections the model is reasonably sure about reach the review queue.
 *
 * The casualty detector fires on small ground clutter at low confidence, so a
 * queue with no floor buries the real casualties among grass tufts and a
 * reviewer stops reading it. 0.60 is the floor; the upper bound is stated
 * explicitly because confidence is a probability and can never exceed it.
 */
const MIN_REVIEW_CONFIDENCE = 0.6
const MAX_REVIEW_CONFIDENCE = 1.0

function isReviewable(confidence: number): boolean {
  return confidence >= MIN_REVIEW_CONFIDENCE && confidence <= MAX_REVIEW_CONFIDENCE
}

/** Who accepted, and who has yet to answer. */
function teamNoteFor(team: ResponseTeam | null, nameOf: (userId: string) => string): string {
  if (!team) return 'No responders alerted yet'
  const names = (pending: boolean) =>
    team.members.filter((m) => (m.status === 'PENDING') === pending).map((m) => nameOf(m.responderUserId)).join(', ')
  const accepted = names(false)
  const waiting = names(true)
  if (!accepted && !waiting) return 'Everyone alerted declined. Alert someone else.'
  return [accepted && `Accepted: ${accepted}`, waiting && `Waiting for an answer: ${waiting}`].filter(Boolean).join(' · ')
}

export function CommandStaffDetectionReviewPage() {
  const { session } = useAuth()
  const { detections, incidents, missions, mediaAssets, verifyDetection, rejectDetection, dispatchResponders } =
    useCommandStaffData()

  // Arriving from Live Monitoring's "Verify casualty": open on that detection.
  // It is VERIFIED by then, so the PENDING default would hide it from the queue.
  const location = useLocation()
  const arrival = location.state as {
    selectDetectionId?: string
    pinpoint?: boolean
    focusAlertResponders?: boolean
  } | null
  const arrivedWith = arrival?.selectDetectionId

  const [statusFilter, setStatusFilter] = useState<StatusFilter>(arrivedWith ? 'ALL' : 'PENDING')
  const [locationFilter, setLocationFilter] = useState<LocationFilter>('ALL')
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (arrivedWith) return arrivedWith
    const pending = [...detections]
      .filter(
        (d) =>
          isReviewable(d.confidence) &&
          (d.validationStatus === 'PENDING' || isAwaitingResponder(d, incidents.find((i) => i.detectionId === d.id))),
      )
      .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt))
    return pending[0]?.id ?? null
  })

  const enrichedDetections: EnrichedDetection[] = useMemo(
    () =>
      [...detections]
        .filter((detection) => isReviewable(detection.confidence))
        .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt))
        .map((detection) => ({
          ...detection,
          awaitingResponder: isAwaitingResponder(detection, incidents.find((i) => i.detectionId === detection.id)),
          sourceLabel: detection.feedLabel
            ? `Live Feed — ${detection.feedLabel}`
            : sourceLabelFor(detection.mediaAssetId, mediaAssets, mockDrones),
        })),
    [detections, incidents, mediaAssets],
  )

  // A verified casualty stays under Pending until a responder accepts it.
  const filteredDetections = useMemo(
    () =>
      statusFilter === 'ALL'
        ? enrichedDetections
        : enrichedDetections.filter((d) => (d.awaitingResponder ? 'PENDING' : d.validationStatus) === statusFilter),
    [enrichedDetections, statusFilter],
  )

  const selectedDetection = enrichedDetections.find((d) => d.id === selectedId) ?? null
  // Suggested priority and team size (Jev, or rules offline). Shared with the
  // detail panel through the query cache: one request per casualty.
  const assessment = useCasualtyAssessment(selectedDetection)

  const reviewerName = selectedDetection?.reviewedByUserId
    ? mockUsers.find((u) => u.id === selectedDetection.reviewedByUserId)?.name
    : undefined

  const linkedIncident = selectedDetection
    ? (incidents.find((i) => i.detectionId === selectedDetection.id) ?? null)
    : null

  // Dispatch — this is the only place Command Staff alerts responders for an
  // incident (see CommandStaffIncidentDetailPage, which links back here for
  // that reason instead of duplicating the picker). The responders alerted
  // form the incident's response team; alerting more later adds to it.
  // Both decisions happen in a window over the page, so the evidence stays put.
  const responderCandidates = useResponderCandidates(selectedDetection, session?.agencyId, incidents, missions)
  // 'pinpoint-verify': an incident needs a place, so verifying an unlocated one asks for it first.
  const [dialog, setDialog] = useState<'pinpoint' | 'pinpoint-verify' | 'verify' | 'dispatch' | 'reject' | null>(() =>
    arrival?.pinpoint && detections.some((d) => d.id === arrivedWith && !hasLocation(d)) ? 'pinpoint-verify' : null,
  )
  const toast = useToast()
  const navigate = useNavigate()
  // The nearest team with someone available: verifying sends the casualty to it.
  // Teams form on their own from where responders are, so there is nothing to set up.
  const allTeams = useTeams().data
  const myTeam = useMemo(
    () => nearestTeam(allTeams, responderCandidates, session?.id),
    [allTeams, responderCandidates, session?.id],
  )
  const addBackup = useAddBackup()
  const suggestedCount = assessment.data ? (assessment.data.responders === '4+' ? 4 : Number(assessment.data.responders)) : undefined

  const team = linkedIncident ? responseTeamFor(missions, linkedIncident.id) : null
  // Database responders are not in mockUsers; the candidate list carries their names.
  const nameOf = (userId: string) =>
    mockUsers.find((u) => u.id === userId)?.name ?? responderCandidates.find((c) => c.id === userId)?.name ?? 'Unknown'
  const teamMemberNames = team ? team.members.map((m) => nameOf(m.responderUserId)) : []

  /** Alerts responders for an incident and describes what happened, for the toast. */
  function alert(incidentId: string, responderIds: string[], detectionId?: string, backupIds: string[] = []): string | null {
    if (responderIds.length === 0) return null
    const dispatched = dispatchResponders(
      incidentId,
      responderIds,
      detectionId,
      myTeam ? { id: myTeam.id, name: myTeam.name } : undefined,
    )
    // Backup alerted for this casualty joins the team for the rest of the operation.
    const joined = backupIds.filter((id) => dispatched.some((m) => m.responderUserId === id))
    if (myTeam && joined.length) {
      addBackup.mutate({ teamId: myTeam.id, members: joined.map((id) => ({ id, name: nameOf(id) })) })
    }
    if (dispatched.length === 0) return null
    const names = dispatched.map((m) => nameOf(m.responderUserId)).join(', ')
    return linkedIncident && linkedIncident.status !== 'OPEN'
      ? `Alerted ${names}.`
      : `Alerted ${names}. It stays in review until someone accepts.`
  }

  async function handleVerifySubmit({ priority, notes, responderIds, backupIds, damageLabel }: VerifyDispatchSubmit) {
    if (!selectedDetection) return
    const detectionId = selectedDetection.id
    let incidentId: string | null
    try {
      incidentId = await verifyDetection(detectionId, priority, notes, damageLabel)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'The incident could not be saved. The detection is still pending.',
        'Verification failed',
      )
      return
    }
    if (!incidentId) return
    toast.success(`Confirmed Incident ${incidentId} created.`, 'Detection verified')
    setDialog(null)
    // Damage is only verified and prioritised; responders are sent to casualties.
    if (selectedDetection.category === 'DAMAGE') return
    const alerted = alert(incidentId, responderIds, detectionId, backupIds)
    if (alerted) {
      toast.success(alerted, myTeam ? `Team ${myTeam.name} alerted` : 'Responders alerted')
      // From here on the question is who answered, which the incident page shows.
      navigate(commandStaffIncidentDetailPath(incidentId))
    } else toast.info('No responders alerted yet — use Alert Responders when you are ready.')
  }

  function handleDispatchSubmit({ responderIds, backupIds }: VerifyDispatchSubmit) {
    if (!linkedIncident) return
    const alerted = alert(linkedIncident.id, responderIds, undefined, backupIds)
    setDialog(null)
    if (!alerted) return
    toast.success(alerted, 'Responders alerted')
    navigate(commandStaffIncidentDetailPath(linkedIncident.id))
  }

  function handleReject(notes: string) {
    if (!selectedDetection) return
    rejectDetection(selectedDetection.id, notes)
    toast.info('No operational incident was created.', 'Detection rejected')
    setDialog(null)
  }

  return (
    // At xl the page is pinned to the viewport (shell top bar is h-14) so the review
    // controls and the whole queue page are visible without scrolling; below xl it flows normally.
    <div className="flex flex-col xl:h-[calc(100vh-3.5rem)] xl:overflow-hidden">
      <PageHeader
        title="Detection Review"
        description={`Review AI-generated detections at ${Math.round(MIN_REVIEW_CONFIDENCE * 100)}-${Math.round(
          MAX_REVIEW_CONFIDENCE * 100,
        )}% confidence. Verify to confirm an incident, or reject to discard it.
        A casualty stays here until a responder accepts.`}
      />

      <div className="flex min-h-0 flex-col gap-4 px-4 py-4 xl:flex-1">
        <Reveal className="grid grid-cols-1 gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_minmax(24rem,28rem)] xl:grid-rows-[minmax(0,1fr)]">
          <DetectionDetailPanel
            key={selectedDetection?.id ?? 'none'}
            detection={selectedDetection}
            reviewerName={reviewerName}
            linkedIncident={linkedIncident}
            teamMemberNames={teamMemberNames}
            teamNote={teamNoteFor(team, nameOf)}
            focusAlertResponders={arrival?.focusAlertResponders}
            onOpenPinpoint={
              selectedDetection && selectedDetection.validationStatus !== 'REJECTED' && linkedIncident?.status !== 'CLOSED'
                ? () => setDialog('pinpoint')
                : undefined
            }
            onOpenVerify={() => setDialog(selectedDetection && hasLocation(selectedDetection) ? 'verify' : 'pinpoint-verify')}
            onOpenReject={() => setDialog('reject')}
            onOpenDispatch={
              selectedDetection?.category === 'CASUALTY' && linkedIncident && linkedIncident.status !== 'CLOSED'
                ? () => setDialog('dispatch')
                : undefined
            }
          />
          <DetectionQueueList
            detections={filteredDetections}
            selectedId={selectedId}
            statusFilter={statusFilter}
            onSelect={setSelectedId}
            onStatusFilterChange={setStatusFilter}
            locationFilter={locationFilter}
            onLocationFilterChange={setLocationFilter}
          />
        </Reveal>
      </div>

      {/* Mounted only while open, so each opening starts with a clean form. */}
      {selectedDetection && (dialog === 'verify' || dialog === 'dispatch') ? (
        <VerifyDispatchModal
          open
          onClose={() => setDialog(null)}
          mode={dialog}
          suggestedPriority={assessment.data?.priority ?? suggestPriority(selectedDetection)}
          suggestedTeam={assessment.data ? TEAM_SIZE_LABEL[assessment.data.responders] : undefined}
          suggestedCount={suggestedCount}
          myTeam={myTeam ? { id: myTeam.id, name: myTeam.name, memberIds: myTeam.members.map((m) => m.id) } : null}
          otherTeamMemberIds={membersOfOtherTeams(allTeams, myTeam?.id)}
          candidates={responderCandidates}
          hasTeam={teamMemberNames.length > 0}
          aiDamageLabel={
            selectedDetection.category === 'DAMAGE' ? (selectedDetection.sceneDamage?.label ?? 'structural_damage') : undefined
          }
          onSubmit={dialog === 'verify' ? handleVerifySubmit : handleDispatchSubmit}
        />
      ) : null}

      {selectedDetection && (dialog === 'pinpoint' || dialog === 'pinpoint-verify') ? (
        <PinpointLocationModal
          detection={selectedDetection}
          onClose={() => setDialog(null)}
          onSaved={() => setDialog(dialog === 'pinpoint-verify' ? 'verify' : null)}
        />
      ) : null}

      {selectedDetection && dialog === 'reject' ? (
        <RejectDetectionModal open onClose={() => setDialog(null)} onReject={handleReject} />
      ) : null}
    </div>
  )
}
