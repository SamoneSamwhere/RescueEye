import type { ReactNode } from 'react'
import { CloudOff } from 'lucide-react'
import { Badge, Button, Card, EmptyState } from '../ui'
import { useAuth } from '../../features/auth'
import type { AuthSession } from '../../features/auth/AuthContext'
import { useCurrentProfileUser } from '../../hooks/useCurrentProfileUser'
import type { ProfileUser } from '../../hooks/useCurrentProfileUser'
import { USER_ROLE_LABEL } from '../../lib/labels'
import { cn } from '../../lib/cn'
import { ChangePasswordForm } from './ChangePasswordForm'
import { ProfileEditForm } from './ProfileEditForm'

const memberSince = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })

export function SettingsSection({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={cn('min-w-0', className)}>
      <Card className="@container overflow-hidden">
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground @lg:px-5">{title}</h2>
        {children}
      </Card>
    </section>
  )
}

/**
 * The settings every role has: who you are, your details and your password.
 * Where there is room, who you are is a card beside the rest. Sized by its own
 * width rather than the screen's, because the Field Responder app is a
 * phone-width column even in a desktop browser.
 */
export function AccountSettings({ touch = false, children }: { touch?: boolean; children?: ReactNode }) {
  const { session } = useAuth()
  const { currentUser, isRealAccount, isLoading, refresh } = useCurrentProfileUser()

  if (!session) return null

  return (
    <div className="@container w-full">
      {/* Finger-sized controls on the phone app; 16px text also stops phones zooming into a box. */}
      <div
        className={cn(
          'grid items-start gap-5 @3xl:grid-cols-[18rem_minmax(0,1fr)]',
          touch && '[&_button]:min-h-11 [&_input]:!h-11 [&_input]:!text-[16px]',
        )}
      >
        <Identity session={session} user={currentUser} />

        <div className="grid min-w-0 items-start gap-5 @3xl:grid-cols-2">
          <SettingsSection title="Personal details" className="@3xl:col-span-2">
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
          {/* Takes the whole row while the password form is open. */}
          <SettingsSection title="Security" className="@3xl:has-[form]:col-span-2">
            <ChangePasswordForm
              user={currentUser ?? { id: session.id, email: session.email, password: '' }}
              isRealAccount={isRealAccount}
            />
          </SettingsSection>
          {children}
        </div>
      </div>
    </div>
  )
}

/** A line with the avatar on a phone; a profile card beside the settings on a wide screen. */
function Identity({ session, user }: { session: AuthSession; user: ProfileUser | null | undefined }) {
  const initials = session.name
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
  const facts = [
    { label: 'Role', value: USER_ROLE_LABEL[session.role] },
    ...(session.agencyName ? [{ label: 'Agency', value: session.agencyName }] : []),
    { label: 'Member since', value: user?.createdAt ? memberSince.format(new Date(user.createdAt)) : '—' },
  ]

  return (
    <>
      <div className="flex items-center gap-3 px-1 @3xl:hidden">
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

      <Card className="hidden overflow-hidden @3xl:block">
        <div
          aria-hidden="true"
          className="h-24"
          style={{ background: 'linear-gradient(135deg, var(--color-accent) 0%, var(--color-surface-inverse) 100%)' }}
        />
        <div className="-mt-10 flex flex-col items-center gap-2 px-5 pb-5 text-center">
          <span
            aria-hidden="true"
            className="flex size-20 items-center justify-center rounded-full border-4 border-surface bg-accent text-2xl font-semibold text-foreground-inverse"
          >
            {initials}
          </span>
          <p className="max-w-full break-words text-lg font-semibold text-foreground">{session.name}</p>
          <Badge tone="success">Active</Badge>
        </div>
        <dl className="divide-y divide-border border-t border-border text-sm">
          {facts.map(({ label, value }) => (
            <div key={label} className="flex items-baseline justify-between gap-4 px-5 py-3">
              <dt className="shrink-0 text-foreground-secondary">{label}</dt>
              <dd className="min-w-0 break-words text-right font-medium text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </>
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
