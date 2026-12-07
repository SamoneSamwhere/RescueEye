import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ChevronRight, CircleHelp } from 'lucide-react'
import { MobileShell } from '../components/layout'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui'
import { useAuth } from '../features/auth'
import { useCurrentProfileUser } from '../hooks/useCurrentProfileUser'
import { ProfileEditForm, ChangePasswordForm } from '../components/profile'
import { FIELD_RESPONDER_NAV_ITEMS } from '../features/field-responder'
import { notificationsFor } from '../lib/notifications'
import { useNotificationStore } from '../state/NotificationStore'
import { ROUTES } from '../routes/paths'

export function FieldResponderSettingsPage() {
  const navigate = useNavigate()
  const { session } = useAuth()
  const { currentUser, isRealAccount } = useCurrentProfileUser()
  const { notifications: allNotifications } = useNotificationStore()

  const notifications = session ? notificationsFor(allNotifications, session.id) : []

  if (!session || !currentUser) return null

  const handleSuccess = () => {
    setTimeout(() => {
      navigate(ROUTES.fieldResponderProfile)
    }, 1500)
  }

  return (
    <MobileShell navItems={FIELD_RESPONDER_NAV_ITEMS} notifications={notifications}>
      <div className="flex flex-col gap-4 px-4 py-4">
        <div className="mx-auto w-full max-w-2xl">
          <div className="mb-4 flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate(ROUTES.fieldResponderProfile)}
              className="p-0"
            >
              <ArrowLeft className="size-4" />
            </Button>
            <h1 className="text-lg font-semibold text-foreground">Settings</h1>
          </div>

          <div className="flex flex-col gap-4">
            <ProfileEditForm user={currentUser} isRealAccount={isRealAccount} onSuccess={handleSuccess} />
            <ChangePasswordForm user={currentUser} isRealAccount={isRealAccount} onSuccess={handleSuccess} />
            <section className="flex flex-col gap-2">
              <h2 className="px-1 text-xs font-semibold uppercase tracking-wide text-foreground-secondary">Support</h2>
              <Card className="overflow-hidden">
                <button
                  type="button"
                  onClick={() => navigate(ROUTES.fieldResponderHelp)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-secondary"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-secondary text-foreground-secondary">
                    <CircleHelp className="size-4" />
                  </span>
                  <span className="flex-1">
                    <span className="block text-sm font-medium text-foreground">Help &amp; guides</span>
                    <span className="block text-xs text-foreground-secondary">
                      Mission instructions and app guidance
                    </span>
                  </span>
                  <ChevronRight className="size-4 text-foreground-muted" />
                </button>
              </Card>
            </section>
          </div>
        </div>
      </div>
    </MobileShell>
  )
}
