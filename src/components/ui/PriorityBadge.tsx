import type { IncidentPriority } from '../../types/incident'
import { INCIDENT_PRIORITY_LABEL } from '../../lib/labels'
import { Badge } from './Badge'

interface PriorityBadgeProps {
  priority: IncidentPriority
  className?: string
}

const TONE = { LOW: 'neutral', MEDIUM: 'neutral', HIGH: 'warning', CRITICAL: 'danger' } as const

export function PriorityBadge({ priority, className }: PriorityBadgeProps) {
  return (
    <Badge tone={TONE[priority]} className={className}>
      {INCIDENT_PRIORITY_LABEL[priority]}
    </Badge>
  )
}
