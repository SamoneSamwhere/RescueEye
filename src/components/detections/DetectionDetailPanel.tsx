import { useEffect, useRef } from 'react'
import { Sparkles, ShieldCheck, MapPin, Clock, Video, Gauge, CheckCircle2, XCircle, Flag, Send, Users } from 'lucide-react'
import { Panel, Button, DetectionStatusBadge, PriorityBadge, EmptyState, DetailField } from '../ui'
import { formatDateTime } from '../../lib/formatDateTime'
import { DETECTION_CATEGORY_LABEL, DAMAGE_CLASSIFICATION_LABEL, SCENE_DAMAGE_LABEL, SCENE_SEVERITY_LABEL } from '../../lib/labels'
import { suggestPriority } from '../../lib/priority'
import { formatPoint, geolocationStatusOf, locationAccuracyText } from '../../lib/detectionLocation'
import { GeolocationBadge } from './GeolocationBadge'
import { DetectionMediaPreview } from './DetectionMediaPreview'
import { useCasualtyAssessment, TEAM_SIZE_LABEL } from '../../features/assessment/useCasualtyAssessment'
import type { CasualtyAssessment } from '../../features/assessment/useCasualtyAssessment'
import type { IncidentPriority } from '../../types/incident'
import type { EnrichedDetection } from './types'

interface LinkedIncident {
  id: string
  priority: IncidentPriority
}

interface DetectionDetailPanelProps {
  detection: EnrichedDetection | null
  reviewerName?: string
  linkedIncident?: LinkedIncident | null
  /** Names of the incident's response team, once anyone has been alerted. */
  teamMemberNames?: string[]
  /** Who accepted, and who has yet to answer. */
  teamNote?: string
  /** Scroll to and focus the responder action after navigation from an incident. */
  focusAlertResponders?: boolean
  /** Opens the map to pinpoint or correct its location; omit when it can no longer change. */
  onOpenPinpoint?: () => void
  /** Opens the Verify & Dispatch window, or Verify Damage (pending detections). */
  onOpenVerify: () => void
  /** Opens the Reject window (pending detections). */
  onOpenReject: () => void
  /** Opens the responder picker for an already-verified casualty; omit for damage, or when the incident is closed. */
  onOpenDispatch?: () => void
}

/**
 * The evidence for one detection. Decisions — verify, priority, which
 * responders to alert, reject — happen in a window opened from here (see
 * VerifyDispatchModal), so this panel stays a compact read of the evidence.
 */
