import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { AppVersionRow } from '../../components/field-responder/AppUpdateCard'
import { MobileShell } from '../../components/layout'
import { AccountSettings, HelpSettingsLink, SettingsSection } from '../../components/profile'
import { useAuth } from '../../features/auth'
import { FIELD_RESPONDER_NAV_ITEMS } from '../../features/field-responder'
import { canSelfUpdate } from '../../lib/appUpdate'
import { notificationsFor } from '../../lib/notifications'
import { useNotificationStore } from '../../state/NotificationStore'
import { ROUTES } from '../../routes/paths'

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
            <HelpSettingsLink to={ROUTES.fieldResponderHelp} />
          </SettingsSection>
          {canSelfUpdate() ? (
            <SettingsSection title="App version">
              <AppVersionRow />
            </SettingsSection>
          ) : null}
        </AccountSettings>
      </div>
    </MobileShell>
  )
}
