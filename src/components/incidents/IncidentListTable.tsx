import { useNavigate } from 'react-router-dom'
import { ArrowRight, MapPin, ShieldCheck } from 'lucide-react'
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
  const navigate = useNavigate()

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
        </TableRow>
      </TableHeader>
      <TableBody>
        {pageItems.map((incident) => {
          const label = incidentName(incident.id, incident.detectionCategory, incident.damageClassification)
          const path = commandStaffIncidentDetailPath(incident.id)
          return (
            <TableRow
              key={incident.id}
              tabIndex={0}
              aria-label={`Open ${label}`}
              className="group cursor-pointer hover:bg-accent/5 focus-visible:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
              onClick={() => navigate(path)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  navigate(path)
                }
              }}
            >
              <TableCell>
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-md bg-accent/10 text-accent transition-colors group-hover:bg-accent/15">
                    <MapPin className="size-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-foreground">{label}</span>
                    <span className="mt-0.5 block truncate text-xs font-normal text-foreground-muted">
                      {incident.sourceLabel}
                    </span>
                  </span>
                  <ArrowRight
                    className="ml-auto size-4 shrink-0 text-accent opacity-0 transition-[opacity,transform] duration-150 group-hover:translate-x-0.5 group-hover:opacity-100 group-focus-visible:opacity-100"
                    aria-hidden="true"
                  />
                </div>
              </TableCell>
              <TableCell>
                <PriorityBadge priority={incident.priority} />
              </TableCell>
              <TableCell>
                <Badge tone="neutral">{INCIDENT_STATUS_LABEL[incident.status] ?? incident.status}</Badge>
              </TableCell>
              <TableCell className="font-mono text-xs tabular-nums text-foreground-secondary">
                {incident.location.lat.toFixed(4)}, {incident.location.lng.toFixed(4)}
              </TableCell>
              <TableCell className="text-foreground-secondary">{formatDateTime(incident.verifiedAt)}</TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
