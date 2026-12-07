import type { LucideIcon } from 'lucide-react'
import { cn } from '../../lib/cn'

export type LogTone = 'accent' | 'success' | 'danger' | 'neutral'

const TONE: Record<LogTone, string> = {
  accent: 'bg-accent/15 text-blue-400',
  success: 'bg-success/15 text-green-400',
  danger: 'bg-danger/15 text-red-400',
  neutral: 'bg-surface-secondary text-foreground-secondary',
}

/** The round icon that starts a log entry. Colour is kept for what matters: good, bad, or from the AI. */
export function LogIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: LogTone }) {
  return (
    <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full', TONE[tone])}>
      <Icon className="size-4" />
    </span>
  )
}
