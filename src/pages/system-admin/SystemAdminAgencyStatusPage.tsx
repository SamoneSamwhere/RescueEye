import { PageHeader } from '../../components/layout'
import { Reveal } from '../../components/landing/Reveal'
import { Panel } from '../../components/ui'
import { AgencyStatusTable } from '../../components/system-admin'
import { useSystemAdminData } from '../../features/system-admin'

export function SystemAdminAgencyStatusPage() {
  const { agencies, setAgencyAccountStatus, loadPayments, recordPayment } = useSystemAdminData()

  const approvedAgencies = agencies
    .filter((a) => a.registrationStatus === 'APPROVED')
    .sort((a, b) => a.name.localeCompare(b.name))

  return (
    <>
      <PageHeader
        title="Manage Agency"
        description="Activate or deactivate approved agencies and record their subscription payments. Deactivating never deletes the agency record."
      />

      <div className="flex flex-col gap-4 px-4 py-4">
        <Reveal>
          <Panel title={`Approved Agencies (${approvedAgencies.length})`}>
            <AgencyStatusTable
              agencies={approvedAgencies}
              onSetStatus={setAgencyAccountStatus}
              loadPayments={loadPayments}
              recordPayment={recordPayment}
            />
          </Panel>
        </Reveal>
      </div>
    </>
  )
}
