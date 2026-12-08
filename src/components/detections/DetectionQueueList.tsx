import { useState } from 'react'
import { ChevronLeft, ChevronRight, ScanSearch } from 'lucide-react'
import { Panel, Button, DetectionStatusBadge, EmptyState } from '../ui'
import { formatDateTime } from '../../lib/formatDateTime'
import { cn } from '../../lib/cn'
import { DETECTION_CATEGORY_LABEL } from '../../lib/labels'
import { GEOLOCATION_STATUS_LABEL, geolocationStatusOf } from '../../lib/detectionLocation'
import { GeolocationBadge } from './GeolocationBadge'
import type { DetectionValidationStatus, GeolocationStatus } from '../../types/detection'
import type { EnrichedDetection } from './types'

type StatusFilter = DetectionValidationStatus | 'ALL'
export type LocationFilter = GeolocationStatus | 'ALL'

interface DetectionQueueListProps {
  /** Everything in the chosen review status; the location filter is applied here, so it can show counts. */
  detections: EnrichedDetection[]
  selectedId: string | null
  statusFilter: StatusFilter
  onSelect: (id: string) => void
  onStatusFilterChange: (filter: StatusFilter) => void
  locationFilter: LocationFilter
  onLocationFilterChange: (filter: LocationFilter) => void
}

// Fixed page size keeps the queue a constant height, so the page never needs a scrollbar.
const PAGE_SIZE = 6

const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'VERIFIED', label: 'Verified' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'ALL', label: 'All' },
]

const LOCATION_FILTERS: LocationFilter[] = ['ALL', 'UNLOCATED', 'MANUALLY_ASSIGNED', 'AUTO_LOCATED']

export function DetectionQueueList({
  detections: inStatus,
  selectedId,
  statusFilter,
  onSelect,
  onStatusFilterChange,
  locationFilter,
  onLocationFilterChange,
}: DetectionQueueListProps) {
  const [page, setPage] = useState(0)
  const countOf = (filter: LocationFilter) =>
    filter === 'ALL' ? inStatus.length : inStatus.filter((d) => geolocationStatusOf(d) === filter).length
  const detections =
    locationFilter === 'ALL' ? inStatus : inStatus.filter((d) => geolocationStatusOf(d) === locationFilter)
  const pageCount = Math.max(1, Math.ceil(detections.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)
  const start = currentPage * PAGE_SIZE
  const visible = detections.slice(start, start + PAGE_SIZE)

  return (
    <Panel
      title="Detection Review Queue"
      className="xl:h-full xl:min-h-0"
      actions={
        <div className="flex items-center">
          {FILTERS.map((filter) => (
            <Button
              key={filter.value}
              size="sm"
              className="px-2"
              variant={statusFilter === filter.value ? 'secondary' : 'ghost'}
              onClick={() => {
                setPage(0)
                onStatusFilterChange(filter.value)
              }}
            >
              {filter.label}
            </Button>
          ))}
        </div>
      }
    >
      <label className="mb-2 flex items-center gap-2 text-xs text-foreground-secondary">
        Location
        <select
          value={locationFilter}
          onChange={(event) => {
            setPage(0)
            onLocationFilterChange(event.target.value as LocationFilter)
          }}
          className="h-8 min-w-0 flex-1 rounded-md border border-border-strong bg-surface-secondary px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {LOCATION_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {filter === 'ALL' ? 'All' : GEOLOCATION_STATUS_LABEL[filter]} ({countOf(filter)})
            </option>
          ))}
        </select>
      </label>
      {detections.length === 0 ? (
        <EmptyState icon={ScanSearch} title="No detections in this view" />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {visible.map((detection) => {
            const isSelected = detection.id === selectedId
            return (
              <li key={detection.id}>
                <button
                  type="button"
                  onClick={() => onSelect(detection.id)}
                  className={cn(
                    'flex w-full flex-col gap-0.5 px-2 py-2 text-left transition-colors',
                    isSelected ? 'bg-accent-subtle' : 'hover:bg-surface-secondary',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="whitespace-nowrap text-sm font-medium text-foreground">
                      {DETECTION_CATEGORY_LABEL[detection.category]} · {Math.round(detection.confidence * 100)}%
                    </span>
                    <DetectionStatusBadge status={detection.validationStatus} awaitingResponder={detection.awaitingResponder} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-foreground-secondary">
                      {detection.sourceLabel} · {formatDateTime(detection.detectedAt)}
                    </span>
                    <GeolocationBadge status={geolocationStatusOf(detection)} />
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {detections.length > PAGE_SIZE ? (
        <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-xs text-foreground-secondary">
          <span>
            {start + 1}–{Math.min(start + PAGE_SIZE, detections.length)} of {detections.length}
          </span>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" aria-label="Previous page" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button size="sm" variant="ghost" aria-label="Next page" disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      ) : null}
    </Panel>
  )
}