export function DetectionDetailPanel({
  detection,
  reviewerName,
  linkedIncident,
  teamMemberNames = [],
  teamNote = 'No responders alerted yet',
  focusAlertResponders = false,
  onOpenPinpoint,
  onOpenVerify,
  onOpenReject,
  onOpenDispatch,
}: DetectionDetailPanelProps) {
  const alertRespondersRef = useRef<HTMLButtonElement>(null)
  const focusedDetectionId = useRef<string | null>(null)
  const assessment = useCasualtyAssessment(detection)

  useEffect(() => {
    if (!focusAlertResponders || !detection || !onOpenDispatch || focusedDetectionId.current === detection.id) return
    const button = alertRespondersRef.current
    if (!button) return
    focusedDetectionId.current = detection.id
    button.scrollIntoView({ behavior: 'smooth', block: 'center' })
    button.focus({ preventScroll: true })
  }, [focusAlertResponders, detection?.id, onOpenDispatch])

  if (!detection) {
    return (
      <Panel title="Detection Detail">
        <EmptyState icon={Sparkles} title="Select a detection" description="Choose a detection from the queue to review it." />
      </Panel>
    )
  }

  const isPending = detection.validationStatus === 'PENDING'
  const suggestedPriority = assessment.data?.priority ?? suggestPriority(detection)

  return (
    <Panel title="Detection Detail" className="xl:h-full xl:min-h-0">
      <div className="flex flex-col gap-3 xl:h-full xl:overflow-y-auto">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-foreground">
            {DETECTION_CATEGORY_LABEL[detection.category]}
            {detection.category === 'DAMAGE' && detection.sceneDamage
              ? ` — ${SCENE_DAMAGE_LABEL[detection.sceneDamage.label]}`
              : detection.damageClassification
                ? ` — ${DAMAGE_CLASSIFICATION_LABEL[detection.damageClassification]} Damage`
                : ''}
          </span>
          <DetectionStatusBadge status={detection.validationStatus} awaitingResponder={detection.awaitingResponder} />
        </div>

        <DetectionMediaPreview
          category={detection.category}
          confidence={detection.confidence}
          boundingBox={detection.boundingBox}
          snapshotUrl={detection.snapshotUrl}
          isLiveFeed={detection.sourceLabel.startsWith('Live Feed')}
        />

        {/* AI output — visually distinct from the human review section below */}
        <div className="rounded-md border border-accent-border bg-accent-subtle px-4 py-2.5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-accent">
            <Sparkles className="size-3.5" />
            AI-Generated Output
          </div>
          <div className="grid grid-cols-2 gap-3">
            <DetailField icon={Gauge} label="Confidence" value={`${Math.round(detection.confidence * 100)}%`} />
            <DetailField icon={Clock} label="Timestamp" value={formatDateTime(detection.detectedAt)} />
            <DetailField icon={Video} label="Source" value={detection.sourceLabel} />
            <div className="flex items-start gap-2">
              <Flag className="mt-0.5 size-4 shrink-0 text-foreground-muted" />
              <div>
                <p className="text-xs uppercase tracking-wide text-foreground-muted">
                  {isPending ? 'Suggested Priority' : 'Priority'}
                </p>
                <PriorityBadge priority={isPending ? suggestedPriority : (linkedIncident?.priority ?? suggestedPriority)} className="mt-0.5" />
              </div>
            </div>
          </div>
          {detection.category === 'CASUALTY' ? (
            <AssessmentLine assessment={assessment.data} loading={assessment.isLoading} />
          ) : detection.sceneDamage ? (
            <p className="mt-2 border-t border-accent-border pt-2 text-sm text-foreground">
              <span className="text-xs uppercase tracking-wide text-foreground-muted">AI Damage Classification: </span>
              {SCENE_DAMAGE_LABEL[detection.aiDamageLabel ?? detection.sceneDamage.label]} ·{' '}
              {SCENE_SEVERITY_LABEL[detection.sceneDamage.severity]} ·{' '}
              {Math.round(detection.sceneDamage.confidence * 100)}%
              {detection.aiDamageLabel && detection.aiDamageLabel !== detection.sceneDamage.label ? (
                <span className="text-foreground-secondary">
                  {' '}
                  — corrected at review to {SCENE_DAMAGE_LABEL[detection.sceneDamage.label]}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>

        <section
          aria-label="Location"
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border border-border bg-surface px-4 py-2.5"
        >
          <div className="min-w-0 flex-1 basis-56">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium tabular-nums text-foreground">
              {detection.location ? formatPoint(detection.location) : 'No location yet'}
              <GeolocationBadge status={geolocationStatusOf(detection)} />
            </p>
            <p className="mt-0.5 text-xs text-foreground-secondary">{locationNote(detection)}</p>
          </div>
          {onOpenPinpoint ? (
            <Button variant={detection.location ? 'outline' : 'primary'} onClick={onOpenPinpoint}>
              <MapPin className="size-4" />
              {detection.location ? 'Edit Location' : 'Pinpoint Location'}
            </Button>
          ) : null}
        </section>

        {/* Human review — styled apart from the AI output above */}
        <div
          className={
            isPending
              ? 'rounded-md border border-border bg-surface px-4 py-3'
              : 'rounded-md border border-border bg-surface px-4 py-2.5'
          }
        >
          <div
            className={
              isPending
                ? 'mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-foreground-secondary'
                : 'mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-foreground-secondary'
            }
          >
            <ShieldCheck className="size-3.5" />
            Human Review
          </div>

          {isPending ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p className="min-w-0 flex-1 basis-56 text-sm leading-snug text-foreground">
                <span className="font-semibold">Awaiting review.</span>{' '}
                {detection.category === 'DAMAGE'
                  ? 'Verifying creates an incident.'
                  : 'Verify to alert responders.'}
              </p>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  onClick={onOpenVerify}
                  className="!border-success !bg-success font-semibold shadow-sm hover:!bg-success-fg"
                >
                  <CheckCircle2 className="size-4" />
                  {detection.category === 'DAMAGE' ? 'Verify Damage' : 'Verify & Dispatch'}
                </Button>
                <Button variant="danger" onClick={onOpenReject} className="font-semibold shadow-sm">
                  <XCircle className="size-4" />
                  Reject
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-foreground-secondary">
                <p>
                  Reviewed by {reviewerName ?? 'Unknown'} on {detection.reviewedAt ? formatDateTime(detection.reviewedAt) : '—'}
                </p>
              </div>
              {detection.reviewerNotes ? (
                <p className="rounded-md bg-surface-secondary px-2 py-2 text-sm text-foreground">{detection.reviewerNotes}</p>
              ) : null}

              {detection.validationStatus === 'VERIFIED' &&
              linkedIncident &&
              (detection.category === 'CASUALTY' || teamMemberNames.length > 0) ? (
                <div className="flex flex-col items-start gap-2">
                  <p className="flex items-center gap-1.5 text-sm text-foreground-secondary">
                    <Users className="size-4 shrink-0 text-foreground-muted" />
                    {teamNote}
                  </p>
                  {onOpenDispatch ? (
                    <Button ref={alertRespondersRef} size="lg" className="w-full" onClick={onOpenDispatch}>
                      <Send className="size-4" />
                      {teamMemberNames.length > 0 ? 'Add Responders' : 'Alert Responders'}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {detection.validationStatus === 'REJECTED' ? (
                <div className="mt-1 flex items-center gap-2 rounded-md border border-neutral-border bg-neutral-bg px-3 py-2 text-sm text-neutral-fg">
                  <XCircle className="size-4 shrink-0" />
                  No operational incident created
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </Panel>
  )
}

/** Who placed it and when, how sure an automatic position is, or why there is none. */
function locationNote(detection: EnrichedDetection): string {
  if (!detection.location) {
    return detection.validationStatus === 'REJECTED' ? 'It was rejected before it was placed.' : 'Place it on the map to verify it.'
  }
  if (geolocationStatusOf(detection) === 'MANUALLY_ASSIGNED') {
    const when = detection.locationAssignedAt ? `, ${formatDateTime(detection.locationAssignedAt)}` : ''
    return `Assigned by ${detection.locationAssignedByName ?? 'Command Staff'}${when}`
  }
  return locationAccuracyText(detection) || 'Located automatically'
}

/** Suggested team size and priority, and which engine produced them. */
function AssessmentLine({ assessment, loading }: { assessment?: CasualtyAssessment; loading: boolean }) {
  if (loading) return <p className="mt-2 text-xs text-foreground-muted">Estimating team size…</p>
  if (!assessment) return null
  const byJev = assessment.source === 'jev'
  const pct = (v: number | null) => (v == null ? '' : ` ${Math.round(v * 100)}%`)
  return (
    <div className="mt-2 flex items-start gap-2 border-t border-accent-border pt-2">
      <Users className="mt-0.5 size-4 shrink-0 text-foreground-muted" />
      <div className="min-w-0">
        <p className="text-xs uppercase tracking-wide text-foreground-muted">Suggested Team</p>
        <p className="text-sm font-medium text-foreground">
          {TEAM_SIZE_LABEL[assessment.responders]}
          <span className="font-normal text-foreground-secondary"> · {assessment.why.join(', ')}</span>
        </p>
        <p className="text-xs text-foreground-muted">
          {byJev
            ? `Jev by TypeSafe AI · team${pct(assessment.respondersConfidence)} · priority${pct(assessment.priorityConfidence)} sure`
            : (assessment.note ?? 'Rules-based estimate (offline)')}
        </p>
      </div>
    </div>
  )
}
