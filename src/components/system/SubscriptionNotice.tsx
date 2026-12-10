import { useEffect, useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { useAuth } from '../../features/auth'
import { api } from '../../lib/apiClient'
import { cn } from '../../lib/cn'
import type { SubscriptionState } from '../../types/subscription'

/** Asked again this often, so a renewal (or the grace period starting) shows without a reload. */
const REFRESH_MS = 30 * 60 * 1000
const DISMISSED_KEY = 'rescueeye.subscriptionNoticeDismissed'

/** Hidden until tomorrow, or until the phase changes: the warning comes back each day. */
function dismissKey(s: SubscriptionState): string {
  return `${s.phase}:${s.endsAt}:${new Date().toDateString()}`
}

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

/**
 * Tells an agency's people their subscription is about to end, or has ended
 * and is in its grace period (api/services/accounts/subscription.py). Past the
 * grace period they cannot sign in at all, and the sign-in page says why.
 * Nothing shows for System Admins, demo sessions, or a paid-up agency.
 */
export function SubscriptionNotice({ className }: { className?: string }) {
  const { session } = useAuth()
  const [state, setState] = useState<SubscriptionState | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(() => readDismissed())
  const agencyId = session?.role !== 'SYSTEM_ADMIN' ? session?.agencyId : undefined
  const applies = !!agencyId && /^\d+$/.test(agencyId)

  useEffect(() => {
    if (!applies) {
      setState(null)
      return
    }
    let cancelled = false
    const load = () =>
      api
        .get<{ subscription: SubscriptionState | null }>('/auth/subscription')
        .then((res) => !cancelled && setState(res.subscription))
        .catch(() => {
          // Not worth an error of its own: the API refuses everything else too if it matters.
        })
    load()
    const timer = window.setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [applies, agencyId])

  if (!state || !state.message || (state.phase !== 'EXPIRING' && state.phase !== 'GRACE')) return null
  const key = dismissKey(state)
  if (dismissed === key) return null

  function dismiss() {
    try {
      window.localStorage.setItem(DISMISSED_KEY, key)
    } catch {
      // Hidden for this page view only.
    }
    setDismissed(key)
  }

  const urgent = state.phase === 'GRACE'
  return (
    <div
      role="status"
      className={cn(
        'relative z-20 flex items-start gap-2 border-b px-4 py-2 text-sm',
        urgent ? 'border-red-500/60 bg-red-950/90 text-red-100' : 'border-amber-500/60 bg-amber-950/90 text-amber-100',
        className,
      )}
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex-1">{state.message}</span>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Hide until tomorrow"
        title="Hide until tomorrow"
        className="rounded p-0.5 opacity-80 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <X className="size-4" />
      </button>
    </div>
  )
}
