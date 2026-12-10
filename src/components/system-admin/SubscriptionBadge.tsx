import { Badge } from '../ui'
import type { SubscriptionState } from '../../types/subscription'

const dayFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'Asia/Manila',
})

/** "Dec 10, 2026": a subscription runs to a date, not a minute. */
export function formatSubscriptionDay(iso: string): string {
  return dayFormatter.format(new Date(iso))
}

const LABELS: Record<SubscriptionState['phase'], string> = {
  ACTIVE: 'Paid',
  EXPIRING: 'Ending soon',
  GRACE: 'Grace period',
  EXPIRED: 'Expired',
  DEACTIVATED: 'Deactivated',
  NO_END: 'No end date',
}

const TONES = {
  ACTIVE: 'success',
  EXPIRING: 'warning',
  GRACE: 'danger',
  EXPIRED: 'danger',
  DEACTIVATED: 'neutral',
  NO_END: 'neutral',
} as const

/** The subscription's phase, with its end date under it. */
export function SubscriptionBadge({ subscription }: { subscription?: SubscriptionState }) {
  if (!subscription) return <span className="text-foreground-muted">—</span>
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge tone={TONES[subscription.phase]}>{LABELS[subscription.phase]}</Badge>
      {subscription.endsAt ? (
        <span className="text-xs text-foreground-muted">
          {subscription.phase === 'GRACE' || subscription.phase === 'EXPIRED' ? 'Ended' : 'Until'}{' '}
          {formatSubscriptionDay(subscription.endsAt)}
        </span>
      ) : null}
    </div>
  )
}
