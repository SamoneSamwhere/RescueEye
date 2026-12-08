import { Crosshair, MapPin, MapPinOff } from 'lucide-react'
import { GEOLOCATION_STATUS_LABEL } from '../../lib/detectionLocation'
import type { GeolocationStatus } from '../../types/detection'

const ICON = { UNLOCATED: MapPinOff, MANUALLY_ASSIGNED: MapPin, AUTO_LOCATED: Crosshair } as const

/**
 * Whether a detection has a place on the map, and whether a person or the system
 * put it there. Plain text, because it always sits beside a status label.
 */
export function GeolocationBadge({ status }: { status: GeolocationStatus }) {
  const Icon = ICON[status]
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-normal text-foreground-secondary">
      <Icon className="size-3" aria-hidden="true" />
      {GEOLOCATION_STATUS_LABEL[status]}
    </span>
  )
}
