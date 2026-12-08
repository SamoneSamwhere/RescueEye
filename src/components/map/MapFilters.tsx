import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { DETECTION_CATEGORY_LABEL, INCIDENT_PRIORITY_LABEL, INCIDENT_STATUS_LABEL } from '../../lib/labels'
import { MARKER_COLOR } from './markerStyle'
import { markerHtml } from './markerIcon'
import {
  FILTERABLE_CATEGORIES,
  FILTERABLE_PRIORITIES,
  FILTERABLE_STATUSES,
  toggleFilterValue,
} from './markerFilters'
import type { MarkerFilters } from './markerFilters'
import type { MapMarker } from './types'

const LAYERS: { kind: MapMarker['kind']; label: string }[] = [
  { kind: 'INCIDENT', label: 'Incidents' },
  { kind: 'DETECTION', label: 'Detections' },
  { kind: 'RESPONDER', label: 'Responders' },
  { kind: 'DRONE', label: 'Drones' },
]

interface MapFiltersProps {
  /** Kinds the map is narrowed to. Empty means no narrowing — everything is shown. */
  kinds: MapMarker['kind'][]
  onKindsChange: (next: MapMarker['kind'][]) => void
  /** How many markers of each kind exist (before any filtering), shown beside each layer name. */
  counts: Record<MapMarker['kind'], number>
  filters: MarkerFilters
  onFiltersChange: (next: MarkerFilters) => void
}

function Chip({
  label,
  active,
  onClick,
  markerColor,
  count,
}: {
  label: string
  active: boolean
  onClick: () => void
  markerColor?: string
  count?: number
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
        active
          ? 'border-accent bg-accent text-foreground-inverse'
          : 'border-border bg-surface text-foreground-secondary hover:border-border-strong hover:text-foreground',
      )}
    >
      {markerColor ? <span className="size-2.5 rounded-full" style={{ background: markerColor }} /> : null}
      {label}
      {count !== undefined ? <span className="tabular-nums opacity-70">{count}</span> : null}
    </button>
  )
}

function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2">
      <span className="text-xs font-semibold text-foreground-secondary">{label}</span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

const MARKER_KEY = [
  { label: 'Casualty', look: { category: 'CASUALTY', status: 'MANUALLY_ASSIGNED' } },
  { label: 'Damage', look: { category: 'DAMAGE', status: 'MANUALLY_ASSIGNED' } },
  { label: 'Dashed edge: located automatically', look: { category: 'CASUALTY', status: 'AUTO_LOCATED' } },
] as const

/** What the map and the incident list show. Nothing picked in a group means everything in it. */
export function MapFilters({ kinds, onKindsChange, counts, filters, onFiltersChange }: MapFiltersProps) {
  return (
    <div className="flex flex-col gap-5 p-4">
      <FilterRow label="Map layers">
        {LAYERS.map(({ kind, label }) => (
          <Chip
            key={kind}
            label={label}
            active={kinds.includes(kind)}
            onClick={() => onKindsChange(toggleFilterValue(kinds, kind))}
            markerColor={MARKER_COLOR[kind]}
            count={counts[kind]}
          />
        ))}
      </FilterRow>
      <FilterRow label="Type">
        {FILTERABLE_CATEGORIES.map((category) => (
          <Chip
            key={category}
            label={DETECTION_CATEGORY_LABEL[category]}
            active={filters.categories.includes(category)}
            onClick={() => onFiltersChange({ ...filters, categories: toggleFilterValue(filters.categories, category) })}
          />
        ))}
      </FilterRow>
      <FilterRow label="Priority">
        {FILTERABLE_PRIORITIES.map((priority) => (
          <Chip
            key={priority}
            label={INCIDENT_PRIORITY_LABEL[priority]}
            active={filters.priorities.includes(priority)}
            onClick={() => onFiltersChange({ ...filters, priorities: toggleFilterValue(filters.priorities, priority) })}
          />
        ))}
      </FilterRow>
      <FilterRow label="Status">
        {FILTERABLE_STATUSES.map((status) => (
          <Chip
            key={status}
            label={INCIDENT_STATUS_LABEL[status]}
            active={filters.statuses.includes(status)}
            onClick={() => onFiltersChange({ ...filters, statuses: toggleFilterValue(filters.statuses, status) })}
          />
        ))}
      </FilterRow>
      <div className="flex flex-col gap-2 border-t border-border pt-4">
        <span className="text-xs font-semibold text-foreground-secondary">Marker key</span>
        <ul className="flex flex-col gap-2 text-sm text-foreground">
          {MARKER_KEY.map(({ label, look }) => (
            <li key={label} className="flex items-center gap-2">
              {/* The map's own icon markup (markerIcon.ts); nothing in it comes from data. */}
              <span dangerouslySetInnerHTML={{ __html: markerHtml({ kind: 'INCIDENT', size: 22, ...look }) }} />
              {label}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
