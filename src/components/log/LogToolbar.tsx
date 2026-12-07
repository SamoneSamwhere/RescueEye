import type { ReactNode } from 'react'
import { Search } from 'lucide-react'
import { Input } from '../ui'
import { cn } from '../../lib/cn'

interface LogToolbarProps<T extends string> {
  tabs: { key: T; label: string }[]
  tab: T
  onTabChange: (tab: T) => void
  query: string
  onQueryChange: (query: string) => void
  placeholder: string
  /** Anything else, at the end of the row. */
  children?: ReactNode
}

/** One row over a log: a few plain groups to pick from, and a search box. */
export function LogToolbar<T extends string>({
  tabs,
  tab,
  onTabChange,
  query,
  onQueryChange,
  placeholder,
  children,
}: LogToolbarProps<T>) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
      <div role="group" aria-label="Show" className="flex max-w-full gap-1 overflow-x-auto rounded-md bg-surface-secondary p-1">
        {tabs.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => onTabChange(key)}
            className={cn(
              'cursor-pointer whitespace-nowrap rounded px-2 py-1.5 sm:px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
              tab === key ? 'bg-accent text-foreground-inverse' : 'text-foreground-secondary hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="relative min-w-40 flex-1 sm:ml-auto sm:max-w-64">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-foreground-muted" />
        <Input
          type="search"
          aria-label={placeholder}
          placeholder={placeholder}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          className="!pl-8"
        />
      </div>
      {children}
    </div>
  )
}
