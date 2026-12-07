import { useId } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '../../lib/cn'

interface AccordionItemProps {
  id?: string
  title: string
  icon?: ComponentType<{ className?: string }>
  open: boolean
  onToggle: () => void
  children: ReactNode
}

/** One row that opens in place. The list it is in keeps only one open at a time. */
export function AccordionItem({ id, title, icon: Icon, open, onToggle, children }: AccordionItemProps) {
  const bodyId = useId()
  return (
    <li id={id} className="scroll-mt-20">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
        >
          {Icon ? (
            <span
              className={cn(
                'flex size-9 shrink-0 items-center justify-center rounded-lg',
                open ? 'bg-accent text-foreground-inverse' : 'bg-surface-secondary text-foreground-secondary',
              )}
            >
              <Icon className="size-4" />
            </span>
          ) : null}
          <span className="flex-1 text-sm font-medium text-foreground">{title}</span>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-foreground-muted motion-safe:transition-transform motion-safe:duration-200',
              open && 'rotate-180',
            )}
          />
        </button>
      </h3>
      {/* A grid row can animate from nothing to the height of whatever is in it. */}
      <div
        id={bodyId}
        inert={!open}
        className={cn(
          'grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 motion-safe:ease-out',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="overflow-hidden">
          <div className={cn('pb-4 pr-4', Icon ? 'pl-16' : 'pl-4')}>{children}</div>
        </div>
      </div>
    </li>
  )
}
