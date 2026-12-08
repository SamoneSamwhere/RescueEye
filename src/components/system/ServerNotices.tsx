import { AlertTriangle, X } from 'lucide-react'
import { useLiveUpdates } from '../../state/LiveUpdatesStore'
import { cn } from '../../lib/cn'

/**
 * What the server reports on its own, for Command Staff wherever they are:
 * dispatches nobody answered (and what was done about them, see
 * api/services/response/mission_watch.py) and current system problems such as a drone
 * feed that dropped or SMS that keeps failing (api/services/system/health_monitor.py).
 * Health issues clear themselves when fixed; notices are dismissed by hand.
 */
export function ServerNotices() {
  const { notices, issues, dismissNotice } = useLiveUpdates()
  if (notices.length === 0 && issues.length === 0) return null

  return (
    <div className="fixed left-1/2 top-3 z-50 flex w-[min(42rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2">
      {issues.map((issue) => (
        <div
          key={issue.key}
          role="status"
          className={cn(
            'flex items-start gap-2 rounded-md border px-3 py-2 text-sm shadow-lg',
            issue.severity === 'critical'
              ? 'border-red-500/60 bg-red-950/90 text-red-100'
              : 'border-amber-500/60 bg-amber-950/90 text-amber-100',
          )}
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{issue.message}</span>
        </div>
      ))}
      {notices.map((notice) => (
        <div
          key={notice.id}
          role="alert"
          className={cn(
            'flex items-start gap-2 rounded-md border px-3 py-2 text-sm shadow-lg',
            notice.severity === 'critical'
              ? 'border-red-500/60 bg-red-950/90 text-red-100'
              : 'border-amber-500/60 bg-amber-950/90 text-amber-100',
          )}
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{notice.message}</span>
          <button
            type="button"
            onClick={() => dismissNotice(notice.id)}
            className="shrink-0 rounded p-0.5 hover:bg-white/10"
            aria-label="Dismiss"
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  )
}
