import { useState } from 'react'
import { Building2 } from 'lucide-react'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, Badge, Button, ConfirmModal, EmptyState, Pagination } from '../ui'
import { useToast } from '../../features/toast'
import { usePagination } from '../../hooks/usePagination'
import { formatDateTime } from '../../lib/formatDateTime'
import type { Agency, AgencyAccountStatus } from '../../types/agency'
import type { PaymentInput, SubscriptionPayment, SubscriptionState } from '../../types/subscription'
import { AgencySubscriptionModal } from './AgencySubscriptionModal'
import { SubscriptionBadge } from './SubscriptionBadge'

interface AgencyStatusTableProps {
  agencies: Agency[]
  onSetStatus: (agencyId: string, status: AgencyAccountStatus) => Promise<boolean>
  loadPayments: (agencyId: string) => Promise<SubscriptionPayment[]>
  recordPayment: (agencyId: string, input: PaymentInput) => Promise<SubscriptionState>
}

export function AgencyStatusTable({ agencies, onSetStatus, loadPayments, recordPayment }: AgencyStatusTableProps) {
  const { pageItems, pagination } = usePagination(agencies)
  const toast = useToast()
  const [changing, setChanging] = useState<Agency | null>(null)
  // By id, so the window shows the refreshed subscription after a payment.
  const [subscriptionFor, setSubscriptionFor] = useState<string | null>(null)
  const subscriptionAgency = agencies.find((a) => a.id === subscriptionFor) ?? null
  const deactivating = changing?.accountStatus === 'ACTIVE'

  async function changeStatus(agency: Agency) {
    const ok = await onSetStatus(agency.id, deactivating ? 'INACTIVE' : 'ACTIVE')
    if (ok) toast.success(`${agency.name} is now ${deactivating ? 'inactive' : 'active'}.`)
    return ok
  }

  if (agencies.length === 0) {
    return <EmptyState icon={Building2} title="No approved agencies yet" />
  }

  return (
    <>
      <Table footer={<Pagination {...pagination} />}>
        <TableHeader>
          <TableRow>
            <TableHead>Agency</TableHead>
            <TableHead>Contact Email</TableHead>
            <TableHead>Approved</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Subscription</TableHead>
            <TableHead>Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pageItems.map((agency) => (
            <TableRow key={agency.id}>
              <TableCell className="font-medium text-foreground">{agency.name}</TableCell>
              <TableCell>{agency.contactEmail}</TableCell>
              <TableCell>{agency.reviewedAt ? formatDateTime(agency.reviewedAt) : '—'}</TableCell>
              <TableCell>
                <Badge tone={agency.accountStatus === 'ACTIVE' ? 'success' : 'neutral'}>
                  {agency.accountStatus === 'ACTIVE' ? 'Active' : 'Inactive'}
                </Badge>
              </TableCell>
              <TableCell>
                <SubscriptionBadge subscription={agency.subscription} />
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setSubscriptionFor(agency.id)}>
                    Subscription
                  </Button>
                  {agency.accountStatus === 'ACTIVE' ? (
                    <Button size="sm" variant="danger" onClick={() => setChanging(agency)}>
                      Deactivate
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => setChanging(agency)}>
                      Activate
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {changing ? (
        <ConfirmModal
          title={deactivating ? 'Deactivate agency?' : 'Activate agency?'}
          confirmLabel={deactivating ? 'Deactivate' : 'Activate'}
          danger={deactivating}
          onConfirm={() => changeStatus(changing)}
          onClose={() => setChanging(null)}
        >
          <p>
            <strong>{changing.name}</strong> will be marked {deactivating ? 'inactive' : 'active'}.
            {deactivating
              ? ' Everyone in it is signed out and cannot sign in until it is activated again. Nothing is deleted.'
              : null}
          </p>
        </ConfirmModal>
      ) : null}
      {subscriptionAgency ? (
        <AgencySubscriptionModal
          agency={subscriptionAgency}
          onClose={() => setSubscriptionFor(null)}
          loadPayments={loadPayments}
          recordPayment={recordPayment}
        />
      ) : null}
    </>
  )
}
