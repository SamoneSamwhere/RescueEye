import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '../../lib/cn'

interface OptionalSectionProps {
  id: string
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}

/** The part of a form nobody has to fill in: one line marked optional, which unfolds when pressed. */
export function OptionalSection({ id, title, open, onOpenChange, children }: OptionalSectionProps) {
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => onOpenChange(!open)}
        className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
      >
        <span className="text-sm font-medium text-foreground">{title}</span>
        <span className="text-sm text-foreground-muted">(optional)</span>
        <ChevronDown
          className={cn('ml-auto size-4 shrink-0 text-foreground-muted motion-safe:transition-transform', open && 'rotate-180')}
        />
      </button>

      <div
        id={id}
        inert={!open}
        className={cn(
          'grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 motion-safe:ease-out',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="px-4 pb-4 pt-1">{children}</div>
        </div>
      </div>
    </div>
  )
}
