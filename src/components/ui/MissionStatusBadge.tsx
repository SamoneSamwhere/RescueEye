import type { MissionStatus } from '../../types/mission'
import { Badge } from './Badge'

interface MissionStatusBadgeProps {
  status: MissionStatus
  className?: string
}

const LABEL: Record<MissionStatus, string> = {
  PENDING: 'Pending',
  ACCEPTED: 'Accepted',
  DECLINED: 'Declined',
  EN_ROUTE: 'En Route',
  ON_SITE: 'On Site',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
}

export function MissionStatusBadge({ status, className }: MissionStatusBadgeProps) {
  return (
    <Badge tone={status === 'DECLINED' ? 'danger' : status === 'PENDING' ? 'warning' : 'neutral'} className={className}>
      {LABEL[status]}
    </Badge>
  )
}
