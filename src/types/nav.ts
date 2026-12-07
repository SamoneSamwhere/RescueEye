import type { ComponentType } from 'react'

export interface NavItem {
  label: string
  href: string
  icon?: ComponentType<{ className?: string }>
  badge?: string | number
  /** Other pages reached from this tab, which keep it lit (mobile bottom bar). */
  alsoFor?: string[]
}
