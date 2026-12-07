import type { ReactNode } from 'react'
import { CloudOff } from 'lucide-react'
import { Button, Card, EmptyState } from '../ui'
import { useAuth } from '../../features/auth'
import { useCurrentProfileUser } from '../../hooks/useCurrentProfileUser'
import { USER_ROLE_LABEL } from '../../lib/labels'
import { cn } from '../../lib/cn'
import { ChangePasswordForm } from './ChangePasswordForm'
import { ProfileEditForm } from './ProfileEditForm'

interface SettingsSectionProps {
  title: string
  children: ReactNode
}

/** A titled group of settings: the title sits beside its card where there is room, above it where there is not. */
export function SettingsSection({ title, children }: SettingsSectionProps) {
  return (
    <section className="grid gap-x-8 gap-y-2 @3xl:grid-cols-[15rem_minmax(0,1fr)]">
      <h2 className="px-1 text-sm font-semibold text-foreground @3xl:px-0 @3xl:pt-4">{title}</h2>
      <Card className="@container min-w-0 overflow-hidden">{children}</Card>
    </section>
  )
}

/**
 * The settings every role has: who you are, your details and your password.
 * Sized by its own width rather than the screen's, because the Field
 * Responder app is a phone-width column even in a desktop browser.
 */
export function AccountSettings({ touch = false, children }: { touch?: boolean; children?: ReactNode }) {
  const { session } = useAuth()
  const { currentUser, isRealAccount, isLoading, refresh } = useCurrentProfileUser()

  if (!session) return null

  const initials = session.name
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

  return (
    <div className="@container w-full max-w-4xl">
      {/* Finger-sized controls on the phone app; 16px text also stops phones zooming into a box. */}
      <div
        className={cn(
          'flex flex-col gap-6 @3xl:gap-8',
          touch && '[&_button]:min-h-11 [&_input]:!h-11 [&_input]:!text-[16px]',
        )}
      >
        <div className="flex items-center gap-3 px-1 @3xl:px-0">
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent text-base font-semibold text-foreground-inverse"
          >
            {initials}
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold text-foreground">{session.name}</p>
            <p className="truncate text-sm text-foreground-secondary">
              {USER_ROLE_LABEL[session.role]}
              {session.agencyName ? ` · ${session.agencyName}` : ''}
            </p>
          </div>
        </div>

        <SettingsSection title="Personal details">
          {currentUser ? (
            <ProfileEditForm key={currentUser.id} user={currentUser} isRealAccount={isRealAccount} />
          ) : isLoading ? (
            <DetailsPlaceholder touch={touch} hasHint={session.role === 'FIELD_RESPONDER'} />
          ) : (
            <EmptyState
              icon={CloudOff}
              title="Your details could not be loaded"
              description="Check your internet connection."
              action={
                <Button variant="outline" onClick={() => void refresh()}>
                  Try again
                </Button>
              }
            />
          )}
        </SettingsSection>
        <SettingsSection title="Security">
          <ChangePasswordForm
            user={currentUser ?? { id: session.id, email: session.email, password: '' }}
            isRealAccount={isRealAccount}
          />
        </SettingsSection>
        {children}
      </div>
    </div>
  )
}

/** The details form's shape while it loads, the same size so nothing jumps when it arrives. */
function DetailsPlaceholder({ touch, hasHint }: { touch: boolean; hasHint: boolean }) {
  const field = (
    <div className="flex flex-col gap-1.5">
      <div className="h-4 w-20 rounded bg-border/60" />
      <div className={cn('rounded-md bg-surface-secondary', touch ? 'h-11' : 'h-9')} />
    </div>
  )
  return (
    <div role="status" aria-label="Loading your details" className="flex flex-col gap-4 p-4 motion-safe:animate-pulse @lg:p-5">
      <div className="grid grid-cols-1 gap-4 @sm:grid-cols-2">
        {field}
        {field}
      </div>
      {field}
      <div>
        {field}
        {hasHint ? <div className="mt-1.5 h-4" /> : null}
      </div>
    </div>
  )
}
