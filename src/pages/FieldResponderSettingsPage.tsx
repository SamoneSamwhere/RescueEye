import { Link } from 'react-router-dom'
import { ArrowLeft, ChevronRight, CircleHelp } from 'lucide-react'
import { MobileShell } from '../components/layout'
import { AccountSettings, SettingsSection } from '../components/profile'
import { useAuth } from '../features/auth'
import { FIELD_RESPONDER_NAV_ITEMS } from '../features/field-responder'
import { notificationsFor } from '../lib/notifications'
import { useNotificationStore } from '../state/NotificationStore'
import { ROUTES } from '../routes/paths'

export function FieldResponderSettingsPage() {
  const { session } = useAuth()
  const { notifications: allNotifications } = useNotificationStore()

  if (!session) return null

  return (
    <MobileShell navItems={FIELD_RESPONDER_NAV_ITEMS} notifications={notificationsFor(allNotifications, session.id)}>
      <div className="flex flex-col gap-4 px-4 pb-6 pt-2">
        <div className="-ml-3 flex items-center">
          <Link
            to={ROUTES.fieldResponderProfile}
            aria-label="Back to profile"
            className="flex size-11 items-center justify-center rounded-md text-foreground-secondary transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <ArrowLeft className="size-5" />
          </Link>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Settings</h1>
        </div>

        <AccountSettings touch>
          <SettingsSection title="Support">
            <Link
              to={ROUTES.fieldResponderHelp}
              className="flex items-center gap-3 p-4 transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-secondary text-foreground-secondary">
                <CircleHelp className="size-4" />
              </span>
              <span className="flex-1">
                <span className="block text-sm font-medium text-foreground">Help &amp; guides</span>
                <span className="block text-xs text-foreground-secondary">Mission instructions and app guidance</span>
              </span>
              <ChevronRight className="size-4 text-foreground-muted" />
            </Link>
          </SettingsSection>
        </AccountSettings>
      </div>
    </MobileShell>
  )
}
