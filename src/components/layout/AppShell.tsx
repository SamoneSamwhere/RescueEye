import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import type { NavItem } from '../../types/nav'
import type { AppUserSummary } from '../../types/user'
import type { AppNotification } from '../../types/notification'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { DashboardBackdrop } from './DashboardBackdrop'
import { SubscriptionNotice } from '../system/SubscriptionNotice'

interface AppShellProps {
  navItems?: NavItem[]
  user: AppUserSummary
  notifications?: AppNotification[]
  onLogout?: () => void
  children: ReactNode
}

/**
 * Reusable role-agnostic shell: sidebar + top bar + main content area.
 * Role-specific navigation is passed in via `navItems`, not hardcoded here.
 */
export function AppShell({ navItems = [], user, notifications = [], onLogout, children }: AppShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const { pathname } = useLocation()

  // This element outlives the pages in it, so without this a page opens as far
  // down as the last one was scrolled.
  useLayoutEffect(() => {
    mainRef.current?.scrollTo(0, 0)
  }, [pathname])

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar navItems={navItems} open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} onLogout={onLogout} />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Topbar
          user={user}
          notifications={notifications}
          onMenuClick={() => setMobileNavOpen(true)}
        />
        <SubscriptionNotice />
        {/* h-screen + min-h-0 above keeps the whole shell pinned to the viewport, so this
            is the only element that ever scrolls — no more nested body+main scrollbars, and
            [scrollbar-gutter:stable] keeps its width constant whether or not the scrollbar is
            actually showing, so switching between short and tall pages doesn't reflow content.
            overflow-x-hidden keeps a wide table/grid from ever forcing sideways scroll — each
            Table already scrolls internally. */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Behind the scrolling element, not in it: inside, it is one screen tall and scrolls away. */}
          <DashboardBackdrop />
          <main
            ref={mainRef}
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]"
          >
            <div className="relative z-10 flex min-h-full flex-col">{children}</div>
          </main>
        </div>
      </div>
    </div>
  )
}
