import { useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { ChevronLeft, Navigation, CheckCircle2, Flag, Info } from 'lucide-react'
import { MobileShell } from '../../components/layout'
import { Card, Button, Modal, PriorityBadge, EmptyState } from '../../components/ui'
import { GeoRouteMap } from '../../components/map'
import { MissionDetailsModal } from '../../components/missions'
import { useAuth } from '../../features/auth'
import { FIELD_RESPONDER_NAV_ITEMS, useFieldResponderData } from '../../features/field-responder'
import { mockUsers } from '../../data/mockUsers'
import { distanceKm } from '../../lib/geo'
import { ARRIVE_RADIUS_M } from '../../lib/navigation'
import { formatDistance } from '../../lib/routing'
import { notificationsFor } from '../../lib/notifications'
import { incidentName } from '../../lib/labels'
import { useNotificationStore } from '../../state/NotificationStore'
import { useIncidentStore } from '../../state/IncidentStore'
import { useDetectionStore } from '../../state/DetectionStore'
import { useMissionStore } from '../../state/MissionStore'
import { responseTeamFor } from '../../lib/responseTeams'
import { FIELD_RESPONDER_ACTIVE_STATUSES } from '../../lib/missionStatus'
import { fieldResponderMissionNavigatePath, ROUTES } from '../../routes/paths'
import { incidentDetection } from '../../types/detection'

export function FieldResponderMissionDetailPage() {
  const { missionId } = useParams<{ missionId: string }>()
  const navigate = useNavigate()
  const { session } = useAuth()
  const { missions, acceptMission, declineMission, startNavigation, arriveOnSite, arrivalCheck, completeMission, location } =
    useFieldResponderData()
  const { notifications: allNotifications } = useNotificationStore()
  const { incidents } = useIncidentStore()
  const { detections } = useDetectionStore()
  const { missions: allMissions } = useMissionStore()
  const [confirmingComplete, setConfirmingComplete] = useState(false)
  const [showingDetails, setShowingDetails] = useState(false)

  const currentUser = session ? mockUsers.find((u) => u.id === session.id) : undefined
  const mission = missions.find((m) => m.id === missionId)
  const incident = mission ? incidents.find((i) => i.id === mission.incidentId) : undefined
  const detection = incident ? incidentDetection(detections, incident.detectionId) : undefined

  const notifications = session ? notificationsFor(allNotifications, session.id) : []
  // Everyone else Command Staff alerted for this incident who did not decline.
  const teammates = mission
    ? (responseTeamFor(allMissions, mission.incidentId)?.members.filter((m) => m.id !== mission.id) ?? [])
    : []

  const othersWorking = teammates.some((m) => FIELD_RESPONDER_ACTIVE_STATUSES.has(m.status))

  if (!session) return null

  const backLink = (
    <Link
      to={ROUTES.fieldResponder}
      className="flex items-center gap-1 text-sm font-medium text-foreground-secondary hover:text-foreground"
    >
      <ChevronLeft className="size-4" />
      Home
    </Link>
  )

  if (!mission || !incident || !detection || mission.status === 'DECLINED' || mission.status === 'CANCELLED') {
    return (
      <MobileShell navItems={FIELD_RESPONDER_NAV_ITEMS} notifications={notifications}>
        <div className="flex flex-col gap-4 px-4 py-4">
          {backLink}
          <Card className="px-4 py-3">
            <EmptyState
              icon={Flag}
              title="Incident not available"
              description={
                mission?.status === 'CANCELLED'
                  ? 'The rescue was completed, so you are no longer needed. Return to Home to see your current status.'
                  : 'This incident is no longer assigned to you. Return to Home to see your current status.'
              }
            />
          </Card>
        </div>
      </MobileShell>
    )
  }

  // This device's live fix; the profile location only until the first fix arrives.
  const myLocation = location.position ?? currentUser?.currentLocation
  const arrival = arrivalCheck(mission.id)
  const travelling = mission.status === 'PENDING' || mission.status === 'ACCEPTED' || mission.status === 'EN_ROUTE'

  function handleStartNavigation() {
    if (!mission) return
    startNavigation(mission.id)
    navigate(fieldResponderMissionNavigatePath(mission.id))
  }

  return (
    <MobileShell navItems={FIELD_RESPONDER_NAV_ITEMS} notifications={notifications}>
      {/* Fills the screen between the top bar and the tab bar (see MobileShell), so there is nothing to scroll:
          the map, and the one thing to do next under it. */}
      <div className="flex h-[calc(100dvh-9rem-env(safe-area-inset-bottom))] min-h-[26rem] flex-col gap-3 px-4 pb-3 pt-3">
        <div className="flex items-center gap-2">
          <Link
            to={ROUTES.fieldResponder}
            aria-label="Back to Home"
            className="-ml-2 flex size-11 shrink-0 items-center justify-center rounded-md text-foreground-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <ChevronLeft className="size-6" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-bold leading-tight text-foreground">
              {incidentName(incident.id, detection.category, detection.damageClassification)}
            </h1>
            {travelling && myLocation ? (
              <p className="text-sm text-foreground-secondary">
                {formatDistance(distanceKm(myLocation, detection.location) * 1000)} away
              </p>
            ) : null}
          </div>
          <PriorityBadge priority={incident.priority} />
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col">
          <GeoRouteMap origin={myLocation} destination={detection.location} className="isolate min-h-0 flex-1" />
          <button
            type="button"
            onClick={() => setShowingDetails(true)}
            className="absolute right-3 top-3 flex h-11 items-center gap-2 rounded-md border border-border-strong bg-surface px-4 text-sm font-semibold text-foreground shadow-modal transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <Info className="size-5" />
            View Details
          </button>
        </div>
        {showingDetails ? (
          <MissionDetailsModal
            mission={mission}
            incident={incident}
            detection={detection}
            teamSize={teammates.length + 1}
            onClose={() => setShowingDetails(false)}
          />
        ) : null}

        {mission.status === 'PENDING' ? (
          <div className="grid grid-cols-2 gap-3">
            <Button
              variant="outline"
              size="xl"
              onClick={() => {
                declineMission(mission.id)
                navigate(ROUTES.fieldResponder)
              }}
            >
              Decline
            </Button>
            <Button size="xl" onClick={() => acceptMission(mission.id)}>
              Accept
            </Button>
          </div>
        ) : null}

        {mission.status === 'ACCEPTED' ? (
          <Button size="xl" onClick={handleStartNavigation}>
            <Navigation className="size-6" />
            Start Navigation
          </Button>
        ) : null}

        {mission.status === 'EN_ROUTE' ? (
          arrival.canArrive ? (
            <Button size="xl" onClick={() => arriveOnSite(mission.id)}>
              <Flag className="size-6" />
              Arrive On-Site
            </Button>
          ) : (
            <>
              <Button size="xl" onClick={() => navigate(fieldResponderMissionNavigatePath(mission.id))}>
                <Navigation className="size-6" />
                Open Navigation
              </Button>
              <p className="text-center text-sm text-foreground-secondary">
                {location.status === 'denied'
                  ? 'Allow location access so you can report your arrival.'
                  : arrival.distanceM === null
                    ? 'Waiting for your GPS position.'
                    : `You can report your arrival within ${ARRIVE_RADIUS_M} m.`}
              </p>
            </>
          )
        ) : null}

        {mission.status === 'ON_SITE' ? (
          <>
            <Button size="xl" className="!h-20 !text-xl" onClick={() => setConfirmingComplete(true)}>
              <CheckCircle2 className="size-7" />
              Report Rescue Complete
            </Button>
            {/* It cannot be undone, and the last one to report closes the incident. */}
            <Modal
              open={confirmingComplete}
              onClose={() => setConfirmingComplete(false)}
              title="Is the rescue complete?"
              footer={
                <div className="grid w-full grid-cols-2 gap-3">
                  <Button variant="outline" size="xl" className="!px-2" onClick={() => setConfirmingComplete(false)}>
                    Not Yet
                  </Button>
                  <Button
                    size="xl"
                    className="!px-2"
                    onClick={() => {
                      completeMission(mission.id)
                      navigate(ROUTES.fieldResponder)
                    }}
                  >
                    Yes, Complete
                  </Button>
                </div>
              }
            >
              <p className="text-base">
                {othersWorking
                  ? 'Your mission will end. The incident stays open until your teammates finish too.'
                  : 'Your mission will end and the incident will close.'}{' '}
                You can’t undo this.
              </p>
            </Modal>
          </>
        ) : null}

        {mission.status === 'COMPLETED' ? (
          <p className="flex h-16 items-center justify-center gap-2 text-lg font-bold text-foreground">
            <CheckCircle2 className="size-6 text-success" />
            Rescue complete
          </p>
        ) : null}
      </div>
    </MobileShell>
  )
}
