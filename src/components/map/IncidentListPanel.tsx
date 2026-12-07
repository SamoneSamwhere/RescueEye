import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Button, Panel, EmptyState, PriorityBadge } from '../ui'
import { cn } from '../../lib/cn'
import { formatDateTime } from '../../lib/formatDateTime'
import { DETECTION_CATEGORY_LABEL, DAMAGE_CLASSIFICATION_LABEL, INCIDENT_STATUS_LABEL } from '../../lib/labels'
import type { IncidentMapMarker } from './types'
import type { IncidentPriority } from '../../types/incident'

const PRIORITY_RANK: Record<IncidentPriority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }

/** The most urgent ones; the rest are behind a button so the page stays short. */
const FIRST = 9

interface IncidentListPanelProps {
  incidents: IncidentMapMarker[]
  selectedId: string | null
  onSelect: (marker: IncidentMapMarker) => void
  /** Total before filtering, so an empty list can say whether filters are the reason. */
  totalIncidents: number
}

/**
 * The incidents on the map as cards under it, most urgent first. Dots are hard to find
 * and compare on a map; a list lets you read the situation top to bottom and
 * jump to any incident (the map moves to it).
 */
export function IncidentListPanel({ incidents, selectedId, onSelect, totalIncidents }: IncidentListPanelProps) {
  const [showAll, setShowAll] = useState(false)
  const sorted = [...incidents].sort(
    (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.verifiedAt.localeCompare(a.verifiedAt),
  )

  const shown = showAll ? sorted : sorted.slice(0, FIRST)

  return (
    <Panel title={`Incidents (${incidents.length}${incidents.length !== totalIncidents ? ` of ${totalIncidents}` : ''})`}>
      {sorted.length === 0 ? (
        <EmptyState
          icon={ShieldAlert}
          title={totalIncidents === 0 ? 'No confirmed incidents yet' : 'No incidents match these filters'}
        />
      ) : (
        <div className="flex flex-col gap-3 py-1">
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
            {shown.map((incident) => {
              const type = incident.damageClassification
                ? `${DETECTION_CATEGORY_LABEL[incident.detectionCategory]} — ${DAMAGE_CLASSIFICATION_LABEL[incident.damageClassification]}`
                : DETECTION_CATEGORY_LABEL[incident.detectionCategory]
              const selected = incident.id === selectedId
              return (
                <li key={incident.id}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onSelect(incident)}
                    className={cn(
                      'flex h-full w-full cursor-pointer flex-col gap-2 rounded-md border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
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
          {sorted.length > FIRST ? (
            <Button variant="ghost" className="self-center" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer' : `Show all ${sorted.length}`}
            </Button>
          ) : null}
        </div>
      )}
    </Panel>
  )
}
