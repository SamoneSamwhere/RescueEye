import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { PageHeader } from '../../components/layout'
import { Reveal } from '../../components/landing/Reveal'
import { Button, EmptyState, Modal, buttonClasses } from '../../components/ui'
import { ActivityLogFeed, LogDetails } from '../../components/command-staff'
import { useCommandStaffData } from '../../features/command-staff'
import { useActivityLog } from '../../hooks/useActivityLog'
import { usePeopleNames } from '../../hooks/usePeopleNames'
import { commandStaffIncidentDetailPath } from '../../routes/paths'
import type { ActivityEvent } from '../../lib/incidentEvents'

export function CommandStaffLogsPage() {
  const { detections, incidents, missions, mediaAssets } = useCommandStaffData()
  const events = useActivityLog(detections, incidents, missions, mediaAssets)
  const nameOf = usePeopleNames()
  const [selected, setSelected] = useState<ActivityEvent | null>(null)

  // Everything the window shows comes from the clicked entry's detection.
  const detection = selected ? detections.find((d) => d.id === selected.detectionId) : undefined
  const incident = (detection && incidents.find((i) => i.detectionId === detection.id)) ?? null
  const mediaAsset = detection && mediaAssets.find((m) => m.id === detection.mediaAssetId)
  const close = () => setSelected(null)

  return (
    <>
      <PageHeader title="Logs" description="What happened, newest first." />

      <Reveal className="px-4 py-4">
        <ActivityLogFeed events={events} onSelect={setSelected} />
      </Reveal>

      <Modal
        open={selected !== null}
        onClose={close}
        title={selected?.label ?? ''}
        className="max-w-5xl"
        footer={
          <>
            <Button variant="outline" onClick={close}>
              Close
            </Button>
            {incident ? (
              <Link to={commandStaffIncidentDetailPath(incident.id)} className={buttonClasses('primary')}>
                Open incident
                <ArrowRight className="size-4" />
              </Link>
            ) : null}
          </>
        }
      >
        {detection ? (
          <LogDetails
            detection={detection}
            incident={incident}
            reviewerName={nameOf(detection.reviewedByUserId)}
            isLiveFeed={mediaAsset?.sourceType === 'LIVE_FEED'}
          />
        ) : (
          <EmptyState title="This detection is no longer available" />
        )}
      </Modal>
    </>
  )
}
