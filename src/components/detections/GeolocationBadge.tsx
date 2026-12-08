import { Crosshair, MapPin, MapPinOff } from 'lucide-react'
import { Badge } from '../ui'
import { GEOLOCATION_STATUS_LABEL } from '../../lib/detectionLocation'
import type { GeolocationStatus } from '../../types/detection'

const STYLE = {
  UNLOCATED: { tone: 'warning', icon: MapPinOff },
  MANUALLY_ASSIGNED: { tone: 'success', icon: MapPin },
  AUTO_LOCATED: { tone: 'info', icon: Crosshair },
} as const

/** Whether a detection has a place on the map, and whether a person or the system put it there. */
export function GeolocationBadge({ status }: { status: GeolocationStatus }) {
  const { tone, icon: Icon } = STYLE[status]
  return (
    <Badge tone={tone} className="shrink-0 gap-1 whitespace-nowrap">
      <Icon className="size-3" aria-hidden="true" />
      {GEOLOCATION_STATUS_LABEL[status]}
    </Badge>
  )
}
