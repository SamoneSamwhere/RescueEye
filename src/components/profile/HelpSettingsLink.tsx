import { Link } from 'react-router-dom'
import { ChevronRight, CircleHelp } from 'lucide-react'

export function HelpSettingsLink({ to }: { to: string }) {
  return (
    <Link
      to={to}
      className="flex items-center gap-3 p-4 transition-colors @lg:px-5 hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-secondary text-foreground-secondary">
        <CircleHelp className="size-4" />
      </span>
      <span className="flex-1">
        <span className="block text-sm font-medium text-foreground">Help</span>
        <span className="block text-xs text-foreground-secondary">Short how-to guides</span>
      </span>
      <ChevronRight className="size-4 text-foreground-muted" />
    </Link>
  )
}
