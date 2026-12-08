import { PageHeader } from '../../components/layout'
import { Reveal } from '../../components/landing/Reveal'
import { MissionHistoryFeed } from '../../components/agency-admin'
import { useAgencyAdminData } from '../../features/agency-admin'

export function AgencyAdminIncidentHistoryPage() {
  const { incidentHistory } = useAgencyAdminData()

  return (
    <>
      <PageHeader title="Incident History" description="Where your responders were sent, newest first." />
      <Reveal className="px-4 py-4">
        <MissionHistoryFeed missions={incidentHistory} />
      </Reveal>
    </>
  )
}
