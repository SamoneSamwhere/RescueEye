import { Link } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, PriorityBadge, Badge, EmptyState, Pagination } from '../ui'
import { usePagination } from '../../hooks/usePagination'
import { formatDateTime } from '../../lib/formatDateTime'
import { INCIDENT_STATUS_LABEL, incidentName } from '../../lib/labels'
import { commandStaffIncidentDetailPath } from '../../routes/paths'
import type { EnrichedIncident } from './types'

interface IncidentListTableProps {
  incidents: EnrichedIncident[]
}

export function IncidentListTable({ incidents }: IncidentListTableProps) {
  const { pageItems, pagination } = usePagination(incidents)

  if (incidents.length === 0) {
    return <EmptyState icon={ShieldCheck} title="No open incidents found" />
  }

  return (
    <Table footer={<Pagination {...pagination} />}>
      <TableHeader>
        <TableRow>
          <TableHead>Incident</TableHead>
          <TableHead>Priority</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Location</TableHead>
          <TableHead>Verified</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {pageItems.map((incident) => (
          <TableRow key={incident.id}>
            <TableCell className="font-medium">
              {incidentName(incident.id, incident.detectionCategory, incident.damageClassification)}
            </TableCell>
            <TableCell>
              <PriorityBadge priority={incident.priority} />
            </TableCell>
            <TableCell>
              <Badge tone="neutral">{INCIDENT_STATUS_LABEL[incident.status] ?? incident.status}</Badge>
            </TableCell>
            <TableCell className="text-foreground-secondary">
              {incident.location.lat.toFixed(4)}, {incident.location.lng.toFixed(4)}
            </TableCell>
            <TableCell className="text-foreground-secondary">{formatDateTime(incident.verifiedAt)}</TableCell>
            <TableCell>
              <Link to={commandStaffIncidentDetailPath(incident.id)} className="text-sm font-medium text-accent hover:underline">
                View
              </Link>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
