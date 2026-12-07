import { useEffect, useRef } from 'react'
import { ShieldAlert } from 'lucide-react'
import { EmptyState, PriorityBadge } from '../ui'
import { cn } from '../../lib/cn'
import { formatDateTime } from '../../lib/formatDateTime'
import { DETECTION_CATEGORY_LABEL, DAMAGE_CLASSIFICATION_LABEL, INCIDENT_STATUS_LABEL } from '../../lib/labels'
import type { IncidentMapMarker } from './types'
import type { IncidentPriority } from '../../types/incident'

const PRIORITY_RANK: Record<IncidentPriority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }

interface IncidentListPanelProps {
  incidents: IncidentMapMarker[]
  selectedId: string | null
  onSelect: (marker: IncidentMapMarker) => void
  /** Total before filtering, so an empty list can say whether filters are the reason. */
  totalIncidents: number
}

/**
 * The incidents on the map as a list beside it, most urgent first. Dots are hard to find
 * and compare on a map; a list lets you read the situation top to bottom and
 * jump to any incident (the map moves to it).
 */
export function IncidentListPanel({ incidents, selectedId, onSelect, totalIncidents }: IncidentListPanelProps) {
  // Picking a dot on the map brings its row into view.
  const selectedRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  const sorted = [...incidents].sort(
    (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.verifiedAt.localeCompare(a.verifiedAt),
  )

  if (sorted.length === 0) {
    return (
      <div className="p-4">
        <EmptyState
          icon={ShieldAlert}
          title={totalIncidents === 0 ? 'No confirmed incidents yet' : 'No incidents match these filters'}
        />
      </div>
    )
  }

  return (
    <ul className="flex flex-col gap-2 p-3">
      {sorted.map((incident) => {
        const type = incident.damageClassification
          ? `${DETECTION_CATEGORY_LABEL[incident.detectionCategory]} — ${DAMAGE_CLASSIFICATION_LABEL[incident.damageClassification]}`
          : DETECTION_CATEGORY_LABEL[incident.detectionCategory]
        const selected = incident.id === selectedId
        return (
          <li key={incident.id}>
            <button
              ref={selected ? selectedRef : undefined}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(incident)}
              className={cn(
                'flex w-full cursor-pointer flex-col gap-1.5 rounded-md border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                selected ? 'border-accent bg-accent-subtle' : 'border-border bg-surface-secondary hover:border-border-strong',
              )}
            >
              <span className="flex w-full items-start justify-between gap-2">
                <span className="text-sm font-medium text-foreground">{type}</span>
                <PriorityBadge priority={incident.priority} />
              </span>
              <span className="text-xs text-foreground-secondary">
                {INCIDENT_STATUS_LABEL[incident.status] ?? incident.status} · {formatDateTime(incident.verifiedAt)}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
