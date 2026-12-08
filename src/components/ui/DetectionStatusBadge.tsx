import type { DetectionValidationStatus } from '../../types/detection'
import { Badge } from './Badge'

interface DetectionStatusBadgeProps {
  status: DetectionValidationStatus
  /** A verified casualty that no responder has accepted yet. */
  awaitingResponder?: boolean
  className?: string
}

const LABEL: Record<DetectionValidationStatus, string> = {
  PENDING: 'Pending Review',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
}

export function DetectionStatusBadge({ status, awaitingResponder = false, className }: DetectionStatusBadgeProps) {
  return (
    <Badge tone={awaitingResponder ? 'warning' : 'neutral'} className={className}>
      {awaitingResponder ? 'Awaiting Responder' : LABEL[status]}
    </Badge>
  )
}
