import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '../ui'
import { dayLabel } from '../../lib/days'

const STEP = 20

interface LogDaysProps<T> {
  /** Newest first. */
  items: T[]
  timeOf: (item: T) => string
  keyOf: (item: T) => string
  children: (item: T) => ReactNode
}

/**
 * Log entries under plain day headings, a screenful at a time. Give it a new
 * `key` when the filter changes, so it starts again from the top.
 */
export function LogDays<T>({ items, timeOf, keyOf, children }: LogDaysProps<T>) {
  const [count, setCount] = useState(STEP)
  const days: { label: string; items: T[] }[] = []
  for (const item of items.slice(0, count)) {
    const label = dayLabel(timeOf(item))
    const last = days.at(-1)
    if (last?.label === label) last.items.push(item)
    else days.push({ label, items: [item] })
  }

  return (
    <div className="flex flex-col pb-2">
      {days.map((day) => (
        <section key={day.label} aria-label={day.label}>
          <h2 className="px-4 pb-1 pt-5 text-sm font-semibold text-foreground">{day.label}</h2>
          <ul className="flex flex-col">
            {day.items.map((item) => (
              <li key={keyOf(item)}>{children(item)}</li>
            ))}
          </ul>
        </section>
      ))}
      {items.length > count ? (
        <Button variant="ghost" className="my-2 self-center" onClick={() => setCount((c) => c + STEP)}>
          Show older
        </Button>
      ) : null}
    </div>
  )
}
