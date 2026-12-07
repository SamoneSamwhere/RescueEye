import { useState } from 'react'
import { Building2 } from 'lucide-react'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, Badge, Button, ConfirmModal, EmptyState, Pagination } from '../ui'
import { useToast } from '../../features/toast'
import { usePagination } from '../../hooks/usePagination'
import { formatDateTime } from '../../lib/formatDateTime'
import type { Agency, AgencyAccountStatus } from '../../types/agency'

interface AgencyStatusTableProps {
  agencies: Agency[]
  onSetStatus: (agencyId: string, status: AgencyAccountStatus) => Promise<boolean>
}

export function AgencyStatusTable({ agencies, onSetStatus }: AgencyStatusTableProps) {
  const { pageItems, pagination } = usePagination(agencies)
  const toast = useToast()
  const [changing, setChanging] = useState<Agency | null>(null)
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
                {agency.accountStatus === 'ACTIVE' ? (
                  <Button size="sm" variant="danger" onClick={() => setChanging(agency)}>
                    Deactivate
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => setChanging(agency)}>
                    Activate
                  </Button>
                )}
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
            {deactivating ? ' Nothing is deleted, and you can activate it again anytime.' : null}
          </p>
        </ConfirmModal>
      ) : null}
    </>
  )
}
