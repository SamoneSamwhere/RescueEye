import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info'

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone
}

/**
 * Every label looks the same, so a list full of them stays easy to read. Only
 * a dot has colour, and only for what needs someone: amber for attention, red
 * for urgent or failed. The words say the rest.
 */
const DOT_CLASSES: Partial<Record<BadgeTone, string>> = {
  warning: 'bg-warning',
  danger: 'bg-danger',
}

/** Generic labeled tag. For domain enums, prefer PriorityBadge / DetectionStatusBadge / MissionStatusBadge. */
export function Badge({ tone = 'neutral', className, children, ...props }: BadgeProps) {
  const dot = DOT_CLASSES[tone]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-border-strong bg-surface px-2 py-0.5 text-xs font-medium text-foreground-secondary',
        className,
      )}
      {...props}
    >
      {dot ? <span className={cn('size-1.5 shrink-0 rounded-full', dot)} aria-hidden="true" /> : null}
      {children}
    </span>
  )
}
