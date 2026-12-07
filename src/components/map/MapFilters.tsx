import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { FilterX, SlidersHorizontal } from 'lucide-react'
import { Button } from '../ui'
import { useClickOutside } from '../../hooks/useClickOutside'
import { cn } from '../../lib/cn'
import { DETECTION_CATEGORY_LABEL, INCIDENT_PRIORITY_LABEL, INCIDENT_STATUS_LABEL } from '../../lib/labels'
import { MARKER_COLOR } from './markerStyle'
import {
  FILTERABLE_CATEGORIES,
  FILTERABLE_PRIORITIES,
  FILTERABLE_STATUSES,
  hasActiveMarkerFilters,
  toggleFilterValue,
  EMPTY_MARKER_FILTERS,
} from './markerFilters'
import type { MarkerFilters } from './markerFilters'
import type { MapMarker } from './types'

const LAYERS: { kind: MapMarker['kind']; label: string }[] = [
  { kind: 'INCIDENT', label: 'Incidents' },
  { kind: 'DETECTION', label: 'Detections' },
  { kind: 'RESPONDER', label: 'Responders' },
  { kind: 'DRONE', label: 'Drones' },
]

interface MapToolbarProps {
  /** Kinds the map is narrowed to. Empty means no narrowing — everything is shown. */
  kinds: MapMarker['kind'][]
  onKindsChange: (next: MapMarker['kind'][]) => void
  /** How many markers of each kind exist (before any filtering), shown beside each layer name. */
  counts: Record<MapMarker['kind'], number>
  filters: MarkerFilters
  onFiltersChange: (next: MarkerFilters) => void
  /** Extra buttons at the end of the row. */
  actions?: ReactNode
}

function Chip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'min-h-8 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
        active
          ? 'border-accent bg-accent text-foreground-inverse'
          : 'border-border bg-surface text-foreground-secondary hover:border-border-strong hover:text-foreground',
      )}
    >
      {label}
    </button>
  )
}

function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-foreground-secondary">{label}</span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

/**
 * One slim row over the map, so the map keeps the height. The layer toggles
 * double as the legend (a coloured dot, a name and a count; click to show only
 * that kind, click again to show everything). Type, priority and status are
 * behind the Filters button.
 */
export function MapToolbar({ kinds, onKindsChange, counts, filters, onFiltersChange, actions }: MapToolbarProps) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useClickOutside(menuRef, () => setOpen(false))
  const activeCount = filters.categories.length + filters.priorities.length + filters.statuses.length
  const filtering = hasActiveMarkerFilters(filters) || kinds.length > 0

  return (
    // Above Leaflet's own controls (z-index 1000), so the filter menu opens over the map.
    <div className="relative z-[1100] flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2.5">
      {LAYERS.map(({ kind, label }) => {
        const on = kinds.includes(kind)
        return (
          <button
            key={kind}
            type="button"
            aria-pressed={on}
            onClick={() => onKindsChange(toggleFilterValue(kinds, kind))}
            className={cn(
              'inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
              on ? 'border-accent bg-accent-subtle text-foreground' : 'border-transparent text-foreground hover:bg-surface-secondary',
            )}
          >
            <span className="size-2.5 rounded-full" style={{ background: MARKER_COLOR[kind] }} />
            {label}
            <span className="tabular-nums text-foreground-secondary">{counts[kind]}</span>
          </button>
        )
      })}

      <div className="ml-auto flex items-center gap-2">
        {filtering ? (
          <Button
            variant="ghost"
            onClick={() => {
              onFiltersChange(EMPTY_MARKER_FILTERS)
              onKindsChange([])
            }}
          >
            <FilterX className="size-4" />
            Clear
          </Button>
        ) : null}
        <div
          ref={menuRef}
          className="sm:relative"
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false)
          }}
        >
          <Button variant="outline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <SlidersHorizontal className="size-4" />
            Filters
            {activeCount > 0 ? (
              <span className="flex size-5 items-center justify-center rounded-full bg-accent text-xs text-foreground-inverse">
                {activeCount}
              </span>
            ) : null}
          </Button>
          {open ? (
            <div className="absolute inset-x-3 top-full mt-2 flex flex-col gap-4 rounded-lg border border-border-strong bg-surface p-4 shadow-modal motion-safe:animate-pop-in sm:left-auto sm:right-0 sm:w-80">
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
            </div>
          ) : null}
        </div>
        {actions}
      </div>
    </div>
  )
}
