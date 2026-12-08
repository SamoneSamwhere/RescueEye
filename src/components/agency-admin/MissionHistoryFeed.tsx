import { useState } from 'react'
import { CircleCheck, CircleX, History, Navigation } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { EmptyState, PriorityBadge } from '../ui'
import { LogDays, LogIcon, LogToolbar } from '../log'
import type { LogTone } from '../log'
import { formatTime } from '../../lib/days'
import type { IncidentHistoryItem } from '../../features/agency-admin'
import type { MissionStatus } from '../../types/mission'

type Tab = 'all' | 'active' | 'completed' | 'declined' | 'cancelled'

const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'In progress' },
  { key: 'completed', label: 'Completed' },
  { key: 'declined', label: 'Declined' },
  { key: 'cancelled', label: 'Cancelled' },
]

const tabOf = (status: MissionStatus): Tab =>
  status === 'COMPLETED' ? 'completed' : status === 'DECLINED' ? 'declined' : status === 'CANCELLED' ? 'cancelled' : 'active'

const LOOK: Record<Exclude<Tab, 'all'>, { icon: LucideIcon; tone: LogTone }> = {
  active: { icon: Navigation, tone: 'accent' },
  completed: { icon: CircleCheck, tone: 'success' },
  declined: { icon: CircleX, tone: 'danger' },
  cancelled: { icon: CircleX, tone: 'neutral' },
}

const WHAT: Record<MissionStatus, string> = {
  PENDING: 'has not answered yet',
  ACCEPTED: 'accepted the mission',
  DECLINED: 'declined the mission',
  EN_ROUTE: 'is on the way',
  ON_SITE: 'is on site',
  COMPLETED: 'completed the mission',
  CANCELLED: 'did not answer before the rescue was completed',
}

/** "35 min", "2 hr 5 min", "3 days". */
function duration(from: string, to: string): string {
  const minutes = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return minutes % 60 ? `${hours} hr ${minutes % 60} min` : `${hours} hr`
  return `${Math.round(hours / 24)} days`
}

/** Every mission this agency's responders were sent on, by the day they were sent. */
export function MissionHistoryFeed({ missions }: { missions: IncidentHistoryItem[] }) {
  const [tab, setTab] = useState<Tab>('all')
  const [query, setQuery] = useState('')

  if (missions.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-surface">
        <EmptyState icon={History} title="No missions yet" description="They appear here once a responder is sent out." />
      </div>
    )
  }

  const needle = query.trim().toLowerCase()
  const shown = missions.filter(
    (m) => (tab === 'all' || tabOf(m.status) === tab) && m.responderName.toLowerCase().includes(needle),
  )

  return (
    <div className="rounded-lg border border-border bg-surface">
      <LogToolbar
        tabs={TABS}
        tab={tab}
        onTabChange={setTab}
        query={query}
        onQueryChange={setQuery}
        placeholder="Search by responder"
      />
      {shown.length === 0 ? (
        <EmptyState icon={History} title="Nothing found" />
      ) : (
        <LogDays key={`${tab}|${query}`} items={shown} timeOf={(m) => m.dispatchedAt} keyOf={(m) => m.id}>
          {(mission) => (
            <div className="flex items-center gap-3 px-4 py-2.5">
              <LogIcon {...LOOK[tabOf(mission.status) as Exclude<Tab, 'all'>]} />
              <p className="min-w-0 flex-1 text-sm text-foreground">
                <span className="font-medium">{mission.responderName}</span> {WHAT[mission.status]}
                <span className="block text-xs text-foreground-secondary">
                  Sent {formatTime(mission.dispatchedAt)}
                  {mission.completedAt ? ` · took ${duration(mission.dispatchedAt, mission.completedAt)}` : ''}
                </span>
              </p>
              {mission.incidentPriority ? <PriorityBadge priority={mission.incidentPriority} /> : null}
            </div>
          )}
        </LogDays>
      )}
    </div>
  )
}
