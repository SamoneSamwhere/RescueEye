import { PageHeader } from '../../components/layout'
import { Panel } from '../../components/ui'
import { BarList, ColumnChart, DonutBreakdown } from '../../components/dashboard'
import { Reveal } from '../../components/landing/Reveal'
import { useAuth } from '../../features/auth'
import { useAgencyAdminData } from '../../features/agency-admin'
import { lastMonths } from '../../lib/monthBuckets'
import { ACTIVE_MISSION_STATUSES } from '../../lib/missionStatus'

const STAFF_SERIES = [
  { label: 'Field Responders', color: 'var(--color-info)' },
  { label: 'Command Staff', color: 'var(--color-neutral)' },
]

/**
 * The Agency Admin manages accounts and monitors mission outcomes. Drone
 * analytics (and a bare personnel total) were removed on purpose.
 */
export function AgencyAdminDashboardPage() {
  const { session } = useAuth()
  const { agencyUsers, incidentHistory } = useAgencyAdminData()

  if (!session) return null

  const activeCount = agencyUsers.filter((u) => u.accountStatus === 'ACTIVE').length
  const inactiveCount = agencyUsers.length - activeCount
  const commandStaffCount = agencyUsers.filter((u) => u.role === 'COMMAND_STAFF').length
  const responderCount = agencyUsers.filter((u) => u.role === 'FIELD_RESPONDER').length

  // Hiring over the last year, split by role — shows whether the field team
  // is growing alongside the people who command it.
  const staffByMonth = lastMonths(12).map((month) => {
    const added = agencyUsers.filter((u) => u.createdAt.slice(0, 7) === month.key)
    return {
      label: month.label,
      values: [
        added.filter((u) => u.role === 'FIELD_RESPONDER').length,
        added.filter((u) => u.role === 'COMMAND_STAFF').length,
      ],
    }
  })

  const missionOutcomes = [
    { label: 'Completed', value: incidentHistory.filter((m) => m.status === 'COMPLETED').length },
    { label: 'In progress', value: incidentHistory.filter((m) => ACTIVE_MISSION_STATUSES.has(m.status)).length },
    { label: 'Declined', value: incidentHistory.filter((m) => m.status === 'DECLINED').length },
  ]

  return (
    <>
      <PageHeader title="Dashboard" description={`Administration for ${session.agencyName ?? 'your organization'}`} />

      <div className="flex flex-col gap-4 px-4 py-4">
        <Reveal>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel title="Accounts by Status">
              <DonutBreakdown
                centerLabel="Accounts"
                size={120}
                segments={[
                  { label: 'Active', value: activeCount, tone: 'success' },
                  { label: 'Inactive', value: inactiveCount, tone: 'neutral' },
                ]}
              />
            </Panel>
            <Panel title="Personnel by Role">
              <DonutBreakdown
                centerLabel="Personnel"
                size={120}
                segments={[
                  { label: 'Field Responders', value: responderCount, tone: 'info' },
                  { label: 'Command Staff', value: commandStaffCount, tone: 'neutral' },
                ]}
              />
            </Panel>
          </div>
        </Reveal>

        <Reveal delayMs={100}>
          <div className="grid grid-cols-1 gap-4">
            <Panel title="Personnel Added by Month">
              <ColumnChart data={staffByMonth} series={STAFF_SERIES} unit="added" />
            </Panel>
          </div>
        </Reveal>

        <Reveal delayMs={200}>
          <div className="grid grid-cols-1 gap-4">
            <Panel title="Responder Mission Outcomes">
              <BarList items={incidentHistory.length ? missionOutcomes : []} unit="missions" emptyLabel="No missions yet" />
            </Panel>
          </div>
        </Reveal>
      </div>
    </>
  )
}
